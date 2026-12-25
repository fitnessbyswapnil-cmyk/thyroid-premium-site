/**
 * The budget answer in every place that scores or ranks it. The /decode quiz
 * changed its answers on 24-Dec-2026 (lib/budget-answers). The new ones score
 * as the old ones they replace, and every old answer scores what it always
 * did, so earlier leads keep their numbers. Run: `npm test`.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BUDGET_ANSWERS, BUDGET_DISCUSS, BUDGET_NOT_NOW, BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS } from "./budget-answers.ts";
import { idealClientVerdict } from "./ideal-client.ts";
import { scoreInvestment, scoreLead } from "./lead-scoring.ts";
import { budgetAnswer, scoreBooking } from "./lead-score.ts";
import { bandOf, leadScore100, type LeadAnswers } from "./lead-score-100.ts";
import { budgetRank, budgetShort } from "./budget-rank.ts";
import { answerLinesOf } from "./duet-desk.ts";
import { quizCompleteCustomData, scheduleCustomData } from "./meta-custom-data.ts";

type Row = {
  answer: string;
  /** ideal-client: [with "This week", with "This month"]. */
  ideal: [boolean, boolean];
  /** lib/lead-scoring investment points, of 30. */
  tier: number;
  /** lib/lead-score "Can invest" points, of 26. */
  booking: number;
  /** lib/lead-score-100 "Can pay" points, of 25. */
  desk: number;
  rank: number;
  short: string;
};

// The points each old answer had before the new ones existed. Written out as
// numbers, not read from the code, so a change to any of them fails here.
const OLD: Row[] = [
  { answer: "I can invest ₹50,000", ideal: [true, true], tier: 30, booking: 26, desk: 25, rank: 3, short: "₹20k+" },
  { answer: "I can invest ₹30,000", ideal: [true, true], tier: 30, booking: 24, desk: 25, rank: 3, short: "₹20k+" },
  { answer: "I can invest ₹15,000", ideal: [false, false], tier: 15, booking: 17, desk: 12, rank: 2, short: "₹10–20k" },
  { answer: "I'll decide on the call", ideal: [false, false], tier: 15, booking: 18, desk: 10, rank: 0, short: "Plan first" },
  // Still offered, unchanged. Only its label on the Leads list is its own.
  { answer: "Not right now", ideal: [false, false], tier: 0, booking: 18, desk: 0, rank: 0, short: "Not now" },
  // Older funnels.
  { answer: "₹20,000 or more", ideal: [false, false], tier: 0, booking: 24, desk: 10, rank: 3, short: "₹20k+" },
  { answer: "₹10,000 to ₹20,000", ideal: [false, false], tier: 0, booking: 18, desk: 10, rank: 2, short: "₹10–20k" },
  { answer: "Under ₹10,000", ideal: [false, false], tier: 0, booking: 18, desk: 10, rank: 1, short: "<₹10k" },
  { answer: "I'd want to see the plan first", ideal: [false, false], tier: 0, booking: 18, desk: 10, rank: 0, short: "Plan first" },
];
const old = (answer: string) => OLD.find((r) => r.answer === answer)!;
const NEW: Row[] = [
  { ...old("I can invest ₹30,000"), answer: BUDGET_ONE_PAYMENT },
  { ...old("I can invest ₹30,000"), answer: BUDGET_TWO_PARTS },
  // ideal: no partner answer in this table, so it does not count here.
  { ...old("I can invest ₹15,000"), answer: BUDGET_DISCUSS, short: "Asks at home" },
];

/** Answers that pass every other check, so only the budget decides. */
const REST = { city: "Pune", decision: "Yes, I decide on my own" };
const none = { booked: false, confirmed: false, reportSent: false, replied: false };

const idealWith = (budget: string, timing: string) =>
  idealClientVerdict({ budget, timing, city: REST.city, decisionMaker: REST.decision }).ideal;
const bookingWith = (budget: string) =>
  scoreBooking({ "investment-level": budget, "decision-maker": REST.decision, city: REST.city });
const deskAnswers = (budget: string): LeadAnswers => ({ budget, timing: "This month", ...REST });

test("the table covers every answer the quiz offers now", () => {
  assert.deepEqual([...NEW.map((r) => r.answer), BUDGET_NOT_NOW].sort(), [...BUDGET_ANSWERS].sort());
});

test("every old and new budget answer, in all four models and on the Leads list", () => {
  for (const r of [...OLD, ...NEW]) {
    assert.deepEqual([idealWith(r.answer, "This week"), idealWith(r.answer, "This month")], r.ideal, `${r.answer}: ideal client`);
    assert.equal(scoreInvestment({ investment: r.answer }), r.tier, `${r.answer}: tier score`);
    const part = bookingWith(r.answer).breakdown.find((b) => b.id === "budget");
    assert.deepEqual([part?.earned, part?.max], [r.booking, 26], `${r.answer}: booking score`);
    // Budget alone is under the three answers a score needs, so it is read as
    // the difference to the same answers with "Not right now", which earns 0.
    const { score } = leadScore100(deskAnswers(r.answer), none)!;
    const zero = leadScore100(deskAnswers(BUDGET_NOT_NOW), none)!.score;
    const max = 25 + 15 + 10 + 3; // budget, timing, decision, city
    assert.ok(Math.abs(score - zero - (r.desk * 80) / max) <= 1, `${r.answer}: desk score ${score} against ${zero}`);
    assert.equal(leadScore100(deskAnswers(r.answer), none)!.parts.find((p) => p.id === "pay")?.got, Math.round((r.desk * 80) / max), `${r.answer}: Can pay`);
    assert.deepEqual([budgetRank(r.answer), budgetShort(r.answer)], [r.rank, r.short], `${r.answer}: Leads list`);
  }
});

