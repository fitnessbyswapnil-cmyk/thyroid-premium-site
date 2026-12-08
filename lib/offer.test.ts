/**
 * lib/offer.ts — one price, in one place (OFF-01).
 *
 * Two kinds of test here:
 *  1. The numbers hold together: the two parts add up to the price, every
 *     offered figure can carry a payment link, and the prices he quoted before
 *     still can (a link already in a woman's chat must keep working).
 *  2. A source-text guard, both ways: the /decode funnel files and the
 *     after-call PDF type no rupee amount of 10,000 or more of their own, and
 *     the detector that says so is shown to catch one when it is there.
 *
 * Nothing below pins the figure itself. A new price is a change to the
 * numbers in lib/offer.ts and nothing else.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PART_ONE, PART_TWO, PART_TWO_DAY, PROGRAMME_PRICE, programmePrice, programmePriceWithParts, twoParts } from "./offer.ts";
import { OFFERED_TIERS, PRICE_TIERS, isPriceTier, tierLabel } from "./payment-links.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// ── The numbers ──────────────────────────────────────────────────────────────

test("the two parts add up to the price, and the second falls due on a day", () => {
  assert.equal(PART_ONE + PART_TWO, PROGRAMME_PRICE);
  for (const n of [PROGRAMME_PRICE, PART_ONE, PART_TWO]) assert.ok(Number.isInteger(n) && n > 0, String(n));
  assert.ok(Number.isInteger(PART_TWO_DAY) && PART_TWO_DAY > 0 && PART_TWO_DAY <= 90, "inside the three months");
});

test("the offered tiers are the price and its two parts, and each can carry a payment link", () => {
  assert.deepEqual([...OFFERED_TIERS], [...new Set([PROGRAMME_PRICE, PART_ONE, PART_TWO])]);
  for (const n of OFFERED_TIERS) {
    assert.ok(isPriceTier(n), `${n} must be a tier`);
    assert.ok(PRICE_TIERS.includes(n), `${n} must have a row on the links card`);
  }
});

test("the prices he quoted before still resolve, so an older link still works", () => {
  for (const n of [15000, 20000, 25000, 30000]) assert.ok(isPriceTier(n), `${n} was dropped`);
});

test("the display strings are built from the numbers, in one format", () => {
  assert.equal(programmePrice(), tierLabel(PROGRAMME_PRICE));
  assert.equal(twoParts(), `${tierLabel(PART_ONE)} now and ${tierLabel(PART_TWO)} on day ${PART_TWO_DAY}`);
  assert.equal(programmePriceWithParts(), `${programmePrice()}, or two parts: ${twoParts()}`);
  assert.match(programmePrice(), /^₹\d{1,2}(,\d{2})*,\d{3}$/, "Indian grouping, no decimals");
});

test("lib/offer.ts imports nothing, so a page can read the price without the D1 code", () => {
  assert.doesNotMatch(read("lib/offer.ts"), /^\s*import\s/m);
  assert.doesNotMatch(read("lib/offer.ts"), /\brequire\(/);
});

// ── The source-text guard ────────────────────────────────────────────────────

/** Comments out, the way lib/decode-landing.test.ts does it: comments are where a removed figure is explained. */
const uncommented = (source: string) =>
  source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

/**
 * Every rupee amount of 10,000 or more that the text types out: "₹25,000",
 * "&#8377;25,000", "Rs. 25000", "INR 25,000", "₹25k", "₹1,50,000". A number
 * with no rupee mark ("10,000 steps") is not a price and is left alone.
 */
function typedRupeeAmounts(text: string): number[] {
  const found: number[] = [];
  for (const m of text.matchAll(/(?:₹|&#8377;|&#x20b9;|\\u20b9|\bRs\.?|\bINR)\s*(\d[\d,]*)(k\b)?/gi)) {
    const n = Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1);
    if (Number.isFinite(n) && n >= 10000) found.push(n);
  }
  return found;
}

/** .ts and .tsx under a folder, tests left out. */
function sourcesUnder(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name))
    .map((e) => join(e.parentPath, e.name).slice(root.length + 1));
}

const GUARDED = [
  ...sourcesUnder("app/decode"),
  ...sourcesUnder("app/session-booked"),
  ...readdirSync(join(root, "lib")).filter((f) => /^summary.*\.ts$/.test(f) && !f.endsWith(".test.ts")).map((f) => join("lib", f)),
];

/**
 * The quiz's own answer options, word for word. They are what she picks from,
 * not a price he states, and they are stored and scored by these exact words,
 * so they change only together with their readers. Anything else typed into
 * the quiz file is still caught.
 *
 * CHANGED ON PURPOSE, 9-Dec-2026 (QZ-02). The three "I can invest ₹…" budget
 * options used to be listed here. The quiz no longer types its budget options
 * at all: lib/budget-bands.ts builds them from PROGRAMME_PRICE. So they are no
 * longer let through, and a budget figure typed back into the quiz is caught.
 * What is left is the "have you paid before" question's three answers.
 */
const QUIZ_OPTIONS_ALLOWED: Record<string, readonly string[]> = {
  "app/decode/DecodeQuiz.tsx": [
    '"Yes, under ₹10,000"',
    '"Yes, ₹10,000 to ₹25,000"',
    '"Yes, more than ₹25,000"',
  ],
};

const guardedText = (file: string, source: string) =>
  (QUIZ_OPTIONS_ALLOWED[file] ?? []).reduce((text, allowed) => text.split(allowed).join('""'), uncommented(source));

