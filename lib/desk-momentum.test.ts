/**
 * The motivation parts of /admin Today (lib/desk-momentum.ts): the day's
 * progress, the daily line, the month sentence, the next-call countdown and
 * the sale moment. All names and times are made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  istDayKey, stepProgress, progressShare, dailyLine, COACH_LINES, monthLine,
  nextCall, countdownLabel, saleJump,
} from "./desk-momentum.ts";

const T = Date.parse("2026-12-09T06:30:00Z"); // 12:00 IST

test("the day key is India's calendar day, not UTC's", () => {
  assert.equal(istDayKey(Date.parse("2026-12-09T19:00:00Z")), "2026-12-10"); // 00:30 IST
  assert.equal(istDayKey(Date.parse("2026-12-09T18:00:00Z")), "2026-12-09"); // 23:30 IST
});

test("progress: the first count of a day is the total, and clearing an item counts as done", () => {
  let s = stepProgress(null, 8, "2026-12-09");
  assert.deepEqual([s.done, s.total], [0, 8]);
  s = stepProgress(s.store, 5, "2026-12-09");
  assert.deepEqual([s.done, s.total], [3, 8]);
});

test("progress: a new booking grows the total instead of undoing work", () => {
  let s = stepProgress(null, 4, "2026-12-09");
  s = stepProgress(s.store, 2, "2026-12-09"); // 2 done
  s = stepProgress(s.store, 3, "2026-12-09"); // one new item arrived
  assert.deepEqual([s.done, s.total], [2, 5]);
});

test("progress: a new day starts over, and a bad count is treated as zero", () => {
  const s0 = stepProgress(null, 6, "2026-12-08");
  const s1 = stepProgress(s0.store, 3, "2026-12-09");
  assert.deepEqual([s1.done, s1.total], [0, 3]);
  assert.deepEqual(stepProgress(null, -2, "2026-12-09").total, 0);
  assert.equal(progressShare(0, 0), 1);
  assert.equal(progressShare(3, 8), 0.375);
  assert.equal(progressShare(9, 8), 1);
});

test("the daily line holds all day, changes the next day, and goes through every line before repeating", () => {
  assert.equal(dailyLine("2026-12-09"), dailyLine("2026-12-09"));
  assert.notEqual(dailyLine("2026-12-09"), dailyLine("2026-12-10"));
  const seen = new Set<string>();
  for (let i = 0; i < COACH_LINES.length; i++) seen.add(dailyLine(istDayKey(T + i * 86_400_000)));
  assert.equal(seen.size, COACH_LINES.length);
  assert.equal(dailyLine("2026-12-09", []), "");
});

test("no daily line names a price, a health claim, or a famous person", () => {
  for (const l of COACH_LINES) {
    assert.ok(!/₹|\d{2},\d{3}|30,000|cure|diagnos|medic|doctor/i.test(l), l);
    assert.ok(l.length <= 90, `keep it to one line: ${l}`);
  }
});

test("the month sentence", () => {
  assert.equal(monthLine(2, 7), "2 of 7 filled. 5 places left this month.");
  assert.equal(monthLine(6, 7), "6 of 7 filled. One place left this month.");
  assert.equal(monthLine(7, 7), "Sold out. More spend buys a waitlist, not revenue.");
  assert.match(monthLine(0, 7), /^7 places open/);
  assert.equal(monthLine(0, 0), "");
});

test("next call: one in progress wins, else the next one today, never tomorrow's", () => {
  const calls = [
    { name: "Asha Demo", when: new Date(T + 40 * 60_000).toISOString() },
    { name: "Bina Demo", when: new Date(T - 10 * 60_000).toISOString() },
  ];
  assert.deepEqual(nextCall(calls, T), { name: "Bina", at: T - 10 * 60_000, phase: "started" });
  assert.deepEqual(nextCall(calls.slice(0, 1), T)?.phase, "upcoming");
  assert.equal(nextCall([{ name: "Asha Demo", when: new Date(T + 20 * 3_600_000).toISOString() }], T), null);
  assert.equal(nextCall([{ name: "Asha Demo", when: new Date(T - 70 * 60_000).toISOString() }], T), null);
  assert.equal(nextCall([{ name: "Asha", when: "not a date" }], T), null);
});

test("countdown words", () => {
  assert.equal(countdownLabel({ name: "A", at: T + 42 * 60_000, phase: "upcoming" }, T), "in 42 min");
  assert.equal(countdownLabel({ name: "A", at: T + 65 * 60_000, phase: "upcoming" }, T), "in 1 hr 5 min");
  assert.equal(countdownLabel({ name: "A", at: T + 120 * 60_000, phase: "upcoming" }, T), "in 2 hr");
  assert.equal(countdownLabel({ name: "A", at: T + 10_000, phase: "upcoming" }, T), "in 1 min");
  assert.equal(countdownLabel({ name: "A", at: T - 12 * 60_000, phase: "started" }, T), "started 12 min ago");
  assert.equal(countdownLabel({ name: "A", at: T - 10_000, phase: "started" }, T), "started just now");
});

test("the sale moment fires only on a rise seen within the visit", () => {
  assert.equal(saleJump(null, 55_000), null);
  assert.equal(saleJump(25_000, 55_000), 30_000);
  assert.equal(saleJump(55_000, 55_000), null);
  assert.equal(saleJump(55_000, 25_000), null);
});
