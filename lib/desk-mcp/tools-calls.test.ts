/**
 * The call and sale tools of the desk connection: that a tap posts what the
 * same tap posts on the website, and that the reads carry no quiz answer, no
 * message and no summary.
 *
 * Nothing here calls a route. Every name, number and id is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { priceAskOf, sendAskOf } from "../aaj-feed.ts";
import { confirmSaleRequest, parseConfirmSaleAnswer, type ConfirmSale } from "../confirm-sale.ts";
import { parseOldSale } from "../old-sale.ts";
import { PRICE_TIERS } from "../payment-links.ts";
import { parsePaidAt } from "../record-only-sale.ts";
import { callOutcomeBody } from "../../app/admin/desk-post.ts";
import type { RoadmapHold } from "../roadmap.ts";
import { SCORECARD_KEYS } from "../scorecard.ts";
import { FEE_TAP_REFUSALS, parseFeeTap, type FeeTap } from "../fee-desk.ts";
import { CALL_HINTS, CALL_TOOLS, MAX_CALLS, MAX_EVENTS, callReviews, herStory, openCards } from "./tools-calls.ts";
import type { Args, RouteCall, Refusal } from "./types.ts";
import { problemWith } from "./validate.ts";

const tool = (name: string) => CALL_TOOLS.find((t) => t.name === name)!;
/** The route call for arguments the connection would let through. */
const go = (name: string, args: Args): RouteCall => {
  const wrong = problemWith(tool(name).input, args);
  assert.equal(wrong, null, `${name}: ${String(wrong)}`);
  const r = tool(name).to(args);
  assert.ok(!("ok" in r), `${name} was refused: ${"hint" in r ? r.hint : ""}`);
  return r as RouteCall;
};
const refused = (name: string, args: Args): string => {
  const r = tool(name).to(args) as Refusal;
  assert.equal(r.ok, false, `${name} was not refused`);
  assert.ok(r.hint.length > 10);
  return r.error;
};

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const PHONE = "9999900001";
const WHO = { row: 12, leadId: "dq_test_1", phoneLast4: "0001" };

test("the thirteen tools, and only confirm_roadmap_price reaches her", () => {
  assert.deepEqual(CALL_TOOLS.map((t) => t.name), [
    "mark_call", "record_sale", "mark_lead", "open_cards", "answer_sale_card", "record_old_sale",
    "confirm_roadmap_price", "roadmap_sent", "her_story", "call_reviews", "list_call_fees", "call_fee_action", "waive_call_fee",
  ]);
  assert.deepEqual(CALL_TOOLS.filter((t) => t.reaches).map((t) => t.name), ["confirm_roadmap_price"]);
  assert.deepEqual(CALL_TOOLS.filter((t) => !t.writes).map((t) => t.name), ["open_cards", "her_story", "call_reviews", "list_call_fees"]);
  assert.equal(tool("confirm_roadmap_price").reaches!({ phone: "+91 99999 00001" }), "+91 99999 00001");
});

test("SOURCE: each tool calls a method its route has", () => {
  const args: Record<string, Args> = {
    mark_call: { bookingUid: "uid_test_1", attended: true, occurredAt: ago(1), name: "Test", phone: PHONE },
    record_sale: { ...WHO, amount: 25000, paidAt: ago(1) },
    mark_lead: { ...WHO, field: "dmPresent", value: "no" },
    answer_sale_card: { orderRef: "order_test_1", answer: "payment_handled" },
    record_old_sale: { phone: PHONE, name: "Test", amount: 20000, paidAt: "2026-06-05" },
    confirm_roadmap_price: { bookingUid: "uid_test_1", tier: 15000, phone: PHONE },
    roadmap_sent: { bookingUid: "uid_test_1" },
    her_story: { phone: PHONE },
    call_fee_action: { action: "extend", orderId: "fee_test_1" },
    waive_call_fee: { leadId: "dq_1766900000000_aaaaaa" },
  };
  for (const t of CALL_TOOLS) {
    const c = go(t.name, args[t.name] ?? {});
    const src = readFileSync(join(import.meta.dirname, "../../app/api/admin", c.route, "route.ts"), "utf8");
    assert.match(src, new RegExp(`export async function ${c.method}\\(`), `${t.name}: ${c.method} ${c.route}`);
  }
});

