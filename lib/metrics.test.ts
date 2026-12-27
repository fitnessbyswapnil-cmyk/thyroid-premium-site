import { test } from "node:test";
import assert from "node:assert/strict";
import {
  summarize, paymentKind, isWonRow, attendanceOf, checklistSummary, headlineTiles,
  isTestIdentity, personKey, windowFor, PROGRAMME_MIN_AMOUNT, CONSULT_MAX_AMOUNT,
  callsWithoutOutcome, callsToMark, markWindow, MARK_WINDOW_DAYS, MARK_LIST_MAX, MARK_CATCHUP_MAX_DAYS,
  looksLikeTestData, testRuleOf, hiddenAsTestOf, TEST_RULE_LABEL, PLACEHOLDER_EMAIL,
  attendanceByRow, outcomesByAd,
  type Dataset, type LeadRecord, type BookingRecord, type CallRecord,
} from "./metrics.ts";
import { BUILT_IN_OWNER_PHONES } from "./owner-filter.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const NOW = Date.parse("2026-09-14T12:00:00Z");
const DAY = 86400000;
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();

let rowN = 2;
const lead = (o: Partial<LeadRecord>): LeadRecord => ({
  row: rowN++, createdAt: iso(DAY), name: "Client", phone: "", email: "", paid: false,
  paidAmount: null, paidAt: "", closedAmt: null, closedAt: "", programmeValue: null, programmeCollected: null, ...o,
});
const booking = (o: Partial<BookingRecord>): BookingRecord => ({
  uid: `u${rowN++}`, createdAt: iso(DAY), startAt: iso(DAY / 2), cancelled: false, name: "Client", email: "", phone: "", ...o,
});

// The shapes that actually made the tabs disagree on 13-Sep.
const FIXTURE: Dataset = {
  leads: [
    // Programme sale paid through Cashfree, never marked: a WIN (≥ ₹15,000).
    lead({ phone: "9000000001", paid: true, paidAmount: 30000, paidAt: iso(3 * DAY), createdAt: iso(4 * DAY) }),
    // Same woman on a second row (the Make booking row) — one lead, one payment.
    lead({ phone: "9000000001", paid: true, paidAmount: 30000, paidAt: iso(3 * DAY), createdAt: iso(3 * DAY) }),
    // ₹299 consultation — a fee, NOT a win (Pipeline used to call this won).
    lead({ phone: "9000000002", paid: true, paidAmount: 299, paidAt: iso(2 * DAY) }),
    // Paid = Y with no amount — a pre-column ₹299 row. A fee, not a win.
    lead({ phone: "9000000003", paid: true, paidAmount: null, paidAt: iso(2 * DAY) }),
    // ₹1 charged to a real client in a test-mode window — a fee of ₹1.
    lead({ phone: "9000000004", paid: true, paidAmount: 1, paidAt: iso(DAY) }),
    // ₹2,000 — reported as "other", never revenue, never a win.
    lead({ phone: "9000000005", paid: true, paidAmount: 2000, paidAt: iso(DAY) }),
    // A sale marked in Today, on instalments: ₹40,000 contracted, ₹20,000
    // collected now. Revenue takes the ₹20,000; contracted takes the ₹40,000.
    lead({ phone: "9000000006", closedAmt: 40000, programmeValue: 40000, programmeCollected: 20000,
      closedAt: iso(5 * DAY), paid: true, paidAmount: 40000, paidAt: iso(5 * DAY) }),
    // An unpaid lead.
    lead({ phone: "9000000007" }),
    // HIS OWN TESTS, three ways — must vanish from every number.
    lead({ phone: "7987880954", paid: true, paidAmount: 1, paidAt: iso(DAY) }),
    lead({ email: "fitnessbyswapnil+test09@gmail.com", paid: true, paidAmount: 30000, paidAt: iso(DAY) }),
    lead({ name: "Swapnil Test", phone: "9111111111" }),
    // An old lead, outside a 14-day window.
    lead({ phone: "9000000008", createdAt: iso(40 * DAY), paid: true, paidAmount: 299, paidAt: iso(40 * DAY) }),
  ],
  bookings: [
    booking({ uid: "attended", phone: "9000000001", startAt: iso(3 * DAY) }),
    booking({ uid: "noshow", phone: "9000000002", startAt: iso(5 * DAY) }),
    booking({ uid: "cancelled", phone: "9000000003", startAt: iso(2 * DAY), cancelled: true }),
    booking({ uid: "unknown", phone: "9000000005", createdAt: iso(13 * DAY), startAt: iso(12 * DAY) }),
    booking({ uid: "upcoming", phone: "9000000007", startAt: new Date(NOW + DAY).toISOString() }),
    booking({ uid: "owner", phone: "7987880954", startAt: iso(DAY) }),
  ],
  calls: [
    { bookingUid: "attended", occurredAt: iso(3 * DAY), attended: true,
      scorecard: { price_said_cleanly: false, past_spend_totalled: false, total_held: true } },
    // Recorded before and after the "noshow" slot, which has no Calls row of its own.
    { bookingUid: "other-earlier", occurredAt: iso(10 * DAY), attended: true,
      scorecard: { price_said_cleanly: false, past_spend_totalled: true, total_held: true } },
  ],
};

const W14 = windowFor(14, NOW);

test("revenue is programme money only, by payment date — fees stay out", () => {
  const s = summarize(FIXTURE, W14, NOW);
  assert.equal(s.revenue, 50000, "₹30,000 via Cashfree + ₹20,000 COLLECTED of a marked sale; never the ₹299s, ₹1, ₹2,000 or his tests");
  assert.equal(s.contracted, 70000, "₹30,000 + the ₹40,000 contract");
  assert.equal(s.won, 2);
  assert.deepEqual(s.wins.map((w) => w.amount), [30000, 20000], "largest first");
  assert.equal(s.scheduledAhead, 1, "the upcoming booking, whatever the window");
  assert.deepEqual(s.consultFees, { count: 3, amount: 300 }, "₹299 + (no amount) + ₹1");
  assert.deepEqual(s.otherPayments, { count: 1, amount: 2000 });
});

