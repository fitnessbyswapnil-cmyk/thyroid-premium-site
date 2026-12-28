/**
 * app/admin/numbers-types.ts — the shape the Numbers tab reads, made from
 * GET /api/admin/numbers (lib/numbers NumbersResponse) by numbersReplyFrom,
 * and where it fetches the paying clients' CSV. Types, pure functions (the
 * reply's shape and the words of the main figure, the funnel, "Since last
 * change", "Ideal clients" and "Does the score work?"), two addresses and the
 * file name, safe for the browser and for a test.
 *
 * The tab reads every field with care for it being absent, so a reply that
 * lacks a block costs that block, not the tab.
 */
import { MIN_BAND_SAMPLE } from "../../lib/lead-score-100.ts";
import type { BandRow, ByBand, NumbersResponse, QuizFit, SinceChange, WeeklyFit, WindowNumbers as ServerWindow, WomenCounts } from "../../lib/numbers.ts";
import { rupees } from "./aaj-model.ts";
import { conversionPct, formatPct } from "./charts/geometry.ts";
import type { FunnelStage } from "./charts/StageFunnel";

export const NUMBERS_URL = "/api/admin/numbers";

/** The paying clients for a Custom Audience as CSV: phone, email and value only. Owner key only. */
export const CLIENTS_EXPORT_URL = "/api/admin/audience-export";

/** The saved file's name: neutral, the year only. */
export const clientsFileName = (now: Date) => `Clients ${now.getFullYear()}.csv`;

export type WindowNumbers = {
  /** Finished → Fit → Booked → Confirmed → Came → Paid, for the women whose first quiz row is in the window; null when the reply has none. */
  counts: WomenCounts | null;
  /** Ad spend per fit woman who came, ₹; null while it is not known. */
  costPerFitCame: number | null;
  /** Ad spend in the window, ₹; null when nothing is cached. */
  spend: number | null;
  costPerBookedCall: number | null;
  costPerClient: number | null;
  /** Ad creatives in the window, ranked by programme clients (not by leads). */
  creatives: { name: string; clients: number; leads: number }[];
  /** Women who booked in the window, by Lead-score band; null when the reply has none. */
  byBand: ByBand | null;
};

/** How many paying clients gave each answer, largest first. */
export type Share = { label: string; count: number };

export type NumbersReply = {
  generatedAt: string;
  windows: { d7: WindowNumbers; d30: WindowNumbers };
  /** Women who finished the quiz and how many are ideal clients, by week; null when the reply has none. */
  weeklyFit: WeeklyFit | null;
  /** The same counts from the date he set; null when no date is set, undefined when the reply does not say. */
  sinceChange: SinceChange | null | undefined;
  /** Every programme client since `since` (ISO, null = all time). */
  whoPays: {
    clients: number;
    since: string | null;
    city: Share[];
    ageBand: Share[];
    profession: Share[];
    /** "Alone" or "With family", from the quiz's decision answer. */
    decides: Share[];
    /** Whole days from her first lead row to her payment. */
    daysToPay: { median: number | null; min: number | null; max: number | null };
  };
  /** lib/health-alerts: one dot, the reasons it is red, each check's state, and since when each red check has been red. */
  health: {
    dot: "green" | "red";
    reasons: string[];
    checks: Record<string, "ok" | "alert" | "unknown">;
    /** For a check in alert, when it went red (ISO). A check without one has no stored time yet. */
    since: Partial<Record<string, string>>;
  };
};

const DAY_MS = 86_400_000;

/**
 * PURE. The tab's shape from the server's: the 7- and 30-day windows by their
 * length, "Who pays" from the 30-day window, and the health dot as it is.
 */
