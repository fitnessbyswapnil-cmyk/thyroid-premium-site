import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  LETTER_DELIVERABLES,
  PROGRAMME_PRESETS,
  STARTING_POINT_MAX,
  autoTimeline,
  buildLetter,
  emptyLetterInput,
  firstNameOf,
  letterEmail,
  letterFileName,
  letterId,
  programmePeriod,
  quizClient,
  quizStartingPoint,
  rupees,
  type LetterInput,
} from "./onboarding-letter.ts";

const OVER_PROMISE = /\bunlimited\b|\blifetime\b|\bforever\b/i;

function input(over: Partial<LetterInput> = {}): LetterInput {
  const base = emptyLetterInput("2026-12-07");
  return {
    ...base,
    client: { name: "Asha Testkumar", phone: "9000000001", email: "asha.test@example.com", location: "Pune" },
    programme: { ...base.programme, fee: 40000, startDate: "2026-12-08" },
    payments: [{ ref: "CFPay_TEST_1", date: "2026-11-23", amount: 15000, source: "cashfree", checked: true }],
    balanceDueDate: "2027-01-03",
    ...over,
  };
}

// ── Money and dates ──────────────────────────────────────────────────────────

test("rupees use Indian digit grouping", () => {
  assert.equal(rupees(40000), "₹40,000");
  assert.equal(rupees(150000), "₹1,50,000");
  assert.equal(rupees(999), "₹999");
  assert.equal(rupees(12345678), "₹1,23,45,678");
  assert.equal(rupees(0), "₹0");
  assert.equal(rupees(1500.5), "₹1,500.50");
});

test("the programme period is the start plus its months, less one day", () => {
  assert.equal(programmePeriod("2026-12-08", 3), "8 Dec 2026 – 7 Mar 2027");
  assert.equal(programmePeriod("2026-01-01", 3), "1 Jan 2026 – 31 Mar 2026");
  // A start on the 31st is held to the shorter month's end.
  assert.equal(programmePeriod("2026-11-30", 3), "30 Nov 2026 – 27 Feb 2027");
  assert.equal(programmePeriod("2026-12-08", 0), "");
  assert.equal(programmePeriod("2026-02-30", 3), "");
});

test("autoTimeline: first check-in on the weekday at least five days in, review a week later", () => {
  assert.deepEqual(autoTimeline("2026-12-08", 0), { firstCheckIn: "2026-12-13", firstReview: "2026-12-20" });
  // Start on a Wednesday: five days on is a Monday, so the next Sunday.
  assert.deepEqual(autoTimeline("2026-12-09", 0), { firstCheckIn: "2026-12-20", firstReview: "2026-12-27" });
  // Five days on falls exactly on the weekday.
  assert.deepEqual(autoTimeline("2026-12-08", 0).firstCheckIn, "2026-12-13");
  assert.deepEqual(autoTimeline("2026-12-08", 6), { firstCheckIn: "2026-12-19", firstReview: "2026-12-26" });
  assert.deepEqual(autoTimeline("", 0), { firstCheckIn: "", firstReview: "" });
});

test("dates do not drift across the year end or by timezone", () => {
  const prev = process.env.TZ;
  process.env.TZ = "Pacific/Kiritimati";
  try {
    assert.deepEqual(autoTimeline("2026-12-29", 0), { firstCheckIn: "2027-01-03", firstReview: "2027-01-10" });
    const { model } = buildLetter(input());
    assert.equal(model.startLong, "Tuesday, 8 December 2026");
  } finally {
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
  }
});

// ── The model ────────────────────────────────────────────────────────────────

