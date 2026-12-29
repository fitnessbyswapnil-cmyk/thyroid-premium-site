/**
 * lib/desk-mcp/tools-calls.ts — the desk connection's call and sale tools:
 * did she join, did she pay, the marks on her row, a roadmap's price, the call
 * fee, and the reads behind them.
 *
 * A tap here posts what the same tap on /admin posts: the bodies are built by
 * the desk's own builders (app/admin/desk-post callOutcomeBody,
 * lib/mark-identity markRequestBody). The routes keep their own checks: whose
 * row it is, one sale in one place, one Purchase per sale.
 *
 * Nothing from a quiz, a report or a chat is in an answer.
 *
 * THE ANSWERS (the desk page reads these)
 *  mark_call             { ok, action: "append" | "update" }
 *  record_sale           { ok, meta: { status } }  "record_only", "sent", "already_sent", "in_flight"; any
 *                        other status: in the sheet, and Meta did not take it
 *  record_old_sale       { ok, meta: { status: "record_only" } }
 *  mark_lead, answer_sale_card, roadmap_sent   { ok }
 *  confirm_roadmap_price { ok, url, price, hasLink }   url: her plan page. hasLink: a payment link is saved for
 *                        that price. A refusal with already_sent carries data: { url, price }, what went.
 *
 *  open_cards            { asOf, sales, notInMeta, prices, sends, reports, unsavedReports, unmarked, askNow }
 *    sales               { kind: "match", orderRef, amount, paidAt, first, row, leadId, phoneLast4, inMeta, old, late }
 *                        { kind: "unmatched", orderRef, amount, paidAt, old, late }   old: past Meta's 7 days
 *                        late: the red line for a payment 2 to 7 days old whose sale Meta does not have, or ""
 *    notInMeta           the same red lines for sales already recorded, one string each
 *    prices              { bookingUid, name, phone, why, suggested: number | null, tiers: number[] }
 *    sends               { bookingUid, name, phone, why, planUrl, price }
 *    reports             { name, why }
 *    unsavedReports      { name, phone, mediaId, count }
 *    unmarked            booking uids of calls 2 hours to 7 days old with no outcome, newest first
 *    askNow              booking uids of calls 2 to 24 hours old that only his tap can settle
 *    phone is 10 digits, or "" when the feed does not carry it.
 *
 *  her_story             { events: [{ at, kind, title, meta? }], more }
 *    oldest first, the newest MAX_EVENTS; `more` older ones are left out.
 *    kind: booked | cancelled | message_in | message_out | call | payment
 *
 *  call_reviews          { asOf, unavailable, labels, calls, practice }
 *    labels              { [check]: words } for the ten checks, in order
 *    calls               { uid, date, came: true | false | null, scored, missed: [check], pitched: number | null,
 *                          discounted, blocker, sheSaid, outcome }   newest first, one per woman, at most MAX_CALLS
 *                        came null: the feed cannot say. outcome: lib/crm-stage Stage.
 *    practice            { scoredCalls, avgMissed, checks: [{ key, label, missed, total }], pitched: { calls, avgPrice, discounted } }
 *
 *  list_call_fees        { ok, asOf, cards, calls }   as GET /api/admin/call-fee answers it (lib/fee-desk)
 *    cards               { key, kind, name, phone, leadId, orderId, title, why, note, wa, at,
 *                          buttons: [{ label, body, main? }] }   oldest first. main: the red one. A button's
 *                        body is the arguments of call_fee_action, except { action: "waive", leadId }, which
 *                        is waive_call_fee { leadId }. wa: open her chat, or "".
 *    calls               { bookingUid, leadId, startAt, kind: "paid" | "waived" | "none" | "before", text, missedOrderId?, missed? }
 *                        text: the fee line of that call. missedOrderId: the call is over; "I missed this call"
 *                        is call_fee_action { action: "he_missed", orderId: missedOrderId }, not offered on a
 *                        woman who joined. missed: he said so, and "Did she join?" is not asked about it.
 *    The error fees_not_read carries the one line to show; the rest of the desk is right.
 *  call_fee_action, waive_call_fee   { ok }
 */
