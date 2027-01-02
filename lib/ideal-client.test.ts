/**
 * The ideal-client rule (lib/ideal-client.ts) behind the desk badge, the
 * owner's alert and the weekly count, and the metro matcher the lead score
 * reads. Run: `npm test`.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  idealClientVerdict,
  isMetroCity,
  IDEAL_ANSWER_HEADERS,
  BUDGET_HIGH,
  BUDGET_WITH_PARTNER,
  TIMING_THIS_WEEK,
  TIMING_THIS_MONTH,
  PARTNER_JOINS,
  type IdealAnswers,
} from "./ideal-client.ts";
import { BUDGET_ANSWERS, BUDGET_DISCUSS, BUDGET_NOT_NOW, BUDGET_ON_CALL, BUDGET_ONE_PAYMENT, BUDGET_RANGES, BUDGET_TWO_PARTS } from "./budget-answers.ts";
import { DECIDES_ALONE, PARTNER_ON_CALL_OPTIONS } from "./decode-commitment.ts";
import { SCORING } from "./lead-scoring.ts";
import { NURTURE_MONEY_ANSWER } from "./decode-gate.ts";

const IDEAL: IdealAnswers = {
  budget: "₹20,000 to ₹30,000",
  timing: "This month",
  city: "Mumbai",
  decisionMaker: DECIDES_ALONE,
};
const verdict = (over: Partial<IdealAnswers>) => idealClientVerdict({ ...IDEAL, ...over });

// ── The rule ────────────────────────────────────────────────────────────────

test("the ideal client: can pay, starting this week or month, decides", () => {
  assert.deepEqual(idealClientVerdict(IDEAL), { ideal: true, reasons: [] });
  assert.deepEqual([...BUDGET_RANGES], ["₹20,000 to ₹30,000", "₹30,000 to ₹50,000", "₹50,000 or more"]);
  // The three ranges, then what earlier leads answered.
  for (const budget of [...BUDGET_RANGES, BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS, "I can invest ₹50,000", "I can invest ₹30,000"]) {
    for (const timing of [TIMING_THIS_WEEK, TIMING_THIS_MONTH]) {
      assert.deepEqual(verdict({ budget, timing }), { ideal: true, reasons: [] }, `${budget} ${timing}`);
    }
  }
});

test("budget: a range needs no one else on the call, but does not stand in for the decision", () => {
  const family = "No, I need to discuss it with my spouse or family";
  for (const budget of BUDGET_RANGES) {
    assert.ok(!BUDGET_WITH_PARTNER.includes(budget), budget);
    assert.deepEqual(verdict({ budget, decisionMaker: family, partnerOnCall: "no" }).reasons, ["decision"], budget);
    assert.equal(verdict({ budget, decisionMaker: family, partnerOnCall: "yes" }).ideal, true, budget);
  }
});

test("budget: 'after I discuss it at home' counts only when that person joins the call", () => {
  assert.deepEqual(BUDGET_WITH_PARTNER, [BUDGET_DISCUSS]);
  for (const timing of [TIMING_THIS_WEEK, TIMING_THIS_MONTH]) {
    assert.equal(verdict({ budget: BUDGET_DISCUSS, timing, partnerOnCall: "yes" }).ideal, true, timing);
    for (const partnerOnCall of ["unsure", "no", ""]) {
      assert.deepEqual(verdict({ budget: BUDGET_DISCUSS, timing, partnerOnCall }), { ideal: false, reasons: ["budget"] }, `${timing} ${partnerOnCall}`);
    }
  }
});

test("budget: the old ₹15,000 and 'decide on the call' never count", () => {
  for (const budget of ["I can invest ₹15,000", "I'll decide on the call", ""]) {
    for (const timing of [TIMING_THIS_WEEK, TIMING_THIS_MONTH]) {
      assert.deepEqual(verdict({ budget, timing, partnerOnCall: "yes" }), { ideal: false, reasons: ["budget"] }, `${budget} ${timing}`);
    }
  }
});

test("timing: only this week or this month", () => {
  for (const t of ["In a month or two", "Just exploring for now", ""]) {
    assert.deepEqual(verdict({ timing: t }).reasons, ["timing"], t);
  }
});

test("city is not part of the rule: the ad set chooses the cities", () => {
  for (const c of ["Mumbai", "Kerala", "Somewhere else", ""]) assert.deepEqual(verdict({ city: c }), { ideal: true, reasons: [] }, c);
});

test("no health answer is read: the rule takes four answers and nothing about her body", () => {
  const src = ROOT("lib/ideal-client.ts");
  const body = src.slice(src.indexOf("export function idealClientVerdict"));
  assert.deepEqual([...new Set([...body.matchAll(/a\?\.(\w+)/g)].map((m) => m[1]))].sort(), ["budget", "decisionMaker", "partnerOnCall", "timing"]);
});

test("decision: decides alone, or the partner joins the call; 'unsure' and 'no' do not count", () => {
  const family = "No, I need to discuss it with my spouse or family";
  assert.equal(verdict({ decisionMaker: family, partnerOnCall: "yes" }).ideal, true);
  assert.deepEqual(verdict({ decisionMaker: family, partnerOnCall: "unsure" }).reasons, ["decision"]);
  assert.deepEqual(verdict({ decisionMaker: family, partnerOnCall: "no" }).reasons, ["decision"]);
  assert.deepEqual(verdict({ decisionMaker: family }).reasons, ["decision"]);
  assert.deepEqual(verdict({ decisionMaker: "" }).reasons, ["decision"]);
  assert.equal(verdict({ decisionMaker: "", partnerOnCall: " YES " }).ideal, true, "trimmed, case-insensitive");
});

test("decision: every funnel's wording is read by meaning (lib/decision-maker)", () => {
  for (const sole of [
    "Yes, I am the sole financial decision-maker", // /assessment
    "Yes, I decide on my own", // /decode
    "I decide for myself", // /book
    "I decide, then tell my family",
    "I discuss with my partner, but it's my choice",
  ]) assert.equal(verdict({ decisionMaker: sole }).ideal, true, sole);
  for (const shared of [
    "No, I need to discuss it with my spouse/family", // /assessment
    "No, I need to discuss it with my spouse or family", // /decode
    "My partner / family decides", // /book
  ]) {
    assert.deepEqual(verdict({ decisionMaker: shared }).reasons, ["decision"], shared);
    assert.equal(verdict({ decisionMaker: shared, partnerOnCall: "Yes" }).ideal, true, `${shared} + partner joins`);
    assert.deepEqual(verdict({ decisionMaker: shared, partnerOnCall: "not sure" }).reasons, ["decision"], `${shared} + unsure`);
  }
});

test("every failing check is reported, as codes only", () => {
  assert.deepEqual(
    idealClientVerdict({ budget: "I'll decide on the call", timing: "Just exploring for now", city: "Kerala" }),
    { ideal: false, reasons: ["budget", "timing", "decision"] },
  );
});

test("no answers at all (a booking with no quiz row) is never ideal", () => {
  assert.deepEqual(idealClientVerdict(undefined), { ideal: false, reasons: ["no_answers"] });
  assert.deepEqual(idealClientVerdict(null), { ideal: false, reasons: ["no_answers"] });
  assert.deepEqual(idealClientVerdict({}), { ideal: false, reasons: ["no_answers"] });
  assert.deepEqual(idealClientVerdict({ budget: " ", city: "" }), { ideal: false, reasons: ["no_answers"] });
});

test("answers are compared trimmed", () => {
  assert.equal(idealClientVerdict({ budget: " I can invest ₹30,000 ", timing: "This month ", city: " Pune", decisionMaker: ` ${DECIDES_ALONE}` }).ideal, true);
});

// ── Metro ───────────────────────────────────────────────────────────────────

test("metro: the quiz's options and the usual free-text forms", () => {
  for (const c of [
    "Mumbai", "mumbai", "Navi Mumbai", "Thane", "Bombay", "Mumbai suburbs", "Andheri, Mumbai",
    "Delhi NCR", "New Delhi", "delhi", "Noida", "Greater Noida", "Gurgaon", "Gurugram", "Ghaziabad", "Faridabad",
    "Bengaluru", "Bangalore", "Banglore", "Pune", "Pimpri-Chinchwad", "Hyderabad", "Secunderabad",
    "Chennai", "Madras", "Kolkata", "Calcutta", "Ahmedabad", "Amdavad", "  KOLKATA  ",
  ]) assert.equal(isMetroCity(c), true, c);
});

test("not metro: other cities, states and the catch-alls", () => {
  for (const c of [
    "Nagpur", "Indore", "Surat", "Jaipur", "Other", "Somewhere else", "Kerala", "Lucknow", "Nashik",
    "Punekar town", "Delhite", "", "   ", null, undefined,
  ]) assert.equal(isMetroCity(c as string), false, String(c));
});

test('"Not right now" to the budget is never ideal, whatever else she answered', () => {
  // The money gate's answer (lib/decode-gate.ts). She is shown no booking, but
  // if she ever books by another path this rule must still read her as not
  // ideal.
  assert.equal(NURTURE_MONEY_ANSWER, "Not right now");
  for (const timing of [TIMING_THIS_WEEK, TIMING_THIS_MONTH]) {
    const v = verdict({ budget: NURTURE_MONEY_ANSWER, timing });
    assert.equal(v.ideal, false, timing);
    assert.deepEqual(v.reasons, ["budget"], timing);
  }
  assert.ok(!BUDGET_HIGH.includes(NURTURE_MONEY_ANSWER));
  assert.ok(!BUDGET_WITH_PARTNER.includes(NURTURE_MONEY_ANSWER));
});

// ── The labels here are the quiz's own, and the headers are quiz-lead's ──────

const ROOT = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const QUIZ = ROOT("app/decode/DecodeQuiz.tsx");
const QUIZ_LEAD = ROOT("app/api/quiz-lead/route.ts");

test("every answer label the rule compares is an option the quiz really offers, or one it offered before 28-Dec-2026", () => {
  for (const label of [TIMING_THIS_WEEK, TIMING_THIS_MONTH, DECIDES_ALONE]) {
    assert.ok(QUIZ.includes(`"${label}"`), `${label} is not a quiz option any more`);
  }
  // The budget options are the shared list, which the quiz shows as it is.
  const q = QUIZ.slice(QUIZ.indexOf('id: "budget"'), QUIZ.indexOf('id: "decision"'));
  assert.match(q, /options: (?:\[\.\.\.BUDGET_ANSWERS\]|BUDGET_ANSWERS)/, "the quiz shows lib/budget-answers");
  // Each option is read by the rule, except "not now" and "I'll decide on the call", which name no amount.
  const past = [BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS, BUDGET_DISCUSS, "I can invest ₹50,000", "I can invest ₹30,000"];
  for (const label of past) assert.ok(!BUDGET_ANSWERS.includes(label), `${label} is a past label`);
  assert.deepEqual(
    [...BUDGET_HIGH, ...BUDGET_WITH_PARTNER].sort(),
    [...BUDGET_ANSWERS.filter((o) => o !== BUDGET_NOT_NOW && o !== BUDGET_ON_CALL), ...past].sort(),
  );
  for (const label of [...BUDGET_HIGH, ...BUDGET_WITH_PARTNER]) assert.ok(label in SCORING.investment, label);
  assert.ok(PARTNER_ON_CALL_OPTIONS.some((o) => o.value === PARTNER_JOINS));
});

test("every metro option in the quiz's city question is matched, and the catch-alls are not", () => {
  const q = QUIZ.slice(QUIZ.indexOf('id: "city"'), QUIZ.indexOf("]", QUIZ.indexOf('id: "city"')));
  const options = [...q.matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((o) => o !== "city" && !o.endsWith("?"));
  assert.ok(options.length >= 6, "the city options were found");
  for (const o of options) {
    const expected = !["Kerala", "Somewhere else"].includes(o);
    assert.equal(isMetroCity(o), expected, o);
  }
});

test("the rule reads the same headers /api/quiz-lead writes", () => {
  // Since SEC-06 the route's sheet write is lib/quiz-lead-row.ts
  // (writeQuizLeadRow), shared with the timed run that writes a kept lead.
  assert.match(QUIZ_LEAD, /return writeQuizLeadRow\(\{ sheets, sheetId, sheetName: SHEET_NAME, payload, unverified, at: rowAt\.toISOString\(\), clickIds \}\);/);
  const ROW_WRITER = ROOT("lib/quiz-lead-row.ts");
  assert.match(ROW_WRITER, new RegExp(`placeColumn\\("${IDEAL_ANSWER_HEADERS.budget}"\\)`));
  assert.match(ROW_WRITER, new RegExp(`set\\("${IDEAL_ANSWER_HEADERS.timing}", str\\(payload\\.timing\\)\\)`));
  assert.match(ROW_WRITER, new RegExp(`set\\("${IDEAL_ANSWER_HEADERS.city}", str\\(payload\\.city\\)\\)`));
  assert.match(ROW_WRITER, new RegExp(`placeColumn\\("${IDEAL_ANSWER_HEADERS.decisionMaker}"\\)`));
  assert.match(ROW_WRITER, /placeColumn\(PARTNER_ON_CALL_HEADER\)/);
});
