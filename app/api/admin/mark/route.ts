/**
 * POST /api/admin/mark
 *
 * Writes sale and sequence state from the dashboard back to the Leads sheet.
 * Every body also carries `leadId` and `phoneLast4`, who the desk read on that
 * row (see WHOSE ROW below):
 *   { row, field: "dmPresent", value: "yes" | "no" }   (decision-maker on the call)
 *   { row, field: "closed",   value: "<amount in ₹>", paidAt: "<ISO date paid>", recordOnly?: true }
 *   { row, field: "meetlink", value: "<google meet / zoom URL>" }
 *   { row, field: "msg1" | "msg2" | "msg3", value: "Y" }   (sequence step sent)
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
 * Marking a win now fires a Purchase conversion carrying the real amount and
 * the attribution captured at her first ad click (see lib/meta-conversion.ts).
 *
 * The send is best-effort: a Meta outage must never lose the coach's sheet
 * write. The result is returned so the dashboard can show what happened.
 *
 * The sale path (the rules, checks, write and send described below) is
 * lib/record-sale-core recordProgrammeSale, which the automatic sale job
 * (lib/jobs/sale-auto) calls too. lib/mark-purchase-payload.test.ts drives
 * this route and holds the Purchase request it sends to the byte.
 *
 * WHOSE ROW (SEC-05).
 * The desk sends back the Lead ID and the last 4 phone digits it was handed
 * with the row number (lib/mark-identity.ts). Before anything is written, for
 * every field, the route reads row 1 and that one row, finds "Lead ID" and
 * "Phone" by name, and compares (lib/leads-mark checkRowIdentity):
 *   - not the same woman  → 409 row_changed, nothing written, nothing sent;
 *   - row 1 has neither title to compare with → 503 identity_columns_missing.
 * A sale that is sent is compared once more inside sendWinOnce, on the read
 * the event is built from. The digits are never logged.
 *
 * A SALE NEEDS ITS DATE, AND AN OLD SALE IS RECORDED, NOT SENT (DATA-01).
 * The rules live in lib/record-only-sale.ts, where they are tested:
 *   - no `paidAt`                       → 400 paid_at_required, nothing written;
 *   - older than 7 days, no recordOnly  → 409 sale_too_old_for_meta, nothing written;
 *   - recordOnly: true                  → the sale cells and a "Meta Sent" cell
 *     reading `<time>|record_only|<amount>|<id>` go down in ONE write. Nothing
 *     is sent, now or later: sendWinOnce never sends a row that is stamped.
 *
 * ONE SALE, ONE PLACE (decision 4).
 * A sale ("closed" above 0) is marked here only on a row with a quiz behind
 * it (lib/sale-place isQuizRow). On any other row the route answers
 * 409 no_quiz_row with the desk's sentence: no cell is written and nothing is
 * sent. That sale is marked in the CRM. The row judged is the one the identity
 * check read, so this adds no read. Clearing a sale, and every other field,
 * work on any row as before.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, getSheetsClient, SHEET_NAME } from "../_lib";
import { colLetter } from "@/lib/lead-sheet";
import {
  CLOSED_HEADER,
  checkRowIdentity,
  openLeadsColumns,
  writeRowCells,
  type ColumnLookup,
  type RowIdentityCheck,
} from "@/lib/leads-mark";
import type { RowIdentity } from "@/lib/mark-identity";
import { parsePaidAt } from "@/lib/record-only-sale";
import { columnRefusal, identityRefusal, recordProgrammeSale, type MarkReply } from "@/lib/record-sale-core";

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
 *
 * Whether she joined her call is NOT written here (OPS-03). It has one record,
 * the Calls sheet, written by /api/admin/call-outcome. The Leads sheet keeps
 * its old attendance column and nothing writes it.
 */
