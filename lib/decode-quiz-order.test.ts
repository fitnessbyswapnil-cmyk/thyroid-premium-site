/**
 * The /decode quiz survived a reorder. These tests exist so the next one does
 * too.
 *
 * Reordering that array is safe ONLY because nothing downstream is positional:
 * scoring matches on id, the sheet writes by key, the timing gate reads
 * a.timing, and the commitment follow-up tests q.id === "decision". The whole
 * risk lives in the option LABELS — each one is both a stored sheet value and
 * a scoring input, so moving a question is free and rewording its answers is
 * not. AGENTS.md records the last time this went wrong: a hardcoded question
 * index silently discarded the final answer when a question was added.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scoreBooking } from "./lead-score.ts";
import { QUESTION_COUNT } from "../app/decode/first-question.ts";
import { countWord } from "./count-word.ts";
import { BUDGET_LABELS } from "./budget-bands.ts";
import { OTHER_PROGRAMME_OPTIONS, OTHER_PROGRAMME_QUESTION } from "./fit-route.ts";

const QUIZ = readFileSync(
  join(import.meta.dirname, "..", "app/decode/DecodeQuiz.tsx"),
  "utf8",
);

/**
 * Option lists the quiz takes from a library instead of typing (9-Dec-2026):
 * the budget options follow the price (lib/budget-bands.ts), and the "another
 * programme" options belong to the route rule that reads them
 * (lib/fit-route.ts). The quiz spreads each by name; this resolves the name.
 */
const SPREAD: Record<string, readonly string[]> = {
  BUDGET_LABELS,
  OTHER_PROGRAMME_OPTIONS,
};

/** The question array as the file declares it, in file order. */
function questions(): { id: string; options: string[] }[] {
  const block = QUIZ.slice(
    QUIZ.indexOf("const QUESTIONS: Q[] = ["),
    QUIZ.indexOf("\n];", QUIZ.indexOf("const QUESTIONS: Q[] = [")),
  );
  return [...block.matchAll(/id: "([a-z]+)"[\s\S]*?options: \[([^\]]*)\]/g)].map((m) => {
    const spread = /^\s*\.\.\.([A-Z_]+)\s*$/.exec(m[2]);
    if (spread) {
      const list = SPREAD[spread[1]];
      assert.ok(list, `${m[1]} spreads ${spread[1]}, which this test does not know; add it to SPREAD`);
      return { id: m[1], options: [...list] };
    }
    return { id: m[1], options: [...m[2].matchAll(/"([^"]*)"/g)].map((o) => o[1]) };
  });
}

test("the quiz opens on recognition, not on a form field", () => {
  const ids = questions().map((q) => q.id);
  assert.equal(
    ids[0],
    "stuck",
    'Q1 must be "How long has your weight been stuck?" — she sees her own story in one tap, and a long plateau is the strongest qualifying signal in the set',
  );
  assert.ok(ids.indexOf("age") >= 3, "age is a form field, not an opener");
});

test("the two questions she may not want to answer sit in the second half", () => {
  const ids = questions().map((q) => q.id);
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
    // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-02). The city list gained "Outside
    // India" and "Kerala" became "Kochi / Kerala"; older rows hold "Kerala" and
    // lib/ideal-client.ts reads both alike.
    city: [
      "Delhi NCR", "Mumbai", "Bengaluru", "Hyderabad", "Pune", "Chennai", "Kolkata", "Ahmedabad",
      "Kochi / Kerala", "Somewhere else", "Outside India",
    ],
    // CHANGED ON PURPOSE, 9-Dec-2026 (CALL-04). This question took the place
    // of "What do you do?" so the quiz stays at twelve. lib/fit-route.ts owns
    // the wording; only the last answer counts against her.
    programme: ["No", "Yes, it ends this month", "Yes, for a while longer"],
    // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-02). The three "I can invest ₹…"
    // options are retired; older rows still hold them and lib/budget-bands.ts
    // still reads them. Today's options are ranges built from the price in
    // lib/offer.ts, so these words hold only while the price is what it is:
    // change the price and this list is changed with it, on purpose.
    // "Not right now" (7-Dec-2026, the money step of the PUMA filter) is still
    // the one budget answer that gates (lib/decode-gate.ts), and still last.
    budget: [
      "Up to ₹15,000",
      "₹15,000 to ₹20,000",
      "₹20,000 to ₹30,000",
      "More than ₹30,000",
      "I'll decide on the call",
      "Not right now",
    ],
    decision: ["Yes, I decide on my own", "No, I need to discuss it with my spouse or family"],
    timing: ["This week", "This month", "In a month or two", "Just exploring for now"],
  };
  const found = Object.fromEntries(questions().map((q) => [q.id, q.options]));
  for (const [id, options] of Object.entries(EXPECTED)) {
    assert.deepEqual(found[id], options, `${id}'s answers must not change`);
  }
  // Every question is pinned above: none can be added or reworded unseen.
  assert.deepEqual(Object.keys(found).sort(), Object.keys(EXPECTED).sort());
  assert.equal(questions().length, 12);
});

