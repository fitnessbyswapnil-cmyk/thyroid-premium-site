/**
 * lib/meta-custom-data.ts — PURE. The custom_data two server Meta events send.
 *
 * value and currency, and nothing else. Both events used to carry her quiz
 * result as well: QuizComplete sent the pattern score, the lead tier and a
 * decides_alone flag, and QualifiedSchedule sent the lead score. Those numbers
 * are built from her answers about a thyroid condition, and this dataset is
 * already flagged under Meta's health-data terms (lib/tracking-host.ts), which
 * restrict exactly that kind of custom data. The scores stay in the Leads
 * sheet, where the CRM reads them; Meta never needed them, because the score
 * only decides WHETHER QualifiedSchedule fires, never what it says.
 *
 * value and currency stay because Meta's data-quality check flags an event
 * that omits them. Both values are zero: neither moment earns anything.
 *
 * Builders rather than inline literals so lib/meta-custom-data.test.ts can pin
 * the exact keys, and a score cannot creep back into one send unnoticed.
 */
// Explicit .ts extension: `node --experimental-strip-types` (the test runner)
// resolves ESM paths literally. pricing.ts imports nothing.
import { CURRENCY, FREE_CALL_VALUE, LEAD_VALUE } from "../app/lib/pricing.ts";

export type ValueOnlyCustomData = { value: number; currency: string };

/** QuizComplete (quiz_<leadId>, /api/quiz-lead). Same worth as the Lead: 0. */
export function quizCompleteCustomData(): ValueOnlyCustomData {
  return { value: LEAD_VALUE, currency: CURRENCY };
}

/** QualifiedSchedule (qsched_<uid>, /api/cal-webhook). Same as its Schedule: 0. */
export function qualifiedScheduleCustomData(): ValueOnlyCustomData {
  return { value: FREE_CALL_VALUE, currency: CURRENCY };
}
