/**
 * lib/decode-gate.ts
 *
 * The /decode gate: what a woman is offered after her score, decided from her
 * answers. Three outcomes today, and a fourth behind a switch that is off.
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
 * is money-gated. Every other budget answer, including the lowest rupee
 * option and "I'll decide on the call", leaves the decision to timing exactly
 * as before: a low figure is usually "I do not want to over-commit before we
 * have spoken", and the decision-maker question is never an input (a woman who
 * needs to ask her husband is describing a delay, not a refusal).
 *
 * "nurture_exploring" (route B, QZ-03; built 9-Dec-2026 and SWITCHED OFF by
 * ROUTE_B_EXPLORING below). With the switch on, "Just exploring for now"
 * stops being a timing "not now" and becomes its own outcome: her score, then
 * a short screen with NO calendar that tells her a video is coming on
 * WhatsApp and that replying READY opens the calendar. With the switch off,
 * which is how this ships, she is a timing "not now" exactly as before. The
 * switch only decides what a NEW answer is stamped as. A row already stamped
 * nurture_exploring is read as that whatever the switch says, because the
 * stamp records the screen she was actually shown.
 *
 * "reopened" (GATE_REOPENED) is not an outcome of the quiz. It is what the
 * sheet says after she has replied READY: the WhatsApp side writes it over
 * her stamp, and it reads as eligible. It is the one value that may turn a
 * gated woman back into an eligible one.
 *
 * NOTHING HERE SENDS A MESSAGE. The video and the READY reply belong to the
 * WhatsApp work (Part B of the 8-Dec-2026 plan). The two hooks it needs are
 * isExploringGated (who is waiting for the video) and GATE_REOPENED (what to
 * write when she replies). Until both exist and are approved the switch stays
 * off: turning it on first would promise her a message that never comes.
 *
 * The outcome is written to the sheet as "Gate Outcome", by header name, so the
 * cron (lib/reminder-plan.ts, lib/welcome-plan.ts) and the resume link
 * (lib/lead-lookup.ts) can tell them apart. The CRM does not read this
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

export type GateOutcome = "eligible" | "nurture_timing" | "nurture_exploring" | "nurture_money";

/**
 * ROUTE B, THE OWNER'S SWITCH (QZ-03). false: "Just exploring for now" is a
 * timing "not now" and keeps the free booking, exactly as before this was
 * built. true: she gets the no-calendar screen and is stamped
 * nurture_exploring.
 *
 * Turn it on only when BOTH hold: the sales record shows what exploring leads
 * have been worth (DATA-01), and the WhatsApp video and READY reply are live
 * and approved. To switch it off again, set it back to false.
 */
export const ROUTE_B_EXPLORING: boolean = false;

/** The timing answer route B is for. Verbatim from the quiz. */
export const EXPLORING_ANSWER = "Just exploring for now";

/**
 * What the WhatsApp side writes into "Gate Outcome" when a gated woman
 * replies READY. Never produced by the quiz. Reads as eligible.
 */
export const GATE_REOPENED = "reopened";

/**
 * The timing answers that mean "not now" (the no-rush booking). Verbatim from
 * the quiz. With route B on, "Just exploring for now" is no longer one of
 * them: it has its own outcome.
 */
export function nurtureTimingAnswers(routeB: boolean = ROUTE_B_EXPLORING): readonly string[] {
  return routeB ? ["In a month or two"] : ["In a month or two", EXPLORING_ANSWER];
}

/** The same list, under the switch as it is set. */
export const NURTURE_TIMING_ANSWERS: readonly string[] = nurtureTimingAnswers();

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
 *
 * `routeB` is the switch, handed in so both sides of it can be tested. Every
 * caller leaves it out and gets ROUTE_B_EXPLORING.
 */
export function gateOutcome(answers: GateAnswers | null | undefined, routeB: boolean = ROUTE_B_EXPLORING): GateOutcome {
  if (norm(answers?.budget) === norm(NURTURE_MONEY_ANSWER)) return "nurture_money";
  const t = norm(answers?.timing);
  if (routeB && t === norm(EXPLORING_ANSWER)) return "nurture_exploring";
  if (t && nurtureTimingAnswers(routeB).some((a) => norm(a) === t)) return "nurture_timing";
  return "eligible";
}

/**
 * Parse a Gate Outcome cell. "" for a legacy row that predates the column.
 * "reopened" (she replied READY) reads as eligible; isReopenedGate tells the
 * two apart.
 */
export function normalizeGateOutcome(v: string | null | undefined): GateOutcome | "" {
  const s = norm(v);
  if (s === "nurture_money") return "nurture_money";
  if (s === "nurture_exploring") return "nurture_exploring";
  if (s === "nurture_timing") return "nurture_timing";
  if (s === "eligible" || s === GATE_REOPENED) return "eligible";
  return "";
}

/**
 * The more restrictive of several outcomes for the same woman: money, then
 * exploring, then timing, then eligible. The quiz uses it to combine what her
 * device, the sheet and her live answers say, so nothing can turn a gated
 * woman back into an eligible one. Blank and unknown values count for nothing.
 * (The one way back is a sheet stamp of "reopened", which the quiz handles
 * before it calls this.)
 */
export function strictestGateOutcome(...outcomes: (string | null | undefined)[]): GateOutcome {
  const seen = new Set(outcomes.map((o) => normalizeGateOutcome(o)));
  if (seen.has("nurture_money")) return "nurture_money";
  if (seen.has("nurture_exploring")) return "nurture_exploring";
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

/**
 * True only for a row positively stamped nurture_exploring (route B: "Just
 * exploring for now", answered while ROUTE_B_EXPLORING was on). She was shown
 * no calendar and told a video is coming. This is also how the WhatsApp side
 * finds who that video is for.
 */
export function isExploringGated(cell: string | null | undefined): boolean {
  return normalizeGateOutcome(cell) === "nurture_exploring";
}

/**
 * The shared answer to "was she shown NO booking?": money-gated or
 * exploring-gated. Every reader that must not ask her to book reads this one
 * function. No free booking nudge of any stage reaches her, and her quiz
 * result goes out only as the result itself, never as a fallback that asks
 * for the call. A blank, unknown, eligible, timing or reopened cell is never
 * booking-gated.
 */
export function isBookingGated(cell: string | null | undefined): boolean {
  return isMoneyGated(cell) || isExploringGated(cell);
}

/** True only for a cell the WhatsApp side stamped after her READY reply. */
export function isReopenedGate(cell: string | null | undefined): boolean {
  return norm(cell) === GATE_REOPENED;
}