const HEADERS = {
  closed: CLOSED_HEADER,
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

const reply = (r: MarkReply) => NextResponse.json(r.body, { status: r.status });

/** The response for a column that could not be found or added (lib/record-sale-core columnRefusal). */
function columnRefused(c: Extract<ColumnLookup, { ok: false }>) {
  return reply(columnRefusal(c));
}

/** The response for a row that failed the identity check. Nothing was written. */
function identityRefused(c: Extract<RowIdentityCheck, { ok: false }>) {
  return reply(identityRefusal(c));
}

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  let body: { row?: number; /** The row's Lead ID as the desk read it. "" for a row that has none. */ leadId?: string; /** The last 4 digits of the row's phone as the desk read it. */ phoneLast4?: string; field?: string; value?: string; rail?: string; /** ISO date the money actually arrived. Required for a sale: it drives the sheet stamps AND the Meta event_time. */ paidAt?: string; /** What she actually paid today, when the close is on instalments. */ collected?: number | string; /** Save the sale and do not send it to Meta. Read only for a sale. */ recordOnly?: boolean };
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
  // Who the desk read on this row. Compared with the row before any write.
  const sent: RowIdentity = {
    leadId: String(body.leadId ?? "").trim().slice(0, 80),
    phoneLast4: String(body.phoneLast4 ?? "").trim().slice(0, 8),
  };

  // Data-correction fields: header-resolved, Y-only, settle-only.
  const dataTitle = DATA_FIELDS[String(body.field ?? "").toLowerCase()];
  if (dataTitle) {
    if (value !== "Y") {
      return NextResponse.json({ error: "bad_value", hint: "only Y is accepted" }, { status: 400 });
    }
    try {
      const { sheets, sheetId } = await getSheetsClient();
      const cols = await openLeadsColumns({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME });
      const who = await checkRowIdentity({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, row, header: cols.header, sent });
      if (!who.ok) return identityRefused(who);
      const col = await cols.resolve(dataTitle);
      if (!col.ok) return columnRefused(col);
      await writeRowCells({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, row, cells: [{ index: col.index, value: "Y" }] });
      return NextResponse.json({ ok: true, field: dataTitle, row, column: colLetter(col.index) });
    } catch (err) {
      console.error("[admin/mark] data correction failed:", err);
      return NextResponse.json({ error: "sheet_write_failed" }, { status: 500 });
    }
  }

  const field = FIELDS.includes(body.field as Field) ? (body.field as Field) : null;
  if (!field) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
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
  // A sale is "closed" with an amount above 0. It is recorded, and sent to
  // Meta, by lib/record-sale-core, which also refuses it before the sheet is
  // opened when its date is missing or too old. One clock (nowMs) judges the
  // sale there and in the sender.
  const amount = field === "closed" ? parseFloat(value) : NaN;
  const isSale = field === "closed" && Number.isFinite(amount) && amount > 0;
  if (isSale) {
    return reply(
      await recordProgrammeSale(
        {
          row,
          sent,
          amount,
          value,
          paidAtMs: parsePaidAt(body.paidAt),
          recordOnly: body.recordOnly === true,
          collected: Number(body.collected),
          rail: body.rail === undefined ? undefined : String(body.rail),
          nowMs: Date.now(),
        },
        { open: getSheetsClient, sheetName: SHEET_NAME },
      ),
    );
  }
  try {
    const { sheets, sheetId } = await getSheetsClient();
    // Row 1 is read here once; every title below resolves against it. See
    // the HEADERS comment for why fixed letters silently corrupted payment
    // columns.
    const cols = await openLeadsColumns({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME });
    // Her row, read once, before a header is added or a cell is written.
    const who = await checkRowIdentity({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, row, header: cols.header, sent });
    if (!who.ok) return identityRefused(who);
    const col = await cols.resolve(HEADERS[field]);
    if (!col.ok) return columnRefused(col);
    // The value only. The header cell used to be written again here on every
    // call, which is how a title claimed by two taps at once ended up
    // carrying whichever tap wrote last.
    await writeRowCells({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, row, cells: [{ index: col.index, value }] });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[admin/mark]", err);
    return NextResponse.json({ error: "sheet_write_failed" }, { status: 500 });
  }
}
