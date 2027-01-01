import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BUDGET_ANSWERS, BUDGET_DISCUSS, BUDGET_NOT_NOW, BUDGET_ONE_PAYMENT, BUDGET_RANGES, BUDGET_TWO_PARTS } from "./budget-answers.ts";
import { buildFlow, moneyLine, rootOfMarker, statusOf, SYMPTOMS, type Marker } from "./root-cause.ts";

// Made-up numbers and a made-up name; no real person.
const m = (name: string, value: number, low: number | null, high: number | null): Marker => ({ name, value, unit: "", low, high });
const ANSWERS = {
  diagnosis: "Yes, hypothyroid and on medication",
  stuck: "1 to 3 years",
  pattern: "I eat less, and the weight still goes up",
  goal: "10 to 15 kg",
  age: "41 to 50",
  tried: "Yes, under ₹10,000",
};

test("BEHAVIOUR: red or green comes only from the lab's own range", () => {
  assert.equal(statusOf({ value: 7.8, low: 0.4, high: 4.5 }), "high");
  assert.equal(statusOf({ value: 2.1, low: 2.3, high: 4.2 }), "low");
  assert.equal(statusOf({ value: 420, low: 200, high: 900 }), "ok", "a value inside the range is never low");
  assert.equal(statusOf({ value: 38, low: 50, high: null }), "low", "a one-sided range still works");
  assert.equal(statusOf({ value: 180, low: null, high: 150 }), "high");
  assert.equal(statusOf({ value: 5, low: null, high: null }), null, "no range printed: no colour at all");
  assert.equal(statusOf({ value: NaN, low: 1, high: 2 }), null);
});

test("BEHAVIOUR: marker names as labs print them land in the right root", () => {
  const cases: Array<[string, string]> = [
    ["TSH (3rd generation)", "thyroid"], ["Free T3", "thyroid"], ["Anti-TPO antibodies", "thyroid"],
    ["Haemoglobin", "energy"], ["Hb", "energy"], ["Serum Ferritin", "energy"], ["Vitamin D (25-OH)", "energy"], ["Vitamin B12", "energy"],
    ["HbA1c", "sugar"], ["Fasting blood sugar", "sugar"], ["Fasting insulin", "sugar"],
    ["Triglycerides", "fats"], ["HDL cholesterol", "fats"], ["hs-CRP", "inflam"], ["Prolactin", "hormone"], ["Creatinine", "other"],
  ];
  for (const [name, root] of cases) assert.equal(rootOfMarker(name), root, name);
});

test("BEHAVIOUR: with no report, the flow is built from her answers and says so", () => {
  const f = buildFlow({ name: "Asha", answers: ANSWERS });
  assert.equal(f.report.state, "none");
  assert.deepEqual(f.roots, ["thyroid", "hormone"]);
  assert.deepEqual(f.map.map((c) => [c.n, c.name, c.tags[0].label]), [[1, "Slow thyroid engine", "You told me: on medication"], [2, "Hormones shifting", "You told me: 41 to 50"]]);
  assert.ok(f.map.every((c) => c.tags.every((t) => t.dir === null)), "without a report no chip says high or low");
  assert.deepEqual(f.felt, [], "no sign ticked yet");
  assert.match(f.verdict, /never built around your thyroid/);
  assert.deepEqual(buildFlow({ name: "Asha", answers: { diagnosis: "No" } }).map, [], "no root shown: the map falls back to the verdict line");
  assert.match(f.callSheet[0], /No report yet\. Do not talk about any number/);
  assert.deepEqual(buildFlow({ name: "Asha", answers: ANSWERS, reportState: "waiting" }).report.state, "waiting");
});

test("BEHAVIOUR: with a read report, every marker is counted, grouped, and the map numbers her roots with the thyroid first", () => {
  const f = buildFlow({
    name: "Asha",
    answers: ANSWERS,
    markers: [m("TSH", 7.8, 0.4, 4.5), m("Free T4", 1.0, 0.8, 1.8), m("Ferritin", 9, 15, 150), m("Vitamin B12", 420, 200, 900), m("HbA1c", 6.0, 4, 5.6), m("No range", 3, null, null)],
    feels: ["Hair fall", "Belly fat"],
  });
  assert.equal(f.report.state, "read");
  assert.deepEqual([f.report.bad, f.report.total], [3, 5], "a line with no range is left out, not guessed");
  assert.deepEqual(f.roots, ["thyroid", "energy", "sugar"]);
  assert.deepEqual(f.map.map((c) => [c.n, c.id]), [[1, "thyroid"], [2, "energy"], [3, "sugar"]]);
  assert.deepEqual(f.map[1].tags, [{ label: "Ferritin 9", dir: "low" }]);
  assert.deepEqual(f.map[0].tags, [{ label: "TSH 7.8", dir: "high" }], "Free T4 inside its range is not a chip");
  const b12 = f.report.groups.flatMap((g) => g.rows).find((r) => r.name === "Vitamin B12");
  assert.equal(b12?.status, "ok", "B12 inside its range is shown as fine");
  assert.ok(!f.map.some((c) => c.tags.some((t) => t.label.startsWith("Vitamin B12"))), "a fine marker never appears on the map");
  assert.deepEqual(f.felt, [{ label: "Hair fall", nums: [1, 2] }, { label: "Belly fat", nums: [3] }], "each ticked sign points to the numbered roots it comes from");
  assert.deepEqual(f.map[0].feels, ["Hair fall"]);
  assert.deepEqual(f.map[2].feels, ["Belly fat"]);
  assert.deepEqual(f.symptoms.find((s) => s.label === "Hair fall"), { label: "Hair fall", on: true, roots: ["thyroid", "energy"] });
  assert.equal(f.symptoms.length, SYMPTOMS.length);
  assert.ok(f.pairs.some(([l]) => l === "Pushing harder in workouts") && f.pairs.some(([l]) => l === "Cutting out food"));
});

