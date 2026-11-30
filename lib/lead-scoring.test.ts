/**
 * Unit tests for the lead-scoring model. Run: `npm test`
 * (node:test + type-stripping — no extra deps, no network, no Google creds.)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  codeWrittenTier,
  scoreLead,
  tierFor,
  scoreCommitment,
  scoreSeverity,
  scoreTried,
  type Answers,
} from "./lead-scoring.ts";

// ── "Lead Tier" (AK): only what the quiz wrote is a tier ────────────────────
// The June sheet formula (audit/apps-script/sheet-bound_Code.js,
// buildLeadScoring_v1) fills AK with these when AJ is blank or scored.
const FORMULA_TEXT = ["⏳ Awaiting ₹299", "🟢 GREEN — Hot", "🟡 YELLOW — Warm", "⚪ GRAY — Lukewarm", "🔴 RED — Cold"];

test("a Lead Tier cell counts as her tier only when the quiz wrote it", () => {
  for (const t of ["Best", "Average", "Worst"] as const) {
    assert.equal(codeWrittenTier(t), t);
    assert.equal(codeWrittenTier(` ${t} `), t);
    assert.equal(codeWrittenTier(tierFor(t === "Best" ? 90 : t === "Average" ? 50 : 10)), t);
  }
  for (const v of [...FORMULA_TEXT, "", "best", "Hot"]) assert.equal(codeWrittenTier(v), "", v);
});

test("the owner dashboard falls back to Lead Tier only through codeWrittenTier", () => {
  const src = readFileSync(join(import.meta.dirname, "..", "app/api/admin/dashboard/route.ts"), "utf8");
  assert.match(src, /tier: cell\(r, C\.quizTier\) \|\| codeWrittenTier\(cell\(r, C\.tier\)\)/);
  assert.doesNotMatch(src, /tier: cell\(r, C\.quizTier\) \|\| cell\(r, C\.tier\)/);
});

test("no comment blames the Cal.com Make scenario for the ₹299 text in Lead Tier", () => {
  // Make writes only indexes 18, 20, 31, 32 and 33 on the Leads tab, never AK (36).
  const files = ["lib/lead-scoring.ts", "app/api/quiz-lead/route.ts", "app/api/admin/dashboard/route.ts"];
  for (const f of files) {
    const src = readFileSync(join(import.meta.dirname, "..", f), "utf8");
    assert.doesNotMatch(src, /Make scenario writes a PAYMENT|payment status the Make scenario|shared with a payment status/i, f);
  }
});

test("tier boundaries", () => {
  assert.equal(tierFor(100), "Best");
  assert.equal(tierFor(70), "Best");
  assert.equal(tierFor(69), "Average");
  assert.equal(tierFor(45), "Average");
  assert.equal(tierFor(44), "Worst");
  assert.equal(tierFor(0), "Worst");
});

test("commitment scale buckets", () => {
  assert.equal(scoreCommitment({ commitment: 10 }), 15);
  assert.equal(scoreCommitment({ commitment: 8 }), 15);
  assert.equal(scoreCommitment({ commitment: 7 }), 8);
  assert.equal(scoreCommitment({ commitment: 5 }), 8);
  assert.equal(scoreCommitment({ commitment: 4 }), 2);
  assert.equal(scoreCommitment({ commitment: 1 }), 2);
  assert.equal(scoreCommitment({}), 0);
});

test("tried & failed counts real attempts only", () => {
  assert.equal(scoreTried({ tried: ["Multiple diets / nutritionists", "Gym / personal trainer"] }), 10);
  assert.equal(scoreTried({ tried: ["Gym / personal trainer"] }), 6);
  assert.equal(scoreTried({ tried: ["Nothing structured yet"] }), 3);
  assert.equal(scoreTried({}), 3);
});

test("severity: diagnosed + weight goal + long struggle = full", () => {
  const full: Answers = {
    diagnosis: "Yes — hypothyroidism",
    goal: "Lose the stubborn weight",
    duration: "Over a year",
  };
  assert.equal(scoreSeverity(full), 15);
  // one strong signal → mild
  assert.equal(scoreSeverity({ diagnosis: "Yes — Hashimoto's" }), 8);
  // nothing → none
  assert.equal(scoreSeverity({ diagnosis: "No, not diagnosed" }), 3);
});

test("perfect lead → 100 / Best", () => {
  const a: Answers = {
    investment: "I can invest ₹50,000",
    timing: "This week",
    commitment: 9,
    diagnosis: "Yes — hypothyroidism",
    goal: "Lose the stubborn weight",
    duration: "Over a year",
    tried: ["Multiple diets / nutritionists", "Online programs / YouTube"],
    profession: "Corporate / IT professional",
  };
  const r = scoreLead(a);
  assert.equal(r.score, 100);
  assert.equal(r.tier, "Best");
});

test("mid lead → Average band", () => {
  const a: Answers = {
    investment: "I can invest ₹15,000", // 15
    timing: "In a month or two", // 12
    commitment: 6, // 8
    diagnosis: "Yes — Hashimoto's", // severity mild = 8
    tried: ["Gym / personal trainer"], // 6
    profession: "Teacher / educator", // 5
  };
  const r = scoreLead(a);
  assert.equal(r.score, 54);
  assert.equal(r.tier, "Average");
});

test("cold lead → Worst band", () => {
  const a: Answers = {
    timing: "Just exploring for now", // 4
    commitment: 2, // 2
    diagnosis: "No, not diagnosed", // 3
    tried: ["Nothing structured yet"], // 3
    profession: "Something else", // 5
    // no investment → 0
  };
  const r = scoreLead(a);
  assert.equal(r.score, 17);
  assert.equal(r.tier, "Worst");
});

test("score is clamped to 0..100", () => {
  const r = scoreLead({});
  assert.ok(r.score >= 0 && r.score <= 100);
});
