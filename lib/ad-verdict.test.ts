/**
 * The per-ad verdict (lib/ad-verdict.ts, DATA-02): judged on held calls once
 * enough past calls have an outcome marked, on bookings until then.
 *
 * Made-up numbers only. Run: `npm test`
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adVerdict,
  BOOKING_BAR,
  BOOKING_KILL_SPEND,
  COVERAGE_MIN,
  HELD_CALL_BAR,
  JUDGED_ON_BOOKINGS,
  LEARNING_SPEND,
} from "./ad-verdict.ts";

test("the bars are the named constants: 500 learning, 1,200 a booking, 3,000 a held call, 80% coverage", () => {
  assert.equal(LEARNING_SPEND, 500);
  assert.equal(BOOKING_BAR, 1200);
  assert.equal(BOOKING_KILL_SPEND, 1500);
  assert.equal(HELD_CALL_BAR, 3000);
  assert.equal(COVERAGE_MIN, 0.8);
  assert.equal(JUDGED_ON_BOOKINGS, "judged on bookings: mark call outcomes to judge on held calls");
});

test("coverage 50%: today's booking rule, and the verdict says outcomes are not marked", () => {
  const scale = adVerdict({ spend: 3000, booked: 5, held: 0, coverage: 0.5 });
  assert.equal(scale.label, "SCALE");
  assert.equal(scale.judgedOn, "bookings_unmarked");
  assert.equal(scale.why, "booking calls at Rs600 - raise budget 20-30% (judged on bookings: mark call outcomes to judge on held calls)");

  const kill = adVerdict({ spend: 2000, booked: 0, held: 0, coverage: 0.5 });
  assert.equal(kill.label, "KILL");
  assert.equal(kill.why, "Rs2000 spent, zero bookings (judged on bookings: mark call outcomes to judge on held calls)");

  const watch = adVerdict({ spend: 4000, booked: 2, held: 2, coverage: 0.79, ctr: 1.5, frequency: 1.2 });
  assert.equal(watch.label, "WATCH");
  assert.equal(watch.why, `delivering - needs bookings to earn SCALE (${JUDGED_ON_BOOKINGS})`);
});

test("coverage 90%, 3 held calls at 2,000 each: SCALE, in the agreed words", () => {
  const v = adVerdict({ spend: 6000, booked: 4, held: 3, coverage: 0.9 });
  assert.equal(v.label, "SCALE");
  assert.equal(v.judgedOn, "held_calls");
  assert.equal(v.why, "held calls at ₹2,000 each. Raise budget 20 to 30%.");
  // Exactly on the bar still earns it; one rupee over does not.
  assert.equal(adVerdict({ spend: HELD_CALL_BAR, booked: 1, held: 1, coverage: 1 }).label, "SCALE");
  assert.equal(adVerdict({ spend: HELD_CALL_BAR + 1, booked: 1, held: 1, coverage: 1 }).label, "WATCH");
});

test("coverage 90%, no held call, 4,000 spent: KILL, in the agreed words", () => {
  const v = adVerdict({ spend: 4000, booked: 3, held: 0, coverage: 0.9 });
  assert.equal(v.label, "KILL");
  assert.equal(v.judgedOn, "held_calls");
  assert.equal(v.why, "₹4,000 spent, no held call.");
  // At or under the bar with no held call yet: watched, not killed.
  assert.equal(adVerdict({ spend: HELD_CALL_BAR, booked: 3, held: 0, coverage: 0.9 }).label, "WATCH");
});

test("spend under 500 is LEARNING whatever the coverage, and carries no suffix", () => {
  for (const coverage of [null, 0, 0.5, 0.9, 1]) {
    const v = adVerdict({ spend: 499, booked: 3, held: 3, coverage });
    assert.equal(v.label, "LEARNING", String(coverage));
    assert.equal(v.why, "under Rs500 spent - too early to judge");
    assert.equal(v.judgedOn, "spend");
  }
  assert.notEqual(adVerdict({ spend: 500, booked: 3, held: 3, coverage: 1 }).label, "LEARNING");
});

test("ten bookings and no held call, coverage 90%: no longer SCALE", () => {
  // On bookings alone this ad was the best in the account: 500 a booking.
  const old = adVerdict({ spend: 5000, booked: 10, held: 0, coverage: 0.5 });
  assert.equal(old.label, "SCALE");
  // Once the outcomes are marked, nobody came.
  const now = adVerdict({ spend: 5000, booked: 10, held: 0, coverage: 0.9 });
  assert.equal(now.label, "KILL");
  assert.equal(now.why, "₹5,000 spent, no held call.");
  // The same bookings on a smaller spend: watched, still not SCALE.
  const small = adVerdict({ spend: 2500, booked: 10, held: 0, coverage: 0.9 });
  assert.equal(small.label, "WATCH");
  assert.equal(small.why, "delivering - needs held calls to earn SCALE");
});

test("the coverage line is 80%: just under it bookings judge, at it held calls do", () => {
  const i = { spend: 5000, booked: 10, held: 0 };
  assert.equal(adVerdict({ ...i, coverage: 0.7999 }).judgedOn, "bookings_unmarked");
  assert.equal(adVerdict({ ...i, coverage: COVERAGE_MIN }).judgedOn, "held_calls");
});

test("no past call yet: bookings judge it, and nothing is asked of him", () => {
  // Three calls booked for later this week, none due yet.
  const ahead = adVerdict({ spend: 3000, booked: 3, held: 0, coverage: null });
  assert.equal(ahead.label, "SCALE");
  assert.equal(ahead.judgedOn, "bookings");
  assert.equal(ahead.why, "booking calls at Rs1000 - raise budget 20-30%");
  // No booking at all.
  const none = adVerdict({ spend: 4000, booked: 0, held: 0, coverage: null });
  assert.equal(none.label, "KILL");
  assert.equal(none.why, "Rs4000 spent, zero bookings");
});

test("WATCH keeps the screen's delivery reasons, in either mode", () => {
  const base = { spend: 4000, booked: 1, held: 1 };
  assert.equal(adVerdict({ ...base, coverage: 1, ctr: 0.42, frequency: 4 }).why, "weak CTR 0.42% - creative not hooking");
  assert.equal(adVerdict({ ...base, coverage: 1, ctr: 1.2, frequency: 3.4 }).why, "frequency 3.4 - fatigue, rotate creative");
  assert.equal(adVerdict({ ...base, coverage: 1, ctr: 1.2, frequency: 2 }).why, "delivering - needs held calls to earn SCALE");
  assert.equal(adVerdict({ ...base, coverage: null, ctr: 0.42 }).why, "weak CTR 0.42% - creative not hooking");
  assert.equal(adVerdict({ ...base, coverage: null }).why, "delivering - needs bookings to earn SCALE");
});

test("no verdict ever points at leads: an ad is judged on calls booked or held", () => {
  const cases = [null, 0.5, 0.9].flatMap((coverage) =>
    [0, 600, 2000, 5000].flatMap((spend) =>
      [0, 2, 10].flatMap((booked) => [0, 2].map((held) => adVerdict({ spend, booked, held, coverage, ctr: 0.5, frequency: 4 }))),
    ),
  );
  assert.equal(cases.length, 72);
  for (const v of cases) assert.doesNotMatch(v.why, /lead/i, v.why);
});
