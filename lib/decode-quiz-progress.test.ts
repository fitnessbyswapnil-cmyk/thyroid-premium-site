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
import { BUDGET_ANSWERS, BUDGET_DISCUSS, BUDGET_ONE_PAYMENT } from "./budget-answers.ts";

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
const where = (saved: Record<string, string>) => {
  const r = resumeFrom(WITH_BUDGET, { stuck: "1 to 3 years", ...saved });
  return r && { i: r.i, partnerOpen: r.partnerOpen, partner: r.a.partner };
};

test("'after I discuss it at home' with no follow-up answer reopens it at the budget question, and only there", () => {
  assert.deepEqual(where({ budget: BUDGET_DISCUSS }), { i: 1, partnerOpen: true, partner: undefined });
  assert.deepEqual(where({ budget: BUDGET_DISCUSS, partner: YES }), { i: 2, partnerOpen: false, partner: YES });
  // Asked once: a shared decision after it does not owe it again.
  assert.deepEqual(where({ budget: BUDGET_DISCUSS, partner: YES, decision: SHARED }), { i: 3, partnerOpen: false, partner: YES });
  assert.deepEqual(where({ budget: BUDGET_DISCUSS, partner: YES, decision: DECIDES_ALONE }), { i: 3, partnerOpen: false, partner: YES });
  // Another budget answer leaves the follow-up to the decision question.
  assert.deepEqual(where({ budget: BUDGET_ONE_PAYMENT, decision: SHARED }), { i: 2, partnerOpen: true, partner: undefined });
});

test("a saved budget answer from before the ₹20,000 question resumes at the budget question", () => {
  for (const old of ["I can invest ₹50,000", "I can invest ₹30,000", "I can invest ₹15,000", "I'll decide on the call"]) {
    assert.deepEqual(where({ budget: old, decision: DECIDES_ALONE, timing: "This week" }), { i: 1, partnerOpen: false, partner: undefined }, old);
    assert.deepEqual(where({ budget: old, decision: SHARED, partner: YES }), { i: 1, partnerOpen: false, partner: YES }, old);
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
