/**
 * lib/ideal-client.ts: PURE. Who counts as the owner's ideal client, and
 * which cities count as metro.
 *
 * WHY (2-Dec-2026). QualifiedSchedule is the Meta event that is meant to tell
 * the ads which bookings came from buyers. It used to fire whenever the quiz
 * lead score reached 45, and 43 of the 49 real bookings since September
 * cleared that bar, so it told Meta almost nothing that Schedule did not. The
 * owner wants leads who can pay, are ready now, decide for themselves and
 * live in a metro. This rule fires only for her.
 *
 * It is a HYPOTHESIS. None of the 11 paying clients so far took this quiz, so
 * no answer has yet been shown to predict a sale. Recheck it once about ten
 * paying clients have quiz answers. In the meantime the metro part has the only
 * evidence there is: 5 of 11 paying clients are metro, against 38% of bookings.
 *
 * Meta receives ONLY whether this rule passed, as the presence of a
 * QualifiedSchedule event. Never the answers, the score or the city. The
 * dataset is flagged under Meta's health-data terms (decision #218).
 *
 * The answer strings are the quiz's own option labels as /api/quiz-lead
 * writes them to the Leads sheet (app/decode/DecodeQuiz.tsx). The budget
 * labels changed on 24-Dec-2026 (lib/budget-answers), so the budget lists
 * below hold the new ones and the ones earlier leads gave. A test fails if a
 * label the quiz should still offer stops existing there.
 */
import { BUDGET_DISCUSS, BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS } from "./budget-answers.ts";
import { PARTNER_ON_CALL_HEADER } from "./decode-commitment.ts";
import { classifyDecisionRole, classifyPartnerOnCall } from "./decision-maker.ts";

/** What she answered, read back from her Leads row by header name. */
export type IdealAnswers = {
  /** "Budget": "Yes, in one payment" … "Not right now" (lib/budget-answers), or an older label. */
  budget?: string;
  /** "Timing": "This week" … "Just exploring for now". */
  timing?: string;
  /** "City": "Delhi NCR", "Mumbai", … "Somewhere else", or free text from older funnels. */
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

/** Can pay for the coaching, whatever her timing. The last two are what leads
 *  before 24-Dec-2026 answered. */
export const BUDGET_HIGH: readonly string[] = [
  BUDGET_ONE_PAYMENT,
  BUDGET_TWO_PARTS,
  "I can invest ₹50,000",
  "I can invest ₹30,000",
];
/** Counts only when she also wants to start this week. The last one is what
 *  leads before 24-Dec-2026 answered. */
export const BUDGET_MID: readonly string[] = [BUDGET_DISCUSS, "I can invest ₹15,000"];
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

/** Why a booking is not ideal. Logged as codes, never as her answers. */
export type IdealReason = "no_answers" | "budget" | "timing" | "city" | "decision";

export type IdealVerdict = { ideal: boolean; reasons: IdealReason[] };

const t = (v: string | undefined) => String(v ?? "").trim();

/**
 * TRUE only when ALL hold:
 *  - budget: "Yes, in one payment" or "Yes, in 2 parts" (before 24-Dec-2026:
 *    ₹50,000 or ₹30,000); or "Yes, after I discuss it at home" (before:
 *    ₹15,000) together with "This week". "Not right now" and the old "I'll
 *    decide on the call" never qualify;
 *  - timing: "This week" or "This month";
 *  - city: a metro area (isMetroCity);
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
  const city = t(a?.city);
  const decision = t(a?.decisionMaker);
  const partner = t(a?.partnerOnCall);

  if (!budget && !timing && !city && !decision && !partner) return { ideal: false, reasons: ["no_answers"] };

  const reasons: IdealReason[] = [];
  const budgetOk = BUDGET_HIGH.includes(budget) || (BUDGET_MID.includes(budget) && timing === TIMING_THIS_WEEK);
  if (!budgetOk) reasons.push("budget");
  if (timing !== TIMING_THIS_WEEK && timing !== TIMING_THIS_MONTH) reasons.push("timing");
  if (!isMetroCity(city)) reasons.push("city");
  const decides = classifyDecisionRole(decision) === "sole" || classifyPartnerOnCall(partner) === PARTNER_JOINS;
  if (!decides) reasons.push("decision");
  return { ideal: reasons.length === 0, reasons };
}
