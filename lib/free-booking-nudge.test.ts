/**
 * The free-funnel booking nudge, scenario by scenario.
 *
 * This job messages women who never booked, so every one of its mistakes is a
 * message to the wrong person: a woman who already has a call in the diary, a
 * woman who paid, or the same woman twice. Each of those is a separate test
 * below, because each has its own way of going wrong on real sheet data.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  planFreeBookingNudges,
  freeNudgeCalGateFrom,
  collectRecentBookingPhones,
  recentPhonesFromWindow,
  FREE_NUDGE_RECENT_BOOKING_DAYS,
  type FreeNudgeCalGate,
  FREE_NUDGE_STAGE1_MIN_HOURS,
  FREE_NUDGE_STAGE1_MAX_DAYS,
  FREE_NUDGE_STAGE2_MIN_HOURS,
  FREE_NUDGE_MAX_AGE_DAYS,
  FREE_NUDGE_STAGE1,
  FREE_NUDGE_STAGE2,
  isWithinSendingHoursIST,
  type FreeBookingNudgeColumns,
} from "./reminder-plan.ts";
import { EXPLORING_ANSWER, ROUTE_B_EXPLORING, gateOutcome } from "./decode-gate.ts";

const COLS: FreeBookingNudgeColumns = {
  name: 0, phone: 1, createdAt: 2, paid: 3, bookingStatus: 4, sessionDate: 5, email: 6, nudgeSent: 7,
  gateOutcome: 8,
};

const NOW = Date.parse("2026-09-24T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString();

type RowOpts = {
  name?: string; phone?: string; age?: number;
  paid?: string; bookingStatus?: string; sessionDate?: string; nudged?: string;
  createdAt?: string; email?: string;
  /** "Gate Outcome": "eligible", "nurture_timing", "nurture_money", or "" for a legacy row. */
  gate?: string;
};
function row(o: RowOpts = {}): string[] {
  return [
    o.name ?? "Priya Sharma",
    o.phone ?? "9876543210",
    o.createdAt ?? hoursAgo(o.age ?? 24),
    o.paid ?? "",
    o.bookingStatus ?? "",
    o.sessionDate ?? "",
    o.email ?? "",
    o.nudged ?? "",
    o.gate ?? "",
  ];
}
// Cal.com read in full, nobody booked: the gate is open and changes nothing.
const OPEN: FreeNudgeCalGate = { bookedPhones: new Set() };
const plan = (rows: string[][], over: Partial<Parameters<typeof planFreeBookingNudges>[0]> = {}) =>
  planFreeBookingNudges({ rows, cols: COLS, now: NOW, cal: OPEN, ...over });
const bookedBy = (...phones: string[]): FreeNudgeCalGate => ({ bookedPhones: new Set(phones) });

test("a woman who took the quiz yesterday and never booked is nudged", () => {
  const p = plan([row({ age: 24 })]);
  assert.equal(p.candidates.length, 1);
  assert.equal(p.candidates[0].phone, "9876543210");
  assert.equal(p.candidates[0].rowNumber, 2, "row 1 is the header");
});

test("she is left alone until the next day", () => {
  const p = plan([row({ age: FREE_NUDGE_STAGE1_MIN_HOURS - 1 })]);
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.tooNew, 1);
});

test("stage 1 lets go after its window rather than chasing forever", () => {
  const p = plan([row({ age: FREE_NUDGE_STAGE1_MAX_DAYS * 24 + 1 })]);
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.tooOld, 1);
});

test("a booking recorded in EITHER column stops the nudge", () => {
  for (const booked of [{ bookingStatus: "Booked" }, { sessionDate: "2026-09-28T15:30:00Z" }]) {
    const p = plan([row(booked)]);
    assert.equal(p.candidates.length, 0, JSON.stringify(booked));
    assert.equal(p.skipped.alreadyBooked, 1);
  }
});

test("a CANCELLED booking is still a booking, and never gets this message", () => {
  // She cancelled deliberately. "Your slot is still open" would be the wrong
  // sentence, and it is the booking pipeline's job to re-engage her, not this
  // one's.
  const p = plan([row({ bookingStatus: "Cancelled" })]);
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.alreadyBooked, 1);
});

test("a woman who paid is never told the call is free", () => {
  const p = plan([row({ paid: "Y" })]);
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.paid, 1);
});

test("the same stage never fires twice", () => {
  const p = plan([row({ nudged: "Y" })]);
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.alreadyNudged, 1);
});

