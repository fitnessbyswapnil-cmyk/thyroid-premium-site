/**
 * lib/numbers.ts — PURE. The Numbers tab: the weekly look, for 7 and 30 days.
 *
 * It defines no business number. Every count is read from the function that
 * already defines it, so this tab can never disagree with another:
 *
 *  FUNNEL (Leads → Booked → Confirmed → Showed → Paid). Women whose first
 *  Leads-sheet row falls in the window, and how far each got: lib/journey
 *  funnelOf for Leads, Booked, Showed (its "attended") and Paid (its "won"),
 *  and Today's drop-off rule (lib/next-action inDropBar) for Confirmed: she
 *  booked and wrote on WhatsApp after booking, or got further. A later step
 *  counts every earlier one, so each step is at most the one before.
 *
 *  COUNTS (Finished → Fit → Booked → Confirmed → Came → Paid). The funnel's
 *  women, each once, with who finished the quiz and who is fit (the IDEAL
 *  CLIENTS rule below) beside the funnel's own steps. Unmarked: her call is
 *  over and has no recorded outcome (lib/metrics callsWithoutOutcome), so it
 *  is unknown whether she came. See countsOf.
 *
 *  COST PER FIT WOMAN WHO CAME. Spend ÷ counts.fitCame, shown only once
 *  MIN_MARKED_CALLS calls of these women have an outcome.
 *
 *  SINCE A DATE. The same counts and cost for the women whose first row is on
 *  or after a date he set, beside the same number of women from just before
 *  it. See sinceChangeOf.
 *
 *  PAID everywhere here is lib/metrics' won: one payment of ₹15,000 or more,
 *  or a sale he marked. ₹299 or less, paid or marked, is never a client.
 *
 *  COSTS. Today's own rule (app/api/admin/today): spend ÷ lib/metrics
 *  summarize().booked (the Booked tile, bookings MADE in the window) and
 *  spend ÷ summarize().won (women with programme money dated in the window).
 *  Spend is the ad cache's days in the window, as lib/ads-cache cachedSpend
 *  adds them: no cached day in the window is "no figure", not ₹0.
 *
 *  CREATIVES. lib/metrics outcomesByAd, clients first: the best creative is
 *  the one that brought paying clients, not the one that brought leads.
 *
 *  WHO PAYS. The women behind summarize().won (programme money dated in the
 *  window, test identities left out), by city, age band, profession, who
 *  decides on money, and days from her first row to her first programme
 *  payment. Read from her own quiz answers; a question she was never asked
 *  is "Unknown".
 *
 *  BY BAND. Women whose first booking was made in the window, by Lead-score
 *  band (lib/lead-score-100), and how many came and paid. See byBandFor.
 *
 *  IDEAL CLIENTS. Of the women who finished the quiz in the last 7 days, and in
 *  the 7 days before, how many are ideal clients (lib/ideal-client). See
 *  weeklyFitOf.
 *
 * Nothing here is sent anywhere. Meta never receives any of it.
 */
import { attendanceOf, callsWithoutOutcome, outcomesByAd, paymentsOf, summarize, windowFor, type Dataset, type Window } from "./metrics.ts";
import { funnelOf, type FunnelStage, type Journey } from "./journey.ts";
import { dropStepOf, factsOf, inboxStats, inDropBar, type InboxStats } from "./next-action.ts";
import { NO_AD_LABEL } from "./ad-outcomes.ts";
import { bandCutoffsFrom, bandOf, leadScore100, type LeadBand } from "./lead-score-100.ts";
import { idealClientVerdict } from "./ideal-client.ts";
import { isoDate, sumSpend } from "./ads-cache.ts";
import type { HealthReport } from "./health-alerts.ts";

/** The two windows the tab shows, in days. */
export const NUMBERS_WINDOWS = [7, 30] as const;

const DAY_MS = 86_400_000;

// ── The response ────────────────────────────────────────────────────────────

export type NumbersFunnel = { leads: number; booked: number; confirmed: number; showed: number; paid: number };

/**
 * One group of women, each counted once: how many finished the quiz, how many
 * of those are fit (lib/ideal-client), and how far each woman in the group got.
 * Booked can be more than fit: a woman who is not fit can still book.
 */
