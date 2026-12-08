/**
 * The ideal-client rule behind QualifiedSchedule (lib/ideal-client.ts), and
 * the metro matcher the lead score shares. Run: `npm test`.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  idealClientVerdict,
  isMetroCity,
  IDEAL_ANSWER_HEADERS,
  ACTIVE_FIT_RULE,
  FIT_RULES,
  TIMING_THIS_WEEK,
  TIMING_THIS_MONTH,
  PARTNER_JOINS,
  type FitRuleName,
  type IdealAnswers,
} from "./ideal-client.ts";
import { DECIDES_ALONE, PARTNER_ON_CALL_OPTIONS } from "./decode-commitment.ts";
import { SCORING } from "./lead-scoring.ts";
import { NURTURE_MONEY_ANSWER } from "./decode-gate.ts";
import { BUDGET_OPTIONS, DECIDE_ON_CALL, LEGACY_BUDGET_BANDS, budgetBand } from "./budget-bands.ts";

/** The budget options as the quiz offers them today, by band (lib/budget-bands). */
const optionIn = (band: string): string[] => BUDGET_OPTIONS.filter((o) => o.band === band).map((o) => o.label);
/** The retired options, word for word as older rows hold them. */
const OLD_HIGH = Object.keys(LEGACY_BUDGET_BANDS).filter((l) => LEGACY_BUDGET_BANDS[l] === "high");
const OLD_MID = Object.keys(LEGACY_BUDGET_BANDS).filter((l) => LEGACY_BUDGET_BANDS[l] === "mid");
const RULES = Object.keys(FIT_RULES) as FitRuleName[];
const SHARED = "No, I need to discuss it with my spouse or family";

const IDEAL: IdealAnswers = {
  budget: "I can invest ₹30,000",
  timing: "This month",
  city: "Mumbai",
  decisionMaker: DECIDES_ALONE,
};
const verdict = (over: Partial<IdealAnswers>) => idealClientVerdict({ ...IDEAL, ...over });

// ── The rule ────────────────────────────────────────────────────────────────

test("the ideal client: ₹30,000+, starting this week or month, metro, decides", () => {
  assert.deepEqual(idealClientVerdict(IDEAL), { ideal: true, reasons: [] });
  assert.equal(verdict({ budget: "I can invest ₹50,000" }).ideal, true);
  assert.equal(verdict({ timing: "This week" }).ideal, true);
});

// CHANGED ON PURPOSE, 9-Dec-2026 (QZ-02). This test used to read "₹15,000
// counts only with 'This week'; 'decide on the call' never counts", which was
// the rule of 2-Dec-2026. That rule is still written out, as FIT_RULES.original,
// and the first test below holds it to exactly what it was. The two after it
// are the rule in use now, tested both ways.

test("the rule of 2-Dec-2026 (FIT_RULES.original) still reads as it did: mid budget only with 'This week', 'decide on the call' never", () => {
  const original = (over: Partial<IdealAnswers>) => idealClientVerdict({ ...IDEAL, ...over }, "original");
  assert.equal(OLD_MID.length, 1);
  for (const mid of [...OLD_MID, ...optionIn("mid")]) {
    assert.equal(original({ budget: mid, timing: "This week" }).ideal, true, mid);
    assert.deepEqual(original({ budget: mid, timing: "This month" }), { ideal: false, reasons: ["budget"] }, mid);
  }
  assert.deepEqual(original({ budget: DECIDE_ON_CALL, timing: "This week" }), { ideal: false, reasons: ["budget"] });
  assert.deepEqual(original({ budget: "" }), { ideal: false, reasons: ["budget"] });
  for (const high of [...OLD_HIGH, ...optionIn("high")]) assert.equal(original({ budget: high }).ideal, true, high);
});

test("the rule in use is the audit's default, 'bands', until the owner picks from the back-test", () => {
  // Changing ACTIVE_FIT_RULE is the owner's decision and changes when
  // QualifiedSchedule fires. Change this line in the same commit, on purpose.
  assert.equal(ACTIVE_FIT_RULE, "bands");
  assert.deepEqual(RULES, ["original", "bands", "bands_any_city"]);
});

test("QualifiedSchedule guard, passes: the mid budget band, and 'decide on the call' from a woman starting this week or month who decides alone, are fit", () => {
  assert.equal(optionIn("mid").length, 1);
  for (const mid of [...OLD_MID, ...optionIn("mid")]) {
    assert.deepEqual(verdict({ budget: mid, timing: "This week" }), { ideal: true, reasons: [] }, mid);
    assert.deepEqual(verdict({ budget: mid, timing: "This month" }), { ideal: true, reasons: [] }, mid);
  }
  for (const high of [...OLD_HIGH, ...optionIn("high")]) assert.equal(verdict({ budget: high }).ideal, true, high);
  assert.deepEqual(verdict({ budget: DECIDE_ON_CALL, timing: "This week" }), { ideal: true, reasons: [] });
  assert.deepEqual(verdict({ budget: DECIDE_ON_CALL, timing: "This month" }), { ideal: true, reasons: [] });
});

