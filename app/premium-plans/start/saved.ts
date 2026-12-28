import { PLANS, type PlanId } from "../plans";
import { QUESTIONS, type Answers } from "./quiz";

/**
 * The answers, kept in this tab only, so a refresh, Back or a change of plan
 * does not lose them, before or after they are saved. The tick in the consent
 * box is not kept.
 */
export type Saved = { answers: Answers; step: number; id?: string; idPlan?: PlanId };

const KEY = "pp-start";
const DONE = (plan: PlanId) => `pp-start-done-${plan}`;

export function readSaved(): Saved | null {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as Saved | null;
    if (!v || typeof v.answers !== "object" || v.answers === null || !Number.isInteger(v.step)) return null;
    return { ...v, step: Math.min(Math.max(v.step, 0), QUESTIONS.length) };
  } catch {
    return null;
  }
}

export function writeSaved(v: Saved) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ ...v, answers: { ...v.answers, consent: undefined } }));
  } catch { /* storage is off: the answers live in memory only */ }
}

/** Remembers that the kept answers were saved for this plan, so a return to it opens the pay screen. */
export function setDone(plan: PlanId) {
  try {
    window.sessionStorage.setItem(DONE(plan), "1");
  } catch { /* storage is off */ }
}

/** The kept answers are not the ones that were saved: each plan's quiz sends them again. */
export function clearDone() {
  try {
    for (const plan of PLANS) window.sessionStorage.removeItem(DONE(plan.id));
  } catch { /* storage is off */ }
}

export function isDone(plan: PlanId): boolean {
  try {
    return window.sessionStorage.getItem(DONE(plan)) === "1";
  } catch {
    return false;
  }
}

export function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });
}
