/**
 * lib/payment-purchase.ts — SERVER-ONLY. A confirmed Cashfree payment →
 * one Purchase to Meta, on the day she paid.
 *
 * app/api/cashfree-webhook calls sendPaymentSale after it has answered
 * Cashfree and stored the payment. It sends only when every one of these
 * holds; otherwise the payment stays a card on the desk (lib/pay-asks):
 *   - the payment is SALE_PAYMENT_MIN rupees or more;
 *   - it was not made on a /premium-plans form (isPlanPayment);
 *   - Cashfree's own message says when she paid, and that is inside Meta's 7
 *     days. The time sent is always that time, never the time of arrival;
 *   - the payment belongs to exactly one woman (lib/payment-owner), and one
 *     of her rows has a quiz behind it;
 *   - no row that could be hers already holds a sale, a "Meta Sent" stamp, or
 *     an earlier payment of that size. A fee paid in parts is therefore one
 *     Purchase, on the first part;
 *   - she is not test data. The owner's own test goes to Test Events or
 *     nowhere (lib/owner-filter metaRoutingFor, inside sendWinToMeta).
 *
 * The value is the amount she really paid. The send itself is
 * lib/record-sale-core sendWinToMeta, the one the desk's button uses: same
 * event id (program_<lead id>), same "Meta Sent" guard and stamp, same ledger.
 * Whichever comes first, the other finds the stamp and sends nothing.
 *
 * "Meta Sent" is a cell of one row, and a woman who filled the quiz twice has
 * two. After a send the stamp is copied to her other rows, so a sale marked
 * later on any of them is not sent again.
 *
 * It writes no sale cell: the agreed price is the owner's to enter.
 */
import { PLANS } from "../app/premium-plans/plans.ts";
import { headerIndex } from "./leads-columns.ts";
import { CLOSED_HEADER, IDENTITY_TITLES, META_SENT_HEADER, TOO_OLD_STATUS, openLeadsColumns, writeRowCells } from "./leads-mark.ts";
import type { SheetsClient } from "./lead-sheet.ts";
import { rowIdentity } from "./mark-identity.ts";
import { isTestIdentity } from "./metrics.ts";
import { isOwnerTestIdentity } from "./owner-filter.ts";
import { isStaleForMeta } from "./payment-date.ts";
import { SALE_PAYMENT_MIN, type PaymentOwner } from "./payment-owner.ts";
import { parseAmountCell } from "./payment-row.ts";
import { sendWinToMeta } from "./record-sale-core.ts";

export type PaymentSale = {
  sheets: SheetsClient;
  spreadsheetId: string;
  sheetName: string;
  owner: PaymentOwner;
  /** The row this payment was written on, and what its Paid Amount held before that. */
  paidRow: number;
  paidBefore: number;
  /** Cashfree's reference for the payment. */
  ref: string;
  amount: number;
  currency: string;
  /** When she paid, from Cashfree's message (lib/cashfree-payload paymentTimeMs). null: it did not say. */
  paidAtMs: number | null;
  nowMs: number;
};

/** Why nothing was sent. Any other status is sendWinOnce's own (lib/leads-mark). */
export type PaymentSaleHold =
  | "below_minimum"
  | "plan_payment"
  | "not_inr"
  | "no_payment_time"
  | typeof TOO_OLD_STATUS
  | "no_match"
  | "several_women"
  | "no_quiz_row"
  | "earlier_sale"
  | "test_data"
  | "error";

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const PLAN_FORMS = PLANS.map((p) => plain(`CFPay_${p.cashfree.split("/").pop() ?? ""}`));

/**
 * Was this paid on one of the /premium-plans forms? Cashfree's reference for a
 * hosted form is "CFPay_<form name>_<random>", and the form name is the last
 * part of the plan's payment link.
 */
export const isPlanPayment = (ref: string): boolean => PLAN_FORMS.some((form) => plain(ref).startsWith(form));