test("QualifiedSchedule guard, refuses: the low band, 'decide on the call' when she is not starting soon or does not decide alone, and an unreadable budget are never fit", () => {
  assert.equal(optionIn("low").length, 1);
  for (const low of optionIn("low")) {
    assert.deepEqual(verdict({ budget: low, timing: "This week" }), { ideal: false, reasons: ["budget"] }, low);
    assert.deepEqual(verdict({ budget: low, timing: "This month" }), { ideal: false, reasons: ["budget"] }, low);
  }
  // Not starting soon: the budget fails as well as the timing.
  assert.deepEqual(verdict({ budget: DECIDE_ON_CALL, timing: "In a month or two" }), { ideal: false, reasons: ["budget", "timing"] });
  assert.deepEqual(verdict({ budget: DECIDE_ON_CALL, timing: "Just exploring for now" }), { ideal: false, reasons: ["budget", "timing"] });
  // A shared decision: the budget fails even when her partner joins the call.
  assert.deepEqual(verdict({ budget: DECIDE_ON_CALL, timing: "This week", decisionMaker: SHARED, partnerOnCall: "yes" }), { ideal: false, reasons: ["budget"] });
  assert.deepEqual(verdict({ budget: DECIDE_ON_CALL, timing: "This week", decisionMaker: SHARED }), { ideal: false, reasons: ["budget", "decision"] });
  // Blank, and wording no funnel ever offered: never read as able to pay.
  assert.deepEqual(verdict({ budget: "" }), { ideal: false, reasons: ["budget"] });
  assert.deepEqual(verdict({ budget: "I can invest a lot" }), { ideal: false, reasons: ["budget"] });
  // A piece of a label is not the label.
  assert.deepEqual(verdict({ budget: "20,000" }), { ideal: false, reasons: ["budget"] });
});

test("the metro condition belongs to the version: 'bands_any_city' is 'bands' without it", () => {
  for (const city of ["Nagpur", "Somewhere else", "Outside India", ""]) {
    assert.deepEqual(idealClientVerdict({ ...IDEAL, city }, "bands").reasons, ["city"], city);
    // City is the only answer that differs, so a blank one still leaves answers to judge.
    assert.equal(idealClientVerdict({ ...IDEAL, city }, "bands_any_city").ideal, true, city);
  }
  for (const rule of RULES) assert.equal(idealClientVerdict(IDEAL, rule).ideal, true, rule);
});

test("timing: only this week or this month", () => {
  for (const t of ["In a month or two", "Just exploring for now", ""]) {
    assert.deepEqual(verdict({ timing: t }).reasons, ["timing"], t);
  }
});

test("city: a metro, not elsewhere", () => {
  // "Kerala" is what rows from before 9-Dec-2026 hold; "Kochi / Kerala" is the
  // option since. Both read the same.
  for (const c of ["Kerala", "Kochi / Kerala", "Somewhere else", "Outside India", ""]) assert.deepEqual(verdict({ city: c }).reasons, ["city"], c);
  for (const c of ["Delhi NCR", "Bengaluru", "Hyderabad", "Pune", "Chennai"]) assert.equal(verdict({ city: c }).ideal, true, c);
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
    { ideal: false, reasons: ["budget", "timing", "city", "decision"] },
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
    "Nagpur", "Indore", "Surat", "Jaipur", "Other", "Somewhere else", "Kerala", "Kochi / Kerala", "Outside India", "Lucknow", "Nashik",
    "Punekar town", "Delhite", "", "   ", null, undefined,
  ]) assert.equal(isMetroCity(c as string), false, String(c));
});

test('"Not right now" to the budget is never ideal, whatever else she answered', () => {
  // The money gate's answer (lib/decode-gate.ts). She is shown no booking, but
  // if she ever books by another path this rule must still read her as not
  // ideal, so no QualifiedSchedule can come from her.
  assert.equal(NURTURE_MONEY_ANSWER, "Not right now");
  for (const rule of RULES) {
    for (const timing of [TIMING_THIS_WEEK, TIMING_THIS_MONTH]) {
      const v = idealClientVerdict({ ...IDEAL, budget: NURTURE_MONEY_ANSWER, timing }, rule);
      assert.equal(v.ideal, false, `${rule}, ${timing}`);
      assert.deepEqual(v.reasons, ["budget"], `${rule}, ${timing}`);
    }
  }
  // Changed with the rule (9-Dec-2026): it used to be held apart from two
  // label lists; the rule reads bands now, so it is held to its own band.
  assert.equal(budgetBand(NURTURE_MONEY_ANSWER), "none");
  assert.ok(!(NURTURE_MONEY_ANSWER in LEGACY_BUDGET_BANDS));
});

