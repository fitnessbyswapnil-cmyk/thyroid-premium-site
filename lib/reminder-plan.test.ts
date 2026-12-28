import { test } from "node:test";
import assert from "node:assert/strict";
import { planReminders, planCallReminders, parseSheetTime, firstNameOf, phoneKey, type ReminderColumns, type CallReminderColumns,
  istCalendarDate,
  istMinutesOfDay,
  sessionInstant,
  callReminderGateFrom,
  calBookingPhoneKeys,
  CAL_SAME_SLOT_TOLERANCE_MS,
  type CallReminderCalGate,
} from "./reminder-plan.ts";

const COLS: ReminderColumns = { timestamp: 0, leadId: 1, name: 2, phone: 3, paid: 40, reminderSent: 44 };

/** The booking gate's three columns. Kept separate from COLS so the existing
 *  tests keep proving the planner works when none of them are wired yet. */
const BOOKING_COLS: ReminderColumns = { ...COLS, email: 4, bookingStatus: 17, sessionDate: 18 };

const NOW = Date.parse("2026-08-11T12:00:00.000Z");
const agoMin = (m: number) => new Date(NOW - m * 60000).toISOString();

/** Build a sparse row with only the columns the planner reads. */
function row(o: {
  ts?: string;
  name?: string;
  phone?: string;
  paid?: string;
  reminded?: string;
  leadId?: string;
  email?: string;
  bookingStatus?: string;
  sessionDate?: string;
}): string[] {
  const r = new Array<string>(50).fill("");
  r[COLS.timestamp] = o.ts ?? agoMin(90);
  r[COLS.leadId] = o.leadId ?? "quiz_1786000000000_ab12cd";
  r[COLS.name] = o.name ?? "Priya Sharma";
  r[COLS.phone] = o.phone ?? "9000000020";
  r[COLS.paid] = o.paid ?? "";
  r[COLS.reminderSent] = o.reminded ?? "";
  r[BOOKING_COLS.email!] = o.email ?? "";
  r[BOOKING_COLS.bookingStatus!] = o.bookingStatus ?? "";
  r[BOOKING_COLS.sessionDate!] = o.sessionDate ?? "";
  return r;
}

// ── the happy path ───────────────────────────────────────────────────────────

test("an unpaid lead inside the window is nudged", () => {
  const plan = planReminders({ rows: [row({})], cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 1);
  assert.equal(plan.candidates[0].rowNumber, 2, "rows[0] is sheet row 2, under the header");
  assert.equal(plan.candidates[0].phone, "9000000020");
  assert.equal(plan.candidates[0].ageMinutes, 90);
});

test("her leadId comes through, so the reminder can link straight to /complete-payment", () => {
  const plan = planReminders({ rows: [row({ leadId: "quiz_1786012345000_xy9z8w" })], cols: COLS, now: NOW });
  assert.equal(plan.candidates[0].leadId, "quiz_1786012345000_xy9z8w");
});

test("a missing leadId column (-1) reads as empty, not a crash", () => {
  const cols: ReminderColumns = { ...COLS, leadId: -1 };
  const plan = planReminders({ rows: [row({})], cols, now: NOW });
  assert.equal(plan.candidates[0].leadId, "");
});

// ── the exclusions, one per rule ─────────────────────────────────────────────

test("a paying customer is never nudged for money she already sent", () => {
  const plan = planReminders({ rows: [row({ paid: "Y" })], cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.paid, 1);
});

test("paid wins even when the reminder flag is also unset and the row looks perfect", () => {
  const plan = planReminders({ rows: [row({ paid: "y" })], cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 0, "case-insensitive");
});

// ── the booking gate ─────────────────────────────────────────────────────────
// Today this is a no-op safety net: paying is the only way to reach the
// calendar, so anyone booked is already paid and excluded a line earlier. It
// becomes load-bearing the moment the consultation is free, when every free
// booking is an unpaid row with a fresh timestamp that matches every other rule
// and would be asked for money she does not owe.

test("a woman with an upcoming Cal.com booking is never asked to pay for a checkout", () => {
  const plan = planReminders({
    rows: [row({ email: "priya@example.com" })],
    cols: BOOKING_COLS,
    now: NOW,
    bookedEmails: new Set(["priya@example.com"]),
  });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.booked, 1);
});

test("Cal.com matching is case-insensitive, because the sheet's casing is not trustworthy", () => {
  const plan = planReminders({
    rows: [row({ email: "Priya@Example.COM" })],
    cols: BOOKING_COLS,
    now: NOW,
    bookedEmails: new Set(["priya@example.com"]),
  });
  assert.equal(plan.candidates.length, 0, "matched despite the casing");
  assert.equal(plan.skipped.booked, 1);
});

test("a booking on somebody else's email does not gate her", () => {
  const plan = planReminders({
    rows: [row({ email: "priya@example.com" })],
    cols: BOOKING_COLS,
    now: NOW,
    bookedEmails: new Set(["someone.else@example.com"]),
  });
  assert.equal(plan.candidates.length, 1);
  assert.equal(plan.skipped.booked, 0);
});

test("the sheet's Booking Status alone is enough, for when Cal.com is unreachable", () => {
  const plan = planReminders({ rows: [row({ bookingStatus: "Booked" })], cols: BOOKING_COLS, now: NOW });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.booked, 1);
});

test("the sheet's Session Date alone is enough too — Make stamps only one of the two", () => {
  const plan = planReminders({ rows: [row({ sessionDate: "2026-08-14 17:30" })], cols: BOOKING_COLS, now: NOW });
  assert.equal(plan.candidates.length, 0, "a booked woman with an empty Booking Status still gates");
  assert.equal(plan.skipped.booked, 1);
});

test("any Booking Status value gates, not only the literal 'Booked'", () => {
  const plan = planReminders({ rows: [row({ bookingStatus: "booked " })], cols: BOOKING_COLS, now: NOW });
  assert.equal(plan.candidates.length, 0, "over-inclusive on purpose: the cheap error is a missed nudge");
});

test("an unbooked, unpaid woman is still nudged with every booking column wired", () => {
  const plan = planReminders({ rows: [row({ email: "priya@example.com" })], cols: BOOKING_COLS, now: NOW });
  assert.equal(plan.candidates.length, 1, "the gate must not swallow the whole job");
  assert.equal(plan.skipped.booked, 0);
});

test("an empty Cal.com set does not gate everyone", () => {
  const plan = planReminders({
    rows: [row({ email: "priya@example.com" })],
    cols: BOOKING_COLS,
    now: NOW,
    bookedEmails: new Set<string>(),
  });
  assert.equal(plan.candidates.length, 1, "a failed Cal fetch must not silence the sequence");
});

test("a row with no email is judged on its sheet columns, not gated by default", () => {
  const plan = planReminders({
    rows: [row({ email: "" })],
    cols: BOOKING_COLS,
    now: NOW,
    bookedEmails: new Set(["priya@example.com"]),
  });
  assert.equal(plan.candidates.length, 1, "a blank email must never collide with a booked one");
});

test("unwired booking columns leave the planner exactly as it was", () => {
  const plan = planReminders({
    rows: [row({ bookingStatus: "Booked", sessionDate: "2026-08-14 17:30" })],
    cols: COLS, // email/bookingStatus/sessionDate all absent
    now: NOW,
    bookedEmails: new Set(["priya@example.com"]),
  });
  assert.equal(plan.candidates.length, 1, "no columns configured means no evidence to read");
  assert.equal(plan.skipped.booked, 0);
});

test("paid is still checked before booked, so the skip counters stay meaningful", () => {
  const plan = planReminders({
    rows: [row({ paid: "Y", bookingStatus: "Booked" })],
    cols: BOOKING_COLS,
    now: NOW,
  });
  assert.equal(plan.skipped.paid, 1);
  assert.equal(plan.skipped.booked, 0);
});

test("booking gates her even when she is otherwise the perfect candidate", () => {
  const plan = planReminders({
    rows: [row({ ts: agoMin(90), paid: "", reminded: "", sessionDate: "2026-08-14 17:30" })],
    cols: BOOKING_COLS,
    now: NOW,
  });
  assert.equal(plan.candidates.length, 0);
});

test("a stale booking on an old row does not silence a genuine new checkout", () => {
  // Her rows are read independently: the July row carries the booking, the
  // September row is fresh unpaid intent. Cross-row booking settling would make
  // her permanently unreachable, which is the bug the paid-settle logic was
  // rewritten to avoid.
  const plan = planReminders({
    rows: [
      row({ ts: agoMin(60 * 24 * 30), sessionDate: "2026-07-14 17:30", phone: "9000000020" }),
      row({ ts: agoMin(90), phone: "9000000020" }),
    ],
    cols: BOOKING_COLS,
    now: NOW,
  });
  assert.equal(plan.candidates.length, 1, "the fresh row still earns its nudge");
  assert.equal(plan.candidates[0].ageMinutes, 90);
});

test("a lead already reminded is not reminded twice", () => {
  const plan = planReminders({
    rows: [row({ reminded: "2026-08-11T10:00:00.000Z" })],
    cols: COLS,
    now: NOW,
  });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.alreadyReminded, 1);
});