test("a row without a usable phone number is skipped, not guessed at", () => {
  for (const phone of ["", "12345", "not a number"]) {
    const p = plan([row({ phone })]);
    assert.equal(p.candidates.length, 0, phone);
    assert.equal(p.skipped.noPhone, 1);
  }
});

test("a trailing .0 from Sheets does not break the phone", () => {
  const p = plan([row({ phone: "9876543210.0" })]);
  assert.equal(p.candidates.length, 1);
  assert.equal(p.candidates[0].phone, "9876543210");
});

test("a timestamp we cannot read is counted, never treated as due", () => {
  const p = plan([row({ createdAt: "sometime last week" })]);
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.unparseableTime, 1);
});

test("she retook the quiz and booked on the newer row — neither row is nudged", () => {
  // The killer case. Her booking lives on row 3; row 2 looks unbooked on its
  // own and would otherwise earn a "your slot is still open" message hours
  // after she picked one.
  const p = plan([
    row({ age: 30 }),
    row({ age: 24, bookingStatus: "Booked" }),
  ]);
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.duplicatePhone + p.skipped.alreadyBooked, 2);
});

test("she retook the quiz and booked nothing — she still hears from us once", () => {
  const p = plan([row({ age: 30 }), row({ age: 24 })]);
  assert.equal(p.candidates.length, 1, "one woman, one message");
  assert.equal(p.skipped.duplicatePhone, 1);
});

test("a paid row elsewhere settles her other rows too", () => {
  const p = plan([row({ age: 30 }), row({ age: 24, paid: "Y" })]);
  assert.equal(p.candidates.length, 0);
});

test("freshest quiz first, so the warmest lead is inside the cap", () => {
  const p = plan([
    row({ phone: "9000000001", age: 70 }),
    row({ phone: "9000000002", age: 22 }),
    row({ phone: "9000000003", age: 46 }),
  ]);
  assert.deepEqual(p.candidates.map((c) => c.phone), ["9000000002", "9000000003", "9000000001"]);
});

test("the cap holds and the overflow is reported rather than dropped silently", () => {
  const rows = Array.from({ length: 5 }, (_, i) =>
    row({ phone: `90000000${String(i).padStart(2, "0")}`, age: 24 }));
  const p = plan(rows, { limit: 2 });
  assert.equal(p.candidates.length, 2);
  assert.equal(p.skipped.overCap, 3);
  assert.equal(p.scanned, 5);
});

test("stage 2 picks up exactly where stage 1 stops, with no overlap and no gap", () => {
  const stage2 = { minAgeHours: FREE_NUDGE_STAGE2_MIN_HOURS, maxAgeDays: FREE_NUDGE_MAX_AGE_DAYS };
  assert.equal(
    FREE_NUDGE_STAGE2_MIN_HOURS,
    FREE_NUDGE_STAGE1_MAX_DAYS * 24,
    "a gap here would strand her between the two stages",
  );
  // Inside stage 1's window, stage 2 must not fire.
  assert.equal(plan([row({ age: 24 })], stage2).candidates.length, 0);
  // Inside stage 2's window, stage 1 must not fire.
  assert.equal(plan([row({ age: 96 })]).candidates.length, 0);
  assert.equal(plan([row({ age: 96 })], stage2).candidates.length, 1);
  // And stage 2 lets go at ten days.
  assert.equal(plan([row({ age: FREE_NUDGE_MAX_AGE_DAYS * 24 + 1 })], stage2).candidates.length, 0);
});

test("Cal.com's booking state beats the sheet, which drops most write-backs", () => {
  // The most dangerous row in the whole job: booked on Cal.com, but the Make
  // scenario never stamped either booking column, so the sheet swears she is
  // unbooked. Without Cal.com she gets "your slot is still open" hours after
  // picking one.
  const booked = new Set(["priya@example.com"]);
  const r = row({ age: 24, email: "priya@example.com" });
  assert.equal(plan([r]).candidates.length, 1, "the sheet alone sees nothing");
  assert.equal(plan([r], { bookedEmails: booked }).candidates.length, 0);
  assert.equal(plan([r], { bookedEmails: booked }).skipped.alreadyBooked, 1);
});

test("email matching is case-insensitive and ignores a blank email", () => {
  const booked = new Set(["priya@example.com"]);
  assert.equal(plan([row({ age: 24, email: "Priya@Example.com" })], { bookedEmails: booked }).candidates.length, 0);
  assert.equal(plan([row({ age: 24, email: "" })], { bookedEmails: booked }).candidates.length, 1);
});

// ── B7: a Cal.com booking found by her PHONE settles her ─────────────────────
// /decode rows have no email, so the email match above cannot see them. A woman
// who books from a direct cal.com link (or whose /session-booked POST fails)
// never gets a Booking Status or Session Date on her row.

