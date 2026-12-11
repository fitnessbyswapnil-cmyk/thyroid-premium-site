/**
 * app/admin/aaj-model.ts — PURE: no React, no fetch, no clock of its own.
 *
 * What the Aaj tab shows, decided from GET /api/admin/today. The screen
 * (./Aaj) only renders these lists:
 *
 *   statusOf   the status line: calls today, yesterday's ad spend, clients
 *              this month against the ceiling, money collected this month,
 *              and one health dot with its reasons.
 *   callsOf    calls today and tomorrow (IST), soonest first.
 *   needsOf    the exceptions, in the order he takes them, at most
 *              NEEDS_VISIBLE in sight.
 *   leadsOf    women whose first quiz row is in the last 7 days, newest first.
 *   callChips / leadChips   the short labelled steps on a row, in the kit's
 *              JourneyStep shape (./ui/JourneySteps StepChips draws them).
 *
 * Every field is optional: a feed without one builds that list from what it
 * does carry.
 */
import { dayWord, sameIstDay, type ClientCard, type JourneyStep } from "../../lib/next-action.ts";
import { pollBannerText, type PollStatus } from "../../lib/poll-health.ts";
import type { ConfirmSale } from "../../lib/confirm-sale.ts";

const MIN = 60_000;
const DAY = 86_400_000;

/** A call stays in "Calls" this long after it starts: the feed's own callsToday window. */
export const CALL_LISTED_AFTER_START_MS = 90 * MIN;
/** "Call outcome unknown" waits this long after the slot, so Fathom has had its chance first. */
export const OUTCOME_UNKNOWN_AFTER_MS = DAY;
/** Needs you shows this many items before "Show more". */
export const NEEDS_VISIBLE = 5;
/** Leads: women whose first quiz row is this recent. */
export const LEADS_DAYS = 7;

/** Her Blocker Map: when it was sent and first opened (lib/blocker-map). */
export type MapMarks = { sentAt: string | null; openedAt: string | null };

/** A card as Aaj reads it: lib/next-action's card, plus her map. */
export type AajCard = ClientCard & { map?: MapMarks | null };

/** One row of "Leads": what a compact row needs. A whole card is one. */
export type AajLead = Pick<AajCard, "key" | "name" | "stage" | "score" | "lead" | "steps" | "firstLeadAt" | "bookingUid" | "map">;

/**
 * Needs-you items only the server can decide (lib/aaj-feed).
 *  price     her roadmap waits for the price (lib/roadmap): one tap on a tier
 *            posts `{ ...post.body, tier }` to `post.url`.
 *  send      her roadmap is priced but cannot go by itself (lib/roadmap
 *            "waiting"): `wa` opens her chat with the message and her page,
 *            and "Sent by hand" posts `post.body` to `post.url`.
 *  report    the report reader was not sure (lib/report-markers).
 *  question  she asked what the system must not answer: price, medicine,
 *            lab values. `chat` opens her thread. Not in the feed yet.
 */
export type PriceAsk = { kind: "price"; key: string; name: string; why: string; said: number | null; tiers: number[]; post: { url: string; body: Record<string, unknown> } };
export type ReportAsk = { kind: "report"; key: string; name: string; why: string; reportUrl: string | null; chat: string };
export type SendAsk = { kind: "send"; key: string; name: string; why: string; wa: string; post: { url: string; body: Record<string, unknown> } };
export type QuestionAsk = { kind: "question"; key: string; name: string; why: string; chat: string };
export type ServerAsk = PriceAsk | SendAsk | ReportAsk | QuestionAsk;

/** The status line's own figures; the health dot is lib/health-alerts'. */
export type AajStatus = {
  adSpendYesterday: number | null;
  collectedThisMonth: number | null;
  health: { ok: boolean; reasons: string[] } | null;
};