test("a new answer gives the same score, tier and band as the old one it replaces, whatever else she said", () => {
  const pairs = [
    [BUDGET_ONE_PAYMENT, "I can invest ₹30,000"],
    [BUDGET_TWO_PARTS, "I can invest ₹30,000"],
    [BUDGET_DISCUSS, "I can invest ₹15,000"],
  ] as const;
  for (const [now, before] of pairs) {
    for (const timing of ["This week", "This month", "In a month or two", "Just exploring for now"]) {
      for (const city of ["Mumbai", "Kerala"]) {
        for (const [decision, partner] of [
          ["Yes, I decide on my own", ""],
          ["No, I need to discuss it with my spouse or family", "yes"],
          ["No, I need to discuss it with my spouse or family", "unsure"],
          ["No, I need to discuss it with my spouse or family", "no"],
        ]) {
          const at = `${now} / ${timing} / ${city} / ${decision} / ${partner}`;
          const ideal = (budget: string) => idealClientVerdict({ budget, timing, city, decisionMaker: decision, partnerOnCall: partner });
          // The one place they differ: ₹15,000 is under the price, so it is never ideal.
          if (now !== BUDGET_DISCUSS) assert.deepEqual(ideal(now), ideal(before), at);
          else assert.equal(ideal(before).ideal, false, at);
          const lead = (investment: string) => scoreLead({ investment, timing, city, profession: "Homemaker" });
          assert.deepEqual(lead(now), lead(before), at);
          const booking = (budget: string) =>
            scoreBooking({ "investment-level": budget, "decision-maker": decision, "partner-on-call": partner, "when-to-start": timing }).score;
          assert.equal(booking(now), booking(before), at);
          for (const booked of [true, false]) {
            const desk = (budget: string) => leadScore100({ budget, timing, city, decision, partner }, { ...none, booked });
            assert.deepEqual(desk(now), desk(before), at);
            assert.equal(bandOf(80, { budget: now, decision, partner }), bandOf(80, { budget: before, decision, partner }), at);
          }
        }
      }
    }
  }
});

test('an answer that begins with "Yes" is scored as budget only, never as a decision or as having paid before', () => {
  for (const budget of BUDGET_ANSWERS) {
    const answers = { "investment-level": budget, "decision-maker": "My partner / family decides", "previously-paid": "Only tried free advice", city: "Pune" };
    const by = Object.fromEntries(scoreBooking(answers).breakdown.map((b) => [b.id, b]));
    assert.equal(by.decision.earned, 7, budget);
    assert.equal(by.priorSpend.earned, 3, budget);
    assert.equal(by.budget.answer, budget);
    assert.equal(budgetAnswer(answers), budget);
    // The desk's score keeps the two apart as well.
    const parts = leadScore100({ budget, decision: "My partner / family decides", tried: "No, never" }, none)!.parts;
    const share = 80 / (25 + 10 + 15);
    assert.equal(parts.find((p) => p.id === "decides")?.got, Math.round(3 * share), budget);
    assert.equal(parts.find((p) => p.id === "paidBefore")?.got, Math.round(3 * share), budget);
  }
});

test("the ₹20k ready filter holds the women who said yes to paying, new and old", () => {
  const ready = [...OLD, ...NEW].map((r) => r.answer).filter((a) => budgetRank(a) === 3);
  assert.deepEqual(ready, ["I can invest ₹50,000", "I can invest ₹30,000", "₹20,000 or more", BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS]);
  assert.equal(budgetRank(""), 0);
  const admin = readFileSync(join(import.meta.dirname, "..", "app/admin/AnalyticsDashboard.tsx"), "utf8");
  assert.match(admin, /import \{ budgetRank, budgetShort \} from "@\/lib\/budget-rank";/);
  assert.match(admin, /if \(leadFilter === "₹20k ready"\) return budgetRank\(l\.budget\) === 3;/);
  assert.doesNotMatch(admin, /function budget(Rank|Short)\(/, "one copy of the rule");
});

test("the call list shows her answer in her own words", () => {
  for (const budget of BUDGET_ANSWERS) assert.deepEqual(answerLinesOf({ budget }), [{ label: "Can invest", value: budget }]);
});

test("no Meta event carries a budget answer or her work", () => {
  const sent = JSON.stringify([scheduleCustomData(), quizCompleteCustomData()]);
  for (const answer of [...BUDGET_ANSWERS, "Homemaker"]) assert.ok(!sent.includes(answer), answer);
  assert.doesNotMatch(sent, /budget|invest|profession/i);
  // Of the submission, the route's only uses of these two are the sheet write
  // (lib/quiz-lead-row): it never reads either by name.
  const route = readFileSync(join(import.meta.dirname, "..", "app/api/quiz-lead/route.ts"), "utf8");
  assert.doesNotMatch(route, /payload\.(budget|profession)\b/);
});
