/**
 * lib/her-question.ts: the 5 questions, word for word, the value each one
 * stores, the book that goes with it, and what the device keeps about her.
 * Every value here is made up. Run: `npm test`
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bookOf } from "./books.ts";
import { HER_QUESTIONS, KEPT_KEY, KEPT_MAX_AGE_MS, NO_REPORT_LINE, TABLET_LINE, TIRED, herQuestion, recallHer, rememberHer } from "./her-question.ts";

const NOW = Date.UTC(2027, 0, 1);
const SLOT = "2027-01-05T13:30:00.000Z";
const NOTHING = { question: "", tablet: false, noReport: false, slot: "" };

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

test("the 5 questions: what she reads, what is stored, what he says, and the book", () => {
  assert.deepEqual(HER_QUESTIONS.map((h) => [h.ask, h.stored, h.now, h.notYet, bookOf(h.book)?.title]), [
    [
      "Why does my weight go up when I eat less?",
      "I eat less, and the weight still goes up",
      "When you eat much less, your body also burns less. An underactive thyroid can lower it further.",
      "Which of the two is bigger for you. For that I need your report and your normal day of food.",
      "Why Your Weight Is Stuck",
    ],
    [
      "Why does it stop after a few kilos?",
      "A little comes off, then it stops",
      "A smaller body needs less food, and it protects itself when food drops. So the same plan stops working.",
      "What to change first for you: food, muscle, sleep or timing.",
      "Why Your Weight Is Stuck",
    ],
    [
      "Why does it come back every time?",
      "It comes off, then comes straight back",
      "A strict diet makes you hungrier and your body burns less. When the diet ends, the weight returns.",
      "What you can keep doing on a normal working day.",
      "Roti, Rice and Thyroid",
    ],
    [
      "Why am I too tired to keep going?",
      "I am too tired to keep going",
      "Tiredness can come from thyroid, low iron, low B12, poor sleep or too little food. They feel the same.",
      "Which one fits you. Your report can show some of them.",
      "The 7-Day Energy Diary",
    ],
    [
      "Why can I not keep it up on my own?",
      "I lose motivation on my own",
      "Most plans ask for willpower every day. Busy weeks break them, not you.",
      "Which part of your week breaks the plan, and what to do in that week.",
      "The 7-Day Energy Diary",
    ],
  ]);
  assert.equal(TABLET_LINE, "The tablet replaces the hormone. It is not a weight-loss medicine.");
  assert.equal(NO_REPORT_LINE, "No report? I tell you which tests to ask your doctor about.");
});

test("the doctor line goes with the tired question and no other", () => {
  assert.deepEqual(HER_QUESTIONS.filter((h) => h.care).map((h) => [h.stored, h.care]), [[TIRED, "If it is new or strong, see your doctor first."]]);
});

test("no exclamation mark, no amount, no number of kilos", () => {
  const words = [...HER_QUESTIONS.flatMap((h) => [h.ask, h.now, h.notYet, h.care ?? ""]), TABLET_LINE, NO_REPORT_LINE].join(" ");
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

test("what is remembered comes back for the same lead id, and a later part leaves the rest", () => {
  const st = memory();
  assert.equal(recallHer("dq_1_test", NOW, st), null, "nothing kept yet");
  rememberHer("dq_1_test", { question: TIRED, tablet: true, noReport: true }, NOW, st);
  assert.deepEqual(recallHer("dq_1_test", NOW, st), { question: TIRED, tablet: true, noReport: true, slot: "" });
  rememberHer("dq_1_test", { slot: SLOT }, NOW + 1000, st);
  assert.deepEqual(recallHer("dq_1_test", NOW + 1000, st), { question: TIRED, tablet: true, noReport: true, slot: SLOT });
  rememberHer("dq_1_test", { slot: "" }, NOW + 2000, st);
  assert.equal(recallHer("dq_1_test", NOW + 2000, st)?.slot, "", "a time can be taken away again");
});

test("another lead id reads nothing, and does not inherit anything when it writes", () => {
  const st = memory();
  rememberHer("dq_1_test", { question: TIRED, tablet: true, slot: SLOT }, NOW, st);
  assert.equal(recallHer("dq_2_test", NOW, st), null);
  assert.equal(recallHer("", NOW, st), null);
  rememberHer("", { question: TIRED }, NOW, st);
  assert.equal(recallHer("dq_1_test", NOW, st)?.slot, SLOT, "no lead id writes nothing");
  rememberHer("dq_2_test", { noReport: true }, NOW, st);
  assert.deepEqual(recallHer("dq_2_test", NOW, st), { ...NOTHING, noReport: true });
  assert.equal(recallHer("dq_1_test", NOW, st), null);
});

test("older than a week, or dated ahead of the clock: nothing", () => {
  const st = memory();
  rememberHer("dq_1_test", { question: TIRED }, NOW, st);
  assert.equal(recallHer("dq_1_test", NOW + KEPT_MAX_AGE_MS, st)?.question, TIRED);
  assert.equal(recallHer("dq_1_test", NOW + KEPT_MAX_AGE_MS + 1, st), null);
  assert.equal(recallHer("dq_1_test", NOW - 61_000, st), null);
});

test("an unreadable entry is nothing, and an unknown value in a good one is left out", () => {
  for (const raw of ["{not json", "null", "[]", "3", '"text"', JSON.stringify({ leadId: "dq_1_test", question: TIRED })]) {
    const st = memory();
    st.setItem(KEPT_KEY, raw);
    assert.equal(recallHer("dq_1_test", NOW, st), null, raw);
  }
  const st = memory();
  st.setItem(KEPT_KEY, JSON.stringify({ leadId: "dq_1_test", at: NOW, question: "Something else", tablet: "yes", noReport: 1, slot: 5 }));
  assert.deepEqual(recallHer("dq_1_test", NOW, st), NOTHING);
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
