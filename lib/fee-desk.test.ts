/**
 * lib/fee-desk.ts: what his desk says about the call fee and what each button
 * does, on the real store and a real SQLite. Fake women only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { CALL_FEE, CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { DAY_MS, FEE_CARD_KINDS, FEE_VALID_MS, HOUR_MS, MINUTE_MS, type FeeCardKind } from "./call-fee.ts";
import {
  actOnFee, bookFee, cancelFee, feeLiveSince, feePhoneKey, markNoTime, moveFee, readFees, readLive, recordOrder, settlePaid, waiveFee,
} from "./call-fee-store.ts";
import { unsurePicks } from "./call-pick.ts";
import {
  FEE_TAP_REFUSALS, FEES_NOT_READ, doFeeTap, feeDesk, parseFeeTap, phoneOfLead, readDeskFees, withCallFee,
  type FeeDesk, type FeeDeskCard, type FeePerson, type FeeTap,
} from "./fee-desk.ts";
import { STAGE_ORDER } from "./crm-stage.ts";
import { brokenDb, testDb, type TestDb } from "./test-support/d1.ts";

const LEAD = "dq_1766900000000_aaaaaa";
const OTHER = "dq_1766900000001_bbbbbb";
const PHONE = "9000000001";
const NOW = Date.parse("2026-12-30T06:00:00Z");
const ORDER = `fee_${LEAD}_${NOW}`;
const ROWS: FeePerson[] = [
  { leadId: LEAD, name: "Test Woman", phone: PHONE },
  { leadId: OTHER, name: "Other Test", phone: "9000000002" },
];

const her = async () => ({ leadId: LEAD, phoneKey: await feePhoneKey(PHONE) });
const desk = async (t: TestDb, now = NOW, rows = ROWS): Promise<FeeDesk> =>
  feeDesk({ ...(await readLive(t.db, now)), unsure: await unsurePicks(t.db, now) }, { rows: () => rows, keyOf: (p) => feePhoneKey(p), now });
const only = async (t: TestDb, now = NOW): Promise<FeeDeskCard> => {
  const { cards } = await desk(t, now);
  assert.equal(cards.length, 1, `one card, got ${cards.map((c) => c.kind).join() || "none"}`);
  return cards[0];
};
const labels = (c: FeeDeskCard) => c.buttons.map((b) => b.label);
const press = (t: TestDb, c: FeeDeskCard, label: string, now = NOW) => {
  const b = c.buttons.find((x) => x.label === label);
  assert.ok(b, `${c.kind} has no button "${label}"`);
  // What the page sends is what the route reads.
  const tap = parseFeeTap(JSON.parse(JSON.stringify(b.body)));
  assert.ok(tap, `${c.kind}: the route does not read what "${label}" sends`);
  return doFeeTap(t.db, tap, { phoneOf: async () => PHONE, now });
};

async function paid(n = 0, at = NOW): Promise<TestDb> {
  const t = await testDb();
  await pay(t, n, at);
  return t;
}
async function pay(t: TestDb, n = 0, at = NOW) {
  const orderId = `fee_${LEAD}_${NOW + n}`;
  await recordOrder(t.db, { orderId, ...(await her()), amount: CALL_FEE, now: at });
  await settlePaid(t.db, { orderId, amount: CALL_FEE, paidAt: at, now: at });
}
const book = async (t: TestDb, uid: string, startMs: number, now = NOW) => bookFee(t.db, { uid, ...(await her()), startMs, now });

/** One woman in each case, and the moment his card shows. */
const CASES: Record<FeeCardKind, () => Promise<{ t: TestDb; now: number }>> = {
  booking_unsure: async () => {
    const t = await paid();
    await unsurePicks(t.db, NOW);
    t.sqlite.exec(`INSERT INTO call_picks (lead_id, order_id, slot, details, state, picked_at, asked_at, looked_at)
      VALUES ('${LEAD}', '${ORDER}', '${new Date(NOW + 30 * HOUR_MS).toISOString()}', '{}', 'asked', ${NOW}, ${NOW}, ${NOW})`);
    return { t, now: NOW + MINUTE_MS };
  },
  paid_twice: async () => {
    const t = await paid();
    await pay(t, 1);
    return { t, now: NOW };
  },
  no_time_suits: async () => {
    const t = await paid();
    await markNoTime(t.db, { ...(await her()), now: NOW });
    return { t, now: NOW };
  },
  refund_offer: async () => {
    const t = await paid();
    await book(t, "bk_1", NOW + DAY_MS);
    await cancelFee(t.db, { uid: "bk_1", by: "him", now: NOW });
    return { t, now: NOW };
  },
  expired: async () => ({ t: await paid(), now: NOW + FEE_VALID_MS + HOUR_MS }),
  paid_no_time: async () => ({ t: await paid(), now: NOW + 40 * MINUTE_MS }),
  late_cancel: async () => {
    const t = await paid();
    await book(t, "bk_1", NOW + 2 * HOUR_MS);
    await cancelFee(t.db, { uid: "bk_1", by: "her", now: NOW });
    return { t, now: NOW };
  },
  moved_twice: async () => {
    const t = await paid();
    await book(t, "bk_1", NOW + DAY_MS);
    for (const n of [1, 2]) await moveFee(t.db, { ...(await her()), fromUid: `bk_${n}`, uid: `bk_${n + 1}`, startMs: NOW + (n + 1) * DAY_MS, now: NOW });
    return { t, now: NOW };
  },
  fee_not_paid: async () => {
    const t = await testDb();
    await book(t, "bk_1", NOW + DAY_MS);
    return { t, now: NOW };
  },
};

