/**
 * lib/decode-gate.ts
 *
 * The /decode gate: what a woman is offered after her score, decided from her
 * answers. Three outcomes.
 *
 * "eligible": her score, then the call fee and the calendar.
 *
 * "nurture_timing" ("not now", D7, 28-Nov-2026). The timing question asks
 * when she would want to start. "Just exploring for now" sees exactly the same
 * score and no booking. She gets "Come back when you are ready.", an Instagram
 * follow (NURTURE_INSTAGRAM_URL below) and the way back to /decode. "In a
 * month or two" was held back too from 24-Dec-2026 until the call fee
 * (29-Dec-2026, owner): now she may pay and book, because the fee shows that
 * she means it. Her older rows still say nurture_timing, so savedGate() below
 * reads her answers before the saved outcome.
 *
 * "nurture_money" (7-Dec-2026, owner approved: the M of Aakash Varma's PUMA
 * filter). The budget question asks how much she can invest in her coaching.
 * It offers three ranges, "I'll decide on the call" and "Not right now"
 * (NURTURE_MONEY_ANSWER). The last one means she cannot pay for it at the moment. She
 * still finishes the quiz, still gives her name and number, is still saved as a
 * lead and still sees her score. She is NOT offered the booking: a sales call
 * with a woman who has just said she cannot pay takes an hour of both their
 * time and ends in a no. She gets a kind thank-you, free help (a client story
 * and Instagram) and a way back to /decode for when she is ready.
 *
 * WhatsApp says what the page says (offersBooking below). Neither gated woman
 * gets a booking nudge of any stage (lib/reminder-plan.ts), and her result
 * message is sent only as the utility template with no booking line
 * (sendQuizResult's resultOnly).
 *
 * Money outranks timing: a woman who says "Not right now" AND "Just exploring"
 * is money-gated. Every other budget answer, the three ranges
 * (lib/budget-answers.ts) and the older ones past leads hold, leaves the
 * decision to timing. "Yes, after I discuss it at home" (offered 24 to
 * 28-Dec-2026) is one of the older ones, and the decision-maker question is
 * never an input: a woman who needs to ask her husband is describing a delay,
 * not a refusal.
 *
 * The outcome is written to the sheet as "Gate Outcome", by header name, so the
 * cron (lib/reminder-plan.ts, lib/welcome-plan.ts) and the resume link
 * (lib/lead-lookup.ts) can tell the three apart. The desk reads it for one
 * thing: the WhatsApp draft for a gated woman carries no booking link
 * (lib/draft-message.ts). It shows her Budget answer as she gave it.
 *
 * Pure and side-effect free: the quiz, the sheet writer, the lead lookup and
 * the reminder cron all read the same functions rather than copies of a
 * string list.
 */


/** Sheet header for the outcome. Appended by header name, never by index. */
export const GATE_OUTCOME_HEADER = "Gate Outcome";

/**
 * Where a gated woman can follow along while she is not booking. Shown under
 * her score for both "nurture_timing" and "nurture_money".
 */
export const NURTURE_INSTAGRAM_URL = "https://www.instagram.com/heal_thyroid_with_swapnil/";

/** Where a gated woman, money or timing, comes back to when she is ready to book. */
export const NURTURE_MONEY_RETURN_PATH = "/decode";

export type GateOutcome = "eligible" | "nurture_timing" | "nurture_money";

/**
 * Whether an answer keeps the booking back. Both are off since 2-Jan-2027
 * (owner): every woman may pay the call fee and book, whatever she answered.
 * With one on, her answer works as described above.
 */
export const GATES: { money: boolean; timing: boolean } = { money: false, timing: false };

/** The timing answer that means "not now". Verbatim from the quiz. */
export const NURTURE_TIMING_ANSWERS: readonly string[] = ["Just exploring for now"];

/**
 * The budget answer that means "I cannot pay for coaching now": the same
 * string the quiz's budget question shows (lib/budget-answers.ts).
 * Written out here, not imported: with the import the build copies shared
 * code into every route and the worker grows. The gate test holds the two
 * equal.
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
 * take the booking and the nudges away from a legacy lead, a
 * renamed option or a dropped field, and nobody would see it happen.
 */
export function gateOutcome(answers: GateAnswers | null | undefined, on: typeof GATES = GATES): GateOutcome {
  if (on.money && norm(answers?.budget) === norm(NURTURE_MONEY_ANSWER)) return "nurture_money";
  const t = norm(answers?.timing);
  if (on.timing && t && NURTURE_TIMING_ANSWERS.some((a) => norm(a) === t)) return "nurture_timing";
  return "eligible";
}

/**
 * The gate of a saved quiz: her answers under today's rule, and the saved
 * outcome only when the row holds neither answer.
 */
export function savedGate(saved: GateAnswers & { outcome?: string | null }): GateOutcome {
  if (norm(saved.timing) || norm(saved.budget)) return gateOutcome(saved);
  return normalizeGateOutcome(saved.outcome) || "eligible";
}

/** What her own device kept, under today's rule: an outcome whose gate is off holds nothing back. "" when there is none. */
export function standingGate(kept: string | null | undefined, on: typeof GATES = GATES): GateOutcome | "" {
  const was = normalizeGateOutcome(kept);
  return (was === "nurture_money" && !on.money) || (was === "nurture_timing" && !on.timing) ? "eligible" : was;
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
 * True only for a row positively stamped nurture_timing (the timing "not now").
 * A blank cell is a lead from before the column existed, and must keep
 * behaving exactly as it did, which is what stops the cron from treating the
 * whole back catalogue as "not now" the first time it runs after a deploy.
 *
 * False for nurture_money: that is isMoneyGated. Use offersBooking to ask
 * whether she may be sent to the booking at all.
 */
export function isNurtureGated(cell: string | null | undefined): boolean {
  return normalizeGateOutcome(cell) === "nurture_timing";
}

/**
 * True only for a row positively stamped nurture_money ("Not right now" to the
 * budget question). A blank or unknown cell is never money-gated.
 */
export function isMoneyGated(cell: string | null | undefined): boolean {
  return normalizeGateOutcome(cell) === "nurture_money";
}

/**
 * May WhatsApp ask her to book? The one question every sender asks of her Gate
 * Outcome cell: false for both gated outcomes, because the page showed her no
 * booking. True for eligible and for a blank or unknown cell, so a lead from
 * before the column existed is treated exactly as before.
 */
export function offersBooking(cell: string | null | undefined): boolean {
  return !isMoneyGated(cell) && !isNurtureGated(cell);
}