export function numbersReplyFrom(r: NumbersResponse): NumbersReply {
  const win = (days: number): WindowNumbers => {
    const w = r.windows.find((x) => x.days === days);
    if (!w) return { counts: null, costPerFitCame: null, spend: null, costPerBookedCall: null, costPerClient: null, creatives: [], byBand: null };
    return {
      counts: w.counts ?? null,
      costPerFitCame: w.costPerFitCame ?? null,
      spend: w.spend,
      costPerBookedCall: w.costPerBookedCall,
      costPerClient: w.costPerClient,
      creatives: w.creatives.map((c) => ({ name: c.creative, clients: c.clients, leads: c.leads })),
      byBand: w.byBand ?? null,
    };
  };
  const d30: ServerWindow | undefined = r.windows.find((x) => x.days === 30);
  const shares = (rows: { label: string; clients: number }[] | undefined): Share[] => (rows ?? []).map((b) => ({ label: b.label, count: b.clients }));
  const days = d30?.whoPays.daysToPay ?? [];
  return {
    generatedAt: r.generatedAt,
    windows: { d7: win(7), d30: win(30) },
    weeklyFit: r.weeklyFit ?? null,
    sinceChange: r.sinceChange,
    whoPays: {
      clients: d30?.whoPays.clients ?? 0,
      since: new Date(Date.parse(r.generatedAt) - 30 * DAY_MS).toISOString(),
      city: shares(d30?.whoPays.city),
      ageBand: shares(d30?.whoPays.ageBand),
      profession: shares(d30?.whoPays.profession),
      decides: shares(d30?.whoPays.decides),
      daysToPay: { median: d30?.whoPays.medianDaysToPay ?? null, min: days.length ? days[0] : null, max: days.length ? days[days.length - 1] : null },
    },
    health: { dot: r.health.dot, reasons: r.health.reasons, checks: r.health.checks, since: r.health.since ?? {} },
  };
}

// ── Shares, the main figure and the funnel ──────────────────────────────────

/** lib/numbers MIN_MARKED_CALLS and MIN_FOR_PERCENT, kept here so the browser does not load the server's module. A test pins them together. */
export const MIN_MARKED_CALLS = 10;
export const MIN_FOR_PERCENT = 20;

/** PURE. A share in words: "3 of 12" below MIN_FOR_PERCENT women, "25%" from there. */
export function shareText(n: number, of: number): string {
  return of < MIN_FOR_PERCENT ? `${n} of ${of}` : formatPct(conversionPct(of, n));
}

/** Who counts as fit (lib/ideal-client), in the words both blocks use. */
export const FIT_MEANS = "women who said they can pay, want to start this month, and decide alone or bring their partner to the call.";

const fitWomenCame = (n: number) => `${n} fit ${n === 1 ? "woman" : "women"} came.`;

/**
 * PURE. "Ad spend per fit woman who came": the figure and the line under it.
 * `known` is false while there is no figure, and `value` then says why.
 */
export function fitCameCost(c: WomenCounts, spend: number | null, cost: number | null): { value: string; line: string; known: boolean } {
  if (c.markedCalls < MIN_MARKED_CALLS) return { value: "Not enough calls marked", line: `${c.markedCalls} of ${MIN_MARKED_CALLS} marked`, known: false };
  const spent = spend === null ? "Ad spend is not known." : `${rupees(spend)} spent on ads.`;
  if (c.fitCame === 0) return { value: "No fit woman came", line: spent, known: false };
  if (spend === null || cost === null) return { value: "Ad spend is not known", line: fitWomenCame(c.fitCame), known: false };
  return { value: rupees(cost), line: `${spent} ${fitWomenCame(c.fitCame)}`, known: true };
}

/**
 * PURE. The funnel's steps. Fit women stand beside the later steps that count
 * them. Two gaps carry no share: Fit to Booked, because a woman who is not fit
 * can book, and Confirmed to Came, because some of those calls are still to
 * come or not marked.
 */
export function funnelStages(c: WomenCounts): FunnelStage[] {
  const share = (n: number, of: number) => (of > 0 ? shareText(n, of) : null);
  return [
    { key: "finished", label: "Finished", count: c.finished },
    { key: "fit", label: "Fit", count: c.fit, share: share(c.fit, c.finished) },
    { key: "booked", label: "Booked", count: c.booked, aside: `${c.fitBooked} fit`, share: null },
    { key: "confirmed", label: "Confirmed", count: c.confirmed, aside: `${c.fitConfirmed} fit`, share: share(c.confirmed, c.booked) },
    { key: "came", label: "Came", count: c.came, aside: `${c.fitCame} fit`, share: null },
    { key: "paid", label: "Paid", count: c.paid, aside: `${c.fitPaid} fit`, share: share(c.paid, c.came) },
  ];
}

