/**
 * lib/lead-lookup.ts: what the quiz page is told when she comes back on her
 * link. Her newest finished quiz decides whether she is offered the call.
 * The rest of the answer is held in lib/public-routes-locked.test.ts.
 * Fake women only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { BUDGET_NOT_NOW, BUDGET_RANGES } from "./budget-answers.ts";
import { FEE_LEAD_COLUMNS, feeLeadFrom } from "./fee-lead.ts";
import { leadStatusFrom } from "./lead-lookup.ts";
import { gatesOn } from "./test-support/gates-on.ts";

const HER = "dq_1766900000000_aaaaaa";
const LATER = "dq_1767000000000_bbbbbb";
const NOW = Date.parse("2026-12-30T06:00:00Z");
const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Paid", "Booking Status", "Session Date", "Session Time", "Thyroid Score", "Diagnosis", "Timing", "Budget", "Gate Outcome", "Email"];
type Cells = Record<string, string>;
const quiz = (over: Cells = {}): Cells => ({
  Timestamp: "2026-12-26T06:00:00.000Z", "Lead ID": HER, Name: "Test Woman", Phone: "9000000001", "Thyroid Score": "57",
  Diagnosis: "Yes, hypothyroid and on medication", Timing: "This month", Budget: BUDGET_RANGES[0], "Gate Outcome": "eligible", ...over,
});
const sheet = (...rows: Cells[]) => [HEADER, ...rows.map((r) => HEADER.map((h) => r[h] ?? ""))];
const gate = (...rows: Cells[]) => leadStatusFrom(sheet(...rows), HER, NOW).gate;

const NO_MONEY = { Budget: BUDGET_NOT_NOW, "Gate Outcome": "nurture_money" };
const EXPLORING = { Timing: "Just exploring for now", "Gate Outcome": "nurture_timing" };

test("an old 'In a month or two' row comes back as not gated", () => {
  assert.equal(gate(quiz({ Timing: "In a month or two", "Gate Outcome": "nurture_timing" })), "");
});

test("the two answers that keep the call from her still come back, whatever the saved outcome says", gatesOn(() => {
  assert.equal(gate(quiz(NO_MONEY)), "nurture_money");
  assert.equal(gate(quiz(EXPLORING)), "nurture_timing");
  assert.equal(gate(quiz({ ...NO_MONEY, "Gate Outcome": "" })), "nurture_money");
  assert.equal(gate(quiz({ ...EXPLORING, "Gate Outcome": "eligible" })), "nurture_timing");
  // A row that holds no answer: the saved outcome stands.
  assert.equal(gate(quiz({ Timing: "", Budget: "", "Gate Outcome": "nurture_money" })), "nurture_money");
}));

test("a booking row written after her quiz does not hide her answers", gatesOn(() => {
  const booking = { Timestamp: "2026-12-27T06:00:00.000Z", "Lead ID": HER, Phone: "9000000001", "Booking Status": "Cancelled" };
  assert.equal(gate(quiz(NO_MONEY), booking), "nurture_money");
  assert.equal(gate(quiz(), booking), "");
}));

test("a fresh quiz on the same number replaces the old answer, in either direction", gatesOn(() => {
  const fresh = (over: Cells = {}) => quiz({ "Lead ID": LATER, Timestamp: "2026-12-29T06:00:00.000Z", ...over });
  assert.equal(gate(quiz(NO_MONEY), fresh()), "", "her old link now offers the call");
  assert.equal(gate(quiz(), fresh(EXPLORING)), "nurture_timing");
  assert.equal(gate(quiz(NO_MONEY), fresh({ Phone: "9000000002" })), "nurture_money", "another woman's quiz changes nothing");
  // Her score is the one of the link she opened.
  assert.equal(leadStatusFrom(sheet(quiz(NO_MONEY), fresh({ "Thyroid Score": "86" })), HER, NOW).patternScore, 57);
}));

test("the page and the pay button read the same rule", () => {
  const index = Object.fromEntries(FEE_LEAD_COLUMNS.map((n) => [n, HEADER.lastIndexOf(n)]));
  for (const Timing of ["This week", "This month", "In a month or two", "Just exploring for now", ""]) {
    for (const Budget of [...BUDGET_RANGES, BUDGET_NOT_NOW, ""]) {
      for (const outcome of ["eligible", "nurture_timing", "nurture_money", ""]) {
        const all = sheet(quiz({ Timing, Budget, "Gate Outcome": outcome }));
        const pay = feeLeadFrom({ index, rows: all.slice(1) }, HER, NOW)?.gate;
        assert.equal(leadStatusFrom(all, HER, NOW).gate || "eligible", pay, [Timing, Budget, outcome].join(" | "));
      }
    }
  }
});

test("she said no doctor told her so: the pay step asks her once on her link too, by the pay button's own rule", () => {
  assert.equal(leadStatusFrom(sheet(quiz({ Diagnosis: "No" })), HER, NOW).askThyroid, true);
  assert.ok(!("askThyroid" in leadStatusFrom(sheet(quiz()), HER, NOW)), "nothing is said about any other woman");
});

test("her answers themselves are never in the reply", () => {
  const s = JSON.stringify(leadStatusFrom(sheet(quiz(NO_MONEY)), HER, NOW));
  for (const secret of ["Test", "9000000001", BUDGET_NOT_NOW, "This month", "hypothyroid"]) assert.ok(!s.includes(secret), secret);
});