test("the programme question took the profession question's place, with its own wording", () => {
  const ids = questions().map((q) => q.id);
  assert.ok(!ids.includes("profession"), "the profession question is gone");
  assert.equal(ids.indexOf("programme"), ids.indexOf("city") + 1, "it sits where profession sat, after city");
  assert.equal(ids.indexOf("budget"), ids.indexOf("programme") + 1);
  assert.equal(OTHER_PROGRAMME_QUESTION, "Are you in another paid weight-loss programme right now?");
  assert.match(QUIZ, /id: "programme",\s*q: OTHER_PROGRAMME_QUESTION,\s*options: \[\.\.\.OTHER_PROGRAMME_OPTIONS\],/);
  // Her answer reaches the row by key, like every other answer.
  assert.match(QUIZ, /otherProgramme: a\.programme \?\? "",/);
  const code = QUIZ.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /a\.profession|Work: /, "nothing still reads the profession answer");
  assert.equal((code.match(/\| Other programme: \$\{a\.programme \?\? "—"\} \|/g) ?? []).length, 2, "both posts carry it in the same sentence");
});

test("no programme rupee figure is typed in the quiz's budget question", () => {
  const budgetQ = QUIZ.slice(QUIZ.indexOf('id: "budget"'), QUIZ.indexOf('id: "decision"'));
  assert.doesNotMatch(budgetQ, /₹|\d{2},\d{3}/);
  assert.match(budgetQ, /options: \[\.\.\.BUDGET_LABELS\]/);
});

test("the count /decode shows is the length of this list", () => {
  // 9-Dec-2026 (WP-A5). /decode says how many taps the quiz takes, under
  // every button and in its first step. The page is a server component and
  // cannot read this list out of the quiz's client file, so the number is
  // carried by QUESTION_COUNT in a plain module. This holds it to the list:
  // add or drop a question and the suite fails until the constant follows.
  // lib/decode-landing.test.ts holds the page's words to the constant.
  assert.equal(QUESTION_COUNT, questions().length);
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
  // QUESTIONS[0] is the one-tap start, by design the first; nothing else is
  // looked up by a literal position.
  assert.doesNotMatch(QUIZ, /QUESTIONS\[[1-9]\d*\]/, "no question is looked up by a literal index");
  const budget = questions().find((q) => q.id === "budget");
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

test("the start screen's question count is read off the list too, as a word", () => {
  // 9-Dec-2026 (QZ-05). The start screen (shown only where the quiz is not
  // started for her, which /decode/quiz never does) opened with a typed
  // "Twelve questions." It takes the number from the same N as the progress
  // count and words it with countWord, so it reads the same today and
  // follows the list when a question is added or dropped.
  const code = QUIZ.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.match(code, /\{countWord\(N\)\} questions\. About forty seconds\./);
  assert.match(QUIZ, /import \{ countWord \} from "@\/lib\/count-word";/);
  // What she reads today is what she read before.
  assert.equal(`${countWord(questions().length)} questions. About forty seconds.`, "Twelve questions. About forty seconds.");
  // No count is typed in front of "questions" or "taps" anywhere she can read it, as a word or as digits.
  const typed = /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen)\s+(?:quick\s+)?(?:questions|taps)\b/i;
  assert.doesNotMatch(code, typed);
  // The rule itself, both ways, on made-up lines.
  assert.match("Twelve questions. About forty seconds.", typed);
  assert.match("12 quick taps, then pick your call time", typed);
  assert.doesNotMatch("{countWord(N)} questions. About forty seconds.", typed);
  // countWord: a word while the list has one, digits past it, never blank.
  assert.equal(countWord(11), "Eleven");
  assert.equal(countWord(13), "Thirteen");
  assert.equal(countWord(20), "Twenty");
  assert.equal(countWord(21), "21");
  assert.equal(countWord(QUESTION_COUNT), "Twelve");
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
