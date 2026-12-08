/**
 * lib/sale-place.ts — PURE, and safe to import from a client component.
 *
 * One sale is marked in one place (decision 4). On the site a programme sale
 * is marked only on a Leads row that has a quiz behind it. A row that has none
 * is marked in the CRM, so the same sale is never entered in both.
 *
 * Three kinds of row have no quiz behind them:
 *   - the Lead ID is empty;
 *   - the Lead ID starts with "cal_": the booking webhook made the row for a
 *     woman who booked without a quiz row (lib/booking-state);
 *   - the Status ends with "|orphan": the payment webhook made the row for a
 *     payment that matched no lead (app/api/cashfree-webhook).
 *
 * EVERY OTHER SHAPE IS A QUIZ ROW. Only "dq_…" and "sched_…" ids are minted
 * today, and older rows may hold other shapes. A rule that passed only today's
 * two prefixes could refuse a real sale on an older quiz row, so an unknown
 * shape behaves exactly as it did before this rule existed.
 *
 * This file holds the rule and the words. POST /api/admin/mark applies it to
 * the row as it reads it (lib/leads-mark rowHasQuiz); the desk uses it only to
 * show the note instead of the amount fields. To change what is refused,
 * change isQuizRow: it is the single place.
 */

/** What /api/admin/mark answers, with 409, for a sale on a row with no quiz behind it. Nothing is written. */
export const NO_QUIZ_ROW_ERROR = "no_quiz_row";

/** The note on her card, and the route's message. */
export const NO_QUIZ_ROW_MESSAGE = "No quiz row. If she came from the Instant Form, mark her in the CRM.";

/** The Today button for such a row: not a question, because it cannot be answered there. */
export const NO_QUIZ_ROW_LABEL = "Paid? Mark her in the CRM";

/** The Lead ID the booking webhook gives a row it had to create: `cal_<booking uid>`. */
export const DIRECT_BOOKING_ID_PREFIX = "cal_";

/** How the payment webhook ends the Status of a row it had to create. */
export const ORPHAN_STATUS_SUFFIX = "|orphan";

/**
 * A "Did she pay?" entry whose sale is not marked on the site: the booking has
 * no Leads row at all, or its row has no quiz behind it.
 */
export function markedElsewhere(ask: { row: number | null; noQuizRow?: boolean }): boolean {
  return ask.row === null || ask.noQuizRow === true;
}

/** Does this row have a quiz behind it? `leadId` and `status` are the row's own "Lead ID" and "Status" cells. */
export function isQuizRow(row: { leadId: unknown; status: unknown }): boolean {
  const leadId = String(row.leadId ?? "").trim();
  if (!leadId) return false;
  if (leadId.startsWith(DIRECT_BOOKING_ID_PREFIX)) return false;
  if (String(row.status ?? "").trim().endsWith(ORPHAN_STATUS_SUFFIX)) return false;
  return true;
}
