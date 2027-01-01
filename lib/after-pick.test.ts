/**
 * lib/session-booked-view.ts afterPick(): what /session-booked does with the
 * answer to her tap on a time.
 */
import test from "node:test";
import assert from "node:assert/strict";
import type { FeeState } from "./fee-state.ts";
import { LOADING, afterPick, nextView, type View } from "./session-booked-view.ts";

const NOW = 1_000;
const STAY = { view: null, calendar: false };

test("being booked, or booked: that screen comes, with the answer", () => {
  for (const answer of [{ state: "booking", paid: true }, { state: "booked" }] as FeeState[]) {
    assert.deepEqual(afterPick(answer, NOW), { view: { screen: answer.state, answer, since: null }, calendar: false });
  }
});

test("still open: she stays, and Cal.com's calendar stands there", () => {
  assert.deepEqual(afterPick({ state: "open", paid: true }, NOW), { view: null, calendar: true });
});

test("try again, no answer, or an answer nobody knows: she stays on the times", () => {
  assert.deepEqual(afterPick("failed", NOW), STAY);
  assert.deepEqual(afterPick({ state: "try_again" }, NOW), STAY);
  for (const state of ["ready", "time_taken", "x"]) assert.deepEqual(afterPick({ state } as unknown as FeeState, NOW), STAY, state);
});

test("any other answer: its own screen", () => {
  const others: FeeState[] = [
    { state: "pay", askThyroid: false, why: null }, { state: "not_paid", askThyroid: false },
    { state: "not_now", gate: "nurture_money" }, { state: "expired" }, { state: "no_quiz" },
  ];
  for (const answer of others) assert.deepEqual(afterPick(answer, NOW), { view: { screen: answer.state, answer, since: null }, calendar: false });
  // The two minutes of "checking" begin with this answer.
  const checking: FeeState = { state: "checking" };
  assert.deepEqual(afterPick(checking, NOW), { view: { screen: "checking", answer: checking, since: NOW }, calendar: false });
});

test("nextView() itself still keeps an open calendar open, whatever answer comes", () => {
  const open: View = nextView(LOADING, { state: "open", paid: true }, NOW);
  for (const answer of [null, { state: "booking" }, { state: "booked" }, { state: "checking" }, { state: "expired" }] as (FeeState | null)[]) {
    assert.equal(nextView(open, answer, NOW + 1), open);
  }
});