test("mark_call posts the body Joined and No-show post on the website", () => {
  const callAt = ago(0.2);
  const card = { bookingUid: "uid_test_1", callAt, name: "Test Woman", email: "woman@example.com", phone: PHONE };
  const args = { bookingUid: "uid_test_1", occurredAt: callAt, name: "Test Woman", email: "woman@example.com", phone: "+91 99999 00001" };
  assert.deepEqual(go("mark_call", { ...args, attended: true }), { route: "call-outcome", method: "POST", body: callOutcomeBody(card, true) });
  assert.deepEqual(go("mark_call", { ...args, attended: false }).body, callOutcomeBody(card, false));
  const checks = { range_tested: true, total_held: false };
  assert.deepEqual(go("mark_call", { ...args, attended: true, checks, pricePitched: 25000 }).body, callOutcomeBody(card, true, { checks, pricePitched: 25000 }));
  // Checks and a price go only with a call she joined.
  assert.deepEqual(go("mark_call", { ...args, attended: false, checks, pricePitched: 25000 }).body, callOutcomeBody(card, false));
  // A number that is not Indian is left out, never cut to its last ten digits.
  for (const phone of ["", "+44 7900 000001"]) {
    assert.equal((go("mark_call", { ...args, phone, attended: true }).body as { phone: string }).phone, "", phone);
  }
});

test("mark_call refuses a time with no zone, and a call still to come", () => {
  const args = { bookingUid: "uid_test_1", attended: true, name: "Test", phone: PHONE };
  assert.equal(refused("mark_call", { ...args, occurredAt: "2026-12-01T19:00:00" }), "time_invalid");
  assert.equal(refused("mark_call", { ...args, occurredAt: "yesterday evening" }), "time_invalid");
  assert.equal(refused("mark_call", { ...args, occurredAt: ago(-1) }), "call_not_started");
  assert.notEqual(problemWith(tool("mark_call").input, { ...args, occurredAt: ago(1), checks: { made_up: true } }), null);
});

test("record_sale posts what the payment card's yes posts", () => {
  const paidAt = ago(1);
  const sale = { kind: "match", orderRef: "order_test_1", amount: 25000, paidAt, first: "Test", ...WHO } as Extract<ConfirmSale, { kind: "match" }>;
  const r = go("record_sale", { ...WHO, amount: 25000, paidAt, rail: "cashfree" });
  assert.deepEqual(r, { route: "mark", method: "POST", body: confirmSaleRequest(sale, false) });
  const old = { ...sale, paidAt: ago(20) };
  assert.deepEqual(go("record_sale", { ...WHO, amount: 25000, paidAt: old.paidAt, rail: "cashfree", recordOnly: true }).body, confirmSaleRequest(old, true));
});

test("record_sale posts what Paid on her card posts: no rail, collected only in parts", () => {
  const body = go("record_sale", { ...WHO, amount: 30000, paidAt: ago(1), collected: 15000 }).body as Args;
  assert.equal(body.field, "closed");
  assert.match(String(body.value), /^\d{0,8}(\.\d{1,2})?$/);
  assert.equal(body.collected, 15000);
  assert.ok(!("rail" in body) && !("recordOnly" in body));
});

test("an old sale is refused with words, never turned into record only for him", () => {
  const args = { ...WHO, amount: 25000, paidAt: ago(8) };
  assert.equal(refused("record_sale", args), "sale_too_old_for_meta");
  assert.equal(refused("record_sale", { ...args, recordOnly: false }), "sale_too_old_for_meta");
  assert.equal((go("record_sale", { ...args, recordOnly: true }).body as Args).recordOnly, true);
  assert.equal(refused("record_sale", { ...WHO, amount: 25000, paidAt: ago(-2) }), "date_in_future");
});

