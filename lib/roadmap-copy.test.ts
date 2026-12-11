/**
 * lib/roadmap-copy.test.ts — the words on her roadmap page and in its message
 * keep the copy rules, and the programme facts keep to Terms v1.1.
 * Run: node --test --experimental-strip-types lib/roadmap-copy.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CALLS_LINE,
  COPY,
  INSTALMENT_SPLITS,
  MAP_COUNTS,
  MAP_STEPS,
  PLAN_WEEKS,
  REVIEW_WEEKS,
  ROADMAP_EXTRAS,
  ROADMAP_EXTRA_IDS,
  ROADMAP_TEMPLATE,
  ROADMAP_TEMPLATE_BODY,
  WEEKS,
  callDateLabel,
  inr,
  instalmentLine,
  isRoadmapExtraId,
  roadmapMessage,
  roadmapTemplateParams,
} from "./roadmap-copy.ts";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

/** Every string a client can read, except the footer (which must say "not a diagnosis"). */
function clientStrings(): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (typeof v === "function") out.push(String((v as (...a: unknown[]) => unknown)(30000)));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(Object.entries(COPY).filter(([key]) => key !== "footer").map(([, value]) => value));
  walk(MAP_STEPS);
  walk(MAP_COUNTS);
  walk(CALLS_LINE);
  walk(ROADMAP_EXTRAS);
  walk(roadmapMessage("Test", "https://example.com/r/x"));
  walk(ROADMAP_TEMPLATE_BODY);
  walk(instalmentLine(30000, { 30000: [15000, 15000] }));
  walk(instalmentLine(30000, { 30000: [20000, 10000] }));
  return out;
}

test("no client sentence breaks the copy rules", () => {
  const banned: [RegExp, string][] = [
    [/—/, "em dash"],
    [/\bcur(e|es|ed|ing)\b/i, "cure"],
    [/\brevers/i, "reverse"],
    [/\bheal/i, "heal"],
    [/\bkgs?\b|\bkilo/i, "kg"],
    [/diagnos/i, "diagnosis"],
    [/\b(medicine|medication|tablet|dose|dosage|thyroxine|levothyroxine|eltroxin|thyronorm)\b/i, "medicine"],
    [/\b(doctor|dr\.?|physician|clinic)\b/i, "doctor"],
    [/\bguarantee/i, "guarantee"],
    [/\b(hypothyroid|hashimoto|pcos|diabet|disease|disorder)/i, "condition"],
  ];
  for (const s of clientStrings()) {
    for (const [re, what] of banned) assert.doesNotMatch(s, re, `"${s}" has ${what}`);
  }
});

test("the footer says lifestyle coaching, not a diagnosis, and has no em dash", () => {
  assert.match(COPY.footer, /lifestyle coaching/i);
  assert.match(COPY.footer, /not a diagnosis/i);
  assert.doesNotMatch(COPY.footer, /—/);
});

test("the 12 weeks follow Terms v1.1: plans in weeks 1, 5, 9; reviews every 2 weeks", () => {
  const terms = read("lib/legal/terms-v1-1.ts");
  assert.match(terms, /twelve \(12\) weeks/);
  assert.equal(WEEKS, 12);
  assert.deepEqual([...PLAN_WEEKS], [1, 5, 9]);
  assert.deepEqual([...REVIEW_WEEKS], [2, 4, 6, 8, 10, 12]);
  // The counts under the strip agree with the weeks.
  assert.equal(MAP_COUNTS.find((c) => /review/.test(c.label))?.n, String(REVIEW_WEEKS.length));
  assert.equal(MAP_COUNTS.find((c) => /check-in/.test(c.label))?.n, String(WEEKS));
  assert.equal(MAP_COUNTS.find((c) => /plans/.test(c.label))?.n, `${PLAN_WEEKS.length} + ${PLAN_WEEKS.length}`);
  // The standard list names what Terms 8.1 lists.
  const list = COPY.getStandard.join(" | ");
  for (const must of ["Onboarding call, 45 to 60 minutes", "3 diet plans and 3 workout plans", "Up to 2 changes", "weekly check-in", "every 2 weeks", "Monday to Saturday, 10 am to 7 pm", "community"]) {
    assert.ok(list.includes(must), `standard list lacks "${must}"`);
  }
});