import { callOutcomeBody } from "../../app/admin/desk-post.ts";
import { FEE_CARD_KINDS } from "../call-fee.ts";
import { parseFeeTap } from "../fee-desk.ts";
import { CONFIRM_SALE_ANSWERS, confirmSaleIsOld, confirmSaleLateLine, saleNotInMetaLine, type ConfirmSale, type SaleNotInMeta } from "../confirm-sale.ts";
import { markRequestBody } from "../mark-identity.ts";
import { checklistSummary, type CallRecord } from "../metrics.ts";
import { isStaleForMeta } from "../payment-date.ts";
import { PRICE_TIERS } from "../payment-links.ts";
import { SALE_WORDS } from "../sale-words.ts";
import { SCORECARD_KEYS, SCORECARD_LABEL, type ScorecardKey } from "../scorecard.ts";
import { tenDigits } from "./guard.ts";
import type { Args, DeskTool, Refusal, RouteCall, Schema } from "./types.ts";

export const MAX_EVENTS = 400;
export const MAX_CALLS = 300;

// ── Arguments ───────────────────────────────────────────────────────────────

const bookingUid: Schema = { type: "string", description: "The booking's uid in Cal.com", minLength: 1, maxLength: 200 };
const phone: Schema = { type: "string", description: "Her number: 10 digits, or +91…", maxLength: 40 };
const paidAt: Schema = { type: "string", description: "The day she paid: YYYY-MM-DD (India), or an ISO time with its zone", minLength: 10, maxLength: 40 };
/** Her Leads row, and who it belongs to: the route compares both before it writes (lib/mark-identity). */
const whoseRow = {
  row: { type: "integer", description: "Her row number in the Leads sheet", minimum: 2, maximum: 100_000 },
  leadId: { type: "string", description: "That row's Lead ID, or empty when it has none", maxLength: 80 },
  phoneLast4: { type: "string", description: "The last 4 digits of that row's phone, or empty when it has none", pattern: "^([0-9]{4})?$" },
} as const satisfies Record<string, Schema>;
const answersOfChecks: Schema = {
  type: "object",
  description: "The checks he answered: true did it, false missed it. Leave out the ones that did not apply.",
  additionalProperties: false,
  properties: Object.fromEntries(SCORECARD_KEYS.map((k) => [k, { type: "boolean", description: SCORECARD_LABEL[k] }])),
};

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const last10 = (v: unknown) => str(v).replace(/\D/g, "").slice(-10);
const refuse = (error: string, hint: string): Refusal => ({ ok: false, error, hint });
const input = (properties: Record<string, Schema>, required: readonly string[] = []): DeskTool["input"] =>
  ({ type: "object", additionalProperties: false, properties, required });

/** An ISO time that carries its zone, or NaN. Without one, the server would read it as UTC. */
const zonedMs = (v: string) => (/T.*(Z|[+-]\d{2}:?\d{2})$/.test(v) ? Date.parse(v) : NaN);

/** The day she paid as the ISO time the sale routes take. A bare day is its start in India, as the desk's date field sends it. */
function paidTime(a: Args): { iso: string; ms: number } | Refusal {
  const v = str(a.paidAt);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(v);
  const ms = zonedMs(day ? `${v}T00:00:00+05:30` : v);
  // A day such as 31 February rolls over to a real one: it must read back as the day given.
  if (!Number.isFinite(ms) || (day && new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10) !== v)) {
    return refuse("paid_at_required", SALE_WORDS.dateRequired);
  }
  if (ms > Date.now()) return refuse("date_in_future", "That payment date is in the future. Pick the date she paid.");
  return { iso: new Date(ms).toISOString(), ms };
}

const hasUid = (a: Args, body: Args, route: "roadmap/confirm" | "roadmap/sent") =>
  str(a.bookingUid)
    ? { route, method: "POST" as const, body: { bookingUid: str(a.bookingUid), ...body } }
    : refuse("booking_uid_required", "This call has no booking number. Open it on your website.");