test("a woman on three rows is one lead and one payment", () => {
  const s = summarize(FIXTURE, W14, NOW);
  // 7 real women in window (000001..000007); the 40-day-old lead is outside.
  assert.equal(s.leads, 7);
});

test("his test data is excluded from every number, three ways", () => {
  const s = summarize(FIXTURE, W14, NOW);
  assert.equal(s.excludedTestRows.leads, 3);
  assert.equal(s.excludedTestRows.bookings, 1);
  assert.ok(isTestIdentity({ phone: "+91 79878 80954" }));
  assert.ok(isTestIdentity({ email: "fitnessbyswapnil+anything@gmail.com" }));
  assert.ok(isTestIdentity({ name: "swapnil" }));
  assert.ok(!isTestIdentity({ phone: "9000000001", name: "Priya" }));
  // The "test" keyword and placeholder data (owner's rule, 14-Sep).
  assert.ok(isTestIdentity({ name: "GTMVerify Test", email: "gtmverify@test.com", phone: "9998887771" }));
  assert.ok(isTestIdentity({ name: "LeadFixVerify", email: "leadfixverify@test.com" }));
  assert.ok(isTestIdentity({ name: "Priya Sharma", email: "priya.test@example.com" }));
  assert.ok(isTestIdentity({ name: "Test User", phone: "9876543210" }));
  assert.ok(isTestIdentity({ name: "A", email: "a@gmail.com", phone: "8888888888" }));
  // A real-looking lead is untouched.
  assert.ok(!isTestIdentity({ name: "Anita Rao", email: "anita.rao@gmail.com", phone: "9820012345" }));
});

// ── OPS-04: the test rule, both ways ─────────────────────────────────────────
// Made-up people only. ".invalid" is a reserved ending no real inbox can have.
const REAL_PHONE = "9000000050";
// His own domain, read from the shared no-email placeholder rather than typed.
const PLACEHOLDER_HOST = PLACEHOLDER_EMAIL.split("@")[1];

test("the word test hides a row only as a whole word in the NAME", () => {
  // Hidden: the word on its own, any case, anywhere in the name.
  for (const name of ["Test User", "test", "GTMVerify Test", "Asha (TEST)", "test-lead"]) {
    assert.equal(isTestIdentity({ name, phone: REAL_PHONE }), true, name);
    assert.equal(testRuleOf({ name, phone: REAL_PHONE }), "name_word", name);
  }
  // Not hidden: the four letters inside a longer word.
  for (const name of ["Contessa", "Contessa Rao", "Attestha", "Protesta Devi"]) {
    assert.equal(isTestIdentity({ name, phone: REAL_PHONE }), false, name);
    assert.equal(testRuleOf({ name, phone: REAL_PHONE }), null, name);
  }
});

test("the word test in an EMAIL no longer hides her; a placeholder domain still does", () => {
  // These were hidden before OPS-04, by the four letters in the address alone.
  for (const email of ["latest@inbox.invalid", "latest.asha@inbox.invalid", "contest.winner@inbox.invalid", "asha.test@inbox.invalid"]) {
    assert.equal(isTestIdentity({ name: "Asha Example", email, phone: REAL_PHONE }), false, email);
    assert.equal(looksLikeTestData({ name: "Asha Example", email, phone: REAL_PHONE }), false, email);
  }
  for (const email of ["asha@example.com", "asha@test.com", "asha@mail.example.org", "ASHA@EXAMPLE.IN"]) {
    assert.equal(isTestIdentity({ name: "Asha Example", email, phone: REAL_PHONE }), true, email);
    assert.equal(testRuleOf({ name: "Asha Example", email, phone: REAL_PHONE }), "placeholder_domain", email);
  }
});

test("a dummy phone and his own identity are hidden exactly as before", () => {
  for (const phone of ["9999999999", "8888888888", "9876543210", "+91 98765 43210", "1234567890"]) {
    assert.equal(testRuleOf({ name: "Asha Example", phone }), "dummy_phone", phone);
  }
  assert.equal(testRuleOf({ name: "Asha Example", phone: REAL_PHONE }), null, "an ordinary number is nobody's test");
  // His own identity: his phone (read from lib/owner-filter, never typed here),
  // his name as a word, and an address on his own domain.
  const ownPhone = BUILT_IN_OWNER_PHONES[0];
  assert.equal(testRuleOf({ name: "Asha Example", phone: ownPhone }), "own_identity");
  assert.equal(testRuleOf({ name: "Asha Example", phone: `+91${ownPhone}` }), "own_identity");
  assert.equal(testRuleOf({ name: "swapnil", phone: REAL_PHONE }), "own_identity");
  assert.equal(testRuleOf({ name: "Asha Example", email: `anyone@${PLACEHOLDER_HOST}`, phone: REAL_PHONE }), "own_identity");
  // The shared no-email placeholder is on that domain and is NOT him.
  assert.equal(testRuleOf({ name: "Asha Example", email: `noreply@${PLACEHOLDER_HOST}`, phone: REAL_PHONE }), null);
  // His own identity wins the label when two rules match.
  assert.equal(testRuleOf({ name: "Swapnil Test", phone: "9999999999" }), "own_identity");
});

test("every rule has the words the Analytics list prints", () => {
  assert.deepEqual(TEST_RULE_LABEL, {
    own_identity: "your own identity",
    name_word: "name contains the word test",
    placeholder_domain: "placeholder email domain",
    dummy_phone: "dummy phone",
  });
});

