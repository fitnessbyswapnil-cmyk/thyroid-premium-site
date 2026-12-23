/**
 * lib/budget-rank.ts: PURE. Her budget answer as the Leads list on /admin
 * shows it: a rank for the "₹20k ready" filter, and a short label.
 *
 * Reads the answers of every quiz and form that has asked the question. The
 * /decode answers come from lib/budget-answers.
 */
import { BUDGET_DISCUSS, BUDGET_NOT_NOW, BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS } from "./budget-answers.ts";

/** She picks an answer, not a number, so rank by intent: 3 = can fund the
 *  ₹20,000, 2 = may need a gap closed first, 1 = under ₹10,000, 0 = undecided
 *  or not now. */
export function budgetRank(b: string): number {
  const t = (b || "").trim().toLowerCase();
  // The /decode quiz since 24-Dec-2026: the question itself states ₹20,000.
  if (t === BUDGET_ONE_PAYMENT.toLowerCase() || t === BUDGET_TWO_PARTS.toLowerCase()) return 3;
  if (t === BUDGET_DISCUSS.toLowerCase()) return 2;
  // Older quiz wording.
  if (t.includes("20,000 or more") || t.includes("20000 or more")) return 3;
  if (t.includes("10,000") && t.includes("20,000")) return 2;
  // The /decode quiz before 24-Dec-2026, and the old Cal.com form: "I can
  // invest ₹50,000 / ₹30,000 / ₹15,000". 30k and 50k both clear the programme
  // price; 15k sits under it, which is a real objection to prepare for rather
  // than a near-miss to round up.
  if (t.includes("50,000") || t.includes("50000") || t.includes("30,000") || t.includes("30000")) return 3;
  if (t.includes("15,000") || t.includes("15000")) return 2;
  if (t.includes("under")) return 1;
  return 0; // "I'd want to see the plan first", "I'll decide on the call", "Not right now"
}

/** The label in the Budget column. */
export function budgetShort(b: string): string {
  const t = (b || "").trim().toLowerCase();
  // Neither of these names an amount, so neither is shown as a bracket.
  if (t === BUDGET_DISCUSS.toLowerCase()) return "Asks at home";
  if (t === BUDGET_NOT_NOW.toLowerCase()) return "Not now";
  const r = budgetRank(b);
  return r === 3 ? "₹20k+" : r === 2 ? "₹10–20k" : r === 1 ? "<₹10k" : "Plan first";
}
