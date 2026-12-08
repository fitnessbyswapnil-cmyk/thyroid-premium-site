import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreBooking, budgetAnswer } from "./lead-score.ts";
import { BUDGET_OPTIONS } from "./budget-bands.ts";

// Three answers is the minimum scoreBooking will rank on, so every fixture
// carries two neutral ones alongside the field under test.
const BASE = {
  "investment-level": "I can invest ₹30,000",
  "decision-maker": "No, I need to discuss it with my spouse or family",
};

const earnedFor = (answers: Record<string, unknown>, id: string) =>
  scoreBooking(answers).breakdown.find((b) => b.id === id);

test("bringing the decision maker onto the call is worth 4 of the new 104", () => {
  const yes = earnedFor({ ...BASE, "partner-on-call": "yes" }, "partnerOnCall");
  assert.equal(yes?.earned, 4);
  assert.equal(yes?.max, 4);
});

test("unsure is worth 1, and coming alone costs nothing rather than being punished", () => {
  assert.equal(earnedFor({ ...BASE, "partner-on-call": "unsure" }, "partnerOnCall")?.earned, 1);
  assert.equal(earnedFor({ ...BASE, "partner-on-call": "no" }, "partnerOnCall")?.earned, 0);
});

test("the full option labels score the same as the stored short values", () => {
  assert.equal(
    earnedFor({ ...BASE, "Partner On Call": "Yes, I can bring them" }, "partnerOnCall")?.earned,
    4,
  );
  // "Not sure, I will try" contains the letters of "no"; it must still be 1.
  assert.equal(
    earnedFor({ ...BASE, "Partner On Call": "Not sure, I will try" }, "partnerOnCall")?.earned,
    1,
  );
  assert.equal(
    earnedFor({ ...BASE, "Partner On Call": "No, I will come alone" }, "partnerOnCall")?.earned,
    0,
  );
});

test("a legacy lead with no Partner On Call answer scores exactly as before", () => {
  const legacy = { ...BASE, "how-long-stuck": "more than 2 years" };
  const before = scoreBooking(legacy);
  const after = scoreBooking({ ...legacy, "partner-on-call": "" });
  assert.equal(before.score, after.score);
  // Absent means excluded from both sides of the ratio, not scored zero.
  assert.equal(before.breakdown.some((b) => b.id === "partnerOnCall"), false);
  assert.equal(after.breakdown.some((b) => b.id === "partnerOnCall"), false);
});

test("no existing weight moved when the new input was added", () => {
  const b = scoreBooking({
    "investment-level": "I can invest ₹50,000",
    "decision-maker": "I am the sole decision maker",
    "when-would-you-start": "immediately",
    "previously-paid": "more than ₹25,000",
    "diagnosis": "yes, on medication",
    "weight-to-lose": "10 to 15 kg",
    "how-long-stuck": "more than 2 years",
    "what-happens-when-you-try": "x".repeat(60),
    "age": "41 to 50",
    "city": "pune",
  }).breakdown;
  const max = Object.fromEntries(b.map((x) => [x.id, x.max]));
  assert.deepEqual(max, {
    budget: 26, decision: 18, urgency: 16, priorSpend: 16,
    diagnosis: 8, weight: 6, stuck: 4, story: 3, age: 2, city: 1,
  });
  // Every existing weight earned its top value, so this is still a 100.
  assert.equal(scoreBooking({
    "investment-level": "I can invest ₹50,000",
    "decision-maker": "I am the sole decision maker",
    "when-would-you-start": "immediately",
    "previously-paid": "more than ₹25,000",
    "diagnosis": "yes, on medication",
    "weight-to-lose": "10 to 15 kg",
    "how-long-stuck": "more than 2 years",
    "what-happens-when-you-try": "x".repeat(60),
    "age": "41 to 50",
    "city": "pune",
  }).score, 100);
});

test("the raw ceiling is 104 and the reported score is still capped at 100", () => {
  const perfect = {
    "investment-level": "I can invest ₹50,000",
    "decision-maker": "I am the sole decision maker",
    "partner-on-call": "yes",
    "when-would-you-start": "immediately",
    "previously-paid": "more than ₹25,000",
    "diagnosis": "yes, on medication",
    "weight-to-lose": "10 to 15 kg",
    "how-long-stuck": "more than 2 years",
    "what-happens-when-you-try": "x".repeat(60),
    "age": "41 to 50",
    "city": "pune",
  };
  const s = scoreBooking(perfect);
  assert.equal(s.breakdown.reduce((t, x) => t + x.max, 0), 104);
  assert.equal(s.breakdown.reduce((t, x) => t + x.earned, 0), 104);
  assert.equal(s.score, 100);
});

test("the new rule did not displace the budget answer the dashboard filters on", () => {
  assert.equal(
    budgetAnswer({ "investment-level": "I can invest ₹30,000", "partner-on-call": "yes" }),
    "I can invest ₹30,000",
  );
});

// ── Budget answers, old and new (QZ-02, 9-Dec-2026) ─────────────────────────

const budgetPoints = (label: string) =>
  earnedFor({ "investment-level": label, "decision-maker": "Yes, I decide on my own", "when-would-you-start": "This week" }, "budget")?.earned;

test("the budget answers stored before 9-Dec-2026 earn exactly the points they did", () => {
  // Read off the model before the change and copied here.
  const BEFORE: Record<string, number> = {
    "I can invest ₹50,000": 26,
    "I can invest ₹30,000": 24,
    "₹20,000 or more": 24,
    "I can invest ₹15,000": 17,
    "I'll decide on the call": 18,
    "Not right now": 18,
    "I'd want to see the plan first": 18,
  };
  for (const [label, points] of Object.entries(BEFORE)) assert.equal(budgetPoints(label), points, label);
});

test("a budget range is read whole, as a band, never by a figure inside it", () => {
  const byBand = (band: string) => BUDGET_OPTIONS.filter((o) => o.band === band).map((o) => budgetPoints(o.label));
  assert.deepEqual(byBand("high"), [24, 24]);
  assert.deepEqual(byBand("mid"), [17]);
  assert.deepEqual(byBand("low"), [12]);
  // The trap: the lowest range and the middle one share a figure, and the
  // middle and the upper one share another. Neither may score as its neighbour.
  const [low] = BUDGET_OPTIONS.filter((o) => o.band === "low");
  const [mid] = BUDGET_OPTIONS.filter((o) => o.band === "mid");
  assert.ok((budgetPoints(low.label) ?? 0) < (budgetPoints(mid.label) ?? 0));
});

test("the dashboard still gets today's budget label back as she gave it", () => {
  for (const o of BUDGET_OPTIONS) assert.equal(budgetAnswer({ "investment-level": o.label }), o.label);
});