// ── The cards ───────────────────────────────────────────────────────────────

const WANT: Record<FeeCardKind, { title: string; buttons: string[]; wa: boolean; refund: boolean }> = {
  booking_unsure: { title: "Paid, booking not confirmed", buttons: ["Done"], wa: true, refund: false },
  paid_twice: { title: `Paid twice, refund ${CALL_FEE_TEXT}`, buttons: ["I refunded it"], wa: false, refund: true },
  no_time_suits: { title: "No open time suits her", buttons: ["I refunded it", "Done (I added a time)"], wa: true, refund: true },
  refund_offer: { title: `Refund ${CALL_FEE_TEXT}`, buttons: ["I refunded it", "Keep it for a new time"], wa: false, refund: true },
  expired: { title: "30 days without a call", buttons: ["Give 30 more days", "I refunded it"], wa: false, refund: true },
  paid_no_time: { title: "Paid, no time picked", buttons: ["Done"], wa: true, refund: false },
  late_cancel: { title: "Cancelled late, fee used", buttons: ["It was me", "Let her book without the fee", "Done"], wa: false, refund: false },
  moved_twice: { title: "Moved her call a second time", buttons: ["Done"], wa: false, refund: false },
  fee_not_paid: { title: "Fee not paid", buttons: ["Let her book without the fee", "Done"], wa: false, refund: false },
};

for (const kind of FEE_CARD_KINDS) {
  test(`${kind}: one card with her name, one line and its buttons`, async () => {
    const { t, now } = await CASES[kind]();
    const c = await only(t, now);
    const want = WANT[kind];
    assert.deepEqual([c.kind, c.title, labels(c)], [kind, want.title, want.buttons]);
    assert.deepEqual([c.name, c.phone, c.leadId], ["Test Woman", PHONE, LEAD]);
    assert.equal(c.wa, want.wa ? `https://wa.me/91${PHONE}` : "");
    assert.ok(c.why.length > 10 && c.why.length < 160, c.why);
    assert.equal(c.note.includes("Cashfree"), want.refund, c.note);
    if (want.refund) assert.ok(c.note.includes(c.orderId) && /^fee_/.test(c.orderId), "the order he looks up in Cashfree");
    assert.doesNotMatch(`${c.title} ${c.why} ${c.note}`, /[—–“”‘’]/);
    assert.ok(Number.isFinite(Date.parse(c.at)));
  });

  test(`${kind}: every button does its work, and the card is gone`, async () => {
    for (const { label } of (await only(...Object.values(await CASES[kind]()) as [TestDb, number])).buttons) {
      const { t, now } = await CASES[kind]();
      assert.deepEqual(await press(t, await only(t, now), label, now), { ok: true }, label);
      const after = (await desk(t, now)).cards.map((c) => c.kind);
      // "It was me" gives the fee back, and his next question is the refund.
      assert.deepEqual(after, label === "It was me" ? ["refund_offer"] : [], label);
    }
  });
}

