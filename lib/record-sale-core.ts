/**
 * lib/record-sale-core.ts — SERVER-ONLY. Recording one programme sale on her
 * Leads row and sending it to Meta as Purchase: the sale path of
 * POST /api/admin/mark, moved here so the automatic sale job
 * (lib/jobs/sale-auto.ts) records a sale through exactly the same steps as
 * the desk's "Paid ₹" and "Yes, record the sale" buttons.
 *
 * The steps, in order (the route's own header explains each rule):
 *  1. The two rules before anything is read (lib/record-only-sale): no date
 *     → 400 paid_at_required; older than 7 days and not record-only → 409.
 *  2. Row 1 read once (lib/leads-mark openLeadsColumns), then her row, checked
 *     against who the caller says it is (SEC-05) → 409 row_changed / 503.
 *  3. One sale, one place: a row with no quiz behind it → 409 no_quiz_row.
 *  4. The sale and its programme cells in ONE write (planSaleWrite), with the
 *     "Meta Sent" stamp in that same write for a record-only sale.
 *  5. Purchase through lib/leads-mark sendWinOnce, which reads her row again,
 *     refuses a row already stamped, and stamps only after Meta accepted.
 *     The owner's own row goes to Test Events or nowhere (routeMetaSend).
 *     One Purchase per woman: a sale another row of hers already sent, or is
 *     still sending, is not sent again, and a sent one is stamped on every row
 *     of hers (lib/program-sent).
 *     The event id is programEventId of her Lead ID; the event time is the
 *     day she paid; the D1 ledger refuses an event id Meta already has. The
 *     value is the amount she really paid: on a part payment, what was
 *     received now, while the sheet keeps the full agreed price.
 *
 * Nothing here is new: the code is the route's, with its replies returned as
 * { status, body } instead of NextResponse, so a caller that is not a route
 * can read them. lib/mark-purchase-payload.test.ts drives the route and holds
 * the Purchase request it sends to the byte.
 *
 * Never throws: a failure after the sheet is opened answers 500
 * sheet_write_failed, as the route always has.
 */
import { normalizeSheetPhone, programEventId, sendProgramConversion, type ProgramConversionResult } from "./meta-conversion.ts";
import { headerIndex } from "./leads-columns.ts";
import type { SheetsClient } from "./lead-sheet.ts";
import {
  CLOSED_HEADER,
  META_SENT_HEADER,
  checkRowIdentity,
  openLeadsColumns,
  rowHasQuiz,
  sendWinOnce,
  writeRowCells,
  type ColumnLookup,
  type LeadsColumns,
  type RowIdentityCheck,
} from "./leads-mark.ts";
import { ROW_CHANGED_ERROR, type RowIdentity } from "./mark-identity.ts";
import { routeMetaSend } from "./meta-test-code.ts";
import { heldByOtherRow, otherRowsOf, stampHerRows, writeStamps, type Her, type LeadsTab } from "./program-sent.ts";
import { planSaleWrite, RECORD_ONLY_STATUS, saleRefusal, SALE_REFUSAL_REPLY } from "./record-only-sale.ts";
import { NO_QUIZ_ROW_ERROR, NO_QUIZ_ROW_MESSAGE } from "./sale-place.ts";

/** What the route answers: an HTTP status and its JSON body. */
export type MarkReply = { status: number; body: Record<string, unknown> };

/** The reply for a column that could not be found or added. */
export function columnRefusal(c: Extract<ColumnLookup, { ok: false }>): MarkReply {
  // R is frozen history; Booking Status / Session Date belong to /api/cal-webhook.
  if (c.reason === "reserved") return { status: 400, body: { error: "reserved_column" } };
  // Row 1 read back narrower than the tab, so adding a header could land on a
  // live column. Nothing was written; trying again is safe.
  if (c.reason === "header_short") return { status: 503, body: { error: "header_read_short" } };
  return { status: 500, body: { error: "sheet_write_failed" } };
}

/** The reply for a row that failed the identity check. Nothing was written. */
export function identityRefusal(c: Extract<RowIdentityCheck, { ok: false }>): MarkReply {
  if (c.reason === "identity_columns") return { status: 503, body: { error: "identity_columns_missing" } };
  return { status: 409, body: { error: ROW_CHANGED_ERROR } };
}

/** Her Leads tab: how to open it, and its name. */
export type SaleSheet = {
  open: () => Promise<{ sheets: SheetsClient; sheetId: string }>;
  sheetName: string;
};