test("every extra id has its one line, and only known ids pass", () => {
  assert.deepEqual(Object.keys(ROADMAP_EXTRAS).sort(), [...ROADMAP_EXTRA_IDS].sort());
  for (const id of ROADMAP_EXTRA_IDS) assert.ok(isRoadmapExtraId(id));
  for (const bad of ["", "free_supplements", "INDIAN_MEALS", 3, null]) assert.equal(isRoadmapExtraId(bad), false);
});

test("the transcript reader is asked for exactly these extra ids, and the three roadmap fields", () => {
  const src = read("lib/call-extract.ts");
  assert.match(src, /programme_totals_quoted: z\.array\(z\.number\(\)\)/);
  assert.match(src, /price_clear: z\.boolean\(\)/);
  assert.match(src, /roadmap_extras_named: z\.array\(z\.enum\(ROADMAP_EXTRA_IDS\)\)/);
  for (const id of ROADMAP_EXTRA_IDS) assert.ok(src.includes(`    ${id}: `), `the prompt does not describe ${id}`);
});

test("prices and dates are written the Indian way", () => {
  assert.equal(inr(30000), "₹30,000");
  assert.equal(inr(15000), "₹15,000");
  // 12 Dec 2026, 13:00 UTC is 18:30 IST, still the 12th; 20:00 UTC is the 13th in India.
  assert.equal(callDateLabel(Date.UTC(2026, 11, 12, 13)), "12 December");
  assert.equal(callDateLabel(Date.UTC(2026, 11, 12, 20)), "13 December");
  assert.equal(COPY.prepared(null), "Prepared after our call");
  assert.equal(COPY.payLabel(25000), "Pay ₹25,000");
});

test("the instalment line shows only for a tier he has set, and only when the parts add up", () => {
  assert.deepEqual(INSTALMENT_SPLITS, {});
  assert.equal(instalmentLine(30000), null);
  assert.match(instalmentLine(30000, { 30000: [15000, 15000] }) ?? "", /two parts of ₹15,000/);
  assert.match(instalmentLine(30000, { 30000: [20000, 10000] }) ?? "", /₹20,000 and then ₹10,000/);
  assert.equal(instalmentLine(30000, { 30000: [15000, 10000] }), null);
  assert.equal(instalmentLine(25000, { 30000: [15000, 15000] }), null);
});

test("the message carries her first name and the link; without a name it still reads", () => {
  const m = roadmapMessage("Test", "https://www.swapnilumbarkarfitness.in/r/abc");
  assert.match(m, /^Hi Test, thank you for your time on the call\./);
  assert.ok(m.includes("https://www.swapnilumbarkarfitness.in/r/abc"));
  assert.match(roadmapMessage("", "u"), /^Hi, thank you/);
});

test("the template spec matches the code: name, UTILITY, body and placeholders", () => {
  const spec = read(`docs/templates/${ROADMAP_TEMPLATE}.md`);
  assert.match(spec, /\| Category \| UTILITY \|/);
  assert.ok(spec.includes(ROADMAP_TEMPLATE_BODY), "the spec's body differs from ROADMAP_TEMPLATE_BODY");
  assert.deepEqual(ROADMAP_TEMPLATE_BODY.match(/\{\{\d+\}\}/g), ["{{1}}", "{{2}}"]);
  assert.deepEqual(roadmapTemplateParams("Test", Date.UTC(2026, 11, 12, 13)), ["Test", "12 December"]);
  assert.ok(spec.includes("https://www.swapnilumbarkarfitness.in/r/{{1}}"));
  assert.doesNotMatch(ROADMAP_TEMPLATE_BODY, /—|₹|offer|discount|free|limited|today only/i);
});
