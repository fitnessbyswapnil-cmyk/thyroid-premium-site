/**
 * lib/roadmap-copy.ts — PURE. Every sentence she reads on her roadmap page
 * (/r/<token>) and in the WhatsApp message that brings her to it. Nothing
 * here is written by a model: the transcript reader (lib/call-extract) only
 * ticks ids from ROADMAP_EXTRA_IDS, and each id has its fixed line below.
 *
 * The programme facts follow Terms v1.1 (lib/legal/terms-v1-1.ts, 8.1): 12
 * weeks; an onboarding call of 45 to 60 minutes within 7 days; Plan 1 within
 * 5 working days of that call, Plan 2 in week 5, Plan 3 in week 9; a weekly
 * check-in review; a progress review every two weeks (weeks 2 to 12) on a call
 * or in writing; up to 2 changes to each plan; WhatsApp support Monday to
 * Saturday, 10 am to 7 pm IST, with a reply within one working day; the client
 * community during the term. Change a line here only with the Terms open.
 *
 * lib/roadmap-copy.test.ts holds the rules: no em dash, no cure or reversal,
 * no kg, no diagnosis, no medicine, no doctor; the footer says it is
 * lifestyle coaching and not a diagnosis.
 */

/** The extras he may name on the call, each with its one fixed line. */
export const ROADMAP_EXTRA_IDS = ["indian_meals", "home_or_gym", "demo_videos", "app_access"] as const;
export type RoadmapExtraId = (typeof ROADMAP_EXTRA_IDS)[number];

export const ROADMAP_EXTRAS: Readonly<Record<RoadmapExtraId, string>> = {
  indian_meals: "Meals built from the Indian food you already eat",
  home_or_gym: "Workouts you can do at home or in a gym",
  demo_videos: "Demo videos for the exercises in your plan",
  app_access: "Your plan in the app as well as a PDF",
};

export function isRoadmapExtraId(s: unknown): s is RoadmapExtraId {
  return typeof s === "string" && (ROADMAP_EXTRA_IDS as readonly string[]).includes(s);
}

/** "₹30,000", as lib/payment-links tierLabel writes it. */
export const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** "12 December", in India time. */
export function callDateLabel(ms: number): string {
  return new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
}

// ── The 12 weeks ─────────────────────────────────────────────────────────────

export const WEEKS = 12;
/** The weeks a new diet and workout plan arrives (Terms 8.1: Plans 1, 2 and 3). */
export const PLAN_WEEKS: readonly number[] = [1, 5, 9];
/** The weeks of the progress review (Terms 8.1: weeks 2, 4, 6, 8, 10 and 12). */
export const REVIEW_WEEKS: readonly number[] = [2, 4, 6, 8, 10, 12];

export type MapStep = { when: string; what: string; detail: string };

export const MAP_STEPS: readonly MapStep[] = [
  { when: "Start", what: "Onboarding call", detail: "45 to 60 minutes, within 7 days of joining." },
  { when: "Week 1", what: "Plan 1", detail: "Your diet and workout plan, within 5 working days of that call." },
  { when: "Week 5", what: "Plan 2", detail: "Both plans updated from your first four weeks." },
  { when: "Week 9", what: "Plan 3", detail: "Updated again for the last four weeks." },
  { when: "Every week", what: "Check-in", detail: "You send it, I review it." },
  { when: "Every 2 weeks", what: "Progress review", detail: "On a call or in writing." },
  { when: "Mon to Sat", what: "WhatsApp support", detail: "10 am to 7 pm, a reply within one working day." },
];

/** The counts under the week strip. */
export const MAP_COUNTS: readonly { n: string; label: string }[] = [
  { n: "3 + 3", label: "diet and workout plans" },
  { n: "12", label: "weekly check-ins" },
  { n: "6", label: "progress reviews" },
  { n: "1", label: "onboarding call" },
];

export const CALLS_LINE = "Calls: the onboarding call, then a call or a written review every 2 weeks, 6 in all.";

// ── The rest of the page ─────────────────────────────────────────────────────