/** PURE. A call with no outcome is said as not marked, never as a no-show. */
export const cameLine = (c: WomenCounts) => `Came: ${c.came}. Not marked yet: ${c.unmarked}.`;

// ── Since last change ───────────────────────────────────────────────────────

const IST_OFFSET_MS = 5.5 * 3_600_000;

/** PURE. The day in India at `iso`, as a date input takes it: "2026-12-27". */
export const todayIst = (iso: string) => new Date(Date.parse(iso) + IST_OFFSET_MS).toISOString().slice(0, 10);

const dayFmt = (month: "long" | "short", year?: "numeric") => new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month, year });

/** PURE. "2026-12-05" as "5 December 2026". */
export const dateInWords = (date: string) => dayFmt("long", "numeric").format(Date.parse(date));

/** PURE. The line under "Since last change". */
export const changeDateLine = (s: SinceChange | null) => (s ? `Counting from ${dateInWords(s.date)}.` : "No date set. Pick the day you made a change.");

/** PURE. The two column titles. */
export const sinceTitle = (date: string) => `Since ${dayFmt("short").format(Date.parse(date))}`;
export const beforeTitle = (n: number) => (n === 0 ? "Women before that" : `The ${n} ${n === 1 ? "woman" : "women"} before that`);

/** PURE. The rows: label, since the date, the women before it. */
export function sinceRows({ counts: c, before: b }: SinceChange): [string, number, number][] {
  return [
    ["Finished", c.finished, b.finished],
    ["Fit", c.fit, b.fit],
    ["Booked", c.booked, b.booked],
    ["Came", c.came, b.came],
    ["Not marked yet", c.unmarked, b.unmarked],
    ["Paid", c.paid, b.paid],
  ];
}

/** PURE. Said when the saved ad spend starts after his date. */
export const spendFromLine = (date: string) => `Ad spend is known only from ${dateInWords(date)}.`;

/** PURE. Why the date was not saved, from the HTTP status; null when the desk could not be reached. */
export function saveDateError(status: number | null): string {
  if (status === null) return "The date was not saved. Check your internet and try again.";
  if (status === 400) return "That date was not saved. Pick a day in the last 12 months, not after today.";
  if (status === 401 || status === 403) return "The date was not saved. Log out, open the desk with your key again, then save.";
  return "The date was not saved. The desk could not store it. Try again in a few minutes.";
}

// ── Ideal clients, and the score check ──────────────────────────────────────

/** PURE. The two weeks of the "Ideal clients" block, in words. */
export function idealClientsLine({ last7, before7 }: WeeklyFit): string {
  const of = ({ finished, ideal }: QuizFit, who: string) => (finished === 0 ? "nobody finished the quiz" : `${ideal} of ${finished}${who}`);
  return `Last 7 days: ${of(last7, " who finished the quiz")}. The 7 days before: ${of(before7, "")}.`;
}

/** PURE. Paid out of came, as shareText says it, never more than came. */
export function paidOfCame({ showed, paid }: Pick<BandRow, "showed" | "paid">): string {
  return shareText(Math.min(paid, showed), showed);
}

/** PURE. The cutoffs the bands were read against, and how many booked scores they come from. */
export function cutoffsLine({ hot, warm, from, fixed }: ByBand["cutoffs"]): string {
  const top = hot - 1;
  const warmPart = warm > top ? "" : warm === top ? `Warm ${warm}, ` : `Warm ${warm} to ${top}, `;
  const source = fixed ? `Fixed cutoffs until there are ${MIN_BAND_SAMPLE} booked scores (${from} so far).` : `Set from ${from} booked scores.`;
  return `Hot ${hot}+, ${warmPart}Cool below ${warm}. ${source}`;
}

/** Fewest Hot women who came before the table says anything about the score. */
export const MIN_HOT_CAME = 10;

/** PURE. True while too few Hot women came to the call to judge the score. */
export function tooFewToJudge(rows: readonly BandRow[]): boolean {
  return (rows.find((r) => r.band === "Hot")?.showed ?? 0) < MIN_HOT_CAME;
}
