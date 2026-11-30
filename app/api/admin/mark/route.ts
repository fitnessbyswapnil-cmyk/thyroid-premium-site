/**
 * POST /api/admin/mark
 *
 * Writes call outcomes and sequence state from the dashboard back to the
 * Leads sheet:
 *   { row, field: "showed",   value: "Y" | "N" }
 *   { row, field: "dmPresent", value: "yes" | "no" }   (decision-maker on the call)
 *   { row, field: "closed",   value: "<amount in ₹>", paidAt?: "<ISO date paid>" }
 *   { row, field: "meetlink", value: "<google meet / zoom URL>" }
 *   { row, field: "msg1" | "msg2" | "msg3", value: "Y" }   (sequence step sent)
 *
 * Columns appended AFTER every existing column (existing data ends at BA):
 *   BB Showed · BC Closed ₹ · BD Meet Link · BE Msg1 Sent · BF Msg2 Sent · BG Msg3 Sent
 *   BH Meta Sent   (audit trail for the programme conversion below)
 * Headers are (re)written on every call — idempotent. Nothing else in the
 * sheet is touched, so /api/leads and the Make scenarios are unaffected.
 *
 * MARKING A WIN ALSO TELLS META.
 * "closed" with a positive amount is the only moment the business learns that a
 * lead became a paying client. That signal never reached Meta, so the ad
 * account has been optimising for ₹299 call-buyers instead of ₹20,000 clients.
 * Marking a win now fires a Subscribe conversion carrying the real amount and
 * the attribution captured at her first ad click (see lib/meta-conversion.ts).
 *
 * The send is best-effort: a Meta outage must never lose the coach's sheet
 * write. The result is returned so the dashboard can show what happened.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, getSheetsClient, SHEET_NAME } from "../_lib";
import { normalizeSheetPhone, sendProgramConversion, type ProgramConversionResult } from "@/lib/meta-conversion";
import { ensureGridColumns } from "@/lib/lead-sheet";
import { metaRoutingFor } from "@/lib/owner-filter";

export const dynamic = "force-dynamic";

/**
 * Outcome columns, resolved BY HEADER NAME — never by fixed letters.
 *
 * These used to be hardcoded (showed→BB, closed→BC, …) on the assumption that
 * lead data ended at BA. The payment webhook and the reminder cron then
 * appended their own columns into exactly that range, so BB became "Paid",
 * BC became "Paid Amount" and BD became "Budget". Every later click of
 * "Showed" or "+ Closed ₹" wrote into a payment column and overwrote its
 * header. Resolving by name (appending the column when absent) makes these
 * writes correct regardless of how the sheet has grown.
 */
const HEADERS = {
  showed: "Showed",
  closed: "Closed ₹",
  meetlink: "Meet Link",
  msg1: "Msg1 Sent",
  msg2: "Msg2 Sent",
  msg3: "Msg3 Sent",
  // Was the person who shares the decision actually on the call. The one fact
  // about a consultation that no recording, webhook or transcript can supply,
  // because it is about who was NOT there. yes | no, one tap, nothing else.
  dmPresent: "DM Present",
} as const;
type Field = keyof typeof HEADERS;
const FIELDS = Object.keys(HEADERS) as Field[];

// ── Header-resolved data corrections ─────────────────────────────────────────
// The webhook-500 era left real payers with no Paid stamp (the planner then
// treats them as unpaid and would send a "complete your payment" nudge to a
// woman who already sat her consultation), and test rows pollute reminder
// batches. These two fields let the coach correct a row from the dashboard or
// curl instead of hand-editing the spreadsheet. Only "Y" is accepted — a row
// can be settled via this route, never unsettled; unwinding a wrong Y is rare
// enough to stay a manual sheet edit.
const DATA_FIELDS: Record<string, string> = {
  paid: "Paid",
  remindersent: "Reminder Sent",
};

/** Resolve a header title to its column index, appending it if absent.
 *  Refuses reserved columns R/S — those belong to the Cal.com scenario. */
