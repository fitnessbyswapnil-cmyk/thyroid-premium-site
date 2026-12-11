/**
 * lib/duet-desk.ts — PURE. What the /admin/duet page lets Claude Duet do with
 * each Today card, and the list it works through.
 *
 * Duet works only with sends from the business number and the Done / Skip
 * marks. A step that is the owner's (marking a call, notes, a summary, a
 * payment, onboarding, anything sent from his own phone) is shown as his, with
 * no button, so the page never offers what the Duet key cannot do.
 */
import { sendPath, type CardAction, type ClientCard } from "./next-action.ts";
import type { LeadAnswers } from "./lead-score-100.ts";

export type DuetMove =
  | { kind: "send"; path: "session" | "template"; text: string; template: string; params: string[] }
  | { kind: "waiting_nudge" }
  | { kind: "thanks" }
  | { kind: "reply" }
  | { kind: "owner"; why: string };

const OWNER_WHY: Record<string, string> = {
  mark_call: "Marking how the call went is Swapnil's.",
  notes: "Call notes are Swapnil's.",
  summary: "Her summary is Swapnil's.",
  precall: "The pre-call PDF is Swapnil's.",
  paid: "Payments are Swapnil's.",
  onboard: "Onboarding is Swapnil's.",
};

/** What Duet may do for one card action. */
export function duetMoveOf(a: CardAction | null | undefined): DuetMove {
  if (!a) return { kind: "owner", why: "Nothing to do." };
  if (a.kind === "message") {
    if (!a.send) return { kind: "owner", why: "No message is written for this step." };
    const path = sendPath(a.send);
    if (path === "phone") return { kind: "owner", why: "This one goes from Swapnil's own phone." };
    return {
      kind: "send",
      path,
      text: path === "session" ? a.send.text : "",
      template: path === "template" ? a.send.template?.name ?? "" : "",
      params: path === "template" ? a.send.template?.params ?? [] : [],
    };
  }
  if (a.kind === "waiting_nudge") return { kind: "waiting_nudge" };
  if (a.kind === "thanks") return { kind: "thanks" };
  if (a.kind === "link" && a.href === "/inbox") return { kind: "reply" };
  return { kind: "owner", why: OWNER_WHY[a.kind] ?? "This step is Swapnil's." };
}

/** The cards with something to do now and not already Done or Skipped today, in the desk's order. */
export function duetListOf(cards: ClientCard[]): ClientCard[] {
  return (cards ?? []).filter((c) => !!c.primary && !c.cleared).sort((a, b) => a.rank - b.rank);
}

/** Her quiz answers as labelled lines, in the order a call is prepared in. Empty answers are left out. */
export const ANSWER_LABELS: ReadonlyArray<[keyof LeadAnswers, string]> = [
  ["goal", "Wants to lose"],
  ["stuck", "Stuck for"],
  ["pattern", "What happens"],
  ["diagnosis", "Thyroid"],
  ["age", "Age"],
  ["city", "City"],
  ["tried", "Paid for help before"],
  ["budget", "Can invest"],
  ["timing", "Wants to start"],
  ["decision", "Decides on money"],
  ["partner", "Partner on the call"],
];

export function answerLinesOf(a: LeadAnswers | null | undefined): { label: string; value: string }[] {
  if (!a) return [];
  const out: { label: string; value: string }[] = [];
  for (const [k, label] of ANSWER_LABELS) {
    const value = String(a[k] ?? "").trim();
    if (value) out.push({ label, value });
  }
  return out;
}

const CALL_AHEAD_MS = 7 * 24 * 60 * 60 * 1000;
const CALL_BEHIND_MS = 90 * 60 * 1000;

/** Cards with a call from 90 minutes ago to 7 days ahead, soonest first. */
export function duetCallsOf(cards: ClientCard[], now: number): ClientCard[] {
  return (cards ?? [])
    .filter((c) => {
      const t = Date.parse(c.callAt || "");
      return Number.isFinite(t) && t >= now - CALL_BEHIND_MS && t <= now + CALL_AHEAD_MS;
    })
    .sort((a, b) => Date.parse(a.callAt) - Date.parse(b.callAt));
}