test("the button changes the fee it is about, and the refund is only written down", async () => {
  const twice = await CASES.paid_twice();
  await press(twice.t, await only(twice.t), "I refunded it");
  assert.deepEqual(twice.t.rows("SELECT status FROM call_fees ORDER BY order_id").map((r) => r.status), ["paid", "refunded"]);

  const old = await CASES.expired();
  await press(old.t, await only(old.t, old.now), "Give 30 more days", old.now);
  assert.equal(old.t.rows("SELECT valid_until FROM call_fees")[0].valid_until, old.now + FEE_VALID_MS);

  const late = await CASES.late_cancel();
  await press(late.t, await only(late.t), "Let her book without the fee");
  assert.deepEqual(late.t.rows("SELECT status, amount FROM call_fees ORDER BY status").map((r) => [r.status, r.amount]), [["used", CALL_FEE], ["waived", 0]]);

  const direct = await CASES.fee_not_paid();
  await press(direct.t, await only(direct.t), "Let her book without the fee");
  assert.equal(direct.t.rows("SELECT kind FROM call_fee_bookings")[0].kind, "waived");
});

test("a fee he waived has nothing to refund", async () => {
  const t = await testDb();
  await waiveFee(t.db, { ...(await her()), now: NOW });
  const old = await only(t, NOW + FEE_VALID_MS + HOUR_MS);
  assert.deepEqual([old.kind, labels(old), old.note], ["expired", ["Give 30 more days", "Done"], ""]);
  await markNoTime(t.db, { ...(await her()), now: NOW });
  const none = await only(t);
  assert.deepEqual([none.kind, labels(none), none.note], ["no_time_suits", ["Done (I added a time)"], ""]);
  assert.doesNotMatch(none.why + old.why, /₹|paid/);
});

test("a second cancel on one fee is not called late", async () => {
  const t = await paid();
  for (const n of [1, 2]) {
    await book(t, `bk_${n}`, NOW + 3 * DAY_MS);
    await cancelFee(t.db, { uid: `bk_${n}`, by: "her", now: NOW });
  }
  const c = await only(t);
  assert.deepEqual([c.kind, c.title], ["late_cancel", "Cancelled again, fee used"]);
  assert.doesNotMatch(c.why, /12 hours/);
});

test("the oldest card comes first, one for each case", async () => {
  const t = await paid();
  await bookFee(t.db, { uid: "bk_9", leadId: OTHER, phoneKey: "", startMs: NOW + DAY_MS, now: NOW - HOUR_MS });
  assert.deepEqual((await desk(t, NOW + HOUR_MS)).cards.map((c) => [c.kind, c.name]), [["fee_not_paid", "Other Test"], ["paid_no_time", "Test Woman"]]);
});

// ── Who she is ──────────────────────────────────────────────────────────────

test("her name is from her newest row with one, by lead id, else by phone", async () => {
  const { t } = await CASES.no_time_suits();
  const name = async (rows: FeePerson[]) => {
    const { cards } = await desk(t, NOW, rows);
    return [cards[0].name, cards[0].phone, cards[0].leadId];
  };
  assert.deepEqual(await name([{ leadId: LEAD, name: "Old Name", phone: "" }, ...ROWS]), ["Test Woman", PHONE, LEAD]);
  assert.deepEqual(await name([...ROWS, { leadId: LEAD, name: "", phone: "" }]), ["Test Woman", PHONE, LEAD]);
  // Another quiz on the same phone, and no row with the lead id of the fee.
  assert.deepEqual(await name([{ leadId: OTHER, name: "Test Woman", phone: `+91 ${PHONE}` }]), ["Test Woman", PHONE, LEAD]);
  assert.deepEqual(await name([]), ["", "", LEAD]);
});

