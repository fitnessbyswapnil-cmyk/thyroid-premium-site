/**
 * lib/her-question.ts: the 5 questions, word for word, the value each one
 * stores, the book that goes with it, and what the device keeps about her.
 * Every value here is made up. Run: `npm test`
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bookOf } from "./books.ts";
import { HER_QUESTIONS, KEPT_KEY, KEPT_MAX_AGE_MS, TIRED, herQuestion, recallHer, rememberHer } from "./her-question.ts";

const NOW = Date.UTC(2027, 0, 1);
const NOTHING = { question: "" };

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

test("the 5 questions: what she reads, what is stored, and the book", () => {
  assert.deepEqual(HER_QUESTIONS.map((h) => [h.ask, h.stored, bookOf(h.book)?.title]), [
    [
      "Why does my weight go up when I eat less?",
      "I eat less, and the weight still goes up",
      "I Eat So Little. Nobody Believes Me.",
    ],
    [
      "Why does it stop after a few kilos?",
      "A little comes off, then it stops",
      "Before Your Weight Comes Back Again",
    ],
    [
      "Why does it come back every time?",
      "It comes off, then comes straight back",
      "Before Your Weight Comes Back Again",
    ],
    [
      "Why am I too tired to keep going?",
      "I am too tired to keep going",
      "Report Says Normal. Body Says No.",
    ],
    [
      "Why can I not keep it up on my own?",
      "I lose motivation on my own",
      "How Many More Mondays?",
    ],
  ]);
});

test("no exclamation mark, no amount, no number of kilos", () => {
  const words = HER_QUESTIONS.map((h) => h.ask).join(" ");
  assert.doesNotMatch(words, /[!₹]|\d+\s*(kg|kilo)/i);
});

test("a question is found by its stored value only", () => {
  for (const h of HER_QUESTIONS) {
    assert.equal(herQuestion(h.stored), h);
    assert.equal(herQuestion(` ${h.stored} `), h, "a cell with spaces around it");
    assert.equal(herQuestion(h.ask), null, "the shown words are never stored");
  }
  for (const other of ["", "Something else", null, undefined, 3, {}]) assert.equal(herQuestion(other), null);
});

test("what is remembered comes back for the same lead id, and a write that names nothing leaves it", () => {
  const st = memory();
  assert.equal(recallHer("dq_1_test", NOW, st), null, "nothing kept yet");
  rememberHer("dq_1_test", { question: TIRED }, NOW, st);
  assert.deepEqual(recallHer("dq_1_test", NOW, st), { question: TIRED });
  rememberHer("dq_1_test", {}, NOW + 1000, st);
  assert.deepEqual(recallHer("dq_1_test", NOW + 1000, st), { question: TIRED });
});

test("another lead id reads nothing, and does not inherit anything when it writes", () => {
  const st = memory();
  rememberHer("dq_1_test", { question: TIRED }, NOW, st);
  assert.equal(recallHer("dq_2_test", NOW, st), null);
  assert.equal(recallHer("", NOW, st), null);
  rememberHer("", { question: TIRED }, NOW, st);
  assert.equal(recallHer("dq_1_test", NOW, st)?.question, TIRED, "no lead id writes nothing");
  rememberHer("dq_2_test", {}, NOW, st);
  assert.deepEqual(recallHer("dq_2_test", NOW, st), NOTHING);
  assert.equal(recallHer("dq_1_test", NOW, st), null);
});

test("older than a week, or dated ahead of the clock: nothing", () => {
  const st = memory();
  rememberHer("dq_1_test", { question: TIRED }, NOW, st);
  assert.equal(recallHer("dq_1_test", NOW + KEPT_MAX_AGE_MS, st)?.question, TIRED);
  assert.equal(recallHer("dq_1_test", NOW + KEPT_MAX_AGE_MS + 1, st), null);
  assert.equal(recallHer("dq_1_test", NOW - 61_000, st), null);
});

test("an unreadable entry is nothing, and an unknown value or part in a good one is left out", () => {
  for (const raw of ["{not json", "null", "[]", "3", '"text"', JSON.stringify({ leadId: "dq_1_test", question: TIRED })]) {
    const st = memory();
    st.setItem(KEPT_KEY, raw);
    assert.equal(recallHer("dq_1_test", NOW, st), null, raw);
  }
  const st = memory();
  st.setItem(KEPT_KEY, JSON.stringify({ leadId: "dq_1_test", at: NOW, question: "Something else", noReport: 1 }));
  assert.deepEqual(recallHer("dq_1_test", NOW, st), NOTHING);
  // An older entry, where the report answer stood beside her question.
  st.setItem(KEPT_KEY, JSON.stringify({ leadId: "dq_1_test", at: NOW, question: TIRED, noReport: true }));
  assert.deepEqual(recallHer("dq_1_test", NOW, st), { question: TIRED });
});

test("private mode: no store, or one that refuses, never throws", () => {
  const refuses = {
    getItem: () => { throw new Error("SecurityError"); },
    setItem: () => { throw new Error("QuotaExceededError"); },
  };
  for (const st of [null, refuses]) {
    assert.doesNotThrow(() => rememberHer("dq_1_test", { question: TIRED }, NOW, st));
    assert.equal(recallHer("dq_1_test", NOW, st), null);
  }
  // No window at all, as on the server.
  assert.doesNotThrow(() => rememberHer("dq_1_test", { question: TIRED }));
  assert.equal(recallHer("dq_1_test"), null);
});
