/**
 * lib/call-fee-store.ts: the call fee in D1, on a real SQLite. Fake ids only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CALL_FEE } from "../app/lib/pricing.ts";
import { DAY_MS, FEE_VALID_MS, HOUR_MS, MINUTE_MS, feeCards, feePosition } from "./call-fee.ts";
import {
  CALL_FEE_DDL, ackCard, actOnFee, bookFee, cancelFee, claimNudge, markNoTime, moveFee, openOrder, readFees, readSchedule,
  feeLiveSince, readLive, readPayers, recordOrder, releaseNudge, settlePaid, takeOrdersToCheck, unseenBookings, waiveFee,
} from "./call-fee-store.ts";
import { brokenDb, testDb } from "./test-support/d1.ts";

const LEAD = "dq_1766900000000_aaaaaa";
const OTHER = "dq_1766900000001_bbbbbb";
const NOW = Date.parse("2026-12-30T06:00:00Z");
const PK = "phone-key-1";
const order = (n = 0, lead = LEAD) => `fee_${lead}_${NOW + n}`;
const her = { leadId: LEAD, phoneKey: PK };

async function paid(n = 0) {
  const t = await testDb();
  await recordOrder(t.db, { orderId: order(n), ...her, amount: CALL_FEE, now: NOW });
  assert.equal(await settlePaid(t.db, { orderId: order(n), amount: CALL_FEE, paidAt: NOW, now: NOW }), "paid");
  return t;
}
const pos = async (t: Awaited<ReturnType<typeof testDb>>, now = NOW, who = her) => feePosition(await readFees(t.db, who), now).kind;

test("the table in code is the table in the migration", () => {
  const sql = readFileSync(new URL("../migrations/0038_call_fees.sql", import.meta.url), "utf8");
  const flat = (s: string) => s.replace(/--.*$/gm, "").replace(/\s+/g, " ").replace(/\s*;\s*/g, ";").trim();
  assert.equal(flat(sql), flat(CALL_FEE_DDL.map((s) => `${s};`).join("\n")));
});

test("the page and the webhook both report one payment: one fee, and the second changes nothing", async () => {
  const t = await paid();
  assert.equal(await settlePaid(t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW + 5, now: NOW + 5 }), "already");
  const [row, ...rest] = await readFees(t.db, her);
  assert.equal(rest.length, 0);
  assert.deepEqual([row.status, row.paid_at, row.valid_until], ["paid", NOW, NOW + FEE_VALID_MS]);
});

test("an order the database never saw is still counted, from its own id", async () => {
  const t = await testDb();
  assert.equal(await settlePaid(t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW, phoneKey: PK }), "paid");
  assert.equal(await pos(t), "open");
});

test("a wrong amount or an id that is not a call fee is never counted", async () => {
  const t = await testDb();
  assert.equal(await settlePaid(t.db, { orderId: order(), amount: 1, paidAt: NOW, now: NOW }), "wrong_amount");
  assert.equal(await settlePaid(t.db, { orderId: `prog_${LEAD}_${NOW}`, amount: CALL_FEE, paidAt: NOW, now: NOW }), "not_a_fee");
  assert.equal(await pos(t), "none");
});

test("paid twice: one fee counts, the other is the extra one, even when both are settled at once", async () => {
  const t = await testDb();
  for (const n of [0, 1]) await recordOrder(t.db, { orderId: order(n), ...her, amount: CALL_FEE, now: NOW });
  const got = await Promise.all([0, 1].map((n) => settlePaid(t.db, { orderId: order(n), amount: CALL_FEE, paidAt: NOW, now: NOW })));
  assert.deepEqual([...got].sort(), ["extra", "paid"]);
});

test("a new Rs 199 after a used one is a real fee, not an extra", async () => {
  const t = await paid();
  await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + HOUR_MS, now: NOW });
  const later = NOW + 2 * HOUR_MS;
  assert.equal(await settlePaid(t.db, { orderId: order(9), amount: CALL_FEE, paidAt: later, now: later, phoneKey: PK }), "paid");
  assert.equal(await pos(t, later), "open");
});