export type WomenCounts = {
  /** Everyone in the group, with or without a finished quiz. */
  women: number;
  finished: number;
  fit: number;
  booked: number;
  confirmed: number;
  came: number;
  /** Booked, her call time is over, and no outcome is recorded. Unknown, never a no-show. */
  unmarked: number;
  paid: number;
  /** Of the fit women: how many booked, confirmed, came and paid. */
  fitBooked: number;
  fitConfirmed: number;
  fitCame: number;
  fitPaid: number;
  /** Calls of these women with a recorded outcome, joined or not. */
  markedCalls: number;
};

/** The same counts since the date he set, beside the same number of women from just before it. */
export type SinceChange = {
  /** The date he set, yyyy-mm-dd, from 00:00 IST. */
  date: string;
  counts: WomenCounts;
  before: WomenCounts;
  /** Ad spend since the date, ₹. null: nothing cached for these days. */
  spend: number | null;
  /** The first cached day when the cache starts after `date`, else null. */
  spendFrom: string | null;
  costPerFitCame: number | null;
};

/** Calls that must be marked before ad spend per fit woman who came is shown. */
export const MIN_MARKED_CALLS = 10;
/** Below this many women a share is shown as a count, never as a percentage. */
export const MIN_FOR_PERCENT = 20;

export type CreativeRow = {
  /** "UTM Content" as her rows hold it; NO_AD_LABEL for women whose rows name no ad. */
  creative: string;
  leads: number;
  booked: number;
  held: number;
  clients: number;
  revenue: number;
};

export type Bucket = { label: string; clients: number };

export type WhoPays = {
  /** Equals the window's `clients`. */
  clients: number;
  city: Bucket[];
  ageBand: Bucket[];
  profession: Bucket[];
  decides: Bucket[];
  /** Whole days from her first row to her first programme payment, smallest first. */
  daysToPay: number[];
  medianDaysToPay: number | null;
};

/** One Lead-score band: women who booked, came to the call and paid. */
export type BandRow = { band: LeadBand | "No score"; booked: number; showed: number; paid: number };

/** Women who booked, by Lead-score band, to check that Hot women pay more often than Warm. */
export type ByBand = {
  rows: BandRow[];
  /** The cutoffs the bands were read against (lib/lead-score-100 bandCutoffsFrom). */
  cutoffs: { hot: number; warm: number; from: number; fixed: boolean };
};

export type WindowNumbers = {
  days: number;
  funnel: NumbersFunnel;
  /** Ad spend in the window, ₹. null: nothing cached for these days. */
  spend: number | null;
  /** lib/metrics summarize().booked: bookings made in the window. */
  bookedCalls: number;
  /** lib/metrics summarize().won: women with programme money dated in the window. */
  clients: number;
  /** lib/metrics summarize().revenue: programme money collected in the window. */
  revenue: number;
  costPerBookedCall: number | null;
  costPerClient: number | null;
  /** The funnel's women (first Leads row in the window), with fit and unmarked beside the steps. */
  counts: WomenCounts;
  /** Main figure: spend ÷ counts.fitCame. null: no spend, fewer than MIN_MARKED_CALLS marked, or no fit woman came. */
  costPerFitCame: number | null;
  /** Clients first, then revenue, bookings, leads. */
  creatives: CreativeRow[];
  /** The creative with the most clients; null when no named ad brought one. */
  bestCreative: string | null;
  whoPays: WhoPays;
  byBand: ByBand;
};

/** Women who finished the quiz, and how many of them are ideal clients. */
export type QuizFit = { finished: number; ideal: number };

/** The last 7 days, and the 7 days before them. */
export type WeeklyFit = { last7: QuizFit; before7: QuizFit };

/** GET /api/admin/numbers. */
export type NumbersResponse = {
  generatedAt: string;
  /** One per NUMBERS_WINDOWS entry, in that order. */
  windows: WindowNumbers[];
  weeklyFit: WeeklyFit;
  /** null: he has set no date. Left out when the saved date could not be read. */
  sinceChange?: SinceChange | null;
  /** When the ad spend shown was fetched (lib/ads-cache). */
  spendAsOf: string | null;
  health: HealthReport;
};

// ── Her answers, as the tab groups them ─────────────────────────────────────

export const UNKNOWN = "Unknown";

/** The quiz's age options (app/decode DecodeQuiz). */
export const AGE_BANDS = ["Under 30", "30 to 35", "36 to 40", "41 to 50", "Over 50"] as const;

