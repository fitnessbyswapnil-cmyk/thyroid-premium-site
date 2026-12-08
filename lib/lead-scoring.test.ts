/**
 * Unit tests for the lead-scoring model. Run: `npm test`
 * (node:test + type-stripping — no extra deps, no network, no Google creds.)
 *
 * 9-Dec-2026 (QZ-05): the parts no quiz lead could earn left the table, the
 * top score is added up from the table, and the tiers start at a share of it.
 * The tests that pinned the old table are still here, changed on purpose and
 * marked where they are. The second half of this file runs the real mapping
 * (toLeadAnswers) over every option the quiz offers, read out of
 * app/decode/DecodeQuiz.tsx, so "reachable" below means by a real answer set.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  codeWrittenTier,
  scoreLead,
  tierFor,
  toLeadAnswers,
  scoreSeverity,
  scoreTried,
  scoreMetro,
  scoreInvestment,
  MAX_SCORE,
  PREVIOUS_TIER_CUTOFFS,
  SCORING,
  SCORING_INPUTS,
  TIER_CUTOFFS,
  TIER_SHARES,
  type Answers,
  type LeadTier,
  type ScoringPart,
} from "./lead-scoring.ts";
import { BUDGET_LABELS, BUDGET_OPTIONS, budgetBand } from "./budget-bands.ts";
import { NURTURE_MONEY_ANSWER } from "./decode-gate.ts";
import { OTHER_PROGRAMME_OPTIONS } from "./fit-route.ts";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const QUIZ = read("app/decode/DecodeQuiz.tsx");
const MODEL = read("lib/lead-scoring.ts");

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

test("the /decode quiz sends no profession to the lead score, and the table holds no points for one", () => {
  // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05). This test used to end by scoring
  // a profession at 6: the table kept those points for older rows. The quiz
  // stopped asking the question, nothing else calls scoreLead, and a stored
  // row is never rescored, so the points could no longer be earned by anyone.
  // They are out of the table. The mapping it reads moved to the library.
  assert.doesNotMatch(QUIZ, /id: "profession"/);
  assert.ok(!("profession" in toLeadAnswers({ profession: "Corporate / IT professional" })));
  assert.ok(!("icp" in SCORING), "the profession table is gone");
  assert.doesNotMatch(MODEL.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""), /profession/i);
  // An answer set that still carries one (an old caller, a stray key) scores as if it did not.
  const base: Answers = { investment: "I can invest ₹30,000", timing: "This month", city: "Pune" };
  const withProfession = { ...base, profession: "Corporate / IT professional" } as Answers;
  assert.equal(scoreLead(withProfession).score, scoreLead(base).score);
});

// ── "Lead Tier" (AK): only what the quiz wrote is a tier ────────────────────
// The June sheet formula (audit/apps-script/sheet-bound_Code.js,
// buildLeadScoring_v1) fills AK with these when AJ is blank or scored.
const FORMULA_TEXT = ["⏳ Awaiting ₹299", "🟢 GREEN — Hot", "🟡 YELLOW — Warm", "⚪ GRAY — Lukewarm", "🔴 RED — Cold"];

test("a Lead Tier cell counts as her tier only when the quiz wrote it", () => {
  for (const t of ["Best", "Average", "Worst"] as const) {
    assert.equal(codeWrittenTier(t), t);
    assert.equal(codeWrittenTier(` ${t} `), t);
    // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05): the three sample scores were
    // 90, 50 and 10 against cut-offs typed as 70 and 45. They are read off
    // the cut-offs now, so they stay inside their tier when the shares move.
    const sample = t === "Best" ? TIER_CUTOFFS.best : t === "Average" ? TIER_CUTOFFS.average : TIER_CUTOFFS.average - 1;
    assert.equal(codeWrittenTier(tierFor(sample)), t);
  }
  for (const v of [...FORMULA_TEXT, "", "best", "Hot"]) assert.equal(codeWrittenTier(v), "", v);
});

test("the owner dashboard falls back to Lead Tier only through codeWrittenTier", () => {
  const src = read("app/api/admin/dashboard/route.ts");
  assert.match(src, /tier: cell\(r, C\.quizTier\) \|\| codeWrittenTier\(cell\(r, C\.tier\)\)/);
  assert.doesNotMatch(src, /tier: cell\(r, C\.quizTier\) \|\| cell\(r, C\.tier\)/);
});

test("no comment blames the Cal.com Make scenario for the ₹299 text in Lead Tier", () => {
  // Make writes only indexes 18, 20, 31, 32 and 33 on the Leads tab, never AK (36).
  const files = ["lib/lead-scoring.ts", "app/api/quiz-lead/route.ts", "app/api/admin/dashboard/route.ts"];
  for (const f of files) {
    assert.doesNotMatch(read(f), /Make scenario writes a PAYMENT|payment status the Make scenario|shared with a payment status/i, f);
  }
});

test("tier boundaries, both ways on each cut-off", () => {
  // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05). This pinned 70 and 45 against a
  // top score of 100 that no quiz lead could reach. The cut-offs are the same
  // shares of the real top score now; the test reads them, so it holds
  // whichever shares the owner picks.
  assert.equal(tierFor(MAX_SCORE), "Best");
  assert.equal(tierFor(TIER_CUTOFFS.best), "Best");
  assert.equal(tierFor(TIER_CUTOFFS.best - 1), "Average", "one point below Best is Average");
  assert.equal(tierFor(TIER_CUTOFFS.average), "Average");
  assert.equal(tierFor(TIER_CUTOFFS.average - 1), "Worst", "one point below Average is Worst");
  assert.equal(tierFor(0), "Worst");
  assert.ok(TIER_CUTOFFS.best > TIER_CUTOFFS.average && TIER_CUTOFFS.average > 0);
  assert.ok(TIER_CUTOFFS.best <= MAX_SCORE, "Best is inside the scale");
});

test("the cut-offs used until 9-Dec-2026 are kept, and tierFor can still apply them", () => {
  assert.deepEqual(PREVIOUS_TIER_CUTOFFS, { best: 70, average: 45 });
  assert.equal(tierFor(70, PREVIOUS_TIER_CUTOFFS), "Best");
  assert.equal(tierFor(69, PREVIOUS_TIER_CUTOFFS), "Average");
  assert.equal(tierFor(45, PREVIOUS_TIER_CUTOFFS), "Average");
  assert.equal(tierFor(44, PREVIOUS_TIER_CUTOFFS), "Worst");
  // Nothing tiers a new lead with them: scoreLead uses today's.
  assert.equal(scoreLead({}).tier, tierFor(scoreLead({}).score, TIER_CUTOFFS));
});

test("there is no commitment part: nothing in the quiz ever fed it", () => {
  // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05). This test pinned the 1 to 10
  // "commitment" buckets (15, 8 and 2 points). No question supplied that
  // answer, so the 15 points sat in the top score and could not be earned.
  // The part and its scorer are gone, and an answer set that carries a
  // commitment figure scores as if it did not.
  assert.ok(!("commitment" in SCORING));
  assert.ok(!("commitment" in SCORING_INPUTS));
  assert.doesNotMatch(MODEL, /scoreCommitment/);
  const base: Answers = { investment: "I can invest ₹30,000", timing: "This week" };
  for (const n of [10, 8, 5, 1]) {
    assert.equal(scoreLead({ ...base, commitment: n } as Answers).score, scoreLead(base).score, String(n));
  }
});

test("paid for help before: one attempt or none, which is all the quiz asks", () => {
  // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05). Two attempts used to earn 10.
  // The quiz asks one yes or no question about paid help and reports at most
  // one attempt, so that level could not be earned. One or more attempts earn
  // the same 6 they always did; none earns 3.
  assert.deepEqual(SCORING.tried, { some: 6, none: 3 });
  assert.equal(scoreTried({ tried: ["Multiple diets / nutritionists", "Gym / personal trainer"] }), 6);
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

test("perfect lead → the top score / Best", () => {
  // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05). This lead scored 100 with a
  // commitment of 9 and a profession, neither of which the quiz could send.
  // The same answers without them score the top of today's table.
  const a: Answers = {
    investment: "I can invest ₹50,000",
    timing: "This week",
    diagnosis: "Yes — hypothyroidism",
    goal: "Lose the stubborn weight",
    duration: "Over a year",
    tried: ["Multiple diets / nutritionists", "Online programs / YouTube"],
    city: "Mumbai", // metro 4
  };
  const r = scoreLead(a);
  assert.equal(r.score, MAX_SCORE);
  assert.equal(r.tier, "Best");
  assert.deepEqual(r.breakdown, { investment: 30, timing: 20, severity: 15, tried: 6, metro: 4 });
});

test("mid lead → Average band", () => {
  // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05): 52 with a commitment of 6 (8
  // points) and a profession (3 points) the quiz could not send; 41 without.
  const a: Answers = {
    investment: "I can invest ₹15,000", // 15
    timing: "In a month or two", // 12
    diagnosis: "Yes — Hashimoto's", // severity mild = 8
    tried: ["Gym / personal trainer"], // 6
  };
  const r = scoreLead(a);
  assert.equal(r.score, 41);
  assert.equal(r.tier, "Average");
});

test("cold lead → Worst band", () => {
  // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05): 15 with a commitment of 2 (2
  // points) and a profession (3 points); 10 without.
  const a: Answers = {
    timing: "Just exploring for now", // 4
    diagnosis: "No, not diagnosed", // 3
    tried: ["Nothing structured yet"], // 3
    // no investment → 0
  };
  const r = scoreLead(a);
  assert.equal(r.score, 10);
  assert.equal(r.tier, "Worst");
});

test("score is clamped to 0..the top score", () => {
  const r = scoreLead({});
  assert.ok(r.score >= 0 && r.score <= MAX_SCORE);
});

// ── Metro city: 4 points (2-Dec-2026) ───────────────────────────────────────

test("a metro city is worth 4, with or without anything else", () => {
  // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05). This pinned "ICP fit" at 10: the
  // best profession (6) plus a metro city (4). The profession half is out of
  // the table, so the metro points are a part of their own.
  assert.equal(SCORING.metro, 4);
  assert.equal(scoreMetro({ city: "Delhi NCR" }), 4);
  assert.equal(scoreMetro({ city: "Bengaluru" }), 4);
  assert.equal(scoreMetro({ city: "Pune" }), 4);
  assert.equal(scoreMetro({ city: "Somewhere else" }), 0);
  assert.equal(scoreMetro({}), 0);
});

test("no profession outranks another: the answer is not read at all", () => {
  // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05). This held the order of the six
  // professions after the 2-Dec rescale. With no profession points, the rule
  // it protects is the plain one: two leads who differ only in a profession
  // some older caller attached score the same.
  const base: Answers = { investment: "I can invest ₹30,000", timing: "This month", city: "Pune" };
  const scores = ["Corporate / IT professional", "Teacher / educator", "Homemaker", "Something else"]
    .map((profession) => scoreLead({ ...base, profession } as Answers).score);
  assert.deepEqual([...new Set(scores)], [scoreLead(base).score]);
});

test("a metro city moves the same lead up by exactly 4", () => {
  const base: Answers = { investment: "I can invest ₹30,000", timing: "This month" };
  assert.equal(scoreLead({ ...base, city: "Hyderabad" }).score - scoreLead({ ...base, city: "Kerala" }).score, 4);
});

test("the top score is added up from the table, and the tiers sit at their shares of it", () => {
  // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05). This pinned the top score at 100
  // by adding seven figures, three of which no quiz lead could earn. The top
  // score is now worked out in the model from the table; this adds it up a
  // second way and holds the two equal.
  const best = (part: number | Record<string, number>) => (typeof part === "number" ? part : Math.max(...Object.values(part)));
  const max = (Object.keys(SCORING) as ScoringPart[]).reduce((sum, p) => sum + best(SCORING[p]), 0);
  assert.equal(MAX_SCORE, max);
  // What it is today. A change to the table changes this line on purpose.
  assert.equal(MAX_SCORE, 75);
  // The model never types the top score or a cut-off: both come from the table.
  const code = MODEL.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.match(code, /export const MAX_SCORE: number = Object\.values\(SCORING\)\.reduce\(/);
  assert.match(code, /export const TIER_CUTOFFS = \{ best: cutoffAt\(TIER_SHARES\.best\), average: cutoffAt\(TIER_SHARES\.average\) \} as const;/);

  // The shares are the ones the tiers had of the old nominal 100. The owner
  // picks them (scripts/backtest-fit.mjs prints the table he picks from).
  assert.deepEqual(TIER_SHARES, { best: PREVIOUS_TIER_CUTOFFS.best, average: PREVIOUS_TIER_CUTOFFS.average });
  // A cut-off is its share of the top score, rounded up: never under the share.
  for (const tier of ["best", "average"] as const) {
    const cut = TIER_CUTOFFS[tier];
    assert.ok(cut * 100 >= MAX_SCORE * TIER_SHARES[tier], `${tier} is at least its share`);
    assert.ok((cut - 1) * 100 < MAX_SCORE * TIER_SHARES[tier], `${tier} is the first whole score at its share`);
  }
  // What they are today, at 70% and 45% of 75.
  assert.deepEqual(TIER_CUTOFFS, { best: 53, average: 34 });
});

test("the /decode quiz passes her city to the lead score", () => {
  // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05): the mapping moved out of the
  // quiz file into the library, so this runs it instead of reading its text.
  assert.equal(toLeadAnswers({ city: "Pune" }).city, "Pune");
  assert.equal(toLeadAnswers({}).city, "");
  assert.equal(scoreMetro(toLeadAnswers({ city: "Pune" })), 4);
});

test("Kolkata and Ahmedabad count as metro", () => {
  for (const c of ["Kolkata", "Ahmedabad"]) {
    assert.equal(scoreMetro({ city: c }), 4, c);
  }
});

test('"Not right now" to the budget earns no investment points', () => {
  // lib/decode-gate.ts: she cannot invest now. Zero is written out in SCORING
  // so it reads as a decision; the other parts still score her.
  // Changed 9-Dec-2026 (QZ-02): the table is keyed by band now, so the zero is
  // looked up under the band "Not right now" is read as. The number is the same.
  assert.equal(budgetBand("Not right now"), "none");
  assert.equal(SCORING.investment.none, 0);
  assert.equal(scoreInvestment({ investment: "Not right now" }), 0);
  const base: Answers = { timing: "This week", city: "Pune" };
  assert.equal(
    scoreLead({ ...base, investment: "Not right now" }).score,
    scoreLead({ ...base, investment: "" }).score,
  );
  assert.ok(
    scoreLead({ ...base, investment: "Not right now" }).score < scoreLead({ ...base, investment: "I can invest ₹15,000" }).score,
  );
});

// ── The quiz's real answer sets (QZ-05, 9-Dec-2026) ─────────────────────────
// From here down, every answer set is one the quiz can really produce: the
// option lists are read out of DecodeQuiz.tsx and mapped by toLeadAnswers.

/** Option lists the quiz takes from a library; the quiz spreads each by name. */
const SPREAD: Record<string, readonly string[]> = { BUDGET_LABELS, OTHER_PROGRAMME_OPTIONS };

