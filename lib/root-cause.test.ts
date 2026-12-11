import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildFlow, rootOfMarker, statusOf, SYMPTOMS, type Marker } from "./root-cause.ts";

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
  assert.equal(f.chain[0][0].title, "Thyroid on a tablet");
  assert.equal(f.tail.at(-1)?.title, "The weight stays stuck for 1 to 3 years");
  assert.match(f.verdict, /never built around your thyroid/);
  assert.match(f.callSheet[0], /No report yet\. Do not talk about any number/);
  assert.deepEqual(buildFlow({ name: "Asha", answers: ANSWERS, reportState: "waiting" }).report.state, "waiting");
});

test("BEHAVIOUR: with a read report, every marker is counted, grouped, and the chain starts with what feeds the thyroid", () => {
  const f = buildFlow({
    name: "Asha",
    answers: ANSWERS,
    markers: [m("TSH", 7.8, 0.4, 4.5), m("Free T4", 1.0, 0.8, 1.8), m("Ferritin", 9, 15, 150), m("Vitamin B12", 420, 200, 900), m("HbA1c", 6.0, 4, 5.6), m("No range", 3, null, null)],
    feels: ["Hair fall", "Belly fat"],
  });
  assert.equal(f.report.state, "read");
  assert.deepEqual([f.report.bad, f.report.total], [3, 5], "a line with no range is left out, not guessed");
  assert.deepEqual(f.roots, ["energy", "thyroid", "sugar"]);
  assert.equal(f.chain.length, 2, "the energy tank sits above the thyroid");
  assert.deepEqual(f.chain[0][0].tags, ["Ferritin 9 ↓"]);
  const b12 = f.report.groups.flatMap((g) => g.rows).find((r) => r.name === "Vitamin B12");
  assert.equal(b12?.status, "ok", "B12 inside its range is shown as fine");
  assert.ok(!f.chain.flat().some((n) => n.tags.some((t) => t.startsWith("Vitamin B12"))), "a fine marker never appears in the chain");
  assert.match(f.verdict, /empty energy tank, slow thyroid engine and fat-storing mode are pulling the handbrake/);
  assert.deepEqual(f.symptoms.find((s) => s.label === "Hair fall"), { label: "Hair fall", on: true, roots: ["thyroid", "energy"] });
  assert.equal(f.symptoms.length, SYMPTOMS.length);
  assert.ok(f.pairs.some(([l]) => l === "Pushing harder in workouts") && f.pairs.some(([l]) => l === "Cutting out food"));
});

test("SOURCE: the flow never prices, prescribes or diagnoses", () => {
  const f = buildFlow({ name: "Asha", answers: ANSWERS, markers: [m("TSH", 7.8, 0.4, 4.5), m("Ferritin", 9, 15, 150), m("HbA1c", 6.0, 4, 5.6), m("CRP", 9, 0, 5), m("Prolactin", 40, 4, 25)] });
  const shown = JSON.stringify({ ...f, callSheet: [] });
  assert.doesNotMatch(shown, /₹|rupee|\b\d+k\b|price|supplement|\bdose\b|tablets? (more|less)|you have (hypo|hashimoto|diabetes|pcos)/i);
  const lib = readFileSync(new URL("./root-cause.ts", import.meta.url), "utf8");
  assert.doesNotMatch(lib, /fetch\(|appendMessage|sendWhatsApp|sheets/, "pure: nothing is read or sent");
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
