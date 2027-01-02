/**
 * lib/score-card.ts: the part of the bar each score is in, and the short names
 * of her signs. The signs are read off the quiz's own list (markers() in
 * app/decode/DecodeQuiz.tsx), so a sign renamed there without a name here fails.
 * How the card is drawn is in lib/score-screen.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ZONES, chipsOf, zoneOf } from "./score-card.ts";

const QUIZ = readFileSync(join(import.meta.dirname, "../app/decode/DecodeQuiz.tsx"), "utf8");
const list = QUIZ.match(/function markers\(a: A\)[\s\S]*?\n\}\n/)?.[0] ?? "";
/** The stored labels, in the quiz's order. */
const LABELS = [...list.matchAll(/\{ label: "([^"]+)"/g)].map((m) => m[1]);

/** Each stored label and its chip, in the order the chips are drawn. */
const CHIP: [label: string, chip: string][] = [
  ["Eating less did not move it", "Diet"],
  ["A thyroid diagnosis", "Thyroid"],
  ["Already paid for help that did not hold", "Past plans"],
  ["Weight stuck even on the tablet", "Tablet"],
  ["Ten kilos or more to lose", "10 kg+"],
  ["Stuck for more than a year", "Over 1 year"],
  ["In the age band where thyroid and hormones shift together", "Age 40+"],
];
const marked = (found: readonly string[], labels: readonly string[] = LABELS) =>
  labels.map((label) => ({ label, hit: found.includes(label) }));

test("every score the quiz can give is in its part of the bar", () => {
  assert.ok(QUIZ.includes("Math.round((hits / MARKER_COUNT) * 100)"), "the quiz works it out as below");
  const scores = Array.from({ length: LABELS.length + 1 }, (_, signs) => Math.round((signs / LABELS.length) * 100));
  assert.deepEqual(scores.map((n) => [n, zoneOf(n)]), [
    [0, "Low"], [14, "Low"], [29, "Low"],
    [43, "Medium"], [57, "Medium"],
    [71, "High"], [86, "High"], [100, "High"],
  ]);
});

test("the three parts are equal thirds, in the order they are drawn", () => {
  assert.deepEqual([...ZONES], ["Low", "Medium", "High"]);
  for (let n = 0; n <= 100; n++) assert.equal(zoneOf(n), ZONES[Math.min(2, Math.floor((n * 3) / 100))], `${n}`);
});

test("each sign of the quiz has its chip, and no chip is for a sign the quiz does not have", () => {
  assert.deepEqual([...LABELS].sort(), CHIP.map(([label]) => label).sort());
  for (const [label, chip] of CHIP) assert.deepEqual(chipsOf(marked([label])), [chip], label);
});

test("all the signs give three chips, in order", () => {
  assert.deepEqual(chipsOf(marked(LABELS)), ["Diet", "Thyroid", "Past plans"]);
});

test("any signs: the first three of those found, in the card's order, whatever order the list has", () => {
  for (let bits = 0; bits < 2 ** CHIP.length; bits++) {
    const on = CHIP.filter((_, i) => bits & (1 << i));
    const want = on.map(([, chip]) => chip).slice(0, 3);
    const found = on.map(([label]) => label);
    assert.deepEqual(chipsOf(marked(found)), want, found.join(", "));
    assert.deepEqual(chipsOf(marked(found, [...LABELS].reverse())), want, "looked up by name, not by place");
  }
});

test("no signs, no chips; a label the card does not know draws none", () => {
  assert.deepEqual(chipsOf(marked([])), []);
  assert.deepEqual(chipsOf([]), []);
  assert.deepEqual(chipsOf([{ label: "Made-up sign", hit: true }]), []);
});

test("the chips are short, plain and no claim", () => {
  for (const [, chip] of CHIP) {
    assert.ok(chip.length <= 11, chip);
    assert.doesNotMatch(chip, /[!—₹]|unhealthy|slow|broken/i, chip);
  }
});