test("a bare day is that day's start in India, and a day that does not exist is refused", () => {
  const day = new Date(Date.now() - 3 * DAY + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const body = go("record_sale", { ...WHO, amount: 25000, paidAt: day }).body as { paidAt: string };
  assert.equal(body.paidAt, new Date(`${day}T00:00:00+05:30`).toISOString());
  assert.ok(parsePaidAt(body.paidAt));
  for (const bad of ["2026-02-31", "2026-12-01T10:00:00", "last Monday"]) {
    assert.equal(refused("record_sale", { ...WHO, amount: 25000, paidAt: bad }), "paid_at_required");
  }
  assert.notEqual(problemWith(tool("record_sale").input, { ...WHO, amount: 25000 }), null);
});

test("mark_lead takes the listed fields only, each with a value the route accepts", () => {
  assert.deepEqual(go("mark_lead", { ...WHO, field: "dmPresent", value: "yes" }), {
    route: "mark", method: "POST", body: { ...WHO, field: "dmPresent", value: "yes" },
  });
  go("mark_lead", { ...WHO, field: "meetlink", value: "https://meet.example.com/abc" });
  go("mark_lead", { ...WHO, field: "meetlink", value: "" });
  go("mark_lead", { ...WHO, field: "msg2", value: new Date().toISOString() });
  for (const field of ["closed", "paid", "remindersent"]) {
    assert.notEqual(problemWith(tool("mark_lead").input, { ...WHO, field, value: "Y" }), null, field);
  }
  assert.equal(refused("mark_lead", { ...WHO, field: "dmPresent", value: "maybe" }), "bad_value");
  assert.equal(refused("mark_lead", { ...WHO, field: "meetlink", value: "meet.example.com" }), "bad_value");
  assert.equal(refused("mark_lead", { ...WHO, field: "msg1", value: "today" }), "bad_value");
});

test("the routes' own parsers accept the card answer and the old sale", () => {
  const answer = go("answer_sale_card", { orderRef: "order_test_1", answer: "not_a_sale" });
  assert.equal(answer.route, "confirm-sale");
  assert.ok(parseConfirmSaleAnswer(answer.body).ok);
  assert.notEqual(problemWith(tool("answer_sale_card").input, { orderRef: "order_test_1", answer: "yes" }), null);

  const old = go("record_old_sale", { phone: "+91 99999 00001", name: "Test Woman", amount: 20000, paidAt: "2026-06-05" });
  assert.equal(old.route, "record-sale");
  assert.deepEqual(parseOldSale(old.body as Args), {
    ok: true, sale: { phone: PHONE, name: "Test Woman", amount: 20000, paidAtMs: Date.parse("2026-06-05T00:00:00+05:30") },
  });
});

test("a plan's price is one of his prices, and Sent by hand names the booking", () => {
  assert.deepEqual(go("confirm_roadmap_price", { bookingUid: "uid_test_1", tier: 25000, phone: PHONE }), {
    route: "roadmap/confirm", method: "POST", body: { bookingUid: "uid_test_1", tier: 25000, phone: PHONE },
  });
  for (const tier of [22000, 2000]) assert.notEqual(problemWith(tool("confirm_roadmap_price").input, { bookingUid: "uid_test_1", tier, phone: PHONE }), null);
  const callAt = ago(1);
  assert.deepEqual(go("confirm_roadmap_price", { bookingUid: "uid_test_1", tier: 40000, phone: PHONE, callAt, byHand: true }).body, {
    bookingUid: "uid_test_1", tier: 40000, phone: PHONE, callAt, byHand: true,
  });
  assert.deepEqual(go("confirm_roadmap_price", { bookingUid: "uid_test_1", tier: 25000, phone: PHONE, byHand: false }).body, {
    bookingUid: "uid_test_1", tier: 25000, phone: PHONE,
  });
  assert.deepEqual(go("roadmap_sent", { bookingUid: "uid_test_1" }), { route: "roadmap/sent", method: "POST", body: { bookingUid: "uid_test_1" } });
});

test("open_cards keeps the ids the buttons need and drops the rest of the feed", () => {
  const hold = (o: Partial<RoadmapHold>) => ({ bookingUid: "uid_price", phoneKey: "k", callAt: 1, kind: "confirm_price", reason: "two_prices", suggested: 25000, price: null, url: "", ...o }) as RoadmapHold;
  const data = openCards({
    generatedAt: "2026-12-20T06:00:00.000Z",
    confirmSales: [
      { kind: "match", orderRef: "order_test_1", amount: 25000, paidAt: "2026-12-19T06:00:00.000Z", first: "Test", ...WHO },
      { kind: "unmatched", orderRef: "order_test_2", amount: 20000, paidAt: "2026-12-10T06:00:00.000Z" },
      { kind: "unmatched", orderRef: "order_test_3", amount: 20000, paidAt: "2026-12-17T06:00:00.000Z" },
    ],
    salesNotInMeta: [{ row: 5, leadId: "dq_test_1", first: "Test", amount: 25000, paidAt: "2026-12-17T06:00:00.000Z" }],
    asks: [
      priceAskOf(hold({}), "Test One", PRICE_TIERS),
      sendAskOf(hold({ bookingUid: "uid_send", kind: "waiting", reason: "window_closed", price: 25000, url: "https://example.com/r/made-up" }), "Test Two", "9999900002"),
      { kind: "report", key: "report:file1", name: "Test Three", why: "No date on report.", reportUrl: null, chat: "/inbox" },
    ],
    cards: [
      { key: "a", name: "Test One", phone: PHONE, bookingUid: "uid_price", answers: { diagnosis: "SECRET-QUIZ" }, reportPending: { mediaId: "123456", count: 2 }, primary: { send: { text: "SECRET-TEXT" } } },
      { key: "b", name: "Test Two", phone: "9999900002", bookingUid: "uid_send", reportPending: null },
    ],
    queue: [{ text: "SECRET-TEXT" }],
    unmarkedUids: ["uid_u"],
    noShowUids: ["uid_n"],
  });
  assert.deepEqual(data, {
    asOf: "2026-12-20T06:00:00.000Z",
    sales: [
      { kind: "match", orderRef: "order_test_1", amount: 25000, paidAt: "2026-12-19T06:00:00.000Z", old: false, late: "", first: "Test", ...WHO, inMeta: false },
      { kind: "unmatched", orderRef: "order_test_2", amount: 20000, paidAt: "2026-12-10T06:00:00.000Z", old: true, late: "" },
      { kind: "unmatched", orderRef: "order_test_3", amount: 20000, paidAt: "2026-12-17T06:00:00.000Z", old: false, late: "If it is a sale, mark it by 24 Dec. After that Meta does not take it." },
    ],
    notInMeta: ["Meta does not have Test's sale of ₹25,000, paid on 17 Dec. Save it again in the CRM by 24 Dec."],
    prices: [{ bookingUid: "uid_price", name: "Test One", phone: PHONE, why: "More than one price was said on the call. Suggested: ₹25,000.", suggested: 25000, tiers: [...PRICE_TIERS] }],
    sends: [{ bookingUid: "uid_send", name: "Test Two", phone: "9999900002", why: "Her WhatsApp window is shut: send her plan from your phone.", planUrl: "https://example.com/r/made-up", price: 25000 }],
    reports: [{ name: "Test Three", why: "No date on report." }],
    unsavedReports: [{ name: "Test One", phone: PHONE, mediaId: "123456", count: 2 }],
    unmarked: ["uid_u"],
    askNow: ["uid_n"],
  });
  assert.ok(!JSON.stringify(data).includes("SECRET"));
});

test("a plan to send by hand keeps her number when no list of the feed carries her booking", () => {
  const hold: RoadmapHold = { bookingUid: "uid_old", phoneKey: "k", callAt: 1, kind: "waiting", reason: "by_hand", suggested: null, price: 25000, url: "https://example.com/r/made-up" };
  const sends = (phone: string) => (openCards({ asks: [sendAskOf(hold, "Test Two", phone)] }) as { sends: unknown }).sends;
  const row = { bookingUid: "uid_old", name: "Test Two", why: "Her price is ₹25,000: her plan is ready for you to send." };
  assert.deepEqual(sends("9999900002"), [{ ...row, phone: "9999900002", planUrl: "https://example.com/r/made-up", price: 25000 }]);
  assert.deepEqual(sends(""), [{ ...row, phone: "", planUrl: "https://example.com/r/made-up", price: 25000 }]);
});

test("an empty feed gives empty lists", () => {
  assert.deepEqual(openCards({}), { asOf: "", sales: [], notInMeta: [], prices: [], sends: [], reports: [], unsavedReports: [], unmarked: [], askNow: [] });
  assert.deepEqual(herStory({}), { events: [], more: 0 });
});

test("her_story asks by booking, by phone or both, and by nothing is refused", () => {
  assert.deepEqual(go("her_story", { uid: "uid_test_1", phone: "+919999900001" }), { route: "crm/timeline", method: "GET", query: { uid: "uid_test_1", phone: PHONE } });
  assert.deepEqual(go("her_story", { phone: PHONE }).query, { phone: PHONE });
  assert.equal(refused("her_story", {}), "uid_or_phone_required");
});

test("her_story has no message words, no quiz answers and no call summary", () => {
  const data = herStory({
    events: [
      { at: "2026-12-01T06:00:00.000Z", kind: "quiz", title: "What she told us before the call", body: "SECRET-QUIZ" },
      { at: "2026-12-01T06:00:00.000Z", kind: "booked", title: "Call booked", meta: { status: "accepted" } },
      { at: "2026-12-02T06:00:00.000Z", kind: "message_in", title: "She wrote", body: "SECRET-CHAT" },
      { at: "2026-12-03T06:00:00.000Z", kind: "call", title: "Call happened", body: "SECRET-SUMMARY", meta: { pitched: "25000", missed: "3/10", other: "SECRET-META" } },
      { at: "", kind: "payment", title: "Paid ₹25000", meta: { amount: "25000" } },
    ],
  });
  assert.deepEqual(data, {
    events: [
      { at: "2026-12-01T06:00:00.000Z", kind: "booked", title: "Call booked", meta: { status: "accepted" } },
      { at: "2026-12-02T06:00:00.000Z", kind: "message_in", title: "She wrote" },
      { at: "2026-12-03T06:00:00.000Z", kind: "call", title: "Call happened", meta: { pitched: "25000", missed: "3/10" } },
      { at: "", kind: "payment", title: "Paid ₹25000", meta: { amount: "25000" } },
    ],
    more: 0,
  });
});

test("call_reviews: what was missed, the price, the words, and the totals", () => {
  const check = (passed: boolean) => ({ passed, evidence: "SECRET-EVIDENCE" });
  const call = (o: Args) => ({ attended: true, pricePitched: 25000, discountOffered: false, objection: "", excuse: "", summary: "SECRET-SUMMARY", scorecard: null, occurredAt: "", ...o });
  const data = callReviews({
    generatedAt: "2026-12-20T06:00:00.000Z",
    warnings: ["2 test bookings hidden."],
    records: [
      { bookingUid: "uid_a", stage: "pitched", sessionStart: "2026-12-01T06:00:00.000Z", call: call({ objection: "Husband not asked", excuse: "Will think", scorecard: { total_held: check(false), range_tested: check(true), made_up: check(false) } }) },
      { bookingUid: "uid_b", stage: "no_show", sessionStart: "2026-12-05T06:00:00.000Z", call: call({ attended: false, pricePitched: null }) },
      { bookingUid: "uid_c", stage: "nurture", sessionStart: "2026-11-05T06:00:00.000Z", call: call({ attended: false, pricePitched: 20000, discountOffered: true }) },
      { bookingUid: "uid_d", stage: "booked", sessionStart: "2026-12-25T06:00:00.000Z", call: null },
    ],
  });
  const seen = JSON.parse(JSON.stringify(data));
  assert.deepEqual(Object.keys(seen.labels), [...SCORECARD_KEYS]);
  assert.equal(seen.unavailable, false);
  assert.deepEqual(seen.calls, [
    { uid: "uid_b", date: "2026-12-05T06:00:00.000Z", came: false, scored: 0, missed: [], pitched: null, discounted: false, blocker: "", sheSaid: "", outcome: "no_show" },
    { uid: "uid_a", date: "2026-12-01T06:00:00.000Z", came: true, scored: 2, missed: ["total_held"], pitched: 25000, discounted: false, blocker: "Husband not asked", sheSaid: "Will think", outcome: "pitched" },
    { uid: "uid_c", date: "2026-11-05T06:00:00.000Z", came: null, scored: 0, missed: [], pitched: 20000, discounted: true, blocker: "", sheSaid: "", outcome: "nurture" },
  ]);
  assert.deepEqual(seen.practice, {
    scoredCalls: 1, avgMissed: 1,
    checks: [
      { key: "total_held", label: "The total never went down", missed: 1, total: 1 },
      { key: "range_tested", label: "Asked what she had tried and why it stopped", missed: 0, total: 1 },
    ],
    pitched: { calls: 2, avgPrice: 22500, discounted: 1 },
  });
  assert.ok(!JSON.stringify(data).includes("SECRET"));
  assert.equal((callReviews({ records: [], warnings: ["pipeline unavailable: timeout"] }) as { unavailable: boolean }).unavailable, true);
});

test("the biggest answers stay well under the connection's limit", () => {
  const long = "x".repeat(5000);
  const events = Array.from({ length: 3000 }, () => ({ at: ago(1), kind: "message_in", title: "She wrote", body: long }));
  const story = herStory({ events }) as { events: unknown[]; more: number };
  assert.equal(story.events.length, MAX_EVENTS);
  assert.equal(story.more, 3000 - MAX_EVENTS);
  assert.ok(JSON.stringify(story).length < 140_000);
  const scorecard = Object.fromEntries(SCORECARD_KEYS.map((k) => [k, { passed: false, evidence: long }]));
  const records = Array.from({ length: 1000 }, (_, i) => ({ bookingUid: `uid_made_up_booking_${i}`, stage: "pitched", call: { attended: true, occurredAt: ago(i), objection: "Husband not asked", excuse: "Will think", scorecard } }));
  const reviews = callReviews({ records }) as { calls: unknown[] };
  assert.equal(reviews.calls.length, MAX_CALLS);
  assert.ok(JSON.stringify(reviews).length < 140_000, String(JSON.stringify(reviews).length));
});

test("every hint is one plain sentence or two", () => {
  for (const [error, hint] of Object.entries(CALL_HINTS)) assert.ok(hint.length > 10 && hint.length < 140, error);
});

test("the call fee tools post what the buttons on /admin post, and the route reads it", () => {
  assert.deepEqual(go("list_call_fees", {}), { route: "call-fee", method: "GET" });
  const taps: [string, Args, FeeTap][] = [
    ...(["he_missed", "extend", "refunded"] as const).map((action): [string, Args, FeeTap] => ["call_fee_action", { action, orderId: "fee_test_1" }, { action, orderId: "fee_test_1" }]),
    ["call_fee_action", { action: "ack", table: "booking", id: "uid_test_1", kind: "fee_not_paid" }, { action: "ack", table: "booking", id: "uid_test_1", kind: "fee_not_paid" }],
    ["waive_call_fee", { leadId: "dq_1766900000000_aaaaaa" }, { action: "waive", leadId: "dq_1766900000000_aaaaaa" }],
  ];
  for (const [name, args, body] of taps) {
    assert.deepEqual(go(name, args), { route: "call-fee", method: "POST", body });
    assert.deepEqual(parseFeeTap(body), body);
  }
});

test("a call fee tap with a part missing is refused with words, and a waive is only waive_call_fee", () => {
  for (const args of [{ action: "refunded" }, { action: "ack", id: "uid_test_1" }, { action: "ack", table: "fee", id: "fee_test_1" }]) {
    assert.equal(refused("call_fee_action", args), "bad_request");
  }
  assert.equal(refused("waive_call_fee", { leadId: "a b" }), "bad_request");
  assert.notEqual(problemWith(tool("call_fee_action").input, { action: "waive", leadId: "dq_1766900000000_aaaaaa" }), null);
  // The route's own words reach him: no hint here stands in front of them.
  for (const code of [...Object.keys(FEE_TAP_REFUSALS), "fees_not_read"]) assert.ok(!Object.hasOwn(CALL_HINTS, code), code);
  assert.match(tool("call_fee_action").description, /Moves no money/);
});
