/**
 * The one-tap start's answer travels in the tab's storage, not in the page
 * address (QZ-07).
 *
 * readFirstAnswer accepts a stored tap only when it answers the one question
 * the page asks, with one of that question's own options. The quiz hands that
 * question over by its id, so nothing here knows a position in the list.
 *
 * The second half reads the page, the form and the quiz as text. What the quiz
 * does with the tap is walked in lib/decode-quiz-walk.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FIRST_ANSWER_KEY, clearFirstAnswer, readFirstAnswer, writeFirstAnswer } from "./first-answer.ts";
import { FIRST_QUESTION } from "../app/decode/first-question.ts";

function memStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
}
const THROWS = {
  getItem: () => { throw new Error("SecurityError"); },
  setItem: () => { throw new Error("SecurityError"); },
  removeItem: () => { throw new Error("SecurityError"); },
};

// A made-up question list in the quiz's shape. The question the page asks is
// not the first one in it.
const QUESTIONS = [
  { id: "opener", options: ["Yes", "No"] },
  { id: FIRST_QUESTION.id, options: FIRST_QUESTION.options },
  { id: "third", options: ["Now", "Later"] },
];
const ASKED = QUESTIONS.find((q) => q.id === FIRST_QUESTION.id);

test("a listed option of the page's question is returned", () => {
  for (const value of FIRST_QUESTION.options) {
    const st = memStore();
    assert.equal(writeFirstAnswer(st, { id: FIRST_QUESTION.id, value }), true);
    assert.equal(readFirstAnswer(st, ASKED), value);
  }
});

test("any other text is null: an unknown option, another question's option, an empty value", () => {
  for (const value of ["More than 30 years", "Yes", "less than 6 months", " 1 to 3 years", "<b>1 to 3 years</b>"]) {
    const st = memStore();
    writeFirstAnswer(st, { id: FIRST_QUESTION.id, value });
    assert.equal(readFirstAnswer(st, ASKED), null, value);
  }
  const st = memStore();
  assert.equal(writeFirstAnswer(st, { id: FIRST_QUESTION.id, value: "" }), false, "an empty tap is not stored");
  assert.equal(st.m.size, 0);
});

test("an answer filed under another question's id is null, even when the text is one of this question's options", () => {
  const st = memStore();
  writeFirstAnswer(st, { id: "opener", value: FIRST_QUESTION.options[0] });
  assert.equal(readFirstAnswer(st, ASKED), null);
  writeFirstAnswer(st, { id: "opener", value: "Yes" });
  assert.equal(readFirstAnswer(st, ASKED), null, "only the page's question can be answered this way");
});

test("the same tap reads as an answer to its own question only, and no question is no answer", () => {
  const value = FIRST_QUESTION.options[FIRST_QUESTION.options.length - 1];
  const st = memStore();
  writeFirstAnswer(st, { id: FIRST_QUESTION.id, value });
  assert.equal(readFirstAnswer(st, ASKED), value);
  assert.equal(readFirstAnswer(st, { id: "another", options: [value] }), null);
  assert.equal(readFirstAnswer(st, undefined), null, "the quiz no longer asks it");
});

test("nothing stored, an unreadable entry or a refusing store all read as null, without throwing", () => {
  assert.equal(readFirstAnswer(memStore(), ASKED), null);
  assert.equal(readFirstAnswer(null, ASKED), null);
  for (const raw of ["{not json", "null", "[]", '"1 to 3 years"', JSON.stringify({ id: FIRST_QUESTION.id }), JSON.stringify({ id: FIRST_QUESTION.id, value: 3 })]) {
    const st = memStore();
    st.setItem(FIRST_ANSWER_KEY, raw);
    assert.equal(readFirstAnswer(st, ASKED), null, raw);
  }
  assert.doesNotThrow(() => readFirstAnswer(THROWS, ASKED));
  assert.equal(readFirstAnswer(THROWS, ASKED), null);
  assert.equal(writeFirstAnswer(THROWS, { id: FIRST_QUESTION.id, value: FIRST_QUESTION.options[0] }), false);
  assert.equal(writeFirstAnswer(null, { id: FIRST_QUESTION.id, value: FIRST_QUESTION.options[0] }), false);
  assert.doesNotThrow(() => clearFirstAnswer(THROWS));
  assert.doesNotThrow(() => clearFirstAnswer(null));
});

test("reading leaves the entry; clearing removes it, so a reload cannot answer twice", () => {
  const st = memStore();
  const value = FIRST_QUESTION.options[0];
  writeFirstAnswer(st, { id: FIRST_QUESTION.id, value });
  assert.equal(readFirstAnswer(st, ASKED), value);
  assert.equal(readFirstAnswer(st, ASKED), value, "the two effects in the quiz both see it");
  clearFirstAnswer(st);
  assert.equal(readFirstAnswer(st, ASKED), null);
  assert.equal(st.m.size, 0);
});

test("only the question id and the tapped option are stored: no name, no number, no other answer", () => {
  const st = memStore();
  writeFirstAnswer(st, { id: FIRST_QUESTION.id, value: FIRST_QUESTION.options[1] });
  assert.deepEqual(JSON.parse(st.m.get(FIRST_ANSWER_KEY)!), { id: FIRST_QUESTION.id, value: FIRST_QUESTION.options[1] });
  assert.deepEqual([...st.m.keys()], [FIRST_ANSWER_KEY]);
});

// ── Source: the page, the form and the quiz ─────────────────────────────────
const root = (p: string) => join(import.meta.dirname, "..", p);
const code = (src: string) =>
  src.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const PAGE = code(readFileSync(root("app/decode/page.tsx"), "utf8"));
const FORM = code(readFileSync(root("app/decode/OneTapForm.tsx"), "utf8"));
const QUIZ = code(readFileSync(root("app/decode/DecodeQuiz.tsx"), "utf8"));

test("the form stores the tap and opens the quiz at a bare address", () => {
  assert.match(FORM, /^"use client";/);
  const submit = FORM.slice(FORM.indexOf("function onSubmit("), FORM.indexOf("return ("));
  assert.match(submit, /e\.preventDefault\(\);/);
  assert.match(submit, /writeFirstAnswer\(store, \{ id: questionId, value \}\)/);
  assert.match(submit, /window\.location\.href = "\/decode\/quiz";/);
  assert.doesNotMatch(FORM, /\/decode\/quiz\?|URLSearchParams|encodeURIComponent/, "nothing is added to the address");
  assert.equal([...FORM.matchAll(/window\.location/g)].length, 1, "one way out");
  // The plain form is still there for a browser without script.
  assert.match(FORM, /<form action="\/decode\/quiz" method="get" className=\{className\}/);
  // And it sends nothing anywhere.
  assert.doesNotMatch(FORM, /\bfetch\(|sendBeacon|pushDL|dataLayer/);
});

test("the page gives the form the first question's id from the shared module, never a typed one", () => {
  assert.match(PAGE, /<OneTapForm questionId=\{FIRST_QUESTION\.id\} className="one-tap-form /);
  assert.match(PAGE, /name=\{FIRST_QUESTION\.id\}/);
  assert.doesNotMatch(PAGE, /questionId="/);
});

test("the quiz finds the page's question by id, and removes the tap only after both readings", () => {
  const readings = [...QUIZ.matchAll(/readFirstAnswer\(/g)].map((m) => m.index);
  assert.ok(readings.length > 0, "the quiz reads the tap");
  assert.ok(QUIZ.indexOf("clearFirstAnswer(") > readings.at(-1)!, "read, then removed");
  assert.doesNotMatch(QUIZ, /readFirstAnswer\([^;]*?, QUESTIONS\)/, "one question is handed over, not the list");
  assert.doesNotMatch(QUIZ, /QUESTIONS\[\d+\]/, "no question is looked up by a literal position");
});