test("a booking with no lead id is found by her phone, and can only be waived when a lead id is known", async () => {
  const t = await testDb();
  await bookFee(t.db, { uid: "bk_1", leadId: "", phoneKey: await feePhoneKey(PHONE), startMs: NOW + DAY_MS, now: NOW });
  const [known] = (await desk(t)).cards;
  assert.deepEqual([known.name, known.leadId, labels(known)], ["Test Woman", LEAD, ["Let her book without the fee", "Done"]]);
  const [unknown] = (await desk(t, NOW, [])).cards;
  assert.deepEqual([unknown.name, unknown.leadId, labels(unknown)], ["", "", ["Done"]]);
});

test("no card, no look at the rows", async () => {
  const t = await testDb();
  await book(t, "bk_1", NOW - HOUR_MS);
  const none = await feeDesk(await readLive(t.db, NOW), {
    rows: () => assert.fail("the rows were read"), keyOf: () => assert.fail("a phone was hashed"), now: NOW,
  });
  assert.deepEqual(none.cards, []);
});

// ── The fee on a call ───────────────────────────────────────────────────────

test("each call says paid, waived, not paid or booked before the fee", async () => {
  const say = async (t: TestDb, uid: string) => (await desk(t)).calls.find((c) => c.bookingUid === uid)?.text;
  const at = NOW + DAY_MS;

  const p = await paid();
  await book(p, "bk_1", at);
  assert.equal(await say(p, "bk_1"), `Call fee: paid ${CALL_FEE_TEXT}`);

  const w = await testDb();
  await waiveFee(w.db, { ...(await her()), now: NOW });
  await book(w, "bk_1", at);
  assert.equal(await say(w, "bk_1"), "Call fee: waived by you");

  const n = await testDb();
  await book(n, "bk_1", at);
  assert.equal(await say(n, "bk_1"), "Call fee: not paid");

  const b = await testDb();
  await moveFee(b.db, { ...(await her()), fromUid: "bk_old", uid: "bk_1", startMs: at, now: NOW });
  assert.equal(await say(b, "bk_1"), "Call fee: none, she booked before it started");
});

test("he can say he missed a call only once it is over and its fee is spent", async () => {
  const t = await paid();
  await book(t, "bk_1", NOW + HOUR_MS);
  const missed = async (now: number) => (await desk(t, now)).calls.find((c) => c.bookingUid === "bk_1")?.missedOrderId;
  assert.equal(await missed(NOW), undefined, "before the call");
  assert.equal(await missed(NOW + HOUR_MS + 30 * MINUTE_MS), undefined, "during the call");
  const over = NOW + 3 * HOUR_MS;
  assert.equal(await missed(over), ORDER);
  assert.deepEqual(await doFeeTap(t.db, { action: "he_missed", orderId: ORDER }, { phoneOf: async () => PHONE, now: over }), { ok: true });
  assert.equal(await missed(over), undefined, "the fee is free again");
  assert.equal((await only(t, over)).why, "You missed or cancelled her call. Her fee is still good for a new time.");

  const free = await testDb();
  await book(free, "bk_1", NOW - 2 * HOUR_MS, NOW - DAY_MS);
  assert.equal((await desk(free)).calls[0].missedOrderId, undefined, "a call with no fee");
});

// ── His taps ────────────────────────────────────────────────────────────────

test("only the agreed bodies are read", () => {
  const good: FeeTap[] = [
    { action: "waive", leadId: LEAD },
    { action: "he_missed", orderId: ORDER }, { action: "extend", orderId: ORDER }, { action: "refunded", orderId: `waive_${LEAD}_${NOW}` },
    { action: "ack", table: "fee", id: ORDER, kind: "paid_no_time" }, { action: "ack", table: "booking", id: "bk_1", kind: "fee_not_paid" },
  ];
  for (const g of good) assert.deepEqual(parseFeeTap({ ...g, extra: 1 }), g);
  for (const bad of [
    null, [], "waive", {}, { action: "waive" }, { action: "waive", leadId: "a b" }, { action: "waive", leadId: 7 }, { action: "extend" },
    { action: "extend", orderId: "" }, { action: "extend", orderId: "x".repeat(200) }, { action: "delete", orderId: ORDER },
    { action: "ack", table: "payments", id: ORDER, kind: "expired" }, { action: "ack", table: "fee", id: ORDER, kind: "made_up" },
    { action: "ack", table: "fee", id: "", kind: "expired" },
  ]) assert.equal(parseFeeTap(bad), null, JSON.stringify(bad));
});