test("the sample letter: details, payments, total, balance and steps", () => {
  const { model, errors } = buildLetter(
    input({
      payments: [
        { ref: "CFPay_TEST_2", date: "2026-12-01", amount: 5000, source: "cashfree", checked: true },
        { ref: "CFPay_TEST_1", date: "2026-11-23", amount: 15000, source: "cashfree", checked: true },
      ],
    }),
  );
  assert.deepEqual(errors, []);
  assert.equal(model.firstName, "Asha");
  assert.equal(model.greeting, "Dear Asha,");
  assert.equal(model.letterDate, "7 December 2026");
  assert.deepEqual(
    model.details.map((d) => [d.label, d.value]),
    [
      ["Client", "Asha Testkumar"],
      ["Location", "Pune"],
      ["Phone", "+91 90000 00001"],
      ["Email", "asha.test@example.com"],
      ["Programme", "3-Month Premium Thyroid Fat-Loss Coaching"],
      ["Programme fee", "₹40,000"],
      ["Start date", "Tuesday, 8 December 2026"],
      ["Programme period", "8 Dec 2026 – 7 Mar 2027"],
    ],
  );
  assert.deepEqual(
    model.rows.map((r) => [r.kind, r.item, r.date, r.ref, r.amount]),
    [
      ["fee", "Programme fee", "—", "3-Month Premium Plan", "₹40,000"],
      ["payment", "Payment 1 received", "23 Nov 2026", "CFPay_TEST_1", "₹15,000"],
      ["payment", "Payment 2 received", "1 Dec 2026", "CFPay_TEST_2", "₹5,000"],
      ["total", "Total received", "—", "", "₹20,000"],
      ["balance", "Balance due", "By 3 Jan 2027", "Third instalment", "₹20,000"],
    ],
  );
  assert.equal(model.totalReceived, "₹20,000");
  assert.equal(model.balance, "₹20,000");
  assert.equal(model.paidInFull, false);
  assert.deepEqual(
    model.steps.map((s) => [s.when, s.title, s.body, s.alert]),
    [
      ["TUE · 8 DEC", "Day 1", "Diet and workout plans begin", false],
      ["SUN · 13 DEC", "First check-in", "Weight, waist, energy, steps", false],
      ["SUN · 20 DEC", "Progress review", "Every 2 weeks after this", false],
      ["SUN · 3 JAN", "Balance due", "₹20,000", true],
    ],
  );
  assert.equal(model.id, "ol_9000000001_20261208");
  assert.equal(letterFileName(model), "Onboarding Letter · Asha Testkumar · 8 Dec 2026.pdf");
});

test("one payment: the balance is the second instalment, and his own label wins", () => {
  assert.equal(buildLetter(input()).model.rows.at(-1)?.ref, "Second instalment");
  assert.equal(buildLetter(input({ balanceLabel: "Final instalment" })).model.rows.at(-1)?.ref, "Final instalment");
});

test("the balance notice follows Terms clause 12.4", () => {
  const { model } = buildLetter(input());
  assert.match(model.balanceNotice, /^The balance of ₹25,000 must be paid on or before Sunday, 3 January 2027\. /);
  assert.match(model.balanceNotice, /more than seven days after this date/);
  assert.match(model.balanceNotice, /paused until it is received/);
  assert.match(model.balanceNotice, /clause 12\.4/);
});

test("paid in full: no balance row, no notice, no balance step, and no due date needed", () => {
  const { model, errors } = buildLetter(
    input({ payments: [{ ref: "CFPay_TEST_1", date: "2026-11-23", amount: 40000, source: "site", checked: true }], balanceDueDate: "" }),
  );
  assert.deepEqual(errors, []);
  assert.equal(model.paidInFull, true);
  assert.equal(model.balance, "₹0");
  assert.equal(model.balanceNotice, "");
  assert.ok(!model.rows.some((r) => r.kind === "balance"));
  assert.equal(model.rows.find((r) => r.kind === "total")?.ref, "Paid in full");
  assert.ok(!model.steps.some((s) => s.alert));
});

test("check-in overrides and the weekday are used when given", () => {
  const { model } = buildLetter(input({ checkInWeekday: 6, firstReview: "2026-12-30" }));
  assert.deepEqual(
    model.steps.slice(1, 3).map((s) => s.when),
    ["SAT · 19 DEC", "WED · 30 DEC"],
  );
  const bad = buildLetter(input({ firstCheckIn: "2026-13-01" }));
  assert.equal(bad.model.steps[1].when, "SUN · 13 DEC");
  assert.ok(bad.warnings.some((w) => /first check-in date is not a real date/.test(w)));
});

// ── Errors and warnings ──────────────────────────────────────────────────────

