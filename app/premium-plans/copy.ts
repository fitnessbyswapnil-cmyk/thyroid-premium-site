/**
 * Every word on /premium-plans that is not a price (plans.ts) or a client
 * figure (results.ts). Simple English, short sentences.
 *
 * THE GOALS: each plan has its own kilos, and GOAL_NOTE, which calls them a goal,
 * stands next to them at reading size. lib/premium-plans.test.ts fails if a
 * figure shows without the note.
 */
import { BASIC, EXTRA_FOR_PRO, FROM_PRICE, MONTHS, PRO, rupees, type PlanId } from "./plans";
import { QUESTIONS } from "./start/quiz";

export const COACH_LINE = "fat loss coach";
export const CERT_LINE = "Certificates earned: ACE · INFS · BLS";

export const GOALS: Record<PlanId, string> = { pro: "10 to 12 kg", plan: "5 to 6 kg" };
/** The hero's figure. */
export const GOAL_KG = GOALS.pro;
export const GOALS_LINE = `${GOALS.pro} is the goal on ${PRO.name}. On ${BASIC.name} it is ${GOALS.plan}.`;
export const GOAL_NOTE =
  "A goal, not a guarantee. It is for people who have that much to lose. Results differ from person to person.";

export const HERO = {
  say: "I will help you lose",
  when: `in ${MONTHS} months`,
  by: "with my",
  method: "B.U.R.N. Method",
  line: "Eat home food. Build muscle. Boost your metabolism.",
  whose: `This is the goal on ${PRO.name}.`,
  button: "Start my fat loss",
};

/** The four letters of HERO.method, in order. Each step is in both plans. */
export const METHOD = {
  label: "The system",
  title: `The ${HERO.method.replace(" ", "\u00a0")}`,
  steps: [
    { letter: "B", h: "Build your food plan", p: "Your diet is made from the home food you already eat." },
    { letter: "U", h: "Up your metabolism", p: "Strength workouts build muscle. Muscle burns a little more energy, even at rest." },
    { letter: "R", h: "Record your progress", p: "Your food, weight and workouts go in one tracker." },
    { letter: "N", h: "New plan every month", p: "Your body changes, so your diet and workout change too." },
  ],
};

export const WALL = { label: "Results", title: "Real clients. Real photos.", chats: "WhatsApp chats from two more clients" };

export const WORK_ON = {
  label: "More than weight",
  title: "What we work on",
  tiles: [
    { h: "Less belly fat", p: "Food and training aimed at lowering body fat." },
    { h: "More muscle", p: "Enough protein, and workouts that build muscle." },
    { h: "More strength", p: "Lift a little more as the weeks go by." },
    { h: "Better stamina", p: "Workouts that get a little harder as you get fitter." },
    { h: "More energy in the day", p: "Meals planned around your work hours." },
    { h: "Better food habits", p: "Regular meals, from food you already eat." },
  ],
};

export const WHY = {
  label: "The problem",
  title: "Why most plans fail",
  old: {
    title: "What you have tried",
    lines: ["The same diet chart for everyone", "Food nobody cooks at home", "Random gym videos", "No one tracking your progress"],
  },
  now: {
    title: "What you get here",
    lines: [
      "A plan made from your own answers",
      "Roti, rice, dal and what you already eat",
      "Home or gym workouts for your level",
      "Progress you can see every week",
    ],
  },
};

export type InsideIcon = "diet" | "workout" | "fatLoss" | "grocery" | "tracker" | "demos" | "abs" | "muscle" | "review" | "recipes";
export const INSIDE: { label: string; title: string; both: string; pro: string; cards: { icon: InsideIcon; h: string; p: string; pro?: true }[] } = {
  label: "What is inside",
  title: "What you get for 3 months",
  both: "In both plans",
  pro: `Only in ${PRO.name}`,
  cards: [
    { icon: "diet", h: "3 diet plans", p: "A new one every month, from the home food you already eat." },
    { icon: "workout", h: "3 workout plans", p: "A new one every month, for home or gym, at your level." },
    { icon: "grocery", h: "Grocery list", p: "What to buy each week." },
    { icon: "tracker", h: "Tracker and planner", p: "Your food, weight and workouts in one place." },
    { icon: "abs", h: "Abs builder plan", p: "Training for your abs. How much shows depends on your body fat.", pro: true },
    { icon: "muscle", h: "Muscle building schedule", p: "Which muscles to train on which day.", pro: true },
    { icon: "fatLoss", h: "Fat loss schedule", p: "What to do each week to bring body fat down.", pro: true },
    { icon: "demos", h: "Exercise demos", p: "See how to do your exercises.", pro: true },
    { icon: "review", h: "Progress review", p: "I check your progress every 2 weeks, in the app.", pro: true },
    { icon: "recipes", h: "Recipe book", p: "Simple recipes that fit your plan.", pro: true },
  ],
};

