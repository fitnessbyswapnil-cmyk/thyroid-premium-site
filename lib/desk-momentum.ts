/**
 * lib/desk-momentum.ts — the arithmetic behind the motivation parts of /admin
 * Today: the day's progress bar, the daily line, the month strip's sentence,
 * the next-call countdown and the sale moment. Pure functions only; the
 * screen (app/admin/Momentum.tsx) draws them. Nothing here reads or sends any
 * client data beyond what the today feed already gave the screen.
 */

/** "2026-12-09": the calendar day in India, the coach's clock. */
export function istDayKey(ms: number): string {
  return new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * The day's progress, remembered on this device only.
 *
 * `total` is every item that has been on his list today; `done` is how many
 * of them have left it. When new items arrive the total grows by the same
 * amount, so a new booking never reads as work undone. A new day starts over.
 */
export type DayStore = { day: string; total: number; last: number };

export function stepProgress(prev: DayStore | null, count: number, day: string): { store: DayStore; done: number; total: number } {
  const c = Math.max(0, Math.floor(count));
  if (!prev || prev.day !== day) {
    const store = { day, total: c, last: c };
    return { store, done: 0, total: c };
  }
  const total = c > prev.last ? prev.total + (c - prev.last) : prev.total;
  const store = { day, total: Math.max(total, c), last: c };
  return { store, done: store.total - c, total: store.total };
}

/** 0..1, and 1 when there was nothing to do at all. */
export function progressShare(done: number, total: number): number {
  if (total <= 0) return 1;
  return Math.min(1, Math.max(0, done / total));
}

/** Lines in the coach's own voice. One a day, the same one all day. */
export const COACH_LINES: readonly string[] = [
  "Every call you mark teaches the ads who your client is.",
  "One honest follow-up today is worth ten new ads.",
  "She booked because she is tired of guessing. Be the answer.",
  "Clear the list first. Think about the business after.",
  "The women who need you most are the ones who almost did not book.",
  "A summary sent in 30 minutes says more than a perfect one sent tomorrow.",
  "You do not need more leads today. You need to finish these.",
  "Small taps, done daily, build a practice that runs.",
  "Every client you help becomes the proof for the next one.",
  "Show up for the call like it is her only one, because it is.",
  "Speed is a kindness. Reply while she still remembers why she wrote.",
  "Seven clients a month is a full life's work. Fill one place at a time.",
  "The follow-up is where most coaches quit. You don't.",
  "Name the price clearly, then let the silence work.",
  "Your notes today are next month's better calls.",
  "Consistency beats intensity. Open, clear, close.",
  "She trusted you with her story. Give her a clear next step.",
  "A marked call is data. An unmarked call is a guess.",
  "Nothing on this list is small to the woman waiting on it.",
  "Win the morning list, and the evening is yours.",
  "Results bring referrals. Do the work that earns them.",
  "Ask for the decision on the call. Kindly, and every time.",
  "One clear yes beats three maybes in the pipeline.",
  "Do the next right thing, then the one after it.",
  "The system tells you what to do. Your job is to do it today.",
  "Busy is not the goal. Done is.",
  "Every woman here took a step. Meet her halfway.",
  "Today's taps decide next week's numbers.",
  "Be the coach you would want for your own mother.",
  "Finish strong. Mark the call, send the summary, close the loop.",
];

/** The same line all day, a different one tomorrow, and every line before any repeats. */
export function dailyLine(day: string, lines: readonly string[] = COACH_LINES): string {
  if (!lines.length) return "";
  const n = Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
  const i = ((Number.isFinite(n) ? n : 0) % lines.length + lines.length) % lines.length;
  return lines[i];
}

/** The month strip's sentence, from numbers the feed already carries. */
export function monthLine(closed: number, ceiling: number): string {
  const left = Math.max(0, ceiling - closed);
  if (ceiling <= 0) return "";
  if (left === 0) return "Sold out. More spend buys a waitlist, not revenue.";
  if (closed === 0) return `${ceiling} places open this month. The first one is the hardest.`;
  return `${closed} of ${ceiling} filled. ${left === 1 ? "One place" : `${left} places`} left this month.`;
}

/** The next call worth a countdown: one in progress (up to an hour in), else the next one today. */
export type CallLite = { name: string; when: string };
export type NextCall = { name: string; at: number; phase: "upcoming" | "started" };

export function nextCall(calls: readonly CallLite[], now: number): NextCall | null {
  const timed = calls
    .map((c) => ({ name: firstName(c.name), at: Date.parse(c.when) }))
    .filter((c) => Number.isFinite(c.at))
    .sort((a, b) => a.at - b.at);
  const started = timed.find((c) => c.at <= now && now - c.at < 60 * 60_000);
  if (started) return { ...started, phase: "started" };
  const today = istDayKey(now);
  const upcoming = timed.find((c) => c.at > now && istDayKey(c.at) === today);
  return upcoming ? { ...upcoming, phase: "upcoming" } : null;
}

/** "in 42 min", "in 1 hr 5 min", "started 12 min ago". */
export function countdownLabel(c: NextCall, now: number): string {
  const mins = Math.round(Math.abs(c.at - now) / 60_000);
  const span = mins >= 60 ? `${Math.floor(mins / 60)} hr${mins % 60 ? ` ${mins % 60} min` : ""}` : `${Math.max(mins, c.phase === "upcoming" ? 1 : 0)} min`;
  return c.phase === "started" ? (mins === 0 ? "started just now" : `started ${span} ago`) : `in ${span}`;
}

function firstName(name: string): string {
  return (name || "").trim().split(/\s+/)[0] || "Your client";
}

/**
 * The sale moment: how much a fresh sale added, seen within this visit. Null
 * on the first load (nothing to compare with) and when revenue did not rise.
 */
export function saleJump(before: number | null | undefined, after: number | null | undefined): number | null {
  if (typeof before !== "number" || typeof after !== "number") return null;
  return after > before ? after - before : null;
}
