/**
 * lib/lead-scoring.ts
 *
 * Pure 0–100 lead-scoring model for the thyroid qualifying flow.
 * NO side effects, NO googleapis — safe to import anywhere and easy to unit-test.
 *
 * The score sums SIX weighted dimensions (total 100). Each dimension maps a real
 * qualifying question (by its QualifyingFlow step id) to points.
 *
 *   Budget / ability to invest .... 30   (investment)
 *   Urgency / timeline ............ 20   (timing)
 *   Commitment & readiness ........ 15   (commitment, 1–10 scale)
 *   Problem severity & fit ........ 15   (diagnosis + duration + goal/challenge)
 *   Tried & failed before ......... 10   (tried, multi-select)
 *   ICP fit ....................... 10   (profession up to 6 + metro city 4)
 *
 * Tier: Best 70–100 · Average 45–69 · Worst 0–44.
 *
 * TO TUNE: edit the point tables in SCORING and the cutoffs in TIER_CUTOFFS.
 * Answer labels MUST match the quiz's option labels exactly
 * (app/decode/DecodeQuiz.tsx, mapped by toLeadAnswers). The budget answer is
 * the exception: it is read as a band (lib/budget-bands).
 *
 * 9-Dec-2026: the /decode quiz no longer asks her profession (the "another
 * programme" question took its place), so a new quiz lead earns none of the
 * six profession points and the most she can score is 94. The table is left
 * as it is for the older rows and other entry points; rebalancing it is its
 * own piece of work (QZ-05).
 *
 * 2-Dec-2026: metro city joined the ICP-fit dimension. The quiz has always
 * asked her city, but it never counted. Of the 11 paying clients so far, 5 are
 * metro, against 38% of bookings. ICP stays 10 points in total: profession now
 * gives up to 6 (was 10) and a metro city adds 4 (lib/ideal-client
 * isMetroCity), so the maximum is still 100 and TIER_CUTOFFS keep their
 * meaning. Every profession lost the same 40%, so they rank as before.
 */
import { isMetroCity } from "./ideal-client.ts";
import { budgetBand, type BudgetBand } from "./budget-bands.ts";

export type Answers = Record<string, string | string[] | number | undefined>;
export type LeadTier = "Best" | "Average" | "Worst";

// ── Tunable config ────────────────────────────────────────────────────────────

export const SCORING = {
  // 1. Ability to invest / budget — 30 pts (strongest single buying signal)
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

  // 2. Urgency / timeline — 20 pts
  timing: {
    "This week": 20,
    "This month": 12,
    "In a month or two": 12,
    "Just exploring for now": 4,
  } as Record<string, number>,

  // 3. Commitment & readiness — 15 pts (1–10 self-rating)
  commitment: { veryReady: 15, somewhat: 8, low: 2 },

  // 4. Problem severity & fit — 15 pts (composed below from diagnosis+duration+goal)
  severity: { full: 15, mild: 8, none: 3 },

  // 5. Tried & failed before — 10 pts (count of real prior attempts)
  tried: { multiple: 10, some: 6, none: 3 },

  // 6. ICP fit — 10 pts: profession up to 6, plus 4 for a metro city.
  icp: {
    "Corporate / IT professional": 6,
    "Business owner / entrepreneur": 6,
    "Doctor / healthcare": 6,
    "Teacher / educator": 3,
    "Homemaker": 3,
    "Something else": 3,
  } as Record<string, number>,
  metro: 4,
} as const;

export const TIER_CUTOFFS = { best: 70, average: 45 } as const;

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

function asString(v: Answers[string]): string {
  return typeof v === "string" ? v : "";
}
function asArray(v: Answers[string]): string[] {
  if (Array.isArray(v)) return v;
  return typeof v === "string" && v ? [v] : [];
}

// ── Per-dimension scorers (exported for granular testing) ──────────────────────

export function scoreInvestment(a: Answers): number {
  return SCORING.investment[budgetBand(asString(a.investment))] ?? 0;
}

export function scoreTiming(a: Answers): number {
  return SCORING.timing[asString(a.timing)] ?? 0;
}

export function scoreCommitment(a: Answers): number {
  const n = typeof a.commitment === "number" ? a.commitment : Number(a.commitment) || 0;
  if (n >= 8) return SCORING.commitment.veryReady;
  if (n >= 5) return SCORING.commitment.somewhat;
  if (n >= 1) return SCORING.commitment.low;
  return 0;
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
  if (real.length >= 2) return SCORING.tried.multiple;
  if (real.length === 1) return SCORING.tried.some;
  return SCORING.tried.none;
}

export function scoreIcp(a: Answers): number {
  return (SCORING.icp[asString(a.profession)] ?? 0) + (isMetroCity(asString(a.city)) ? SCORING.metro : 0);
}

// ── Public API ─────────────────────────────────────────────────────────────────

export function tierFor(score: number): LeadTier {
  if (score >= TIER_CUTOFFS.best) return "Best";
  if (score >= TIER_CUTOFFS.average) return "Average";
  return "Worst";
}

export function scoreLead(a: Answers): {
  score: number;
  tier: LeadTier;
  breakdown: Record<string, number>;
} {
  const breakdown = {
    investment: scoreInvestment(a),
    timing: scoreTiming(a),
    commitment: scoreCommitment(a),
    severity: scoreSeverity(a),
    tried: scoreTried(a),
    icp: scoreIcp(a),
  };
  const raw = Object.values(breakdown).reduce((s, n) => s + n, 0);
  const score = Math.max(0, Math.min(100, raw));
  return { score, tier: tierFor(score), breakdown };
}
