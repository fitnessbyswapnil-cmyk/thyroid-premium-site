/**
 * lib/lead-score-100.ts: PURE. The desk's one Lead score, 0 to 100: how likely
 * she is to start the paid programme, read from her /decode quiz answers (80)
 * and from what she did after the quiz (20).
 *
 * It replaces the "Thyroid Score" chip on the desk. That number counts how
 * many of seven thyroid signs she ticked; it is the result she was shown, and
 * it ranks pain, not buying. It is still stored and still sent to her.
 *
 * WHY THESE WEIGHTS
 *
 *  Can pay ............ 25  Cost is the barrier that stops most health
 *                           purchases. In the Health Belief Model meta-analysis
 *                           (Carpenter 2010) barriers and benefits predicted
 *                           action far better than how severe the problem felt.
 *  Paid for help ...... 15  Past behaviour predicts future behaviour
 *                           (Ouellette & Wood 1998). Having paid anyone before
 *                           is the line; the amount matters less.
 *  Decides ............ 10  The other common barrier: a shared money decision
 *                           delays a sale. A partner joining the call removes
 *                           most of that.
 *  When to start ...... 15  An intention with a time attached predicts action;
 *                           a vague one barely does (Ajzen 1991; Armitage &
 *                           Conner 2001; Sheeran & Webb 2016).
 *  Need ............... 10  Diagnosis, years stuck, kilos to lose, eating less
 *                           without result. Kept small on purpose: severity is
 *                           the weakest predictor in the same meta-analysis.
 *  Fit ................  5  Metro city (5 of 11 payers vs 38% of bookings) and
 *                           age 36+, the client the page is written for.
 *  Action after quiz .. 20  Booked a time (an implementation intention:
 *                           Gollwitzer & Sheeran 2006), confirmed, sent her
 *                           report, replied on WhatsApp. Each is a small
 *                           commitment she kept (Freedman & Fraser 1966).
 *
 * The answer part is earned over available, scaled to 80: a question she was
 * never asked (an older funnel) is left out of both sides, not scored zero.
 * Fewer than three answered questions gives no score.
 *
 * These weights come from that research and the business, not from his own
 * sales yet: none of the paying clients so far took this quiz. Recheck them
 * once about twenty quiz leads have a call outcome.
 *
 * THE BANDS are set from the scores of women who booked: the top 30% are Hot,
 * the bottom 20% Cool, the rest Warm. Under 20 booked scores, the fixed
 * cutoffs 75 and 55 are used. The partner cap: a woman who shares the money
 * decision is shown as Warm at most unless her partner is joining the call.
 * The cap changes the band only, never the score.
 *
 * Nothing here is sent anywhere. Meta never receives the score or the answers.
 */
import { BUDGET_DISCUSS, BUDGET_ONE_PAYMENT, BUDGET_RANGES, BUDGET_TWO_PARTS } from "./budget-answers.ts";
import { classifyDecisionRole, classifyPartnerOnCall } from "./decision-maker.ts";

/** Her answers, as the Leads sheet stores them (the quiz's own labels). */
export type LeadAnswers = {
  budget?: string;
  tried?: string;
  decision?: string;
  partner?: string;
  timing?: string;
  diagnosis?: string;
  stuck?: string;
  goal?: string;
  pattern?: string;
  age?: string;
  city?: string;
};

/** What she did after the quiz. */
export type LeadActions = {
  booked: boolean;
  confirmed: boolean;
  reportSent: boolean;
  replied: boolean;
};

export type LeadBand = "Hot" | "Warm" | "Cool";

export type LeadScorePart = { id: string; label: string; got: number; max: number };

export type LeadScore100 = {
  score: number;
  band: LeadBand;
  /** The seven parts, points as they count toward the 100. */
  parts: LeadScorePart[];
};

export type BandCutoffs = { hot: number; warm: number };

/** The fixed cutoffs, used until there are enough booked scores to set them from. */
export const BAND_CUTOFFS: BandCutoffs = { hot: 75, warm: 55 };

export function bandFor(score: number, cutoffs: BandCutoffs = BAND_CUTOFFS): LeadBand {
  return score >= cutoffs.hot ? "Hot" : score >= cutoffs.warm ? "Warm" : "Cool";
}

/** Share of booked women in each band when the cutoffs come from his own bookings. */
export const BAND_SHARES = { hot: 0.3, cool: 0.2 } as const;

/** Fewest booked scores before the cutoffs are set from them. */
export const MIN_BAND_SAMPLE = 20;

/** How many of n a share comes to, rounded. Whole percents keep the count exact. */
const shareCount = (share: number, n: number) => Math.round((Math.round(share * 100) * n) / 100);

/**
 * Cutoffs from the scores of women who booked: the top 30% are Hot, the bottom
 * 20% are Cool, the rest Warm. A score equal to a cutoff takes the higher band.
 * With fewer than MIN_BAND_SAMPLE scores the fixed BAND_CUTOFFS stand.
 */
