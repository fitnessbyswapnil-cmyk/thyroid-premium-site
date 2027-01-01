import test from "node:test";
import assert from "node:assert/strict";
import { leadScore100, bandFor, bandCutoffsFrom, bandOf, partnerCapped, BAND_CUTOFFS, PARTS, ACTION_POINTS, type LeadAnswers, type LeadActions } from "./lead-score-100.ts";

const none: LeadActions = { booked: false, confirmed: false, reportSent: false, replied: false };
const all: LeadActions = { booked: true, confirmed: true, reportSent: true, replied: true };

const best: LeadAnswers = {
  budget: "I can invest ₹50,000",
  tried: "Yes, ₹10,000 to ₹25,000",
  decision: "Yes, I decide on my own",
  timing: "This week",
  diagnosis: "Yes, hypothyroid and on medication",
  stuck: "1 to 3 years",
  goal: "10 to 15 kg",
  pattern: "I eat less, and the weight still goes up",
  city: "Mumbai",
  age: "41 to 50",
};

test("the parts are worth 100 in all", () => {
  assert.equal(PARTS.reduce((s, p) => s + p.max, 0), 100);
  assert.equal(Object.values(ACTION_POINTS).reduce((s, n) => s + n, 0), 20);
});

test("a strong buyer who booked and confirmed is Hot", () => {
  const r = leadScore100(best, { ...none, booked: true, confirmed: true });
  assert.equal(r?.score, 88);
  assert.equal(r?.band, "Hot");
  const sum = r!.parts.reduce((s, p) => s + p.got, 0);
  assert.ok(Math.abs(sum - r!.score) <= 2, "parts add up to the score within rounding");
});

test("every answer at its best and every action taken scores 100", () => {
  const top = { ...best, tried: "Yes, more than ₹25,000", stuck: "More than 3 years" };
  assert.equal(leadScore100(top, all)?.score, 100);
});

test("high pain but cannot pay and only exploring scores low", () => {
  const r = leadScore100({
    ...best, budget: "Not right now", tried: "No, never", timing: "Just exploring for now",
    decision: "No, I need to discuss it with my spouse or family", partner: "no",
  }, { ...none, booked: true });
  assert.ok(r && r.score < 55, `got ${r?.score}`);
  assert.equal(r?.band, "Cool");
});

test("a shared decision scores more when the partner will join the call", () => {
  const shared = { ...best, decision: "No, I need to discuss it with my spouse or family" };
  const joins = leadScore100({ ...shared, partner: "yes" }, none)!.score;
  const unsure = leadScore100({ ...shared, partner: "unsure" }, none)!.score;
  const alone = leadScore100({ ...shared, partner: "no" }, none)!.score;
  assert.ok(joins > unsure && unsure > alone);
  assert.ok(leadScore100(best, none)!.score > joins);
});

test("not on medication is not read as on medication", () => {
  const on = leadScore100(best, none)!;
  const off = leadScore100({ ...best, diagnosis: "Yes, hypothyroid but not on medication" }, none)!;
  assert.ok(on.parts.find((p) => p.id === "need")!.got >= off.parts.find((p) => p.id === "need")!.got);
});

test("unanswered questions are left out, not scored zero", () => {
  const few = { budget: best.budget, timing: best.timing, decision: best.decision };
  assert.equal(leadScore100(few, none)?.score, 80);
});

test("fewer than three answers gives no score", () => {
  assert.equal(leadScore100({ budget: best.budget, timing: best.timing }, all), null);
  assert.equal(leadScore100(null, all), null);
});

test("each action after the quiz adds 5", () => {
  const base = leadScore100(best, none)!.score;
  assert.equal(leadScore100(best, { ...none, reportSent: true })!.score, base + 5);
  assert.equal(leadScore100(best, all)!.score, Math.min(100, base + 20));
});

test("bands", () => {
  assert.equal(bandFor(75), "Hot");
  assert.equal(bandFor(74), "Warm");
  assert.equal(bandFor(55), "Warm");
  assert.equal(bandFor(54), "Cool");
});

test("answers are read from a sheet row by header name, rightmost copy, blanks left out", async () => {
  const { answerColumns, answersFromRow } = await import("./lead-score-100.ts");
  const header = ["Timestamp", "City", "Investment Ability", "Timing", "City", "Diagnosis"];
  const cols = answerColumns(header);
  assert.equal(cols.city, 4);
  assert.equal(cols.budget, 2);
  assert.equal(cols.tried, -1);
  const a = answersFromRow(cols, ["t", "Old", "I can invest ₹30,000", "This month", "Pune", ""]);
  assert.deepEqual(a, { city: "Pune", budget: "I can invest ₹30,000", timing: "This month" });
});

const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const countBands = (scores: number[]) => {
  const cutoffs = bandCutoffsFrom(scores);
  const out = { Hot: 0, Warm: 0, Cool: 0 };
  for (const n of scores) out[bandFor(n, cutoffs)]++;
  return out;
};

