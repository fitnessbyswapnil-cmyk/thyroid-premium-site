/**
 * The delayed welcome (lib/welcome-plan.ts), scenario by scenario.
 *
 * The bug this exists for (owner E2E, 1-Dec-2026): the welcome said "book your
 * 1-1 consultation" and went out the instant she submitted the quiz gate, so a
 * woman who booked 30 seconds later got it next to her booking confirmation.
 * Every test below is a way the delayed send could still reach a woman who
 * booked, reach one woman twice, or never reach a woman who did not book.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  planDelayedWelcomes,
  formatQuizDate,
  WELCOME_DELAY_MINUTES,
  WELCOME_MAX_AGE_HOURS,
  WELCOME_DUE,
  type WelcomeColumns,
} from "./welcome-plan.ts";

const COLS: WelcomeColumns = {
  createdAt: 0, leadId: 1, name: 2, phone: 3, email: 4,
  bookingStatus: 5, sessionDate: 6, welcome: 7, score: 8, markers: 9,
};

const NOW = Date.parse("2026-12-01T06:00:00.000Z");
const minsAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

type RowOpts = {
  age?: number; leadId?: string; name?: string; phone?: string; email?: string;
  booking?: string; session?: string; welcome?: string; score?: string; markers?: string;
};
const row = (o: RowOpts = {}): string[] => [
  minsAgo(o.age ?? 12),
  o.leadId ?? "dq_1_abc",
  o.name ?? "Asha Patil",
  o.phone ?? "919876543210",
  o.email ?? "",
  o.booking ?? "",
  o.session ?? "",
  o.welcome ?? WELCOME_DUE,
  o.score ?? "43",
  o.markers ?? "3",
];

const OPEN_CAL = { bookedPhones: new Set<string>() };
const plan = (rows: string[][], extra: Partial<Parameters<typeof planDelayedWelcomes>[0]> = {}) =>
  planDelayedWelcomes({ rows, cols: COLS, now: NOW, cal: OPEN_CAL, ...extra });

test("a woman who has not booked gets her welcome once the delay has passed", () => {
  const p = plan([row({ age: WELCOME_DELAY_MINUTES + 2 })]);
  assert.equal(p.candidates.length, 1);
  const c = p.candidates[0];
  assert.equal(c.rowNumber, 2);
  assert.equal(c.leadId, "dq_1_abc");
  assert.equal(c.score, "43");
  assert.equal(c.markers, "3");
  assert.equal(c.createdAt, NOW - (WELCOME_DELAY_MINUTES + 2) * 60_000, "the quiz time rides along for the date in her message");
  assert.deepEqual(p.settle, []);
});

test("inside the delay nothing is sent and nothing is stamped, so a later poll picks her up", () => {
  const p = plan([row({ age: WELCOME_DELAY_MINUTES - 1 })]);
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.tooNew, 1);
  assert.deepEqual(p.settle, []);
});

test("THE BUG: quiz, then a booking 30 seconds later: no welcome, row settled as booked", () => {
  // The cal-webhook writes Booking Status on her row the moment she books.
  const early = plan([row({ age: 1, booking: "Booked", session: "2026-12-04" })]);
  assert.equal(early.candidates.length, 0);
  assert.deepEqual(early.settle, [{ rowNumber: 2, outcome: "booked" }]);
  // And at the poll after the delay, still nothing.
  const later = plan([row({ age: WELCOME_DELAY_MINUTES + 3, booking: "Booked" })]);
  assert.equal(later.candidates.length, 0);
  assert.equal(later.skipped.booked, 1);
});

test("a booking Cal.com knows about but the sheet has not heard of yet still stops the welcome", () => {
  const cal = { bookedPhones: new Set(["9876543210"]) };
  const p = plan([row({ age: 15 })], { cal });
  assert.equal(p.candidates.length, 0);
  assert.deepEqual(p.settle, [{ rowNumber: 2, outcome: "booked" }]);
});

test("a booking matched by email stops the welcome too", () => {
  const p = plan([row({ age: 15, email: "asha@example.com" })], { bookedEmails: new Set(["asha@example.com"]) });
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.booked, 1);
});

test("a booking written to ANOTHER row of hers stops the welcome on this one", () => {
  const p = plan([
    row({ age: 60 * 30, leadId: "dq_old", welcome: "Y", booking: "Booked" }),
    row({ age: 15, leadId: "dq_new" }),
  ]);
  assert.equal(p.candidates.length, 0);
  assert.deepEqual(p.settle, [{ rowNumber: 3, outcome: "booked" }]);
});

test("Cal.com unreadable: hold her for the next poll, never guess", () => {
  const p = plan([row({ age: 15 })], { cal: null });
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.calUnavailable, 1);
  assert.deepEqual(p.settle, [], "held rows stay due");
});

test("Cal.com unreadable does not stop the SHEET's booking evidence from settling a row", () => {
  const p = plan([row({ age: 15, booking: "Booked" })], { cal: null });
  assert.deepEqual(p.settle, [{ rowNumber: 2, outcome: "booked" }]);
});

test("a welcome the poll missed for hours is not sent late; the row is settled expired", () => {
  const p = plan([row({ age: WELCOME_MAX_AGE_HOURS * 60 + 1 })]);
  assert.equal(p.candidates.length, 0);
  assert.deepEqual(p.settle, [{ rowNumber: 2, outcome: "expired" }]);
});

test("she retook the quiz: one welcome, from the freshest row; the older row is settled", () => {
  const p = plan([
    row({ age: 40, leadId: "dq_first", score: "57" }),
    row({ age: 12, leadId: "dq_second", score: "43" }),
  ]);
  assert.equal(p.candidates.length, 1);
  assert.equal(p.candidates[0].leadId, "dq_second");
  assert.deepEqual(p.settle, [{ rowNumber: 2, outcome: "dup" }]);
});

test("already welcomed today on another row: no second welcome", () => {
  const p = plan([
    row({ age: 120, leadId: "dq_first", welcome: "Y" }),
    row({ age: 15, leadId: "dq_second" }),
  ]);
  assert.equal(p.candidates.length, 0);
  assert.deepEqual(p.settle, [{ rowNumber: 3, outcome: "dup" }]);
});

test("rows that were never queued, or are already settled, are left alone", () => {
  const p = plan([
    row({ welcome: "" }),
    row({ welcome: "Y" }),
    row({ welcome: "booked" }),
    row({ welcome: "expired" }),
  ]);
  assert.equal(p.due, 0);
  assert.equal(p.candidates.length, 0);
  assert.deepEqual(p.settle, []);
});

test("the per-run cap holds, freshest first", () => {
  const rows = Array.from({ length: 5 }, (_, i) =>
    row({ age: 12 + i, leadId: `dq_${i}`, phone: `91987654321${i}` }),
  );
  const p = plan(rows, { limit: 2 });
  assert.deepEqual(p.candidates.map((c) => c.leadId), ["dq_0", "dq_1"]);
  assert.equal(p.skipped.overCap, 3);
});

test("no phone, or no readable time: settled, so the row never sits due forever", () => {
  const p = plan([row({ phone: "" }), row({ phone: "919811111111" })].map((r, i) => (i === 1 ? ["not a date", ...r.slice(1)] : r)));
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.noPhone, 1);
  assert.equal(p.skipped.unparseableTime, 1);
  assert.deepEqual(p.settle, [
    { rowNumber: 2, outcome: "skipped: no phone" },
    { rowNumber: 3, outcome: "skipped: no time" },
  ]);
});

test("a booking from months ago on an OLD row does not silence a woman who has come back", () => {
  const p = plan([
    row({ age: 60 * 24 * 90, leadId: "dq_spring", booking: "Cancelled", session: "2026-09-01", welcome: "" }),
    row({ age: 15, leadId: "dq_now" }),
  ]);
  assert.equal(p.candidates.length, 1);
  assert.equal(p.candidates[0].leadId, "dq_now");
});

test("her OWN row's booking state stops the welcome whatever else is true", () => {
  const p = plan([row({ age: 15, booking: "Booked" })]);
  assert.deepEqual(p.settle, [{ rowNumber: 2, outcome: "booked" }]);
});

// ── Wiring: the route queues instead of sending, and the poll sends ─────────

const QUIZ = readFileSync(join(import.meta.dirname, "../app/api/quiz-lead/route.ts"), "utf8");
const CRON = readFileSync(join(import.meta.dirname, "../app/api/cron/payment-reminder/route.ts"), "utf8");

test("quiz-lead stamps the welcome as due and returns before the instant send when it did", () => {
  assert.match(QUIZ, /cells\.set\(welcomeIdx, WELCOME_DUE\)/);
  const queued = QUIZ.indexOf("if (welcomeQueued) {");
  const instant = QUIZ.indexOf("await sendQuizResult(");
  assert.ok(queued > 0 && instant > queued, "the queued branch must come before the old instant send");
  // The Cal.com pay-at-end path is not a quiz: it never queues a welcome.
  assert.match(QUIZ, /str\(payload\.source\) !== "calcom_pay_at_end"\) \{\s*welcomeIdx = await placeColumn\(WELCOME_HEADER\)/);
});

test("a re-post for the same lead cannot re-queue a welcome already sent or settled", () => {
  assert.match(QUIZ, /if \(welcomeIdx >= 0 && \(existing\[welcomeIdx\] \?\? ""\)\.trim\(\) !== ""\) \{\s*merged\[welcomeIdx\] = existing\[welcomeIdx\];/);
});

test("the poll plans the welcome against the same Cal.com gate as the free nudges", () => {
  assert.match(CRON, /planDelayedWelcomes\(\{[\s\S]*?cal: freeGate,/);
  assert.match(CRON, /applyOptOut\(welcomePlan\.candidates, optedOut, "marketing"\)/);
});

test("welcome stamps are written in their own batch, before anything later in the run can fail", () => {
  const loopEnd = CRON.indexOf("data: welcomeUpdates");
  const nudges = CRON.indexOf("const freeStages");
  const nudgeStamps = CRON.indexOf("await writeStamps(stageStamps)");
  assert.ok(loopEnd > 0 && loopEnd < nudges && nudges < nudgeStamps);
  assert.doesNotMatch(CRON, /const stampWelcome[\s\S]{0,200}(?:stageStamps|call1Stamps|call24Stamps)\.push\(/, "welcome stamps must not ride another job's batch");
});

test("the dry run still lists stage-1 nudge candidates next to the welcome", () => {
  assert.match(CRON, /wouldWelcome:/);
  assert.match(CRON, /wouldNudgeFreeBooking: freeNudgePlan\.candidates\.map/);
  assert.match(CRON, /wouldNudgeFreeBookingDay3: freeNudge2Plan\.candidates\.map/);
});

// ── The result message: assessment_result_v1 (UTILITY) ──────────────────────

test("the date in her result is the day in India, not in UTC", () => {
  assert.equal(formatQuizDate(Date.parse("2026-12-02T05:00:00Z")), "2 December 2026");
  // 00:30 IST on 2 December is still 1 December in UTC.
  assert.equal(formatQuizDate(Date.parse("2026-12-01T19:00:00Z")), "2 December 2026");
  assert.equal(formatQuizDate(Date.parse("2026-12-01T18:29:00Z")), "1 December 2026");
});

const WA = readFileSync(join(import.meta.dirname, "whatsapp.ts"), "utf8");
const fnBody = (src: string, fn: string) => {
  const at = src.indexOf(`export async function ${fn}(`);
  assert.ok(at > 0, fn);
  return src.slice(at, src.indexOf("\n}\n", at));
};

test("assessment_result_v1 gets its four body values in the approved order, and her lead id for the button", () => {
  const b = fnBody(WA, "sendAssessmentResult");
  assert.match(WA, /export const ASSESSMENT_RESULT_TEMPLATE = 'assessment_result_v1'/);
  assert.match(b, /\[firstName, result\.completedOn, result\.score, result\.markers\],\s*languageOverride,\s*leadId,/);
});

test("the result goes as utility first; the marketing welcomes are config-error fallbacks only", () => {
  const b = fnBody(WA, "sendQuizResult");
  const utility = b.indexOf("sendAssessmentResult(");
  const scoreMk = b.indexOf("sendWelcomeLeadWithLink(");
  const plain = b.lastIndexOf("sendWelcomeLead(phone, fullName)");
  assert.ok(utility > 0 && utility < scoreMk && scoreMk < plain, "utility, then score marketing, then plain");
  // Each step falls through ONLY on a template config error: a transient
  // failure or an opt-out skip must come back as it is.
  assert.equal(b.split("if (r.sent || !isTemplateConfigError(r.error)) return").length - 1, 2);
});

test("the poll and quiz-lead both send through the shared chain", () => {
  assert.match(CRON, /await sendQuizResult\(\s*c\.phone, c\.name, c\.leadId, \{ score: c\.score, markers: c\.markers \}, c\.createdAt,/);
  assert.match(QUIZ, /await sendQuizResult\(\s*phone, name, leadId, \{ score, markers \}, Date\.now\(\),/);
  assert.doesNotMatch(CRON, /sendWelcomeLeadWithLink\(/, "the poll never picks the marketing welcome itself");
  assert.doesNotMatch(QUIZ, /sendWelcomeLeadWithLink\(/, "nor does quiz-lead");
});
