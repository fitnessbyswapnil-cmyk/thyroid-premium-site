/**
 * The two 3-month plans: every price, date and payment link on /premium-plans
 * comes from this file and is typed nowhere else. lib/premium-plans.test.ts
 * holds the page to that.
 *
 * To switch a button to Cashfree: open the link, check it shows the right
 * amount, then set `live: true`. While it is false the button opens WhatsApp
 * with the plan's name already typed.
 */
export type PlanId = "plan" | "pro";

/** Every facility, named once and explained in one plain line. */
export const FACILITIES = {
  diet: { label: "Diet plan made for you", what: "What to eat at each meal, from food you cook at home." },
  workout: { label: "Workout plan made for you", what: "Which exercises to do each day, for home or gym." },
  review: { label: "I review your progress", what: "I go through your progress myself and tell you what to do next." },
  abs: { label: "Six-pack abs guide", what: "Core training and the food side of visible abs." },
  recipes: { label: "Recipe book", what: "Simple recipes that fit your plan." },
  tracking: { label: "Progress tracking", what: "Log your weight and workouts in the app." },
  guide: { label: "Workout guide with exercise demos", what: "See how to do each exercise the right way." },
  app: { label: "App access", what: "Your plans and progress in one place, on your phone." },
} as const;

/** What one plan gives for one facility. `false` means it is not in this plan. */
export type PlanRow = { facility: keyof typeof FACILITIES; value: string | false };

export type Plan = {
  id: PlanId;
  name: string;
  /** What this package is, in one line. */
  what: string;
  forWho: string;
  regular: number;
  launch: number;
  rows: readonly PlanRow[];
  cashfree: string;
  live: boolean;
};

export const MONTHS = 3;
const DAYS = 90;

/** The last day of the launch price, India time. */
export const launchEndsOn = "2027-01-31";
export const LAUNCH_LINE = "Launch price till 31 January 2027";

/** False from the first moment of 1 February 2027 in India. */
export const isLaunchOn = (now: number) => now <= Date.parse(`${launchEndsOn}T23:59:59.999+05:30`);

/** Pro first: the order on a phone. Desktop puts Pro on the right in CSS. */
export const PLANS: readonly Plan[] = [
  {
    id: "pro",
    name: "Fat Loss Pro",
    what: "A new diet and workout plan every month, with my review every 2 weeks.",
    forWho: "You want your plan changed as your body changes.",
    regular: 10000,
    launch: 7900,
    rows: [
      { facility: "diet", value: "A new one every month (3)" },
      { facility: "workout", value: "A new one every month (3)" },
      { facility: "review", value: "Every 2 weeks, in the app" },
      { facility: "abs", value: "Included" },
      { facility: "recipes", value: "Included" },
      { facility: "tracking", value: "Included" },
      { facility: "guide", value: "Included" },
      { facility: "app", value: "3 months" },
    ],
    cashfree: "https://payments.cashfree.com/forms/fat-loss-7900",
    live: false,
  },
  {
    id: "plan",
    name: "Fat Loss Plan",
    what: "One diet plan and one workout plan for the full 3 months.",
    forWho: "You want a clear plan and can follow it yourself.",
    regular: 8000,
    launch: 5900,
    rows: [
      { facility: "diet", value: "1 plan" },
      { facility: "workout", value: "1 plan, home or gym" },
      { facility: "tracking", value: "Included" },
      { facility: "guide", value: "Included" },
      { facility: "app", value: "3 months" },
      { facility: "review", value: false },
      { facility: "abs", value: false },
      { facility: "recipes", value: false },
    ],
    cashfree: "https://payments.cashfree.com/forms/fat-loss-5900",
    live: false,
  },
];

export const PRO = PLANS[0];
export const BASIC = PLANS[1];

/** 7900 -> "7,900" (Indian grouping). */
export const digits = (n: number) => n.toLocaleString("en-IN");
export const rupees = (n: number) => `₹${digits(n)}`;

export const saving = (p: Plan) => p.regular - p.launch;
/** Rounded, so the page says "about". */
export const perDay = (p: Plan) => Math.round(p.launch / DAYS);
export const FROM_PRICE = Math.min(...PLANS.map((p) => p.launch));
export const EXTRA_FOR_PRO = PRO.launch - BASIC.launch;

const WHATSAPP = "https://wa.me/919104393630";
const whatsapp = (text: string) => `${WHATSAPP}?text=${encodeURIComponent(text)}`;
export const QUESTION_LINK = whatsapp("Hi Swapnil, I have a question about the 3-month plans");

export const planHref = (p: Plan) => (p.live ? p.cashfree : whatsapp(`Hi Swapnil, I want the ${p.name} plan`));
export const planButton = (p: Plan) => `Get ${p.name} · ${rupees(p.launch)}`;
/** The one line under a plan button. It says where the tap goes. */
export const payLine = (p: Plan) =>
  p.live
    ? `One payment for ${MONTHS} months. UPI, card or net banking on Cashfree.`
    : `One payment for ${MONTHS} months. Opens WhatsApp for the payment link.`;
export const ALL_LIVE = PLANS.every((p) => p.live);
