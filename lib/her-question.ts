/**
 * lib/her-question.ts: PURE. The question she picks first in the /decode quiz,
 * and what each screen after it says about it.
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
  /** What he can tell her now. */
  now: string;
  /** What he cannot tell her yet. */
  notYet: string;
  /** Always shown with the answer, where there is one. */
  care?: string;
  /** The book that fits her question. */
  book: BookKey;
};

export const TIRED = "I am too tired to keep going";

export const HER_QUESTIONS: readonly HerQuestion[] = [
  {
    stored: "I eat less, and the weight still goes up",
    ask: "Why does my weight go up when I eat less?",
    now: "When you eat much less, your body also burns less. An underactive thyroid can lower it further.",
    notYet: "Which of the two is bigger for you. For that I need your report and your normal day of food.",
    book: "stuck",
  },
  {
    stored: "A little comes off, then it stops",
    ask: "Why does it stop after a few kilos?",
    now: "A smaller body needs less food, and it protects itself when food drops. So the same plan stops working.",
    notYet: "What to change first for you: food, muscle, sleep or timing.",
    book: "stuck",
  },
  {
    stored: "It comes off, then comes straight back",
    ask: "Why does it come back every time?",
    now: "A strict diet makes you hungrier and your body burns less. When the diet ends, the weight returns.",
    notYet: "What you can keep doing on a normal working day.",
    book: "kitchen",
  },
  {
    stored: TIRED,
    ask: "Why am I too tired to keep going?",
    now: "Tiredness can come from thyroid, low iron, low B12, poor sleep or too little food. They feel the same.",
    notYet: "Which one fits you. Your report can show some of them.",
    care: "If it is new or strong, see your doctor first.",
    book: "diary",
  },
  {
    stored: "I lose motivation on my own",
    ask: "Why can I not keep it up on my own?",
    now: "Most plans ask for willpower every day. Busy weeks break them, not you.",
    notYet: "Which part of your week breaks the plan, and what to do in that week.",
    book: "diary",
  },
];

/** Under "Now" when she takes the thyroid tablet. */
export const TABLET_LINE = "The tablet replaces the hormone. It is not a weight-loss medicine.";
/** Under "Not yet" when she has no report. */
export const NO_REPORT_LINE = "No report? I tell you which tests to ask your doctor about.";

/** Her question for a stored value, or null for any other text. */
export const herQuestion = (stored: unknown): HerQuestion | null =>
  (typeof stored === "string" && HER_QUESTIONS.find((h) => h.stored === stored.trim())) || null;

// ── On this device ───────────────────────────────────────────────────────────

/** What this device keeps about her for the screens after the quiz. */
export type Kept = {
  /** The stored value of her question. */
  question: string;
  tablet: boolean;
  noReport: boolean;
  /** The call time she tapped last, as UTC ISO, or "". */
  slot: string;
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
      tablet: v.tablet === true,
      noReport: v.noReport === true,
      slot: typeof v.slot === "string" ? v.slot : "",
    };
  } catch { return null; }
}

/** Keeps what is given and leaves the rest as it was for this lead id. Never throws. */
export function rememberHer(leadId: string, what: Partial<Kept>, now: number = Date.now(), store: Store | null = deviceStore()): void {
  if (!leadId) return;
  const was = recallHer(leadId, now, store) ?? { question: "", tablet: false, noReport: false, slot: "" };
  try {
    store?.setItem(KEPT_KEY, JSON.stringify({ ...was, ...what, leadId, at: now }));
  } catch { /* private mode, quota */ }
}
