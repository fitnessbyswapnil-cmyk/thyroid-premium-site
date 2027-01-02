/**
 * The /decode quiz survived a reorder. These tests exist so the next one does
 * too.
 *
 * Reordering that array is safe ONLY because nothing downstream is positional:
 * scoring matches on id, the sheet writes by key, the timing gate reads
 * a.timing, and the commitment follow-up names its question by id. The whole
 * risk lives in the option LABELS — each one is both a stored sheet value and
 * a scoring input, so moving a question is free and rewording its answers is
 * not. AGENTS.md records the last time this went wrong: a hardcoded question
 * index silently discarded the final answer when a question was added.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { scoreBooking } from "./lead-score.ts";
import { BUDGET_ANSWERS } from "./budget-answers.ts";
import { HER_QUESTIONS, TIRED } from "./her-question.ts";

const QUIZ = readFileSync(
  join(import.meta.dirname, "..", "app/decode/DecodeQuiz.tsx"),
  "utf8",
);

type Question = { id: string; q: string; options: string[]; shown?: string[] };

/** The question array as the file declares it, in file order. It is run, with
 *  the two lists the quiz imports: lib/budget-answers.ts and lib/her-question.ts. */
const QUESTIONS: Question[] = (() => {
  const start = QUIZ.indexOf("const QUESTIONS: Q[] = [");
  const source = QUIZ.slice(start, QUIZ.indexOf("\n];", start) + 3);
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Function("BUDGET_ANSWERS", "HER_QUESTIONS", `${js}; return QUESTIONS;`)(BUDGET_ANSWERS, HER_QUESTIONS);
})();
const ids = QUESTIONS.map((q) => q.id);
const byId = (id: string) => QUESTIONS.find((q) => q.id === id);

test("her question comes first, then her story, about her, and her next step", () => {
  assert.deepEqual(ids, [
    "pattern", "stuck", "diagnosis", "age",
    "goal", "report", "tried", "city", "profession",
    "budget", "decision", "timing",
  ]);
});

test("her question: she reads the 5 questions, and the old answers are what is stored", () => {
  const pattern = byId("pattern")!;
  assert.equal(pattern.q, "What do you want answered first?");
  assert.deepEqual(pattern.options, HER_QUESTIONS.map((h) => h.stored));
  assert.deepEqual(pattern.shown, HER_QUESTIONS.map((h) => h.ask));
  assert.deepEqual(QUESTIONS.filter((q) => q.shown).map((q) => q.id), ["pattern"], "every other button shows what it stores");
});

test("the two questions she may not want to answer sit in the second half", () => {
  const half = ids.length / 2;
  for (const sensitive of ["budget", "decision"]) {
    assert.ok(
      ids.indexOf(sensitive) >= half,
      `${sensitive} must come after she has invested some taps`,
    );
  }
});

test("no option label changed when the order did", () => {
  // Each of these is a value written to the sheet AND an input to scoring.
  // Reordering questions is free; rewording an answer is not.
  const EXPECTED: Record<string, string[]> = {
    stuck: ["Less than 6 months", "6 months to 1 year", "1 to 3 years", "More than 3 years"],
    pattern: [
      "I eat less, and the weight still goes up",
      "A little comes off, then it stops",
      "It comes off, then comes straight back",
      TIRED,
      "I lose motivation on my own",
    ],
    diagnosis: [
      "Yes, hypothyroid and on medication",
      "Yes, hypothyroid but not on medication",
      "Not tested, but I think so",
      "No",
    ],
    age: ["Under 30", "30 to 35", "36 to 40", "41 to 50", "Over 50"],
    goal: ["Under 5 kg", "5 to 10 kg", "10 to 15 kg", "15 to 20 kg", "More than 20 kg"],
    report: ["Yes, from the last 6 months", "Yes, but it is older", "No, I have not done one"],
    tried: ["No, never", "Yes, under ₹10,000", "Yes, ₹10,000 to ₹25,000", "Yes, more than ₹25,000"],
    // Reworded on purpose on 28-Dec-2026 (owner): the question asks how much
    // she can invest and these are the ranges. The older answers are still
    // read for past leads. "I'll decide on the call" came back on 2-Jan-2027
    // (owner), with the text it had. "Not right now", the one budget answer a
    // gate can read (lib/decode-gate.ts), kept its text and its last place.
    budget: ["₹20,000 to ₹30,000", "₹30,000 to ₹50,000", "₹50,000 or more", "I'll decide on the call", "Not right now"],
    decision: ["Yes, I decide on my own", "No, I need to discuss it with my spouse or family"],
    timing: ["This week", "This month", "In a month or two", "Just exploring for now"],
  };
  const found = Object.fromEntries(QUESTIONS.map((q) => [q.id, [...q.options]]));
  for (const [id, options] of Object.entries(EXPECTED)) {
    assert.deepEqual(found[id], options, `${id}'s answers must not change`);
  }
  assert.equal(QUESTIONS.length, 12);
});