/** One tap about the call fee, as the route reads it. */
function feeTap(a: Args): RouteCall | Refusal {
  const body = parseFeeTap(a);
  return body
    ? { route: "call-fee", method: "POST", body }
    : refuse("bad_request", "The order or the card this is about is missing. Refresh the desk and try again.");
}

// ── Answers ─────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;
const rec = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const list = (v: unknown): Row[] => (Array.isArray(v) ? v.map(rec) : []);
const uids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : []);
const cut = (v: unknown, n: number) => str(v).slice(0, n);
const numOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Her 10 digits, from the wa.me link the desk's "send" item carries. "" without one. */
const phoneOfWa = (wa: unknown): string => str(wa).match(/^https:\/\/wa\.me\/91(\d{10})(?:\?|$)/)?.[1] ?? "";

/** GET /api/admin/today, cut to the items the Google Sheet cannot show. */
export function openCards(data: unknown): unknown {
  const f = rec(data);
  const now = Date.parse(str(f.generatedAt)) || Date.now();
  const cards = list(f.cards);
  // Her number by booking, from every list of the feed that carries both.
  const phoneOf = new Map<string, string>();
  for (const x of [...cards, ...list(f.toMark), ...list(f.decide), ...list(f.callsToday)]) {
    const uid = str(x.bookingUid);
    const ten = last10(x.phone);
    if (uid && ten.length === 10 && !phoneOf.has(uid)) phoneOf.set(uid, ten);
  }
  const asks = (kind: string) => list(f.asks).filter((a) => a.kind === kind);
  const askOf = (a: Row) => {
    const uid = str(rec(rec(a.post).body).bookingUid);
    return { bookingUid: uid, name: str(a.name), phone: phoneOf.get(uid) ?? phoneOfWa(a.wa), why: str(a.why) };
  };
  return {
    asOf: str(f.generatedAt),
    sales: list(f.confirmSales).map((s) => {
      const paid = { orderRef: s.orderRef, amount: s.amount, paidAt: s.paidAt, old: confirmSaleIsOld(s as unknown as ConfirmSale, now), late: confirmSaleLateLine(s as unknown as ConfirmSale, now) };
      return s.kind === "match"
        ? { kind: "match", ...paid, first: s.first, row: s.row, leadId: s.leadId, phoneLast4: s.phoneLast4, inMeta: s.inMeta === true }
        : { kind: "unmatched", ...paid };
    }),
    notInMeta: list(f.salesNotInMeta).map((s) => saleNotInMetaLine(s as unknown as SaleNotInMeta)),
    prices: asks("price").map((a) => {
      const suggested = Number(str(a.why).match(/Suggested: ₹([\d,]+)/)?.[1]?.replace(/,/g, ""));
      return { ...askOf(a), suggested: suggested || null, tiers: a.tiers };
    }),
    sends: asks("send").map((a) => ({ ...askOf(a), planUrl: str(a.page), price: numOrNull(a.price) })),
    reports: asks("report").map((a) => ({ name: str(a.name), why: str(a.why) })),
    unsavedReports: cards.flatMap((c) => {
      const p = rec(c.reportPending);
      return str(p.mediaId) ? [{ name: str(c.name), phone: last10(c.phone), mediaId: str(p.mediaId), count: numOrNull(p.count) ?? 1 }] : [];
    }),
    unmarked: uids(f.unmarkedUids),
    askNow: uids(f.noShowUids),
  };
}

/** The facts of a call, a booking or a payment that go with an event. */
const META_KEYS = ["status", "pitched", "droppedTo", "discountAt", "blocker", "sheSaid", "missed", "youTalked", "agreedBy", "amount"] as const;

/** GET /api/admin/crm/timeline without its words: what happened and when. */
export function herStory(data: unknown): unknown {
  const all = list(rec(data).events).filter((e) => e.kind !== "quiz");
  const events = all.slice(-MAX_EVENTS).map((e) => {
    const m = rec(e.meta);
    const meta = Object.fromEntries(META_KEYS.filter((k) => str(m[k])).map((k) => [k, cut(m[k], 160)]));
    return { at: str(e.at), kind: e.kind, title: cut(e.title, 80), ...(Object.keys(meta).length ? { meta } : {}) };
  });
  return { events, more: all.length - events.length };
}

