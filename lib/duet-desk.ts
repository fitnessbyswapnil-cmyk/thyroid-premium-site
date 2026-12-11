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
