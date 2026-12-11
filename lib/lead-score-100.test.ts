import test from "node:test";
import assert from "node:assert/strict";
import { leadScore100, bandFor, PARTS, ACTION_POINTS, type LeadAnswers, type LeadActions } from "./lead-score-100.ts";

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