test("a woman he chooses may book without the fee, once", async () => {
  const t = await testDb();
  const tap = (phoneOf: (id: string) => Promise<string | null>) => doFeeTap(t.db, { action: "waive", leadId: LEAD }, { phoneOf, now: NOW });
  assert.deepEqual(await tap(async () => null), { ok: false, error: "lead_not_found" });
  assert.deepEqual(await tap(async () => { throw new Error("no sheet"); }), { ok: false, error: "sheet_not_read" });
  assert.deepEqual(await readFees(t.db, await her()), [], "nothing was saved");

  assert.deepEqual(await tap(async () => `+91 ${PHONE}`), { ok: true });
  const [fee, ...rest] = await readFees(t.db, { leadId: OTHER, phoneKey: await feePhoneKey(PHONE) });
  assert.deepEqual([rest.length, fee.status, fee.amount], [0, "waived", 0], "it counts on her phone too");
  assert.deepEqual(await tap(async () => PHONE), { ok: false, error: "has_fee" });
});

test("her phone for a waive is the newest one on her rows", () => {
  const rows = [{ leadId: LEAD, name: "", phone: "9000000009" }, ...ROWS, { leadId: LEAD, name: "", phone: "" }];
  assert.equal(phoneOfLead(rows, LEAD), PHONE);
  assert.equal(phoneOfLead([{ leadId: LEAD, name: "", phone: "" }], LEAD), "");
  assert.equal(phoneOfLead(rows, "dq_nobody"), null);
});

test("a tap that no longer fits, or a database that is down, says so in plain words", async () => {
  const t = await paid();
  const deps = { phoneOf: async () => PHONE, now: NOW };
  const taps: FeeTap[] = [
    { action: "he_missed", orderId: ORDER }, { action: "refunded", orderId: "fee_nobody_1766900000000" }, { action: "extend", orderId: "nobody" },
    { action: "ack", table: "booking", id: "nobody", kind: "fee_not_paid" },
  ];
  for (const tap of taps) assert.deepEqual(await doFeeTap(t.db, tap, deps), { ok: false, error: "not_applied" }, tap.action);
  for (const tap of [...taps, { action: "waive", leadId: LEAD } as const]) {
    assert.deepEqual(await doFeeTap(brokenDb(), tap, deps), { ok: false, error: "fee_not_saved" }, tap.action);
  }
  for (const [code, r] of Object.entries(FEE_TAP_REFUSALS)) {
    assert.ok(r.status >= 400 && r.hint.length > 15 && !r.hint.includes(code), code);
  }
  assert.ok(FEES_NOT_READ.includes(CALL_FEE_TEXT));
});

test("actOnFee and the desk agree: a refund he wrote down opens nothing", async () => {
  const t = await paid();
  assert.equal(await actOnFee(t.db, { orderId: ORDER, action: "refunded", now: NOW }), true);
  assert.deepEqual(await desk(t, NOW + HOUR_MS), { cards: [], calls: [] });
});

test("a booking nobody can confirm: no card in the first half minute, other words once it is not in Cal.com, none once it is booked", async () => {
  const { t } = await CASES.booking_unsure();
  assert.deepEqual((await desk(t, NOW + 29_000)).cards, []);
  assert.match((await only(t, NOW + 30_000)).why, /^She paid ₹\d+\. Cal\.com has not confirmed her time, tomorrow at 5:30 pm\. She expects it on WhatsApp\./);
  t.sqlite.exec("UPDATE call_picks SET state = 'not_made'");
  assert.match((await only(t, NOW + HOUR_MS)).why, /is not in Cal\.com\. Her page shows the calendar again\. Ask her to pick a time\.$/);
  await book(t, "bk_1", NOW + DAY_MS);
  assert.deepEqual((await desk(t, NOW + HOUR_MS)).cards, []);
});

// ── The feed ────────────────────────────────────────────────────────────────