/** Her quiz Age answer as one of AGE_BANDS; a bare age (older forms) is put in its band. */
export function ageBandOf(raw: string | undefined): string {
  const v = String(raw ?? "").trim();
  if (!v) return UNKNOWN;
  const named = AGE_BANDS.find((b) => b.toLowerCase() === v.toLowerCase());
  if (named) return named;
  const n = /^\d{2}$/.test(v) ? Number(v) : NaN;
  if (!Number.isFinite(n)) return UNKNOWN;
  return n < 30 ? "Under 30" : n <= 35 ? "30 to 35" : n <= 40 ? "36 to 40" : n <= 50 ? "41 to 50" : "Over 50";
}

export const DECIDES_ALONE = "On her own";
export const DECIDES_WITH_FAMILY = "With spouse or family";

/** "Yes, I decide on my own" / "No, I need to discuss it with my spouse or family". */
export function decidesOf(raw: string | undefined): string {
  const v = String(raw ?? "").trim().toLowerCase();
  if (!v) return UNKNOWN;
  if (/^yes\b|on my own|myself/.test(v)) return DECIDES_ALONE;
  if (/^no\b|spouse|family|husband|partner|discuss/.test(v)) return DECIDES_WITH_FAMILY;
  return UNKNOWN;
}

/**
 * Her profession: the "Profession" cell, else the "Work: …" part of the
 * "Weight Struggles" cell, where the /decode quiz writes it
 * ("Report: … | Work: Homemaker | Pattern score: …").
 */
export function professionOf(professionCell: string | undefined, strugglesCell: string | undefined): string {
  const own = String(professionCell ?? "").trim();
  if (own) return own;
  const work = String(strugglesCell ?? "").match(/\bWork:\s*([^|]*)/)?.[1]?.trim() ?? "";
  return work && work !== "—" && work !== "-" ? work : "";
}

/** The two Leads-sheet columns her profession is read from, by header name. */
export const PROFESSION_HEADERS = ["Profession", "Weight Struggles"] as const;

/**
 * Sheet row → profession, from lib/leads-columns readLeadsColumns of
 * PROFESSION_HEADERS (rows[0] is sheet row 2). Rows with none are left out.
 */
export function professionByRowOf(read: { index: Record<string, number>; rows: string[][] }): Map<number, string> {
  const [professionAt, strugglesAt] = PROFESSION_HEADERS.map((h) => read.index[h] ?? -1);
  const out = new Map<number, string>();
  read.rows.forEach((row, i) => {
    const p = professionOf(professionAt >= 0 ? row[professionAt] : "", strugglesAt >= 0 ? row[strugglesAt] : "");
    if (p) out.set(i + 2, p);
  });
  return out;
}

// ── Building it ─────────────────────────────────────────────────────────────

const ms = (iso: string | null | undefined) => {
  const t = Date.parse(String(iso ?? ""));
  return Number.isFinite(t) ? t : NaN;
};
const inWindow = (iso: string | null | undefined, w: Window) => {
  const t = ms(iso);
  return Number.isFinite(t) && (w.from === null || t >= w.from) && t < w.to;
};

/** Spend over the last `days`, the way cachedSpend adds it. null: no cached day in the window. */
export function spendFor(daily: readonly { date: string; spend: number }[] | null, days: number, now: number): number | null {
  if (!daily) return null;
  const from = isoDate(now - days * DAY_MS);
  const to = isoDate(now);
  const rows = daily.filter((r) => r.date >= from);
  return rows.length ? sumSpend(rows, from, to) : null;
}

const IST_OFFSET_MS = 330 * 60_000;

/**
 * Spend from `date` (yyyy-mm-dd) to today in India, and the first cached day
 * when the cache starts after `date`: the spend then covers only the days from
 * there. No cached day since `date` is no figure.
 */
function spendSince(daily: readonly { date: string; spend: number }[] | null, date: string, now: number): Pick<SinceChange, "spend" | "spendFrom"> {
  const to = isoDate(now + IST_OFFSET_MS);
  const rows = (daily ?? []).filter((r) => r.date >= date && r.date <= to);
  if (!daily || !rows.length) return { spend: null, spendFrom: null };
  const first = daily.reduce((min, r) => (r.date < min ? r.date : min), daily[0].date);
  return { spend: sumSpend(rows, date, to), spendFrom: first > date ? first : null };
}

/** Spend per fit woman who came. null: no spend, too few marked calls, or none came. */
const costPerFitCameOf = (spend: number | null, c: WomenCounts): number | null =>
  spend !== null && c.markedCalls >= MIN_MARKED_CALLS && c.fitCame > 0 ? Math.round(spend / c.fitCame) : null;