test("the guard looks at the files it is meant to", () => {
  for (const f of ["app/decode/page.tsx", "app/decode/DecodeQuiz.tsx", "app/session-booked/page.tsx", "lib/summary.ts", "lib/summary-html.ts"]) {
    assert.ok(GUARDED.includes(f), `${f} is not being read`);
  }
  assert.ok(!GUARDED.some((f) => f.endsWith(".test.ts")), "tests quote figures on purpose");
  assert.ok(!GUARDED.includes("lib/offer.ts") && !GUARDED.includes("lib/payment-links.ts"), "the two files that may type a price");
});

test("the /decode funnel files and the PDF type no price of their own", () => {
  for (const file of GUARDED) {
    const hits = typedRupeeAmounts(guardedText(file, read(file)));
    assert.deepEqual(hits, [], `${file} types a rupee amount (${hits.join(", ")}). Read it from lib/offer.ts.`);
  }
});

test("the guard catches a typed price, however it is written", () => {
  const caught: [string, number[]][] = [
    ["right next step, it is ₹15,000&ndash;₹30,000. Saying so now", [15000, 30000]],
    ["are &#8377;15,000&ndash;&#8377;30,000", [15000, 30000]],
    ["the programme is Rs. 20,000/-", [20000]],
    ["the programme is Rs 25000", [25000]],
    ["INR 25,000 for three months", [25000]],
    ["₹25k for three months", [25000]],
    ["₹ 1,50,000", [150000]],
    ["exactly ₹10,000", [10000]],
  ];
  for (const [text, want] of caught) assert.deepEqual(typedRupeeAmounts(text), want, text);
});

test("the guard leaves alone what is not a price of 10,000 or more", () => {
  for (const text of [
    "Eat less, walk 10,000 steps",
    "the ₹299 came off the cold path",
    "under ₹9,999",
    "right next step, it is {programmePrice()}. Saying so now",
    "const minutesLeft = Math.round(leftMs / 60000);",
    'style={{ background: "rgba(184,147,74,0.08)" }}',
    "hours 20000",
  ]) assert.deepEqual(typedRupeeAmounts(text), [], text);
});

test("a figure in a comment is allowed, the same figure in the code is not", () => {
  const commentOnly = "// was ₹15,000 to ₹30,000 until one price\n/** like ₹60,000 */\nconst a = 1;\n{/* ₹25,000 */}";
  assert.deepEqual(typedRupeeAmounts(uncommented(commentOnly)), []);
  assert.deepEqual(typedRupeeAmounts(uncommented(`${commentOnly}\nconst line = "it is ₹25,000";`)), [25000]);
});

test("the quiz's answer options are let through word for word, and nothing else in that file is", () => {
  const quiz = "app/decode/DecodeQuiz.tsx";
  // Changed 9-Dec-2026 with QUIZ_OPTIONS_ALLOWED above: the options let
  // through are the "have you paid before" answers, not the budget ones.
  const options = 'options: ["No, never", "Yes, under ₹10,000", "Yes, ₹10,000 to ₹25,000", "Yes, more than ₹25,000"],';
  assert.deepEqual(typedRupeeAmounts(guardedText(quiz, options)), []);
  assert.deepEqual(typedRupeeAmounts(guardedText(quiz, `${options}\nconst note = "The programme is ₹25,000";`)), [25000]);
  assert.deepEqual(typedRupeeAmounts(guardedText(quiz, 'options: ["I can invest ₹40,000"],')), [40000], "a new option is a new decision");
  // A budget option typed back into the quiz is caught: the retired ones, and
  // today's, which belong in lib/budget-bands.ts.
  assert.deepEqual(
    typedRupeeAmounts(guardedText(quiz, 'options: ["I can invest ₹50,000", "I can invest ₹30,000", "I can invest ₹15,000"],')),
    [50000, 30000, 15000],
  );
  assert.deepEqual(typedRupeeAmounts(guardedText(quiz, 'options: ["Up to ₹15,000", "₹15,000 to ₹20,000"],')), [15000, 15000, 20000]);
  // The same words in any other guarded file are a typed price.
  assert.deepEqual(typedRupeeAmounts(guardedText("app/decode/page.tsx", options)), [10000, 10000, 25000, 25000]);
});

test("the budget options are built from the price: the only rupee figures typed for them are the three retired answers", () => {
  // lib/budget-bands.ts keeps the three options older rows hold, word for
  // word, because a stored answer cannot follow a price. Nothing else there,
  // and nothing in the rule, the route or the gate, types a figure.
  assert.deepEqual(typedRupeeAmounts(uncommented(read("lib/budget-bands.ts"))), [50000, 30000, 15000]);
  for (const file of ["lib/ideal-client.ts", "lib/fit-route.ts", "lib/decode-gate.ts", "lib/fit-backtest.ts", "lib/lead-scoring.ts"]) {
    assert.deepEqual(typedRupeeAmounts(uncommented(read(file))), [], file);
  }
});

test("no page or PDF line invents a deadline", () => {
  const urgency = /today only|last \d+ spots|price goes up|offer ends/i;
  for (const file of GUARDED) assert.doesNotMatch(uncommented(read(file)), urgency, file);
  for (const line of ["Today only: ₹5,000 off", "Last 3 spots this week", "The price goes up on Monday", "This offer ends tonight"]) {
    assert.match(line, urgency, line);
  }
});