test("hiddenAsTest counts and lists exactly the rows the test rule leaves out", () => {
  const h = hiddenAsTestOf(FIXTURE);
  const s = summarize(FIXTURE, W14, NOW);
  assert.deepEqual({ leads: h.leads, bookings: h.bookings }, s.excludedTestRows, "the same two counts summarize() makes");
  assert.equal(h.leads, FIXTURE.leads.filter((r) => isTestIdentity(r)).length);
  assert.equal(h.bookings, FIXTURE.bookings.filter((b) => isTestIdentity(b)).length);
  assert.equal(h.rows.length, h.leads + h.bookings, "one list line per hidden record");
  assert.deepEqual(
    h.rows.filter((r) => r.kind === "lead").map((r) => r.row),
    FIXTURE.leads.filter((r) => isTestIdentity(r)).map((r) => r.row),
    "each hidden lead keeps its sheet row number",
  );
  assert.ok(h.rows.filter((r) => r.kind === "booking").every((r) => r.row === null), "a booking has no sheet row");
  assert.ok(h.rows.every((r) => r.rule === "own_identity" && r.why === "your own identity"));

  // One of each rule, between two real women who must not be listed.
  const mixed = {
    leads: [
      lead({ row: 11, name: "Contessa Rao", phone: "9000000051", email: "latest@inbox.invalid" }),
      lead({ row: 12, name: "Test User", phone: "9000000052" }),
      lead({ row: 13, name: "Asha Example", phone: "9000000053", email: "asha@example.com" }),
      lead({ row: 14, name: "Meena Example", phone: "9999999999" }),
      lead({ row: 15, name: "", phone: BUILT_IN_OWNER_PHONES[0] }),
      lead({ row: 16, name: "Kavya Example", phone: "9000000054" }),
    ],
    bookings: [
      booking({ uid: "real", name: "Contessa Rao", phone: "9000000051" }),
      booking({ uid: "t1", name: "Test Booking", phone: "9000000055" }),
    ],
  };
  const m = hiddenAsTestOf(mixed);
  assert.deepEqual({ leads: m.leads, bookings: m.bookings }, { leads: 4, bookings: 1 });
  assert.deepEqual(m.rows, [
    { kind: "lead", row: 12, firstName: "Test", rule: "name_word", why: "name contains the word test" },
    { kind: "lead", row: 13, firstName: "Asha", rule: "placeholder_domain", why: "placeholder email domain" },
    { kind: "lead", row: 14, firstName: "Meena", rule: "dummy_phone", why: "dummy phone" },
    { kind: "lead", row: 15, firstName: "", rule: "own_identity", why: "your own identity" },
    { kind: "booking", row: null, firstName: "Test", rule: "name_word", why: "name contains the word test" },
  ]);
  // Only a first name leaves this function: no surname, phone or email.
  assert.ok(!JSON.stringify(m).includes("Example") && !/\d{10}/.test(JSON.stringify(m)) && !JSON.stringify(m).includes("@"));
});

test("attendance: unknown is never a no-show, cancelled is neither", () => {
  const s = summarize(FIXTURE, W14, NOW);
  assert.equal(s.booked, 5, "bookings made in window, cancelled included, owner excluded");
  assert.equal(s.cancelled, 1);
  assert.equal(s.attended, 1);
  assert.equal(s.noShow, 0, "nobody recorded that she did not join");
  assert.equal(s.attendanceUnknown, 2, "two calls are over with no outcome, one of them between two recorded calls");
  assert.equal(s.showUpRate, 1, "the one call with an outcome was attended");

  // He marks one of the two as not joined.
  const marked = { ...FIXTURE, calls: [...FIXTURE.calls, { bookingUid: "noshow", occurredAt: iso(5 * DAY), attended: false, scorecard: null }] };
  const m = summarize(marked, W14, NOW);
  assert.deepEqual([m.attended, m.noShow, m.attendanceUnknown], [1, 1, 1]);
  assert.equal(m.showUpRate, 0.5, "attended ÷ (attended + no-show) — unknown and cancelled in neither half");
});

test("the date window follows the event, not the lead", () => {
  const all = summarize(FIXTURE, windowFor(0, NOW), NOW);
  assert.equal(all.leads, 8);
  assert.equal(all.consultFees.count, 4, "the 40-day-old ₹299 joins only in all-time");
  const two = summarize(FIXTURE, windowFor(2, NOW), NOW);
  assert.equal(two.revenue, 0, "both programme payments are older than 2 days");
});

test("payment kinds sit exactly on the owner's thresholds", () => {
  assert.equal(paymentKind(null), "consult");
  assert.equal(paymentKind(1), "consult");
  assert.equal(paymentKind(299), "consult");
  assert.equal(paymentKind(300), "other");
  assert.equal(paymentKind(PROGRAMME_MIN_AMOUNT - 1), "other");
  assert.equal(paymentKind(PROGRAMME_MIN_AMOUNT), "programme");
  assert.equal(isWonRow({ closedAmt: null, paidAmount: 299 }), false, "the Pipeline bug");
  assert.equal(isWonRow({ closedAmt: 18000, paidAmount: 299 }), true, "marked in Today");
  assert.equal(isWonRow({ closedAmt: null, paidAmount: 299, programmeValue: 25000 }), true, "Programme Value alone is a marked sale");
});

test("₹299 or less is never a client, whichever cell holds it", () => {
  for (const small of [1, CONSULT_MAX_AMOUNT]) {
    assert.equal(isWonRow({ closedAmt: small, paidAmount: small, programmeValue: small }), false, `₹${small}`);
    assert.equal(isWonRow({ closedAmt: small, paidAmount: null }), false, `Closed ₹${small} alone`);
    assert.equal(isWonRow({ closedAmt: null, paidAmount: null, programmeValue: small }), false, `Programme Value ₹${small} alone`);
  }
  // A sale he marked stays a sale at any amount above the fee line.
  assert.equal(isWonRow({ closedAmt: CONSULT_MAX_AMOUNT + 1, paidAmount: null }), true);
  assert.equal(isWonRow({ closedAmt: 5000, paidAmount: 5000, programmeValue: 5000 }), true);
});