/** The quiz's questions as the file declares them: id and options. */
function quizQuestions(): { id: string; options: string[] }[] {
  const at = QUIZ.indexOf("const QUESTIONS: Q[] = [");
  assert.ok(at > -1, "the quiz's question list must be found");
  const block = QUIZ.slice(at, QUIZ.indexOf("\n];", at));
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

const QUESTIONS = quizQuestions();
const optionsOf = (id: string): string[] => {
  const q = QUESTIONS.find((x) => x.id === id);
  assert.ok(q && q.options.length > 0, `the quiz has no "${id}" question`);
  return q.options;
};

/** The questions whose answer the lead score reads. The test below holds this list to the mapping. */
const SCORED_QUESTIONS = ["budget", "timing", "diagnosis", "stuck", "pattern", "tried", "city"] as const;

type Scored = { taps: Record<string, string>; answers: Required<Answers>; score: number; tier: LeadTier; breakdown: Record<ScoringPart, number> };

/** Every combination of the scored questions' options, scored once. */
const ALL: Scored[] = (() => {
  let sets: Record<string, string>[] = [{}];
  for (const id of SCORED_QUESTIONS) {
    sets = sets.flatMap((set) => optionsOf(id).map((option) => ({ ...set, [id]: option })));
  }
  return sets.map((taps) => {
    const answers = toLeadAnswers(taps);
    return { taps, answers, ...scoreLead(answers) };
  });
})();

test("the answer sets below are the quiz's own: every scored question is found, and no other question moves the score", () => {
  assert.equal(ALL.length, SCORED_QUESTIONS.reduce((n, id) => n * optionsOf(id).length, 1));
  assert.ok(ALL.length > 1000, "a real spread of answer sets");
  // A question outside the list changes nothing, whichever option she taps.
  const base = ALL[0].taps;
  for (const q of QUESTIONS) {
    if ((SCORED_QUESTIONS as readonly string[]).includes(q.id)) continue;
    for (const option of q.options) {
      assert.deepEqual(scoreLead(toLeadAnswers({ ...base, [q.id]: option })), scoreLead(toLeadAnswers(base)), `${q.id} moved the score`);
    }
  }
  // A question inside the list is read: some option of it changes the mapped answers.
  for (const id of SCORED_QUESTIONS) {
    const mapped = new Set(optionsOf(id).map((option) => JSON.stringify(toLeadAnswers({ ...base, [id]: option }))));
    assert.ok(mapped.size > 1, `${id} is listed as scored but the mapping ignores it`);
  }
});

test("the top score is one a real answer set reaches, and none goes past it", () => {
  const top = Math.max(...ALL.map((r) => r.score));
  assert.equal(top, MAX_SCORE, "the computed maximum is the maximum the quiz can produce");
  const perfect = ALL.filter((r) => r.score === MAX_SCORE);
  assert.ok(perfect.length >= 1);
  for (const r of perfect) assert.equal(r.tier, "Best");
  // The raw sum is never over the top, so the clamp in scoreLead never bites.
  for (const r of ALL) assert.equal(r.score, Object.values(r.breakdown).reduce((s, n) => s + n, 0));
});

test("every tier is one a real answer set lands in, and Best is not out of reach", () => {
  const count = (tier: LeadTier) => ALL.filter((r) => r.tier === tier).length;
  assert.ok(count("Best") >= 1, "Best is reachable");
  assert.ok(count("Average") >= 1);
  assert.ok(count("Worst") >= 1);
  // Both ways at each cut-off, with real answer sets: a set scoring exactly
  // the cut-off is in the tier, and no set under it is.
  for (const r of ALL) {
    assert.equal(r.tier === "Best", r.score >= TIER_CUTOFFS.best);
    assert.equal(r.tier === "Worst", r.score < TIER_CUTOFFS.average);
  }
  // Best does not take a perfect lead: a lead short of the top in one part still makes it.
  assert.ok(ALL.some((r) => r.tier === "Best" && r.score < MAX_SCORE));
  // With the cut-offs used until this change, measured on this table, Best
  // took a near-perfect lead: this is what the re-base is for.
  const before = ALL.filter((r) => tierFor(r.score, PREVIOUS_TIER_CUTOFFS) === "Best").length;
  assert.ok(count("Best") > before, "more real answer sets reach Best than did");
});

test('an answer set with "Not right now" to the budget can never reach Best', () => {
  const notNow = ALL.filter((r) => r.taps.budget === NURTURE_MONEY_ANSWER);
  assert.equal(notNow.length, ALL.length / optionsOf("budget").length);
  for (const r of notNow) assert.notEqual(r.tier, "Best");
  const most = Math.max(...notNow.map((r) => r.score));
  assert.equal(most, MAX_SCORE - Math.max(...Object.values(SCORING.investment)), "everything but the budget points");
  assert.ok(most < TIER_CUTOFFS.best);
  // Both ways: the same best set with a budget in the price range is Best.
  const strongest = notNow.find((r) => r.score === most);
  assert.ok(strongest);
  const inRange = BUDGET_OPTIONS.find((o) => o.band === "high");
  assert.ok(inRange);
  assert.equal(scoreLead(toLeadAnswers({ ...strongest.taps, budget: inRange.label })).tier, "Best");
});

// ── No dead part ────────────────────────────────────────────────────────────

/**
 * The parts of a table that cannot be earned: a part with no answers listed
 * for it, or one that lists an answer the mapping does not supply.
 */
function deadParts(parts: readonly string[], inputs: Readonly<Record<string, readonly string[]>>, supplied: readonly string[]): string[] {
  return parts.filter((part) => !inputs[part]?.length || inputs[part].some((key) => !supplied.includes(key)));
}

test("SCORING has no part the quiz's mapping cannot supply", () => {
  const parts = Object.keys(SCORING);
  const supplied = Object.keys(toLeadAnswers({}));
  assert.deepEqual(Object.keys(SCORING_INPUTS), parts, "every part names the answers it reads, in the table's order");
  assert.deepEqual(deadParts(parts, SCORING_INPUTS, supplied), []);
  // And nothing is mapped for no reason: every answer the mapping supplies is read by a part.
  const readSomewhere = new Set<string>(Object.values(SCORING_INPUTS).flat());
  assert.deepEqual(supplied.filter((key) => !readSomewhere.has(key)), []);

  // The check itself, both ways, on made-up tables. The first is the table
  // as it stood before this change: "commitment" had no answer behind it.
  assert.deepEqual(
    deadParts(["investment", "commitment"], { investment: ["investment"], commitment: ["commitment"] }, ["investment", "timing"]),
    ["commitment"],
  );
  assert.deepEqual(deadParts(["investment", "icp"], { investment: ["investment"] }, ["investment"]), ["icp"], "a part with no answers listed is dead too");
  assert.deepEqual(deadParts(["investment"], { investment: ["investment"] }, ["investment"]), []);
});

test("each scorer reads exactly the answers its part lists", () => {
  // SCORING_INPUTS is only worth trusting if it matches the code, so this
  // reads the scorers' own text: every `a.<answer>` inside a scorer.
  const code = MODEL.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const part of Object.keys(SCORING) as ScoringPart[]) {
    const name = `score${part[0].toUpperCase()}${part.slice(1)}`;
    const at = code.indexOf(`export function ${name}(a: Answers): number {`);
    assert.ok(at > -1, `${name} is the scorer for "${part}"`);
    const body = code.slice(at, code.indexOf("\n}\n", at));
    const reads = [...new Set([...body.matchAll(/\ba\.([a-zA-Z]+)/g)].map((m) => m[1]))].sort();
    assert.deepEqual(reads, [...SCORING_INPUTS[part]].sort(), part);
    assert.match(code, new RegExp(`\\b${part}: ${name},`), `${name} is wired into SCORERS`);
  }
  // scoreLead runs the scorers from that one list, so its breakdown has the table's parts and no other.
  assert.deepEqual(Object.keys(scoreLead({}).breakdown), Object.keys(SCORING));
});

