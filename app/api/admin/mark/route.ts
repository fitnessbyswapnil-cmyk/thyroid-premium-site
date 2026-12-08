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
 *   { row, field: "thyrowell" }   (retry her ThyroWell account only; see below)
 *
 * Every column is found BY HEADER NAME (lib/leads-mark.ts), never by letter.
 * Row 1 is read once per request. A title the sheet has never had (on
 * 28-Nov-2026 "Closed ₹" and "Programme Closed At" were missing) is added as
 * ONE header cell past the last column, the first time it is needed, and only
 * when row 1 read back at least as wide as the tab is known to be. Row 1 is
 * never rewritten, and a data write never touches it.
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
 *
 * MARKING A WIN ALSO OPENS HER THYROWELL ACCOUNT (lib/thyrowell-provision.ts).
 * After the Meta send, never instead of it and never before it, so the Purchase
 * keeps its timing. Best-effort the same way: once only (the "ThyroWell" guard
 * column), and its status comes back as `thyrowell` beside `meta`.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, getSheetsClient, SHEET_NAME } from "../_lib";
import { normalizeSheetPhone, sendProgramConversion, type ProgramConversionResult } from "@/lib/meta-conversion";
import { colLetter } from "@/lib/lead-sheet";
import {
  openLeadsColumns,
  programmeCloseCells,
  sendWinOnce,
  writeRowCells,
  type ColumnLookup,
  type LeadsColumns,
} from "@/lib/leads-mark";
import { metaRoutingFor } from "@/lib/owner-filter";
import { provisionWinOnce, retryProvision, thyrowellConfig, type ThyrowellResult } from "@/lib/thyrowell-provision";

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

