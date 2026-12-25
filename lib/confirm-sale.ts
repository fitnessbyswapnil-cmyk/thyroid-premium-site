/**
 * lib/confirm-sale.ts — PURE, and safe to import from a client component.
 *
 * The "Confirm this sale" card on Today (DATA-01, OPS-02): what one card
 * holds, the words on it, and the request its button posts.
 *
 * A Cashfree payment of ₹10,000 or more that belongs to one woman is sent to
 * Meta on its own (lib/payment-purchase). The card asks the owner whether the
 * payment was her programme sale, so the sale is recorded on her row; for a
 * payment that matches no woman, or more than one, it is the only way the sale
 * is found. His "yes" posts to /api/admin/mark, where the "Meta Sent" stamp
 * stops a second send. This file adds no route to Meta and no event: it only
 * builds the same body the "Did she pay?" control builds, with the amount and
 * the date taken from the payment.
 *
 * Which payments get a card is decided on the server (lib/pay-asks.ts).
 */
import { markRequestBody } from "./mark-identity.ts";
import { META_ATTRIBUTION_WINDOW_DAYS, isStaleForMeta } from "./payment-date.ts";

/** One payment waiting for his answer. `paidAt` is ISO; `orderRef` is the Cashfree reference. */
export type ConfirmSale =
  /** Her lead id is on the payment and in the sheet: the row, and who that row is (lib/mark-identity). */
  | { kind: "match"; orderRef: string; amount: number; paidAt: string; row: number; leadId: string; phoneLast4: string; first: string; /** Meta already has her sale. */ inMeta?: true }
  /** The payment matches no woman, or more than one: amount and date only. Never matched by name. */
  | { kind: "unmatched"; orderRef: string; amount: number; paidAt: string };

/** A sale recorded on her row that Meta has not received (lib/pay-asks salesNotInMeta). `paidAt` is ISO. */
export type SaleNotInMeta = { row: number; leadId: string; first: string; amount: number; paidAt: string };

/** A sale this many days old that Meta does not have gets a red line. */
export const META_LATE_DAYS = 2;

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
  /** The title when no one woman could be found for the payment. */
  titleUnmatched: "Is this a sale?",
  inMeta: "Meta already has this sale.",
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

/** "Cashfree received {amount} on {date}, and it does not match one woman in your leads. If it is a sale, find her and mark it on her card." */
export function unmatchedPaymentLine(sale: { amount: number; paidAt: string }): string {
  return `Cashfree received ${rupees(sale.amount)} on ${dayOf(sale.paidAt)}, and it does not match one woman in your leads. If it is a sale, find her and mark it on her card.`;
}

const DAY_MS = 86_400_000;

/** The last day Meta takes a sale paid at `paidAt`. */
const lastDayFor = (paidAt: string) => dayOf(new Date(Date.parse(paidAt) + META_ATTRIBUTION_WINDOW_DAYS * DAY_MS).toISOString());

/**
 * The red line on a card: the payment is 2 to 7 days old and Meta does not
 * have the sale. "" otherwise. An unmatched payment may already be marked on
 * her own card, so its line says what to do and not what Meta has.
 */
export function confirmSaleLateLine(sale: ConfirmSale, nowMs: number): string {
  const age = nowMs - Date.parse(sale.paidAt);
  if (!(age >= META_LATE_DAYS * DAY_MS) || confirmSaleIsOld(sale, nowMs)) return "";
  if (sale.kind === "unmatched") return `If it is a sale, mark it by ${lastDayFor(sale.paidAt)}. After that Meta does not take it.`;
  return sale.inMeta ? "" : `Meta does not have this sale yet. Meta takes it until ${lastDayFor(sale.paidAt)}.`;
}

/** The red line for a sale recorded on her row that Meta has not received. */
export function saleNotInMetaLine(sale: SaleNotInMeta): string {
  return `Meta does not have ${sale.first ? `${sale.first}'s` : "her"} sale of ${rupees(sale.amount)}, paid on ${dayOf(sale.paidAt)}. Save it again in the CRM by ${lastDayFor(sale.paidAt)}.`;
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
