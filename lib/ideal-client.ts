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
 * writes them to the Leads sheet (app/decode/DecodeQuiz.tsx). A test reads
 * that file and fails if any label here stops existing there.
 *
 * 9-Dec-2026 (QZ-02). The budget answer is read as a band (lib/budget-bands),
 * not as a label, so the answers stored before the budget options changed and
 * the ones stored after are judged by one rule. And the rule is now one of
 * several written out below (FIT_RULES), chosen by ONE constant,
 * ACTIVE_FIT_RULE. The owner picks it from the back-test
 * (scripts/backtest-fit.mjs); changing the pick is a one-word edit there.
 */
import { PARTNER_ON_CALL_HEADER } from "./decode-commitment.ts";
import { classifyDecisionRole, classifyPartnerOnCall } from "./decision-maker.ts";
import { budgetBand } from "./budget-bands.ts";

/** What she answered, read back from her Leads row by header name. */
export type IdealAnswers = {
  /** "Budget": one of the quiz's budget options, old or new (lib/budget-bands). */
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

/**
 * One version of the rule. Timing (this week or this month) and the decision
 * (she decides alone, or her partner joins the call) are the same in every
 * version; these three parts are what the versions differ on.
 */
export type FitRule = {
  /** One line for the back-test's printout. */
  label: string;
  /** The "mid" budget band: passes whatever her timing, or only with "This week". */
  mid: "always" | "this_week";
  /** "I'll decide on the call": never passes, or passes when she starts this week or this month AND decides alone. */
  decide: "never" | "soon_and_alone";
  /** Must she live in a metro area (isMetroCity)? */
  metro: boolean;
};

/**
 * Every version of the rule the back-test compares. The "high" budget band
 * passes in all of them; "low", "Not right now" and an unreadable budget pass
 * in none.
 */
export const FIT_RULES = {
  /** The rule of 2-Dec-2026, unchanged, read by band. */
  original: {
    label: "the rule of 2-Dec-2026: mid budget only with This week; decide-on-the-call never; metro only",
    mid: "this_week",
    decide: "never",
    metro: true,
  },
  /** The audit's proposal (QZ-02). */
  bands: {
    label: "QZ-02: mid budget passes; decide-on-the-call passes when she starts this week or month and decides alone; metro only",
    mid: "always",
    decide: "soon_and_alone",
    metro: true,
  },
  /** The same, without the metro condition, so the back-test shows what that condition costs. */
  bands_any_city: {
    label: "QZ-02 without the metro condition: any city",
    mid: "always",
    decide: "soon_and_alone",
    metro: false,
  },
} as const satisfies Record<string, FitRule>;

export type FitRuleName = keyof typeof FIT_RULES;

/**
 * THE OWNER'S PICK: which version decides QualifiedSchedule and the "Ideal
 * client" badge. To change it, change this one word to another name from
 * FIT_RULES. Nothing else needs editing.
 *
 * "bands" is the default the audit proposed. It is a default, not a result:
 * run the back-test (scripts/backtest-fit.mjs) on an export of the Leads sheet
 * and pick from its numbers.
 */
export const ACTIVE_FIT_RULE: FitRuleName = "bands";

export const TIMING_THIS_WEEK = "This week";
export const TIMING_THIS_MONTH = "This month";
/** Partner On Call value meaning the decision-maker joins the call (classifyPartnerOnCall). */
export const PARTNER_JOINS = "yes";

/**
 * Metro areas, matched as whole words in her city answer, case-insensitive.
 * The /decode quiz offers fixed options ("Delhi NCR", "Mumbai", "Bengaluru",
 * "Hyderabad", "Pune", "Chennai", "Kolkata", "Ahmedabad", "Kochi / Kerala",
 * "Somewhere else", "Outside India"); older funnels and Cal.com stored free
 * text, so suburbs and old spellings count too.
 *
 * "Kochi / Kerala" was "Kerala" until 9-Dec-2026 and older rows hold that
 * word. Neither is a metro area here, so both read the same: not metro. If
 * the owner decides Kochi should count, add it as a new entry below with both
 * "kochi" and "kerala", so old and new rows keep reading alike.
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
 * TRUE only when ALL hold, under the version named by `rule` (ACTIVE_FIT_RULE
 * unless the back-test or a test hands in another):
 *  - budget, by band (lib/budget-bands): "high" passes. "mid" passes, or
 *    passes only with "This week", as the version says. "I'll decide on the
 *    call" never passes, or passes when she starts this week or this month
 *    and decides on her own, as the version says. "low", "Not right now" and
 *    an unreadable answer never pass;
 *  - timing: "This week" or "This month";
 *  - city: a metro area (isMetroCity), where the version asks for one;
 *  - decision: she decides on her own, or her partner will join the call.
 *    Read through lib/decision-maker, which knows every funnel's wording
 *    ("Yes, I decide on my own", /assessment's "Yes, I am the sole financial
 *    decision-maker", /book's "I decide for myself", …) and reads a shared
 *    answer as shared first. "unsure" and "no" partners do not count.
 * Missing answers fail their check. A booking with no answers at all is not ideal.
 */
export function idealClientVerdict(a: IdealAnswers | null | undefined, rule: FitRuleName = ACTIVE_FIT_RULE): IdealVerdict {
  const budget = t(a?.budget);
  const timing = t(a?.timing);
  const city = t(a?.city);
  const decision = t(a?.decisionMaker);
  const partner = t(a?.partnerOnCall);

  if (!budget && !timing && !city && !decision && !partner) return { ideal: false, reasons: ["no_answers"] };

  const version: FitRule = FIT_RULES[rule];
  const reasons: IdealReason[] = [];
  const soon = timing === TIMING_THIS_WEEK || timing === TIMING_THIS_MONTH;
  const alone = classifyDecisionRole(decision) === "sole";
  const band = budgetBand(budget);
  const budgetOk =
    band === "high" ||
    (band === "mid" && (version.mid === "always" || timing === TIMING_THIS_WEEK)) ||
    (band === "decide" && version.decide === "soon_and_alone" && soon && alone);
  if (!budgetOk) reasons.push("budget");
  if (!soon) reasons.push("timing");
  if (version.metro && !isMetroCity(city)) reasons.push("city");
  const decides = alone || classifyPartnerOnCall(partner) === PARTNER_JOINS;
  if (!decides) reasons.push("decision");
  return { ideal: reasons.length === 0, reasons };
}