test("B7: a woman Cal.com knows booked, matched by phone with no email on her row, is not nudged", () => {
  const r = row({ age: 24, phone: "+91 98765 43210", email: "" });
  assert.equal(plan([r]).candidates.length, 1, "the sheet and the email match see nothing");
  const p = plan([r], { cal: bookedBy("9876543210") });
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.alreadyBooked, 1);
});

test("B7: the phone match settles every row she has, whatever format wrote it", () => {
  const rows = [row({ age: 30, phone: "919876543210" }), row({ age: 26, phone: "9876543210.0" })];
  const p = plan(rows, { cal: bookedBy("9876543210") });
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.alreadyBooked, 2);
});

test("B7: another woman's booking does not hold her back", () => {
  const p = plan([row({ age: 24, phone: "9876543210" })], { cal: bookedBy("9123456789") });
  assert.equal(p.candidates.length, 1);
});

test("B7: stage 2 is held by the same phone match", () => {
  const stage2 = { minAgeHours: FREE_NUDGE_STAGE2_MIN_HOURS, maxAgeDays: FREE_NUDGE_MAX_AGE_DAYS };
  const r = row({ age: FREE_NUDGE_STAGE2_MIN_HOURS + 5 });
  assert.equal(plan([r], stage2).candidates.length, 1);
  assert.equal(plan([r], { ...stage2, cal: bookedBy("9876543210") }).candidates.length, 0);
});

test("B7: the gate only ever takes women out, never adds one", () => {
  const phones = ["9000000001", "9000000002", "9000000003", "9000000004", "9000000005"];
  const rows = phones.map((p, i) => row({ phone: p, age: 22 + i }));
  const open = new Set(plan(rows).candidates.map((c) => c.phone));
  for (let mask = 0; mask < 1 << phones.length; mask++) {
    const booked = phones.filter((_, i) => mask & (1 << i));
    const got = plan(rows, { cal: bookedBy(...booked) }).candidates.map((c) => c.phone);
    for (const p of got) {
      assert.ok(open.has(p), `${p} appeared only because of the gate`);
      assert.ok(!booked.includes(p), `${p} is booked but was nudged`);
    }
  }
});

test("B7: Cal.com unreadable means no free nudge at all this run, and the count says why", () => {
  const rows = [row({ phone: "9000000001", age: 24 }), row({ phone: "9000000002", age: 30 }), row({ phone: "9000000003", age: 2 })];
  const p = plan(rows, { cal: null });
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.calUnavailable, 2, "the two who were due");
  assert.equal(p.skipped.tooNew, 1, "other reasons are still counted as before");
  assert.equal(p.skipped.overCap, 0);
});

test("B7: the gate is open exactly when the window read gave a phone set", () => {
  assert.equal(freeNudgeCalGateFrom(null), null);
  assert.equal(freeNudgeCalGateFrom(undefined), null);
  assert.equal(freeNudgeCalGateFrom({ state: { recentPhones: null } }), null);
  assert.deepEqual([...freeNudgeCalGateFrom({ state: { recentPhones: new Set(["9876543210"]) } })!.bookedPhones], ["9876543210"]);
  assert.notEqual(freeNudgeCalGateFrom({ state: { recentPhones: new Set() } }), null, "nobody booked lately is a real answer");
});

test("B7: the window read closes the gate, with a reason, whenever it is not complete", () => {
  const b = (phone?: string) => ({ start: new Date(NOW - 2 * 86400_000).toISOString(), attendees: [phone ? { phoneNumber: phone } : {}] });
  const nul = (r: Parameters<typeof recentPhonesFromWindow>[0]) => recentPhonesFromWindow(r, NOW);
  assert.equal(nul(null).phones, null);
  assert.equal(nul({ error: "recent bookings page 1: HTTP 400" }).phones, null);
  assert.match(nul({ error: "recent bookings page 1: timed out" }).note, /timed out/);
  const cut = nul({ bookings: [b("9000000001")], complete: false });
  assert.equal(cut.phones, null, "more pages than were read");
  assert.match(cut.note, /not all read/);
  const noPhones = nul({ bookings: [b(), { ...b(), eventType: { slug: "60min" } }], complete: true });
  assert.equal(noPhones.phones, null, "free-call bookings with no phone at all means Cal.com changed its fields");
  assert.match(noPhones.note, /no phone/);
  const legacyOnly = nul({ bookings: [{ ...b(), eventType: { slug: "strategy-call" } }], complete: true });
  assert.equal(legacyOnly.phones?.size, 0, "an event with no phone field is normal, not a field change");
  const ok = nul({ bookings: [b("9000000001"), b(), b("+91 90000 00002")], complete: true });
  assert.deepEqual([...ok.phones!].sort(), ["9000000001", "9000000002"]);
  assert.match(ok.note, /^ok: 3 bookings in the window \(1 without a phone\), 2 phones$/);
  const quiet = nul({ bookings: [], complete: true });
  assert.equal(quiet.phones?.size, 0, "an empty window is complete, and the gate opens");
});

