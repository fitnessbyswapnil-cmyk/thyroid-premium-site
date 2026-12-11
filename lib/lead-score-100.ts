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
 * Nothing here is sent anywhere. Meta never receives the score or the answers.
 */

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

export const BAND_CUTOFFS = { hot: 75, warm: 55 } as const;

export function bandFor(score: number): LeadBand {
  return score >= BAND_CUTOFFS.hot ? "Hot" : score >= BAND_CUTOFFS.warm ? "Warm" : "Cool";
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
      has(v, "50,000", "50000", "30,000", "30000") ? 25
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
export function leadScore100(answers: LeadAnswers | null | undefined, actions: LeadActions): LeadScore100 | null {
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
  return { score, band: bandFor(score), parts };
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
