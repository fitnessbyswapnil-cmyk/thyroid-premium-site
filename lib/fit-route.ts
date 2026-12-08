/**
 * lib/fit-route.ts: PURE. Which of three routes a quiz lead is on (QZ-03,
 * CALL-04), stored on her Leads row as "Fit": A, B or C.
 *
 * The coach needs five facts before he gives a woman an hour: she is
 * diagnosed and on medicine; who decides about the money; her budget band;
 * she is not inside another paid programme; she is fine with video. The quiz
 * asks the first four. The fifth is not a quiz question (the camera rule
 * belongs in the booking confirmation message).
 *
 *   B  she is "Just exploring for now", or she fails two or more of the four
 *      facts the quiz asks.
 *   C  the money decision is shared and she said she will come alone. She
 *      keeps her booking and is asked to bring them for the last 15 minutes.
 *   A  everyone else: the 60-minute call, as before.
 * B is checked first, then C.
 *
 * WHAT THE LETTER DOES TODAY. It is written to her row so the coach can see
 * it, and C adds one line above her booking. It takes nothing away from
 * anyone: every route still gets the calendar. The one thing that can remove
 * the calendar for an exploring lead is the switch in lib/decode-gate.ts
 * (ROUTE_B_EXPLORING), which is off, and which reads only her timing answer.
 * A woman who is B because she fails two facts keeps her booking either way.
 *
 * The letter stays in the sheet and on her own device. It is never sent to
 * Meta, never put in a URL and never pushed to analytics.
 *
 * An unanswered question is never a failed fact: a row from before a question
 * existed, or from another entry point, is not marked down for it.
 */
import { budgetBand } from "./budget-bands.ts";
import { classifyDecisionRole, classifyPartnerOnCall } from "./decision-maker.ts";
import { EXPLORING_ANSWER } from "./decode-gate.ts";

export type FitRoute = "A" | "B" | "C";

/** Sheet header for the route. Appended by header name, never by index. */
export const FIT_HEADER = "Fit";

/** The quiz's diagnosis option that passes the first fact. Verbatim. */
export const DIAGNOSED_ON_MEDICINE = "Yes, hypothyroid and on medication";

/**
 * The "another programme" question (new on 9-Dec-2026; it took the place of
 * the profession question, so the quiz is still twelve questions). Only the
 * last answer fails the fact: a programme that ends this month is not in the
 * way of starting.
 */
export const OTHER_PROGRAMME_QUESTION = "Are you in another paid weight-loss programme right now?";
export const OTHER_PROGRAMME_OPTIONS = ["No", "Yes, it ends this month", "Yes, for a while longer"] as const;
export const OTHER_PROGRAMME_BLOCKS: (typeof OTHER_PROGRAMME_OPTIONS)[number] = "Yes, for a while longer";

/** How many failed facts send her to route B. */
export const ROUTE_B_FAILED_FACTS = 2;

/** Route C's line, shown above her booking and on the page where she picks her time. */
export const ROUTE_C_LINE = "Please bring your husband or family for the last 15 minutes. It saves you a second call.";

/** What she answered. All optional: a missing answer fails nothing. */
export type FitAnswers = {
  timing?: string | null;
  budget?: string | null;
  diagnosis?: string | null;
  decisionMaker?: string | null;
  /** "yes" | "unsure" | "no", or the full option label. */
  partnerOnCall?: string | null;
  otherProgramme?: string | null;
};

export type FitFact = "diagnosis" | "decision" | "budget" | "programme";

const norm = (v: string | null | undefined): string => String(v ?? "").trim().toLowerCase();

/**
 * Which of the four askable facts her answers fail. Codes only.
 *  - diagnosis: she answered, and not "diagnosed and on medication";
 *  - decision:  the decision is shared and her partner is not joining;
 *  - budget:    the "low" band or "Not right now". "I'll decide on the call"
 *               is not a failed fact: she has not said she cannot;
 *  - programme: she is in another programme for a while longer.
 */
export function failedFacts(a: FitAnswers | null | undefined): FitFact[] {
  const failed: FitFact[] = [];
  const diagnosis = norm(a?.diagnosis);
  if (diagnosis && diagnosis !== norm(DIAGNOSED_ON_MEDICINE)) failed.push("diagnosis");
  if (classifyDecisionRole(a?.decisionMaker ?? "") === "shared" && classifyPartnerOnCall(a?.partnerOnCall ?? "") !== "yes") {
    failed.push("decision");
  }
  const band = budgetBand(a?.budget);
  if (band === "low" || band === "none") failed.push("budget");
  if (norm(a?.otherProgramme) === norm(OTHER_PROGRAMME_BLOCKS)) failed.push("programme");
  return failed;
}

export function fitRoute(a: FitAnswers | null | undefined): FitRoute {
  if (norm(a?.timing) === norm(EXPLORING_ANSWER)) return "B";
  if (failedFacts(a).length >= ROUTE_B_FAILED_FACTS) return "B";
  if (classifyDecisionRole(a?.decisionMaker ?? "") === "shared" && classifyPartnerOnCall(a?.partnerOnCall ?? "") === "no") return "C";
  return "A";
}

/** A Fit cell read back. "" for a row from before the column existed. */
export function normalizeFitRoute(v: string | null | undefined): FitRoute | "" {
  const s = String(v ?? "").trim().toUpperCase();
  return s === "A" || s === "B" || s === "C" ? s : "";
}

// ── Remembered on her device, for the page where she picks her time ─────────
//
// /session-booked comes after a redirect that carries no answers, so the quiz
// leaves the route letter on her device and that page reads it back to show
// route C's line. Display only: it is never sent anywhere.

export const FIT_ROUTE_KEY = "decode_fit_route";

/** A booking normally follows the quiz within minutes; a week covers a woman
 *  who books from her WhatsApp link a few days later. */
export const FIT_ROUTE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

type Store = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): Store | null {
  try { return window.localStorage; } catch { return null; }
}

/** Every access is wrapped: private mode throws on the accessor itself, and that must cost her nothing. */
export function rememberFitRoute(route: FitRoute, now: number = Date.now(), store: Store | null = defaultStore()): void {
  if (!store) return;
  try { store.setItem(FIT_ROUTE_KEY, JSON.stringify({ route, at: now })); } catch { /* private mode, quota */ }
}

/** Her saved route, or "" when there is none, it is unreadable or stale. */
export function recallFitRoute(now: number = Date.now(), store: Store | null = defaultStore()): FitRoute | "" {
  if (!store) return "";
  try {
    const raw = store.getItem(FIT_ROUTE_KEY);
    if (!raw) return "";
    const v = JSON.parse(raw) as { route?: unknown; at?: unknown };
    if (!v || typeof v.route !== "string" || typeof v.at !== "number") return "";
    if (now - v.at > FIT_ROUTE_MAX_AGE_MS || v.at > now + 60_000) return "";
    return normalizeFitRoute(v.route);
  } catch { return ""; }
}