/** The response for a column that could not be found or added. */
function columnRefused(c: Extract<ColumnLookup, { ok: false }>) {
  // R is frozen history; Booking Status / Session Date belong to /api/cal-webhook.
  if (c.reason === "reserved") return NextResponse.json({ error: "reserved_column" }, { status: 400 });
  // Row 1 read back narrower than the tab, so adding a header could land on a
  // live column. Nothing was written; trying again is safe.
  if (c.reason === "header_short") return NextResponse.json({ error: "header_read_short" }, { status: 503 });
  return NextResponse.json({ error: "sheet_write_failed" }, { status: 500 });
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
 *
 * The "Meta Sent" guard and stamp live in lib/leads-mark.ts (sendWinOnce), so
 * the rule that a re-marked win is never sent twice is tested there.
 */
async function sendWinToMeta(
  sheets: Awaited<ReturnType<typeof getSheetsClient>>["sheets"],
  sheetId: string,
  cols: LeadsColumns,
  row: number,
  amount: number,
  closedAtMs: number,
): Promise<{ status: string; tooOld?: boolean; detail?: ProgramConversionResult }> {
  return sendWinOnce({
    sheets,
    spreadsheetId: sheetId,
    sheetName: SHEET_NAME,
    row,
    amount,
    cols,
    send: async (lead) => {
      // His own test row: Test Events when a valid code is set, otherwise not
      // sent and NOT stamped (sendWinOnce stamps only after a real send), so
      // the row never claims Meta has it. A real client's sale never carries a
      // test code (lib/owner-filter metaRoutingFor).
      // normalizeSheetPhone: Sheets can hand back "98xxxxxxxx.0", which would
      // hide his test phone from the match.
      const routing = metaRoutingFor({
        name: lead.name,
        phone: normalizeSheetPhone(lead.phone) || lead.phone,
        email: lead.email,
      });
      if (!routing.send) return { skipped: "owner_test_skipped" };
      return sendProgramConversion({
        ...lead,
        amount,
        closedAtMs,
        ...(routing.testCode ? { testCode: routing.testCode } : {}),
      });
    },
  });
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
      const cols = await openLeadsColumns({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME });
      const col = await cols.resolve(dataTitle);
      if (!col.ok) return columnRefused(col);
      await writeRowCells({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, row, cells: [{ index: col.index, value: "Y" }] });
      return NextResponse.json({ ok: true, field: dataTitle, row, column: colLetter(col.index) });
    } catch (err) {
      console.error("[admin/mark] data correction failed:", err);
      return NextResponse.json({ error: "sheet_write_failed" }, { status: 500 });
    }
  }

  // "Retry" beside the ThyroWell line (lib/thyrowell-note). Provisioning only:
  // no amount, no Paid At / Programme Closed At, no Meta. Those were written
  // when the win was marked, and re-posting "closed" would re-stamp the dates
  // with today. Refused for a row that is not a paying client.
  if (body.field === "thyrowell") {
    try {
      const { sheets, sheetId } = await getSheetsClient();
      const cols = await openLeadsColumns({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME });
      const r = await retryProvision({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, row, cols, config: thyrowellConfig() });
      if ("refused" in r) {
        return NextResponse.json({ error: "not_closed", hint: "this row has no closed amount; mark the win first" }, { status: 400 });
      }
      return NextResponse.json({ ok: true, thyrowell: r });
    } catch (err) {
      console.error("[admin/mark] thyrowell retry failed:", err instanceof Error ? err.message : String(err));
      return NextResponse.json({ error: "sheet_read_failed", thyrowell: { status: "failed", reason: "error" } }, { status: 502 });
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
    // Row 1 is read here once; every title below resolves against it. See
    // the HEADERS comment for why fixed letters silently corrupted payment
    // columns.
    const cols = await openLeadsColumns({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME });
    const col = await cols.resolve(HEADERS[field]);
    if (!col.ok) return columnRefused(col);
    // The value only. The header cell used to be written again here on every
    // call, which is how a title claimed by two taps at once ended up
    // carrying whichever tap wrote last.
    await writeRowCells({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, row, cells: [{ index: col.index, value }] });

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
        const cells: { index: number; value: string }[] = [];
        for (const [title, v] of programmeCloseCells({ amount, collected, paidAt, rail })) {
          const c = await cols.resolve(title);
          if (c.ok) cells.push({ index: c.index, value: v });
          else console.warn(`[admin/mark] "${title}" not stamped (${c.reason})`);
        }
        await writeRowCells({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, row, cells });
      } catch (payErr) {
        console.error("[admin/mark] paid stamp failed (swallowed):", payErr instanceof Error ? payErr.message : String(payErr));
      }
    }
    if (field === "closed" && Number.isFinite(amount) && amount > 0) {
      try {
        meta = await sendWinToMeta(sheets, sheetId, cols, row, amount, closedAtMs);
        console.log(`[admin/mark] programme conversion row=${row} amount=${amount} status=${meta.status}`, meta.detail ?? "");
      } catch (metaErr) {
        // Fail OPEN — the sheet write above already succeeded and must stand.
        meta = { status: "error" };
        console.error("[admin/mark] programme conversion threw (swallowed):", metaErr);
      }
    }

    // Her ThyroWell login, after Meta has been told. Only email, name and phone
    // leave the sheet. Fail OPEN like Meta: the sheet write above must stand.
    let thyrowell: ThyrowellResult | undefined;
    if (field === "closed" && Number.isFinite(amount) && amount > 0) {
      try {
        thyrowell = await provisionWinOnce({
          sheets,
          spreadsheetId: sheetId,
          sheetName: SHEET_NAME,
          row,
          cols,
          config: thyrowellConfig(),
        });
      } catch (twErr) {
        thyrowell = { status: "failed", reason: "error" };
        console.error("[admin/mark] thyrowell provision threw (swallowed):", twErr instanceof Error ? twErr.message : String(twErr));
      }
    }

    return NextResponse.json({ ok: true, ...(meta ? { meta } : {}), ...(thyrowell ? { thyrowell } : {}) });
  } catch (err) {
    console.error("[admin/mark]", err);
    return NextResponse.json({ error: "sheet_write_failed" }, { status: 500 });
  }
}
