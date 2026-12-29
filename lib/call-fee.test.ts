/**
 * lib/call-fee.ts: the rules of the call fee, with no database and no network.
 * Fake lead ids only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { CALL_FEE } from "../app/lib/pricing.ts";
import {
  DAY_MS, FEE_VALID_MS, HOUR_MS, MINUTE_MS,
  cancelEffect, feeCards, feeMessagesDue, feeOrderId, feePosition, isFeeOrderId, nextMorningAt10, parseFeeOrderId,
  type FeeBookingRow, type FeeRow,
} from "./call-fee.ts";

const LEAD = "dq_1766900000000_aaaaaa";
const NOW = Date.parse("2026-12-30T06:00:00Z"); // 11:30 in India

const fee = (over: Partial<FeeRow> = {}): FeeRow => ({
  order_id: `fee_${LEAD}_${NOW}`, lead_id: LEAD, phone_key: "k", status: "paid", amount: CALL_FEE,
  created_at: NOW, session_id: null, checked_at: null, paid_at: NOW, valid_until: NOW + FEE_VALID_MS, booking_uid: null, booking_at: null,
  bookings: 0, moves: 0, used_why: null, schedule_uid: null, nudge1_at: null, nudge2_at: null, no_time_at: null,
  refund_why: null, acked: "", updated_at: NOW, ...over,
});
const booking = (over: Partial<FeeBookingRow> = {}): FeeBookingRow => ({
  uid: "bk_1", lead_id: LEAD, phone_key: "k", order_id: null, kind: "none", schedule: "no", start_ms: NOW + DAY_MS,
  status: "booked", acked: "", at: NOW, updated_at: NOW, ...over,
});

test("the amount is Rs 199 and lives in one place", () => {
  assert.equal(CALL_FEE, 199);
});

test("an order id is fee_<lead id>_<ms>, holds her lead id, and fits Cashfree's 45 characters", () => {
  assert.equal(feeOrderId(LEAD, NOW), `fee_${LEAD}_${NOW}`);
  assert.ok(feeOrderId("sched_1766900000000_aaaaaa", NOW)!.length <= 45);
  assert.deepEqual(parseFeeOrderId(`fee_${LEAD}_${NOW}`), { leadId: LEAD, at: NOW });
  // A lead id too long for the 45 characters, or in another shape, gets no order.
  assert.equal(feeOrderId(`dq_${"a".repeat(40)}`, NOW), null);
  assert.equal(feeOrderId("dq 1", NOW), null);
});

test("only fee_ ids are call fees: coaching, plan and old ids are not", () => {
  for (const id of [`prog_${LEAD}_${NOW}`, `thyroid_${LEAD}_${NOW}`, "CFPay_fat-loss-5900_x", "", "fee_", "FEE_x_1"]) {
    assert.equal(parseFeeOrderId(id), null, id);
  }
  assert.equal(isFeeOrderId(`fee_${LEAD}_${NOW}`), true);
  assert.equal(isFeeOrderId(`prog_${LEAD}_${NOW}`), false);
});

test("a paid or waived fee with no call yet opens the calendar; an unpaid, refunded or extra one does not", () => {
  assert.equal(feePosition([fee()], NOW).kind, "open");
  assert.equal(feePosition([fee({ status: "waived", amount: 0 })], NOW).kind, "open");
  for (const status of ["created", "refunded", "extra"] as const) assert.equal(feePosition([fee({ status })], NOW).kind, "none", status);
  assert.equal(feePosition([], NOW).kind, "none");
});

test("a fee with a call ahead is booked, and is used once the call's time has come", () => {
  const f = fee({ booking_uid: "bk_1", booking_at: NOW + HOUR_MS, bookings: 1 });
  assert.equal(feePosition([f], NOW).kind, "booked");
  const after = feePosition([f], NOW + HOUR_MS);
  assert.deepEqual([after.kind, after.kind === "none" && after.why], ["none", "call_time"]);
});

test("after 30 days with no call the fee is his to decide, and she is not asked to pay again", () => {
  assert.equal(feePosition([fee()], NOW + FEE_VALID_MS - 1).kind, "open");
  assert.equal(feePosition([fee()], NOW + FEE_VALID_MS).kind, "expired");
});

test("an unused fee outranks an older used one, whatever the order they come in", () => {
  const used = fee({ order_id: "a", status: "used", used_why: "late_cancel" });
  const fresh = fee({ order_id: "b" });
  assert.equal(feePosition([used, fresh], NOW).kind, "open");
  assert.equal(feePosition([fresh, used], NOW).kind, "open");
  const none = feePosition([used], NOW);
  assert.equal(none.kind === "none" && none.why, "late_cancel");
});

test("cancelling 12 hours or more before keeps the fee for one more booking; later uses it", () => {
  const f = fee({ booking_uid: "bk_1", booking_at: NOW + 12 * HOUR_MS, bookings: 1 });
  assert.equal(cancelEffect(f, "her", NOW), "keep");
  assert.equal(cancelEffect(f, "her", NOW + 1), "used");
  assert.equal(cancelEffect({ ...f, bookings: 2 }, "her", NOW), "used", "the one more booking is spent too");
});

test("when he cancels the fee stays, at any time, and a refund is offered", () => {
  const f = fee({ booking_uid: "bk_1", booking_at: NOW + MINUTE_MS, bookings: 2 });
  assert.equal(cancelEffect(f, "him", NOW), "keep_and_offer_refund");
  assert.equal(cancelEffect(f, "unknown", NOW), "used");
});

test("ten in the next morning is India time, the day after", () => {
  assert.equal(new Date(nextMorningAt10(Date.parse("2026-12-30T18:00:00Z"))).toISOString(), "2026-12-31T04:30:00.000Z");
  // 00:20 on the 31st in India: the next morning is the 1st... of the same night's day plus one.
  assert.equal(new Date(nextMorningAt10(Date.parse("2026-12-30T18:50:00Z"))).toISOString(), "2027-01-01T04:30:00.000Z");
});

test("the message goes 10 minutes after the payment, once more next morning at 10, and only while no time is picked", () => {
  const due = (f: FeeRow, now: number) => feeMessagesDue([f], now).map((d) => d.stage);
  assert.deepEqual(due(fee(), NOW + 9 * MINUTE_MS), []);
  assert.deepEqual(due(fee(), NOW + 10 * MINUTE_MS), [1]);
  const sent = fee({ nudge1_at: NOW + 10 * MINUTE_MS });
  assert.deepEqual(due(sent, NOW + HOUR_MS), []);
  const ten = nextMorningAt10(NOW);
  assert.deepEqual(due(sent, ten - 1), []);
  assert.deepEqual(due(sent, ten), [2]);
  assert.deepEqual(due(fee({ nudge1_at: 1, nudge2_at: 2 }), ten + HOUR_MS), []);
  for (const f of [
    fee({ booking_uid: "bk", booking_at: NOW + DAY_MS }), fee({ status: "created" }), fee({ status: "extra" }),
    fee({ status: "used" }), fee({ status: "refunded" }), fee({ status: "waived" }), fee({ bookings: 1 }),
  ]) assert.deepEqual(due(f, NOW + HOUR_MS), []);
});

test("a switch turned on days later does not message old payments, and night-time late payments wait", () => {
  assert.deepEqual(feeMessagesDue([fee()], NOW + 25 * HOUR_MS), []);
  // Paid at 02:00 in India after the order sat for hours: nothing until 9 in the morning.
  const paid = Date.parse("2026-12-30T20:30:00Z");
  const stuck = fee({ created_at: paid - 5 * HOUR_MS, paid_at: paid });
  assert.deepEqual(feeMessagesDue([stuck], paid + 11 * MINUTE_MS), []);
  assert.deepEqual(feeMessagesDue([stuck], Date.parse("2026-12-31T03:30:00Z")).map((d) => d.stage), [1]);
});

test("each case that needs him makes one card, and a card he has answered goes away", () => {
  const kinds = (fees: FeeRow[], bookings: FeeBookingRow[] = [], now = NOW) => feeCards(fees, bookings, now).map((c) => c.kind);
  assert.deepEqual(kinds([fee()]), []);
  assert.deepEqual(kinds([fee({ status: "extra" })]), ["paid_twice"]);
  assert.deepEqual(kinds([fee({ no_time_at: NOW })]), ["no_time_suits"]);
  assert.deepEqual(kinds([fee({ refund_why: "he_missed" })]), ["refund_offer"]);
  assert.deepEqual(kinds([fee({ nudge1_at: 1, nudge2_at: 2 })]), ["paid_no_time"]);
  assert.deepEqual(kinds([fee()], [], NOW + 31 * MINUTE_MS), ["paid_no_time"], "no message went: he is told");
  assert.deepEqual(kinds([fee()], [], NOW + FEE_VALID_MS), ["expired"]);
  assert.deepEqual(kinds([fee({ booking_uid: "b", booking_at: NOW + DAY_MS, bookings: 1, moves: 2 })]), ["moved_twice"]);
  assert.deepEqual(kinds([fee({ booking_uid: "b", booking_at: NOW + DAY_MS, bookings: 1, moves: 1 })]), []);
  assert.deepEqual(kinds([fee({ status: "used", used_why: "late_cancel", updated_at: NOW })]), ["late_cancel"]);
  assert.deepEqual(kinds([], [booking()]), ["fee_not_paid"]);
  assert.deepEqual(kinds([], [booking({ kind: "before" }), booking({ kind: "waived" }), booking({ status: "cancelled" })]), []);
  assert.deepEqual(kinds([fee({ refund_why: "he_missed", acked: "refund_offer" })]), []);
  assert.deepEqual(kinds([], [booking({ acked: "fee_not_paid" })]), []);
});

test("a card he has answered does not hide the next one on the same fee", () => {
  const kinds = (f: FeeRow, now: number) => feeCards([f], [], now).map((c) => c.kind);
  const kept = fee({ refund_why: "he_missed", acked: "refund_offer" });
  assert.deepEqual([kinds(kept, NOW), kinds(kept, NOW + FEE_VALID_MS)], [[], ["expired"]]);
  const added = fee({ no_time_at: NOW, acked: "no_time_suits" });
  assert.deepEqual([kinds(added, NOW), kinds(added, NOW + FEE_VALID_MS)], [[], ["expired"]]);
});

test("a refunded fee makes no card and opens nothing", () => {
  const f = fee({ status: "refunded", refund_why: "twice", no_time_at: NOW });
  assert.deepEqual(feeCards([f], [], NOW), []);
  assert.equal(feePosition([f], NOW).kind, "none");
});