/** GET /api/admin/crm, cut to how each call went. The totals are lib/metrics', over the calls listed. */
export function callReviews(data: unknown): unknown {
  const f = rec(data);
  const held = list(f.records)
    .filter((r) => r.call && str(r.bookingUid))
    .map((r) => {
      const c = rec(r.call);
      const card = rec(c.scorecard);
      const judged = SCORECARD_KEYS.filter((k) => typeof rec(card[k]).passed === "boolean");
      const missed = judged.filter((k) => rec(card[k]).passed === false);
      const call = {
        uid: str(r.bookingUid),
        date: str(c.occurredAt) || str(r.sessionStart),
        came: c.attended === true ? true : r.stage === "no_show" ? false : null,
        scored: judged.length,
        missed,
        pitched: numOrNull(c.pricePitched),
        discounted: c.discountOffered === true,
        blocker: cut(c.objection, 160),
        sheSaid: cut(c.excuse, 160),
        outcome: str(r.stage),
      };
      return { call, scorecard: judged.length ? Object.fromEntries(judged.map((k) => [k, !missed.includes(k)])) : null };
    })
    .sort((a, b) => (Date.parse(b.call.date) || 0) - (Date.parse(a.call.date) || 0))
    .slice(0, MAX_CALLS);
  const sum = checklistSummary(
    held.map(({ call, scorecard }): CallRecord => ({
      bookingUid: call.uid, occurredAt: call.date, attended: call.came, scorecard, pricePitched: call.pitched, discountOffered: call.discounted,
    })),
  );
  return {
    asOf: str(f.generatedAt),
    unavailable: Array.isArray(f.warnings) && f.warnings.some((w) => /^(pipeline unavailable|No bookings loaded)/.test(String(w))),
    labels: SCORECARD_LABEL,
    calls: held.map((h) => h.call),
    practice: { scoredCalls: sum.callsScored, avgMissed: sum.avgMisses, checks: sum.checks, pitched: sum.pitched },
  };
}

// ── What he can do about a refusal ──────────────────────────────────────────

/** One plain sentence for each error these routes answer with (the words of lib/sale-words where it has them). */
export const CALL_HINTS: Readonly<Record<string, string>> = {
  sale_too_old_for_meta: SALE_WORDS.tooOld,
  paid_at_required: SALE_WORDS.dateRequired,
  row_changed: "Her row moved in the sheet. Nothing was saved. Refresh the desk and try again.",
  no_quiz_row: "She has no quiz row, so her sale is marked in the CRM. Nothing was saved here.",
  row_empty: "That row is empty in the sheet. Refresh the desk and try again.",
  identity_columns_missing: "The sheet did not show who this row is. Nothing was saved. Try again in a minute.",
  header_read_short: "The sheet did not load fully. Nothing was saved. Try again in a minute.",
  sheet_write_failed: "The sheet did not confirm the save. Check her row in the sheet before you try again.",
  phone_invalid: SALE_WORDS.oldSalePhone,
  name_required: SALE_WORDS.oldSaleName,
  amount_invalid: SALE_WORDS.oldSaleAmount,
  sale_already_recorded: SALE_WORDS.oldSaleExists,
  "row already reviewed by hand — refusing to overwrite": "You corrected this call by hand before, so it stays as it is. Change it in the Calls sheet.",
  not_saved: "Your answer was not saved, so the card stays. Try again.",
  not_found: "There is no plan waiting for this call.",
  already_sent: "Her plan has already gone to her.",
  in_flight: "Her plan is being sent right now.",
  not_ready: "Her plan is being sent right now, or no plan is waiting for this call. Reload in two minutes and check.",
  no_database: "The website could not reach its records. Try again in a minute.",
};

