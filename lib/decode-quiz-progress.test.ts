/**
 * A reload of the /decode quiz must put her back where she was, and must
 * never resume from a remembered index (AGENTS.md: a hardcoded index once
 * silently discarded an answer when a question was added).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  PROGRESS_KEY,
  PROGRESS_MAX_AGE_MS,
  clearProgress,
  loadProgress,
  resumeFrom,
  saveProgress,
} from "./decode-quiz-progress.ts";
import { DECIDES_ALONE, PARTNER_ON_CALL_OPTIONS } from "./decode-commitment.ts";
import { BUDGET_30_TO_50, BUDGET_ANSWERS, BUDGET_DISCUSS, BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS } from "./budget-answers.ts";

const QS = [
  { id: "stuck", options: ["Under 6 months", "1 to 3 years"] },
  { id: "age", options: ["28 to 35", "36 to 45"] },
  { id: "decision", options: [DECIDES_ALONE, "No, my husband decides"] },
  { id: "timing", options: ["This week", "In a few months"] },
];

function memoryStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
  };
}

test("she resumes at the first question with no answer", () => {
  assert.deepEqual(resumeFrom(QS, { stuck: "1 to 3 years" }), {
    a: { stuck: "1 to 3 years" }, i: 1, partnerOpen: false,
  });
});

test("all answered lands on the gate, never past it", () => {
  const r = resumeFrom(QS, { stuck: "1 to 3 years", age: "28 to 35", decision: DECIDES_ALONE, timing: "This week" });
  assert.equal(r?.i, QS.length);
});

test("a shared money decision with no follow-up answer reopens the follow-up", () => {
  const r = resumeFrom(QS, { stuck: "1 to 3 years", age: "28 to 35", decision: "No, my husband decides" });
  assert.deepEqual(r && { i: r.i, partnerOpen: r.partnerOpen }, { i: 2, partnerOpen: true });
  const answered = resumeFrom(QS, {
    stuck: "1 to 3 years", age: "28 to 35", decision: "No, my husband decides",
    partner: PARTNER_ON_CALL_OPTIONS[0].label,
  });
  assert.deepEqual(answered && { i: answered.i, partnerOpen: answered.partnerOpen }, { i: 3, partnerOpen: false });
});

test("answers the current quiz no longer offers are dropped and asked again", () => {
  const r = resumeFrom(QS, { stuck: "an old label", age: "28 to 35", gone: "x" });
  assert.deepEqual(r, { a: { age: "28 to 35" }, i: 0, partnerOpen: false });
  assert.equal(resumeFrom(QS, { stuck: "an old label" }), null);
});

test("a partner answer is kept only where the follow-up was owed", () => {
  const r = resumeFrom(QS, { stuck: "1 to 3 years", decision: DECIDES_ALONE, partner: PARTNER_ON_CALL_OPTIONS[0].label });
  assert.equal(r?.a.partner, undefined);
});

// The budget question comes before the decision one, as in the quiz.
const WITH_BUDGET = [QS[0], { id: "budget", options: BUDGET_ANSWERS }, QS[2], QS[3]];
const SHARED = QS[2].options[1];
const YES = PARTNER_ON_CALL_OPTIONS[0].label;
const where = (saved: Record<string, string>, questions = WITH_BUDGET) => {
  const r = resumeFrom(questions, { stuck: "1 to 3 years", ...saved });
  return r && { i: r.i, partnerOpen: r.partnerOpen, partner: r.a.partner };
};

test("where 'after I discuss it at home' is offered, the follow-up it owes reopens at the budget question, and only there", () => {
  // The quiz offered it from 24 to 28-Dec-2026.
  const offered = [QS[0], { id: "budget", options: [...BUDGET_ANSWERS, BUDGET_DISCUSS] }, QS[2], QS[3]];
  assert.deepEqual(where({ budget: BUDGET_DISCUSS }, offered), { i: 1, partnerOpen: true, partner: undefined });
  assert.deepEqual(where({ budget: BUDGET_DISCUSS, partner: YES }, offered), { i: 2, partnerOpen: false, partner: YES });
  // Asked once: a shared decision after it does not owe it again.
  assert.deepEqual(where({ budget: BUDGET_DISCUSS, partner: YES, decision: SHARED }, offered), { i: 3, partnerOpen: false, partner: YES });
  assert.deepEqual(where({ budget: BUDGET_DISCUSS, partner: YES, decision: DECIDES_ALONE }, offered), { i: 3, partnerOpen: false, partner: YES });
  // Another budget answer leaves the follow-up to the decision question.
  assert.deepEqual(where({ budget: BUDGET_30_TO_50, decision: SHARED }, offered), { i: 2, partnerOpen: true, partner: undefined });
});

test("each of today's four budget answers resumes past the budget question, and only the decision opens the follow-up", () => {
  assert.equal(BUDGET_ANSWERS.length, 4);
  for (const budget of BUDGET_ANSWERS) {
    assert.deepEqual(resumeFrom(WITH_BUDGET, { stuck: "1 to 3 years", budget }), {
      a: { stuck: "1 to 3 years", budget }, i: 2, partnerOpen: false,
    }, budget);
    assert.deepEqual(where({ budget, decision: SHARED }), { i: 2, partnerOpen: true, partner: undefined }, budget);
    assert.deepEqual(where({ budget, decision: SHARED, partner: YES }), { i: 3, partnerOpen: false, partner: YES }, budget);
    assert.deepEqual(where({ budget, decision: DECIDES_ALONE, timing: "This week" }), { i: 4, partnerOpen: false, partner: undefined }, budget);
  }
});

test("a saved budget answer the quiz no longer offers is asked again, with her other answers kept", () => {
  const others = { stuck: "1 to 3 years", decision: DECIDES_ALONE, timing: "This week" };
  for (const old of [
    BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS, BUDGET_DISCUSS,
    "I can invest ₹50,000", "I can invest ₹30,000", "I can invest ₹15,000", "I'll decide on the call",
  ]) {
    assert.deepEqual(resumeFrom(WITH_BUDGET, { ...others, budget: old }), { a: others, i: 1, partnerOpen: false }, old);
    assert.deepEqual(where({ budget: old }), { i: 1, partnerOpen: false, partner: undefined }, old);
    // Asked after the decision question, so it is still hers.
    if (old !== BUDGET_DISCUSS) {
      assert.deepEqual(where({ budget: old, decision: SHARED, partner: YES }), { i: 1, partnerOpen: false, partner: YES }, old);
    }
  }
});

test("a follow-up answer given after 'after I discuss it at home' goes with it", () => {
  // The rule withAnswer keeps on every tap: the answer belongs to the place it
  // was asked in, and she is asked again where it now belongs.
  for (const { label } of PARTNER_ON_CALL_OPTIONS) {
    const saved = { budget: BUDGET_DISCUSS, partner: label };
    const again = { i: 1, partnerOpen: false, partner: undefined };
    assert.deepEqual(where(saved), again, label);
    assert.deepEqual(where({ ...saved, decision: DECIDES_ALONE, timing: "This week" }), again, label);
    assert.deepEqual(where({ ...saved, decision: SHARED, timing: "This week" }), again, label);
  }
});

test("saved taps round-trip, and expire after a day", () => {
  const s = memoryStore();
  const now = 1_000_000_000;
  saveProgress(s, { stuck: "1 to 3 years" }, now);
  assert.equal(loadProgress(s, QS, now + 60_000)?.i, 1);
  assert.equal(loadProgress(s, QS, now + PROGRESS_MAX_AGE_MS + 1), null);
  assert.equal(s.raw.has(PROGRESS_KEY), false, "an expired save is removed");
});

test("broken or refusing storage costs her nothing", () => {
  const s = memoryStore();
  s.setItem(PROGRESS_KEY, "{not json");
  assert.equal(loadProgress(s, QS), null);
  assert.equal(loadProgress(null, QS), null);
  const refusing = {
    getItem: () => { throw new Error("denied"); },
    setItem: () => { throw new Error("denied"); },
    removeItem: () => { throw new Error("denied"); },
  };
  assert.doesNotThrow(() => saveProgress(refusing, { stuck: "1 to 3 years" }));
  assert.doesNotThrow(() => clearProgress(refusing));
  assert.equal(loadProgress(refusing, QS), null);
});

test("the quiz never stores her name or number with the taps", () => {
  const quiz = readFileSync(join(import.meta.dirname, "..", "app/decode/DecodeQuiz.tsx"), "utf8");
  const calls = [...quiz.matchAll(/saveProgress\(([^)]*)\)/g)].map((m) => m[1]);
  assert.ok(calls.length > 0, "the quiz saves progress");
  for (const args of calls) assert.doesNotMatch(args, /gate|phone|name/);
});
