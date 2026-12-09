/**
 * lib/first-answer.ts. How the one-tap start on /decode reaches the quiz
 * (QZ-07).
 *
 * The page shows the quiz's own first question. Her tap is written to this
 * tab's sessionStorage and the quiz opens at /decode/quiz with a bare address;
 * the quiz reads the tap back, records it exactly like a tap inside the quiz,
 * and removes the entry. Her answer is not in the page address.
 *
 * Accepted only when it is for the quiz's first question and is one of that
 * question's own options, compared by value. Anything else reads as "no
 * answer" and she simply starts at question 1.
 *
 * Without script the page's form still submits as a plain GET, and the quiz
 * still accepts that older form of the link (and strips it from the address).
 *
 * Pure functions, no imports, so `node --test` can load this file directly.
 */

export const FIRST_ANSWER_KEY = "decode_first_answer";

type Question = { id: string; options: readonly string[] };
type FirstAnswerStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** This tab's sessionStorage, or null where the browser refuses it. */
export function firstAnswerStore(): FirstAnswerStore | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Stores her tap. Returns whether it was stored. Never throws. */
export function writeFirstAnswer(
  storage: Pick<FirstAnswerStore, "setItem"> | null | undefined,
  answer: { id: string; value: string },
): boolean {
  if (!storage || !answer.id || !answer.value) return false;
  try {
    storage.setItem(FIRST_ANSWER_KEY, JSON.stringify({ id: answer.id, value: answer.value }));
    return true;
  } catch {
    return false;
  }
}

/**
 * Her stored tap, when it answers the FIRST question of `questions` with one
 * of that question's own options; otherwise null. The first question is
 * whatever the list starts with, so adding a question anywhere after it
 * changes nothing here. Never throws; does not remove the entry.
 */
export function readFirstAnswer(
  storage: Pick<FirstAnswerStore, "getItem"> | null | undefined,
  questions: readonly Question[],
): string | null {
  if (!storage) return null;
  try {
    const [first] = questions;
    if (!first) return null;
    const raw = storage.getItem(FIRST_ANSWER_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { id?: unknown; value?: unknown } | null;
    if (!v || typeof v !== "object") return null;
    if (v.id !== first.id || typeof v.value !== "string") return null;
    return first.options.includes(v.value) ? v.value : null;
  } catch {
    return null;
  }
}

/** Removes the entry, so a reload cannot answer the question twice. */
export function clearFirstAnswer(storage: Pick<FirstAnswerStore, "removeItem"> | null | undefined): void {
  try {
    storage?.removeItem(FIRST_ANSWER_KEY);
  } catch {
    /* private mode */
  }
}