test("the budget question asks how much she can invest", () => {
  assert.equal(byId("budget")?.q, "If the call gives you a clear roadmap, how much can you invest in your coaching?");
});

test("the partner question follows the helper, for the budget and the decision alike", () => {
  // Which question it comes after is decided in one place
  // (lib/decode-commitment partnerAskedAfter), never by a second rule here.
  assert.match(QUIZ, /setA\(\(prev\) => withAnswer\(prev, q\.id, value\)\);/);
  assert.match(QUIZ, /if \(partnerAskedAfter\(\{ \.\.\.a, \[q\.id\]: value \}\) === q\.id\) \{\s*setPartnerOpen\(true\);\s*return;/);
  assert.match(QUIZ, /const showPartner = !!q && partnerOpen && partnerAskedAfter\(a\) === q\.id;/);
  assert.match(QUIZ, /const toPartner = partnerAskedAfter\(a\) === QUESTIONS\[\w+\]\.id && !!a\.partner;/);
  assert.match(QUIZ, /partnerOnCall: partnerOnCallValue\(a, a\.partner\),/);
  assert.doesNotMatch(QUIZ, /q\.id === "decision"|needsPartnerQuestion/);
  // The event keeps its name and its fields wherever the question is asked.
  assert.equal((QUIZ.match(/pushDL\(\{ event: "decode_quiz_answer", quiz_step: String\(i \+ 1\), quiz_question: "partner_on_call" \}\);/g) ?? []).length, 1);
});

test("the same answers still score the same total", () => {
  // Scoring reads a flat answer map, so it cannot see question order at all.
  // This pins the number anyway: it is the assertion the reorder had to pass.
  const answers = {
    budget: "I can invest ₹30,000",
    decision: "Yes, I decide on my own",
    timing: "This week",
    tried: "Yes, ₹10,000 to ₹25,000",
    diagnosis: "Yes, hypothyroid and on medication",
    goal: "10 to 15 kg",
    stuck: "More than 3 years",
    pattern: "I eat less, and the weight still goes up",
    age: "41 to 50",
    city: "Pune",
  };
  const first = scoreBooking(answers).score;
  assert.ok(first !== null && first > 0, "a strong lead must not score zero");
  // Same answers, different key order — a stand-in for the reorder itself.
  const shuffled = Object.fromEntries(Object.entries(answers).reverse());
  assert.equal(scoreBooking(shuffled).score, first);
});

test("the money gate reads the budget answer by question id, never by position", () => {
  // AGENTS.md: a hardcoded question index once silently discarded the last
  // quiz answer. The gate takes a.budget and a.timing, so adding an option or
  // moving a question cannot point it at the wrong answer.
  assert.match(QUIZ, /gateOutcome\(\{ timing: a\.timing, budget: a\.budget \}\)/);
  // The one-tap start from /decode is found by its id too.
  const code = QUIZ.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /QUESTIONS\[\d+\]/, "no question is looked up by a literal index");
  const budget = byId("budget");
  assert.ok(budget, "the budget question is found by id");
  assert.equal(budget.options.at(-1), "Not right now");
});

test("the progress count is read off the list, never typed in", () => {
  // 6-Dec-2026: the owner asked for a small "3 of 12" above each question,
  // reversing the 5-Dec "never show a total" rule (the time line it used,
  // "About 90 seconds", went with the coach bar). AGENTS.md: never hardcode a
  // number derived from a list, so both sides come from QUESTIONS.
  assert.match(QUIZ, /const N = QUESTIONS\.length;/);
  assert.match(QUIZ, /`\$\{i \+ 1\} of \$\{N\}`/, 'the count is "${i + 1} of ${N}"');
  const code = QUIZ.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /\bof 12\b/, "no literal total outside the comments");
  // Until 30-Nov the header also said "Step 1 of 2", a second step model in
  // front of the booking card's "Step 1 of 3". The step model still starts at
  // the score; lib/free-consult-copy.test.ts holds the counts together.
  assert.doesNotMatch(QUIZ, /Step \{/);
});

test("each question is one clean screen: no coach bar, no thread", () => {
  // 6-Dec-2026, owner: "a clean surface where only the question and the
  // options are there, nothing else", and the name bar at the top "is a
  // distraction". The 5-Dec consultation look kept his photo and name in a
  // bar, earlier questions with her answers as a thread, and his chapter
  // lines. None of it may come back by accident.
  for (const gone of [
    "COACH_NAME",
    "COACH_IMAGE",
    "const CHAPTER",
    "Earlier answers",
    "exchanges",
    "remainingLabel",
    "About 90 seconds",
  ]) {
    assert.ok(!QUIZ.includes(gone), `${gone} is back in the quiz`);
  }
});