test("B7: recent bookings of any status count; older rounds of the funnel do not", () => {
  const day = 24 * 3600_000;
  const at = (daysFromNow: number) => new Date(NOW + daysFromNow * day).toISOString();
  const phones = collectRecentBookingPhones(
    [
      { start: at(-3), attendees: [{ phoneNumber: "+91 90000 00001" }] }, // call already held
      { start: at(-5), attendees: [{ phoneNumber: "9000000002" }] }, // cancelled or no-show: status is not read
      { start: at(4), bookingFieldsResponses: { attendeePhoneNumber: { value: "+919000000003" } } }, // upcoming
      { start: at(-(FREE_NUDGE_RECENT_BOOKING_DAYS + 1)), attendees: [{ phoneNumber: "9000000004" }] }, // a previous round
      { start: at(-1), attendees: [{}] }, // no phone: nothing to match
      { startTime: "", responses: { phone: "9000000006" } }, // unreadable start: kept, errs towards silence
    ],
    NOW,
  );
  assert.deepEqual([...phones].sort(), ["9000000001", "9000000002", "9000000003", "9000000006"]);
});

test("B7: the window edge is inclusive, and it covers every booking made after a nudgeable quiz", () => {
  const edge = NOW - FREE_NUDGE_RECENT_BOOKING_DAYS * 24 * 3600_000;
  const one = (start: number) =>
    collectRecentBookingPhones([{ start: new Date(start).toISOString(), attendees: [{ phoneNumber: "9000000001" }] }], NOW).size;
  assert.equal(one(edge), 1);
  assert.equal(one(edge - 60_000), 0);
  // The oldest quiz any stage still nudges is FREE_NUDGE_MAX_AGE_DAYS old. A
  // booking she made after it has a slot no earlier than the quiz itself.
  assert.ok(FREE_NUDGE_RECENT_BOOKING_DAYS > FREE_NUDGE_MAX_AGE_DAYS);
  assert.equal(one(NOW - FREE_NUDGE_MAX_AGE_DAYS * 24 * 3600_000), 1);
});

test("B7: the cron reads the window and gives the gate to both free-nudge stages", () => {
  const route = readFileSync(join(import.meta.dirname, "..", "app/api/cron/payment-reminder/route.ts"), "utf8");
  assert.match(route, /fetchCalBookingState\(\{ recentPast: true \}\)/);
  assert.equal(route.match(/cal: freeGate,/g)?.length, 3, "stage 1, stage 2 and the delayed welcome (lib/welcome-plan.ts)");
  const lib = readFileSync(join(import.meta.dirname, "..", "app/api/admin/_lib.ts"), "utf8");
  // The tested window reader (lib/cal-recent-window.ts) is the only source.
  assert.match(lib, /readRecentCalWindow\(\{ apiKey, afterStart: recentFrom \}\)/);
  // recentPhones comes only from the tested merge, and the window read never
  // reaches collect(), so the dashboard's live/cancelled state is unchanged.
  assert.equal(lib.match(/state\.recentPhones = /g)?.length, 1);
  assert.match(lib, /state\.recentPhones = r\.phones;/);
  for (const call of lib.match(/collect\([^)]*\)/g) ?? []) assert.doesNotMatch(call, /recent/);
});

test("an empty sheet is a quiet no-op, not a crash", () => {
  const p = plan([]);
  assert.equal(p.candidates.length, 0);
  assert.equal(p.scanned, 0);
});

test("short and ragged rows do not throw", () => {
  const p = plan([[], ["Priya"], ["Priya", "9876543210"]]);
  assert.equal(p.candidates.length, 0);
  assert.equal(p.scanned, 3);
});