const RESERVED = new Set([17, 18]);
async function resolveOrAppendColumn(
  sheets: Awaited<ReturnType<typeof getSheetsClient>>["sheets"],
  sheetId: string,
  title: string,
): Promise<number | null> {
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `${SHEET_NAME}!1:1` });
  const header = ((res.data.values?.[0] ?? []) as string[]).map((h) => String(h ?? "").trim().toLowerCase());
  const i = header.lastIndexOf(title.toLowerCase());
  if (i >= 0) return RESERVED.has(i) ? null : i;
  const at = header.length;
  // The grid has a fixed width; widen it before writing past the last column.
  await ensureGridColumns(sheets, sheetId, SHEET_NAME, at);
  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range: `${SHEET_NAME}!${numToCol(at)}1`,
    valueInputOption: "RAW",
    requestBody: { values: [[title]] },
  });
  return at;
}

/** 0-based index → A1 letters (AA past Z). */
function numToCol(index: number): string {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// Audit column for the programme conversion. Its presence is the durable
// "already sent" guard — re-marking the same win (a typo fix, a double click)
// must not send Meta a second sale. Resolved by header name like every other
// column here; "BH" is now "Paid At" and writing there would destroy it.
const META_HEADER = "Meta Sent";

/** Sheet header name → 0-based column index, preferring the rightmost match
 *  (the sheet carries legacy duplicates of some headers). */
function indexOf(header: string[], name: string): number {
  return header.map((h) => (h ?? "").trim().toLowerCase()).lastIndexOf(name.toLowerCase());
}

function cell(row: string[], i: number): string {
  return i >= 0 ? String(row[i] ?? "").trim() : "";
}

/**
 * Read the lead's row and fire the programme conversion.
 * Never throws — returns a status the dashboard can display.
 *
 * `closedAtMs` is WHEN THE MONEY CHANGED HANDS, not when the coach got round to
 * tapping the button. It used to be Date.now(), which meant a sale marked three
 * days late was attributed to the wrong day and a sale marked eight days late
 * was silently rewritten to the oldest timestamp Meta accepts. The caller now
 * passes the date the coach picked, and the `tooOld` flag travels back so the
 * screen can say the attribution is unreliable instead of implying it worked.
 */
async function sendWinToMeta(
  sheets: Awaited<ReturnType<typeof getSheetsClient>>["sheets"],
  sheetId: string,
  row: number,
  amount: number,
  closedAtMs: number,
): Promise<{ status: string; tooOld?: boolean; detail?: ProgramConversionResult }> {
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: sheetId,
    ranges: [`${SHEET_NAME}!1:1`, `${SHEET_NAME}!${row}:${row}`],
  });
  const header = ((res.data.valueRanges?.[0]?.values?.[0] ?? []) as string[]).map((c) => String(c ?? ""));
  const values = ((res.data.valueRanges?.[1]?.values?.[0] ?? []) as string[]).map((c) => String(c ?? ""));
  if (values.length === 0) return { status: "row_empty" };

  const metaIdx = indexOf(header, META_HEADER);
  if (cell(values, metaIdx)) {
    return { status: "already_sent" };
  }

  const leadId = cell(values, indexOf(header, "Lead ID")) || `row${row}`;
  const tsRaw = cell(values, 0);
  const leadCreatedAtMs = tsRaw ? Date.parse(tsRaw) : NaN;
  const name = cell(values, indexOf(header, "Name")) || cell(values, 2);
  const phone = cell(values, indexOf(header, "Phone")) || cell(values, 3);
  const email = cell(values, indexOf(header, "Email")) || cell(values, 4);

  // His own test row: Test Events when a valid code is set, otherwise not sent
  // and NOT stamped, so the row never claims Meta has it. A real client's sale
  // never carries a test code (lib/owner-filter metaRoutingFor).
  // normalizeSheetPhone: Sheets can hand back "98xxxxxxxx.0", which would hide
  // his test phone from the match.
  const routing = metaRoutingFor({ name, phone: normalizeSheetPhone(phone) || phone, email });
  if (!routing.send) return { status: "owner_test_skipped" };

  const detail = await sendProgramConversion({
    seed: leadId,
    amount,
    name,
    phone,
    email,
    ...(routing.testCode ? { testCode: routing.testCode } : {}),
    city: cell(values, indexOf(header, "City")),
    fbclid: cell(values, indexOf(header, "FBclid")),
    visitorId: cell(values, indexOf(header, "Visitor ID")),
    leadCreatedAtMs: Number.isFinite(leadCreatedAtMs) ? leadCreatedAtMs : undefined,
    closedAtMs,
  });

  if (!detail.success) return { status: "capi_failed", tooOld: detail.timestampAdjusted, detail };

  // Stamp the audit column only after Meta accepted the event, so a failure
  // leaves the win re-sendable rather than silently swallowed.
  const stampCol = await resolveOrAppendColumn(sheets, sheetId, META_HEADER);
  if (stampCol === null) return { status: "sent_unstamped", tooOld: detail.timestampAdjusted, detail };
  const stampLetter = numToCol(stampCol);
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      valueInputOption: "RAW",
      data: [
        { range: `${SHEET_NAME}!${stampLetter}1`, values: [[META_HEADER]] },
        {
          range: `${SHEET_NAME}!${stampLetter}${row}`,
          values: [[`${new Date().toISOString()}|${detail.eventName}|${amount}|${detail.eventId}`]],
        },
      ],
    },
  });

  return { status: "sent", tooOld: detail.timestampAdjusted, detail };
}

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  let body: { row?: number; field?: string; value?: string; rail?: string; /** ISO date the money actually arrived. Drives the sheet stamps AND the Meta event_time; defaults to now. */ paidAt?: string; /** What she actually paid today, when the close is on instalments. */ collected?: number | string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  const row = Number(body.row);
  const value = (body.value ?? "").toString().slice(0, 300);
  // Row 1 is headers — never writable. Sanity-cap the range.
  if (!Number.isInteger(row) || row < 2 || row > 100000) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  // Data-correction fields: header-resolved, Y-only, settle-only.
  const dataTitle = DATA_FIELDS[String(body.field ?? "").toLowerCase()];
  if (dataTitle) {
    if (value !== "Y") {
      return NextResponse.json({ error: "bad_value", hint: "only Y is accepted" }, { status: 400 });
    }
    try {
      const { sheets, sheetId } = await getSheetsClient();
      const col = await resolveOrAppendColumn(sheets, sheetId, dataTitle);
      if (col === null) {
        return NextResponse.json({ error: "reserved_column" }, { status: 400 });
      }
      await sheets.spreadsheets.values.update({
        spreadsheetId: sheetId,
        range: `${SHEET_NAME}!${numToCol(col)}${row}`,
        valueInputOption: "RAW",
        requestBody: { values: [["Y"]] },
      });
      return NextResponse.json({ ok: true, field: dataTitle, row, column: numToCol(col) });
    } catch (err) {
      console.error("[admin/mark] data correction failed:", err);
      return NextResponse.json({ error: "sheet_write_failed" }, { status: 500 });
    }
  }

  const field = FIELDS.includes(body.field as Field) ? (body.field as Field) : null;
  if (!field) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  if (field === "showed" && value !== "Y" && value !== "N") {
    return NextResponse.json({ error: "bad_value" }, { status: 400 });
  }
  // Two answers and no third. "unknown" is the blank cell, and a cell that can
  // hold free text is a column the rolling figure would have to guess about.
  if (field === "dmPresent" && value !== "yes" && value !== "no") {
    return NextResponse.json({ error: "bad_value" }, { status: 400 });
  }
  // Sequence steps store the SEND TIMESTAMP (ISO) so the dashboard can
  // compute speed-to-first-touch; legacy "Y" values remain valid.
  if (
    (field === "msg1" || field === "msg2" || field === "msg3") &&
    value !== "Y" &&
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?$/.test(value)
  ) {
    return NextResponse.json({ error: "bad_value" }, { status: 400 });
  }
  if (field === "closed" && !/^\d{0,8}(\.\d{1,2})?$/.test(value)) {
    return NextResponse.json({ error: "bad_value" }, { status: 400 });
  }
  if (field === "meetlink" && value && !/^https?:\/\/\S+$/.test(value)) {
    return NextResponse.json({ error: "bad_value" }, { status: 400 });
  }
  try {
    const { sheets, sheetId } = await getSheetsClient();
    // Resolved by header name — see the HEADERS comment for why fixed letters
    // silently corrupted payment columns.
    const colIndex = await resolveOrAppendColumn(sheets, sheetId, HEADERS[field]);
    if (colIndex === null) {
      return NextResponse.json({ error: "reserved_column" }, { status: 400 });
    }
    const colLetter = numToCol(colIndex);
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: {
        valueInputOption: "RAW",
        data: [
          { range: `${SHEET_NAME}!${colLetter}1`, values: [[HEADERS[field]]] },
          { range: `${SHEET_NAME}!${colLetter}${row}`, values: [[value]] },
        ],
      },
    });

    // A closed win is the highest-value signal the business produces. Send it.
    let meta: { status: string; tooOld?: boolean; detail?: ProgramConversionResult } | undefined;
    const amount = field === "closed" ? parseFloat(value) : NaN;
    // Resolved once, because the sheet stamp and the Meta event must agree on
    // the day the money arrived. A date in the future is the coach's phone
    // clock or a typo, never a real payment, so it falls back to now.
    const paidAtMs = body.paidAt && !Number.isNaN(Date.parse(body.paidAt)) ? Date.parse(body.paidAt) : Date.now();
    const closedAtMs = paidAtMs > Date.now() ? Date.now() : paidAtMs;
    const paidAt = new Date(closedAtMs).toISOString();
    // A recorded win IS a payment. Stamp the columns the CRM and dashboard read
    // for revenue, so UPI and bank-transfer fees stop being invisible. Rail and
    // date are optional; absent, the rail is "manual" and the date is now.
    if (field === "closed" && Number.isFinite(amount) && amount > 0) {
      try {
        const rail = (body.rail ?? "manual").toString().slice(0, 24);
        // Paid / Paid Amount stay as they are so the CRM, dashboard and digest
        // keep reading what they always read. But those columns were carrying
        // BOTH the Rs299 consult fee and a Rs15,000-30,000 programme close, so
        // a woman who paid both ended up with only the larger number and the
        // consult payment vanished. Revenue per ad was wrong by whichever one
        // got overwritten.
        //
        // The programme now also lands in columns of its own, and instalments
        // are recorded as contracted vs collected rather than one figure: a
        // client on 20k now plus 20k at day 21 is 40,000 contracted and 20,000
        // collected, and reporting either alone is a lie in one direction.
        const collected = Number.isFinite(Number(body.collected)) && Number(body.collected) > 0
          ? Number(body.collected)
          : amount;
        const writes: Array<[string, string]> = [
          ["Paid", "Y"], ["Paid Amount", String(amount)], ["Paid At", paidAt], ["Rail", rail],
          ["Programme Value", String(amount)],
          ["Programme Collected", String(collected)],
          ["Programme Closed At", paidAt],
          ["Payment Plan", collected < amount ? "instalments" : "full"],
        ];
        for (const [title, v] of writes) {
          const idx = await resolveOrAppendColumn(sheets, sheetId, title);
          if (idx == null) continue;
          await sheets.spreadsheets.values.update({
            spreadsheetId: sheetId, range: `${SHEET_NAME}!${numToCol(idx)}${row}`, valueInputOption: "RAW",
            requestBody: { values: [[v]] },
          });
        }
      } catch (payErr) {
        console.error("[admin/mark] paid stamp failed (swallowed):", payErr instanceof Error ? payErr.message : String(payErr));
      }
    }
    if (field === "closed" && Number.isFinite(amount) && amount > 0) {
      try {
        meta = await sendWinToMeta(sheets, sheetId, row, amount, closedAtMs);
        console.log(`[admin/mark] programme conversion row=${row} amount=${amount} status=${meta.status}`, meta.detail ?? "");
      } catch (metaErr) {
        // Fail OPEN — the sheet write above already succeeded and must stand.
        meta = { status: "error" };
        console.error("[admin/mark] programme conversion threw (swallowed):", metaErr);
      }
    }

    return NextResponse.json({ ok: true, ...(meta ? { meta } : {}) });
  } catch (err) {
    console.error("[admin/mark]", err);
    return NextResponse.json({ error: "sheet_write_failed" }, { status: 500 });
  }
}
