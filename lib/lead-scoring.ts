/**
 * lib/lead-scoring.ts
 *
 * Pure lead-scoring model for the /decode quiz.
 * NO side effects, NO googleapis: safe to import anywhere and easy to unit-test.
 *
 * The score sums FIVE parts. Each one is fed by answers the quiz really
 * collects (SCORING_INPUTS names them, toLeadAnswers supplies them):
 *
 *   Budget / ability to invest .... 30   (investment)
 *   Urgency / timeline ............ 20   (timing)
 *   Problem severity & fit ........ 15   (diagnosis + duration + goal/challenge)
 *   Paid for help before ..........  6   (tried)
 *   Metro city ....................  4   (city)
 *
 * The most a lead can score is MAX_SCORE, and it is added up from the table
 * below, never typed. The tiers start at a share of that maximum
 * (TIER_SHARES), so a change to the table moves the cut-offs with it.
 *
 * TO TUNE: edit the point tables in SCORING and the shares in TIER_SHARES.
 * A new part needs an entry in SCORING, in SCORING_INPUTS and in SCORERS, and
 * an answer from toLeadAnswers; lib/lead-scoring.test.ts runs every answer
 * set the quiz can produce and fails when a part cannot be earned.
 *
 * 9-Dec-2026 (QZ-05). Three things left the table, none of which a quiz lead
 * could earn: a 15-point "commitment" part no question fed, the profession
 * points (the quiz stopped asking her profession the same day), and the
 * 10-point level of "tried" (the quiz asks one yes or no question about paid
 * help, so one attempt is the most it can report). No lead's number moved:
 * she scores what she scored the day before. What moved is the top of the
 * scale, from a nominal 100 to MAX_SCORE, and with it the tier cut-offs.
 * Rows written before this date keep the score and the tier they were given
 * (PREVIOUS_TIER_CUTOFFS); nothing here rescores a stored row. Scores written
 * while the quiz still asked her profession include up to 6 points for it,
 * so they sit a little higher than today's for the same answers.
 *
 * 2-Dec-2026: metro city joined the model. The quiz has always asked her
 * city, but it never counted. Of the 11 paying clients so far, 5 are metro,
 * against 38% of bookings.
 */
import { isMetroCity } from "./ideal-client.ts";
import { budgetBand, type BudgetBand } from "./budget-bands.ts";

/**
 * What the model reads. toLeadAnswers() builds it from her taps, and the keys
 * here are the only ones a scorer can ask for.
 */
export type Answers = {
  investment?: string;
  timing?: string;
  diagnosis?: string;
  duration?: string;
  goal?: string;
  challenge?: string;
  tried?: string | string[];
  city?: string;
};
export type LeadTier = "Best" | "Average" | "Worst";

// ── Tunable config ────────────────────────────────────────────────────────────

export const SCORING = {
  // 1. Ability to invest / budget: 30 pts (strongest single buying signal)
  // By band, not by label (lib/budget-bands, QZ-02): the answers stored before
  // the budget options changed on 9-Dec-2026 and the ones stored after score
  // by one table. The three options the quiz offered until then keep the
  // points they had (the two larger ones are "high", the smallest is "mid").
  investment: {
    high: 30,
    mid: 15,
    // New with the 9-Dec-2026 options: the lowest rupee option. Below "mid",
    // above nothing: she has named a figure she can pay.
    low: 8,
    decide: 15,
    // She cannot invest now (lib/decode-gate.ts, nurture_money). Written out
    // so the zero reads as a decision, not a label nobody mapped.
    none: 0,
    unknown: 0,
  } as Record<BudgetBand, number>,

  // 2. Urgency / timeline: 20 pts
  timing: {
    "This week": 20,
    "This month": 12,
    "In a month or two": 12,
    "Just exploring for now": 4,
  } as Record<string, number>,

  // 3. Problem severity & fit: 15 pts (composed below from diagnosis+duration+goal)
  severity: { full: 15, mild: 8, none: 3 },

  // 4. Paid for help before: 6 pts. The quiz asks whether she has ever paid a
  // coach, dietitian or programme, so the answer is one attempt or none.
  tried: { some: 6, none: 3 },

  // 5. Metro city: 4 pts (lib/ideal-client isMetroCity).
  metro: 4,
} as const;