test("errors block the PDF", () => {
  const errs = (over: Partial<LetterInput>) => buildLetter(input(over)).errors;
  assert.ok(errs({ client: { name: " ", phone: "9000000001", email: "", location: "" } }).some((e) => /name is missing/.test(e)));
  assert.ok(errs({ client: { name: "Asha", phone: "", email: "not-an-email", location: "" } }).some((e) => /email/.test(e)));
  assert.ok(errs({ programme: { name: PROGRAMME_PRESETS[0].name, fee: 0, startDate: "2026-12-08", months: 3 } }).some((e) => /fee/.test(e)));
  assert.ok(errs({ programme: { name: PROGRAMME_PRESETS[0].name, fee: 40000, startDate: "", months: 3 } }).some((e) => /start date is missing/.test(e)));
  assert.ok(errs({ payments: [{ ref: "x", date: "2026-11-23", amount: 0, source: "cashfree", checked: true }] }).some((e) => /Payment 1 must be more than zero/.test(e)));
  assert.ok(errs({ payments: [{ ref: "x", date: "2026-11-23", amount: 45000, source: "cashfree", checked: true }] }).some((e) => /more than the fee/.test(e)));
  assert.ok(errs({ balanceDueDate: "" }).some((e) => /no due date/.test(e)));
  assert.deepEqual(errs({}), []);
});

test("an empty email is a warning, not an error", () => {
  const r = buildLetter(input({ client: { name: "Asha Testkumar", phone: "9000000001", email: "", location: "" } }));
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => /No email/.test(w)));
  assert.ok(!r.model.details.some((d) => d.label === "Email" || d.label === "Location"));
});

test("unchecked, hand-entered and missing payments are warned about", () => {
  const r = buildLetter(input({ payments: [{ ref: "", date: "", amount: 15000, source: "manual", checked: false }] }));
  assert.deepEqual(r.errors, []);
  for (const want of [/entered by hand/, /not marked as checked/, /no date/, /no reference/]) {
    assert.ok(r.warnings.some((w) => want.test(w)), String(want));
  }
  assert.ok(buildLetter(input({ payments: [] })).warnings.some((w) => /No payments/.test(w)));
  assert.ok(buildLetter(input({ programme: { name: "Custom", fee: 40000, startDate: "2026-12-08", months: 0 } })).warnings.some((w) => /programme period/.test(w)));
});

test("an empty field is left out, never guessed", () => {
  const { model } = buildLetter(input({ client: { name: "Asha Testkumar", phone: "", email: "", location: "" } }));
  assert.deepEqual(
    model.details.map((d) => d.label),
    ["Client", "Programme", "Programme fee", "Start date", "Programme period"],
  );
  assert.equal(model.note, "");
  assert.deepEqual(model.startingPoint, []);
});

// ── Names ────────────────────────────────────────────────────────────────────

test("first name skips honorifics", () => {
  assert.equal(firstNameOf("Mrs. Asha Testkumar"), "Asha");
  assert.equal(firstNameOf("Dr Meera Example"), "Meera");
  assert.equal(firstNameOf("Ms. Kavya"), "Kavya");
  assert.equal(firstNameOf("Smt. Lata Sample"), "Lata");
  assert.equal(firstNameOf("Drishti Test"), "Drishti");
  assert.equal(buildLetter(input({ client: { name: "mrs. asha testkumar", phone: "", email: "", location: "" } })).model.greeting, "Dear Asha,");
});

// ── Quiz mapping ─────────────────────────────────────────────────────────────

test("quiz answers are read by header name, whatever the column order or case", () => {
  const fields = {
    "Lead ID": "L1",
    " biggest challenge ": "A little comes off, then it stops",
    "Tried Before": "Yes, ₹10,000 to ₹25,000",
    "Struggle Duration": "1 to 3 years",
    "Main Goal": "5 to 10 kg",
  };
  assert.deepEqual(quizStartingPoint(fields), {
    show: true,
    goal: "Lose 5 to 10 kg",
    stuck: "1 to 3 years",
    tried: "A paid coach or programme (₹10,000 to ₹25,000)",
    pattern: "A little comes off, then it stops",
  });
  // "Goal" wins over "Main Goal" when both are filled.
  assert.equal(quizStartingPoint({ Goal: "More than 20 kg", "Main Goal": "Under 5 kg" }).goal, "Lose more than 20 kg");
  assert.equal(quizStartingPoint({ "Tried Before": "No, never" }).tried, "No paid coach or programme before");
  assert.equal(quizStartingPoint({ "Tried Before": "Keto and gym" }).tried, "Keto and gym");
  assert.deepEqual(quizStartingPoint({}), { show: true, goal: "", stuck: "", tried: "", pattern: "" });
});

