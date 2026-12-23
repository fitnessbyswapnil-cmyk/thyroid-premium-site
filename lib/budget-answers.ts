/**
 * lib/budget-answers.ts: PURE. The /decode quiz's budget answers, written once.
 *
 * The quiz shows them, the Leads sheet stores them word for word, and the gate
 * and the three lead scores read them, so they all import them from here. The
 * wording changed on 24-Dec-2026, when the question began to state the price.
 * Leads from before then hold the old answers, and every reader still knows
 * those.
 */

/** Can pay the full amount at once. Scores like the old "I can invest ₹30,000". */
export const BUDGET_ONE_PAYMENT = "Yes, in one payment";
/** Can pay it in two parts. Scores like the old "I can invest ₹30,000". */
export const BUDGET_TWO_PARTS = "Yes, in 2 parts";
/** Someone at home has a say. Scores like the old "I can invest ₹15,000", and
 *  she is asked whether that person can join the call. */
export const BUDGET_DISCUSS = "Yes, after I discuss it at home";
/** The one answer that gates (lib/decode-gate.ts, NURTURE_MONEY_ANSWER). */
export const BUDGET_NOT_NOW = "Not right now";

/** In the order the quiz lists them. */
export const BUDGET_ANSWERS: readonly string[] = [
  BUDGET_ONE_PAYMENT,
  BUDGET_TWO_PARTS,
  BUDGET_DISCUSS,
  BUDGET_NOT_NOW,
];