export type ScoringPart = keyof typeof SCORING;

/**
 * The answers each part reads. This is what keeps a part from going dead: a
 * part listed here with an answer toLeadAnswers does not supply, or a scorer
 * that reads an answer not listed here, fails lib/lead-scoring.test.ts.
 */
export const SCORING_INPUTS = {
  investment: ["investment"],
  timing: ["timing"],
  severity: ["diagnosis", "duration", "goal", "challenge"],
  tried: ["tried"],
  metro: ["city"],
} as const satisfies Record<ScoringPart, readonly (keyof Answers)[]>;

/** The best a part can give: its own figure, or the largest in its table. */
const bestOf = (part: number | Readonly<Record<string, number>>): number =>
  typeof part === "number" ? part : Math.max(...Object.values(part));

/** The most a lead can score: the best of every part, added up from the table. */
export const MAX_SCORE: number = Object.values(SCORING).reduce((sum: number, part) => sum + bestOf(part), 0);

/**
 * Where each tier starts, as a whole-number share (percent) of MAX_SCORE.
 * These are the shares the tiers had of the old nominal 100. The owner picks
 * them: scripts/backtest-fit.mjs prints how many leads land in each tier.
 */
export const TIER_SHARES = { best: 70, average: 45 } as const;

/** A share of the maximum as a score, rounded up: "Best" is never less than its share. */
const cutoffAt = (percent: number): number => Math.ceil((MAX_SCORE * percent) / 100);

export const TIER_CUTOFFS = { best: cutoffAt(TIER_SHARES.best), average: cutoffAt(TIER_SHARES.average) } as const;

/**
 * The cut-offs every row written before 9-Dec-2026 (QZ-05) was tiered with.
 * Kept so the back-test can set the two side by side; nothing writes with it.
 */
export const PREVIOUS_TIER_CUTOFFS = { best: 70, average: 45 } as const;

/**
 * The sheet column the QUIZ's tier is written to — its own column, on purpose.
 *
 * "Lead Tier" (AK) is shared ground. In June a sheet-bound Apps Script
 * (buildLeadScoring_v1) filled AK2:AK~500 with a formula that shows
 * "⏳ Awaiting ₹299" whenever AJ is blank, and "🟢 GREEN — Hot" and the like
 * otherwise. On 12-Sep a lead who scored "Best" was showing as
 * "⏳ Awaiting ₹299", so her quality tier — the thing the whole scoring model
 * exists to produce — was simply gone by the time anyone read the row. The
 * text is the formula's, not a payment status from Make: the Cal.com Make
 * scenario never writes this column.
 *
 * Two different facts were sharing one column. This is the second column.
 * "Lead Tier" keeps being written too, so nothing downstream that reads it
 * breaks; readers that want the quality tier prefer this one.
 */
export const QUIZ_TIER_HEADER = "Quiz Tier";

/**
 * A "Lead Tier" cell, but only when it holds a tier the quiz wrote: Best,
 * Average or Worst. Anything else in that column is the June formula's text
 * ("⏳ Awaiting ₹299", "🟢 GREEN — Hot" …), live or frozen into a plain value
 * by a later row merge, and is not her tier. Those come back as "".
 */
