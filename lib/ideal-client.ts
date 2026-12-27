/**
 * lib/ideal-client.ts: PURE. Who counts as the owner's ideal client, and
 * which cities count as metro.
 *
 * The rule is used in three places, all for the owner: the "Ideal client"
 * badge on the desk (lib/ideal-client-stamp), his own WhatsApp alert when an
 * ideal client books (lib/owner-alert, from app/api/cal-webhook), and the
 * weekly count on the desk's Numbers tab (lib/numbers). No Meta or browser
 * event carries it.
 *
 * It asks whether she can pay, is ready now and can decide. City is not part
 * of it (since 25-Dec-2026): the ad set chooses the cities. isMetroCity stays
 * here because the lead score reads it (lib/lead-scoring).
 *
 * Recheck it once about ten paying clients have quiz answers.
 *
 * No health answer is read here: not the diagnosis, weight, age, report or
 * medicine.
 *
 * The answer strings are the quiz's own option labels as /api/quiz-lead
 * writes them to the Leads sheet (app/decode/DecodeQuiz.tsx). The budget
 * labels changed on 24-Dec-2026 and again on 28-Dec-2026, to three ranges
 * (lib/budget-answers), so the budget lists below hold the ranges and the ones
 * earlier leads gave. A test fails if a label the quiz should still offer
 * stops existing there.
 */
import { BUDGET_DISCUSS, BUDGET_ONE_PAYMENT, BUDGET_RANGES, BUDGET_TWO_PARTS } from "./budget-answers.ts";
import { PARTNER_ON_CALL_HEADER } from "./decode-commitment.ts";
import { classifyDecisionRole, classifyPartnerOnCall } from "./decision-maker.ts";

/** What she answered, read back from her Leads row by header name. */
export type IdealAnswers = {
  /** "Budget": "₹20,000 to ₹30,000" … "Not right now" (lib/budget-answers), or an older label. */
  budget?: string;
  /** "Timing": "This week" … "Just exploring for now". */
  timing?: string;
  /** "City": read back with the rest and shown on the desk. Not part of the rule. */
  city?: string;
  /** "Decision Maker": free text, several wordings across funnels (lib/decision-maker). */
  decisionMaker?: string;
  /** "Partner On Call": "yes" | "unsure" | "no" (lib/decode-commitment). */
  partnerOnCall?: string;
};

/** The Leads sheet headers those answers live under. */
export const IDEAL_ANSWER_HEADERS = {
  budget: "Budget",
  timing: "Timing",
  city: "City",
  decisionMaker: "Decision Maker",
  partnerOnCall: PARTNER_ON_CALL_HEADER,
} as const satisfies Record<keyof IdealAnswers, string>;

/** Can pay for the coaching, whatever her timing: each of the three ranges.
 *  The two after them were offered 24 to 28-Dec-2026, and the last two are what
 *  leads before that answered. */
export const BUDGET_HIGH: readonly string[] = [
  ...BUDGET_RANGES,
  BUDGET_ONE_PAYMENT,
  BUDGET_TWO_PARTS,
  "I can invest ₹50,000",
  "I can invest ₹30,000",
];
/** Counts only when the person she will ask joins the call. Offered 24 to
 *  28-Dec-2026, so only leads from those days hold it. */
export const BUDGET_WITH_PARTNER: readonly string[] = [BUDGET_DISCUSS];
export const TIMING_THIS_WEEK = "This week";
export const TIMING_THIS_MONTH = "This month";
/** Partner On Call value meaning the decision-maker joins the call (classifyPartnerOnCall). */
export const PARTNER_JOINS = "yes";

/**
 * Metro areas, matched as whole words in her city answer, case-insensitive.
 * The /decode quiz offers fixed options ("Delhi NCR", "Mumbai", "Bengaluru",
 * "Hyderabad", "Pune", "Chennai", "Kerala", "Somewhere else"); older funnels
 * and Cal.com stored free text, so suburbs and old spellings count too.
 */
export const METRO_AREAS: Readonly<Record<string, readonly string[]>> = {
  Mumbai: ["mumbai", "bombay", "thane", "navi mumbai"],
  "Delhi NCR": ["delhi", "new delhi", "ncr", "noida", "greater noida", "gurgaon", "gurugram", "ghaziabad", "faridabad"],
  Bengaluru: ["bengaluru", "bangalore", "banglore", "bengaluru urban"],
  Pune: ["pune", "pimpri", "chinchwad"],
  Hyderabad: ["hyderabad", "secunderabad"],
  Chennai: ["chennai", "madras"],
  Kolkata: ["kolkata", "calcutta"],
  Ahmedabad: ["ahmedabad", "amdavad"],
};

const METRO_RE = new RegExp(
  `\\b(?:${Object.values(METRO_AREAS)
    .flat()
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"))
    .join("|")})\\b`,
  "i",
);

/** Is this city answer one of the metro areas above? Blank and "Somewhere else" are not. */
export function isMetroCity(city: string | null | undefined): boolean {
  const s = String(city ?? "").replace(/[^\p{L}\s]/gu, " ").trim();
  return s !== "" && METRO_RE.test(s);
}

/** Why she is not ideal. Logged as codes, never as her answers. */
export type IdealReason = "no_answers" | "budget" | "timing" | "decision";

export type IdealVerdict = { ideal: boolean; reasons: IdealReason[] };

const t = (v: string | undefined) => String(v ?? "").trim();

/**
 * TRUE only when ALL hold:
 *  - budget: any of the three ranges, "₹20,000 to ₹30,000" and up (24 to
 *    28-Dec-2026: "Yes, in one payment" or "Yes, in 2 parts"; before that:
 *    ₹50,000 or ₹30,000); or the old "Yes, after I discuss it at home" when
 *    that person joins the call. "Not right now", the old "I'll decide on the
 *    call" and the old ₹15,000 (under the lowest range) never qualify;
 *  - timing: "This week" or "This month";
 *  - decision: she decides on her own, or her partner will join the call.
 *    Read through lib/decision-maker, which knows every funnel's wording
 *    ("Yes, I decide on my own", /assessment's "Yes, I am the sole financial
 *    decision-maker", /book's "I decide for myself", …) and reads a shared
 *    answer as shared first. "unsure" and "no" partners do not count.
 * Missing answers fail their check. A booking with no answers at all is not ideal.
 */
export function idealClientVerdict(a: IdealAnswers | null | undefined): IdealVerdict {
  const budget = t(a?.budget);
  const timing = t(a?.timing);
  const decision = t(a?.decisionMaker);
  const partner = t(a?.partnerOnCall);

  if (!budget && !timing && !decision && !partner) return { ideal: false, reasons: ["no_answers"] };

  const reasons: IdealReason[] = [];
  const partnerJoins = classifyPartnerOnCall(partner) === PARTNER_JOINS;
  const budgetOk = BUDGET_HIGH.includes(budget) || (BUDGET_WITH_PARTNER.includes(budget) && partnerJoins);
  if (!budgetOk) reasons.push("budget");
  if (timing !== TIMING_THIS_WEEK && timing !== TIMING_THIS_MONTH) reasons.push("timing");
  const decides = classifyDecisionRole(decision) === "sole" || partnerJoins;
  if (!decides) reasons.push("decision");
  return { ideal: reasons.length === 0, reasons };
}
