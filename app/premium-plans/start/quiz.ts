/**
 * The questions asked between a plan button and the payment, and the rules for
 * their answers. The page and POST /api/premium-plans/start both use this file,
 * so the browser and the server accept the same answers.
 */
import { indianMobileDigits, isIndianMobile } from "../../../lib/phone-check.ts";

type Base = { id: string; ask: string; help?: string };
export type Question =
  | (Base & { kind: "choice"; options: readonly string[] })
  /** Several answers. `none` clears the others. */
  | (Base & { kind: "multi"; options: readonly string[]; none: string })
  | (Base & { kind: "number"; min: number; max: number; unit: string })
  /** Asked in feet and inches, kept in whole centimetres. */
  | (Base & { kind: "height"; min: number; max: number })
  | (Base & { kind: "text"; max: number; placeholder: string })
  | (Base & { kind: "contact" });

export const ADULT = 18;
const MUSCLE = "Lose fat and build muscle";
const ABS = "Build my abs";
/** The facility a goal needs. Not every plan has it. */
export const GOAL_NEEDS: Readonly<Record<string, "muscle" | "abs">> = { [MUSCLE]: "muscle", [ABS]: "abs" };

const TREATMENT = "Under treatment for a medical condition";
const PREGNANT = "Pregnant, or had a baby in the last 6 months";
const HEALTH = ["Old injury or joint pain", TREATMENT, PREGNANT, "None of these"] as const;

export const QUESTIONS = [
  { id: "goal", kind: "choice", ask: "What do you want most?", options: ["Lose fat", MUSCLE, ABS, "Get stronger and fitter"] },
  { id: "lose", kind: "choice", ask: "How much weight do you want to lose?", options: ["Up to 5 kg", "5 to 10 kg", "More than 10 kg", "I am not sure"] },
  { id: "sex", kind: "choice", ask: "Are you a man or a woman?", help: "It changes how much food you need.", options: ["Man", "Woman", "Prefer not to say"] },
  { id: "age", kind: "number", ask: "How old are you?", min: 10, max: 90, unit: "years" },
  { id: "height", kind: "height", ask: "How tall are you?", min: 120, max: 220 },
  { id: "weight", kind: "number", ask: "What is your weight today?", help: "Slide the bar, or type your weight.", min: 30, max: 250, unit: "kg" },
  { id: "food", kind: "choice", ask: "What do you eat?", options: ["Veg", "Veg and eggs", "Veg and non-veg"] },
  { id: "avoid", kind: "text", ask: "Any food you avoid, or an allergy?", help: "Leave it empty if there is none.", max: 200, placeholder: "For example: peanuts, milk" },
  { id: "work", kind: "choice", ask: "What is your work day like?", options: ["Mostly sitting", "On my feet", "Heavy physical work", "Shifts or night work"] },
  { id: "place", kind: "choice", ask: "Where will you work out?", options: ["Gym", "Home, with some equipment", "Home, with no equipment"] },
  { id: "days", kind: "choice", ask: "How many days a week can you train?", options: ["3 days", "4 days", "5 days"] },
  { id: "level", kind: "choice", ask: "How much have you trained before?", options: ["I am new to it", "On and off", "Regularly for 6 months or more"] },
  { id: "health", kind: "multi", ask: "Is any of this true for you?", help: "Pick all that fit.", options: HEALTH, none: "None of these" },
  { id: "contact", kind: "contact", ask: "Where should I send your plan?", help: "Use the same number when you pay." },
] as const satisfies readonly Question[];

export type QuestionId = (typeof QUESTIONS)[number]["id"];

/** What the page keeps and posts. A height is in centimetres. */
export type Answers = {
  goal?: string; lose?: string; sex?: string; age?: number; height?: number; weight?: number;
  food?: string; avoid?: string; work?: string; place?: string; days?: string; level?: string;
  health?: string[]; name?: string; phone?: string; email?: string; consent?: boolean;
};

/** The box above the last button. The version is saved with the answers. */
export const CONSENT = {
  version: "plan-start-1",
  text: "Swapnil can use these answers to make my plan, and can contact me about it on WhatsApp or email.",
} as const;

export type Field = QuestionId | "name" | "phone" | "email" | "consent";
export type Problem = { field: Field; message: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** What is wrong with one question's answer: nothing when it may be left. */
export function problemsIn(q: Question, a: Answers): Problem[] {
  const id = q.id as QuestionId;
  const v = (a as Record<string, unknown>)[q.id];
  const bad = (message: string): Problem[] => [{ field: id, message }];
  switch (q.kind) {
    case "choice":
      return typeof v === "string" && q.options.includes(v) ? [] : bad("Pick one to go on.");
    case "multi": {
      const ok = Array.isArray(v) && v.length > 0 && v.length <= q.options.length && v.every((x) => q.options.includes(x));
      if (!ok) return bad("Pick at least one to go on.");
      return v.includes(q.none) && v.length > 1 ? bad(`Pick "${q.none}" alone, or the ones that fit.`) : [];
    }
    case "number":
    case "height": {
      const ok = typeof v === "number" && Number.isFinite(v) && v >= q.min && v <= q.max;
      if (ok) return [];
      if (q.kind === "number") return bad(`Enter a number from ${q.min} to ${q.max}.`);
      return bad(v === undefined ? "Enter feet and inches. Inches go from 0 to 11." : "Enter a height from 4 ft to 7 ft 2 in.");
    }
    case "text":
      return v === undefined || (typeof v === "string" && v.length <= q.max) ? [] : bad(`Keep it under ${q.max} letters.`);
    case "contact": {
      const out: Problem[] = [];
      const name = typeof a.name === "string" ? a.name.trim() : "";
      if (name.length < 2 || name.length > 80) out.push({ field: "name", message: "Enter your name." });
      if (!isIndianMobile(indianMobileDigits(a.phone))) out.push({ field: "phone", message: "Enter your 10-digit WhatsApp number." });
      const email = typeof a.email === "string" ? a.email.trim() : "";
      if (email.length > 120 || !EMAIL.test(email)) out.push({ field: "email", message: email ? "Check your email. It should look like name@gmail.com." : "Enter your email." });
      if (a.consent !== true) out.push({ field: "consent", message: "Tick the box to go on." });
      return out;
    }
  }
}

export const allProblems = (a: Answers): Problem[] => QUESTIONS.flatMap((q) => problemsIn(q, a));

/** The health answers a man is shown leave out the one about pregnancy. */
export const healthOptions = (sex?: string): readonly string[] => (sex === "Man" ? HEALTH.filter((o) => o !== PREGNANT) : HEALTH);

/** Why this visitor is not shown a payment button, or null when they are. */
export function stopReason(a: Answers): "under18" | "doctor" | null {
  if (typeof a.age === "number" && a.age < ADULT) return "under18";
  if (Array.isArray(a.health) && (a.health.includes(TREATMENT) || a.health.includes(PREGNANT))) return "doctor";
  return null;
}