export function bandCutoffsFrom(scores: readonly number[]): BandCutoffs & { from: number; fixed: boolean } {
  const s = scores.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (s.length < MIN_BAND_SAMPLE) return { ...BAND_CUTOFFS, from: s.length, fixed: true };
  const hot = s[s.length - shareCount(BAND_SHARES.hot, s.length)];
  const warm = Math.min(hot, s[shareCount(BAND_SHARES.cool, s.length)]);
  return { hot, warm, from: s.length, fixed: false };
}

/**
 * True when someone else shares her money decision and is not confirmed for the
 * call (no, unsure or blank). Both answers are read by lib/decision-maker; a
 * decision that is blank or not recognised is not capped.
 */
export function partnerCapped(answers: LeadAnswers | null | undefined): boolean {
  return classifyDecisionRole(answers?.decision ?? "") === "shared" && classifyPartnerOnCall(answers?.partner ?? "") !== "yes";
}

/** Her band from her score, the cutoffs in use and the partner cap. */
export function bandOf(score: number, answers: LeadAnswers | null | undefined, cutoffs: BandCutoffs = BAND_CUTOFFS): LeadBand {
  const band = bandFor(score, cutoffs);
  return band === "Hot" && partnerCapped(answers) ? "Warm" : band;
}

const norm = (s: string | undefined) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const has = (v: string, ...needles: string[]) => needles.some((n) => v.includes(n));

const METRO = /\b(mumbai|bombay|thane|delhi|ncr|noida|gurgaon|gurugram|ghaziabad|faridabad|bengaluru|bangalore|pune|hyderabad|secunderabad|chennai|kolkata|ahmedabad)\b/;

/** One question: its points out of its max, or null when she did not answer it. */
type Q = { id: string; part: string; max: number; points: (a: LeadAnswers) => number | null };

const ask = (v: string | undefined, fn: (s: string) => number): number | null => {
  const s = norm(v);
  return s ? fn(s) : null;
};

/** The answer questions. `part` groups them under the seven labels. */
const QUESTIONS: Q[] = [
  {
    id: "budget", part: "pay", max: 25,
    points: (a) => ask(a.budget, (v) =>
      has(v, ...BUDGET_RANGES.map(norm)) ? 25
      // What the quiz offered from 24 to 28-Dec-2026.
      : has(v, norm(BUDGET_ONE_PAYMENT), norm(BUDGET_TWO_PARTS)) ? 25
      : has(v, norm(BUDGET_DISCUSS)) ? 12
      // What leads before 24-Dec-2026 answered.
      : has(v, "50,000", "50000", "30,000", "30000") ? 25
      : has(v, "15,000", "15000") ? 12
      : has(v, "decide on the call", "decide on call") ? 10
      : has(v, "not right now", "not now") ? 0
      : 10),
  },
  {
    id: "tried", part: "paidBefore", max: 15,
    points: (a) => ask(a.tried, (v) =>
      has(v, "more than ₹25", "more than 25", "> 25") ? 15
      : has(v, "10,000 to", "10000 to", "10,000 –", "10-25") ? 13
      : has(v, "under ₹10", "under 10") ? 9
      : has(v, "no, never", "never", "free") ? 3
      : 6),
  },
  {
    id: "decision", part: "decides", max: 10,
    points: (a) => ask(a.decision, (v) => {
      if (v.startsWith("yes") || has(v, "on my own", "sole", "myself")) return 10;
      const p = norm(a.partner);
      return p === "yes" ? 7 : p === "unsure" || has(p, "not sure") ? 4 : 3;
    }),
  },
  {
    id: "timing", part: "start", max: 15,
    points: (a) => ask(a.timing, (v) =>
      has(v, "this week", "immediat") ? 15
      : has(v, "this month") ? 11
      : has(v, "month or two", "2 to 3", "next month") ? 5
      : has(v, "exploring", "gathering") ? 0
      : 5),
  },
  {
    id: "diagnosis", part: "need", max: 3,
    points: (a) => ask(a.diagnosis, (v) =>
      has(v, "on medication") && !has(v, "not on medication") ? 3
      : v.startsWith("yes") ? 2
      : has(v, "think so", "not tested", "not sure") ? 1
      : 0),
  },
  {
    id: "stuck", part: "need", max: 3,
    points: (a) => ask(a.stuck, (v) =>
      has(v, "more than 3", "1 to 3", "over a year") ? 3
      : has(v, "6 months to 1", "6–12", "6-12") ? 2
      : 1),
  },
  {
    id: "goal", part: "need", max: 2,
    points: (a) => ask(a.goal, (v) =>
      has(v, "10 to 15", "15 to 20", "more than 20") ? 2
      : has(v, "5 to 10") ? 1
      : 0),
  },
  {
    id: "pattern", part: "need", max: 2,
    points: (a) => ask(a.pattern, (v) =>
      has(v, "eat less", "then it stops", "won't move") ? 2 : 1),
  },
  {
    id: "city", part: "fit", max: 3,
    points: (a) => ask(a.city, (v) => (METRO.test(v) ? 3 : 0)),
  },
  {
    id: "age", part: "fit", max: 2,
    points: (a) => ask(a.age, (v) =>
      has(v, "36 to 40", "41 to 50", "over 50") ? 2
      : has(v, "30 to 35") ? 1
      : 0),
  },
];