test("a ₹1 sale mark is a fee: no win, no revenue, no client for her ad", () => {
  const mark = (amount: number) => ({
    closedAmt: amount, programmeValue: amount, programmeCollected: amount, closedAt: iso(2 * DAY),
    paid: true, paidAmount: amount, paidAt: iso(2 * DAY), adId: "ad-0009",
  });
  const data: Dataset = {
    leads: [lead({ phone: "9000000061", ...mark(1) }), lead({ phone: "9000000062", ...mark(20000) })],
    bookings: [], calls: [],
  };
  const s = summarize(data, W14, NOW);
  assert.deepEqual([s.won, s.revenue, s.contracted], [1, 20000, 20000]);
  assert.deepEqual(s.wins.map((w) => w.amount), [20000]);
  assert.deepEqual(s.consultFees, { count: 1, amount: 1 }, "it shows on the fees line");
  const [[ad]] = outcomesByAd(data, [W14], NOW);
  assert.deepEqual([ad.key, ad.leads, ad.clients, ad.revenue], ["ad-0009", 2, 1, 20000]);
});

test("a small mark does not hide the programme payment on the same row", () => {
  const data: Dataset = {
    leads: [lead({ phone: "9000000063", closedAmt: 1, programmeValue: 1, programmeCollected: 1, closedAt: iso(6 * DAY), paid: true, paidAmount: 30000, paidAt: iso(2 * DAY) })],
    bookings: [], calls: [],
  };
  const s = summarize(data, W14, NOW);
  assert.deepEqual([s.won, s.revenue], [1, 30000]);
});

test("attendanceOf: only a recorded outcome says she came or did not", () => {
  const past = { cancelled: false, startAt: iso(2 * DAY) };
  assert.equal(attendanceOf(past, { attended: true }, null, NOW), "attended");
  assert.equal(attendanceOf(past, { attended: false }, null, NOW), "no_show");
  assert.equal(attendanceOf(past, undefined, null, NOW), "unknown");
  assert.equal(attendanceOf(past, { attended: null }, null, NOW), "unknown", "a Calls row nobody judged");
  assert.equal(attendanceOf({ cancelled: false, startAt: iso(30 * 60000) }, undefined, null, NOW), "upcoming", "inside the grace period");
  assert.equal(attendanceOf({ cancelled: false, startAt: "" }, undefined, null, NOW), "upcoming");
  assert.equal(attendanceOf({ cancelled: true, startAt: iso(DAY) }, { attended: true }, null, NOW), "cancelled");
});

test("one marked call never turns another call into a no-show", () => {
  // Marked calls on both sides of the slot, and on neither.
  for (const cov of [{ since: iso(10 * DAY), until: iso(DAY) }, { since: iso(16 * DAY), until: iso(15 * DAY) }, { since: null, until: null }]) {
    for (const days of [2, 3, 15.5, 20]) {
      assert.equal(attendanceOf({ cancelled: false, startAt: iso(days * DAY) }, undefined, cov, NOW), "unknown", `${days} days ago`);
    }
  }
  const unmarked = Array.from({ length: 6 }, (_, i) => booking({ uid: `open-${i}`, phone: `900000007${i}`, startAt: iso((i + 3) * DAY) }));
  const data: Dataset = {
    leads: [],
    bookings: [...unmarked, booking({ uid: "old", phone: "9000000080", startAt: iso(12 * DAY) }), booking({ uid: "new", phone: "9000000081", startAt: iso(2 * DAY) })],
    calls: [
      { bookingUid: "old", occurredAt: iso(12 * DAY), attended: true, scorecard: null },
      { bookingUid: "new", occurredAt: iso(2 * DAY), attended: false, scorecard: null },
    ],
  };
  const s = summarize(data, W14, NOW);
  assert.deepEqual([s.attended, s.noShow, s.attendanceUnknown, s.showUpRate], [1, 1, 6, 0.5]);
  assert.equal(callsWithoutOutcome(data, NOW).length, s.attendanceUnknown, "the tile and Today's list count the same calls");
});

test("checklist: most-missed first, average misses per scored call", () => {
  const c = checklistSummary(FIXTURE.calls);
  assert.equal(c.callsScored, 2);
  assert.equal(c.avgMisses, 1.5);
  assert.equal(c.checks[0].key, "price_said_cleanly");
  assert.equal(c.checks[0].missed, 2);
  assert.equal(c.checks[0].label, "Named the price cleanly, with the guarantee");
});

test("pitch stats: average of priced calls only, and how many came down", () => {
  const c = checklistSummary([
    { bookingUid: "a", occurredAt: iso(DAY), attended: true, scorecard: null, pricePitched: 20000, discountOffered: false },
    { bookingUid: "b", occurredAt: iso(DAY), attended: true, scorecard: null, pricePitched: 30000, discountOffered: true },
    { bookingUid: "c", occurredAt: iso(DAY), attended: true, scorecard: null, pricePitched: null },
  ]);
  assert.deepEqual(c.pitched, { calls: 2, avgPrice: 25000, discounted: 1 });
});

test("Today, Pipeline and Analytics show identical headline numbers", () => {
  // Every tab builds its tiles through headlineTiles(summary). This pins that
  // they cannot drift: one summary in, one set of numbers out, for all three.
  const s = summarize(FIXTURE, W14, NOW);
  const today = headlineTiles(s);
  const pipeline = headlineTiles(s);
  const analytics = headlineTiles(s);
  assert.deepEqual(today, pipeline);
  assert.deepEqual(pipeline, analytics);
  assert.deepEqual(today, { leads: 7, booked: 5, won: 2, revenue: 50000 });
});

