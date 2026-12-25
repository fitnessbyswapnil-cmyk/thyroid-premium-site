/**
 * app/admin/numbers-types.ts — the shape the Numbers tab reads, made from
 * GET /api/admin/numbers (lib/numbers NumbersResponse) by numbersReplyFrom,
 * and where it fetches the paying clients' CSV. Types, pure functions (the
 * reply's shape and the words of "Ideal clients" and "Does the score work?"),
 * two addresses and the file name, safe for the browser and for a test.
 *
 * The tab reads every field with care for it being absent, so a reply that
 * lacks a block costs that block, not the tab.
 */
import { MIN_BAND_SAMPLE } from "../../lib/lead-score-100.ts";
import type { BandRow, ByBand, NumbersResponse, QuizFit, WeeklyFit, WindowNumbers as ServerWindow } from "../../lib/numbers.ts";

export const NUMBERS_URL = "/api/admin/numbers";

/** The paying clients for a Custom Audience as CSV: phone, email and value only. Owner key only. */
export const CLIENTS_EXPORT_URL = "/api/admin/audience-export";

/** The saved file's name: neutral, the year only. */
export const clientsFileName = (now: Date) => `Clients ${now.getFullYear()}.csv`;

/** Leads → Booked → Confirmed → Showed → Paid, for the women whose first quiz row is in the window. */
export type FunnelCounts = { leads: number; booked: number; confirmed: number; showed: number; paid: number };

export type WindowNumbers = {
  funnel: FunnelCounts;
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
    if (!w) return { funnel: { leads: 0, booked: 0, confirmed: 0, showed: 0, paid: 0 }, spend: null, costPerBookedCall: null, costPerClient: null, creatives: [], byBand: null };
    return {
      funnel: w.funnel,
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

/** PURE. The two weeks of the "Ideal clients" block, in words. */
export function idealClientsLine({ last7, before7 }: WeeklyFit): string {
  const of = ({ finished, ideal }: QuizFit, who: string) => (finished === 0 ? "nobody finished the quiz" : `${ideal} of ${finished}${who}`);
  return `Last 7 days: ${of(last7, " who finished the quiz")}. The 7 days before: ${of(before7, "")}.`;
}

/** PURE. Paid out of came as "40%", at most 100%; a dash when nobody came. */
export function paidOfCame({ showed, paid }: Pick<BandRow, "showed" | "paid">): string {
  return showed > 0 ? `${Math.min(100, Math.round((paid / showed) * 100))}%` : "—";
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