export function codeWrittenTier(value: string): LeadTier | "" {
  const v = String(value ?? "").trim();
  return v === "Best" || v === "Average" || v === "Worst" ? v : "";
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function asString(v: string | string[] | undefined): string {
  return typeof v === "string" ? v : "";
}
function asArray(v: string | string[] | undefined): string[] {
  if (Array.isArray(v)) return v;
  return typeof v === "string" && v ? [v] : [];
}

// ── Her taps, in the model's labels ───────────────────────────────────────────

/**
 * Map the /decode quiz's tap labels (keyed by question id) onto the labels
 * this model has always expected. The quiz calls this and nothing else feeds
 * scoreLead, so the keys returned here are the whole of what a part can read.
 * It lived inside app/decode/DecodeQuiz.tsx until 9-Dec-2026; it is here so a
 * test can run the real mapping over every option the quiz offers.
 */
export function toLeadAnswers(a: Readonly<Record<string, string | undefined>>): Required<Answers> {
  const diagnosis =
    a.diagnosis?.startsWith("Yes") ? "Yes — hypothyroidism"
    : a.diagnosis === "Not tested, but I think so" ? "Yes — not sure which type" : "No";
  const duration =
    a.stuck === "1 to 3 years" || a.stuck === "More than 3 years" ? "Over a year"
    : a.stuck === "6 months to 1 year" ? "6–12 months" : "Under 6 months";
  const challenge =
    a.pattern === "I eat less, and the weight still goes up" || a.pattern === "A little comes off, then it stops"
      ? "The weight won't move, no matter what I do" : a.pattern ?? "";
  return {
    investment: a.budget ?? "",
    timing: a.timing ?? "",
    diagnosis,
    duration,
    goal: "Lose the stubborn weight",
    challenge,
    tried: a.tried && a.tried !== "No, never" ? ["Paid coach or programme"] : [],
    // Scored as metro or not (lib/ideal-client).
    city: a.city ?? "",
  };
}

// ── Per-part scorers (exported for granular testing) ──────────────────────────

export function scoreInvestment(a: Answers): number {
  return SCORING.investment[budgetBand(asString(a.investment))] ?? 0;
}

export function scoreTiming(a: Answers): number {
  return SCORING.timing[asString(a.timing)] ?? 0;
}

export function scoreSeverity(a: Answers): number {
  const diagnosis = asString(a.diagnosis);
  const diagnosed =
    diagnosis === "Yes — hypothyroidism" ||
    diagnosis === "Yes — Hashimoto's" ||
    diagnosis === "Yes — not sure which type";

  const goal = asString(a.goal);
  const challenge = asString(a.challenge);
  const weightGoal =
    goal === "Lose the stubborn weight" ||
    goal === "All of the above" ||
    challenge === "The weight won't move, no matter what I do";

  const duration = asString(a.duration);
  const longStruggle = duration === "Over a year" || duration === "6–12 months";

  if (diagnosed && weightGoal && longStruggle) return SCORING.severity.full;
  // "mild": at least one strong fit signal present
  if (diagnosed || longStruggle || weightGoal) return SCORING.severity.mild;
  return SCORING.severity.none;
}

export function scoreTried(a: Answers): number {
  const real = asArray(a.tried).filter((x) => x && x !== "Nothing structured yet");
  return real.length >= 1 ? SCORING.tried.some : SCORING.tried.none;
}

export function scoreMetro(a: Answers): number {
  return isMetroCity(asString(a.city)) ? SCORING.metro : 0;
}

/** One scorer per part of the table. A part without one does not compile. */
const SCORERS: Record<ScoringPart, (a: Answers) => number> = {
  investment: scoreInvestment,
  timing: scoreTiming,
  severity: scoreSeverity,
  tried: scoreTried,
  metro: scoreMetro,
};

// ── Public API ─────────────────────────────────────────────────────────────────

export function tierFor(score: number, cutoffs: { best: number; average: number } = TIER_CUTOFFS): LeadTier {
  if (score >= cutoffs.best) return "Best";
  if (score >= cutoffs.average) return "Average";
  return "Worst";
}

export function scoreLead(a: Answers): {
  score: number;
  tier: LeadTier;
  breakdown: Record<ScoringPart, number>;
} {
  const parts = Object.keys(SCORERS) as ScoringPart[];
  const breakdown = Object.fromEntries(parts.map((p) => [p, SCORERS[p](a)])) as Record<ScoringPart, number>;
  const raw = parts.reduce((s, p) => s + breakdown[p], 0);
  const score = Math.max(0, Math.min(MAX_SCORE, raw));
  return { score, tier: tierFor(score), breakdown };
}