/** One programme sale, as the route reads it from the request. */
export type ProgrammeSale = {
  /** Her sheet row. */
  row: number;
  /** Who the caller says that row is (lib/mark-identity). Compared before any write, and again before the send. */
  sent: RowIdentity;
  /** The full agreed price, above 0. */
  amount: number;
  /** The amount exactly as posted, for the sale cell. */
  value: string;
  /** When the money arrived (lib/record-only-sale parsePaidAt). null: none given. */
  paidAtMs: number | null;
  /** Save the sale and do not send it to Meta. */
  recordOnly: boolean;
  /** What she paid now, when the close is on instalments. NaN or 0: the whole amount. */
  collected: number;
  rail: string | undefined;
  /** The caller's one clock: it judges the sale's age here and in the sender. */
  nowMs: number;
};

type MetaOutcome = { status: string; tooOld?: boolean; detail?: ProgramConversionResult };

/**
 * Read the lead's row and fire the programme conversion. Two callers: the
 * desk's sale below, and a confirmed Cashfree payment (lib/payment-purchase).
 *
 * `amount` is what she really paid, the value Meta receives.
 *
 * `closedAtMs` is WHEN THE MONEY CHANGED HANDS, not when the coach got round to
 * tapping the button: the date he picked, which the route requires. `nowMs` is
 * the route's own clock, the one it judged the sale's age with, so the sender
 * judges the same sale by the same moment. A sale older than 7 days never gets
 * here; if one did, the sender would answer too_old_not_sent and send nothing.
 *
 * The "Meta Sent" guard and stamp live in lib/leads-mark.ts (sendWinOnce), so
 * the rule that a re-marked win is never sent twice is tested there. Her other
 * rows are asked just before the send and stamped after it (lib/program-sent).
 * A Test Events send is not held back by them: it is no sale of hers.
 */
export async function sendWinToMeta(
  sheets: SheetsClient,
  sheetId: string,
  sheetName: string,
  cols: LeadsColumns,
  row: number,
  amount: number,
  closedAtMs: number,
  nowMs: number,
  identity: RowIdentity,
): Promise<MetaOutcome> {
  const tab: LeadsTab = { sheets, spreadsheetId: sheetId, sheetName, header: cols.header };
  /** Who the row being sent says she is, and whether it is known to be her only one. */
  const her: { who?: Her; oneRow?: boolean } = {};
  return sendWinOnce({
    sheets,
    spreadsheetId: sheetId,
    sheetName,
    row,
    amount,
    cols,
    identity,
    send: async (lead) => {
      // His own test row: Test Events when a code is saved, otherwise not
      // sent and NOT stamped (sendWinOnce stamps only after a real send), so
      // the row never claims Meta has it. A real client's sale never carries a
      // test code (lib/meta-test-code routeMetaSend).
      // normalizeSheetPhone: Sheets can hand back "98xxxxxxxx.0", which would
      // hide his test phone from the match.
      const routing = await routeMetaSend({
        name: lead.name,
        phone: normalizeSheetPhone(lead.phone) || lead.phone,
        email: lead.email,
      });
      if (!routing.send) return { skipped: "owner_test_skipped" };
      her.who = { leadId: lead.seed, phone: lead.phone };
      const others = await otherRowsOf(tab, row, her.who);
      her.oneRow = others?.length === 0;
      const held = others && !routing.testCode ? await heldByOtherRow(others, lead.seed) : null;
      if (held) {
        // Meta has the sale: this row, and any other of hers without it, carries the stamp too.
        if (held.stamp) await writeStamps(tab, new Map([row, ...others!.filter((r) => !r.metaSent).map((r) => r.row)].map((r) => [r, held.stamp!])));
        return { skipped: held.status };
      }
      return sendProgramConversion({
        ...lead,
        amount,
        closedAtMs,
        ...(routing.testCode ? { testCode: routing.testCode } : {}),
      }, nowMs);
    },
    onStamped: async ({ eventName, eventId }: ProgramConversionResult) => {
      if (her.who && !her.oneRow) await stampHerRows(tab, [{ ...her.who, eventName, eventId, amount }]);
    },
  });
}

