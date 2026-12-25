/**
 * lib/payment-owner.ts — PURE. Whose payment is this?
 *
 * A Cashfree payment is matched to the Leads rows by her lead id, then her
 * phone, then her email: the first of the three that any row holds decides.
 * The same phone on several rows is one woman who filled the quiz again. Rows
 * that hold different phones are different women, so a match on an email two
 * women share is no match: the payment is then a card on the desk, never a
 * guess.
 *
 * The answer names:
 *   - every row that could be hers (same phone or same email as a matched
 *     row), so a sale already on any of them is seen;
 *   - the one row a sale of hers is marked on: a row with a quiz behind it
 *     (lib/sale-place), the row the payment was written on when that is one,
 *     else her newest.
 *
 * app/api/cashfree-webhook stores that row's lead id with the payment in D1,
 * and lib/payment-purchase sends the sale from that row.
 */
import { PLACEHOLDER_EMAIL } from "./metrics.ts";
import { isQuizRow } from "./sale-place.ts";

/** A single payment of this much or more is a programme sale: Meta is told about it, and it gets a desk card. In rupees. */
export const SALE_PAYMENT_MIN = 10_000;

/** Whole columns of the Leads tab, as read. Index 0 is the header row, so index i is sheet row i + 1. */
export type LeadColumns = {
  leadIds: readonly string[];
  phones: readonly string[];
  emails: readonly string[];
  statuses: readonly string[];
};

export type PaymentOwner = {
  /** 0: no row matches. 1: one woman. 2: two women or more. */
  women: 0 | 1 | 2;
  /** Every sheet row that could be hers, lowest first. */
  rows: number[];
  /** Those of `rows` that hold her own phone or lead id. */
  own: number[];
  /** The row a sale of hers is marked on. null: she is not one woman, or none of her rows has a quiz behind it. */
  saleRow: number | null;
  /** The lead id on `saleRow`; without one, the lead id of the row the payment was written on. */
  leadId: string;
};

const NOBODY: PaymentOwner = { women: 0, rows: [], own: [], saleRow: null, leadId: "" };

const text = (v: unknown) => String(v ?? "").trim();
/** Sheets hands a phone back as "9000000001.0"; Cashfree sends +91. Ten digits, or "". */
const phoneKey = (v: unknown) => {
  const d = text(v).replace(/\.0$/, "").replace(/\D/g, "").slice(-10);
  return d.length === 10 ? d : "";
};
/** The shared placeholder address belongs to nobody. */
const emailKey = (v: unknown) => {
  const e = text(v).toLowerCase();
  return e === PLACEHOLDER_EMAIL ? "" : e;
};

/** `paidRow`: the sheet row the payment was written on, if any. */
export function whoPaid(
  cols: LeadColumns,
  payment: { leadId: string; phone: string; email: string },
  paidRow?: number,
): PaymentOwner {
  const height = Math.max(cols.leadIds.length, cols.phones.length, cols.emails.length);
  const rowsWhere = (test: (i: number) => boolean) => {
    const out: number[] = [];
    for (let i = 1; i < height; i++) if (test(i)) out.push(i);
    return out;
  };
  const wantId = text(payment.leadId);
  const wantPhone = phoneKey(payment.phone);
  const wantEmail = emailKey(payment.email);

  let matched = wantId ? rowsWhere((i) => text(cols.leadIds[i]) === wantId) : [];
  if (matched.length === 0 && wantPhone) matched = rowsWhere((i) => phoneKey(cols.phones[i]) === wantPhone);
  if (matched.length === 0 && wantEmail) matched = rowsWhere((i) => emailKey(cols.emails[i]) === wantEmail);
  if (matched.length === 0) return NOBODY;

  const phones = new Set(matched.map((i) => phoneKey(cols.phones[i])).filter(Boolean));
  const emails = new Set(matched.map((i) => emailKey(cols.emails[i])).filter(Boolean));
  const own = rowsWhere((i) => matched.includes(i) || phones.has(phoneKey(cols.phones[i])));
  const rows = rowsWhere((i) => own.includes(i) || emails.has(emailKey(cols.emails[i])));
  const sheetRow = (i: number) => i + 1;
  if (phones.size > 1) return { women: 2, rows: rows.map(sheetRow), own: own.map(sheetRow), saleRow: null, leadId: "" };

  const quiz = own.filter((i) => isQuizRow({ leadId: cols.leadIds[i], status: cols.statuses[i] }));
  const paidAt = paidRow === undefined ? -1 : paidRow - 1;
  const sale = quiz.includes(paidAt) ? paidAt : quiz[quiz.length - 1];
  const idFrom = sale ?? (own.includes(paidAt) ? paidAt : own[own.length - 1]);
  return {
    women: 1,
    rows: rows.map(sheetRow),
    own: own.map(sheetRow),
    saleRow: sale === undefined ? null : sheetRow(sale),
    leadId: text(cols.leadIds[idFrom]),
  };
}
