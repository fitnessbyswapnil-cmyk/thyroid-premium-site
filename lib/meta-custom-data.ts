/**
 * lib/meta-custom-data.ts — PURE. The custom_data the server Meta events send.
 *
 * Five builders: QuizComplete, QualifiedSchedule and QualifiedLead (value and currency only),
 * Schedule and the programme Purchase (value, currency and a neutral content
 * label). Every sender takes its custom_data from here, so the labels live in
 * one place and lib/no-health-words.test.ts can check all of them.
 *
 * QuizComplete and QualifiedSchedule:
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

/** QualifiedLead (qlead_<leadId>, PUT /api/quiz-lead). Same worth as the Lead: 0. */
export function qualifiedLeadCustomData(): ValueOnlyCustomData {
  return { value: LEAD_VALUE, currency: CURRENCY };
}

// ── Content labels ───────────────────────────────────────────────────────────
// A label says which product the event is about: the call or the programme.
// It never names a condition. These three values are the only content labels
// in the system; app/lib/analytics.ts carries the same two for the browser.

/** content_name on Schedule: the free call. Same word in the dataLayer. */
export const CALL_CONTENT_NAME = "strategy_call";
/** content_name on the programme Purchase. */
export const PROGRAM_CONTENT_NAME = "coaching_program_3m";
/** content_category on the programme Purchase. */
export const PROGRAM_CONTENT_CATEGORY = "coaching_program";

export type ScheduleCustomData = { content_name: string; value: number; currency: string };

/**
 * Schedule (schedule_<uid>): /api/cal-webhook.
 * The call is free, so value is zero; see FREE_CALL_VALUE in app/lib/pricing.
 */
export function scheduleCustomData(): ScheduleCustomData {
  return { content_name: CALL_CONTENT_NAME, value: FREE_CALL_VALUE, currency: CURRENCY };
}

export type ProgramCustomData = {
  value: number;
  currency: string;
  content_name: string;
  content_category: string;
  predicted_ltv: number;
  num_items: number;
};

/**
 * The programme Purchase (program_<lead id>): lib/meta-conversion.ts.
 * value is the amount she paid. Meta's value models read predicted_ltv when
 * present; for a fixed-term programme the paid amount IS the realised value.
 */
export function programCustomData(input: {
  value: number;
  currency: string;
  predictedLtv: number;
}): ProgramCustomData {
  return {
    value: input.value,
    currency: input.currency,
    content_name: PROGRAM_CONTENT_NAME,
    content_category: PROGRAM_CONTENT_CATEGORY,
    predicted_ltv: input.predictedLtv,
    num_items: 1,
  };
}

// ── Health words ─────────────────────────────────────────────────────────────

/**
 * Words that describe her health. None may appear in an event name, a
 * custom_data value or a dataLayer push: an event says what happened (a call
 * was booked, a programme was bought), never anything about her.
 * The one list, read by the guard below and by lib/no-health-words.test.ts.
 */
export const HEALTH_WORDS = /thyroid|hypothyroid|hashimoto|tsh\b|pcos|pcod|diabet|medical|symptom|diagnos/i;

const isHealthWord = (v: unknown): boolean => typeof v === "string" && HEALTH_WORDS.test(v);

/**
 * The guard lib/server-tracking.ts runs on every custom_data just before it
 * is posted. A text value holding a health word is left out (a list keeps its
 * other entries); the event itself, its name, id, time and every other field
 * are untouched. `dropped` holds the KEY names only, for the log line.
 *
 * With nothing to drop it returns the very object it was given, so a clean
 * event is posted exactly as its builder made it.
 */
export function withoutHealthWords<T extends Record<string, unknown>>(
  customData: T,
): { customData: T | Record<string, unknown>; dropped: string[] } {
  const dropped: string[] = [];
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(customData)) {
    if (isHealthWord(value)) {
      dropped.push(key);
    } else if (Array.isArray(value) && value.some(isHealthWord)) {
      dropped.push(key);
      const kept = value.filter((v) => !isHealthWord(v));
      if (kept.length > 0) clean[key] = kept;
    } else {
      clean[key] = value;
    }
  }
  return dropped.length > 0 ? { customData: clean, dropped } : { customData, dropped };
}
