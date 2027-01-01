/**
 * lib/her-question.ts: PURE. The question she picks first in the /decode quiz,
 * and the book that fits it.
 *
 * `stored` is the value the sheet (Biggest Challenge), the scores and her saved
 * progress hold. `ask` is what she reads. Rows older than January 2027 hold the
 * same stored values, so they have a question too.
 *
 * Her question stays on this device and in her row. It is in no address and no
 * event.
 */
import type { BookKey } from "./books.ts";

export type HerQuestion = {
  stored: string;
  ask: string;
  /** The book that fits her question. */
  book: BookKey;
};

export const TIRED = "I am too tired to keep going";

export const HER_QUESTIONS: readonly HerQuestion[] = [
  {
    stored: "I eat less, and the weight still goes up",
    ask: "Why does my weight go up when I eat less?",
    book: "little",
  },
  {
    stored: "A little comes off, then it stops",
    ask: "Why does it stop after a few kilos?",
    book: "back",
  },
  {
    stored: "It comes off, then comes straight back",
    ask: "Why does it come back every time?",
    book: "back",
  },
  {
    stored: TIRED,
    ask: "Why am I too tired to keep going?",
    book: "normal",
  },
  {
    stored: "I lose motivation on my own",
    ask: "Why can I not keep it up on my own?",
    book: "mondays",
  },
];

/** Her question for a stored value, or null for any other text. */
export const herQuestion = (stored: unknown): HerQuestion | null =>
  (typeof stored === "string" && HER_QUESTIONS.find((h) => h.stored === stored.trim())) || null;

// ── On this device ───────────────────────────────────────────────────────────

/** What this device keeps about her for the screens after the quiz. */
export type Kept = {
  /** The stored value of her question. */
  question: string;
  noReport: boolean;
};

export const KEPT_KEY = "decode_her_question";
export const KEPT_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

type Store = Pick<Storage, "getItem" | "setItem">;
const deviceStore = (): Store | null => {
  try { return window.localStorage; } catch { return null; }
};

/** What is kept for this lead id, or null: none, another lead id, older than a week, unreadable. */
export function recallHer(leadId: string, now: number = Date.now(), store: Store | null = deviceStore()): Kept | null {
  try {
    const v = JSON.parse(store?.getItem(KEPT_KEY) ?? "null") as (Partial<Kept> & { leadId?: unknown; at?: unknown }) | null;
    if (!v || !leadId || v.leadId !== leadId || typeof v.at !== "number" || now - v.at > KEPT_MAX_AGE_MS || v.at > now + 60_000) return null;
    return {
      question: herQuestion(v.question)?.stored ?? "",
      noReport: v.noReport === true,
    };
  } catch { return null; }
}

/** Keeps what is given and leaves the rest as it was for this lead id. Never throws. */
export function rememberHer(leadId: string, what: Partial<Kept>, now: number = Date.now(), store: Store | null = deviceStore()): void {
  if (!leadId) return;
  const was = recallHer(leadId, now, store) ?? { question: "", noReport: false };
  try {
    store?.setItem(KEPT_KEY, JSON.stringify({ ...was, ...what, leadId, at: now }));
  } catch { /* private mode, quota */ }
}
