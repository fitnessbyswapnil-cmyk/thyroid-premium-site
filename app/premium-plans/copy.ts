/**
 * Every word on /premium-plans that is not a price (plans.ts) or a client
 * figure (results.ts). Simple English, short sentences.
 *
 * THE GOAL LINE: "10 to 12 kg in 3 months" is always worded as a goal, and
 * GOAL_NOTE stands next to it at reading size. lib/premium-plans.test.ts fails
 * if the figure shows without the note.
 */
import { ALL_LIVE, BASIC, EXTRA_FOR_PRO, FROM_PRICE, MONTHS, PRO, rupees } from "./plans";

export const COACH_LINE = "fat loss coach";
export const CERT_LINE = "ACE · INFS · BLS certified";

export const GOAL_KG = "10 to 12 kg";
export const GOAL_NOTE =
  "A goal, not a guarantee. It fits if you have that much to lose. Results differ from person to person.";

export const HERO = {
  label: "For busy men and women",
  titleStart: "Your 3-month goal: lose",
  titleRest: "Build muscle. Get stronger. Eat home food.",
  line: "A diet and workout plan made for your body, your food and your work hours. All in one app.",
  button: "See the 2 plans",
  under: `${MONTHS} months · from ${rupees(FROM_PRICE)}`,
};

export const WALL = { label: "Results", title: "Real clients. Real photos.", chats: "From their WhatsApp chats" };

export const WORK_ON = {
  label: "More than weight",
  title: "What we work on",
  tiles: [
    { h: "Less belly fat", p: "Food and training that bring body fat down." },
    { h: "More muscle", p: "Enough protein, and workouts that build." },
    { h: "More strength", p: "Lift a little more as the weeks go by." },
    { h: "Better stamina", p: "Climb stairs without stopping for breath." },
    { h: "More energy in the day", p: "Meals planned around your work hours." },
    { h: "Better food habits", p: "Eat well at home, at work and at weddings." },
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

export type InsideIcon = "diet" | "workout" | "progress" | "guide" | "abs" | "recipe";
export const INSIDE: { label: string; title: string; cards: { icon: InsideIcon; h: string; p: string; pro?: true }[] } = {
  label: "What is inside",
  title: "Everything you need for 3 months",
  cards: [
    { icon: "diet", h: "Diet plan", p: "Made for your body, with food you cook at home." },
    { icon: "workout", h: "Workout plan", p: "For home or gym, at your level." },
    { icon: "progress", h: "Progress tracking", p: "Your weight and workouts in one place." },
    { icon: "guide", h: "Workout guide", p: "A demo for each exercise, so you do it right." },
    {
      icon: "abs",
      h: "Six-pack abs guide",
      p: "Core training and the food side of visible abs. How much shows depends on your body fat.",
      pro: true,
    },
    { icon: "recipe", h: "Recipe book", p: "Simple recipes that fit your plan.", pro: true },
  ],
};

export const APP = {
  label: "The app",
  title: "Everything in one app",
  line: "Works on Android and iPhone.",
  note: "Sample screens",
};

export const PLANS_HEAD = {
  label: "The plans",
  title: "Pick your plan",
  sub: "Both run for 3 months. Both are made for you.",
  between: `${rupees(EXTRA_FOR_PRO)} more gets you 2 more diet plans, 2 more workout plans, a review every 2 weeks, the abs guide and the recipe book.`,
};

const PAY_STEP = ALL_LIVE
  ? { h: "Pay on Cashfree.", p: "One payment for the full 3 months." }
  : { h: "Message me and pay.", p: "I send the payment link on WhatsApp. One payment for the full 3 months." };

export const START = {
  label: "How it starts",
  title: "Three steps to start",
  steps: [
    PAY_STEP,
    { h: "Fill a form.", p: "It asks about your body, food and routine." },
    { h: "Get your plan.", p: "Your plan and app login come within 3 working days of the form." },
  ],
};

export const COACH = {
  label: "Your coach",
  title: "Hi, I am Swapnil.",
  lines: [
    "I build your plan around your body, your food and your work hours.",
    "I am certified in training, nutrition and basic life support.",
    "On Pro, I review your progress every 2 weeks.",
  ],
};

export const WHO = {
  label: "Who it is for",
  title: "Is this right for you?",
  yes: {
    title: "This is for you if",
    lines: ["You work long hours", "You eat home food", "You can give 30 to 45 minutes, 3 to 5 days a week"],
  },
  no: {
    title: "This is not for you if",
    lines: ["You want a quick fix", "You want a guaranteed number", "You will not track your food"],
  },
  doctor: "Pregnant, under 18, or under treatment for a medical condition? Speak to your doctor first.",
};

export type Faq = { q: string; a: string; link?: { href: string; text: string } };
export const FAQ: { label: string; title: string; items: Faq[] } = {
  label: "Questions",
  title: "Before you pay",
  items: [
    {
      q: "Will I lose 10 to 12 kg in 3 months?",
      a: `${GOAL_NOTE} Your start weight, food, sleep and training all matter. The client photos here are from 1-to-1 coaching.`,
    },
    {
      q: "What happens after I pay?",
      a: "You get a form about your body, food and routine. Fill it the same day if you can. Your plan and app login come within 3 working days of the form.",
    },
    { q: "Will I have to stop roti and rice?", a: "No. Your plan is built on the food you already eat." },
    { q: "Can I do this at home?", a: "Yes. Tell me what equipment you have. No equipment is fine too." },
    {
      q: "Which plan should I take?",
      a: `Take ${BASIC.name} if you can follow one plan on your own. Take ${PRO.name} if you want a new plan every month and my review every 2 weeks.`,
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

export const LAST = { label: "Start now", title: "Start your 3 months", question: "Have a question? WhatsApp me." };

export const STICKY = { text: `3-month plans from ${rupees(FROM_PRICE)}`, button: "See plans" };
