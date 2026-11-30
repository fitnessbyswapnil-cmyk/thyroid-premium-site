/**
 * lib/admin-drafts.ts — PURE. The two rules behind the Analytics tab's own
 * WhatsApp drafts (buildMessage in app/admin/AnalyticsDashboard.tsx), kept
 * here so they can be tested without rendering the tab.
 *
 * The consultation is free (D1, 28-Nov-2026). Those drafts were written when
 * it cost Rs 299: they linked the ₹299 Cashfree form and told a woman her slot
 * was "already paid for". Two things had to change with them:
 *
 *  1. Where she picks a slot. /session-booked opens its free calendar only for
 *     a lead id (app/api/booking-access). A bare link shows her the "your slot
 *     isn't confirmed yet" lock screen, and the in-app browser WhatsApp opens
 *     rarely has the quiz's local storage to fall back on. So the link carries
 *     her id, and a row with no id gets no link at all.
 *
 *  2. Who gets no draft. Since D6 every Cashfree payment is a programme
 *     payment, so a payment above the old ₹299 fee is money toward the
 *     programme even when it is not yet a win (₹5,000 alone, before the rest).
 *     A "book your free call" draft to her would be wrong; she gets none.
 */
import { CONSULT_MAX_AMOUNT } from "./metrics.ts";

export const SITE = "https://www.swapnilumbarkarfitness.in";

/** Her own free booking page, or null when the row has no lead id. */
export function rebookUrl(leadId: string | null | undefined): string | null {
  const id = String(leadId ?? "").trim();
  return id ? `${SITE}/session-booked?leadId=${encodeURIComponent(id)}` : null;
}

export type PaymentFacts = {
  /** "Closed ₹" — a sale the owner marked. */
  closedAmt: number | null;
  /** lib/metrics isWonRow, computed by /api/admin/dashboard. */
  won: boolean;
  /** Paid = Y on her row. */
  paid: boolean;
  /** Paid Amount on her row (her total since D6). */
  paidAmount: number | null;
};

/**
 * She has put money toward the programme: a marked sale, a won row, or any
 * payment above the old ₹299 fee. The threshold is lib/metrics'
 * CONSULT_MAX_AMOUNT, the same line that files ₹299-and-under payments as old
 * fees and tests, so the two can never disagree.
 */
export function isProgrammePayer(l: PaymentFacts): boolean {
  return (l.closedAmt ?? 0) > 0 || l.won || (l.paid && (l.paidAmount ?? 0) > CONSULT_MAX_AMOUNT);
}