/** Buckets largest first, Unknown last; labels grouped whatever their case. */
function bucketsOf(labels: string[]): Bucket[] {
  const byKey = new Map<string, Bucket>();
  for (const raw of labels) {
    const label = raw.trim() || UNKNOWN;
    const key = label.toLowerCase();
    const b = byKey.get(key) ?? { label, clients: 0 };
    b.clients++;
    byKey.set(key, b);
  }
  return [...byKey.values()].sort(
    (a, b) => Number(a.label === UNKNOWN) - Number(b.label === UNKNOWN) || b.clients - a.clients || a.label.localeCompare(b.label),
  );
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : Math.round((xs[mid - 1] + xs[mid]) / 2);
}

function funnelFor(journeys: Journey[], inbox: Map<string, InboxStats>, w: Window, now: number): NumbersFunnel {
  const steps = funnelOf(journeys, w);
  const n = (stage: FunnelStage) => steps.find((s) => s.stage === stage)?.n ?? 0;
  const confirmed = journeys.filter(
    (j) =>
      !!j.reached.booked &&
      inDropBar({ drop: dropStepOf(factsOf(j, { now, inbox })), firstLeadAt: j.firstLeadAt }, "confirmed", w),
  ).length;
  return { leads: n("new"), booked: n("booked"), confirmed, showed: n("attended"), paid: n("won") };
}

/** When she wrote in last, by phone. Confirmed reads nothing else, so the thread is reduced to that. */
const inboxOf = (data: Dataset) =>
  inboxStats((data.messages ?? []).map((m) => ({ phone: m.phone, at: m.at, dir: m.dir, manual: m.manual })));

/**
 * One group of women, each counted once. Booked, confirmed, came and paid are
 * funnelFor's over the same women, and again over the fit ones, so these counts
 * and the funnel cannot disagree. Came therefore includes a woman whose price or
 * programme payment proves the call.
 *
 * Unmarked: she booked, did not come as far as anyone knows, and one of her
 * calls is over with no recorded outcome. A woman whose next call is still
 * ahead is not unmarked: her answer is still to come.
 *
 * Marked calls are her calls with a recorded outcome, joined or not, a
 * cancelled booking left out, as lib/metrics outcomesByAd counts them.
 */
function countsOf(group: Journey[], data: Dataset, inbox: Map<string, InboxStats>, now: number): WomenCounts {
  const everyone: Window = { from: null, to: now + 1 };
  const all = funnelFor(group, inbox, everyone, now);
  const finished = group.filter((j) => finishedQuizAt(j) !== undefined);
  const fitWomen = finished.filter(isFit);
  const fit = funnelFor(fitWomen, inbox, everyone, now);
  const open = new Set(callsWithoutOutcome(data, now).map((b) => b.uid));
  const callByUid = new Map(data.calls.map((c) => [c.bookingUid, c]));
  const isAhead = (b: Journey["person"]["bookings"][number]) => attendanceOf(b, callByUid.get(b.uid), null, now) === "upcoming";
  return {
    women: group.length,
    finished: finished.length,
    fit: fitWomen.length,
    booked: all.booked,
    confirmed: all.confirmed,
    came: all.showed,
    unmarked: group.filter((j) => !j.reached.attended && j.person.bookings.some((b) => open.has(b.uid)) && !j.person.bookings.some(isAhead)).length,
    paid: all.paid,
    fitBooked: fit.booked,
    fitConfirmed: fit.confirmed,
    fitCame: fit.showed,
    fitPaid: fit.paid,
    markedCalls: group.flatMap((j) => j.person.bookings).filter((b) => !b.cancelled && typeof callByUid.get(b.uid)?.attended === "boolean").length,
  };
}

/**
 * The counts since `date` (yyyy-mm-dd, from 00:00 IST): women whose first Leads
 * row is on or after it, beside the same number of women from just before it,
 * the newest ones, or all of them when there are fewer.
 */
export function sinceChangeOf(input: {
  data: Dataset;
  journeys: Journey[];
  now: number;
  daily: readonly { date: string; spend: number }[] | null;
  date: string;
}): SinceChange {
  const { data, journeys, now, daily, date } = input;
  const from = Date.parse(`${date}T00:00:00+05:30`);
  const inbox = inboxOf(data);
  const since = journeys.filter((j) => inWindow(j.firstLeadAt, { from, to: now + 1 }));
  const before = journeys
    .filter((j) => inWindow(j.firstLeadAt, { from: null, to: from }))
    .sort((a, b) => ms(b.firstLeadAt) - ms(a.firstLeadAt))
    .slice(0, since.length);
  const counts = countsOf(since, data, inbox, now);
  const { spend, spendFrom } = spendSince(daily, date, now);
  return { date, counts, before: countsOf(before, data, inbox, now), spend, spendFrom, costPerFitCame: costPerFitCameOf(spend, counts) };
}