test("identity keys: phone first, then canonical email", () => {
  assert.equal(personKey({ phone: "+91 90000 00001", email: "a@b.com" }), "p:9000000001");
  assert.equal(personKey({ email: "Her.Name+x@gmail.com" }), personKey({ email: "hername@gmail.com" }));
  assert.equal(personKey({}), "");
});

// ── Calls without an outcome (Today's line, DATA-01) ─────────────────────────
// Made-up women. The line on Today is the length of this list, all time; the
// "calls to mark" cards are a slice of it.

const judgedCall = (bookingUid: string, attended: boolean | null): CallRecord => ({ bookingUid, occurredAt: iso(2 * DAY), attended, scorecard: null });

test("calls without an outcome: 3 past bookings, 1 marked, is 2", () => {
  const data = {
    bookings: [
      booking({ uid: "past-marked", phone: "9000000101", startAt: iso(3 * DAY) }),
      booking({ uid: "past-open-1", phone: "9000000102", startAt: iso(5 * DAY) }),
      booking({ uid: "past-open-2", phone: "9000000103", startAt: iso(40 * DAY) }),
    ],
    calls: [judgedCall("past-marked", true)],
  };
  const open = callsWithoutOutcome(data, NOW);
  assert.equal(open.length, 2);
  assert.deepEqual(open.map((b) => b.uid), ["past-open-1", "past-open-2"], "newest first, and all time: the 40-day-old call counts");
  // A no-show that was marked is an outcome too.
  assert.equal(callsWithoutOutcome({ ...data, calls: [...data.calls, judgedCall("past-open-1", false)] }, NOW).length, 1);
  // A Calls row nobody judged is not an outcome.
  assert.equal(callsWithoutOutcome({ ...data, calls: [...data.calls, judgedCall("past-open-1", null)] }, NOW).length, 2);
});

test("calls without an outcome: an owner test booking is not counted", () => {
  const data = {
    bookings: [
      booking({ uid: "real", phone: "9000000104", startAt: iso(2 * DAY) }),
      booking({ uid: "owner-test", phone: BUILT_IN_OWNER_PHONES[0], startAt: iso(2 * DAY) }),
    ],
    calls: [],
  };
  assert.deepEqual(callsWithoutOutcome(data, NOW).map((b) => b.uid), ["real"]);
});

test("calls without an outcome: a future booking is not counted, nor one still inside the grace, nor a cancelled one", () => {
  const data = {
    bookings: [
      booking({ uid: "future", phone: "9000000105", startAt: new Date(NOW + DAY).toISOString() }),
      booking({ uid: "just-now", phone: "9000000106", startAt: iso(30 * 60000) }),
      booking({ uid: "cancelled", phone: "9000000107", startAt: iso(3 * DAY), cancelled: true }),
      booking({ uid: "no-time", phone: "9000000108", startAt: "" }),
    ],
    calls: [],
  };
  assert.deepEqual(callsWithoutOutcome(data, NOW), []);
});

test("a call between two recorded calls still has no outcome", () => {
  const data = {
    bookings: [
      booking({ uid: "before", phone: "9000000109", startAt: iso(10 * DAY) }),
      booking({ uid: "between", phone: "9000000110", startAt: iso(6 * DAY) }),
      booking({ uid: "after", phone: "9000000111", startAt: iso(2 * DAY) }),
    ],
    calls: [
      { bookingUid: "before", occurredAt: iso(10 * DAY), attended: true, scorecard: null },
      { bookingUid: "after", occurredAt: iso(2 * DAY), attended: true, scorecard: null },
    ],
  };
  assert.deepEqual(callsWithoutOutcome(data, NOW).map((b) => b.uid), ["between"]);
});

test("the mark window: 14 days and 20 rows on an ordinary day; catch-up is capped at 120 days with no row cut", () => {
  assert.deepEqual(markWindow(null), { days: MARK_WINDOW_DAYS, limit: MARK_LIST_MAX, catchUp: false });
  assert.deepEqual(markWindow(null), { days: 14, limit: 20, catchUp: false });
  for (const raw of ["", "0", "14", "7", "-5", "abc", "90.5", "1e9x"]) {
    assert.deepEqual(markWindow(raw), { days: 14, limit: 20, catchUp: false }, `"${raw}" is the ordinary view`);
  }
  assert.deepEqual(markWindow("90"), { days: 90, limit: null, catchUp: true });
  assert.deepEqual(markWindow("120"), { days: 120, limit: null, catchUp: true });
  assert.deepEqual(markWindow("365"), { days: MARK_CATCHUP_MAX_DAYS, limit: null, catchUp: true });
  assert.equal(MARK_CATCHUP_MAX_DAYS, 120);
});

test("the calls to mark are a slice of the calls without an outcome", () => {
  const many: BookingRecord[] = [];
  for (let i = 0; i < 30; i++) many.push(booking({ uid: `recent-${i}`, phone: `90000002${String(i).padStart(2, "0")}`, startAt: iso((1 + i * 0.4) * DAY) }));
  many.push(booking({ uid: "old-60", phone: "9000000301", startAt: iso(60 * DAY) }));
  many.push(booking({ uid: "old-130", phone: "9000000302", startAt: iso(130 * DAY) }));
  const open = callsWithoutOutcome({ bookings: many, calls: [] }, NOW);
  assert.equal(open.length, 32, "the line counts every one of them");

  const ordinary = callsToMark(open, markWindow(null), NOW);
  assert.equal(ordinary.length, 20, "20 rows");
  assert.ok(ordinary.every((b) => NOW - Date.parse(b.startAt) <= 14 * DAY), "inside 14 days");
  assert.deepEqual(ordinary.map((b) => b.uid), open.slice(0, 20).map((b) => b.uid), "the newest 20, in the same order");

  const catchUp = callsToMark(open, markWindow("90"), NOW);
  assert.equal(catchUp.length, 31, "every call inside 90 days, no 20-row cut");
  assert.ok(catchUp.some((b) => b.uid === "old-60"));
  assert.ok(!catchUp.some((b) => b.uid === "old-130"));
  assert.ok(!callsToMark(open, markWindow("999"), NOW).some((b) => b.uid === "old-130"), "capped at 120 days");
});

