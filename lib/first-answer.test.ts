/**
 * The one-tap start's answer travels in the tab's storage, not in the page
 * address (QZ-07).
 *
 * readFirstAnswer accepts a stored tap only when it answers the quiz's FIRST
 * question with one of that question's own options. The first question is
 * whatever the list starts with: nothing here knows a position in the list
 * other than "first", and nothing breaks when a question is added after it.
 *
 * The second half reads the page, the form and the quiz as text.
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

// A made-up question list in the quiz's shape. The first entry is the real
// first question, so the options are the ones the page offers.
const QUESTIONS = [
  { id: FIRST_QUESTION.id, options: FIRST_QUESTION.options },
  { id: "second", options: ["Yes", "No"] },
  { id: "third", options: ["Now", "Later"] },
];

test("a listed option of the first question is returned", () => {
  for (const value of FIRST_QUESTION.options) {
    const st = memStore();
    assert.equal(writeFirstAnswer(st, { id: FIRST_QUESTION.id, value }), true);
    assert.equal(readFirstAnswer(st, QUESTIONS), value);
  }
});

test("any other text is null: an unknown option, another question's option, an empty value", () => {
  for (const value of ["More than 30 years", "Yes", "less than 6 months", " 1 to 3 years", "<b>1 to 3 years</b>"]) {
    const st = memStore();
    writeFirstAnswer(st, { id: FIRST_QUESTION.id, value });
    assert.equal(readFirstAnswer(st, QUESTIONS), null, value);
  }
  const st = memStore();
  assert.equal(writeFirstAnswer(st, { id: FIRST_QUESTION.id, value: "" }), false, "an empty tap is not stored");
  assert.equal(st.m.size, 0);
});

test("an answer filed under another question's id is null, even when the text is a first-question option", () => {
  const st = memStore();
  writeFirstAnswer(st, { id: "second", value: FIRST_QUESTION.options[0] });
  assert.equal(readFirstAnswer(st, QUESTIONS), null);
  writeFirstAnswer(st, { id: "second", value: "Yes" });
  assert.equal(readFirstAnswer(st, QUESTIONS), null, "only the first question can be answered this way");
});

test("it reads the list's first question, and still works when a question is added at the end", () => {
  const value = FIRST_QUESTION.options[FIRST_QUESTION.options.length - 1];
  const st = memStore();
  writeFirstAnswer(st, { id: FIRST_QUESTION.id, value });
  const longer = [...QUESTIONS, { id: "added_later", options: ["A", "B"] }];
  assert.equal(readFirstAnswer(st, longer), value);
  assert.equal(readFirstAnswer(st, [...longer, { id: "and_another", options: [value] }]), value);
  // A different question in first place: the stored tap no longer applies.
  assert.equal(readFirstAnswer(st, [{ id: "new_opener", options: [value] }, ...QUESTIONS]), null);
  assert.equal(readFirstAnswer(st, []), null, "no questions, no answer");
});

test("nothing stored, an unreadable entry or a refusing store all read as null, without throwing", () => {
  assert.equal(readFirstAnswer(memStore(), QUESTIONS), null);
  assert.equal(readFirstAnswer(null, QUESTIONS), null);
  for (const raw of ["{not json", "null", "[]", '"1 to 3 years"', JSON.stringify({ id: FIRST_QUESTION.id }), JSON.stringify({ id: FIRST_QUESTION.id, value: 3 })]) {
    const st = memStore();
    st.setItem(FIRST_ANSWER_KEY, raw);
    assert.equal(readFirstAnswer(st, QUESTIONS), null, raw);
  }
  assert.doesNotThrow(() => readFirstAnswer(THROWS, QUESTIONS));
  assert.equal(readFirstAnswer(THROWS, QUESTIONS), null);
  assert.equal(writeFirstAnswer(THROWS, { id: FIRST_QUESTION.id, value: FIRST_QUESTION.options[0] }), false);
  assert.equal(writeFirstAnswer(null, { id: FIRST_QUESTION.id, value: FIRST_QUESTION.options[0] }), false);
  assert.doesNotThrow(() => clearFirstAnswer(THROWS));
  assert.doesNotThrow(() => clearFirstAnswer(null));
});

test("reading leaves the entry; clearing removes it, so a reload cannot answer twice", () => {
  const st = memStore();
  const value = FIRST_QUESTION.options[0];
  writeFirstAnswer(st, { id: FIRST_QUESTION.id, value });
  assert.equal(readFirstAnswer(st, QUESTIONS), value);
  assert.equal(readFirstAnswer(st, QUESTIONS), value, "the two effects in the quiz both see it");
  clearFirstAnswer(st);
  assert.equal(readFirstAnswer(st, QUESTIONS), null);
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

test("the quiz takes the stored tap first, by value, removes it, then falls back to the older link", () => {
  const start = QUIZ.indexOf("const prefilled = useRef(false);");
  const effect = QUIZ.slice(start, QUIZ.indexOf("}, [autostart, i, pick]);", start));
  assert.ok(start > 0 && effect.length > 0);
  const read = effect.indexOf("const tapped = readFirstAnswer(tapStore, QUESTIONS);");
  const clear = effect.indexOf("clearFirstAnswer(tapStore);");
  const fallback = effect.indexOf("const v = tapped ?? fromUrl;");
  const picked = effect.indexOf("pick(first, v);");
  assert.ok(read > 0 && clear > read && fallback > clear && picked > fallback, "read, remove, fall back, pick");
  assert.match(effect, /const first = QUESTIONS\[0\];/);
  assert.match(effect, /if \(!v \|\| !first\.options\.includes\(v\)\) return;/, "accepted by value, from the first question's own options");
  // The address is only rewritten when it carried the older param.
  assert.match(effect, /if \(fromUrl\) window\.history\.replaceState\(null, "", window\.location\.pathname\);/);
  // No position in the list other than the first is named anywhere near it.
  assert.doesNotMatch(effect, /QUESTIONS\[[1-9]/);
});

test("a fresh one-tap start drops her older saved taps, whichever way the tap arrived", () => {
  assert.match(
    QUIZ,
    /if \(url\.get\(QUESTIONS\[0\]\.id\) \|\| readFirstAnswer\(firstAnswerStore\(\), QUESTIONS\)\) \{ clearProgress\(store\); return; \}/,
  );
  // That effect is declared before the one that removes the entry.
  assert.ok(QUIZ.indexOf("readFirstAnswer(firstAnswerStore(), QUESTIONS)") < QUIZ.indexOf("clearFirstAnswer(tapStore);"));
});