test("nudges are held outside civil hours in India", () => {
  // 03:00 IST is 21:30 UTC the day before; 10:00 IST is 04:30 UTC.
  assert.equal(isWithinSendingHoursIST(Date.parse("2026-09-23T21:30:00Z")), false, "3am IST");
  assert.equal(isWithinSendingHoursIST(Date.parse("2026-09-24T04:30:00Z")), true, "10am IST");
  assert.equal(isWithinSendingHoursIST(Date.parse("2026-09-24T03:29:00Z")), false, "8:59am IST");
  assert.equal(isWithinSendingHoursIST(Date.parse("2026-09-24T03:31:00Z")), true, "9:01am IST");
  assert.equal(isWithinSendingHoursIST(Date.parse("2026-09-24T15:29:00Z")), true, "8:59pm IST");
  assert.equal(isWithinSendingHoursIST(Date.parse("2026-09-24T15:31:00Z")), false, "9:01pm IST");
});

// ── "Not now" leads: the day-3 nudge only (D7) ──────────────────────────────
//
// She answered "In a month or two" or "Just exploring for now". The cron
// spreads FREE_NUDGE_STAGE1 and FREE_NUDGE_STAGE2 into the planner exactly as
// below (lib/decode-not-now.test.ts holds the route to that), so these tests
// run the same rules the route sends with.

const NOT_NOW = "nurture_timing";
type PlanOver = Partial<Parameters<typeof planFreeBookingNudges>[0]>;
const stage1 = (rows: string[][], over: PlanOver = {}) => plan(rows, { ...FREE_NUDGE_STAGE1, ...over });
const stage2 = (rows: string[][], over: PlanOver = {}) => plan(rows, { ...FREE_NUDGE_STAGE2, ...over });

test("the stage rules are the windows the cron always used, plus who each one is for", () => {
  assert.deepEqual(FREE_NUDGE_STAGE1, {
    minAgeHours: FREE_NUDGE_STAGE1_MIN_HOURS, maxAgeDays: FREE_NUDGE_STAGE1_MAX_DAYS, includeNurture: false,
  });
  assert.deepEqual(FREE_NUDGE_STAGE2, {
    minAgeHours: FREE_NUDGE_STAGE2_MIN_HOURS, maxAgeDays: FREE_NUDGE_MAX_AGE_DAYS, includeNurture: true,
  });
  assert.equal(FREE_NUDGE_STAGE2.minAgeHours, FREE_NUDGE_STAGE1.maxAgeDays * 24, "no gap, no overlap");
});

test("a not-now lead never gets the next-morning nudge, at any age inside its window", () => {
  for (const age of [FREE_NUDGE_STAGE1_MIN_HOURS, 24, 48, FREE_NUDGE_STAGE1_MAX_DAYS * 24 - 1]) {
    const p = stage1([row({ name: "Test Priya", phone: "9999900001", age, gate: NOT_NOW })]);
    assert.equal(p.candidates.length, 0, `age ${age}h`);
    assert.equal(p.skipped.nurtureTiming, 1, `age ${age}h is counted as not now, not lost`);
  }
});

test("a not-now lead gets the day-3 nudge, and only from day 3 to day 10", () => {
  const at = (age: number) => stage2([row({ name: "Test Priya", phone: "9999900001", age, gate: NOT_NOW })]);
  assert.equal(at(FREE_NUDGE_STAGE2_MIN_HOURS + 1).candidates.length, 1, "just past 72 h");
  assert.equal(at(96).candidates[0].phone, "9999900001");
  assert.equal(at(FREE_NUDGE_MAX_AGE_DAYS * 24 - 1).candidates.length, 1, "just before day 10");
  assert.equal(at(FREE_NUDGE_STAGE2_MIN_HOURS - 1).candidates.length, 0, "not before day 3");
  assert.equal(at(FREE_NUDGE_STAGE2_MIN_HOURS - 1).skipped.tooNew, 1);
  assert.equal(at(FREE_NUDGE_MAX_AGE_DAYS * 24 + 1).candidates.length, 0, "not after day 10");
  assert.equal(at(96).skipped.nurtureTiming, 0, "stage 2 never skips her for the gate");
});

test("an eligible lead still gets both nudges, exactly as before", () => {
  for (const gate of ["eligible", ""]) {
    const r1 = row({ name: "Test Asha", phone: "9999900002", age: 24, gate });
    const r2 = row({ name: "Test Asha", phone: "9999900002", age: 96, gate });
    assert.equal(stage1([r1]).candidates.length, 1, `stage 1, gate "${gate}"`);
    assert.equal(stage2([r2]).candidates.length, 1, `stage 2, gate "${gate}"`);
    assert.equal(stage1([r1]).skipped.nurtureTiming, 0);
  }
});

