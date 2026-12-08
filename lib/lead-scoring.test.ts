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
  scoreIcp,
  scoreInvestment,
  SCORING,
  type Answers,
} from "./lead-scoring.ts";
import { BUDGET_OPTIONS, budgetBand } from "./budget-bands.ts";

// ── Budget points, by band (QZ-02, 9-Dec-2026) ──────────────────────────────

test("the budget answers stored before 9-Dec-2026 score exactly what they did", () => {
  // These numbers were read off the model before the change and copied here.
  const BEFORE: Record<string, number> = {
    "I can invest ₹50,000": 30,
    "I can invest ₹30,000": 30,
    "I can invest ₹15,000": 15,
    "I'll decide on the call": 15,
    "Not right now": 0,
    "": 0,
    "Something the quiz never offered": 0,
  };
  for (const [label, points] of Object.entries(BEFORE)) {
    assert.equal(scoreInvestment({ investment: label }), points, label || "(blank)");
  }
  assert.equal(scoreInvestment({}), 0);
});

test("today's budget options score by band: the price range and above in full, the rest in step", () => {
  const points = (band: string) => BUDGET_OPTIONS.filter((o) => o.band === band).map((o) => scoreInvestment({ investment: o.label }));
  assert.deepEqual(points("high"), [30, 30]);
  assert.deepEqual(points("mid"), [15]);
  assert.deepEqual(points("low"), [8]);
  assert.deepEqual(points("decide"), [15]);
  assert.deepEqual(points("none"), [0]);
  // Every band has points written out; nothing falls through to undefined.
  for (const band of ["high", "mid", "low", "decide", "none", "unknown"] as const) {
    assert.equal(typeof SCORING.investment[band], "number", band);
  }
  // A lower band never outscores a higher one.
  assert.ok(SCORING.investment.high > SCORING.investment.mid);
  assert.ok(SCORING.investment.mid > SCORING.investment.low);
  assert.ok(SCORING.investment.low > SCORING.investment.none);
});

test("the /decode quiz no longer sends a profession to the lead score, and the table still reads older rows", () => {
  const quiz = readFileSync(join(import.meta.dirname, "..", "app/decode/DecodeQuiz.tsx"), "utf8");
  const fn = quiz.slice(quiz.indexOf("function toLeadAnswers("), quiz.indexOf("\n}\n", quiz.indexOf("function toLeadAnswers(")));
  assert.doesNotMatch(fn, /profession/);
  assert.doesNotMatch(quiz, /id: "profession"/);
  // Older rows and other entry points still carry one, and it still scores.
  assert.equal(scoreIcp({ profession: "Corporate / IT professional" }), 6);
});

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
    profession: "Corporate / IT professional", // 6
    city: "Mumbai", // metro 4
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
    profession: "Teacher / educator", // 3
  };
  const r = scoreLead(a);
  assert.equal(r.score, 52);
  assert.equal(r.tier, "Average");
});

test("cold lead → Worst band", () => {
  const a: Answers = {
    timing: "Just exploring for now", // 4
    commitment: 2, // 2
    diagnosis: "No, not diagnosed", // 3
    tried: ["Nothing structured yet"], // 3
    profession: "Something else", // 3
    // no investment → 0
  };
  const r = scoreLead(a);
  assert.equal(r.score, 15);
  assert.equal(r.tier, "Worst");
});

test("score is clamped to 0..100", () => {
  const r = scoreLead({});
  assert.ok(r.score >= 0 && r.score <= 100);
});

// ── ICP fit: profession up to 6 + metro city 4 (2-Dec-2026) ─────────────────

test("ICP fit is still worth 10 at most: the best profession plus a metro city", () => {
  const top = Math.max(...Object.values(SCORING.icp));
  assert.equal(top + SCORING.metro, 10);
  assert.equal(scoreIcp({ profession: "Corporate / IT professional", city: "Delhi NCR" }), 10);
  assert.equal(scoreIcp({ profession: "Corporate / IT professional", city: "Somewhere else" }), 6);
  assert.equal(scoreIcp({ profession: "Homemaker", city: "Bengaluru" }), 7);
  assert.equal(scoreIcp({ city: "Pune" }), 4, "metro counts even with no profession answer");
  assert.equal(scoreIcp({}), 0);
});

test("professions keep their order after the rescale", () => {
  const p = SCORING.icp;
  assert.ok(p["Corporate / IT professional"] > p["Teacher / educator"]);
  assert.equal(p["Business owner / entrepreneur"], p["Doctor / healthcare"]);
  assert.equal(p["Homemaker"], p["Something else"]);
});

test("a metro city moves the same lead up by exactly 4", () => {
  const base: Answers = { investment: "I can invest ₹30,000", timing: "This month", profession: "Homemaker" };
  assert.equal(scoreLead({ ...base, city: "Hyderabad" }).score - scoreLead({ ...base, city: "Kerala" }).score, 4);
});

test("the maximum is still 100 and the tiers keep their cutoffs", () => {
  const max =
    Math.max(...Object.values(SCORING.investment)) + Math.max(...Object.values(SCORING.timing)) +
    SCORING.commitment.veryReady + SCORING.severity.full + SCORING.tried.multiple +
    Math.max(...Object.values(SCORING.icp)) + SCORING.metro;
  assert.equal(max, 100);
});

test("the /decode quiz passes her city to the lead score", () => {
  const quiz = readFileSync(join(import.meta.dirname, "..", "app/decode/DecodeQuiz.tsx"), "utf8");
  const fn = quiz.slice(quiz.indexOf("function toLeadAnswers("), quiz.indexOf("\n}\n", quiz.indexOf("function toLeadAnswers(")));
  assert.match(fn, /city: a\.city \?\? ""/);
});

test("Kolkata and Ahmedabad already count as metro if the quiz ever offers them", () => {
  for (const c of ["Kolkata", "Ahmedabad"]) {
    assert.equal(scoreIcp({ profession: "Homemaker", city: c }), 7, c);
  }
});

test('"Not right now" to the budget earns no investment points', () => {
  // lib/decode-gate.ts: she cannot invest now. Zero is written out in SCORING
  // so it reads as a decision; the other three dimensions still score her.
  // Changed 9-Dec-2026 (QZ-02): the table is keyed by band now, so the zero is
  // looked up under the band "Not right now" is read as. The number is the same.
  assert.equal(budgetBand("Not right now"), "none");
  assert.equal(SCORING.investment.none, 0);
  assert.equal(scoreInvestment({ investment: "Not right now" }), 0);
  const base: Answers = { timing: "This week", profession: "Homemaker", city: "Pune" };
  assert.equal(
    scoreLead({ ...base, investment: "Not right now" }).score,
    scoreLead({ ...base, investment: "" }).score,
  );
  assert.ok(
    scoreLead({ ...base, investment: "Not right now" }).score < scoreLead({ ...base, investment: "I can invest ₹15,000" }).score,
  );
});
