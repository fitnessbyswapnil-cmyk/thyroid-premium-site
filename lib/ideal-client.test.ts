/**
 * The ideal-client rule behind QualifiedSchedule (lib/ideal-client.ts), and
 * the metro matcher the lead score shares. Run: `npm test`.
 *
 * THE OTHER COPY EXISTS: the CRM's src/fit.js ports this rule. The SHARED FIT
 * CASES block at the end is copied verbatim from swapnil-fitness-crm's
 * test/fit.test.js. Change a case in both repos or in neither. Each case holds
 * the Instant Form answers as the CRM stores them (`answers`, tested there) and
 * the same person's answers in this quiz's labels and headers (`quiz`, tested
 * here: the quiz asks "Decision Maker" and "Partner On Call" separately).
 * Both must reach the same verdict: ideal here is fit "good" there.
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
  BUDGET_MID,
  TIMING_THIS_WEEK,
  TIMING_THIS_MONTH,
  PARTNER_JOINS,
  type IdealAnswers,
} from "./ideal-client.ts";
import { DECIDES_ALONE, PARTNER_ON_CALL_OPTIONS } from "./decode-commitment.ts";
import { SCORING } from "./lead-scoring.ts";
import { NURTURE_MONEY_ANSWER } from "./decode-gate.ts";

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

test("budget: ₹15,000 counts only with 'This week'; 'decide on the call' never counts", () => {
  assert.equal(verdict({ budget: BUDGET_MID, timing: "This week" }).ideal, true);
  assert.deepEqual(verdict({ budget: BUDGET_MID, timing: "This month" }), { ideal: false, reasons: ["budget"] });
  assert.deepEqual(verdict({ budget: "I'll decide on the call", timing: "This week" }), { ideal: false, reasons: ["budget"] });
  assert.deepEqual(verdict({ budget: "" }), { ideal: false, reasons: ["budget"] });
});

test("timing: only this week or this month", () => {
  for (const t of ["In a month or two", "Just exploring for now", ""]) {
    assert.deepEqual(verdict({ timing: t }).reasons, ["timing"], t);
  }
});

test("city: a metro, not elsewhere", () => {
  for (const c of ["Kerala", "Somewhere else", ""]) assert.deepEqual(verdict({ city: c }).reasons, ["city"], c);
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
    "Nagpur", "Indore", "Surat", "Jaipur", "Other", "Somewhere else", "Kerala", "Lucknow", "Nashik",
    "Punekar town", "Delhite", "", "   ", null, undefined,
  ]) assert.equal(isMetroCity(c as string), false, String(c));
});

test('"Not right now" to the budget is never ideal, whatever else she answered', () => {
  // The money gate's answer (lib/decode-gate.ts). She is shown no booking, but
  // if she ever books by another path this rule must still read her as not
  // ideal, so no QualifiedSchedule can come from her.
  assert.equal(NURTURE_MONEY_ANSWER, "Not right now");
  for (const timing of [TIMING_THIS_WEEK, TIMING_THIS_MONTH]) {
    const v = verdict({ budget: NURTURE_MONEY_ANSWER, timing });
    assert.equal(v.ideal, false, timing);
    assert.deepEqual(v.reasons, ["budget"], timing);
  }
  assert.ok(!BUDGET_HIGH.includes(NURTURE_MONEY_ANSWER));
  assert.notEqual(BUDGET_MID, NURTURE_MONEY_ANSWER);
});

// ── The labels here are the quiz's own, and the headers are quiz-lead's ──────

const ROOT = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const QUIZ = ROOT("app/decode/DecodeQuiz.tsx");
const QUIZ_LEAD = ROOT("app/api/quiz-lead/route.ts");

test("every answer label the rule compares is an option the quiz really offers", () => {
  for (const label of [...BUDGET_HIGH, BUDGET_MID, TIMING_THIS_WEEK, TIMING_THIS_MONTH, DECIDES_ALONE]) {
    assert.ok(QUIZ.includes(`"${label}"`), `${label} is not a quiz option any more`);
  }
  for (const label of [...BUDGET_HIGH, BUDGET_MID]) assert.ok(label in SCORING.investment, label);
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
  assert.match(QUIZ_LEAD, new RegExp(`placeColumn\\("${IDEAL_ANSWER_HEADERS.budget}"\\)`));
  assert.match(QUIZ_LEAD, new RegExp(`set\\("${IDEAL_ANSWER_HEADERS.timing}", str\\(payload\\.timing\\)\\)`));
  assert.match(QUIZ_LEAD, new RegExp(`set\\("${IDEAL_ANSWER_HEADERS.city}", str\\(payload\\.city\\)\\)`));
  assert.match(QUIZ_LEAD, new RegExp(`placeColumn\\("${IDEAL_ANSWER_HEADERS.decisionMaker}"\\)`));
  assert.match(QUIZ_LEAD, /placeColumn\(PARTNER_ON_CALL_HEADER\)/);
});

// ── Shared fit cases (the CRM's copy of this rule must agree) ───────────────

// ===== SHARED FIT CASES: BEGIN (identical in swapnil-fitness-crm/test/fit.test.js and thyroid-premium-site/lib/ideal-client.test.ts) =====
const Q_BUDGET = 'How much can you invest in a 3-month program?';
const Q_TIMING = 'When do you want to start?';
const Q_CITY = 'Which city do you live in?';
const Q_DECISION = 'Who decides on spending for your health?';
const QUIZ_OWN = 'Yes, I decide on my own';
const QUIZ_SHARED = 'No, I need to discuss it with my spouse or family';
const FIT_CASES = [
  {
    name: 'all pass: ₹50,000, this week, Mumbai, decides on her own',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹50,000' }, { q: Q_TIMING, a: 'This week' }, { q: Q_CITY, a: 'Mumbai' }, { q: Q_DECISION, a: 'I decide on my own' }],
    quiz: { budget: 'I can invest ₹50,000', timing: 'This week', city: 'Mumbai', decisionMaker: QUIZ_OWN },
    fit: 'good', reasons: [],
  },
  {
    name: 'all pass, found by field key: ₹30,000, this month, Delhi NCR',
    answers: [{ q: 'Budget', a: 'I can invest ₹30,000' }, { q: 'Timing', a: 'This month' }, { q: 'City', a: 'Delhi NCR' }, { q: 'Decision', a: 'I decide on my own' }],
    quiz: { budget: 'I can invest ₹30,000', timing: 'This month', city: 'Delhi NCR', decisionMaker: QUIZ_OWN },
    fit: 'good', reasons: [],
  },
  {
    name: '₹15,000 with "This week" passes',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹15,000' }, { q: Q_TIMING, a: 'This week' }, { q: Q_CITY, a: 'Pune' }, { q: Q_DECISION, a: 'I decide on my own' }],
    quiz: { budget: 'I can invest ₹15,000', timing: 'This week', city: 'Pune', decisionMaker: QUIZ_OWN },
    fit: 'good', reasons: [],
  },
  {
    name: '₹15,000 with "This month" fails budget',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹15,000' }, { q: Q_TIMING, a: 'This month' }, { q: Q_CITY, a: 'Pune' }, { q: Q_DECISION, a: 'I decide on my own' }],
    quiz: { budget: 'I can invest ₹15,000', timing: 'This month', city: 'Pune', decisionMaker: QUIZ_OWN },
    fit: 'check', reasons: ['budget'],
  },
  {
    name: '"I\'ll decide on the call" fails budget (check, not bad)',
    answers: [{ q: Q_BUDGET, a: "I'll decide on the call" }, { q: Q_TIMING, a: 'This week' }, { q: Q_CITY, a: 'Mumbai' }, { q: Q_DECISION, a: 'I decide on my own' }],
    quiz: { budget: "I'll decide on the call", timing: 'This week', city: 'Mumbai', decisionMaker: QUIZ_OWN },
    fit: 'check', reasons: ['budget'],
  },
  {
    name: '"Not right now" is bad, whatever else she answered',
    answers: [{ q: Q_BUDGET, a: 'Not right now' }, { q: Q_TIMING, a: 'This week' }, { q: Q_CITY, a: 'Mumbai' }, { q: Q_DECISION, a: 'I decide on my own' }],
    quiz: { budget: 'Not right now', timing: 'This week', city: 'Mumbai', decisionMaker: QUIZ_OWN },
    fit: 'bad', reasons: ['budget'],
  },
  {
    name: 'every check fails: all four reasons, in order',
    answers: [{ q: Q_BUDGET, a: 'Not right now' }, { q: Q_TIMING, a: 'Just exploring for now' }, { q: Q_CITY, a: 'Somewhere else' }, { q: Q_DECISION, a: "My partner/family decides, they can't join" }],
    quiz: { budget: 'Not right now', timing: 'Just exploring for now', city: 'Somewhere else', decisionMaker: QUIZ_SHARED, partnerOnCall: 'no' },
    fit: 'bad', reasons: ['budget', 'timing', 'city', 'decision'],
  },
  {
    name: '"In a month or two" fails timing',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹50,000' }, { q: Q_TIMING, a: 'In a month or two' }, { q: Q_CITY, a: 'Chennai' }, { q: Q_DECISION, a: 'I decide on my own' }],
    quiz: { budget: 'I can invest ₹50,000', timing: 'In a month or two', city: 'Chennai', decisionMaker: QUIZ_OWN },
    fit: 'check', reasons: ['timing'],
  },
  {
    name: '"Somewhere else" fails city',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹50,000' }, { q: Q_TIMING, a: 'This week' }, { q: Q_CITY, a: 'Somewhere else' }, { q: Q_DECISION, a: 'I decide on my own' }],
    quiz: { budget: 'I can invest ₹50,000', timing: 'This week', city: 'Somewhere else', decisionMaker: QUIZ_OWN },
    fit: 'check', reasons: ['city'],
  },
  {
    name: '"Kerala" fails city',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹50,000' }, { q: Q_TIMING, a: 'This week' }, { q: Q_CITY, a: 'Kerala' }, { q: Q_DECISION, a: 'I decide on my own' }],
    quiz: { budget: 'I can invest ₹50,000', timing: 'This week', city: 'Kerala', decisionMaker: QUIZ_OWN },
    fit: 'check', reasons: ['city'],
  },
  {
    name: 'blank city fails city',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹50,000' }, { q: Q_TIMING, a: 'This week' }, { q: Q_CITY, a: '' }, { q: Q_DECISION, a: 'I decide on my own' }],
    quiz: { budget: 'I can invest ₹50,000', timing: 'This week', city: '', decisionMaker: QUIZ_OWN },
    fit: 'check', reasons: ['city'],
  },
  {
    name: '"Thane" is metro (Mumbai)',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹30,000' }, { q: Q_TIMING, a: 'This month' }, { q: Q_CITY, a: 'Thane' }, { q: Q_DECISION, a: 'I decide on my own' }],
    quiz: { budget: 'I can invest ₹30,000', timing: 'This month', city: 'Thane', decisionMaker: QUIZ_OWN },
    fit: 'good', reasons: [],
  },
  {
    name: '"gurugram" is metro (Delhi NCR)',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹30,000' }, { q: Q_TIMING, a: 'This month' }, { q: Q_CITY, a: 'gurugram' }, { q: Q_DECISION, a: 'I decide on my own' }],
    quiz: { budget: 'I can invest ₹30,000', timing: 'This month', city: 'gurugram', decisionMaker: QUIZ_OWN },
    fit: 'good', reasons: [],
  },
  {
    name: 'partner/family decides and will join the call: passes',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹50,000' }, { q: Q_TIMING, a: 'This week' }, { q: Q_CITY, a: 'Hyderabad' }, { q: Q_DECISION, a: 'My partner/family decides, and they will join the call' }],
    quiz: { budget: 'I can invest ₹50,000', timing: 'This week', city: 'Hyderabad', decisionMaker: QUIZ_SHARED, partnerOnCall: 'yes' },
    fit: 'good', reasons: [],
  },
  {
    name: 'partner/family decides and can\'t join: fails decision',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹50,000' }, { q: Q_TIMING, a: 'This week' }, { q: Q_CITY, a: 'Hyderabad' }, { q: Q_DECISION, a: "My partner/family decides, they can't join" }],
    quiz: { budget: 'I can invest ₹50,000', timing: 'This week', city: 'Hyderabad', decisionMaker: QUIZ_SHARED, partnerOnCall: 'no' },
    fit: 'check', reasons: ['decision'],
  },
  {
    name: '"need to discuss" never reads as sole',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹50,000' }, { q: Q_TIMING, a: 'This week' }, { q: Q_CITY, a: 'Mumbai' }, { q: Q_DECISION, a: QUIZ_SHARED }],
    quiz: { budget: 'I can invest ₹50,000', timing: 'This week', city: 'Mumbai', decisionMaker: QUIZ_SHARED },
    fit: 'check', reasons: ['decision'],
  },
  {
    name: '"my husband decides" never reads as sole',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹50,000' }, { q: Q_TIMING, a: 'This week' }, { q: Q_CITY, a: 'Mumbai' }, { q: Q_DECISION, a: 'My husband decides' }],
    quiz: { budget: 'I can invest ₹50,000', timing: 'This week', city: 'Mumbai', decisionMaker: 'My husband decides' },
    fit: 'check', reasons: ['decision'],
  },
  {
    name: 'Meta machine forms with ₹ and commas: i_can_invest_₹50,000, this_week, delhi_ncr',
    answers: [{ q: Q_BUDGET, a: 'i_can_invest_₹50,000' }, { q: Q_TIMING, a: 'this_week' }, { q: Q_CITY, a: 'delhi_ncr' }, { q: Q_DECISION, a: 'i_decide_on_my_own' }],
    quiz: { budget: 'I can invest ₹50,000', timing: 'This week', city: 'Delhi NCR', decisionMaker: QUIZ_OWN },
    fit: 'good', reasons: [],
  },
  {
    name: 'Meta machine forms without ₹ or commas, partner joins',
    answers: [{ q: 'budget', a: 'i_can_invest_30000' }, { q: 'timing', a: 'this_month' }, { q: 'city', a: 'bengaluru' }, { q: 'decision', a: 'my_partner/family_decides,_and_they_will_join_the_call' }],
    quiz: { budget: 'I can invest ₹30,000', timing: 'This month', city: 'Bengaluru', decisionMaker: QUIZ_SHARED, partnerOnCall: 'yes' },
    fit: 'good', reasons: [],
  },
  {
    name: '"30k" reads as ₹30,000',
    answers: [{ q: Q_BUDGET, a: 'I can invest 30k' }, { q: Q_TIMING, a: 'This month' }, { q: Q_CITY, a: 'Kolkata' }, { q: Q_DECISION, a: 'I decide on my own' }],
    quiz: { budget: 'I can invest ₹30,000', timing: 'This month', city: 'Kolkata', decisionMaker: QUIZ_OWN },
    fit: 'good', reasons: [],
  },
  {
    name: 'Meta machine forms of the fails: i\'ll_decide_on_the_call, can\'t join',
    answers: [{ q: Q_BUDGET, a: "i'll_decide_on_the_call" }, { q: Q_TIMING, a: 'this_week' }, { q: Q_CITY, a: 'ahmedabad' }, { q: Q_DECISION, a: "my_partner/family_decides,_they_can't_join" }],
    quiz: { budget: "I'll decide on the call", timing: 'This week', city: 'Ahmedabad', decisionMaker: QUIZ_SHARED, partnerOnCall: 'no' },
    fit: 'check', reasons: ['budget', 'decision'],
  },
  {
    name: 'Meta machine form not_right_now is bad',
    answers: [{ q: Q_BUDGET, a: 'not_right_now' }, { q: Q_TIMING, a: 'this_month' }, { q: Q_CITY, a: 'mumbai' }, { q: Q_DECISION, a: 'i_decide_on_my_own' }],
    quiz: { budget: 'Not right now', timing: 'This month', city: 'Mumbai', decisionMaker: QUIZ_OWN },
    fit: 'bad', reasons: ['budget'],
  },
  {
    name: 'only budget answered: check, the other three reasons listed',
    answers: [{ q: Q_BUDGET, a: 'I can invest ₹50,000' }],
    quiz: { budget: 'I can invest ₹50,000' },
    fit: 'check', reasons: ['timing', 'city', 'decision'],
  },
  {
    name: 'none of the questions on the form: no fit check',
    answers: [{ q: 'What is your main goal?', a: 'Thyroid' }, { q: 'Message', a: 'Please call' }],
    quiz: {},
    fit: '', reasons: ['no_answers'],
  },
  {
    name: 'no answers at all: no fit check',
    answers: [],
    quiz: {},
    fit: '', reasons: ['no_answers'],
  },
];
// ===== SHARED FIT CASES: END =====

test("shared fit cases: same verdict as the CRM's src/fit.js (ideal = fit 'good')", () => {
  for (const c of FIT_CASES) {
    assert.deepEqual(idealClientVerdict(c.quiz), { ideal: c.fit === "good", reasons: c.reasons }, c.name);
  }
});

test("shared fit cases: the budget, timing and partner answers are ones the quiz really offers", () => {
  // City and "Decision Maker" may be free text (older funnels), so only these are checked.
  assert.ok(QUIZ.includes(`"${QUIZ_OWN}"`) && QUIZ.includes(`"${QUIZ_SHARED}"`), "the quiz's two decision options");
  for (const c of FIT_CASES) {
    const q: IdealAnswers = c.quiz;
    for (const label of [q.budget, q.timing]) if (label) assert.ok(QUIZ.includes(`"${label}"`), `${c.name}: "${label}" is not a quiz option`);
    if (q.partnerOnCall) assert.ok(PARTNER_ON_CALL_OPTIONS.some((o) => o.value === q.partnerOnCall), c.name);
  }
});
