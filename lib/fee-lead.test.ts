/**
 * lib/fee-lead.ts: who may pay the call fee, from her newest finished quiz.
 * Fake women only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { FEE_LEAD_COLUMNS, feeLeadFrom } from "./fee-lead.ts";
import { gatesOn } from "./test-support/gates-on.ts";

const NOW = Date.parse("2026-12-30T06:00:00Z");
const HER = "dq_1766900000000_aaaaaa";
const index = Object.fromEntries(FEE_LEAD_COLUMNS.map((n, i) => [n, i]));
type Cells = Partial<Record<(typeof FEE_LEAD_COLUMNS)[number], string>>;
const read = (...rows: Cells[]) => ({ index, rows: rows.map((r) => FEE_LEAD_COLUMNS.map((n) => r[n] ?? "")) });
const row = (over: Cells = {}): Cells => ({
  Timestamp: "2026-12-29T06:00:00.000Z", "Lead ID": HER, Name: "Test Woman", Phone: "9000000001",
  Diagnosis: "Yes, hypothyroid and on medication", Timing: "Right away", Budget: "₹20,000 to ₹30,000", "Gate Outcome": "eligible", ...over,
});

test("with the gates off, 'Not right now' and 'Just exploring for now' may pay, also on a row saved as not now", () => {
  for (const cells of [{ Budget: "Not right now", "Gate Outcome": "nurture_money" }, { Timing: "Just exploring for now", "Gate Outcome": "nurture_timing" }]) {
    assert.equal(feeLeadFrom(read(row(cells)), HER, NOW)?.gate, "eligible");
  }
});

test("with both gates on, money and timing are the only two filters", gatesOn(() => {
  assert.equal(feeLeadFrom(read(row()), HER, NOW)?.gate, "eligible");
  assert.equal(feeLeadFrom(read(row({ Budget: "Not right now", "Gate Outcome": "nurture_money" })), HER, NOW)?.gate, "nurture_money");
  assert.equal(feeLeadFrom(read(row({ Timing: "Just exploring for now", "Gate Outcome": "nurture_timing" })), HER, NOW)?.gate, "nurture_timing");
}));

test("'In a month or two' may pay, also when an earlier version saved it as not now", () => {
  assert.equal(feeLeadFrom(read(row({ Timing: "In a month or two", "Gate Outcome": "nurture_timing" })), HER, NOW)?.gate, "eligible");
  assert.equal(feeLeadFrom(read(row({ Timing: "", Budget: "", "Gate Outcome": "nurture_timing" })), HER, NOW)?.gate, "nurture_timing", "no answers left: the saved outcome stands");
});

test("the newest finished quiz on her lead id or her number decides, in either direction", gatesOn(() => {
  const old = row({ Budget: "Not right now", "Gate Outcome": "nurture_money" });
  const fresh = row({ "Lead ID": "dq_1766900000009_bbbbbb", Phone: "+91 90000 00001", Timestamp: "2026-12-30T01:00:00.000Z" });
  assert.equal(feeLeadFrom(read(old, fresh), HER, NOW)?.gate, "eligible");
  assert.equal(feeLeadFrom(read(fresh, old), HER, NOW)?.gate, "eligible", "by time, not by place in the sheet");
  const worse = row({ "Lead ID": "dq_1766900000009_bbbbbb", Timestamp: "2026-12-30T01:00:00.000Z", Budget: "Not right now", "Gate Outcome": "nurture_money" });
  assert.equal(feeLeadFrom(read(row(), worse), HER, NOW)?.gate, "nurture_money");
  const stranger = row({ "Lead ID": "dq_1766900000009_cccccc", Phone: "9000000002", Timestamp: "2026-12-30T01:00:00.000Z" });
  assert.equal(feeLeadFrom(read(old, stranger), HER, NOW)?.gate, "nurture_money");
}));

test("a row with no answers, such as a booking row, is not a finished quiz", gatesOn(() => {
  const bookingRow = { Timestamp: "2026-12-30T02:00:00.000Z", "Lead ID": HER, Phone: "9000000001", "Session Date": "" };
  assert.equal(feeLeadFrom(read(row({ Budget: "Not right now" }), bookingRow), HER, NOW)?.gate, "nurture_money");
}));

test("only the exact 'No' about her thyroid asks the extra question", () => {
  assert.equal(feeLeadFrom(read(row({ Diagnosis: "No" })), HER, NOW)?.askThyroid, true);
  assert.equal(feeLeadFrom(read(row({ Diagnosis: "Not tested, but I think so" })), HER, NOW)?.askThyroid, false);
  assert.equal(feeLeadFrom(read(row({ Diagnosis: "" })), HER, NOW)?.askThyroid, false);
});

test("her name, phone and email come from her own row, and a lead id with no row is nobody", () => {
  const l = feeLeadFrom(read(row({ Email: "test@example.com" })), HER, NOW);
  assert.deepEqual([l?.name, l?.phone, l?.email], ["Test Woman", "9000000001", "test@example.com"]);
  assert.equal(feeLeadFrom(read(row()), "dq_1766900000000_zzzzzz", NOW), null);
  assert.equal(feeLeadFrom(read(row({ Phone: "12345" })), HER, NOW)?.phone, "");
});

test("a call ahead on the sheet is seen; a cancelled or finished one is not", () => {
  const ahead = { "Session Date": "2026-12-31", "Session Time": "11:00 AM", "Booking Status": "Confirmed" };
  assert.equal(feeLeadFrom(read(row(ahead)), HER, NOW)?.callAhead, true);
  assert.equal(feeLeadFrom(read(row({ ...ahead, "Booking Status": "Cancelled" })), HER, NOW)?.callAhead, false);
  assert.equal(feeLeadFrom(read(row({ ...ahead, "Session Date": "2026-12-20" })), HER, NOW)?.callAhead, false);
  assert.equal(feeLeadFrom(read(row()), HER, NOW)?.callAhead, false);
  const over = [{ ...ahead, "Session Date": "2026-12-20" }, { ...ahead, "Session Date": "2026-12-20", "Booking Status": "Cancelled" }, ahead, {}];
  assert.deepEqual(over.map((c) => feeLeadFrom(read(row(c)), HER, NOW)?.callOver), [true, false, false, false]);
});
