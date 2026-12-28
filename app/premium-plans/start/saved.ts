import type { PlanId } from "../plans";
import { QUESTIONS, type Answers } from "./quiz";

/**
 * The answers so far, kept in this tab only, so a refresh, Back or a change of
 * plan does not lose them. The tick in the consent box is not kept.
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

export function clearSaved() {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch { /* storage is off */ }
}

/** Remembers only that this plan's answers were saved, so a return from the payment page opens the pay screen. */
export function setDone(plan: PlanId, on: boolean) {
  try {
    if (on) window.sessionStorage.setItem(DONE(plan), "1");
    else window.sessionStorage.removeItem(DONE(plan));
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