/** The seven parts in the order the desk lists them, with their share of 100. */
export const PARTS: readonly { id: string; label: string; max: number }[] = [
  { id: "pay", label: "Can pay", max: 25 },
  { id: "paidBefore", label: "Paid for help before", max: 15 },
  { id: "decides", label: "Decides on money", max: 10 },
  { id: "start", label: "Wants to start", max: 15 },
  { id: "need", label: "Need", max: 10 },
  { id: "fit", label: "Fit", max: 5 },
  { id: "action", label: "Action after quiz", max: 20 },
];

/** Points for each thing she did after the quiz. */
export const ACTION_POINTS = { booked: 5, confirmed: 5, reportSent: 5, replied: 5 } as const;

const ANSWER_SHARE = 80;

/** Her Lead score, or null when fewer than three questions were answered. */
export function leadScore100(
  answers: LeadAnswers | null | undefined,
  actions: LeadActions,
  cutoffs: BandCutoffs = BAND_CUTOFFS,
): LeadScore100 | null {
  const a = answers ?? {};
  let earned = 0;
  let available = 0;
  const byPart = new Map<string, { got: number; max: number }>();
  let answered = 0;
  for (const q of QUESTIONS) {
    const p = q.points(a);
    if (p === null) continue;
    answered++;
    const got = Math.max(0, Math.min(q.max, p));
    earned += got;
    available += q.max;
    const cur = byPart.get(q.part) ?? { got: 0, max: 0 };
    byPart.set(q.part, { got: cur.got + got, max: cur.max + q.max });
  }
  if (answered < 3 || available === 0) return null;

  // Scale the answered questions to the 80 answer points. Each part is shown on
  // the same scale, so the parts add up to the score within rounding.
  const scale = ANSWER_SHARE / available;
  const action =
    (actions.booked ? ACTION_POINTS.booked : 0) +
    (actions.confirmed ? ACTION_POINTS.confirmed : 0) +
    (actions.reportSent ? ACTION_POINTS.reportSent : 0) +
    (actions.replied ? ACTION_POINTS.replied : 0);

  const parts: LeadScorePart[] = PARTS.map(({ id, label, max }) => {
    if (id === "action") return { id, label, got: action, max };
    const p = byPart.get(id);
    if (!p) return { id, label, got: 0, max: 0 };
    return { id, label, got: Math.round(p.got * scale), max: Math.round(p.max * scale) };
  });

  const score = Math.max(0, Math.min(100, Math.round(earned * scale) + action));
  return { score, band: bandOf(score, a, cutoffs), parts };
}

/** The Leads sheet headers her answers live under, first match wins (rightmost copy of each). */
export const ANSWER_HEADERS: Readonly<Record<keyof LeadAnswers, readonly string[]>> = {
  budget: ["Budget", "Investment Ability"],
  tried: ["Tried Before"],
  decision: ["Decision Maker"],
  partner: ["Partner On Call"],
  timing: ["Timing"],
  diagnosis: ["Diagnosis", "Thyroid Condition"],
  stuck: ["Struggle Duration"],
  goal: ["Goal", "Main Goal"],
  pattern: ["Biggest Challenge"],
  age: ["Age"],
  city: ["City"],
};

/** Column index of each answer in a header row; -1 when the sheet has none. */
export function answerColumns(header: readonly string[]): Record<keyof LeadAnswers, number> {
  const hdr = header.map((h) => String(h ?? "").trim());
  const out = {} as Record<keyof LeadAnswers, number>;
  for (const [key, names] of Object.entries(ANSWER_HEADERS) as [keyof LeadAnswers, readonly string[]][]) {
    out[key] = names.map((n) => hdr.lastIndexOf(n)).find((i) => i >= 0) ?? -1;
  }
  return out;
}

/** Her answers from one sheet row, given answerColumns(header). Blank cells are left out. */
export function answersFromRow(cols: Record<keyof LeadAnswers, number>, row: readonly unknown[]): LeadAnswers {
  const out: LeadAnswers = {};
  for (const [key, i] of Object.entries(cols) as [keyof LeadAnswers, number][]) {
    const v = i >= 0 ? String(row[i] ?? "").trim() : "";
    if (v) out[key] = v;
  }
  return out;
}