test("under 20 booked scores the fixed cutoffs stand", () => {
  assert.deepEqual(bandCutoffsFrom(upTo(19)), { hot: 75, warm: 55, from: 19, fixed: true });
  assert.deepEqual(bandCutoffsFrom([]), { hot: 75, warm: 55, from: 0, fixed: true });
});

test("from 20 scores: top 30% Hot, bottom 20% Cool, counted", () => {
  assert.deepEqual(bandCutoffsFrom(upTo(20)), { hot: 15, warm: 5, from: 20, fixed: false });
  assert.deepEqual(countBands(upTo(20)), { Hot: 6, Warm: 10, Cool: 4 });
  assert.deepEqual(bandCutoffsFrom(upTo(100)), { hot: 71, warm: 21, from: 100, fixed: false });
  assert.deepEqual(countBands(upTo(100)), { Hot: 30, Warm: 50, Cool: 20 });
});

test("every sample size gives the rounded counts", () => {
  for (let n = 20; n <= 300; n++) {
    // round(3n/10) and round(2n/10) in whole numbers, halves up.
    const hot = Math.floor((3 * n + 5) / 10);
    const cool = Math.floor((2 * n + 5) / 10);
    assert.deepEqual(countBands(upTo(n)), { Hot: hot, Warm: n - hot - cool, Cool: cool }, `n=${n}`);
  }
});

test("equal scores: warm is never above hot", () => {
  assert.deepEqual(bandCutoffsFrom(Array(25).fill(60)), { hot: 60, warm: 60, from: 25, fixed: false });
});

test("NaN and Infinity are dropped and not counted", () => {
  const junk = [NaN, Infinity, -Infinity];
  assert.deepEqual(bandCutoffsFrom([...junk, ...upTo(20)]), bandCutoffsFrom(upTo(20)));
  assert.deepEqual(bandCutoffsFrom([...upTo(19), ...junk]), { hot: 75, warm: 55, from: 19, fixed: true });
});

test("the scores passed in are not reordered or changed", () => {
  const scores = [NaN, ...upTo(30).reverse()];
  const before = [...scores];
  bandCutoffsFrom(scores);
  assert.deepEqual(scores, before);
});

// The wordings the Leads sheet holds, from /decode, /assessment and /book.
const SHARED = [
  "No, I need to discuss it with my spouse or family",
  "No, I need to discuss it with my spouse/family",
  "My partner / family decides",
];
const SOLE = [
  "Yes, I decide on my own",
  "Yes, I am the sole financial decision-maker",
  "I decide for myself",
  "I decide, then tell my family",
  "I discuss with my partner, but it's my choice",
];

test("partner cap: a shared decision is Hot only when the partner is joining", () => {
  for (const decision of SHARED) {
    for (const partner of ["no", "No", "unsure", "not sure", "", undefined]) {
      assert.equal(bandOf(90, { decision, partner }), "Warm", `${decision} + ${partner}`);
    }
    for (const partner of ["yes", "Yes", " YES "]) {
      assert.equal(bandOf(90, { decision, partner }), "Hot", `${decision} + ${partner}`);
    }
  }
});

test("partner cap: not applied when she decides alone or did not answer", () => {
  for (const decision of SOLE) {
    for (const partner of ["no", "unsure", undefined]) assert.equal(partnerCapped({ decision, partner }), false, decision);
    assert.equal(bandOf(90, { decision, partner: "no" }), "Hot", decision);
  }
  for (const answers of [null, undefined, {}, { decision: " ", partner: "no" }]) {
    assert.equal(partnerCapped(answers), false);
    assert.equal(bandOf(90, answers), "Hot");
  }
});

test("partner cap: Warm and Cool stay as they are", () => {
  const capped = { decision: SHARED[0], partner: "no" };
  assert.equal(bandOf(BAND_CUTOFFS.hot - 1, capped), "Warm");
  assert.equal(bandOf(BAND_CUTOFFS.warm - 1, capped), "Cool");
  assert.equal(bandOf(65, capped, { hot: 60, warm: 40 }), "Warm");
  assert.equal(bandOf(39, capped, { hot: 60, warm: 40 }), "Cool");
});

test("leadScore100 uses the cutoffs and the cap for the band, not the score", () => {
  const acts = { ...none, booked: true, confirmed: true };
  const high = leadScore100(best, acts, { hot: 95, warm: 60 })!;
  assert.equal(high.score, 88);
  assert.equal(high.band, "Warm");
  const shared = { ...best, decision: SHARED[0] };
  const no = leadScore100({ ...shared, partner: "no" }, acts)!;
  assert.ok(no.score >= BAND_CUTOFFS.hot);
  assert.equal(no.band, "Warm");
  assert.equal(leadScore100({ ...shared, partner: "yes" }, acts)!.band, "Hot");
});

test("the tired answer scores what the motivation answer scores", () => {
  const at = (pattern: string) => leadScore100({ ...best, pattern }, none);
  assert.deepEqual(at("I am too tired to keep going"), at("I lose motivation on my own"));
  assert.ok(at("I eat less, and the weight still goes up")!.score > at("I am too tired to keep going")!.score);
});