/** The part of GET /api/admin/today that Aaj reads. Everything is optional: a missing block costs its section, not the screen. */
export type AajFeed = {
  generatedAt?: string;
  cards?: AajCard[];
  callsToday?: { card?: AajCard | null }[];
  confirmSales?: ConfirmSale[];
  capacity?: { closed: number; ceiling: number };
  cardCounts?: { callsToday: number };
  poll?: PollStatus | null;
  status?: AajStatus;
  leads7d?: AajLead[];
  asks?: ServerAsk[];
  /** Booking uids of calls 2 to 24 hours old that only his tap can settle while Fathom is down (lib/show-up noShowCasesForOwner). */
  noShowUids?: string[];
};

export type Need =
  | { kind: "sale"; key: string; sale: ConfirmSale }
  | { kind: "outcome"; key: string; card: AajCard }
  | ServerAsk;

export type StatusLine = {
  callsToday: number | null;
  adSpendYesterday: number | null;
  clients: { closed: number; ceiling: number } | null;
  collectedThisMonth: number | null;
  /** null: nothing has reported on health, which is not the same as healthy. */
  health: { ok: boolean; reasons: string[] } | null;
};

const at = (iso: string | null | undefined) => {
  const t = Date.parse(String(iso ?? ""));
  return Number.isFinite(t) ? t : NaN;
};

/** Every card in the feed once: the card list, then the cards on the next-24-hours list. */
function allCards(f: AajFeed): AajCard[] {
  const seen = new Map<string, AajCard>();
  for (const c of [...(f.cards ?? []), ...(f.callsToday ?? []).map((x) => x.card)]) {
    if (c && !seen.has(c.key)) seen.set(c.key, c);
  }
  return [...seen.values()];
}

export function statusOf(f: AajFeed): StatusLine {
  // Until the feed carries the health verdict, the one health signal it has
  // is the five-minute job's heartbeat (lib/poll-health).
  const poll = pollBannerText(f.poll);
  return {
    callsToday: f.cardCounts?.callsToday ?? null,
    adSpendYesterday: f.status?.adSpendYesterday ?? null,
    clients: f.capacity ?? null,
    collectedThisMonth: f.status?.collectedThisMonth ?? null,
    health: f.status?.health ?? (poll ? { ok: false, reasons: [poll] } : null),
  };
}

/** Booked calls on today's or tomorrow's date (IST), from 90 minutes after the start back, soonest first. */
export function callsOf(f: AajFeed, now: number): AajCard[] {
  return allCards(f)
    .filter((c) => {
      const t = at(c.callAt);
      return c.stage === "booked" && Number.isFinite(t) && t + CALL_LISTED_AFTER_START_MS >= now && (sameIstDay(t, now) || sameIstDay(t, now + DAY));
    })
    .sort((a, b) => at(a.callAt) - at(b.callAt));
}

/** Her card still asks "Did she join?". */
export const asksOutcome = (c: ClientCard) => [c.primary, ...c.secondary].some((a) => a?.kind === "mark_call");

/**
 * The exceptions, in the order he takes them: money waiting (a sale to
 * confirm, a roadmap waiting for its price, a priced roadmap to send by
 * hand), then a question she is waiting
 * on, then calls nobody can say she joined (newest first: CallHeld reaches
 * Meta only inside its 7 days), then reports to check. A call is asked about
 * a day after it, or at once when the feed lists it in noShowUids.
 */
export function needsOf(f: AajFeed, now: number): Need[] {
  const asks = f.asks ?? [];
  const of = <K extends ServerAsk["kind"]>(k: K) => asks.filter((a): a is Extract<ServerAsk, { kind: K }> => a.kind === k);
  const sales: Need[] = (f.confirmSales ?? []).map((sale) => ({ kind: "sale", key: `sale:${sale.orderRef}`, sale }));
  const early = new Set(f.noShowUids ?? []);
  const outcomes: Need[] = allCards(f)
    .filter((c) => asksOutcome(c) && !!c.bookingUid && (now - at(c.callAt) >= OUTCOME_UNKNOWN_AFTER_MS || early.has(c.bookingUid)))
    .sort((a, b) => at(b.callAt) - at(a.callAt))
    .map((card) => ({ kind: "outcome", key: `outcome:${card.key}`, card }));
  return [...sales, ...of("price"), ...of("send"), ...of("question"), ...outcomes, ...of("report")];
}