test("quizClient: name, phone shown as +91, email, and city", () => {
  assert.deepEqual(quizClient({ Name: "asha testkumar", Phone: "919000000001", Email: "Asha.Test@Example.com", City: "Pune" }), {
    name: "Asha Testkumar",
    phone: "+91 90000 00001",
    email: "asha.test@example.com",
    location: "Pune",
  });
  assert.equal(quizClient({ City: "Somewhere else" }).location, "");
  assert.equal(quizClient({ Phone: "123" }).phone, "");
});

test("the starting-point box: empty lines left out, long ones shortened with a warning, hidden on request", () => {
  const long = "a".repeat(40) + " " + "b".repeat(80);
  const r = buildLetter(input({ startingPoint: { show: true, goal: "Lose 5 to 10 kg", stuck: "", tried: long, pattern: "" } }));
  assert.deepEqual(r.model.startingPoint.map((l) => l.label), ["Your goal", "What you’ve tried"]);
  assert.ok(r.model.startingPoint[1].value.length <= STARTING_POINT_MAX);
  assert.ok(r.model.startingPoint[1].value.endsWith("…"));
  assert.ok(r.warnings.some((w) => /shortened/.test(w)));
  assert.deepEqual(buildLetter(input({ startingPoint: { show: false, goal: "Lose 5 to 10 kg", stuck: "1 to 3 years", tried: "", pattern: "" } })).model.startingPoint, []);
});

test("his note keeps its paragraphs", () => {
  const { model } = buildLetter(input({ note: "  First line.  \n\n\n\nSecond   line. " }));
  assert.equal(model.note, "First line.\n\nSecond line.");
});

// ── Deliverables and the Terms ───────────────────────────────────────────────

test("deliverable 5 is WhatsApp Support as the Terms describe it (clause 11)", () => {
  const five = LETTER_DELIVERABLES[4];
  assert.equal(five.title, "WhatsApp Support");
  assert.match(five.body, /Monday to Saturday/);
  assert.match(five.body, /10 am to 7 pm IST/);
  assert.match(five.body, /within one working day/);
});

test("deliverable 1 gives the call length the Terms give (clause 8.1: 45–60 minutes)", () => {
  assert.match(LETTER_DELIVERABLES[0].body, /^A 45–60 minute /);
});

test("nothing over-promises: not in the model, the email, or the source", () => {
  const { model } = buildLetter(input({ note: "Welcome!" }));
  assert.doesNotMatch(JSON.stringify(model), OVER_PROMISE);
  const mail = letterEmail(model);
  assert.doesNotMatch(mail.subject + mail.text + mail.html, OVER_PROMISE);
  for (const f of ["onboarding-letter.ts", "onboarding-letter-html.ts"]) {
    assert.doesNotMatch(readFileSync(join(import.meta.dirname, f), "utf8"), OVER_PROMISE, `lib/${f}`);
  }
});

// ── Ids, file names and the email ────────────────────────────────────────────

test("letterId is keyed on her digits and the start date", () => {
  assert.equal(letterId("+91 90000 00001", "2026-12-08"), "ol_9000000001_20261208");
  assert.equal(letterId("", "2026-12-08"), "ol_nophone_20261208");
});

test("the email: subject, attachment mention, links, signature, and escaped html", () => {
  const mail = letterEmail(buildLetter(input()).model);
  assert.equal(mail.subject, "Welcome aboard, Asha — your onboarding letter");
  assert.match(mail.text, /attached your onboarding letter as a PDF/);
  assert.match(mail.text, /https:\/\/www\.swapnilumbarkarfitness\.in\/terms-of-service/);
  assert.match(mail.text, /https:\/\/www\.swapnilumbarkarfitness\.in\/privacy/);
  assert.match(mail.text, /https:\/\/www\.swapnilumbarkarfitness\.in\/refund-policy/);
  assert.match(mail.text, /The balance of ₹25,000 is due by Sunday, 3 January 2027\./);
  assert.match(mail.text, /Warm regards,\nSwapnil$/);
  assert.doesNotMatch(mail.html, /<img/);
  assert.match(mail.html, /href="https:\/\/www\.swapnilumbarkarfitness\.in\/refund-policy"/);
  const odd = letterEmail(buildLetter(input({ client: { name: "<b>Asha</b> Test", phone: "", email: "", location: "" } })).model);
  assert.doesNotMatch(odd.html, /<b>Asha/);
  assert.match(odd.html, /&lt;b&gt;Asha/);
});