test("every part is earned by a real answer set, in full, and makes a difference", () => {
  const best = (part: number | Record<string, number>) => (typeof part === "number" ? part : Math.max(...Object.values(part)));
  for (const part of Object.keys(SCORING) as ScoringPart[]) {
    const seen = new Set(ALL.map((r) => r.breakdown[part]));
    assert.ok(seen.has(best(SCORING[part])), `no real answer set earns the best of "${part}"`);
    assert.ok(seen.size > 1, `"${part}" gives every real answer set the same points`);
  }
});

test("every figure in the table is earned by a real answer set, bar the two floors for an answer the quiz cannot give", () => {
  const keyByValue = (table: Record<string, number>, value: number): string => {
    const keys = Object.keys(table).filter((k) => table[k] === value);
    assert.equal(keys.length, 1, "the levels of this part have distinct points");
    return keys[0];
  };
  const earned = new Set<string>();
  for (const r of ALL) {
    earned.add(`investment.${budgetBand(r.answers.investment)}`);
    earned.add(`timing.${r.answers.timing}`);
    earned.add(`severity.${keyByValue(SCORING.severity, r.breakdown.severity)}`);
    earned.add(`tried.${keyByValue(SCORING.tried, r.breakdown.tried)}`);
  }
  const table = (["investment", "timing", "severity", "tried"] as const)
    .flatMap((part) => Object.keys(SCORING[part]).map((level) => `${part}.${level}`));
  // "unknown" is a budget answer the quiz never offered, and "none" is a lead
  // with no fit signal at all, which the mapping cannot produce because every
  // quiz lead has a weight goal. Neither is the best of its part, so neither
  // is in the top score. A third name here is a level that went dead.
  assert.deepEqual(table.filter((entry) => !earned.has(entry)), ["investment.unknown", "severity.none"]);
  // Every timing option the quiz offers has points written for it.
  for (const option of optionsOf("timing")) assert.ok(option in SCORING.timing, option);
});

test("the quiz scores through the library's mapping, and keeps no copy of it", () => {
  // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05): two tests above used to read the
  // mapping's text out of the quiz file. It lives in lib/lead-scoring.ts now.
  assert.match(QUIZ, /import \{ scoreLead, toLeadAnswers \} from "@\/lib\/lead-scoring";/);
  assert.doesNotMatch(QUIZ, /function toLeadAnswers\(/);
  assert.equal((QUIZ.match(/scoreLead\(toLeadAnswers\(a\)\)/g) ?? []).length, 2, "the result screen and the gate submit");
  assert.match(MODEL, /export function toLeadAnswers\(/);
});