export const COPY = {
  pageTitle: "Your 12-week plan",
  prepared: (callAt: number | null) => (callAt ? `Prepared after our call on ${callDateLabel(callAt)}` : "Prepared after our call"),
  thanks: "Thank you for your time on the call. Everything we spoke about is on this page, to read again or to show at home.",
  coachRole: "Your coach",

  mapTitle: "The 12 weeks",
  mapRows: { plans: "Plans", reviews: "Reviews", checkins: "Check-ins" },
  stripLabel: "Weeks 1 to 12: a new plan in weeks 1, 5 and 9, a progress review every 2 weeks, a check-in every week.",

  trackTitle: "How we track progress",
  trackWeekly: "In your weekly check-in",
  trackWeeklyItems: ["Weight", "Inches", "Energy", "Sleep", "Bloating"],
  trackMonthly: "Every 4 weeks",
  trackMonthlyItems: ["Progress photos"],

  nothingTitle: "If nothing changes",
  nothingLines: [
    "The same routine tends to bring the same days: low energy, broken sleep, clothes that feel tight.",
    "Another diet that starts on Monday and is over by Thursday.",
    "Twelve weeks from now, the same place as today, only more tired of trying.",
  ],

  getTitle: "What you get",
  getStandard: [
    "Onboarding call, 45 to 60 minutes",
    "3 diet plans and 3 workout plans: at the start, in week 5 and in week 9",
    "Up to 2 changes to each plan",
    "A weekly check-in review, weeks 1 to 12",
    "A progress review every 2 weeks, on a call or in writing",
    "WhatsApp support, Monday to Saturday, 10 am to 7 pm",
    "The client community, for the 12 weeks",
  ],
  getExtrasTitle: "From our call",

  priceTitle: "To begin",
  priceCaption: "for the full 12 weeks",
  payLabel: (price: number) => `Pay ${inr(price)}`,
  payNote: "Secure payment through Cashfree.",
  noLink: "Reply to my WhatsApp message and I will send your payment link.",
  termsLabel: "Terms of Service",
  refundLabel: "No-Refund Policy",

  download: "Download PDF",
  footer: "Lifestyle coaching, not a diagnosis or medical treatment. Results differ from person to person.",
} as const;

/**
 * Tiers that may be paid in two parts, and the two amounts. Empty until he
 * sets one: a tier listed here gets INSTALMENT_LINE under its pay button.
 */
export const INSTALMENT_SPLITS: Readonly<Partial<Record<number, readonly [number, number]>>> = {};

export function instalmentLine(price: number, splits = INSTALMENT_SPLITS): string | null {
  const split = splits[price];
  if (!split || split[0] + split[1] !== price) return null;
  const [a, b] = split;
  return a === b
    ? `You can also pay in two parts of ${inr(a)}. Reply on WhatsApp and I will set it up.`
    : `You can also pay in two parts, ${inr(a)} and then ${inr(b)}. Reply on WhatsApp and I will set it up.`;
}

// ── The messages ─────────────────────────────────────────────────────────────

/** The free-form message, inside her 24-hour window. */
export function roadmapMessage(first: string, url: string): string {
  const hi = first ? `Hi ${first},` : "Hi,";
  return [
    `${hi} thank you for your time on the call.`,
    `Here is your 12-week plan with everything we spoke about, and the payment link: ${url}`,
    "You can save it as a PDF to read again or show at home.",
    "Swapnil",
  ].join("\n\n");
}

/**
 * roadmap_ready_v1 (docs/templates/roadmap_ready_v1.md): {{1}} her first name,
 * {{2}} the call's date (callDateLabel); the button's {{1}} is her token.
 */
export const ROADMAP_TEMPLATE = "roadmap_ready_v1";
export const ROADMAP_TEMPLATE_BODY =
  "Hi {{1}}, Swapnil here. Thank you for your consultation call on {{2}}. The twelve-week plan we discussed on the call is ready for you. Tap the button below to open it.";

/** The template's body values, in order. */
export const roadmapTemplateParams = (first: string, callAt: number): [string, string] => [first, callDateLabel(callAt)];