test("a new quiz on the same phone finds her unused fee; another woman's does not", async () => {
  const t = await paid();
  assert.equal(await pos(t, NOW, { leadId: OTHER, phoneKey: PK }), "open");
  assert.equal(await pos(t, NOW, { leadId: OTHER, phoneKey: "phone-key-2" }), "none");
  assert.equal(feePosition(await readFees(t.db, { leadId: OTHER, phoneKey: "" }), NOW).kind, "none");
});

test("the first booking on a paid fee sends Schedule, a second one on it does not", async () => {
  const t = await paid();
  assert.deepEqual(await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + 3 * DAY_MS, now: NOW }), { schedule: "send", kind: "paid" });
  // The same webhook again: the same answer, and nothing moves.
  assert.deepEqual(await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + 3 * DAY_MS, now: NOW + 5 }), { schedule: "send", kind: "paid" });
  assert.equal(await pos(t), "booked");
  assert.equal(await cancelFee(t.db, { uid: "bk_1", by: "her", now: NOW + HOUR_MS }), "keep");
  assert.equal(await pos(t, NOW + HOUR_MS), "open");
  assert.deepEqual(await bookFee(t.db, { uid: "bk_2", ...her, startMs: NOW + 4 * DAY_MS, now: NOW + HOUR_MS }), { schedule: "no", kind: "paid" });
  assert.equal(await readSchedule(t.db, "bk_1"), "send");
  assert.equal(await readSchedule(t.db, "bk_2"), "no");
  assert.equal(await readSchedule(t.db, "bk_9"), null, "not seen yet");
});

test("a booking with no fee, or on a waived one, sends no Schedule, and the first is marked not paid", async () => {
  const t = await testDb();
  assert.deepEqual(await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + DAY_MS, now: NOW }), { schedule: "no", kind: "none" });
  const w = await testDb();
  await waiveFee(w.db, { ...her, now: NOW });
  assert.equal(await pos(w), "open");
  assert.deepEqual(await bookFee(w.db, { uid: "bk_1", ...her, startMs: NOW + DAY_MS, now: NOW }), { schedule: "no", kind: "waived" });
});

test("he lets her book without the fee after she already booked: that booking is no longer unpaid", async () => {
  const t = await testDb();
  await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + DAY_MS, now: NOW });
  await waiveFee(t.db, { ...her, now: NOW });
  assert.equal(await pos(t), "booked");
  assert.equal(t.rows("SELECT kind FROM call_fee_bookings")[0].kind, "waived");
});

test("paying for a call booked without a fee ties the fee to that call", async () => {
  const t = await testDb();
  await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + DAY_MS, now: NOW });
  await settlePaid(t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW, phoneKey: PK });
  assert.equal(await pos(t), "booked");
  assert.equal(t.rows("SELECT kind FROM call_fee_bookings")[0].kind, "paid");
});

test("an expired fee is his to decide: no booking takes it, and a waiver he gave her is what her booking uses", async () => {
  const t = await paid();
  const late = NOW + FEE_VALID_MS + DAY_MS;
  assert.deepEqual(await bookFee(t.db, { uid: "bk_1", ...her, startMs: late + DAY_MS, now: late }), { schedule: "no", kind: "none" });
  assert.equal(await actOnFee(t.db, { orderId: order(), action: "extend", now: late }), true);
  assert.equal(await pos(t, late), "booked", "more time covers the call she has already booked");
  const w = await paid();
  await waiveFee(w.db, { ...her, now: late });
  assert.deepEqual(await bookFee(w.db, { uid: "bk_1", ...her, startMs: late + DAY_MS, now: late }), { schedule: "no", kind: "waived" });
  assert.equal(await pos(w, late + 2 * DAY_MS), "expired", "the waiver is used, and does not open the calendar again");
});

