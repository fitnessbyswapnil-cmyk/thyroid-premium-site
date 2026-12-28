import { test } from "node:test";
import assert from "node:assert/strict";
import { answerColumns, findBookingAnswers, findBookingLeadScore, scoreColumn } from "./booking-lead-score.ts";
import { BUDGET_ONE_PAYMENT, BUDGET_RANGES } from "./budget-answers.ts";

const COLS = { leadId: 1, phone: 3, email: 4, score: 52 };
const HEADER: string[] = [];
const row = (at: Record<number, string>) => {
  const r: string[] = Array.from({ length: 53 }, () => "");
  for (const [k, v] of Object.entries(at)) r[Number(k)] = v;
  return r;
};

test("the 12-Sep shape: score on the quiz row, booking row blank, found by lead id", () => {
  const all = [
    HEADER,
    row({ 1: "dq_1", 3: "9000000001", 52: "70" }), // quiz + payment
    row({ 1: "dq_1", 3: "9000000001" }),           // Make's booking row
  ];
  const m = findBookingLeadScore(all, { leadId: "dq_1" }, COLS);
  assert.deepEqual(m, { score: 70, matchedBy: "leadId", rows: [2, 3] });
});

test("no lead id in the booking — a forwarded link, another phone — found by phone", () => {
  const all = [HEADER, row({ 1: "dq_1", 3: "+91 90000 00001", 52: "70" })];
  const m = findBookingLeadScore(all, { phone: "9000000001" }, COLS);
  assert.equal(m?.score, 70);
  assert.equal(m?.matchedBy, "phone");
});

test("phone formats compare on the last ten digits", () => {
  const all = [HEADER, row({ 3: "919000000001", 52: "61" })];
  assert.equal(findBookingLeadScore(all, { phone: "+91-90000-00001" }, COLS)?.score, 61);
});

test("email is the last resort, and is case-insensitive", () => {
  const all = [HEADER, row({ 4: "Her@Example.com", 52: "58" })];
  const m = findBookingLeadScore(all, { email: "her@example.com" }, COLS);
  assert.equal(m?.score, 58);
  assert.equal(m?.matchedBy, "email");
});

test("the placeholder address never matches anyone", () => {
  const all = [HEADER, row({ 4: "noreply@site.in", 52: "90" })];
  assert.equal(findBookingLeadScore(all, { email: "noreply@site.in" }, COLS, "noreply@site.in"), null);
});

test("a known lead id is never swapped for a phone match on someone else's row", () => {
  // Her id exists but carries no score; a DIFFERENT lead shares the phone
  // (a mother and daughter on one number). Borrowing that score would tell
  // Meta a lead was qualified on another woman's answers.
  const all = [HEADER, row({ 1: "dq_her", 3: "9000000001" }), row({ 1: "dq_other", 3: "9000000001", 52: "88" })];
  assert.equal(findBookingLeadScore(all, { leadId: "dq_her", phone: "9000000001" }, COLS), null);
});

test("the newest non-empty score wins across rows", () => {
  const all = [HEADER, row({ 3: "9000000001", 52: "40" }), row({ 3: "9000000001", 52: "72" }), row({ 3: "9000000001" })];
  assert.equal(findBookingLeadScore(all, { phone: "9000000001" }, COLS)?.score, 72);
});

test("blank, zero and junk are not scores", () => {
  for (const v of ["", "0", "abc", "-3"]) {
    const all = [HEADER, row({ 1: "dq_1", 52: v })];
    assert.equal(findBookingLeadScore(all, { leadId: "dq_1" }, COLS), null, `"${v}" must not count`);
  }
});

test("nothing to go on returns null rather than guessing", () => {
  assert.equal(findBookingLeadScore([HEADER, row({ 52: "70" })], {}, COLS), null);
  assert.equal(findBookingLeadScore([HEADER, row({ 3: "123", 52: "70" })], { phone: "123" }, COLS), null);
});

test("the score column is found by header, rightmost first, with a fallback", () => {
  assert.equal(scoreColumn(["a", "Lead Score", "b", "Lead Score"]), 3);
  assert.equal(scoreColumn(["a", "b"]), 52);
});

// ── Her answers, for the ideal-client rule (2-Dec-2026) ─────────────────────

const ACOLS = { leadId: 1, phone: 3, email: 4, answers: { budget: 55, timing: 47, city: 37, decisionMaker: 56, partnerOnCall: 57 } };
const arow = (at: Record<number, string>) => {
  const r: string[] = Array.from({ length: 58 }, () => "");
  for (const [k, v] of Object.entries(at)) r[Number(k)] = v;
  return r;
};