/**
 * Women who booked in the window, by Lead-score band, with how many came to the
 * call and how many paid.
 *
 * Booked: her first booking was MADE in the window (lib/journey reached.booked),
 * cancelled later or not, test identities left out, as the Booked tile counts
 * them. The tile counts bookings and this counts women, so a second booking
 * adds to the tile only. A booked step inferred from a payment (she never
 * booked) is not a booking and is left out.
 *
 * Came and paid are the funnel's Showed and Paid: a call recorded or marked as
 * attended, or a price named or a programme payment, which prove the call. So a
 * woman who paid counts as came even when her call was never marked, and paid is
 * never more than came. A woman who did not pay and whose call was never marked
 * is not in came, so paid out of came reads high until every call is marked.
 *
 * The score here reads her quiz answers and the booking only (what she did
 * after booking is not counted), so the band can sit one step below the one Aaj
 * shows for the same woman.
 */
export function byBandFor(journeys: Journey[], w: Window): ByBand {
  const booked = journeys.filter((j) => j.reached.booked?.inferred === false && inWindow(j.reached.booked.at, w));
  const scored = booked.map((j) => ({
    j,
    score: leadScore100(j.answers, { booked: true, confirmed: false, reportSent: false, replied: false })?.score ?? null,
  }));
  const cutoffs = bandCutoffsFrom(scored.flatMap((x) => (x.score === null ? [] : [x.score])));
  const order: BandRow["band"][] = ["Hot", "Warm", "Cool", "No score"];
  const rows = new Map(order.map((band) => [band, { band, booked: 0, showed: 0, paid: 0 } as BandRow]));
  for (const { j, score } of scored) {
    const row = rows.get(score === null ? "No score" : bandOf(score, j.answers, cutoffs))!;
    row.booked++;
    if (j.reached.attended) row.showed++;
    if (j.reached.won) row.paid++;
  }
  return { rows: order.map((b) => rows.get(b)!), cutoffs };
}

/** Fewest answers on one row that make it a finished quiz: the same three the Lead score asks for. */
const QUIZ_MIN_ANSWERS = 3;

/** When she first finished the quiz, ISO; undefined when no row of hers holds a finished one. */
const finishedQuizAt = (j: Journey): string | undefined =>
  j.person.rows
    .filter((r) => Object.keys(r.answers ?? {}).length >= QUIZ_MIN_ANSWERS && Number.isFinite(ms(r.createdAt)))
    .map((r) => r.createdAt)
    .sort((a, b) => ms(a) - ms(b))[0];

/** Fit: the ideal-client rule on the answers the desk shows for her (lib/journey `answers`). */
const isFit = ({ answers: a }: Journey): boolean =>
  idealClientVerdict({ budget: a?.budget, timing: a?.timing, decisionMaker: a?.decision, partnerOnCall: a?.partner }).ideal;

/**
 * Women who finished the quiz in the last 7 days and in the 7 days before, and
 * how many of them pass the ideal-client rule (lib/ideal-client).
 *
 * One woman counts once, whatever rows and numbers she has, and test identities
 * are left out: both come with the journeys (lib/metrics clusterPeople). She is
 * dated by her FIRST finished quiz, as Leads are dated by her first row, so she
 * is never in both weeks. The verdict reads the answers the desk shows for her
 * (lib/journey `answers`, her newest full quiz). An answer the rule does not
 * know fails its check, so she counts as finished and not as ideal.
 */
export function weeklyFitOf(journeys: Journey[], now: number): WeeklyFit {
  const start = now - 7 * DAY_MS;
  const before: Window = { from: start - 7 * DAY_MS, to: start };
  const last = windowFor(7, now);
  const out: WeeklyFit = { last7: { finished: 0, ideal: 0 }, before7: { finished: 0, ideal: 0 } };
  for (const j of journeys) {
    const finishedAt = finishedQuizAt(j);
    const fit = inWindow(finishedAt, last) ? out.last7 : inWindow(finishedAt, before) ? out.before7 : null;
    if (!fit) continue;
    fit.finished++;
    if (isFit(j)) fit.ideal++;
  }
  return out;
}

