/**
 * lib/blocker-copy.ts — PURE. Every word a woman reads on her Blocker Map
 * (app/map/[token]) and in the WhatsApp message that brings her there
 * (lib/jobs/blocker-map), in one file the owner approves once.
 *
 * WHAT A LINE MAY SAY
 * What a blocker is and why it holds weight, in general terms, in the coach's
 * own voice. Never what SHE has: no line reads a value, names a condition she
 * might have, or says anything about a tablet or a dose. Her own quiz words
 * and the values printed on her report sit beside these lines as data; the
 * page draws no conclusion this file did not write.
 *
 * NOTHING HERE IS WRITTEN BY AI. lib/blocker-copy.test.ts holds the rules: no
 * em dash, no cure or reversal words, no weight promise, no doctor claim, and
 * the blocker names equal to lib/root-cause ROOTS.
 *
 * Plain ASCII in the WhatsApp texts: no emoji, no symbols.
 */

/** A blocker is one of her roots (lib/root-cause RootId, without "other"). */
export type BlockerId = "thyroid" | "energy" | "sugar" | "hormone" | "inflam" | "fats";

/**
 * The order blockers fill the map after her own: the most common first. Her
 * own roots (from her report, else her answers) always come before these.
 */
export const BLOCKER_ORDER: readonly BlockerId[] = ["thyroid", "energy", "sugar", "hormone", "inflam", "fats"];

/** Each blocker's name (the same as lib/root-cause ROOTS) and its one line. */
export const BLOCKER_COPY: Readonly<Record<BlockerId, { name: string; line: string }>> = {
  thyroid: {
    name: "Slow thyroid engine",
    line: "When the thyroid runs slow, the body burns less. That is often why eating less stops working.",
  },
  energy: {
    name: "Empty energy tank",
    line: "When the body is short on what it needs to make energy, you feel drained and every plan is harder to keep.",
  },
  sugar: {
    name: "Fat-storing mode",
    line: "When the body struggles with sugar, it stores fat more easily, mostly around the belly.",
  },
  hormone: {
    name: "Hormones shifting",
    line: "After 40, hormone changes and the thyroid often pull the weight up together.",
  },
  inflam: {
    name: "Inflammation and stress",
    line: "Stress and inflammation keep the body in protect mode, so it holds on to weight and water.",
  },
  fats: {
    name: "Slowed-down metabolism",
    line: "Raised blood fats often travel with a slower metabolism. More dieting does not fix that.",
  },
};

/** The quiz answers shown as her signs, in the order they are picked, each under the gist of its question. */
export const SIGN_LABELS = {
  pattern: "When you try to lose weight",
  stuck: "Your weight has been stuck for",
  diagnosis: "Your thyroid",
  goal: "You want to lose",
  age: "Your age",
} as const;

/** The words on the page. Functions take data only (her first name, a date), never a sentence. */
export const PAGE = {
  title: "Your Blocker Map",
  description: "Your one-page map for our call.",
  heading: (first: string) => (first ? `${first}, your Blocker Map` : "Your Blocker Map"),
  callLabel: "Our call",
  ist: "IST",
  introQuiz: "One page, made from your answers. Read it before we speak.",
  introReport: "One page, made from your answers and your report. Read it before we speak.",
  signsHeading: "What you told me",
  blockersHeading: "Three blockers to look at first",
  fromAnswers: "From your answers",
  fromReport: "From your report",
  toCheck: "We check this on our call",
  sealedHeading: "Two more, sealed",
  sealedLine: "We open these on your call.",
  sealedName: (n: number) => `Blocker ${n}`,
  reportHeading: "From your report",
  reportNote: "Values and ranges exactly as your lab printed them.",
  low: "Low",
  high: "High",
  inRange: "In range",
  bring: "Bring a pen, and anyone who decides with you, for the last 15 minutes.",
  download: "Download PDF",
  footer: "Lifestyle coaching, not a diagnosis. Discuss your report values with your doctor.",
  coachRole: "Your coach",
  loadFailed: "Your map could not load just now. Please open the link again in a minute.",
} as const;

/** The free-form WhatsApp texts (her window open). {url} is her private link. */
export const MESSAGES = {
  quiz: (first: string, day: string, time: string, url: string) =>
    `Hi ${first}, Swapnil here. Before our call on ${day} at ${time}, I made your Blocker Map from your answers. It is one page, and only you have this link: ${url}`,
  report: (first: string, day: string, time: string, url: string) =>
    `Hi ${first}, Swapnil here. Your Blocker Map for our call on ${day} at ${time} is ready, with the values from your report. Only you have this link: ${url}`,
  updated: (first: string, url: string) =>
    `Hi ${first}, your Blocker Map is updated with the values from your report. Open it here before our call: ${url}`,
} as const;

/**
 * precall_map_ready_v1 (UTILITY), for when her window is shut. {{1}} is her
 * first name; the URL button's {{1}} is her token. The body in
 * docs/templates/precall_map_ready_v1.md is this string exactly (a test holds
 * them together).
 */
export const MAP_TEMPLATE = "precall_map_ready_v1";
export const MAP_TEMPLATE_BODY =
  "Hi {{1}}, Swapnil here. Your Blocker Map for your booked consultation call is ready. It is one page to read before we speak. Tap the button below to open it.";
export const MAP_TEMPLATE_BUTTON = "Open my map";
