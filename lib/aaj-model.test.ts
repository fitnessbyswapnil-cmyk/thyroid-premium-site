/**
 * app/admin/aaj-model: which rows land in Calls, Needs you and Leads, and the
 * chips on them. Made-up people only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bandLine, callChips, callsOf, leadChips, leadsOf, mapChip, needsOf, notMarkedOf, partnerChip, rupees, statusOf,
  NEEDS_VISIBLE, type AajCard, type AajFeed,
} from "../app/admin/aaj-model.ts";
import { CLIENTS_EXPORT_URL, NUMBERS_URL, clientsFileName } from "../app/admin/numbers-types.ts";
import type { CardAction, JourneyStep } from "./next-action.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Sat 12 Dec 2026, 10:00 IST. */
const NOW = Date.parse("2026-12-12T10:00:00+05:30");
const iso = (t: number) => new Date(t).toISOString();

const STEP_KEYS = ["lead", "confirm", "report", "call", "summary", "paid", "onboard"] as const;
function steps(done: readonly string[] = ["lead"], extra: Partial<Record<string, JourneyStep["state"]>> = {}): JourneyStep[] {
  return STEP_KEYS.map((key) => ({ key, label: key, state: extra[key] ?? (done.includes(key) ? "done" : "todo") }));
}

const markCall: CardAction = { id: "mark_call", kind: "mark_call", label: "Did she join?", step: "call", reason: "No recording" };

let n = 0;
function card(o: Partial<AajCard> = {}): AajCard {
  n += 1;
  return {
    key: `test-${n}`, name: "Test Lead", phone: "9999900001", email: "test.lead@example.com",
    stage: "booked", stageLabel: "Booked", context: "", status: { tone: "neutral", label: "" },
    steps: steps(), primary: null, secondary: [], urgency: "later" as AajCard["urgency"], rank: 0, reason: "",
    callAt: "", bookingUid: "", summaryDue: null, report: null, reportPending: null,
    score: 61, lead: null, thyroidScore: null, wa: "", drop: "lead" as AajCard["drop"], reached: [],
    firstLeadAt: null, paidAsk: null, badge: null, itemKey: "", cleared: null, dueSince: null,
    ...o,
  };
}

test("Calls: booked calls on today's and tomorrow's IST date, soonest first", () => {
  const today4pm = card({ callAt: iso(NOW + 6 * HOUR), bookingUid: "b1" });
  const startedAnHourAgo = card({ callAt: iso(NOW - HOUR), bookingUid: "b2" });
  const startedTwoHoursAgo = card({ callAt: iso(NOW - 2 * HOUR), bookingUid: "b3" });
  // Sun 13 Dec, 23:30 IST: still tomorrow in India, already the 13th 18:00 UTC.
  const tomorrowLate = card({ callAt: "2026-12-13T23:30:00+05:30", bookingUid: "b4" });
  const dayAfter = card({ callAt: "2026-12-14T09:00:00+05:30", bookingUid: "b5" });
  const attendedToday = card({ callAt: iso(NOW - 30 * 60_000), stage: "attended", bookingUid: "b6" });
  const onlyInCallsToday = card({ callAt: iso(NOW + 2 * HOUR), bookingUid: "b7" });
  const feed: AajFeed = {
    cards: [tomorrowLate, today4pm, startedTwoHoursAgo, dayAfter, attendedToday, startedAnHourAgo],
    callsToday: [{ card: onlyInCallsToday }, { card: today4pm }, { card: null }],
  };
  assert.deepEqual(callsOf(feed, NOW).map((c) => c.bookingUid), ["b2", "b7", "b1", "b4"]);
});

test("Calls: an empty or partial feed gives no calls, not an error", () => {
  assert.deepEqual(callsOf({}, NOW), []);
  assert.deepEqual(callsOf({ cards: [card({ callAt: "not a date" })] }, NOW), []);
});

test("Needs you: sales, prices, questions, unmarked calls a day old, then reports", () => {
  const sale = { kind: "unmatched" as const, orderRef: "ord_test_1", amount: 15000, paidAt: iso(NOW - DAY) };
  const oldCall = card({ callAt: iso(NOW - 3 * DAY), bookingUid: "old", secondary: [markCall] });
  const newerCall = card({ callAt: iso(NOW - 26 * HOUR), bookingUid: "newer", primary: markCall });
  const tooRecent = card({ callAt: iso(NOW - 23 * HOUR), bookingUid: "recent", primary: markCall });
  const noBooking = card({ callAt: iso(NOW - 3 * DAY), bookingUid: "", primary: markCall });
  const marked = card({ callAt: iso(NOW - 3 * DAY), bookingUid: "marked" });
  const feed: AajFeed = {
    cards: [oldCall, tooRecent, newerCall, noBooking, marked],
    confirmSales: [sale],
    asks: [
      { kind: "report", key: "r1", name: "Test Lead", why: "The name on the report does not match.", reportUrl: null, chat: "/inbox" },
      { kind: "question", key: "q1", name: "Test Lead", why: "Asked about her medicine.", chat: "/inbox" },
      { kind: "price", key: "p1", name: "Test Lead", why: "The price is not a tier.", said: 18000, tiers: [15000, 20000], post: { url: "/api/admin/roadmap-price", body: { id: "x" } } },
    ],
  };
  const needs = needsOf(feed, NOW);
  assert.deepEqual(needs.map((x) => x.kind), ["sale", "price", "question", "outcome", "outcome", "report"]);
  const outcomes = needs.flatMap((x) => (x.kind === "outcome" ? [x.card.bookingUid] : []));
  assert.deepEqual(outcomes, ["newer", "old"], "newest first: CallHeld reaches Meta only inside its 7 days");
  assert.equal(NEEDS_VISIBLE, 5);
});