test("SOURCE: the flow never prices, prescribes or diagnoses", () => {
  const markers = [m("TSH", 7.8, 0.4, 4.5), m("Ferritin", 9, 15, 150), m("HbA1c", 6.0, 4, 5.6), m("CRP", 9, 0, 5), m("Prolactin", 40, 4, 25)];
  for (const budget of [undefined, ...BUDGET_ANSWERS, "I can invest ₹50,000"]) {
    const f = buildFlow({ name: "Asha", answers: { ...ANSWERS, budget }, markers });
    const shown = JSON.stringify({ ...f, callSheet: [] });
    assert.doesNotMatch(shown, /₹|rupee|\b\d+k\b|price|supplement|\bdose\b|tablets? (more|less)|you have (hypo|hashimoto|diabetes|pcos)/i, budget);
  }
  const lib = readFileSync(new URL("./root-cause.ts", import.meta.url), "utf8");
  assert.doesNotMatch(lib, /fetch\(|appendMessage|sendWhatsApp|sheets/, "pure: nothing is read or sent");
});

test("BEHAVIOUR: her money answer is on the owner's call sheet, word for word, just before the investment line", () => {
  const plain = buildFlow({ name: "Asha", answers: ANSWERS });
  const cases: [string, string][] = [
    ...BUDGET_RANGES.map((r): [string, string] => [r, `She said she can invest: ${r}.`]),
    ...[BUDGET_NOT_NOW, BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS, BUDGET_DISCUSS, "I can invest ₹30,000", "I'll decide on the call"].map((o): [string, string] => [o, `Her money answer: “${o}”.`]),
  ];
  assert.equal(BUDGET_RANGES.length, 3);
  for (const [budget, line] of cases) {
    const f = buildFlow({ name: "Asha", answers: { ...ANSWERS, budget } });
    assert.equal(f.callSheet.at(-2), line);
    assert.match(f.callSheet.at(-1) ?? "", /the investment face to face/);
    assert.equal(f.callSheet[0], plain.callSheet[0], "the report line stays first");
    assert.deepEqual(f.callSheet.filter((s) => s !== line), plain.callSheet, "one line added, nothing else moved");
    assert.deepEqual({ ...f, callSheet: [] }, { ...plain, callSheet: [] }, "nothing she can see changes");
  }
  assert.equal(moneyLine({ budget: "  " }), "");
  assert.equal(moneyLine(null), "");
  assert.ok(!plain.callSheet.some((s) => /money answer|can invest/i.test(s)), "no answer on file, no line");
});

test("SOURCE: the call sheet is in the block that never prints and is gone while presenting, with her money answer folded", () => {
  const page = readFileSync(new URL("../app/admin/root-cause/page.tsx", import.meta.url), "utf8");
  const own = page.indexOf('{!presenting ? (\n        <div className="no-print"');
  const hers = page.indexOf('<div className="rc-flow">');
  assert.ok(own > 0 && hers > own);
  const owner = page.slice(own, hers);
  assert.match(owner, /s === moneyLine\(card\.answers\) \? \(\s*<details key=\{card\.key\}>/, "folded, and folded again for the next woman");
  assert.doesNotMatch(page.slice(hers), /callSheet|moneyLine|budget/, "never on the part she sees");
});

test("the body map flags her roots, marks checked places ok and leaves the rest unchecked", () => {
  const f = buildFlow({
    name: "Test",
    answers: { diagnosis: "Yes, hypothyroid and on medication" },
    markers: [
      { name: "TSH", value: 9.1, unit: "mIU/L", low: 0.4, high: 4.5 },
      { name: "Vitamin B12", value: 410, unit: "pg/mL", low: 200, high: 900 },
    ],
  });
  const z = Object.fromEntries(f.zones.map((x) => [x.id, x]));
  assert.equal(z.thyroid.status, "flag");
  assert.equal(z.thyroid.detail, "TSH");
  assert.equal(z.energy.status, "ok", "B12 inside its range is shown as fine");
  assert.equal(z.sugar.status, "none");
  const q = buildFlow({ name: "Test", answers: { diagnosis: "Yes, hypothyroid and on medication", age: "41 to 50" } });
  assert.deepEqual(q.zones.filter((x) => x.status === "flag").map((x) => x.id), ["thyroid", "hormone"]);
  assert.ok(q.zones.every((x) => x.status !== "ok"), "without a report nothing is called fine");
});

test("BEHAVIOUR: the tired answer is quoted, and names no root, sign or cause", () => {
  const pattern = "I am too tired to keep going";
  const f = buildFlow({ name: "Asha", answers: { ...ANSWERS, pattern } });
  const plain = buildFlow({ name: "Asha", answers: { ...ANSWERS, pattern: "" } });
  assert.deepEqual(f.facts[0], { label: "What happens", value: `“${pattern}”` });
  assert.deepEqual({ ...f, facts: f.facts.slice(1) }, plain, "nothing else moves");
});
