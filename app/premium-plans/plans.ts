/**
 * The two 3-month plans: every price, date and payment link on /premium-plans
 * comes from this file and is typed nowhere else. lib/premium-plans.test.ts
 * holds the page to that.
 *
 * `live: true` sends the payment button to Cashfree. `live: false` sends it to
 * WhatsApp with the plan's name already typed.
 */
export type PlanId = "plan" | "pro";

/** Every facility, named once and explained in one short line. */
export const FACILITIES = {
  diet: { label: "Diet plan", what: "What to eat at each meal, from the food you already eat." },
  workout: { label: "Workout plan", what: "Which exercises to do on each workout day, at home or in the gym." },
  fatLoss: { label: "Fat loss schedule", what: "What to do each week to bring body fat down." },
  grocery: { label: "Grocery list", what: "What to buy each week for your diet plan." },
  tracker: { label: "Tracker and planner", what: "Plan your week. Log your food, weight and workouts." },
  demos: { label: "Exercise demos", what: "Short demos that show how to do your exercises." },
  app: { label: "App access", what: "Everything in one place, on your phone." },
  abs: { label: "Abs builder plan", what: "Training for your abs. How much shows depends on your body fat." },
  muscle: { label: "Muscle building schedule", what: "Which muscles to train on which day, and how to add weight." },
  review: { label: "Progress review by Swapnil", what: "I check your progress and tell you what to change." },
  recipes: { label: "Recipe book", what: "Simple recipes that fit your plan." },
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

/** The last day of the New Year sale price, India time. */
export const launchEndsOn = "2027-01-31";
export const SALE_NAME = "New Year sale";
export const LAUNCH_LINE = `${SALE_NAME} price till 31 January 2027`;

/** False from the first moment of 1 February 2027 in India. */
export const isLaunchOn = (now: number) => now <= Date.parse(`${launchEndsOn}T23:59:59.999+05:30`);

export const PLANS: readonly Plan[] = [
  {
    id: "pro",
    name: "Fat Loss Pro",
    what: "Lose fat, build muscle and train your abs, with a new plan every month.",
    forWho: "For you if you want your plan changed as your body changes.",
    regular: 10000,
    launch: 7900,
    rows: [
      { facility: "diet", value: "New every month, 3 in all" },
      { facility: "workout", value: "New every month, 3 in all" },
      { facility: "abs", value: "Included" },
      { facility: "muscle", value: "Included" },
      { facility: "review", value: "Every 2 weeks, in the app" },
      { facility: "recipes", value: "Included" },
      { facility: "fatLoss", value: "Included" },
      { facility: "grocery", value: "Included" },
      { facility: "tracker", value: "Included" },
      { facility: "demos", value: "Included" },
      { facility: "app", value: "3 months" },
    ],
    cashfree: "https://payments.cashfree.com/forms/fat-loss-7900",
    live: true,
  },
  {
    id: "plan",
    name: "Fat Loss Plan",
    what: "Lose fat with one diet plan and one workout plan for 3 months.",
    forWho: "For you if you want a clear plan and can follow it yourself.",
    regular: 8000,
    launch: 5900,
    rows: [
      { facility: "diet", value: "1 plan" },
      { facility: "workout", value: "1 plan" },
      { facility: "fatLoss", value: "Included" },
      { facility: "grocery", value: "Included" },
      { facility: "tracker", value: "Included" },
      { facility: "demos", value: "Included" },
      { facility: "app", value: "3 months" },
      { facility: "abs", value: false },
      { facility: "muscle", value: false },
      { facility: "review", value: false },
      { facility: "recipes", value: false },
    ],
    cashfree: "https://payments.cashfree.com/forms/fat-loss-5900",
    live: true,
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

/** A plan button opens the questions; the payment link comes after them. */
export const planHref = (p: Plan) => `/premium-plans/start/${p.id}`;
export const payHref = (p: Plan) => (p.live ? p.cashfree : whatsapp(`Hi Swapnil, I want ${p.name}`));
/** For a button that stands under its own price. */
export const pickButton = (p: Plan) => `Get ${p.name}`;
export const planButton = (p: Plan) => `Get ${p.name} · ${rupees(p.launch)}`;
export const payButton = (p: Plan) => (p.live ? `Pay ${rupees(p.launch)} on Cashfree` : "Get the payment link on WhatsApp");
/** The line under a plan button. It says what comes next. */
export const planLine = `A few questions first, then one payment for ${MONTHS} months.`;
export const payLine = (p: Plan) =>
  p.live
    ? `One payment for ${MONTHS} months. UPI, card or net banking.`
    : `One payment for ${MONTHS} months. I send the link on WhatsApp.`;
/** For a visitor who should ask a doctor before starting. */
export const DOCTOR_LINK = whatsapp("Hi Swapnil, I want to ask about the 3-month plans before I start");