test("Not marked: a call from 2 hours old is counted and is in Needs you, and a card that does not ask is not counted", () => {
  const threeHours = card({ name: "Test Lead", callAt: iso(NOW - 3 * HOUR), bookingUid: "u_3h", primary: markCall });
  const twoDays = card({ name: "Test Lead Two", callAt: iso(NOW - 2 * DAY), bookingUid: "u_2d", primary: markCall });
  // Read as a no-show, or paid, with no outcome recorded: her card has no "Did she join?", and none is added.
  const readAsNoShow = card({ name: "Test Lead Three", callAt: iso(NOW - 4 * DAY), bookingUid: "u_4d", stage: "no_show" });
  const paid = card({ name: "Test Lead Five", callAt: iso(NOW - 4 * HOUR), bookingUid: "u_paid", stage: "won" });
  const rebooked = card({ name: "Test Lead Four", callAt: iso(NOW + DAY), bookingUid: "u_new" });
  const oneHour = card({ callAt: iso(NOW - HOUR), bookingUid: "u_1h", primary: markCall });
  const feed: AajFeed = {
    cards: [readAsNoShow, paid, rebooked, twoDays, oneHour, threeHours],
    // "u_old" is the earlier booking of the woman who booked again.
    unmarkedUids: ["u_3h", "u_paid", "u_2d", "u_old", "u_4d"],
  };
  const counted = notMarkedOf(feed).map((c) => c.bookingUid);
  assert.deepEqual(counted, ["u_3h", "u_2d"], "newest first");
  assert.equal(statusOf(feed).notMarked, 2);
  assert.deepEqual(needsOf(feed, NOW).flatMap((x) => (x.kind === "outcome" ? [x.card.bookingUid] : [])), counted, "every call counted is in the list");
});

test("Not marked: an answered call leaves the count at once and the next one is first", () => {
  const a = card({ callAt: iso(NOW - 3 * HOUR), bookingUid: "u_a", primary: markCall });
  const b = card({ callAt: iso(NOW - 2 * DAY), bookingUid: "u_b", primary: markCall });
  const feed: AajFeed = { cards: [a, b], unmarkedUids: ["u_a", "u_b"] };
  const answered = new Set([needsOf(feed, NOW)[0].key]);
  assert.equal(statusOf(feed, answered).notMarked, 1);
  assert.deepEqual(notMarkedOf(feed, answered).map((c) => c.bookingUid), ["u_b"]);
  assert.equal(statusOf({ cards: [a], unmarkedUids: [] }).notMarked, 0, "none open is 0");
  assert.equal(statusOf({ cards: [a] }).notMarked, null, "a feed that does not say is not 0");
});

test("Band line: the cutoffs in words, set from bookings or fixed, and never a backwards range", () => {
  assert.equal(bandLine(undefined), "");
  assert.equal(bandLine({ hot: 68, warm: 58, from: 24, fixed: false }), "Hot 68+ · Warm 58–67 · Cool below 58 · set from 24 booked scores: top 30% Hot");
  assert.equal(bandLine({ hot: 75, warm: 55, from: 9, fixed: true }), "Hot 75+ · Warm 55–74 · Cool below 55 · fixed cutoffs until 20 booked scores (9 so far)");
  assert.equal(bandLine({ hot: 60, warm: 60, from: 20, fixed: false }), "Hot 60+ · Cool below 60 · set from 20 booked scores");
  assert.equal(bandLine({ hot: 60, warm: 59, from: 20, fixed: false }), "Hot 60+ · Warm 59 · Cool below 59 · set from 20 booked scores: top 30% Hot");
});

test("Leads: first quiz row in the last 7 days, newest first, from leads7d when the feed has it", () => {
  const a = card({ firstLeadAt: iso(NOW - 2 * HOUR), name: "Test Lead" });
  const b = card({ firstLeadAt: iso(NOW - 6 * DAY), name: "Test Lead Two" });
  const old = card({ firstLeadAt: iso(NOW - 8 * DAY) });
  const none = card({ firstLeadAt: null });
  assert.deepEqual(leadsOf({ cards: [b, old, a, none] }, NOW).map((l) => l.key), [a.key, b.key]);
  assert.deepEqual(leadsOf({ cards: [a, b], leads7d: [b] }, NOW).map((l) => l.key), [b.key], "leads7d wins over the card list");
});

