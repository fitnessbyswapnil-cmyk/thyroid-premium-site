/**
 * The /decode quiz remembers her taps across a reload (5-Dec-2026, Impeccable
 * critique F3).
 *
 * Instagram and Facebook open the quiz in an in-app browser that often
 * reloads the page when she switches to WhatsApp and back. Before this, a
 * reload put her on question 1 with every answer gone.
 *
 * What is kept:
 * - Only her option taps.
 * - Never her name or number.
 * - Nothing after the gate has made her a lead. From then on her lead id is
 *   what carries her.
 *
 * Where she resumes:
 * - It is worked out from the answers, never from a saved index. A deploy
 *   between her two visits may reorder or add questions, and AGENTS.md
 *   records what a remembered index did the last time a question was added.
 * - An answer that is no longer one of its question's options is dropped,
 *   and she is asked that question again.
 *
 * After a day the saved taps are thrown away, so a shared phone does not hand
 * the next woman someone else's answers.
 */
import { PARTNER_ON_CALL_OPTIONS, partnerAskedAfter } from "./decode-commitment.ts";

export const PROGRESS_KEY = "decode_quiz_progress";
export const PROGRESS_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type Question = { id: string; options: readonly string[] };
type Answers = Record<string, string>;
type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type Resume = { a: Answers; i: number; partnerOpen: boolean };

/** Where she picks up: the first question with no valid answer. The question
 *  the follow-up comes after (partnerAskedAfter) counts as unanswered while
 *  the follow-up is owed, so she lands back on that follow-up. If everything
 *  is answered, she lands on the gate (i === questions.length). Returns null
 *  when there is nothing to resume. */
export function resumeFrom(questions: readonly Question[], saved: Answers): Resume | null {
  const a: Answers = {};
  for (const q of questions) {
    const v = saved[q.id];
    if (typeof v === "string" && q.options.includes(v)) a[q.id] = v;
  }
  const partnerLabels: readonly string[] = PARTNER_ON_CALL_OPTIONS.map((o) => o.label);
  const askedAfter = partnerAskedAfter(a);
  // Kept only where it was asked, as withAnswer does on every tap.
  const asked = askedAfter !== null && askedAfter === partnerAskedAfter(saved);
  if (asked && partnerLabels.includes(saved.partner)) a.partner = saved.partner;
  if (Object.keys(a).length === 0) return null;

  for (let k = 0; k < questions.length; k++) {
    const id = questions[k].id;
    if (!a[id]) return { a, i: k, partnerOpen: false };
    if (id === askedAfter && !a.partner) {
      return { a, i: k, partnerOpen: true };
    }
  }
  return { a, i: questions.length, partnerOpen: false };
}

export function saveProgress(store: StorageLike | null, a: Answers, now = Date.now()): void {
  try { store?.setItem(PROGRESS_KEY, JSON.stringify({ a, at: now })); } catch { /* quota, private mode */ }
}

export function clearProgress(store: StorageLike | null): void {
  try { store?.removeItem(PROGRESS_KEY); } catch { /* private mode */ }
}

export function loadProgress(
  store: StorageLike | null,
  questions: readonly Question[],
  now = Date.now(),
): Resume | null {
  try {
    const raw = store?.getItem(PROGRESS_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { a?: unknown; at?: unknown };
    const fresh = typeof v?.at === "number" && now - v.at >= 0 && now - v.at <= PROGRESS_MAX_AGE_MS;
    if (!fresh || !v.a || typeof v.a !== "object") {
      clearProgress(store);
      return null;
    }
    return resumeFrom(questions, v.a as Answers);
  } catch {
    return null;
  }
}