test("a booking that comes while her payment is not written yet is not decided, so its Schedule is not lost", async () => {
  const t = await testDb();
  await recordOrder(t.db, { orderId: order(), ...her, amount: CALL_FEE, now: NOW });
  const b = { uid: "bk_1", ...her, startMs: NOW + DAY_MS };
  await assert.rejects(bookFee(t.db, { ...b, now: NOW + 10 * MINUTE_MS }));
  assert.equal(await readSchedule(t.db, "bk_1"), null);
  await settlePaid(t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW + 15 * MINUTE_MS });
  assert.deepEqual(await bookFee(t.db, { ...b, now: NOW + 20 * MINUTE_MS }), { schedule: "send", kind: "paid" });
  // An order she left unpaid holds a booking back for an hour, not longer.
  const left = await testDb();
  await recordOrder(left.db, { orderId: order(), ...her, amount: CALL_FEE, now: NOW });
  assert.equal((await bookFee(left.db, { ...b, now: NOW + HOUR_MS })).kind, "none");
});

test("a payment that was counted but not tied to her call is tied when it is reported again", async () => {
  const t = await paid();
  t.sqlite.exec(`INSERT INTO call_fee_bookings (uid, lead_id, phone_key, kind, schedule, start_ms, status, at, updated_at) VALUES ('bk_1', '${LEAD}', '${PK}', 'none', 'no', ${NOW + DAY_MS}, 'booked', ${NOW}, ${NOW})`);
  assert.equal(await settlePaid(t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW }), "already");
  assert.equal(await pos(t), "booked");
  assert.equal(t.rows("SELECT kind FROM call_fee_bookings")[0].kind, "paid");
});

test("she books the new time first and then cancels the old one: the fee goes to the new call", async () => {
  const t = await paid();
  await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + 3 * DAY_MS, now: NOW });
  await bookFee(t.db, { uid: "bk_2", ...her, startMs: NOW + 4 * DAY_MS, now: NOW });
  assert.equal(await cancelFee(t.db, { uid: "bk_1", by: "her", now: NOW }), "keep");
  const [f] = await readFees(t.db, her);
  assert.deepEqual([await pos(t), f.booking_uid, f.bookings], ["booked", "bk_2", 2]);
  assert.equal(t.rows("SELECT kind FROM call_fee_bookings WHERE uid = 'bk_2'")[0].kind, "paid");
});

test("a cancel after the call has started changes nothing", async () => {
  const t = await paid();
  await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + HOUR_MS, now: NOW });
  const over = NOW + 3 * HOUR_MS;
  for (const by of ["him", "her"] as const) assert.equal(await cancelFee(t.db, { uid: "bk_1", by, now: over }), "not_ours");
  const [f] = await readFees(t.db, her);
  assert.deepEqual([await pos(t, over), f.status, f.refund_why], ["none", "paid", null]);
  assert.equal((await readLive(t.db, over)).bookings.length, 1, "he can still say that he missed it");
});

test("moving her call keeps the fee, sends nothing, and the second move is counted once", async () => {
  const t = await paid();
  await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + DAY_MS, now: NOW });
  await moveFee(t.db, { fromUid: "bk_1", uid: "bk_2", ...her, startMs: NOW + 2 * DAY_MS, now: NOW });
  await moveFee(t.db, { fromUid: "bk_1", uid: "bk_2", ...her, startMs: NOW + 2 * DAY_MS, now: NOW + 1 });
  let [f] = await readFees(t.db, her);
  assert.deepEqual([f.booking_uid, f.booking_at, f.moves, f.bookings], ["bk_2", NOW + 2 * DAY_MS, 1, 1]);
  assert.equal(await readSchedule(t.db, "bk_2"), "no");
  await moveFee(t.db, { fromUid: "bk_2", uid: "bk_3", ...her, startMs: NOW + 3 * DAY_MS, now: NOW });
  [f] = await readFees(t.db, her);
  assert.equal(f.moves, 2);
  // The cancel of a uid that was moved away from changes nothing.
  assert.equal(await cancelFee(t.db, { uid: "bk_1", by: "her", now: NOW }), "not_ours");
  assert.equal(await pos(t), "booked");
});

test("a call booked before the fee went live can be moved, and the moved call is not marked unpaid", async () => {
  const t = await testDb();
  await moveFee(t.db, { fromUid: "old_1", uid: "old_2", ...her, startMs: NOW + DAY_MS, now: NOW });
  assert.equal(t.rows("SELECT kind FROM call_fee_bookings")[0].kind, "before");
});