/** Record one programme sale on her row, and send it to Meta unless it is record-only. Never throws. */
export async function recordProgrammeSale(sale: ProgrammeSale, sheet: SaleSheet): Promise<MarkReply> {
  const { row, sent, amount, nowMs, paidAtMs, recordOnly } = sale;
  const { sheetName } = sheet;
  // A sale's two rules come first, before the sheet is opened, so a refused
  // sale writes nothing at all, not even a header.
  const refused = saleRefusal({ paidAtMs, nowMs, recordOnly });
  if (refused) return SALE_REFUSAL_REPLY[refused];
  try {
    const { sheets, sheetId } = await sheet.open();
    // Row 1 is read here once; every title below resolves against it.
    const cols = await openLeadsColumns({ sheets, spreadsheetId: sheetId, sheetName });
    // Her row, read once, before a header is added or a cell is written.
    // One sale, one place: a sale is then marked only on a row with a quiz
    // behind it, judged on this same read, so a refused sale writes nothing
    // and sends nothing.
    const who = await checkRowIdentity({ sheets, spreadsheetId: sheetId, sheetName, row, header: cols.header, sent });
    if (!who.ok) return identityRefusal(who);
    if (!rowHasQuiz(cols.header, who.values)) {
      return { status: 409, body: { error: NO_QUIZ_ROW_ERROR, message: NO_QUIZ_ROW_MESSAGE } };
    }
    const col = await cols.resolve(CLOSED_HEADER);
    if (!col.ok) return columnRefusal(col);

    // A record-only sale needs her row: its stamp carries her lead id, and a
    // "Meta Sent" cell that already holds a value is left as it is. The row is
    // the one the identity check just read.
    let metaSentCell = "";
    let seed = `row${row}`;
    if (recordOnly) {
      const hers = who.values;
      if (hers.every((c) => !c)) return { status: 400, body: { error: "row_empty" } };
      const at = (title: string) => {
        const i = headerIndex(cols.header, title);
        return i >= 0 ? hers[i] ?? "" : "";
      };
      metaSentCell = at(META_SENT_HEADER);
      seed = at("Lead ID") || seed;
    }

    // A recorded win IS a payment. The plan (lib/record-only-sale) holds the
    // sale cell and the columns the CRM and dashboard read for revenue: Paid /
    // Paid Amount / Paid At as they always were, and the programme's own
    // columns, with instalments as contracted vs collected (20k now plus 20k
    // at day 21 is 40,000 contracted and 20,000 collected). A record-only sale
    // also carries its "Meta Sent" stamp. All of it is ONE write to her row.
    const plan = planSaleWrite({
      amount,
      paidAtMs,
      nowMs,
      recordOnly,
      metaSentCell,
      eventId: programEventId(seed),
      collected: sale.collected,
      rail: sale.rail,
      closedCell: sale.value,
    });
    if (plan.action === "refuse") return SALE_REFUSAL_REPLY[plan.error];
    const cells: { index: number; value: string }[] = [];
    for (const [title, v] of plan.cells) {
      const c = title === CLOSED_HEADER ? col : await cols.resolve(title);
      if (c.ok) cells.push({ index: c.index, value: v });
      // No stamp, no record-only sale: the stamp is what keeps it out of Meta.
      else if (title === META_SENT_HEADER) return columnRefusal(c);
      else console.warn(`[admin/mark] "${title}" not stamped (${c.reason})`);
    }
    await writeRowCells({ sheets, spreadsheetId: sheetId, sheetName, row, cells });

    if (!plan.sendToMeta) {
      console.log(`[admin/mark] programme sale recorded only row=${row} amount=${amount}`);
      return { status: 200, body: { ok: true, meta: { status: RECORD_ONLY_STATUS } } };
    }

    // A closed win is the highest-value signal the business produces. Send it.
    let meta: MetaOutcome | undefined;
    try {
      const received = sale.collected > 0 && sale.collected < amount ? sale.collected : amount;
      meta = await sendWinToMeta(sheets, sheetId, sheetName, cols, row, received, plan.closedAtMs, nowMs, sent);
      console.log(`[admin/mark] programme conversion row=${row} amount=${received} status=${meta.status}`, meta.detail ?? "");
    } catch (metaErr) {
      // Fail OPEN — the sheet write above already succeeded and must stand.
      meta = { status: "error" };
      console.error("[admin/mark] programme conversion threw (swallowed):", metaErr);
    }

    return { status: 200, body: { ok: true, ...(meta ? { meta } : {}) } };
  } catch (err) {
    console.error("[admin/mark]", err);
    return { status: 500, body: { error: "sheet_write_failed" } };
  }
}
