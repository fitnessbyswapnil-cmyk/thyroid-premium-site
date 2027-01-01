/**
 * lib/call-snapshot.ts — PURE. The words of the "Before our call" snapshot:
 * a three-page PDF the owner prints from /admin/snapshot for a booked woman,
 * built only from her quiz answers. Nothing here mentions lab results or a
 * price.
 *
 * The signs and their one-line reasons are the ones her result screen showed
 * her (the quiz's markers, app/decode/ScoreReport.tsx WHY). A test holds the
 * copies identical, so the snapshot never tells her something her score did not.
 */
import type { LeadAnswers } from "./lead-score-100.ts";
import { TIRED, herQuestion } from "./her-question.ts";

export type Sign = { label: string; why: string };

/** The quiz's seven signs, in the quiz's order, each with its result-screen line. */
export const SIGNS: ReadonlyArray<{ label: string; why: string; hit: (a: LeadAnswers) => boolean }> = [
  { label: "A thyroid diagnosis", why: "The plan has to be built for the thyroid.", hit: (a) => !!a.diagnosis?.startsWith("Yes") },
  { label: "Weight stuck even on the tablet", why: "The tablet treats the report. It does not always move the weight.", hit: (a) => a.diagnosis === "Yes, hypothyroid and on medication" },
  { label: "Stuck for more than a year", why: "A long plateau usually points to the plan.", hit: (a) => a.stuck === "1 to 3 years" || a.stuck === "More than 3 years" },
  { label: "Eating less did not move it", why: "Eating even less rarely moves it at this stage.", hit: (a) => a.pattern === "I eat less, and the weight still goes up" || a.pattern === "A little comes off, then it stops" },
  { label: "Already paid for help that did not hold", why: "Help that was not built around a thyroid tends not to last.", hit: (a) => !!a.tried && a.tried !== "No, never" },
  { label: "Ten kilos or more to lose", why: "At this size, a structured plan matters more than willpower.", hit: (a) => a.goal === "10 to 15 kg" || a.goal === "15 to 20 kg" || a.goal === "More than 20 kg" },
  { label: "In the age band where thyroid and hormones shift together", why: "After 40, thyroid and hormone changes often overlap.", hit: (a) => a.age === "41 to 50" || a.age === "Over 50" },
];

/** The signs found in her answers, at most `max`, in the quiz's order. */
export function signsOf(a: LeadAnswers | null | undefined, max = 4): Sign[] {
  if (!a) return [];
  return SIGNS.filter((s) => s.hit(a)).slice(0, max).map(({ label, why }) => ({ label, why }));
}

/** His first sentence on the call, by the stored value of her question. */
const FIRST_SENTENCE: Readonly<Record<string, string>> = {
  "I eat less, and the weight still goes up": "You asked why your weight goes up when you eat less. Let us start there.",
  "A little comes off, then it stops": "You asked why it stops after a few kilos. Let us start there.",
  "It comes off, then comes straight back": "You asked why it comes back every time. Let us start there.",
  [TIRED]: "You asked why you are too tired to keep going. Let us start there.",
  "I lose motivation on my own": "You asked why you cannot keep it up on your own. Let us start there.",
};

export type StartWith = { ask: string; say: string };

/** Her question as she read it and his first sentence, or null for any other stored text. */
export function startWith(stored: unknown): StartWith | null {
  const q = herQuestion(stored);
  return q ? { ask: q.ask, say: FIRST_SENTENCE[q.stored] ?? "" } : null;
}

/** "What you told me": short lines in her own answers' words. Empty answers are left out. */
export function toldOf(a: LeadAnswers | null | undefined): { label: string; value: string }[] {
  if (!a) return [];
  const out: { label: string; value: string }[] = [];
  const v = (s?: string) => String(s ?? "").trim();
  if (v(a.goal)) out.push({ label: "You want to lose", value: v(a.goal) });
  if (v(a.stuck)) out.push({ label: "Stuck for", value: v(a.stuck).toLowerCase() === "less than 6 months" ? "less than 6 months" : v(a.stuck) });
  if (v(a.pattern)) out.push({ label: "What happens", value: `“${v(a.pattern)}”` });
  if (v(a.tried)) out.push({ label: "Before this", value: v(a.tried) === "No, never" ? "No coach or programme yet" : "You have paid for help before" });
  if (v(a.timing)) out.push({ label: "You want to start", value: v(a.timing).replace(/^Just exploring for now$/, "When it feels right") });
  return out;
}

/** The published client story to show her: the one nearest her goal. Names match TransformationWall's WALL. */
export function storyNameFor(a: LeadAnswers | null | undefined): "Namrata" | "Surekha" | "Vaidehi" {
  const g = a?.goal ?? "";
  if (g === "15 to 20 kg" || g === "More than 20 kg") return "Namrata";
  if (g === "Under 5 kg" || g === "5 to 10 kg") return "Vaidehi";
  return "Surekha";
}

/** True when someone else decides on the money with her (the quiz's decision answer). */
export function sharesDecision(a: LeadAnswers | null | undefined): boolean {
  return !!a?.decision && a.decision !== "Yes, I decide on my own";
}

/** The three questions she is asked to think about before the call. */
export function questionsFor(a: LeadAnswers | null | undefined): string[] {
  const goal = String(a?.goal ?? "").trim();
  return [
    goal ? `If ${goal} came off, what would change for you first?` : "If the weight came off, what would change for you first?",
    "What has staying stuck cost you so far?",
    "Why does this matter to you now?",
  ];
}

/**
 * Is this Cal.com booking hers? Her phone must be one the booker gave, and her
 * first name must match the booker's, case ignored. The Meet link goes on her
 * snapshot only when both hold, so a link is never printed for another woman.
 */
export function bookingIsHers(
  card: { name: string; phoneKey: string },
  booking: { name: string; phones: readonly string[] },
): { ok: boolean; phone: boolean; name: boolean } {
  const first = (s: string) => String(s ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  const phone = !!card.phoneKey && booking.phones.includes(card.phoneKey);
  const a = first(card.name);
  const name = !!a && a === first(booking.name);
  return { ok: phone && name, phone, name };
}

/** "Friday, 11 December" and "11:00 am", in India time. */
export function callWhen(startMs: number): { day: string; time: string } {
  if (!Number.isFinite(startMs)) return { day: "", time: "" };
  const d = new Date(startMs);
  const day = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" }).format(d);
  const time = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).format(d).toLowerCase();
  return { day, time };
}

/** What she is asked to have ready, in order. */
export const CALL_CHECKLIST: readonly string[] = [
  "A quiet room where you can talk freely for 60 minutes",
  "A good internet connection, on a laptop or phone with the camera on",
  "A notebook and pen, to write your plan down",
  "Join 2 minutes early, so we start on time",
];