test("a late cancel uses the fee; when he cancels it stays valid and a refund is offered", async () => {
  const late = await paid();
  await bookFee(late.db, { uid: "bk_1", ...her, startMs: NOW + 5 * HOUR_MS, now: NOW });
  assert.equal(await cancelFee(late.db, { uid: "bk_1", by: "her", now: NOW }), "used");
  assert.equal(await cancelFee(late.db, { uid: "bk_1", by: "her", now: NOW }), "not_ours", "a repeat changes nothing");
  assert.equal(await pos(late), "none");
  const his = await paid();
  await bookFee(his.db, { uid: "bk_1", ...her, startMs: NOW + HOUR_MS, now: NOW });
  assert.equal(await cancelFee(his.db, { uid: "bk_1", by: "him", now: NOW }), "keep_and_offer_refund");
  const [f] = await readFees(his.db, her);
  assert.deepEqual([feePosition([f], NOW).kind, f.refund_why, f.bookings], ["open", "he_cancelled", 0]);
});

test("his taps: I missed it, extend, refunded, and hide a card", async () => {
  const t = await paid();
  await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + HOUR_MS, now: NOW });
  const after = NOW + DAY_MS;
  assert.equal(await pos(t, after), "none");
  assert.equal(await actOnFee(t.db, { orderId: order(), action: "he_missed", now: after }), true);
  assert.equal(await pos(t, after), "open");
  assert.equal((await readFees(t.db, her))[0].refund_why, "he_missed");
  const month = after + FEE_VALID_MS;
  assert.equal(await pos(t, month), "expired");
  assert.equal(await actOnFee(t.db, { orderId: order(), action: "extend", now: month }), true);
  assert.equal(await pos(t, month), "open");
  assert.equal(await actOnFee(t.db, { orderId: order(), action: "refunded", now: month }), true);
  assert.equal(await pos(t, month), "none");
  assert.equal(await actOnFee(t.db, { orderId: "fee_unknown_order_1766900000000", action: "extend", now: month }), false);
  assert.equal(await ackCard(t.db, { table: "fee", id: order(), kind: "expired", now: month }), true);
  assert.equal((await readFees(t.db, her))[0].acked, "expired");
});

test("each message is claimed once, and a claim whose send failed is given back", async () => {
  const t = await paid();
  assert.equal(await claimNudge(t.db, order(), 1, NOW), true);
  assert.equal(await claimNudge(t.db, order(), 1, NOW), false);
  await releaseNudge(t.db, order(), 1);
  assert.equal(await claimNudge(t.db, order(), 1, NOW), true);
  await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + DAY_MS, now: NOW });
  assert.equal(await claimNudge(t.db, order(), 2, NOW), false, "she has picked a time");
});

test("an unpaid order under 15 minutes old is used again, with its payment page", async () => {
  const t = await testDb();
  await recordOrder(t.db, { orderId: order(), ...her, amount: CALL_FEE, now: NOW });
  assert.equal(openOrder(await readFees(t.db, her), NOW), null, "no payment page yet");
  await recordOrder(t.db, { orderId: order(), ...her, amount: CALL_FEE, now: NOW, sessionId: "sess" });
  assert.equal(openOrder(await readFees(t.db, her), NOW + 15 * 60_000 - 1)?.order_id, order());
  assert.equal(openOrder(await readFees(t.db, her), NOW + 15 * 60_000), null);
  await settlePaid(t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW });
  assert.equal(openOrder(await readFees(t.db, her), NOW), null);
});

test("she says no time suits her: her fee says so, until she books", async () => {
  const t = await paid();
  assert.equal(await markNoTime(t.db, { ...her, now: NOW }), true);
  assert.equal((await readFees(t.db, her))[0].no_time_at, NOW);
  await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + DAY_MS, now: NOW });
  assert.equal((await readFees(t.db, her))[0].no_time_at, null);
});

