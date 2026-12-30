/**
 * lib/booked-page-family.ts. Whether /booking-confirmed should show
 * "Bring your husband or family if they decide with you".
 *
 * Her /decode quiz answer to "If you decide to go ahead, are you the one who
 * decides about the money?" decides it:
 *   "Yes, I decide on my own"                            → hidden
 *   "No, I need to discuss it with my spouse or family"  → shown
 *   "Yes, after I discuss it at home" to the budget question → shown, even if
 *   she then said she decides on her own (the quiz saved that answer instead).
 *   Offered until 28-Dec-2026, and still read from her device
 *   no answer (other funnels, direct visit, cleared storage, private mode,
 *   or an answer older than MONEY_DECISION_MAX_AGE_MS)    → shown
 *
 * Unknown shows the block on purpose, for the reason lib/decision-maker gives:
 * reading a shared decider as sole loses the call, reading a sole decider as
 * shared costs one sentence she can skip.
 *
 * HOW THE ANSWER GETS THERE (7-Dec-2026): the quiz clears its saved taps
 * (lib/decode-quiz-progress) the moment the gate makes her a lead, and the
 * /session-booked redirect carries only uid, date, time and name. So the quiz
 * saves this one answer on her device (rememberMoneyDecision, at the gate) and
 * the booked page reads it back (recallMoneyDecision). Display only: nothing
 * here is sent anywhere or touches tracking.
 *
 * The quiz keeps her answer about the thyroid report the same way
 * (rememberReport), for the pay screen of /session-booked (recallNoReport).
 */
import { BUDGET_DISCUSS } from "./budget-answers.ts";
import { classifyDecisionRole } from "./decision-maker.ts";

export const MONEY_DECISION_KEY = "decode_money_decision";
export const HAS_REPORT_KEY = "decode_has_report";

/** A booking normally follows the quiz within minutes; a week covers a woman
 *  who books from the WhatsApp resume link a few days later. */
export const MONEY_DECISION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function showFamilyBlock(decisionAnswer: string | null | undefined): boolean {
  const answer = decisionAnswer ?? "";
  return answer === BUDGET_DISCUSS || classifyDecisionRole(answer) !== "sole";
}

/**
 * True only when she SAID someone at home decides with her: any shared answer
 * to the decision question, or the budget answer "Yes, after I discuss it at
 * home", offered until 28-Dec-2026 and still read from her device. Unknown is
 * false here, unlike showFamilyBlock: the lines this switches on speak to her
 * as a couple ("You decide together").
 *
 * The quiz never asks who that person is ("my spouse or family", "at home"),
 * so everything written from this says "they" and "them", never "he".
 */
export function decidesTogether(decisionAnswer: string | null | undefined): boolean {
  const answer = decisionAnswer ?? "";
  return answer === BUDGET_DISCUSS || classifyDecisionRole(answer) === "shared";
}

type Store = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): Store | null {
  try { return window.localStorage; } catch { return null; }
}

/** Saves one answer. Every access is wrapped: private mode throws on the
 *  accessor itself, and that must cost her nothing. */
function remember(key: string, answer: string | null | undefined, now: number, store: Store | null): void {
  if (!answer || !store) return;
  try {
    store.setItem(key, JSON.stringify({ answer, at: now }));
  } catch { /* private mode, quota */ }
}

/** A saved answer, or "" when there is none, it is unreadable or stale. */
function recall(key: string, now: number, store: Store | null): string {
  if (!store) return "";
  try {
    const raw = store.getItem(key);
    if (!raw) return "";
    const v = JSON.parse(raw) as { answer?: unknown; at?: unknown };
    if (!v || typeof v.answer !== "string" || typeof v.at !== "number") return "";
    if (now - v.at > MONEY_DECISION_MAX_AGE_MS || v.at > now + 60_000) return "";
    return v.answer;
  } catch { return ""; }
}

export function rememberMoneyDecision(
  answer: string | null | undefined,
  now: number = Date.now(),
  store: Store | null = defaultStore(),
): void {
  remember(MONEY_DECISION_KEY, answer, now, store);
}

export function recallMoneyDecision(
  now: number = Date.now(),
  store: Store | null = defaultStore(),
): string {
  return recall(MONEY_DECISION_KEY, now, store);
}

/** Whether she has a thyroid report, as "yes" or "no". Her words are not kept. */
export function rememberReport(hasReport: boolean, now: number = Date.now(), store: Store | null = defaultStore()): void {
  remember(HAS_REPORT_KEY, hasReport ? "yes" : "no", now, store);
}

/** True only when she said on this device that she has no report. */
export function recallNoReport(now: number = Date.now(), store: Store | null = defaultStore()): boolean {
  return recall(HAS_REPORT_KEY, now, store) === "no";
}