function whoPaysFor(
  journeys: Journey[],
  data: Dataset,
  w: Window,
  professionOfRow: (row: number) => string,
): WhoPays {
  const byKey = new Map<string, Journey>();
  for (const j of journeys) for (const k of j.keys) byKey.set(k, j);
  // Every woman with programme money dated in the window (summarize()'s `won`),
  // with her FIRST programme payment ever, which her days to pay run to.
  const first = new Map<string, { j: Journey | null; at: number }>();
  const inWin = new Set<string>();
  for (const p of paymentsOf(data.leads)) {
    if (p.kind !== "programme") continue;
    const j = byKey.get(p.person) ?? null;
    const id = j?.id ?? p.person;
    const at = ms(p.at);
    const prev = first.get(id);
    if (!prev || at < prev.at) first.set(id, { j, at });
    if (inWindow(p.at, w)) inWin.add(id);
  }
  const payers = [...inWin].map((id) => first.get(id)!);
  const newestFirst = (j: Journey | null) => [...(j?.person.rows ?? [])].reverse();
  const daysToPay = payers
    .map(({ j, at }) => Math.floor((at - ms(j?.firstLeadAt ?? j?.reached.new?.at)) / DAY_MS))
    .filter((d) => Number.isFinite(d) && d >= 0)
    .sort((a, b) => a - b);
  return {
    clients: payers.length,
    city: bucketsOf(payers.map(({ j }) => j?.answers?.city || j?.city || "")),
    ageBand: bucketsOf(payers.map(({ j }) => ageBandOf(j?.answers?.age))),
    profession: bucketsOf(payers.map(({ j }) => newestFirst(j).map((r) => professionOfRow(r.row)).find(Boolean) ?? "")),
    decides: bucketsOf(payers.map(({ j }) => decidesOf(j?.answers?.decision))),
    daysToPay,
    medianDaysToPay: median(daysToPay),
  };
}

function creativesFor(rows: ReturnType<typeof outcomesByAd>[number]): { creatives: CreativeRow[]; bestCreative: string | null } {
  const creatives = rows
    .map((o) => ({ creative: o.key || NO_AD_LABEL, leads: o.leads, booked: o.booked, held: o.held, clients: o.clients, revenue: o.revenue }))
    .sort(
      (a, b) =>
        b.clients - a.clients || b.revenue - a.revenue || b.booked - a.booked || b.leads - a.leads || a.creative.localeCompare(b.creative),
    );
  const best = creatives.find((c) => c.clients > 0 && c.creative !== NO_AD_LABEL);
  return { creatives, bestCreative: best ? best.creative : null };
}

export type NumbersInput = {
  data: Dataset;
  /** lib/journey-source loadJourneys().journeys, built from the same `data`. */
  journeys: Journey[];
  now: number;
  /** The ad cache's daily rows (lib/ads-cache readAdsCache), or null when there is none. */
  daily: readonly { date: string; spend: number }[] | null;
  /** Her profession by Leads-sheet row ("" when none). */
  professionOfRow: (row: number) => string;
};

/** Both windows of the tab. */
export function numbersOf(input: NumbersInput): WindowNumbers[] {
  const { data, journeys, now, daily, professionOfRow } = input;
  const windows = NUMBERS_WINDOWS.map((d) => windowFor(d, now));
  const byAd = outcomesByAd(data, windows, now);
  const inbox = inboxOf(data);
  return NUMBERS_WINDOWS.map((days, i) => {
    const w = windows[i];
    const s = summarize(data, w, now);
    const spend = spendFor(daily, days, now);
    const counts = countsOf(journeys.filter((j) => inWindow(j.firstLeadAt, w)), data, inbox, now);
    return {
      days,
      funnel: funnelFor(journeys, inbox, w, now),
      spend,
      bookedCalls: s.booked,
      clients: s.won,
      revenue: s.revenue,
      costPerBookedCall: spend !== null && s.booked > 0 ? Math.round(spend / s.booked) : null,
      costPerClient: spend !== null && s.won > 0 ? Math.round(spend / s.won) : null,
      counts,
      costPerFitCame: costPerFitCameOf(spend, counts),
      ...creativesFor(byAd[i]),
      whoPays: whoPaysFor(journeys, data, w, professionOfRow),
      byBand: byBandFor(journeys, w),
    };
  });
}
