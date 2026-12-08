/**
 * lib/confirm-sale.ts — PURE, and safe to import from a client component.
 *
 * The "Confirm this sale" card on Today (DATA-01, OPS-02): what one card
 * holds, the words on it, and the request its button posts.
 *
 * A Cashfree payment writes her row and the D1 payments table, and stops: no
 * event goes to Meta from the payment itself. The card asks the owner whether
 * that payment was her programme sale. His "yes" posts to /api/admin/mark,
 * the route every sale already goes through. This file adds no route to Meta
 * and no event: it only builds the same body the "Did she pay?" control
 * builds, with the amount and the date taken from the payment.
 *
 * Which payments get a card is decided on the server (lib/pay-asks.ts).
 */
import { markRequestBody } from "./mark-identity.ts";
import { isStaleForMeta } from "./payment-date.ts";

/** One payment waiting for his answer. `paidAt` is ISO; `orderRef` is the Cashfree reference. */
export type ConfirmSale =
  /** Her lead id is on the payment and in the sheet: the row, and who that row is (lib/mark-identity). */
  | { kind: "match"; orderRef: string; amount: number; paidAt: string; row: number; leadId: string; phoneLast4: string; first: string }
  /** No lead id on the payment, or one the sheet does not hold: amount and date only. Never matched by name. */
  | { kind: "unmatched"; orderRef: string; amount: number; paidAt: string };

/** booking_claims kind stored by "Not a programme sale" (uid = the order reference). */
export const NOT_A_SALE_KIND = "not_a_sale";
/** booking_claims kind stored when he hides an unmatched payment he has dealt with. */
export const PAYMENT_HANDLED_KIND = "payment_handled";
export const CONFIRM_SALE_ANSWERS = [NOT_A_SALE_KIND, PAYMENT_HANDLED_KIND] as const;
export type ConfirmSaleAnswer = (typeof CONFIRM_SALE_ANSWERS)[number];

/**
 * The body of POST /api/admin/confirm-sale, checked: which payment, and which
 * of the two answers. That route only stores the answer so the card stays
 * hidden; it writes no sheet cell and sends nothing.
 */
export function parseConfirmSaleAnswer(
  body: unknown,
): { ok: true; orderRef: string; answer: ConfirmSaleAnswer } | { ok: false; error: "order_ref_required" | "answer_invalid" } {
  const b = (body ?? {}) as { orderRef?: unknown; answer?: unknown };
  const orderRef = typeof b.orderRef === "string" ? b.orderRef.trim() : "";
  if (!orderRef || orderRef.length > 200) return { ok: false, error: "order_ref_required" };
  const answer = CONFIRM_SALE_ANSWERS.find((a) => a === b.answer);
  if (!answer) return { ok: false, error: "answer_invalid" };
  return { ok: true, orderRef, answer };
}

export const CONFIRM_SALE_WORDS = {
  title: "Confirm this sale",
  yes: "Yes, record the sale",
  notASale: "Not a programme sale",
  /** The tick on a payment older than 7 days: shown ticked, and locked. */
  tickOld: "Record only. Do not send to Meta (older than 7 days).",
  /** "Did she pay?" on a card whose call nobody has marked. */
  unmarkedReason: "Her call slot has passed. If she paid, mark it here. Mark whether she joined too.",
  /** "Did she pay?" for a booking with no row in the Leads sheet. */
  noRow: "No quiz row. If she came from the Instant Form, mark her in the CRM.",
  /** The button that hides an unmatched payment once he has marked it on her card. */
  unmatchedDone: "Done, hide this",
} as const;

let rupeeFmt: Intl.NumberFormat | null = null;
let dateFmt: Intl.DateTimeFormat | null = null;
const rupees = (n: number) => "₹" + (rupeeFmt ??= new Intl.NumberFormat("en-IN")).format(Math.round(n));
/** "3 Dec", on his calendar (IST). "" when the time cannot be read. */
function dayOf(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return (dateFmt ??= new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })).format(t);
}

/** "Cashfree received {amount} on {date} from {first}. Is this her programme payment?" */
export function confirmSaleLine(sale: { amount: number; paidAt: string; first: string }): string {
  return `Cashfree received ${rupees(sale.amount)} on ${dayOf(sale.paidAt)} from ${sale.first.trim() || "her"}. Is this her programme payment?`;
}

/** "Cashfree payment of {amount} on {date} has no lead id. Find her and mark the sale on her card." */
export function unmatchedPaymentLine(sale: { amount: number; paidAt: string }): string {
  return `Cashfree payment of ${rupees(sale.amount)} on ${dayOf(sale.paidAt)} has no lead id. Find her and mark the sale on her card.`;
}

/**
 * Is this payment older than 7 days at `nowMs`? Then the tick is shown ticked
 * and locked, and the sale is saved without being sent. The comparison is
 * lib/payment-date isStaleForMeta, the one the sale route and the sender use.
 */
export function confirmSaleIsOld(sale: { paidAt: string }, nowMs: number): boolean {
  const paid = Date.parse(sale.paidAt);
  return Number.isFinite(paid) && isStaleForMeta(paid, nowMs);
}

/**
 * The body "Yes, record the sale" posts to /api/admin/mark: her row, who that
 * row is, the amount and the date of the payment, and the rail. `recordOnly`
 * is the tick: on for a payment older than 7 days (confirmSaleIsOld), and
 * only then is the field sent.
 */
export function confirmSaleRequest(sale: Extract<ConfirmSale, { kind: "match" }>, recordOnly: boolean) {
  return markRequestBody(sale.row, sale, {
    field: "closed",
    // The route accepts up to two decimals.
    value: String(Math.round(sale.amount * 100) / 100),
    paidAt: sale.paidAt,
    rail: "cashfree",
    ...(recordOnly ? { recordOnly: true } : {}),
  });
}