// ── The tools ───────────────────────────────────────────────────────────────

const TOOLS: readonly DeskTool[] = [
  {
    name: "mark_call",
    title: "Mark a call: did she join?",
    description:
      "Records on the Calls sheet whether she joined, with the checks he answered and the price he named. Joined also tells Meta she showed up. No thank-you is sent by itself; the new-time message and her plan follow their own switches. A number on the do-not-message list is marked too; the new-time message is never sent to it. occurredAt is the slot's start.",
    input: input(
      {
        bookingUid,
        attended: { type: "boolean", description: "true she joined, false she did not" },
        occurredAt: { type: "string", description: "When the call was to start: an ISO time with its zone", minLength: 16, maxLength: 40 },
        name: { type: "string", maxLength: 120 },
        email: { type: "string", maxLength: 200 },
        phone: { ...phone, description: "Her number, or empty when she gave none" },
        checks: answersOfChecks,
        pricePitched: { type: "number", description: "The price he named, in rupees. Leave out when he named none.", minimum: 0, maximum: 10_000_000 },
      },
      ["bookingUid", "attended", "occurredAt", "name", "phone"],
    ),
    writes: true,
    to: (a) => {
      const uid = str(a.bookingUid);
      if (!uid) return refuse("booking_uid_required", "This call has no booking number. Mark it on your website.");
      const start = zonedMs(str(a.occurredAt));
      if (!Number.isFinite(start)) return refuse("time_invalid", "The time of this call could not be read. Mark it on your website.");
      if (start > Date.now()) return refuse("call_not_started", "This call has not started yet. Mark it after the call.");
      return {
        route: "call-outcome",
        method: "POST",
        body: callOutcomeBody(
          { bookingUid: uid, callAt: str(a.occurredAt), name: str(a.name), email: str(a.email), phone: tenDigits(a.phone) },
          a.attended === true,
          { checks: rec(a.checks) as Partial<Record<ScorecardKey, boolean>>, pricePitched: numOrNull(a.pricePitched) ?? 0 },
        ),
      };
    },
  },
  {
    name: "record_sale",
    title: "Record her programme sale",
    description:
      "Saves her programme sale on her Leads row and sends it to Meta once. amount is the whole agreed price; collected is what she has paid so far, when she pays in parts. A sale older than 7 days is saved only with recordOnly, which sends nothing to Meta.",
    input: input(
      {
        ...whoseRow,
        amount: { type: "number", description: "The whole agreed price, in rupees", minimum: 1, maximum: 10_000_000 },
        paidAt,
        collected: { type: "number", description: "What she has paid so far, only when she pays in parts", minimum: 1, maximum: 10_000_000 },
        rail: { type: "string", description: "cashfree for a Cashfree payment. Leave out otherwise.", maxLength: 24 },
        recordOnly: { type: "boolean", description: "His tick: save it, do not send it to Meta" },
      },
      ["row", "leadId", "phoneLast4", "amount", "paidAt"],
    ),
    writes: true,
    to: (a) => {
      const paid = paidTime(a);
      if ("ok" in paid) return paid;
      // The route's own rule (lib/record-only-sale), answered here with words. His tick is never set for him.
      if (a.recordOnly !== true && isStaleForMeta(paid.ms, Date.now())) return refuse("sale_too_old_for_meta", SALE_WORDS.tooOld);
      return {
        route: "mark",
        method: "POST",
        body: markRequestBody(Number(a.row), { leadId: str(a.leadId), phoneLast4: str(a.phoneLast4) }, {
          field: "closed",
          // The route accepts up to two decimals.
          value: String(Math.round(Number(a.amount) * 100) / 100),
          paidAt: paid.iso,
          ...(a.collected !== undefined ? { collected: a.collected } : {}),
          ...(str(a.rail) ? { rail: str(a.rail) } : {}),
          ...(a.recordOnly === true ? { recordOnly: true } : {}),
        }),
      };
    },
  },
  {
    name: "mark_lead",
    title: "Mark something on her row",
    description:
      "Writes one mark on her Leads row: dmPresent (yes or no, was the person who decides on the call), meetlink (the call's web address, empty clears it), or msg1, msg2, msg3 (the ISO time that message was sent). Sends nothing.",
    input: input(
      {
        ...whoseRow,
        field: { type: "string", enum: ["dmPresent", "meetlink", "msg1", "msg2", "msg3"] },
        value: { type: "string", maxLength: 300 },
      },
      ["row", "leadId", "phoneLast4", "field", "value"],
    ),
    writes: true,
    to: (a) => {
      const field = str(a.field);
      const value = str(a.value);
      if (field === "dmPresent" && value !== "yes" && value !== "no") return refuse("bad_value", "Say yes or no.");
      if (field === "meetlink" && value && !/^https?:\/\/\S+$/.test(value)) return refuse("bad_value", "Paste the full link, starting with https://.");
      if (/^msg[123]$/.test(field) && value !== "Y" && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?$/.test(value)) {
        return refuse("bad_value", "The time this message was sent could not be read.");
      }
      return { route: "mark", method: "POST", body: markRequestBody(Number(a.row), { leadId: str(a.leadId), phoneLast4: str(a.phoneLast4) }, { field, value }) };
    },
  },
  {
    name: "open_cards",
    title: "What waits for his tap",
    description:
      "The items the Google Sheet cannot show: payments waiting for \"is this a sale?\", plans waiting for his price or to be sent by hand, reports to check or save, and the booking uids of calls not marked yet.",
    input: input({}),
    writes: false,
    to: () => ({ route: "today", method: "GET" }),
    shape: openCards,
  },
  {
    name: "answer_sale_card",
    title: "Hide a payment card",
    description:
      "Hides one payment card for good: not_a_sale for a payment that was not her programme, payment_handled for an unmatched one that he has dealt with. A yes is record_sale.",
    input: input(
      {
        orderRef: { type: "string", description: "The card's orderRef", minLength: 1, maxLength: 200 },
        answer: { type: "string", enum: CONFIRM_SALE_ANSWERS },
      },
      ["orderRef", "answer"],
    ),
    writes: true,
    to: (a) => ({ route: "confirm-sale", method: "POST", body: { orderRef: str(a.orderRef), answer: a.answer } }),
  },
  {
    name: "record_old_sale",
    title: "Record an old sale",
    description:
      "Saves a programme sale made before the desk was kept, for a woman who may have no row in the sheet. It is always saved only: nothing goes to Meta and no message is sent.",
    input: input(
      {
        phone,
        name: { type: "string", minLength: 1, maxLength: 80 },
        amount: { type: "integer", description: "The whole agreed price, in rupees", minimum: 1, maximum: 10_000_000 },
        paidAt,
      },
      ["phone", "name", "amount", "paidAt"],
    ),
    writes: true,
    to: (a) => {
      const paid = paidTime(a);
      if ("ok" in paid) return paid;
      if (!str(a.name)) return refuse("name_required", SALE_WORDS.oldSaleName);
      return { route: "record-sale", method: "POST", body: { phone: str(a.phone), name: str(a.name), amount: a.amount, paidAt: paid.iso } };
    },
  },
  {
    name: "confirm_roadmap_price",
    title: "Set the price on her plan",
    description:
      "Sets the price on her plan and answers with her plan page's address. With byHand nothing goes to her by itself: the plan waits in open_cards until he sends it and roadmap_sent records it. Without byHand her plan goes to her on WhatsApp by itself, at the next five-minute run that its switch, the sending hours and her window allow. With callAt, a call that has no plan yet gets one. phone is the number on that booking. Only when he asks for this himself.",
    input: input(
      {
        bookingUid,
        tier: { type: "integer", description: "The price, in rupees", enum: PRICE_TIERS },
        phone,
        callAt: { type: "string", description: "When the call started: an ISO time with its zone, at most 30 days ago", minLength: 16, maxLength: 40 },
        byHand: { type: "boolean", description: "true: he sends her plan himself" },
      },
      ["bookingUid", "tier", "phone"],
    ),
    writes: true,
    reaches: (a) => str(a.phone),
    hints: { no_answer: "It is not clear whether the price was saved. Reload and check before you press again." },
    to: (a) =>
      hasUid(
        a,
        { tier: a.tier, phone: str(a.phone), ...(a.callAt !== undefined ? { callAt: str(a.callAt) } : {}), ...(a.byHand === true ? { byHand: true } : {}) },
        "roadmap/confirm",
      ),
  },
  {
    name: "roadmap_sent",
    title: "Her plan was sent by hand",
    description: "Records that he sent her plan from his own phone, so it does not go again and the follow-ups count from now. Sends nothing.",
    input: input({ bookingUid }, ["bookingUid"]),
    writes: true,
    to: (a) => hasUid(a, {}, "roadmap/sent"),
  },
  {
    name: "her_story",
    title: "Her story",
    description:
      "What happened with her, oldest first: booked, cancelled, each message's time and side, the call with its price and blocker, and the payment. Give uid for the booking and the call, phone for messages and payment. No message words and no quiz answers.",
    input: input({ uid: { type: "string", description: "The booking's uid in Cal.com", maxLength: 200 }, phone }),
    writes: false,
    to: (a) => {
      const uid = str(a.uid);
      const ten = last10(a.phone);
      if (!uid && ten.length !== 10) return refuse("uid_or_phone_required", "Her booking or her 10-digit number is needed to open her story.");
      return { route: "crm/timeline", method: "GET", query: { ...(uid ? { uid } : {}), ...(ten.length === 10 ? { phone: ten } : {}) } };
    },
    shape: herStory,
  },
  {
    name: "call_reviews",
    title: "How his calls went",
    description:
      "Each call on record, newest first: whether she joined, which of the ten checks were missed, the price named, what blocked her and where she is now, with the totals across calls. One call per woman: her latest booking.",
    input: input({}),
    writes: false,
    to: () => ({ route: "crm", method: "GET" }),
    shape: callReviews,
  },
  {
    name: "list_call_fees",
    title: "The call fee: what needs him",
    description:
      "One card for each case of the call fee that needs him (paid twice, a refund to make, no time suits her, 30 days without a call, paid with no time picked, cancelled late, moved again, booked without the fee), with its words, its order id and its buttons; and the fee behind every call from a week ago on, by booking uid. The fee is in no sale or revenue figure.",
    input: input({}),
    writes: false,
    to: () => ({ route: "call-fee", method: "GET" }),
  },
  {
    name: "call_fee_action",
    title: "Answer a call fee card",
    description:
      "Writes down one answer about a call fee. With orderId: he_missed (he missed or cancelled the call, so her fee is good for a new time), extend (30 more days from today), refunded (he has made the refund in Cashfree himself). ack with table, id and kind hides one card. Moves no money and sends nothing.",
    input: input(
      {
        action: { type: "string", enum: ["he_missed", "extend", "refunded", "ack"] },
        orderId: { type: "string", description: "The fee's order id, for every action but ack", maxLength: 120 },
        table: { type: "string", description: "For ack: what the card is about", enum: ["fee", "booking"] },
        id: { type: "string", description: "For ack: the order id, or the booking uid", maxLength: 120 },
        kind: { type: "string", description: "For ack: the card's kind", enum: FEE_CARD_KINDS },
      },
      ["action"],
    ),
    writes: true,
    to: feeTap,
  },
  {
    name: "waive_call_fee",
    title: "Let her book without the fee",
    description: "Lets one woman he chooses book a call without paying the fee. leadId is her Lead ID in the Leads sheet. Sends nothing to her.",
    input: input({ leadId: { type: "string", description: "Her Lead ID", minLength: 6, maxLength: 64 } }, ["leadId"]),
    writes: true,
    to: (a) => feeTap({ action: "waive", leadId: str(a.leadId) }),
  },
];

export const CALL_TOOLS: readonly DeskTool[] = TOOLS.map((t) => ({ ...t, hints: { ...CALL_HINTS, ...t.hints } }));
