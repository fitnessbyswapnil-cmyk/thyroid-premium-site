/**
 * lib/budget-answers.ts: PURE. The /decode quiz's budget answers, written once.
 *
 * The quiz shows them, the Leads sheet stores them word for word, and the gate
 * and the three lead scores read them, so they all import them from here. Since
 * 28-Dec-2026 (owner) the question asks how much she can invest and the answers
 * are three ranges. Leads from before then hold the older answers, and every
 * reader still knows those.
 */

/** The three ranges. Each one means she can pay, and they all score the same. */
export const BUDGET_20_TO_30 = "₹20,000 to ₹30,000";
export const BUDGET_30_TO_50 = "₹30,000 to ₹50,000";
export const BUDGET_50_PLUS = "₹50,000 or more";
export const BUDGET_RANGES: readonly string[] = [BUDGET_20_TO_30, BUDGET_30_TO_50, BUDGET_50_PLUS];

/** She cannot say yet. Offered before 24-Dec-2026 and again since 2-Jan-2027 (owner). */
export const BUDGET_ON_CALL = "I'll decide on the call";

/** She cannot pay for coaching now (lib/decode-gate.ts, NURTURE_MONEY_ANSWER). */
export const BUDGET_NOT_NOW = "Not right now";

/** In the order the quiz lists them. */
export const BUDGET_ANSWERS: readonly string[] = [...BUDGET_RANGES, BUDGET_ON_CALL, BUDGET_NOT_NOW];

// What the quiz offered from 24 to 28-Dec-2026. No longer offered; still on the
// sheet, and for a few days on her device.
/** Can pay the full amount at once. Scores like a range. */
export const BUDGET_ONE_PAYMENT = "Yes, in one payment";
/** Can pay it in two parts. Scores like a range. */
export const BUDGET_TWO_PARTS = "Yes, in 2 parts";
/** Someone at home has a say. Scores like the old "I can invest ₹15,000", and
 *  she was asked whether that person can join the call. */
export const BUDGET_DISCUSS = "Yes, after I discuss it at home";