test("one batch with both kinds: stage 1 picks only the eligible lead, stage 2 picks both", () => {
  const day1 = [
    row({ name: "Test Asha", phone: "9999900002", age: 30, gate: "eligible" }),
    row({ name: "Test Priya", phone: "9999900001", age: 30, gate: NOT_NOW }),
  ];
  assert.deepEqual(stage1(day1).candidates.map((c) => c.phone), ["9999900002"]);
  const day4 = [
    row({ name: "Test Asha", phone: "9999900002", age: 96, gate: "eligible" }),
    row({ name: "Test Priya", phone: "9999900001", age: 96, gate: NOT_NOW }),
  ];
  assert.deepEqual(stage2(day4).candidates.map((c) => c.phone).sort(), ["9999900001", "9999900002"]);
});

test("leaving not-now women out is the default, so a new stage cannot reach them by accident", () => {
  const r = row({ name: "Test Priya", phone: "9999900001", age: 96, gate: NOT_NOW });
  const p = plan([r], { minAgeHours: FREE_NUDGE_STAGE2_MIN_HOURS, maxAgeDays: FREE_NUDGE_MAX_AGE_DAYS });
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.nurtureTiming, 1);
});

test("without a Gate Outcome column nobody is treated as not now", () => {
  // The column does not exist until the quiz first writes it, so findCol is -1.
  const r = row({ name: "Test Priya", phone: "9999900001", age: 24, gate: NOT_NOW });
  for (const gateOutcome of [-1, undefined]) {
    const p = stage1([r], { cols: { ...COLS, gateOutcome } });
    assert.equal(p.candidates.length, 1, String(gateOutcome));
  }
});

test("a not-now row that booked still settles her other rows", () => {
  // She took the quiz twice, "This month" and then "Just exploring", and
  // booked from the second. Her eligible row must not earn a nudge. Blanking
  // the not-now row's phone before planning (the old way) hid that booking
  // from the cross-row check, so this is the case it used to get wrong.
  const p = stage1([
    row({ name: "Test Priya", phone: "9999900001", age: 30, gate: "eligible" }),
    row({ name: "Test Priya", phone: "9999900001", age: 24, gate: NOT_NOW, bookingStatus: "Booked" }),
  ]);
  assert.equal(p.candidates.length, 0);
});

test("a not-now lead who already had the day-3 nudge does not get it twice", () => {
  const p = stage2([row({ name: "Test Priya", phone: "9999900001", age: 120, gate: NOT_NOW, nudged: "Y" })]);
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.alreadyNudged, 1);
});

test("a not-now lead who booked is never nudged by either stage", () => {
  const booked = { name: "Test Priya", phone: "9999900001", gate: NOT_NOW, sessionDate: "2026-12-01T10:00:00Z" };
  assert.equal(stage1([row({ ...booked, age: 24 })]).candidates.length, 0);
  assert.equal(stage2([row({ ...booked, age: 96 })]).candidates.length, 0);
  assert.equal(stage2([row({ ...booked, age: 96 })]).skipped.alreadyBooked, 1);
});

// ── "Not right now" to the budget question: no nudge, ever (nurture_money) ──
//
// She told the quiz she cannot invest in the coaching now. Her page showed no
// booking, so a WhatsApp asking her to book would contradict it. No stage may
// reach her, and no stage flag can change that.

const MONEY = "nurture_money";

test("a money-gated lead gets neither nudge, at any age in either window", () => {
  for (const age of [FREE_NUDGE_STAGE1_MIN_HOURS, 30, FREE_NUDGE_STAGE1_MAX_DAYS * 24 - 1]) {
    const p = stage1([row({ name: "Test Meera", phone: "9999900003", age, gate: MONEY })]);
    assert.equal(p.candidates.length, 0, `stage 1, age ${age}h`);
    assert.equal(p.skipped.nurtureMoney, 1, `stage 1, age ${age}h is counted as money, not lost`);
    assert.equal(p.skipped.nurtureTiming, 0);
  }
  for (const age of [FREE_NUDGE_STAGE2_MIN_HOURS + 1, 96, FREE_NUDGE_MAX_AGE_DAYS * 24 - 1]) {
    const p = stage2([row({ name: "Test Meera", phone: "9999900003", age, gate: MONEY })]);
    assert.equal(p.candidates.length, 0, `stage 2, age ${age}h`);
    assert.equal(p.skipped.nurtureMoney, 1, `stage 2, age ${age}h`);
  }
});

test("no stage flag can open a nudge to a money-gated lead", () => {
  const r = row({ name: "Test Meera", phone: "9999900003", age: 96, gate: MONEY });
  for (const includeNurture of [true, false, undefined]) {
    const p = plan([r], { minAgeHours: 1, maxAgeDays: FREE_NUDGE_MAX_AGE_DAYS, includeNurture });
    assert.equal(p.candidates.length, 0, `includeNurture ${includeNurture}`);
    assert.equal(p.skipped.nurtureMoney, 1);
  }
});