test("answers by lead id, newest non-empty per column across her rows", () => {
  const all = [
    HEADER,
    arow({ 1: "dq_1", 55: "I can invest ₹15,000", 47: "This month", 37: "Pune" }),
    arow({ 1: "dq_1", 55: "I can invest ₹30,000", 56: "Yes, I decide on my own" }),
    arow({ 1: "dq_1" }), // a later booking row with blanks never erases an answer
  ];
  const m = findBookingAnswers(all, { leadId: "dq_1" }, ACOLS);
  assert.deepEqual(m, {
    answers: { budget: "I can invest ₹30,000", timing: "This month", city: "Pune", decisionMaker: "Yes, I decide on my own" },
    matchedBy: "leadId",
    rows: [2, 3, 4],
  });
});

test("a range is read back word for word, and a newer one replaces an older kind of answer", () => {
  for (const range of BUDGET_RANGES) {
    const all = [HEADER, arow({ 1: "dq_1", 55: BUDGET_ONE_PAYMENT }), arow({ 1: "dq_1", 55: range }), arow({ 1: "dq_1" })];
    assert.deepEqual(findBookingAnswers(all, { leadId: "dq_1" }, ACOLS)?.answers, { budget: range }, range);
  }
});

test("a known lead id never borrows another woman's answers on the same phone", () => {
  const all = [HEADER, arow({ 1: "dq_her", 3: "9000000001" }), arow({ 1: "dq_other", 3: "9000000001", 55: "I can invest ₹50,000" })];
  assert.deepEqual(findBookingAnswers(all, { leadId: "dq_her", phone: "9000000001" }, ACOLS)?.answers, {});
  assert.equal(findBookingAnswers(all, { leadId: "dq_missing", phone: "9000000001" }, ACOLS), null);
});

test("no lead id: phone (last ten digits), then email; the placeholder email never matches", () => {
  const all = [HEADER, arow({ 3: "+91 90000 00001", 47: "This week" }), arow({ 4: "Her@Example.com", 37: "Mumbai" }), arow({ 4: "noreply@site.in", 37: "Delhi NCR" })];
  assert.deepEqual(findBookingAnswers(all, { phone: "919000000001" }, ACOLS), { answers: { timing: "This week" }, matchedBy: "phone", rows: [2] });
  assert.deepEqual(findBookingAnswers(all, { email: "her@example.com" }, ACOLS), { answers: { city: "Mumbai" }, matchedBy: "email", rows: [3] });
  assert.equal(findBookingAnswers(all, { email: "noreply@site.in" }, ACOLS, "noreply@site.in"), null);
  assert.equal(findBookingAnswers(all, {}, ACOLS), null);
});

test("a header the sheet does not have reads as a blank answer, never another column", () => {
  const cols = { ...ACOLS, answers: { ...ACOLS.answers, partnerOnCall: -1 } };
  const all = [HEADER, arow({ 1: "dq_1", 55: "I can invest ₹30,000", 57: "yes" })];
  assert.deepEqual(findBookingAnswers(all, { leadId: "dq_1" }, cols)?.answers, { budget: "I can invest ₹30,000" });
});

test("answer columns are found by header, rightmost first, like quiz-lead writes them", () => {
  const header = ["Timestamp", "City", "x", "Budget", "Timing", "City", "Decision Maker", "Partner On Call"];
  assert.deepEqual(answerColumns(header), { budget: 3, timing: 4, city: 5, decisionMaker: 6, partnerOnCall: 7 });
  assert.deepEqual(answerColumns([" Budget "]), { budget: 0, timing: -1, city: -1, decisionMaker: -1, partnerOnCall: -1 });
});

test("a phone match with no answers falls through to email, like the score lookup did", () => {
  // Her phone is only on a later booking row; her quiz answers sit on a row found by email.
  const all = [HEADER, arow({ 3: "9000000001" }), arow({ 4: "her@example.com", 55: "I can invest ₹30,000", 37: "Mumbai" })];
  assert.deepEqual(findBookingAnswers(all, { phone: "9000000001", email: "her@example.com" }, ACOLS), {
    answers: { budget: "I can invest ₹30,000", city: "Mumbai" },
    matchedBy: "email",
    rows: [3],
  });
  // Phone and email both answerless: nothing found, rather than an empty match.
  assert.equal(findBookingAnswers([HEADER, arow({ 3: "9000000001" }), arow({ 4: "her@example.com" })], { phone: "9000000001", email: "her@example.com" }, ACOLS), null);
  // A lead id is still the only key used when she has one, answers or not.
  assert.deepEqual(findBookingAnswers([HEADER, arow({ 1: "dq_1" }), arow({ 4: "her@example.com", 55: "I can invest ₹30,000" })], { leadId: "dq_1", email: "her@example.com" }, ACOLS), { answers: {}, matchedBy: "leadId", rows: [2] });
});
