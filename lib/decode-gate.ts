/**
 * lib/decode-gate.ts
 *
 * The /decode gate: what a woman is offered after her score, decided from her
 * answers. Three outcomes.
 *
 * "eligible": her score, then the free booking.
 *
 * "nurture_timing" ("not now", D7, 28-Nov-2026). The timing question asks
 * when she would want to start. "In a month or two" and "Just exploring for
 * now" see exactly the same score and exactly the same free booking. What
 * changes is the framing and the follow-up:
 *
 *   - the page says there is no rush, and offers an Instagram follow for the
 *     woman who is not booking today (NURTURE_INSTAGRAM_URL below);
 *   - WhatsApp sends her only the day-3 free nudge, never the next-morning one
 *     (lib/reminder-plan.ts, FREE_NUDGE_STAGE1 / FREE_NUDGE_STAGE2). Asking a
 *     woman who just said "a month or two" to book again the next morning
 *     reads as not having listened.
 *
 * "nurture_money" (7-Dec-2026, owner approved: the M of Aakash Varma's PUMA
 * filter). The budget question says the coaching is paid and asks how much she
 * can invest. "Not right now" (NURTURE_MONEY_ANSWER) means she cannot pay for
 * it at the moment. She still finishes the quiz, still gives her name and
 * number, is still saved as a lead and still sees her score. She is NOT offered
 * the booking: a sales call with a woman who has just said she cannot pay takes
 * an hour of both their time and ends in a no. She gets a kind thank-you, free
 * help (a client story and Instagram) and a way back to /decode for when she
 * is ready. No WhatsApp booking nudge of any stage reaches her
 * (lib/reminder-plan.ts), and her result message is sent only as the utility
 * template with no booking line (sendQuizResult's resultOnly).
 *
 * Money outranks timing: a woman who says "Not right now" AND "Just exploring"
 * is money-gated. Every other budget answer, including "I can invest ₹15,000"
 * and "I'll decide on the call", leaves the decision to timing exactly as
 * before: Rs 15,000 is usually "I do not want to over-commit before we have
 * spoken", and the decision-maker question is never an input (a woman who
 * needs to ask her husband is describing a delay, not a refusal).
 *
 * The outcome is written to the sheet as "Gate Outcome", by header name, so the
 * cron (lib/reminder-plan.ts, lib/welcome-plan.ts) and the resume link
 * (lib/lead-lookup.ts) can tell the three apart. The CRM does not read this
 * column; it shows her Budget answer ("Not right now") as she gave it.
 *
 * Pure and side-effect free: the quiz, the sheet writer, the lead lookup and
 * the reminder cron all read the same functions rather than copies of a
 * string list.
 */

/** Sheet header for the outcome. Appended by header name, never by index. */
export const GATE_OUTCOME_HEADER = "Gate Outcome";

/**
 * Where a "not now" woman can follow along while she is not booking. Shown
 * under the booking for "nurture_timing", and as free help for
 * "nurture_money".
 */
export const NURTURE_INSTAGRAM_URL = "https://www.instagram.com/heal_thyroid_with_swapnil/";

/** Where a money-gated woman comes back to when she is ready to book. */
export const NURTURE_MONEY_RETURN_PATH = "/decode";

export type GateOutcome = "eligible" | "nurture_timing" | "nurture_money";

/** The two timing answers that mean "not now". Verbatim from the quiz. */
export const NURTURE_TIMING_ANSWERS: readonly string[] = [
  "In a month or two",
  "Just exploring for now",
];

/**
 * The budget answer that means "I cannot pay for coaching now". Verbatim from
 * the quiz's budget question (app/decode/DecodeQuiz.tsx); a test holds the two
 * identical.
 */
export const NURTURE_MONEY_ANSWER = "Not right now";

/** The answers the gate reads. Anything else she answered is not an input. */
export type GateAnswers = {
  timing?: string | null;
  budget?: string | null;
};

const norm = (v: string | null | undefined): string => (v ?? "").toString().trim().toLowerCase();

/**
 * Only the answers above gate. Anything else, INCLUDING an unanswered or
 * unrecognised answer, is eligible: a gate that fires on missing data would
 * take the booking or the next-morning nudge away from a legacy lead, a
 * renamed option or a dropped field, and nobody would see it happen.
 */
export function gateOutcome(answers: GateAnswers | null | undefined): GateOutcome {
  if (norm(answers?.budget) === norm(NURTURE_MONEY_ANSWER)) return "nurture_money";
  const t = norm(answers?.timing);
  if (t && NURTURE_TIMING_ANSWERS.some((a) => norm(a) === t)) return "nurture_timing";
  return "eligible";
}

/** Parse a Gate Outcome cell. "" for a legacy row that predates the column. */
export function normalizeGateOutcome(v: string | null | undefined): GateOutcome | "" {
  const s = norm(v);
  if (s === "nurture_money") return "nurture_money";
  if (s === "nurture_timing") return "nurture_timing";
  if (s === "eligible") return "eligible";
  return "";
}

/**
 * The more restrictive of several outcomes for the same woman: money, then
 * timing, then eligible. The quiz uses it to combine what her device, the sheet
 * and her live answers say, so nothing can turn a gated woman back into an
 * eligible one. Blank and unknown values count for nothing.
 */
export function strictestGateOutcome(...outcomes: (string | null | undefined)[]): GateOutcome {
  const seen = new Set(outcomes.map((o) => normalizeGateOutcome(o)));
  if (seen.has("nurture_money")) return "nurture_money";
  if (seen.has("nurture_timing")) return "nurture_timing";
  return "eligible";
}

/**
 * True only for a row positively stamped nurture_timing (the timing "not now").
 * A blank cell is a lead from before the column existed, and must keep
 * behaving exactly as it did, which is what stops the cron from treating the
 * whole back catalogue as "not now" the first time it runs after a deploy.
 *
 * Deliberately FALSE for nurture_money: the day-3 nudge that a timing "not
 * now" may receive must never reach a money-gated woman. Use isMoneyGated.
 */
export function isNurtureGated(cell: string | null | undefined): boolean {
  return normalizeGateOutcome(cell) === "nurture_timing";
}

/**
 * True only for a row positively stamped nurture_money ("Not right now" to the
 * budget question). No free booking nudge of any stage may reach her, and no
 * booking is shown to her. A blank or unknown cell is never money-gated.
 */
export function isMoneyGated(cell: string | null | undefined): boolean {
  return normalizeGateOutcome(cell) === "nurture_money";
}