test("one batch with all three: money is skipped by both stages, the others behave as before", () => {
  const day1 = [
    row({ name: "Test Asha", phone: "9999900002", age: 30, gate: "eligible" }),
    row({ name: "Test Priya", phone: "9999900001", age: 30, gate: NOT_NOW }),
    row({ name: "Test Meera", phone: "9999900003", age: 30, gate: MONEY }),
  ];
  assert.deepEqual(stage1(day1).candidates.map((c) => c.phone), ["9999900002"]);
  const day4 = [
    row({ name: "Test Asha", phone: "9999900002", age: 96, gate: "eligible" }),
    row({ name: "Test Priya", phone: "9999900001", age: 96, gate: NOT_NOW }),
    row({ name: "Test Meera", phone: "9999900003", age: 96, gate: MONEY }),
  ];
  assert.deepEqual(stage2(day4).candidates.map((c) => c.phone).sort(), ["9999900001", "9999900002"]);
});

test("her latest quiz decides: a later \"Not right now\" silences her earlier eligible row", () => {
  // She answered a paying budget first (30 h ago), then retook the quiz and
  // said "Not right now" (24 h ago). The older row must not be nudged.
  const p = stage1([
    row({ name: "Test Meera", phone: "9999900003", age: 30, gate: "eligible" }),
    row({ name: "Test Meera", phone: "9999900003", age: 24, gate: MONEY }),
  ]);
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.nurtureMoney, 2);
});

test("her latest quiz decides: a later paying answer is nudged as any eligible lead", () => {
  // "Not right now" first (30 h ago), then a paying answer (24 h ago): she has
  // told us she can invest now. Her new row is nudged; the old one is not.
  const p = stage1([
    row({ name: "Test Meera", phone: "9999900003", age: 30, gate: MONEY }),
    row({ name: "Test Meera", phone: "9999900003", age: 24, gate: "eligible" }),
  ]);
  assert.deepEqual(p.candidates.map((c) => c.rowNumber), [3]);
  assert.equal(p.skipped.nurtureMoney, 1);
});

test("without a Gate Outcome column nobody is treated as money-gated", () => {
  const r = row({ name: "Test Meera", phone: "9999900003", age: 24, gate: MONEY });
  for (const gateOutcome of [-1, undefined]) {
    const p = stage1([r], { cols: { ...COLS, gateOutcome } });
    assert.equal(p.candidates.length, 1, String(gateOutcome));
    assert.equal(p.skipped.nurtureMoney, 0);
  }
});

// ── Route B: "Just exploring for now" (nurture_exploring, QZ-03) ────────────
//
// The switch (ROUTE_B_EXPLORING in lib/decode-gate.ts) decides what her row is
// stamped; the stamp decides her nudges. Each side is shown end to end: her
// answer, the stamp it gives under that side, and what the two stages do.
// With the switch on her page showed no calendar and promised a video, so
// "your free slot is still open" must never reach her.

const exploringStamp = (routeB: boolean) => gateOutcome({ timing: EXPLORING_ANSWER, budget: "I'll decide on the call" }, routeB);
const EXPLORING = "nurture_exploring";

test("route B nudge guard, switch ON: an exploring lead gets neither booking nudge, at any age in either window", () => {
  assert.equal(exploringStamp(true), EXPLORING);
  for (const age of [FREE_NUDGE_STAGE1_MIN_HOURS, 30, FREE_NUDGE_STAGE1_MAX_DAYS * 24 - 1]) {
    const p = stage1([row({ name: "Test Lead", phone: "9999900004", age, gate: exploringStamp(true) })]);
    assert.equal(p.candidates.length, 0, `stage 1, age ${age}h`);
    assert.equal(p.skipped.nurtureExploring, 1, `stage 1, age ${age}h is counted, not lost`);
    assert.equal(p.skipped.nurtureMoney, 0);
    assert.equal(p.skipped.nurtureTiming, 0);
  }
  for (const age of [FREE_NUDGE_STAGE2_MIN_HOURS + 1, 96, FREE_NUDGE_MAX_AGE_DAYS * 24 - 1]) {
    const p = stage2([row({ name: "Test Lead", phone: "9999900004", age, gate: exploringStamp(true) })]);
    assert.equal(p.candidates.length, 0, `stage 2, age ${age}h`);
    assert.equal(p.skipped.nurtureExploring, 1, `stage 2, age ${age}h`);
  }
  // No stage flag can open a nudge to her: she is skipped before the stage rules are read.
  for (const includeNurture of [true, false, undefined]) {
    const p = plan([row({ name: "Test Lead", phone: "9999900004", age: 96, gate: EXPLORING })], {
      minAgeHours: 1, maxAgeDays: FREE_NUDGE_MAX_AGE_DAYS, includeNurture,
    });
    assert.equal(p.candidates.length, 0, `includeNurture ${includeNurture}`);
    assert.equal(p.skipped.nurtureExploring, 1);
  }
});