test("the same thing happening again on one fee is a new card, though he answered the first", async () => {
  const kinds = async (t: Awaited<ReturnType<typeof testDb>>, now: number) => feeCards(await readFees(t.db, her), [], now).map((c) => c.kind);
  const t = await paid();
  await markNoTime(t.db, { ...her, now: NOW });
  await ackCard(t.db, { table: "fee", id: order(), kind: "no_time_suits", now: NOW });
  assert.deepEqual(await kinds(t, NOW), []);
  await markNoTime(t.db, { ...her, now: NOW + HOUR_MS });
  assert.deepEqual(await kinds(t, NOW + HOUR_MS), ["no_time_suits"]);
  for (const uid of ["bk_1", "bk_2"]) {
    await bookFee(t.db, { uid, ...her, startMs: NOW + DAY_MS, now: NOW });
    await actOnFee(t.db, { orderId: order(), action: "he_missed", now: NOW + 2 * DAY_MS });
    assert.deepEqual(await kinds(t, NOW + 2 * DAY_MS), ["refund_offer"], uid);
    await ackCard(t.db, { table: "fee", id: order(), kind: "refund_offer", now: NOW + 2 * DAY_MS });
    assert.deepEqual(await kinds(t, NOW + 2 * DAY_MS), [], uid);
  }
});

test("a database that is down is an error the caller sees, never an empty answer", async () => {
  await assert.rejects(readFees(brokenDb(), her));
  await assert.rejects(settlePaid(brokenDb(), { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW }));
  await assert.rejects(bookFee(brokenDb(), { uid: "bk_1", ...her, startMs: NOW, now: NOW }));
});

test("what the desk and the timed job read: live fees and unpaid bookings, not finished ones", async () => {
  const t = await paid();
  await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + HOUR_MS, now: NOW });
  await bookFee(t.db, { uid: "bk_x", leadId: OTHER, phoneKey: "k2", startMs: NOW + HOUR_MS, now: NOW });
  const live = await readLive(t.db, NOW);
  assert.deepEqual([live.fees.map((f) => f.order_id), live.bookings.map((b) => b.uid)], [[order()], ["bk_x", "bk_1"].sort()]);
  // A call stays in the list for a week, so he can still say that he missed it.
  const later = await readLive(t.db, NOW + 6 * DAY_MS);
  assert.deepEqual([later.fees.length, later.bookings.length], [0, 2]);
  assert.equal((await readLive(t.db, NOW + 8 * DAY_MS)).bookings.length, 0);
});

test("everyone who ever paid or was let in is known, by lead id and by phone", async () => {
  const t = await paid();
  await recordOrder(t.db, { orderId: order(0, OTHER), leadId: OTHER, phoneKey: "k2", amount: CALL_FEE, now: NOW });
  const w = await readPayers(t.db);
  assert.equal(w.leadIds.has(LEAD) && w.phoneKeys.has(PK), true);
  assert.equal(w.leadIds.has(OTHER) || w.phoneKeys.has("k2"), false, "an unpaid order is not a payer");
});

test("an unpaid order is looked at again later, a few at a time and not on every run", async () => {
  const t = await testDb();
  await recordOrder(t.db, { orderId: order(), ...her, amount: CALL_FEE, now: NOW, sessionId: "s" });
  const M = 60_000;
  assert.deepEqual(await takeOrdersToCheck(t.db, NOW + 4 * M), []);
  assert.deepEqual((await takeOrdersToCheck(t.db, NOW + 6 * M)).map((o) => o.order_id), [order()]);
  assert.deepEqual(await takeOrdersToCheck(t.db, NOW + 11 * M), []);
  assert.equal((await takeOrdersToCheck(t.db, NOW + 40 * M)).length, 1);
  assert.deepEqual(await takeOrdersToCheck(t.db, NOW + 25 * HOUR_MS), []);
});

test("the day the fee went live is written once", async () => {
  const t = await testDb();
  assert.equal(await feeLiveSince(t.db, NOW), NOW);
  assert.equal(await feeLiveSince(t.db, NOW + DAY_MS), NOW);
});

test("bookings this table never saw are named, so they can be decided later", async () => {
  const t = await testDb();
  await bookFee(t.db, { uid: "bk_1", ...her, startMs: NOW + DAY_MS, now: NOW });
  assert.deepEqual(await unseenBookings(t.db, ["bk_1", "bk_2"]), ["bk_2"]);
  assert.deepEqual(await unseenBookings(t.db, []), []);
});