export const APP = {
  label: "The app",
  title: "Everything in one app",
  line: "Works on Android and iPhone.",
  note: `Sample screens from ${PRO.name}`,
};

export const PLANS_HEAD = {
  label: "The plans",
  title: "Pick your plan",
  sub: "Compare them side by side, then tap the one you want.",
  goal: "Goal: lose",
  compare: "What you get",
  between: `${rupees(EXTRA_FOR_PRO)} more gets you the fat loss schedule, the abs builder, the muscle schedule, exercise demos, my reviews and the recipe book.`,
  app: `Both plans run in one app, on Android and iPhone, for ${MONTHS} months.`,
};

export const START = {
  label: "How it starts",
  title: "Three steps to start",
  steps: [
    { h: `Answer ${QUESTIONS.length} questions.`, p: "About your body, food and routine. It takes about 2 minutes." },
    { h: "Pay on Cashfree.", p: `One payment for the full ${MONTHS} months. The fee is not refunded.` },
    { h: "Get your plan.", p: "Your first diet plan, workout plan and app login come within 3 working days of payment, to the number or email you give." },
  ],
  /** Ticked in the third step's picture. */
  first: ["Diet plan 1", "Workout plan 1", "Grocery list"],
};

export const COACH = {
  label: "Your coach",
  title: "Hi, I am Swapnil.",
  lines: [
    "I build your plan around your body, your food and your work hours.",
    "I earned my certificates in training (ACE), nutrition (INFS) and basic life support (BLS).",
    "On Pro, I review your progress every 2 weeks.",
  ],
};

export const WHO = {
  label: "Who it is for",
  title: "Is this right for you?",
  yes: {
    title: "This is for you if",
    lines: ["Your day is full, at work or at home", "You eat home food", "You can give 30 to 45 minutes, 3 to 5 days a week"],
  },
  no: {
    title: "This is not for you if",
    lines: ["You want a quick fix", "You want a guaranteed number", "You will not track your food"],
  },
  doctor: "These plans are for 18 and over. Pregnant, had a baby in the last 6 months, or under treatment for a medical condition? Speak to your doctor first.",
};

export type Faq = { q: string; a: string; link?: { href: string; text: string } };
export const FAQ: { label: string; title: string; items: Faq[] } = {
  label: "Questions",
  title: "Before you pay",
  items: [
    {
      q: `Will I lose ${GOAL_KG} in 3 months?`,
      a: `${GOALS_LINE} I cannot promise it. ${GOAL_NOTE} Your start weight, food, sleep and training all matter. The client photos here are from 1-to-1 coaching, not from these two plans.`,
    },
    {
      q: "What if I do not lose weight?",
      a: `On ${PRO.name}, I check your progress every 2 weeks and tell you what to change. ${BASIC.name} has no review, so you follow the plan on your own. The fee is not refunded on either plan.`,
    },
    {
      q: "What happens after I pay?",
      a: "I make your plans from the answers you gave before paying. Your first diet plan, workout plan and app login come within 3 working days of payment, to the number or email you give in the questions. After that you get a new diet plan and workout plan every month.",
    },
    { q: "Will I have to stop roti and rice?", a: "No. Your plan is built on the food you already eat." },
    { q: "Can I do this at home?", a: "Yes. In the questions, pick gym, home with some equipment, or home with no equipment." },
    {
      q: "Which plan should I take?",
      a: `Take ${BASIC.name} if you want the diet, the workouts, the grocery list and the tracker, and can follow them on your own. Take ${PRO.name} if you also want abs and muscle training, exercise demos and my review every 2 weeks.`,
    },
    { q: "Do I get calls with you?", a: "No. These two plans run in the app. Pro has my review every 2 weeks." },
    {
      q: "Will I get six-pack abs in 3 months?",
      a: "It depends on your body fat when you start. Some people will need longer. There is no guarantee.",
    },
    { q: "Veg or non-veg?", a: "Both, and eggetarian." },
    {
      q: "Can I get a refund?",
      a: "No. Once you pay, the fee is not refunded. Please read the",
      link: { href: "/refund-policy", text: "No-Refund Policy" },
    },
  ],
};

export const LAST = {
  label: "Last step",
  title: "Start your 3 months",
  question: "Have a question? WhatsApp me.",
  note: "Individual results vary. This is fitness coaching, not medical advice.",
};

export const STICKY = { text: `3-month plans from ${rupees(FROM_PRICE)}`, button: "Start" };