test("someone still mid-checkout is left alone", () => {
  // The floor is one minute, not five: the nudge is UTILITY now, so it can go
  // out immediately without hitting Meta's cap on a second marketing template.
  // A floor still exists so a row cannot be messaged before it is even written.
  const plan = planReminders({ rows: [row({ ts: agoMin(0.5) })], cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.tooNew, 1);
});

test("last week's abandoners are out of the window", () => {
  const plan = planReminders({ rows: [row({ ts: agoMin(60 * 24 * 7) })], cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.tooOld, 1);
});

test("a row with no usable phone is skipped rather than burning a send", () => {
  const plan = planReminders({ rows: [row({ phone: "12345" })], cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.noPhone, 1);
});

test("an unreadable timestamp is counted, not silently dropped", () => {
  const plan = planReminders({ rows: [row({ ts: "sometime tuesday" })], cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.unparseableTime, 1);
});

// ── the cap ──────────────────────────────────────────────────────────────────

test("the cap bounds a run and reaches the oldest leads first", () => {
  // Distinct phones — three different women, not one woman on three rows.
  const rows = [
    row({ ts: agoMin(60), name: "Newest", phone: "9000000001" }),
    row({ ts: agoMin(600), name: "Oldest", phone: "9000000002" }),
    row({ ts: agoMin(300), name: "Middle", phone: "9000000003" }),
  ];
  const plan = planReminders({ rows, cols: COLS, now: NOW, limit: 2 });
  assert.deepEqual(plan.candidates.map((c) => c.name), ["Oldest", "Middle"]);
  assert.equal(plan.skipped.overCap, 1);
});

// ── boundaries ───────────────────────────────────────────────────────────────

test("the window edges are inclusive at min and max", () => {
  const atMin = planReminders({ rows: [row({ ts: agoMin(5) })], cols: COLS, now: NOW });
  assert.equal(atMin.candidates.length, 1);
  const atMax = planReminders({ rows: [row({ ts: agoMin(24 * 60) })], cols: COLS, now: NOW });
  assert.equal(atMax.candidates.length, 1);
});

test("a short/ragged row array does not throw", () => {
  assert.doesNotThrow(() => planReminders({ rows: [[], ["x"], []], cols: COLS, now: NOW }));
  const plan = planReminders({ rows: [[], ["x"]], cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 0);
});

test("a missing column index (-1) is treated as empty, not as a crash", () => {
  const cols: ReminderColumns = { ...COLS, reminderSent: -1 };
  const plan = planReminders({ rows: [row({})], cols, now: NOW });
  assert.equal(plan.candidates.length, 1, "no reminder column yet == nobody reminded yet");
});

// ── one woman, one message ───────────────────────────────────────────────────
// Observed live: three rows in a row were one woman on one number. Without this she
// receives three identical reminders, and because only the sent row is stamped
// the other two stay eligible and nudge her again the next day.

test("three rows for the same phone produce ONE message", () => {
  const rows = [
    row({ ts: agoMin(475), name: "Rashmi", phone: "9000000021" }),
    row({ ts: agoMin(473), name: "Rashmi Sahu", phone: "919000000021" }),
    row({ ts: agoMin(454), name: "Rashmi Sahu", phone: "+91 90000 00021" }),
  ];
  const plan = planReminders({ rows, cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 1);
  assert.equal(plan.skipped.duplicatePhone, 2);
});

test("the row kept is her OLDEST — closest to falling out of the window", () => {
  const rows = [
    row({ ts: agoMin(200), name: "newer", phone: "9000000021" }),
    row({ ts: agoMin(853), name: "older", phone: "9000000021" }),
  ];
  const plan = planReminders({ rows, cols: COLS, now: NOW });
  assert.equal(plan.candidates[0].name, "older");
});

test("a phone already PAID on another row disqualifies her other rows", () => {
  const rows = [
    row({ ts: agoMin(90), phone: "9000000021", paid: "Y" }),
    row({ ts: agoMin(90), phone: "9000000021" }),
  ];
  const plan = planReminders({ rows, cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 0, "never ask a payer to pay again");
  assert.equal(plan.skipped.duplicatePhone, 1);
});

test("a payment settles only what came BEFORE it, not later abandonments", () => {
  // The bug this locks out: settled phones were a time-blind Set, so one payment
  // disqualified that number forever. A woman who bought a session and abandoned
  // a fresh checkout weeks later could never be reminded — and neither could the
  // owner testing on a number he had paid with once.
  const rows = [
    row({ ts: agoMin(900), phone: "9000000023", paid: "Y" }), // paid, long ago
    row({ ts: agoMin(90), phone: "9000000023" }),             // abandoned AFTER
  ];
  const plan = planReminders({ rows, cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 1, "a later abandonment is fresh unpaid intent");
  assert.equal(plan.candidates[0].phone, "9000000023");
});

test("a payment still settles an attempt made BEFORE it", () => {
  const rows = [
    row({ ts: agoMin(90), phone: "9000000023" }),              // abandoned first
    row({ ts: agoMin(60), phone: "9000000023", paid: "Y" }),   // then paid
  ];
  const plan = planReminders({ rows, cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 0, "never ask a payer to pay again");
  assert.equal(plan.skipped.duplicatePhone, 1);
});

test("a phone already reminded on one row still gets its own reminder on a genuinely different row", () => {
  // Owner decision 2026-08-18: REMINDED is per-row, not cross-row like PAID.
  // Row 1 is settled on ITS OWN stamp. Rows 2 and 3 are fresh retakes and are
  // eligible — but still collapse to ONE send between themselves, since
  // they're both unclaimed in the same batch.
  const rows = [
    row({ ts: agoMin(90), phone: "9000000021", reminded: "Y" }),
    row({ ts: agoMin(90), phone: "9000000021" }),
    row({ ts: agoMin(90), phone: "9000000021" }),
  ];
  const plan = planReminders({ rows, cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 1);
  assert.equal(plan.skipped.alreadyReminded, 1, "only row 1, via its own stamp");
  assert.equal(plan.skipped.duplicatePhone, 1, "rows 2 and 3 collapse to one send");
});

test("a genuine retake hours after her first reminder is eligible on its own", () => {
  const rows = [
    row({ ts: agoMin(60 * 6), phone: "9000000021", reminded: "Y" }), // reminded 6h ago
    row({ ts: agoMin(90), phone: "9000000021" }), // fresh retake, 90 min old
  ];
  const plan = planReminders({ rows, cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 1);
  assert.equal(plan.candidates[0].ageMinutes, 90);
});

test("different women are not collapsed together", () => {
  const rows = [
    row({ ts: agoMin(90), name: "Pinky", phone: "9000000022" }),
    row({ ts: agoMin(90), name: "Rashmi", phone: "9000000021" }),
  ];
  const plan = planReminders({ rows, cols: COLS, now: NOW });
  assert.equal(plan.candidates.length, 2);
  assert.equal(plan.skipped.duplicatePhone, 0);
});

test("the cap counts people, not rows", () => {
  const rows = [
    row({ ts: agoMin(500), name: "A", phone: "9000000001" }),
    row({ ts: agoMin(499), name: "A dup", phone: "9000000001" }),
    row({ ts: agoMin(400), name: "B", phone: "9000000002" }),
  ];
  const plan = planReminders({ rows, cols: COLS, now: NOW, limit: 2 });
  assert.deepEqual(plan.candidates.map((c) => c.name), ["A", "B"]);
  assert.equal(plan.skipped.overCap, 0, "the duplicate must not consume a slot");
});

test("phoneKey normalises every format the sheet produces", () => {
  assert.equal(phoneKey("9000000021"), "9000000021");
  assert.equal(phoneKey("919000000021"), "9000000021");
  assert.equal(phoneKey("+91 90000 00021"), "9000000021");
  assert.equal(phoneKey("9000000021.0"), "9000000021");
  assert.equal(phoneKey("12345"), "");
  assert.equal(phoneKey(""), "");
});

// ── time parsing ─────────────────────────────────────────────────────────────

test("parseSheetTime reads ISO, sheet serials and locale strings", () => {
  assert.equal(parseSheetTime("2026-08-11T12:00:00.000Z"), NOW);
  // 46245 = 2026-08-11 in Sheets' 1899-12-30 epoch.
  assert.equal(parseSheetTime("46245"), Date.UTC(2026, 7, 11));
  assert.ok(parseSheetTime("Aug 11, 2026 12:00:00") !== null);
  assert.equal(parseSheetTime(""), null);
  assert.equal(parseSheetTime("42"), null, "a bare small integer is junk, not a date");
});

test("firstNameOf takes only the first word and never returns empty", () => {
  assert.equal(firstNameOf("Priya Sharma"), "Priya");
  assert.equal(firstNameOf("  Kavya  "), "Kavya");
  assert.equal(firstNameOf(""), "there");
});

// ── booking nudge: paid but never booked ─────────────────────────────────────

import { planBookingNudges, type BookingNudgeColumns } from "./reminder-plan.ts";

const NCOLS: BookingNudgeColumns = { name: 2, phone: 3, paid: 40, paidAt: 41, bookingStatus: 17, sessionDate: 18, nudgeSent: 45 };
const agoHrs = (h: number) => new Date(NOW - h * 3600000).toISOString();

function paidRow(o: {
  name?: string;
  phone?: string;
  paid?: string;
  paidAt?: string;
  booking?: string;
  session?: string;
  nudged?: string;
}): string[] {
  const r = new Array<string>(50).fill("");
  r[NCOLS.name] = o.name ?? "Priya Sharma";
  r[NCOLS.phone] = o.phone ?? "9000000020";
  r[NCOLS.paid] = o.paid ?? "Y";
  r[NCOLS.paidAt] = o.paidAt ?? agoHrs(24);
  r[NCOLS.bookingStatus] = o.booking ?? "";
  r[NCOLS.sessionDate] = o.session ?? "";
  r[NCOLS.nudgeSent] = o.nudged ?? "";
  return r;
}

test("a payer with no booking a day later gets the booking nudge", () => {
  const plan = planBookingNudges({ rows: [paidRow({})], cols: NCOLS, now: NOW });
  assert.equal(plan.candidates.length, 1);
  assert.equal(plan.candidates[0].rowNumber, 2);
});

test("a booked woman is never nudged to book", () => {
  const plan = planBookingNudges({ rows: [paidRow({ booking: "Booked" })], cols: NCOLS, now: NOW });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.alreadyBooked, 1);
});

test("a cancelled booking also counts as handled — she needs a rebook, not a slot-picker", () => {
  const plan = planBookingNudges({ rows: [paidRow({ booking: "Cancelled" })], cols: NCOLS, now: NOW });
  assert.equal(plan.skipped.alreadyBooked, 1);
});

test("an unpaid row can never receive a booking nudge", () => {
  const plan = planBookingNudges({ rows: [paidRow({ paid: "" })], cols: NCOLS, now: NOW });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.notPaid, 1);
});

test("the nudge fires once, ever", () => {
  const plan = planBookingNudges({ rows: [paidRow({ nudged: "Y" })], cols: NCOLS, now: NOW });
  assert.equal(plan.skipped.alreadyNudged, 1);
});

test("too soon after payment is left alone — booking_confirmation just arrived", () => {
  // The floor is now ONE hour, not 20: she paid because she was ready in that
  // moment, and a nudge the next morning arrives after it has passed. Anything
  // inside the first hour is still genuinely "the confirmation just landed".
  const plan = planBookingNudges({ rows: [paidRow({ paidAt: agoMin(20) })], cols: NCOLS, now: NOW });
  assert.equal(plan.skipped.tooNew, 1);
});

test("an hour after payment she is nudged, not left until tomorrow", () => {
  const plan = planBookingNudges({ rows: [paidRow({ paidAt: agoHrs(3) })], cols: NCOLS, now: NOW });
  assert.equal(plan.candidates.length, 1, "3h old clears the 1h floor");
});

test("the two nudge stages cannot both claim the same woman on one run", () => {
  // Stage 1 caps at 24h and stage 2 opens at 72h, so a single payment can
  // never be eligible for both in the same pass — which would double-message
  // her with two different templates at once.
  const rows = [paidRow({ paidAt: agoHrs(5) })];
  const stage1 = planBookingNudges({ rows, cols: NCOLS, now: NOW, maxAgeDays: 1 });
  const stage2 = planBookingNudges({ rows, cols: NCOLS, now: NOW, minAgeHours: 72 });
  assert.equal(stage1.candidates.length, 1);
  assert.equal(stage2.candidates.length, 0);
});

test("a payment older than a week belongs to personal outreach, not automation", () => {
  const plan = planBookingNudges({ rows: [paidRow({ paidAt: agoHrs(8 * 24) })], cols: NCOLS, now: NOW });
  assert.equal(plan.skipped.tooOld, 1);
});

test("her booking on ANOTHER row settles her paid row too", () => {
  const rows = [
    paidRow({ phone: "9000000024" }),
    paidRow({ phone: "919000000024.0", paid: "", booking: "Booked" }),
  ];
  const plan = planBookingNudges({ rows, cols: NCOLS, now: NOW });
  assert.equal(plan.candidates.length, 0, "same woman, different phone formats, already booked");
  assert.equal(plan.skipped.duplicatePhone, 1);
});

test("newest payment is nudged first when the cap bites", () => {
  const rows = [
    paidRow({ name: "Old", phone: "9000000001", paidAt: agoHrs(6 * 24) }),
    paidRow({ name: "Fresh", phone: "9000000002", paidAt: agoHrs(22) }),
  ];
  const plan = planBookingNudges({ rows, cols: NCOLS, now: NOW, limit: 1 });
  assert.deepEqual(plan.candidates.map((c) => c.name), ["Fresh"]);
  assert.equal(plan.skipped.overCap, 1);
});

test("a session date alone proves she booked, even when Booking Status was never stamped", () => {
  // Live data: the Cal.com scenario missed Booking Status on women who had
  // already sat their calls. Session Date was the surviving evidence.
  const plan = planBookingNudges({ rows: [paidRow({ session: "12 Aug 2026 11:00 AM" })], cols: NCOLS, now: NOW });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.alreadyBooked, 1);
});

// ── broadcast: unpaid + unbooked + recent, once per template ─────────────────

import { planBroadcast, type BroadcastColumns } from "./reminder-plan.ts";

const BCOLS: BroadcastColumns = { timestamp: 0, name: 2, phone: 3, paid: 40, bookingStatus: 17, sessionDate: 18, stamp: 46 };

function bRow(o: { ts?: string; phone?: string; paid?: string; booking?: string; session?: string; stamp?: string }): string[] {
  const r = new Array<string>(50).fill("");
  r[BCOLS.timestamp] = o.ts ?? agoMin(60 * 20);
  r[2] = "Priya Sharma";
  r[BCOLS.phone] = o.phone ?? "9000000020";
  r[BCOLS.paid] = o.paid ?? "";
  r[BCOLS.bookingStatus] = o.booking ?? "";
  r[BCOLS.sessionDate] = o.session ?? "";
  r[BCOLS.stamp] = o.stamp ?? "";
  return r;
}

test("an unpaid unbooked recent lead is broadcast to", () => {
  const plan = planBroadcast({ rows: [bRow({})], cols: BCOLS, now: NOW });
  assert.equal(plan.candidates.length, 1);
});

test("paid, booked and already-sent leads are all excluded", () => {
  const rows = [
    bRow({ phone: "9000000001", paid: "Y" }),
    bRow({ phone: "9000000002", booking: "Booked" }),
    bRow({ phone: "9000000003", session: "12 Aug 4 PM" }),
    bRow({ phone: "9000000004", stamp: "2026-08-13T00:00:00Z" }),
  ];
  const plan = planBroadcast({ rows, cols: BCOLS, now: NOW });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.paid, 1);
  assert.equal(plan.skipped.booked, 2);
  assert.equal(plan.skipped.alreadySent, 1);
});

test("a lead older than the window is left out", () => {
  const plan = planBroadcast({ rows: [bRow({ ts: agoMin(60 * 24 * 9) })], cols: BCOLS, now: NOW });
  assert.equal(plan.skipped.tooOld, 1);
});

test("a missing stamp column (-1) means nobody is 'already sent'", () => {
  const cols = { ...BCOLS, stamp: -1 };
  const plan = planBroadcast({ rows: [bRow({})], cols, now: NOW });
  assert.equal(plan.candidates.length, 1);
});

test("her paid row on another line settles her unpaid duplicate", () => {
  const rows = [bRow({ phone: "9000000024" }), bRow({ phone: "919000000024.0", paid: "Y" })];
  const plan = planBroadcast({ rows, cols: BCOLS, now: NOW });
  assert.equal(plan.candidates.length, 0);
});

test("minAgeHours holds back leads messaged earlier today", () => {
  const rows = [
    bRow({ phone: "9000000010", ts: agoMin(60 * 5) }),   // 5h — got today's cron
    bRow({ phone: "9000000011", ts: agoMin(60 * 21) }),  // 21h — got today's cron
    bRow({ phone: "9000000012", ts: agoMin(60 * 27) }),  // 27h — had nothing
    bRow({ phone: "9000000013", ts: agoMin(60 * 72) }),  // 3d — had nothing
  ];
  const plan = planBroadcast({ rows, cols: BCOLS, now: NOW, minAgeHours: 24 });
  assert.equal(plan.candidates.length, 2, "only leads older than 24h");
  assert.equal(plan.skipped.tooNew, 2);
});

test("minAgeHours defaults to 0 so a plain broadcast reaches everyone", () => {
  const plan = planBroadcast({ rows: [bRow({ ts: agoMin(30) })], cols: BCOLS, now: NOW });
  assert.equal(plan.candidates.length, 1);
  assert.equal(plan.skipped.tooNew, 0);
});

// ── call reminders ───────────────────────────────────────────────────────────
// These fire relative to a FUTURE anchor, so the failure mode that matters is
// firing late: "your call starts in one hour" arriving after the call is worse
// than never sending it.

const CRCOLS: CallReminderColumns = { name: 2, phone: 3, sessionDate: 18, sessionTime: 19, bookingStatus: 17, reminderSent: 46 };

function callRow(o: { session?: string; time?: string; phone?: string; status?: string; sent?: string }): string[] {
  const r = new Array<string>(50).fill("");
  r[CRCOLS.name] = "Priya Sharma";
  r[CRCOLS.phone] = o.phone ?? "9000000020";
  r[CRCOLS.sessionDate] = o.session ?? "";
  r[CRCOLS.sessionTime] = o.time ?? "";
  r[CRCOLS.bookingStatus] = o.status ?? "Booked";
  r[CRCOLS.reminderSent] = o.sent ?? "";
  return r;
}
const inHrs = (h: number) => new Date(NOW + h * 3600000).toISOString();

/**
 * Cal.com confirming every row's slot under her phone: the state a healthy
 * booking is in. The timing tests in this section are about the sheet's
 * clock, not about Cal.com, so they run through planConfirmed. The Cal.com
 * gate itself has its own tests further down, which call planCallReminders.
 */
function calConfirming(rows: string[][], cols: CallReminderColumns = CRCOLS): CallReminderCalGate {
  const activeStarts = new Map<string, number[]>();
  for (const r of rows) {
    const at = sessionInstant(r[cols.sessionDate], r[cols.sessionTime]);
    const key = phoneKey(r[cols.phone]);
    if (at !== null && key) activeStarts.set(key, [...(activeStarts.get(key) ?? []), at]);
  }
  return { activeStarts, cancelled: new Set() };
}
const planConfirmed = (o: Omit<Parameters<typeof planCallReminders>[0], "cal">) =>
  planCallReminders({ ...o, cal: calConfirming(o.rows, o.cols) });

test("a call 23 hours out gets the 24h reminder", () => {
  const plan = planConfirmed({
    rows: [callRow({ session: inHrs(23) })], cols: CRCOLS, now: NOW, withinHours: 24, notWithinHours: 2,
  });
  assert.equal(plan.candidates.length, 1);
});

test("a call three days out is not reminded yet", () => {
  const plan = planConfirmed({
    rows: [callRow({ session: inHrs(72) })], cols: CRCOLS, now: NOW, withinHours: 24, notWithinHours: 2,
  });
  assert.equal(plan.skipped.notYetDue, 1);
});

test("a reminder never fires late — a call already past is skipped, not sent", () => {
  const plan = planConfirmed({
    rows: [callRow({ session: inHrs(-1) })], cols: CRCOLS, now: NOW, withinHours: 24, notWithinHours: 0,
  });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.tooLate, 1);
});

test("the 24h stage cannot fire minutes before the call", () => {
  const plan = planConfirmed({
    rows: [callRow({ session: inHrs(0.5) })], cols: CRCOLS, now: NOW, withinHours: 24, notWithinHours: 2,
  });
  assert.equal(plan.skipped.tooLate, 1, "inside the 1h stage's territory, not the 24h stage's");
});

test("a cancelled booking is never reminded", () => {
  const plan = planConfirmed({
    rows: [callRow({ session: inHrs(5), status: "Cancelled" })], cols: CRCOLS, now: NOW, withinHours: 24, notWithinHours: 2,
  });
  assert.equal(plan.skipped.cancelled, 1);
});

test("an unreadable session date is counted, never guessed at", () => {
  const plan = planConfirmed({
    rows: [callRow({ session: "sometime thursday" })], cols: CRCOLS, now: NOW, withinHours: 24, notWithinHours: 2,
  });
  assert.equal(plan.skipped.unparseableTime, 1);
});

test("each stage stamps its own column, so 24h and 1h never suppress each other", () => {
  const rows = [callRow({ session: inHrs(0.5), sent: "" })];
  const oneHour = planConfirmed({ rows, cols: CRCOLS, now: NOW, withinHours: 1, notWithinHours: 0 });
  assert.equal(oneHour.candidates.length, 1, "the 1h stage still fires for a call 30 min out");
});


// ── the 04:30 bug ────────────────────────────────────────────────────────────
//
// Both of the live sheet's Session Date formats were being handed to
// Date.parse on a UTC runtime. "Saturday, 26 September 2026" became midnight
// UTC, so "starts in one hour" went out at 05:30 IST; "30 Sep 2026 9:00 PM"
// became 21:00 UTC, five and a half hours after the real slot. Rows booked on
// the day of the call fell outside the window and were never reminded at all.
//
// Every instant below is built with Date.UTC, so these pass wherever they run.

const IST = (y: number, m: number, d: number, h: number, min = 0) =>
  Date.UTC(y, m, d, h, min) - ((5 * 60 + 30) * 60000);

test("a date-only row takes its time from the time column, as IST", () => {
  // 12:00 IST on 26-Sep. At 11:15 IST the 1h stage is due; at 05:30 — where
  // the old code fired — it is 6h30 away and must not be.
  const row = [callRow({ session: "Saturday, 26 September 2026", time: "12:00" })];
  const due = planConfirmed({
    rows: row, cols: CRCOLS, now: IST(2026, 8, 26, 11, 15), withinHours: 1, notWithinHours: 0,
  });
  assert.equal(due.candidates.length, 1, "due 45 minutes before the slot");
  assert.equal(
    new Date(due.candidates[0].sessionAt).toISOString(),
    new Date(IST(2026, 8, 26, 12, 0)).toISOString(),
    "the instant is 12:00 IST, not midnight",
  );

  const old = planConfirmed({
    rows: row, cols: CRCOLS, now: IST(2026, 8, 26, 5, 30), withinHours: 1, notWithinHours: 0,
  });
  assert.equal(old.candidates.length, 0, "04:30 to 05:30 IST is not one hour before noon");
  assert.equal(old.skipped.notYetDue, 1);
});

test("a date string that already carries a time is still read as IST", () => {
  // "30 Sep 2026 9:00 PM" parsed as UTC put the reminder after the real call.
  const row = [callRow({ session: "30 Sep 2026 9:00 PM", time: "21:00" })];
  const plan = planConfirmed({
    rows: row, cols: CRCOLS, now: IST(2026, 8, 30, 20, 15), withinHours: 1, notWithinHours: 0,
  });
  assert.equal(plan.candidates.length, 1);
  assert.equal(
    new Date(plan.candidates[0].sessionAt).toISOString(),
    new Date(IST(2026, 8, 30, 21, 0)).toISOString(),
  );
});

test("the time column wins when the two cells disagree", () => {
  // The sheet has two writers. The dedicated column is the one Cal.com fills.
  const plan = planConfirmed({
    rows: [callRow({ session: "30 Sep 2026 9:00 AM", time: "21:00" })],
    cols: CRCOLS, now: IST(2026, 8, 30, 20, 15), withinHours: 1, notWithinHours: 0,
  });
  assert.equal(plan.candidates.length, 1, "21:00 from the column, not 9 AM from the string");
});

test("a booking made the same morning still gets its reminders", () => {
  // The old code measured from midnight, so a call booked at 10 AM for 9 PM
  // was already 'tooLate' for both stages. Priya and Neha were never reminded.
  const row = [callRow({ session: "Tuesday, 29 September 2026", time: "21:00" })];
  const bookedAt = IST(2026, 8, 29, 10, 0);
  assert.equal(
    planConfirmed({ rows: row, cols: CRCOLS, now: bookedAt, withinHours: 24, notWithinHours: 2 })
      .candidates.length, 1, "the 24h stage covers a same-day booking");
  assert.equal(
    planConfirmed({ rows: row, cols: CRCOLS, now: IST(2026, 8, 29, 20, 30), withinHours: 1, notWithinHours: 0 })
      .candidates.length, 1, "and the 1h stage fires half an hour before");
});

test("a date with no time at all is skipped, and counted apart from a bad date", () => {
  const noTime = planConfirmed({
    rows: [callRow({ session: "Saturday, 26 September 2026", time: "" })],
    cols: CRCOLS, now: IST(2026, 8, 26, 11, 15), withinHours: 24, notWithinHours: 2,
  });
  assert.equal(noTime.candidates.length, 0, "never guess an hour");
  assert.equal(noTime.skipped.noTime, 1);
  assert.equal(noTime.skipped.unparseableTime, 0, "the date was readable; only the time was missing");

  const badDate = planConfirmed({
    rows: [callRow({ session: "sometime thursday", time: "12:00" })],
    cols: CRCOLS, now: NOW, withinHours: 24, notWithinHours: 2,
  });
  assert.equal(badDate.skipped.unparseableTime, 1);
  assert.equal(badDate.skipped.noTime, 0);
});

test("a value carrying its own zone is passed through untouched", () => {
  const plan = planConfirmed({
    rows: [callRow({ session: inHrs(23) })], cols: CRCOLS, now: NOW, withinHours: 24, notWithinHours: 2,
  });
  assert.equal(plan.candidates.length, 1, "an ISO instant needs no time column");
});

test("istCalendarDate and istMinutesOfDay read every live format", () => {
  assert.deepEqual(istCalendarDate("Saturday, 26 September 2026"), { y: 2026, m: 8, d: 26 });
  assert.deepEqual(istCalendarDate("30 Sep 2026 9:00 PM"), { y: 2026, m: 8, d: 30 });
  assert.deepEqual(istCalendarDate("Monday, 12 October 2026"), { y: 2026, m: 9, d: 12 });
  assert.deepEqual(istCalendarDate("2026-10-01T15:30:00Z"), { y: 2026, m: 9, d: 1 });
  assert.equal(istCalendarDate("sometime thursday"), null);

  assert.equal(istMinutesOfDay("21:00"), 21 * 60);
  assert.equal(istMinutesOfDay("09:00"), 9 * 60);
  assert.equal(istMinutesOfDay("9:00 PM"), 21 * 60);
  assert.equal(istMinutesOfDay("12:00 AM"), 0);
  assert.equal(istMinutesOfDay("12:30 PM"), 12 * 60 + 30);
  assert.equal(istMinutesOfDay(""), null);
  assert.equal(istMinutesOfDay("evening"), null);
});

// ── the Cal.com gate on the call reminders ──────────────────────────────────
//
// Make is retired and /api/cal-webhook does not record cancels or reschedules
// yet, so the sheet's Session Date outlives both. A reminder goes out only for
// a slot Cal.com itself still has live; everything else is held and counted.
// Fake identities only.

const EMAIL_COL = 4;
const GCOLS: CallReminderColumns = { ...CRCOLS, email: EMAIL_COL };
const TEST_PHONE = "9000000031";
const TEST_EMAIL = "test.priya@example.com";
const at = (h: number) => NOW + h * 3600000;

function gateRow(o: { at: number; phone?: string; email?: string }): string[] {
  const r = new Array<string>(50).fill("");
  r[GCOLS.name] = "Test Priya";
  r[GCOLS.phone] = o.phone ?? TEST_PHONE;
  r[EMAIL_COL] = o.email ?? "";
  r[GCOLS.sessionDate] = new Date(o.at).toISOString();
  r[GCOLS.bookingStatus] = "Booked";
  return r;
}

function gate(o: { live?: [string, number][]; cancelled?: string[] } = {}): CallReminderCalGate {
  const activeStarts = new Map<string, number[]>();
  for (const [key, start] of o.live ?? []) activeStarts.set(key, [...(activeStarts.get(key) ?? []), start]);
  return { activeStarts, cancelled: new Set(o.cancelled ?? []) };
}

const STAGE_24H = { cols: GCOLS, now: NOW, withinHours: 24, notWithinHours: 2 };
const STAGE_1H = { cols: GCOLS, now: NOW, withinHours: 1, notWithinHours: 0 };

test("a woman who cancelled in Cal.com gets no call reminder, though the sheet still shows her slot", () => {
  const cancelled = gate({ cancelled: [TEST_PHONE] });
  const h24 = planCallReminders({ rows: [gateRow({ at: at(5) })], ...STAGE_24H, cal: cancelled });
  assert.equal(h24.candidates.length, 0);
  assert.equal(h24.skipped.calCancelled, 1);

  const h1 = planCallReminders({ rows: [gateRow({ at: at(0.5) })], ...STAGE_1H, cal: cancelled });
  assert.equal(h1.candidates.length, 0);
  assert.equal(h1.skipped.calCancelled, 1);

  // Found by email when the phone she gave Cal.com differs from the quiz one.
  const byEmail = planCallReminders({
    rows: [gateRow({ at: at(5), phone: "9000000032", email: TEST_EMAIL })],
    ...STAGE_24H,
    cal: gate({ cancelled: [TEST_EMAIL] }),
  });
  assert.equal(byEmail.candidates.length, 0);
  assert.equal(byEmail.skipped.calCancelled, 1);
});

test("a woman whose Cal.com booking is live at the sheet's slot is still reminded, found by phone or email", () => {
  const byPhone = planCallReminders({
    rows: [gateRow({ at: at(5), phone: "+91 90000 00031" })],
    ...STAGE_24H,
    cal: gate({ live: [[TEST_PHONE, at(5)]] }),
  });
  assert.equal(byPhone.candidates.length, 1, "the sheet's +91 formatting still matches Cal.com's number");
  assert.equal(byPhone.candidates[0].sessionAt, at(5));

  const byEmail = planCallReminders({
    rows: [gateRow({ at: at(5), phone: "9000000033", email: "Test.Priya@Example.com" })],
    ...STAGE_24H,
    cal: gate({ live: [[TEST_EMAIL, at(5)]] }),
  });
  assert.equal(byEmail.candidates.length, 1, "email matches regardless of case");

  const h1 = planCallReminders({
    rows: [gateRow({ at: at(0.5) })],
    ...STAGE_1H,
    cal: gate({ live: [[TEST_PHONE, at(0.5)]] }),
  });
  assert.equal(h1.candidates.length, 1, "and the 1h stage fires the same way");
});

test("when Cal.com cannot be read, no call reminder goes out at all, and each held one is counted", () => {
  const rows = [gateRow({ at: at(5) }), gateRow({ at: at(0.5), phone: "9000000032" })];
  const h24 = planCallReminders({ rows, ...STAGE_24H, cal: null });
  const h1 = planCallReminders({ rows, ...STAGE_1H, cal: null });
  assert.equal(h24.candidates.length, 0);
  assert.equal(h1.candidates.length, 0);
  assert.equal(h24.skipped.calUnavailable, 1, "the row due in 5h, held");
  assert.equal(h1.skipped.calUnavailable, 1, "the row due in 30 min, held");
});

test("the gate is closed whenever Cal.com's answer cannot be trusted", () => {
  const healthy = {
    state: {
      activeStarts: new Map([[TEST_PHONE, [at(5)]]]),
      cancelled: new Set([TEST_EMAIL]),
      cancelledPhones: new Set(["9000000032"]),
    },
    status: { source: "v2", error: "" },
  };
  const open = callReminderGateFrom(healthy);
  assert.ok(open, "a clean v2 read opens the gate");
  assert.ok(open.cancelled.has(TEST_EMAIL), "cancelled emails are carried");
  assert.ok(open.cancelled.has("9000000032"), "cancelled phones are carried");
  assert.equal(open.activeStarts.get(TEST_PHONE)?.[0], at(5));

  assert.equal(callReminderGateFrom(null), null, "the fetch threw");
  assert.equal(callReminderGateFrom(undefined), null);
  assert.equal(
    callReminderGateFrom({ ...healthy, status: { source: "none", error: "CAL_API_KEY not set" } }),
    null,
    "no API answered, or the key is unset",
  );
  assert.equal(
    callReminderGateFrom({ ...healthy, status: { source: "v2", error: "bookings found but no meeting URL/email extracted" } }),
    null,
    "a read that came back with an error",
  );
});

test("a rescheduled call is held while the sheet still shows the old slot", () => {
  // She moved her 5h-away call to tomorrow. Cal.com cancels the old booking
  // and the new one is live; fetchCalBookingState drops her from the
  // cancelled set because she is live again, so the gate sees only the new
  // start. The sheet's old slot must not be announced.
  const moved = gate({ live: [[TEST_PHONE, at(29)]] });
  const h24 = planCallReminders({ rows: [gateRow({ at: at(5) })], ...STAGE_24H, cal: moved });
  assert.equal(h24.candidates.length, 0, "never name the wrong time");
  assert.equal(h24.skipped.calRescheduled, 1);

  const h1 = planCallReminders({ rows: [gateRow({ at: at(0.5) })], ...STAGE_1H, cal: gate({ live: [[TEST_PHONE, at(48)]] }) });
  assert.equal(h1.skipped.calRescheduled, 1);

  // Moved by half an hour is still moved; a minute of drift is the same slot.
  const halfHour = planCallReminders({
    rows: [gateRow({ at: at(5) })], ...STAGE_24H, cal: gate({ live: [[TEST_PHONE, at(5) + 30 * 60000]] }),
  });
  assert.equal(halfHour.skipped.calRescheduled, 1);
  const drift = planCallReminders({
    rows: [gateRow({ at: at(5) })], ...STAGE_24H, cal: gate({ live: [[TEST_PHONE, at(5) + 60000]] }),
  });
  assert.equal(drift.candidates.length, 1);
  assert.ok(CAL_SAME_SLOT_TOLERANCE_MS < 15 * 60000, "tighter than any Cal.com slot interval");

  // Once the sheet shows the new slot, the reminder for it goes out.
  const caughtUp = planCallReminders({ rows: [gateRow({ at: at(20) })], ...STAGE_24H, cal: gate({ live: [[TEST_PHONE, at(20)]] }) });
  assert.equal(caughtUp.candidates.length, 1);
});

test("she cancelled and booked again: reminded for the live booking only", () => {
  // Her phone in BOTH sets, as the raw Cal.com pages hold it. The live booking
  // at the sheet's slot outranks the old cancellation.
  const both = gate({ live: [[TEST_PHONE, at(6)]], cancelled: [TEST_PHONE] });
  const one = planCallReminders({ rows: [gateRow({ at: at(6) })], ...STAGE_24H, cal: both });
  assert.equal(one.candidates.length, 1);
  assert.equal(one.candidates[0].sessionAt, at(6));

  // Two rows for her: the old (cancelled) slot and the new one. Only the new
  // row is reminded, and it is not lost to the duplicate-phone rule.
  const twoRows = planCallReminders({
    rows: [gateRow({ at: at(4) }), gateRow({ at: at(6) })],
    ...STAGE_24H,
    cal: both,
  });
  assert.equal(twoRows.candidates.length, 1);
  assert.equal(twoRows.candidates[0].rowNumber, 3, "the second data row, the live slot");
  assert.equal(twoRows.skipped.calRescheduled, 1, "the old slot is held");
  assert.equal(twoRows.skipped.duplicatePhone, 0);
});

test("a call Cal.com has no live booking for is held, not guessed at", () => {
  const plan = planCallReminders({ rows: [gateRow({ at: at(5), email: TEST_EMAIL })], ...STAGE_24H, cal: gate() });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.calNoBooking, 1);

  // An Email cell that is not an email is never used as a key.
  const junk = planCallReminders({
    rows: [gateRow({ at: at(5), phone: "9000000035", email: TEST_PHONE })],
    ...STAGE_24H,
    cal: gate({ live: [[TEST_PHONE, at(5)]] }),
  });
  assert.equal(junk.skipped.calNoBooking, 1);
});

test("calBookingPhoneKeys reads the booker's phone from every field Cal.com uses, never a guest's", () => {
  assert.deepEqual(
    calBookingPhoneKeys({ attendees: [{ phoneNumber: "+919000000031" }, { phoneNumber: "+919000000039" }] }),
    [TEST_PHONE],
    "attendees[0] only",
  );
  assert.deepEqual(calBookingPhoneKeys({ bookingFieldsResponses: { attendeePhoneNumber: "+91 90000 00031" } }), [TEST_PHONE]);
  assert.deepEqual(calBookingPhoneKeys({ responses: { attendeePhoneNumber: { value: "+919000000031" } } }), [TEST_PHONE]);
  assert.deepEqual(
    calBookingPhoneKeys({ attendees: [{ phoneNumber: "+919000000031" }], responses: { attendeePhoneNumber: "+919000000031", phone: "9000000032" } }),
    [TEST_PHONE, "9000000032"],
    "every distinct number, each once",
  );
  assert.deepEqual(calBookingPhoneKeys({}), []);
  assert.deepEqual(calBookingPhoneKeys({ responses: { attendeePhoneNumber: "12345" } }), [], "too short to be a number");
});

// ── one booking on two rows (3-Dec-2026) ────────────────────────────────────
// Two BOOKING_CREATED deliveries can each append a row for one booking. The
// reminder goes from one row and stamps only that one; the twin must not be
// reminded again on the next run.

test("a call already reminded from its twin row is not reminded again", () => {
  const rows = [callRow({ session: inHrs(23), sent: "Y" }), callRow({ session: inHrs(23) })];
  const plan = planConfirmed({ rows, cols: CRCOLS, now: NOW, withinHours: 24, notWithinHours: 2 });
  assert.equal(plan.candidates.length, 0);
  assert.equal(plan.skipped.alreadySent, 2);
});

test("the twin rule matches the number however the sheet wrote it", () => {
  const rows = [callRow({ session: inHrs(23), sent: "Y", phone: "919000000020.0" }), callRow({ session: inHrs(23), phone: "9000000020" })];
  const plan = planConfirmed({ rows, cols: CRCOLS, now: NOW, withinHours: 24, notWithinHours: 2 });
  assert.equal(plan.candidates.length, 0);
});

test("a NEW slot for the same woman is still reminded", () => {
  const rows = [callRow({ session: inHrs(-48), sent: "Y" }), callRow({ session: inHrs(23) })];
  const plan = planConfirmed({ rows, cols: CRCOLS, now: NOW, withinHours: 24, notWithinHours: 2 });
  assert.equal(plan.candidates.length, 1);
});

test("another woman at the same time is still reminded", () => {
  const rows = [callRow({ session: inHrs(23), sent: "Y" }), callRow({ session: inHrs(23), phone: "9000000025" })];
  const plan = planConfirmed({ rows, cols: CRCOLS, now: NOW, withinHours: 24, notWithinHours: 2 });
  assert.equal(plan.candidates.length, 1);
});

// ── the free nudges inside her open window (12-Dec-2026) ────────────────────
// Window open: the template's own words as free-form text, mirrored to her
// inbox. Meta refusing the text as outside the window: the template, unless
// she is held for #131049. Window shut: the template, as before.

import {
  freeNudgeText,
  sendFreeNudge,
  FREE_NUDGE_MIRROR_PREFIX,
  FREE_NUDGE_TEXT,
  type SendOutcome,
} from "./reminder-plan.ts";

const NUDGE1 = "free_booking_nudge_v2";
const NUDGE3 = "free_booking_nudge_day3_v2";
const HER_ID = "dq_test_1";
const HER_PAGE = `https://www.swapnilumbarkarfitness.in/decode/quiz?leadId=${HER_ID}`;

function nudgeFakes(text: SendOutcome, template: SendOutcome = { sent: true, messageId: "wamid.T" }, budget = 1) {
  const calls: string[] = [];
  const mirrored: string[] = [];
  let left = budget;
  return {
    calls,
    mirrored,
    deps: {
      sendText: async (phone: string, body: string) => { calls.push(`text ${phone} ${body.slice(0, 12)}`); return text; },
      sendTemplate: async (phone: string, name: string, params: string[]) => { calls.push(`template ${phone} ${name} ${params.join("|")}`); return template; },
      mirror: async (_phone: string, body: string) => { mirrored.push(body); },
      takeSend: () => left-- > 0,
    },
  };
}

test("each nudge's text is its template's words, her first name, then the page its button opens", () => {
  const t = freeNudgeText(NUDGE1, "Test Lead", HER_ID);
  assert.ok(t.startsWith("Hi Test, you finished the thyroid quiz"));
  assert.ok(t.endsWith(`\n\n${HER_PAGE}`));
  assert.ok(!t.includes("{{"));
  assert.ok(freeNudgeText(NUDGE3, "Test Lead", HER_ID).startsWith("Hi Test, many women ask me"));
  assert.equal(freeNudgeText("some_other_template", "Test Lead", HER_ID), "", "no text for a template it does not know");
  assert.deepEqual(Object.keys(FREE_NUDGE_TEXT).sort(), [NUDGE3, NUDGE1].sort());
  for (const body of Object.values(FREE_NUDGE_TEXT)) {
    assert.ok(!/\b(cure|reverse|heal)\b/i.test(body), "no banned words");
    assert.ok(!/30,?000/.test(body), "no price");
  }
});

test("window open: the text goes, is mirrored, and no template is sent", async () => {
  const f = nudgeFakes({ sent: true, messageId: "wamid.X" });
  const r = await sendFreeNudge({ phone: "919000000041", name: "Test Lead", template: NUDGE1, leadId: HER_ID, channel: "text", capped: true }, f.deps);
  assert.equal(r.via, "text");
  assert.equal(r.result.sent, true);
  assert.equal(r.mirrored, true);
  assert.deepEqual(f.calls, ["text 919000000041 Hi Test, you"]);
  assert.ok(f.mirrored[0].startsWith(FREE_NUDGE_MIRROR_PREFIX + "Hi Test"));
  assert.ok(f.mirrored[0].endsWith(HER_PAGE), "her inbox shows the link she got");
});

test("text refused as outside the window: the template, from the run's budget", async () => {
  const f = nudgeFakes({ sent: false, error: "(#131047) Re-engagement message" });
  const r = await sendFreeNudge({ phone: "919000000041", name: "Test Lead", template: NUDGE3, leadId: HER_ID, channel: "text", capped: false }, f.deps);
  assert.equal(r.via, "template");
  assert.equal(r.result.sent, true);
  assert.deepEqual(f.calls.at(-1), `template 919000000041 ${NUDGE3} Test`);
  assert.deepEqual(f.mirrored, [], "a template mirrors itself");
});

test("text refused as outside the window and she is held: nothing more this run", async () => {
  const f = nudgeFakes({ sent: false, error: "Her 24-hour reply window has closed" });
  const r = await sendFreeNudge({ phone: "919000000041", name: "Test Lead", template: NUDGE1, leadId: HER_ID, channel: "text", capped: true }, f.deps);
  assert.equal(r.via, "none");
  assert.equal(r.held, true);
  assert.equal(f.calls.length, 1, "only the text was tried");
});

test("text refused as outside the window with no budget left: nothing more this run", async () => {
  const f = nudgeFakes({ sent: false, error: "131047" }, undefined, 0);
  const r = await sendFreeNudge({ phone: "919000000041", name: "Test Lead", template: NUDGE1, leadId: HER_ID, channel: "text", capped: false }, f.deps);
  assert.equal(r.via, "none");
  assert.equal(r.held, false);
  assert.equal(f.calls.length, 1);
});

test("any other text failure is not retried as a template", async () => {
  const f = nudgeFakes({ sent: false, error: "network down" });
  const r = await sendFreeNudge({ phone: "919000000041", name: "Test Lead", template: NUDGE1, leadId: HER_ID, channel: "text", capped: false }, f.deps);
  assert.equal(r.via, "text");
  assert.equal(r.result.sent, false);
  assert.equal(f.calls.length, 1);
});

test("window shut: the template as before, and no text is tried", async () => {
  const f = nudgeFakes({ sent: true });
  const r = await sendFreeNudge({ phone: "919000000041", name: "Test Lead", template: NUDGE1, leadId: HER_ID, channel: "template", capped: false }, f.deps);
  assert.equal(r.via, "template");
  assert.deepEqual(f.calls, [`template 919000000041 ${NUDGE1} Test`]);
});

test("a sender that throws is a failed send, never a thrown run", async () => {
  const f = nudgeFakes({ sent: true });
  const r = await sendFreeNudge(
    { phone: "919000000041", name: "Test Lead", template: NUDGE1, leadId: HER_ID, channel: "text", capped: false },
    { ...f.deps, sendText: async () => { throw new Error("boom"); } },
  );
  assert.equal(r.result.sent, false);
  assert.equal(r.result.error, "boom");
});