// ── The labels here are the quiz's own, and the headers are quiz-lead's ──────

const ROOT = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const QUIZ = ROOT("app/decode/DecodeQuiz.tsx");
const QUIZ_LEAD = ROOT("app/api/quiz-lead/route.ts");

test("every answer label the rule compares is an option the quiz really offers", () => {
  // The timing and decision labels are typed in the quiz.
  for (const label of [TIMING_THIS_WEEK, TIMING_THIS_MONTH, DECIDES_ALONE]) {
    assert.ok(QUIZ.includes(`"${label}"`), `${label} is not a quiz option any more`);
  }
  // The budget labels are not typed there any more (9-Dec-2026): the quiz
  // takes them from BUDGET_OPTIONS, so the rule and the quiz read one list.
  const budgetQ = QUIZ.slice(QUIZ.indexOf('id: "budget"'), QUIZ.indexOf('id: "decision"'));
  assert.match(budgetQ, /options: \[\.\.\.BUDGET_LABELS\]/);
  assert.match(QUIZ, /import \{ BUDGET_LABELS \} from "@\/lib\/budget-bands";/);
  // Every option the quiz offers is read as the band it was built for, and
  // every band has a score.
  for (const o of BUDGET_OPTIONS) {
    assert.equal(budgetBand(o.label), o.band, o.label);
    assert.ok(o.band in SCORING.investment, o.band);
  }
  assert.equal(DECIDE_ON_CALL, BUDGET_OPTIONS.find((o) => o.band === "decide")?.label);
  assert.ok(PARTNER_ON_CALL_OPTIONS.some((o) => o.value === PARTNER_JOINS));
});

test("every metro option in the quiz's city question is matched, and the catch-alls are not", () => {
  const q = QUIZ.slice(QUIZ.indexOf('id: "city"'), QUIZ.indexOf("]", QUIZ.indexOf('id: "city"')));
  const options = [...q.matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((o) => o !== "city" && !o.endsWith("?"));
  assert.ok(options.length >= 6, "the city options were found");
  // 9-Dec-2026: "Kerala" became "Kochi / Kerala", and "Outside India" was added.
  const catchAlls = ["Kochi / Kerala", "Somewhere else", "Outside India"];
  for (const c of catchAlls) assert.ok(options.includes(c), `${c} is a city option`);
  assert.ok(!options.includes("Kerala"), "the old Kerala option is gone from the quiz");
  for (const o of options) {
    assert.equal(isMetroCity(o), !catchAlls.includes(o), o);
  }
});

test("the booking webhook asks the rule for a yes or no, under the rule in use, and sends nothing else about fit", () => {
  const HOOK = ROOT("app/api/cal-webhook/route.ts");
  // No rule name is passed, so ACTIVE_FIT_RULE decides.
  assert.match(HOOK, /const verdict = idealClientVerdict\(found\?\.answers\)\n/);
  // The same event, the same id, the same payload builder as before.
  assert.match(HOOK, /sendCAPIEvent\('QualifiedSchedule', \{\s*eventId: `qsched_\$\{uid\}`,/);
  assert.match(HOOK, /customData: qualifiedScheduleCustomData\(\),/);
  // The route letter and the budget band are not in the webhook at all.
  assert.ok(!/fit-route|fitRoute|budget-bands|budgetBand/.test(HOOK));
});

test("the rule reads the same headers /api/quiz-lead writes", () => {
  assert.match(QUIZ_LEAD, new RegExp(`placeColumn\\("${IDEAL_ANSWER_HEADERS.budget}"\\)`));
  assert.match(QUIZ_LEAD, new RegExp(`set\\("${IDEAL_ANSWER_HEADERS.timing}", str\\(payload\\.timing\\)\\)`));
  assert.match(QUIZ_LEAD, new RegExp(`set\\("${IDEAL_ANSWER_HEADERS.city}", str\\(payload\\.city\\)\\)`));
  assert.match(QUIZ_LEAD, new RegExp(`placeColumn\\("${IDEAL_ANSWER_HEADERS.decisionMaker}"\\)`));
  assert.match(QUIZ_LEAD, /placeColumn\(PARTNER_ON_CALL_HEADER\)/);
});