/** Send the sale behind this payment, once, or say why not. Never throws. */
export async function sendPaymentSale(p: PaymentSale): Promise<{ status: string }> {
  const hold = (status: PaymentSaleHold) => ({ status });
  if (!(p.amount >= SALE_PAYMENT_MIN)) return hold("below_minimum");
  if (isPlanPayment(p.ref)) return hold("plan_payment");
  if (p.currency.toUpperCase() !== "INR") return hold("not_inr");
  if (p.paidAtMs === null) return hold("no_payment_time");
  if (isStaleForMeta(p.paidAtMs, p.nowMs)) return hold(TOO_OLD_STATUS);
  if (p.owner.women === 0) return hold("no_match");
  if (p.owner.women > 1) return hold("several_women");
  const { saleRow } = p.owner;
  if (saleRow === null) return hold("no_quiz_row");

  try {
    const { sheets, spreadsheetId, sheetName } = p;
    const cols = await openLeadsColumns({ sheets, spreadsheetId, sheetName });
    const read = await sheets.spreadsheets.values.batchGet({
      spreadsheetId,
      ranges: p.owner.rows.map((row) => `${sheetName}!${row}:${row}`),
    });
    const values = new Map(p.owner.rows.map((row, i) => [row, ((read.data.valueRanges?.[i]?.values?.[0] ?? []) as unknown[]).map((c) => String(c ?? "").trim())]));
    const cell = (row: number, title: string) => {
      const i = headerIndex(cols.header, title);
      return i >= 0 ? values.get(row)?.[i] ?? "" : "";
    };
    const above0 = (s: string) => (parseAmountCell(s) ?? 0) > 0;
    const sold = p.owner.rows.some((row) => {
      const paid = row === p.paidRow ? p.paidBefore : parseAmountCell(cell(row, "Paid Amount")) ?? 0;
      return cell(row, META_SENT_HEADER) !== "" || above0(cell(row, CLOSED_HEADER)) || above0(cell(row, "Programme Value")) || paid >= SALE_PAYMENT_MIN;
    });
    if (sold) return hold("earlier_sale");

    const who = { name: cell(saleRow, "Name"), phone: cell(saleRow, "Phone"), email: cell(saleRow, "Email") };
    if (isTestIdentity(who) && !isOwnerTestIdentity(who)) return hold("test_data");

    const identity = rowIdentity(cell(saleRow, IDENTITY_TITLES.leadId), cell(saleRow, IDENTITY_TITLES.phone));
    const sent = await sendWinToMeta(sheets, spreadsheetId, sheetName, cols, saleRow, p.amount, p.paidAtMs, p.nowMs, identity);
    if (sent.status === "sent" && sent.detail) await stampHerOtherRows(p, cols, saleRow, sent.detail);
    return { status: sent.status };
  } catch (err) {
    console.error("[payment-purchase] not sent:", err instanceof Error ? err.message : String(err));
    return hold("error");
  }
}

/** Copies the "Meta Sent" stamp to every other row of hers, so none of them is sent a second time. Never throws: the sale is already sent. */
async function stampHerOtherRows(
  p: PaymentSale,
  cols: Awaited<ReturnType<typeof openLeadsColumns>>,
  saleRow: number,
  detail: { eventName: string; eventId: string },
): Promise<void> {
  const others = p.owner.own.filter((row) => row !== saleRow);
  if (others.length === 0) return;
  try {
    const at = await cols.resolve(META_SENT_HEADER);
    if (!at.ok) return;
    const value = `${new Date().toISOString()}|${detail.eventName}|${p.amount}|${detail.eventId}`;
    for (const row of others) {
      await writeRowCells({ sheets: p.sheets, spreadsheetId: p.spreadsheetId, sheetName: p.sheetName, row, cells: [{ index: at.index, value }] });
    }
  } catch (err) {
    console.error("[payment-purchase] her other rows not stamped:", err instanceof Error ? err.message : String(err));
  }
}