test("her card carries the fee of its own call, and a call booked before the fee says so", async () => {
  const t = await paid();
  await book(t, "bk_1", NOW + DAY_MS);
  assert.equal((await readDeskFees(t.db, NOW))?.since, 0, "reading does not start the fee");
  await feeLiveSince(t.db, NOW);
  const fees = await readDeskFees(t.db, NOW);
  assert.ok(fees);
  const calls = new Map((await feeDesk(fees, { rows: () => [], keyOf: feePhoneKey, now: NOW })).calls.map((c) => [c.bookingUid, c]));
  const fee = (bookingUid: string, bookedAt: number, stage = "booked") =>
    withCallFee({ bookingUid, stage, name: "Test Woman" }, { calls, since: fees.since, bookedAt: new Date(bookedAt).toISOString() }).fee;
  assert.deepEqual(fee("bk_1", NOW), { kind: "paid", text: `Call fee: paid ${CALL_FEE_TEXT}` });
  assert.deepEqual(fee("bk_old", NOW - DAY_MS), { kind: "before", text: "Call fee: none, she booked before it started" });
  // A booking the records have not decided yet, a call that is over, a woman with no booking.
  for (const none of [fee("bk_new", NOW + 1), fee("bk_old", NOW - DAY_MS, "attended"), fee("", NOW - DAY_MS)]) assert.equal(none, undefined);
});

test("after he says he missed her call, nothing asks him whether she joined", async () => {
  const t = await paid();
  await book(t, "bk_1", NOW + HOUR_MS);
  const over = NOW + 3 * HOUR_MS;
  const ask = { id: "mark_call", kind: "mark_call" };
  const chat = { id: "replied", kind: "message" };
  const card = { bookingUid: "bk_1", stage: "booked", primary: ask, secondary: [ask, chat], status: { tone: "progress", label: "Mark the call" }, reason: "Mark whether she joined the call", itemKey: "mark_call@x", dueSince: "x" };
  const now = async () => {
    const calls = new Map((await desk(t, over)).calls.map((c) => [c.bookingUid, c]));
    return withCallFee(card, { calls, since: NOW, bookedAt: new Date(NOW).toISOString() });
  };
  assert.deepEqual([(await now()).primary, (await now()).fee?.missedOrderId], [ask, ORDER]);
  await doFeeTap(t.db, { action: "he_missed", orderId: ORDER }, { phoneOf: async () => PHONE, now: over });
  const after = await now();
  assert.deepEqual([after.primary, after.secondary, after.fee], [null, [chat], { kind: "paid", text: `Call fee: paid ${CALL_FEE_TEXT}. You missed this call.`, missed: true }]);
  assert.deepEqual([after.status.label, after.itemKey, after.dueSince], ["You missed this call", "", null]);
  // It stays so when the same fee pays for her next call.
  await book(t, "bk_2", NOW + DAY_MS, over);
  assert.equal((await now()).primary, null);
  assert.equal((await desk(t, over)).calls.find((c) => c.bookingUid === "bk_2")?.missed, undefined);
});

test("'I missed this call' is not on the card of a woman who joined", async () => {
  const t = await paid();
  await book(t, "bk_1", NOW + HOUR_MS);
  const calls = new Map((await desk(t, NOW + 3 * HOUR_MS)).calls.map((c) => [c.bookingUid, c]));
  const order = (stage: string) => withCallFee({ bookingUid: "bk_1", stage }, { calls, since: 0, bookedAt: "" }).fee?.missedOrderId;
  assert.deepEqual(STAGE_ORDER.filter((s) => !order(s)).sort(), ["attended", "lost", "pitched", "won"]);
});

test("with no fee on record a card is the very same card, and there is nothing to show", async () => {
  const t = await testDb();
  const fees = await readDeskFees(t.db, NOW);
  assert.deepEqual(fees, { fees: [], bookings: [], since: 0, unsure: new Map() });
  assert.deepEqual(await desk(t), { cards: [], calls: [] });
  const cards = [{ key: "a", bookingUid: "bk_1", stage: "booked" }, { key: "b", bookingUid: "", stage: "lead" }];
  cards.forEach((c) => assert.equal(withCallFee(c, { calls: new Map(), since: 0, bookedAt: new Date(NOW).toISOString() }), c));
});

test("fees that cannot be read are null, never an error", async () => {
  assert.equal(await readDeskFees(brokenDb(), NOW), null);
  assert.equal(await readDeskFees(null, NOW), null);
});