test("Status line: figures when the feed has them, a dash when it does not", () => {
  const s = statusOf({ cardCounts: { callsToday: 2 }, capacity: { closed: 3, ceiling: 7 },
    status: { adSpendYesterday: 3983, collectedThisMonth: 45000, health: { ok: true, reasons: [] } } });
  assert.deepEqual(s, { callsToday: 2, adSpendYesterday: 3983, clients: { closed: 3, ceiling: 7 }, collectedThisMonth: 45000, notMarked: null, health: { ok: true, reasons: [] } });
  const bare = statusOf({});
  assert.deepEqual(bare, { callsToday: null, adSpendYesterday: null, clients: null, collectedThisMonth: null, notMarked: null, health: null });
  assert.equal(rupees(bare.adSpendYesterday), "—");
  assert.equal(rupees(3983), "₹3,983");
  assert.equal(rupees(0), "₹0");
});

test("Status line: until the health verdict is in the feed, a stale five-minute job turns the dot red", () => {
  const stale = statusOf({ poll: { lastRunAt: null, stale: true } });
  assert.equal(stale.health?.ok, false);
  assert.equal(stale.health?.reasons.length, 1);
  assert.equal(statusOf({ poll: { lastRunAt: iso(NOW), stale: false } }).health, null, "a fresh heartbeat alone is not 'healthy'");
  const verdict = statusOf({ poll: { lastRunAt: null, stale: true }, status: { adSpendYesterday: 0, collectedThisMonth: 0, health: { ok: false, reasons: ["Ads at ₹0"] } } });
  assert.deepEqual(verdict.health, { ok: false, reasons: ["Ads at ₹0"] }, "the server's verdict wins");
});

test("Call chips: Confirmed, Report, Map sent or opened, and the partner badge", () => {
  const c = card({ steps: steps(["lead", "confirm"]), map: { sentAt: iso(NOW), openedAt: null }, badge: { label: "PARTNER JOINING", tone: "good" } });
  assert.deepEqual(callChips(c).map((x) => [x.label, x.state]), [
    ["Confirmed", "done"], ["Report", "todo"], ["Map sent", "done"], ["Partner joining", "done"],
  ]);
  assert.deepEqual(callChips(card()).map((x) => x.label), ["Confirmed", "Report", "Map"], "no badge, no partner chip");
  assert.equal(mapChip({ sentAt: iso(NOW), openedAt: iso(NOW) }, true).label, "Map opened");
  assert.equal(mapChip(null, true).state, "todo");
  assert.equal(partnerChip({ label: "SOLE DECIDER", tone: "good" })?.label, "Decides alone");
  assert.deepEqual(partnerChip({ label: "ASK AT MINUTE 1", tone: "warn", prompt: "Ask" }), { key: "partner", label: "Partner joining", state: "todo", hint: "Decides with family: ask at minute 1" });
});

test("Lead chips: Booked, Confirmed, Report, Map, Call, Paid; a no-show is the one miss", () => {
  const booked = card({ bookingUid: "b1", steps: steps(["lead", "confirm", "report"]) });
  assert.deepEqual(leadChips(booked).map((x) => [x.label, x.state]), [
    ["Booked", "done"], ["Confirmed", "done"], ["Report", "done"], ["Map", "todo"], ["Call", "todo"], ["Paid", "todo"],
  ]);
  const noShow = card({ bookingUid: "b2", stage: "no_show" });
  assert.equal(leadChips(noShow).find((x) => x.key === "call")?.state, "missed");
  const won = card({ bookingUid: "b3", stage: "won", steps: steps(["lead", "confirm", "report", "call", "summary", "paid"]) });
  assert.deepEqual(leadChips(won).filter((x) => x.state === "done").map((x) => x.label), ["Booked", "Confirmed", "Report", "Call", "Paid"]);
  assert.equal(leadChips(card()).find((x) => x.key === "booked")?.state, "todo");
});

test("Numbers: the export file has a neutral name and the key never rides in an address", () => {
  assert.equal(clientsFileName(new Date(2026, 11, 12)), "Clients 2026.csv");
  for (const url of [NUMBERS_URL, CLIENTS_EXPORT_URL]) {
    assert.ok(url.startsWith("/api/admin/"));
    assert.ok(!/key|token|secret/i.test(url));
  }
});

test("Needs you: a call fee that needs him sits with the money, before her questions; none, and the list is what it was", () => {
  const fee = { key: "fee:fee_a_1:refund_offer", kind: "refund_offer" } as unknown as NonNullable<AajFeed["feeCards"]>[number];
  const question = { kind: "question" as const, key: "q1", name: "Test Lead", why: "", chat: "/inbox" };
  const send = { kind: "send" as const, key: "s1", name: "Test Lead", why: "", page: "", price: 15000, wa: "", post: { url: "", body: {} } };
  const feed: AajFeed = { asks: [question, send] };
  assert.deepEqual(needsOf({ ...feed, feeCards: [fee] }, NOW).map((x) => x.kind), ["send", "fee", "question"]);
  assert.deepEqual(needsOf({ ...feed, feeCards: [] }, NOW), needsOf(feed, NOW));
});
