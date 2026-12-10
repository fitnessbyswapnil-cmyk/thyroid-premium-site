/**
 * lib/card-more.ts — PURE. What stays in sight on a woman's card, and what
 * waits under "More" (OPS-03, 9-Dec-2026).
 *
 * The card (app/admin/JourneyCard, on Today and on Pipeline) shows ONE primary
 * button, the next thing to do, and that never moves. Around it the card had
 * collected every other action and five quiet links. The rule here:
 *
 *  - an action on the Confirm, Report, Call or Paid step stays in sight;
 *  - every other action (Lead, Summary, Onboard) and every quiet link but her
 *    report and her WhatsApp chat waits under one control, worded "More".
 *    Her chat stays in sight since 10-Dec-2026: the owner could not find it.
 *
 * This file only sorts. It changes no action: what a button does, sends or
 * records is decided where it always was (lib/next-action, and the card's own
 * press handlers), and an action under "More" is the same button, one tap
 * further away.
 */
import type { StepKey } from "./next-action.ts";

/** The control's one word. */
export const MORE_WORD = "More";

/** The steps whose actions stay on the card. By key, never by position on the strip. */
export const CARD_STEPS_IN_SIGHT: readonly StepKey[] = ["confirm", "report", "call", "paid"];

export function staysInSight(step: StepKey): boolean {
  return CARD_STEPS_IN_SIGHT.includes(step);
}

/** The card's secondary actions, in their own order, sorted into the two places. */
export function splitForMore<T extends { step: StepKey }>(actions: readonly T[]): { shown: T[]; more: T[] } {
  const shown: T[] = [];
  const more: T[] = [];
  for (const a of actions) (staysInSight(a.step) ? shown : more).push(a);
  return { shown, more };
}

/** The quiet links at the foot of the card. */
export type QuietLink = "whatsapp" | "drive" | "notes" | "summary" | "report";

/** The step a quiet link belongs to; null for a tool that belongs to none. */
const QUIET_LINK_STEP: Record<QuietLink, StepKey | null> = {
  whatsapp: null,
  drive: null,
  notes: null,
  summary: "summary",
  report: "report",
};

export function quietLinkStaysInSight(link: QuietLink): boolean {
  // Her WhatsApp chat is always in sight (owner, 10-Dec-2026).
  if (link === "whatsapp") return true;
  const step = QUIET_LINK_STEP[link];
  return step !== null && staysInSight(step);
}