/** Women whose first quiz row is in the last 7 days, newest first. */
export function leadsOf(f: AajFeed, now: number): AajLead[] {
  const from = now - LEADS_DAYS * DAY;
  const rows: AajLead[] = f.leads7d ?? allCards(f);
  return rows
    .filter((l) => {
      const t = at(l.firstLeadAt);
      return Number.isFinite(t) && t >= from;
    })
    .sort((a, b) => at(b.firstLeadAt) - at(a.firstLeadAt));
}

// ── Chips ───────────────────────────────────────────────────────────────────

const chip = (key: string, label: string, state: JourneyStep["state"], hint?: string): JourneyStep =>
  ({ key, label, state, ...(hint ? { hint } : {}) });

const stepOf = (steps: readonly JourneyStep[], key: string) => steps.find((s) => s.key === key);
const doneOn = (steps: readonly JourneyStep[], key: string) => stepOf(steps, key)?.state === "done";

/** Map: opened, sent, or not yet. `long` says which ("Map opened") for a call row. */
export function mapChip(map: MapMarks | null | undefined, long: boolean): JourneyStep {
  if (map?.openedAt) return chip("map", long ? "Map opened" : "Map", "done", "Opened");
  if (map?.sentAt) return chip("map", long ? "Map sent" : "Map", "done", "Sent, not opened yet");
  return chip("map", "Map", "todo", "Not sent yet");
}

/** The decision-maker badge (lib/decision-maker decisionBadge) as a chip; none when she did not say. */
export function partnerChip(badge: ClientCard["badge"]): JourneyStep | null {
  if (!badge) return null;
  if (badge.label === "PARTNER JOINING") return chip("partner", "Partner joining", "done");
  if (badge.label === "SOLE DECIDER") return chip("partner", "Decides alone", "done");
  return chip("partner", "Partner joining", "todo", "Decides with family: ask at minute 1");
}

/** A call row: Confirmed · Report · Map sent / opened · Partner joining. */
export function callChips(c: AajCard): JourneyStep[] {
  const partner = partnerChip(c.badge);
  return [
    chip("confirm", "Confirmed", doneOn(c.steps, "confirm") ? "done" : "todo", stepOf(c.steps, "confirm")?.hint),
    chip("report", "Report", doneOn(c.steps, "report") ? "done" : "todo", stepOf(c.steps, "report")?.hint),
    mapChip(c.map, true),
    ...(partner ? [partner] : []),
  ];
}

/** A lead row: Booked · Confirmed · Report · Map · Call · Paid. A no-show or a cancelled call is the one miss. */
export function leadChips(l: AajLead): JourneyStep[] {
  const call = stepOf(l.steps, "call");
  const callState: JourneyStep["state"] = call?.state === "done" ? "done" : l.stage === "no_show" || l.stage === "cancelled" ? "missed" : "todo";
  return [
    chip("booked", "Booked", l.bookingUid ? "done" : "todo"),
    chip("confirm", "Confirmed", doneOn(l.steps, "confirm") ? "done" : "todo", stepOf(l.steps, "confirm")?.hint),
    chip("report", "Report", doneOn(l.steps, "report") ? "done" : "todo", stepOf(l.steps, "report")?.hint),
    mapChip(l.map, false),
    chip("call", "Call", callState, call?.hint),
    chip("paid", "Paid", doneOn(l.steps, "paid") ? "done" : "todo", stepOf(l.steps, "paid")?.hint),
  ];
}

// ── Words ───────────────────────────────────────────────────────────────────

let clockFmt: Intl.DateTimeFormat | null = null;
/** "4:00 pm", IST. */
export const istClock = (t: number) =>
  (clockFmt ??= new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true })).format(t).toLowerCase();

export { dayWord };

/** "Today", "Tomorrow", "Yesterday" or "Thu 13 Nov", for a row's time column. */
export function dayLabel(t: number, now: number): string {
  const w = dayWord(t, now);
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** "₹3,983", or "—" when there is no figure. */
export const rupees = (n: number | null | undefined) =>
  typeof n === "number" && Number.isFinite(n) ? "₹" + Math.round(n).toLocaleString("en-IN") : "—";