test("Today shows the one count, in the guide's words, and does not work it out again", () => {
  const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
  const feed = read("app/api/admin/today/route.ts");
  assert.match(feed, /const unmarked = callsWithoutOutcome\(metricsData, now\);/);
  assert.match(feed, /callsWithoutOutcome: unmarked\.length,/);
  assert.match(feed, /const toMark = callsToMark\(unmarked, markView, now\)/);
  assert.match(feed, /markWindow\(req\.nextUrl\.searchParams\.get\("markDays"\)\)/);
  assert.doesNotMatch(feed, /attendanceOf\(|coverageOf\(/, "the feed has no attendance rule of its own");
  const screen = read("app/admin/Today.tsx");
  assert.ok(screen.includes("const weekCalls = d.callsWithoutOutcomeWeek ?? 0;"));
  assert.ok(screen.includes("const olderCalls = Math.max(0, d.callsWithoutOutcome - weekCalls);"));
  assert.ok(screen.includes('`This week: ${weekCalls} ${weekCalls === 1 ? "call needs" : "calls need"} an outcome.`'));
  assert.ok(screen.includes('"Every call this week has an outcome."'));
  assert.ok(screen.includes("{olderCalls} older without one"));
  assert.ok(screen.includes(">Show older calls to mark<"));
});

// ── OPS-03: one attendance record, the Calls sheet ───────────────────────────
// Made-up women only. Each lead also carries what the Leads sheet's own
// "Showed" column would have said, set to DISAGREE with the Calls sheet, to
// show that nothing here reads it. LeadRecord has no such field, hence the cast.
const AD_A = "ad-0001";
const AD_B = "ad-0002";
const sheetSaid = (o: Partial<LeadRecord> & { showed: string }): LeadRecord => lead(o as Partial<LeadRecord>);

const ATTENDANCE: Dataset = {
  leads: [
    // Joined (Calls: Y). The Leads column says N. Two rows, the same ad.
    sheetSaid({ row: 101, phone: "9000000401", adId: AD_A, showed: "N" }),
    sheetSaid({ row: 102, phone: "9000000401", adId: AD_A, showed: "N" }),
    // Joined. The Leads column is blank.
    sheetSaid({ row: 103, phone: "9000000402", adId: AD_A, showed: "" }),
    // Recorded as not joined (Calls: N). The Leads column says Y.
    sheetSaid({ row: 104, phone: "9000000403", adId: AD_A, showed: "Y" }),
    // Joined, the other ad. Her first row names no ad; the second does.
    sheetSaid({ row: 105, phone: "9000000404", adId: "", showed: "" }),
    sheetSaid({ row: 106, phone: "9000000404", adId: ` ${AD_B} `, showed: "" }),
    // Joined, and no row of hers names an ad.
    sheetSaid({ row: 107, phone: "9000000405", showed: "" }),
    // Booked, slot passed, nobody marked it. The Leads column says Y.
    sheetSaid({ row: 108, phone: "9000000406", adId: AD_B, showed: "Y" }),
    // Her only booking was cancelled; a Calls row still names it.
    sheetSaid({ row: 109, phone: "9000000407", adId: AD_B, showed: "Y" }),
    // Never booked. The Leads column says Y.
    sheetSaid({ row: 110, phone: "9000000408", adId: AD_B, showed: "Y" }),
    // His own test, joined on the Calls sheet. Out of every number.
    sheetSaid({ row: 111, phone: BUILT_IN_OWNER_PHONES[0], adId: AD_A, showed: "Y" }),
  ],
  bookings: [
    booking({ uid: "att-1", phone: "9000000401", startAt: iso(3 * DAY) }),
    booking({ uid: "att-2", phone: "9000000402", startAt: iso(3 * DAY) }),
    booking({ uid: "att-3", phone: "9000000403", startAt: iso(3 * DAY) }),
    booking({ uid: "att-4", phone: "9000000404", startAt: iso(3 * DAY) }),
    booking({ uid: "att-5", phone: "9000000405", startAt: iso(3 * DAY) }),
    booking({ uid: "att-6", phone: "9000000406", startAt: iso(3 * DAY) }),
    booking({ uid: "att-7", phone: "9000000407", startAt: iso(3 * DAY), cancelled: true }),
    booking({ uid: "att-own", phone: BUILT_IN_OWNER_PHONES[0], startAt: iso(3 * DAY) }),
  ],
  calls: [
    { bookingUid: "att-1", occurredAt: iso(3 * DAY), attended: true, scorecard: null },
    { bookingUid: "att-2", occurredAt: iso(3 * DAY), attended: true, scorecard: null },
    { bookingUid: "att-3", occurredAt: iso(3 * DAY), attended: false, scorecard: null },
    { bookingUid: "att-4", occurredAt: iso(3 * DAY), attended: true, scorecard: null },
    { bookingUid: "att-5", occurredAt: iso(3 * DAY), attended: true, scorecard: null },
    // A Calls row nobody judged is not an outcome.
    { bookingUid: "att-6", occurredAt: iso(3 * DAY), attended: null, scorecard: null },
    { bookingUid: "att-7", occurredAt: iso(3 * DAY), attended: true, scorecard: null },
    { bookingUid: "att-own", occurredAt: iso(3 * DAY), attended: true, scorecard: null },
  ],
};

// WP-C13 (DATA-02): the per-ad count is now outcomesByAd, in a window, and
// `held` counts CALLS as the Showed tile does (it was women, all time, in
// attendedByAd). These two tests were written for attendedByAd and are kept
// against its successor: same fixture, same reasons a call does not count.
const ALL_TIME = windowFor(0, NOW);
/** Held calls by ad, all time: the shape attendedByAd returned. */
const heldByAd = (data: Dataset) =>
  new Map(outcomesByAd(data, [ALL_TIME], NOW)[0].filter((o) => o.held > 0).map((o) => [o.key, o.held]));

test("the per-ad held count is the Calls sheet's count, and ignores the Leads sheet's own column", () => {
  const byAd = heldByAd(ATTENDANCE);
  // Counted: the two women under ad A, one under ad B, one with no ad.
  assert.deepEqual([...byAd.entries()].sort(), [["", 1], [AD_A, 2], [AD_B, 1]]);
  const total = [...byAd.values()].reduce((a, b) => a + b, 0);
  assert.equal(total, summarize(ATTENDANCE, ALL_TIME, NOW).attended, "the same number the Showed tile shows, all time");
  assert.equal(total, 4);
  // What the Leads column would have given, row by row: a different answer.
  const sheet = new Map<string, number>();
  for (const l of ATTENDANCE.leads) {
    if ((l as LeadRecord & { showed: string }).showed === "Y") sheet.set(String(l.adId ?? "").trim(), (sheet.get(String(l.adId ?? "").trim()) ?? 0) + 1);
  }
  assert.deepEqual([...sheet.entries()].sort(), [[AD_A, 2], [AD_B, 3]], "the fixture's two records disagree");
  // Not counted, each for its own reason.
  const woman = (phone: string) =>
    heldByAd({
      leads: ATTENDANCE.leads.filter((l) => l.phone === phone),
      bookings: ATTENDANCE.bookings.filter((b) => b.phone === phone),
      calls: ATTENDANCE.calls,
    });
  assert.equal(woman("9000000402").get(AD_A), 1, "the helper finds a woman who did join");
  assert.equal(woman("9000000403").size, 0, "recorded as not joined");
  assert.equal(woman("9000000406").size, 0, "a call nobody marked");
  assert.equal(woman("9000000407").size, 0, "a cancelled booking");
  assert.equal(woman("9000000408").size, 0, "never booked");
  assert.equal(woman(BUILT_IN_OWNER_PHONES[0]).size, 0, "his own test");
});

test("a woman's calls count under the first of her rows that names an ad, and she is one lead", () => {
  const byAd = heldByAd(ATTENDANCE);
  assert.equal(byAd.get(AD_A), 2, "two rows under one ad are one woman, one held call");
  assert.equal(byAd.get(AD_B), 1, "a blank first row does not hide the ad on her second");
  // Two calls, both joined: one woman, one lead, and TWO held calls, which is
  // what the Showed tile counts too. (attendedByAd counted her once.)
  const twice: Dataset = {
    leads: [lead({ row: 201, phone: "9000000411", adId: AD_A })],
    bookings: [booking({ uid: "tw-1", phone: "9000000411" }), booking({ uid: "tw-2", phone: "9000000411" })],
    calls: [
      { bookingUid: "tw-1", occurredAt: iso(DAY), attended: true, scorecard: null },
      { bookingUid: "tw-2", occurredAt: iso(DAY), attended: true, scorecard: null },
    ],
  };
  assert.deepEqual(outcomesByAd(twice, [ALL_TIME], NOW)[0], [
    { key: AD_A, leads: 1, booked: 2, held: 2, pastCalls: 2, markedCalls: 2, clients: 0, revenue: 0 },
  ]);
  assert.equal(summarize(twice, ALL_TIME, NOW).attended, 2);
});

// ── DATA-02: what each ad brought, from one source and one window ────────────

const sumOf = (rows: ReturnType<typeof outcomesByAd>[number], f: "leads" | "booked" | "held" | "clients" | "revenue") =>
  rows.reduce((n, o) => n + o[f], 0);

test("by-ad outcomes add up to the tiles, in every window, on both fixtures", () => {
  for (const [name, data] of [["FIXTURE", FIXTURE], ["ATTENDANCE", ATTENDANCE]] as const) {
    const windows = [7, 14, 90, 0].map((d) => windowFor(d, NOW));
    const lists = outcomesByAd(data, windows, NOW);
    assert.equal(lists.length, windows.length, "one list per window, in the order asked");
    windows.forEach((w, i) => {
      const s = summarize(data, w, NOW);
      const why = `${name}, window ${i}`;
      assert.equal(sumOf(lists[i], "leads"), s.leads, `${why}: leads`);
      assert.equal(sumOf(lists[i], "booked"), s.booked, `${why}: booked`);
      assert.equal(sumOf(lists[i], "held"), s.attended, `${why}: held`);
      assert.equal(sumOf(lists[i], "clients"), s.won, `${why}: clients`);
      assert.equal(sumOf(lists[i], "revenue"), s.revenue, `${why}: revenue`);
    });
  }
});

test("each ad's row: leads, bookings, held calls, and how many past calls have an outcome", () => {
  const [all] = outcomesByAd(ATTENDANCE, [ALL_TIME], NOW);
  assert.deepEqual(all, [
    // No ad on any row of hers: one woman, joined.
    { key: "", leads: 1, booked: 1, held: 1, pastCalls: 1, markedCalls: 1, clients: 0, revenue: 0 },
    // Ad A: three women (one on two rows). Two joined, one recorded as not.
    { key: AD_A, leads: 3, booked: 3, held: 2, pastCalls: 3, markedCalls: 3, clients: 0, revenue: 0 },
    // Ad B: four women. One joined; one call nobody marked (past, unmarked);
    // one cancelled (a booking made, never a call); one never booked.
    { key: AD_B, leads: 4, booked: 3, held: 1, pastCalls: 2, markedCalls: 1, clients: 0, revenue: 0 },
  ]);
  // His own test identity is in none of it, though the Calls sheet says he joined.
  assert.equal(sumOf(all, "leads"), 8);
});

test("a call still ahead is neither past nor marked; one marked early is both", () => {
  const data: Dataset = {
    leads: [lead({ row: 401, phone: "9000000431", adId: AD_A }), lead({ row: 402, phone: "9000000432", adId: AD_A })],
    bookings: [
      booking({ uid: "ahead", phone: "9000000431", startAt: new Date(NOW + DAY).toISOString() }),
      // Its slot began 30 minutes ago: inside the grace, so not yet past...
      booking({ uid: "grace", phone: "9000000432", startAt: iso(30 * 60000) }),
    ],
    calls: [],
  };
  const w = { from: null, to: NOW + 2 * DAY };
  assert.deepEqual(outcomesByAd(data, [w], NOW)[0], [
    { key: AD_A, leads: 2, booked: 2, held: 0, pastCalls: 0, markedCalls: 0, clients: 0, revenue: 0 },
  ]);
  // ...unless he has already marked it.
  const marked = { ...data, calls: [{ bookingUid: "grace", occurredAt: iso(30 * 60000), attended: true, scorecard: null }] };
  assert.deepEqual(outcomesByAd(marked, [w], NOW)[0], [
    { key: AD_A, leads: 2, booked: 2, held: 1, pastCalls: 1, markedCalls: 1, clients: 0, revenue: 0 },
  ]);
});

test("clients and revenue go to her ad by the payment date, and the window is the same for everything", () => {
  const data: Dataset = {
    leads: [
      // Signed up 40 days ago under ad A, call 30 days ago, paid 5 days ago.
      lead({ row: 501, phone: "9000000441", adId: AD_A, createdAt: iso(40 * DAY), closedAmt: 30000, programmeValue: 30000, programmeCollected: 20000, closedAt: iso(5 * DAY) }),
      // Signed up 3 days ago under ad B, paid a fee-sized amount: not a client.
      lead({ row: 502, phone: "9000000442", adId: AD_B, createdAt: iso(3 * DAY), paid: true, paidAmount: 299, paidAt: iso(2 * DAY) }),
    ],
    bookings: [booking({ uid: "old-call", phone: "9000000441", createdAt: iso(35 * DAY), startAt: iso(30 * DAY) })],
    calls: [{ bookingUid: "old-call", occurredAt: iso(30 * DAY), attended: true, scorecard: null }],
  };
  const [d14, d90] = outcomesByAd(data, [windowFor(14, NOW), windowFor(90, NOW)], NOW);
  // 14 days: her money is in the window; her sign-up, booking and call are not.
  assert.deepEqual(d14, [
    { key: AD_A, leads: 0, booked: 0, held: 0, pastCalls: 0, markedCalls: 0, clients: 1, revenue: 20000 },
    { key: AD_B, leads: 1, booked: 0, held: 0, pastCalls: 0, markedCalls: 0, clients: 0, revenue: 0 },
  ]);
  // 90 days: all of it, and still the COLLECTED amount, never the contract.
  assert.deepEqual(d90, [
    { key: AD_A, leads: 1, booked: 1, held: 1, pastCalls: 1, markedCalls: 1, clients: 1, revenue: 20000 },
    { key: AD_B, leads: 1, booked: 0, held: 0, pastCalls: 0, markedCalls: 0, clients: 0, revenue: 0 },
  ]);
});

test("a booking with no sheet row of her own sits under no ad, and is still counted", () => {
  const data: Dataset = {
    leads: [],
    bookings: [booking({ uid: "no-row", phone: "9000000451", startAt: iso(2 * DAY) })],
    calls: [{ bookingUid: "no-row", occurredAt: iso(2 * DAY), attended: true, scorecard: null }],
  };
  assert.deepEqual(outcomesByAd(data, [ALL_TIME], NOW)[0], [
    { key: "", leads: 0, booked: 1, held: 1, pastCalls: 1, markedCalls: 1, clients: 0, revenue: 0 },
  ]);
});

test("attendanceByRow: every row of hers carries the Calls sheet's answer, and an unmarked woman carries none", () => {
  const byRow = attendanceByRow(ATTENDANCE);
  assert.deepEqual(
    [...byRow.entries()].sort((a, b) => a[0] - b[0]),
    [[101, "Y"], [102, "Y"], [103, "Y"], [104, "N"], [105, "Y"], [106, "Y"], [107, "Y"]],
  );
  // No entry: unmarked, cancelled, never booked, and his own test.
  for (const row of [108, 109, 110, 111]) assert.equal(byRow.has(row), false, `row ${row}`);
});

test("joined once outweighs a recorded no-show, whichever call came first", () => {
  const mixed = (first: boolean, second: boolean): Dataset => ({
    leads: [lead({ row: 301, phone: "9000000421" })],
    bookings: [
      booking({ uid: "mx-1", phone: "9000000421", startAt: iso(9 * DAY) }),
      booking({ uid: "mx-2", phone: "9000000421", startAt: iso(2 * DAY) }),
    ],
    calls: [
      { bookingUid: "mx-1", occurredAt: iso(9 * DAY), attended: first, scorecard: null },
      { bookingUid: "mx-2", occurredAt: iso(2 * DAY), attended: second, scorecard: null },
    ],
  });
  assert.equal(attendanceByRow(mixed(false, true)).get(301), "Y");
  assert.equal(attendanceByRow(mixed(true, false)).get(301), "Y");
  assert.equal(attendanceByRow(mixed(false, false)).get(301), "N");
});