test("route B nudge guard, switch OFF: the same answer gets today's messages, the day-3 nudge and no other", () => {
  assert.equal(ROUTE_B_EXPLORING, false, "this is how it ships");
  assert.equal(exploringStamp(false), NOT_NOW);
  assert.equal(exploringStamp(ROUTE_B_EXPLORING), NOT_NOW);
  const day1 = stage1([row({ name: "Test Lead", phone: "9999900004", age: 24, gate: exploringStamp(false) })]);
  assert.equal(day1.candidates.length, 0, "no next-morning nudge, as for every timing 'not now'");
  assert.equal(day1.skipped.nurtureTiming, 1);
  assert.equal(day1.skipped.nurtureExploring, 0);
  const day4 = stage2([row({ name: "Test Lead", phone: "9999900004", age: 96, gate: exploringStamp(false) })]);
  assert.deepEqual(day4.candidates.map((c) => c.phone), ["9999900004"], "the day-3 nudge still reaches her");
  assert.equal(day4.skipped.nurtureExploring, 0);
});

test("route B: her latest quiz decides, as it does for the money gate", () => {
  // Eligible first, then exploring: the older row is silenced too.
  const later = stage1([
    row({ name: "Test Lead", phone: "9999900004", age: 30, gate: "eligible" }),
    row({ name: "Test Lead", phone: "9999900004", age: 24, gate: EXPLORING }),
  ]);
  assert.equal(later.candidates.length, 0);
  assert.equal(later.skipped.nurtureExploring, 2);
  // Exploring first, then an eligible retake: the new row is nudged, the old one is not.
  const earlier = stage1([
    row({ name: "Test Lead", phone: "9999900004", age: 30, gate: EXPLORING }),
    row({ name: "Test Lead", phone: "9999900004", age: 24, gate: "eligible" }),
  ]);
  assert.deepEqual(earlier.candidates.map((c) => c.rowNumber), [3]);
  assert.equal(earlier.skipped.nurtureExploring, 1);
});

test("route B: a row reopened by her READY reply is nudged as any eligible row is", () => {
  const r1 = row({ name: "Test Lead", phone: "9999900004", age: 24, gate: "reopened" });
  const r2 = row({ name: "Test Lead", phone: "9999900004", age: 96, gate: "reopened" });
  assert.equal(stage1([r1]).candidates.length, 1);
  assert.equal(stage2([r2]).candidates.length, 1);
  assert.equal(stage1([r1]).skipped.nurtureExploring, 0);
});

test("one batch with all four: money and exploring are skipped by both stages, each counted as itself", () => {
  const batch = (age: number) => [
    row({ name: "Test Asha", phone: "9999900002", age, gate: "eligible" }),
    row({ name: "Test Priya", phone: "9999900001", age, gate: NOT_NOW }),
    row({ name: "Test Meera", phone: "9999900003", age, gate: MONEY }),
    row({ name: "Test Lead", phone: "9999900004", age, gate: EXPLORING }),
  ];
  const s1 = stage1(batch(30));
  assert.deepEqual(s1.candidates.map((c) => c.phone), ["9999900002"]);
  assert.deepEqual([s1.skipped.nurtureMoney, s1.skipped.nurtureExploring, s1.skipped.nurtureTiming], [1, 1, 1]);
  const s2 = stage2(batch(96));
  assert.deepEqual(s2.candidates.map((c) => c.phone).sort(), ["9999900001", "9999900002"]);
  assert.deepEqual([s2.skipped.nurtureMoney, s2.skipped.nurtureExploring, s2.skipped.nurtureTiming], [1, 1, 0]);
});

test("the planner reads 'shown no booking' from the one shared helper", () => {
  const src = readFileSync(join(import.meta.dirname, "reminder-plan.ts"), "utf8");
  assert.match(src, /import \{ isBookingGated, isMoneyGated, isNurtureGated \} from "\.\/decode-gate\.ts";/);
  assert.match(src, /if \(!isBookingGated\(gateCell\)\) return "";/);
  // Nothing in the planner reads the switch: it acts on what the row says.
  assert.doesNotMatch(src, /ROUTE_B_EXPLORING/);
});
