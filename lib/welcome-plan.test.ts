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
import { sendQuizResult } from "./whatsapp.ts";
import {
  planDelayedWelcomes,
  formatQuizDate,
  welcomeMaxAgeHours,
  WELCOME_ANY_HOUR_HOURS,
  WELCOME_DELAY_MINUTES,
  WELCOME_MAX_AGE_HOURS,
  WELCOME_NURTURE_MAX_AGE_HOURS,
  WELCOME_DUE,
  type WelcomeColumns,
} from "./welcome-plan.ts";
import {
  planFreeBookingNudges,
  FREE_NUDGE_STAGE1,
  FREE_NUDGE_STAGE2,
  FREE_NUDGE_STAGE1_MIN_HOURS,
  FREE_NUDGE_STAGE2_MIN_HOURS,
  type FreeBookingNudgeColumns,
} from "./reminder-plan.ts";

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
// Since SEC-06 the route's sheet block, the welcome stamp included, is
// lib/quiz-lead-row.ts (writeQuizLeadRow); the route reads back welcomeQueued.
const QUIZ_ROW = readFileSync(join(import.meta.dirname, "quiz-lead-row.ts"), "utf8");

test("quiz-lead stamps the welcome as due and returns before the instant send when it did", () => {
  assert.match(QUIZ_ROW, /cells\.set\(welcomeIdx, WELCOME_DUE\)/);
  assert.match(QUIZ_ROW, /return \{ welcomeQueued: welcomeIdx >= 0, wrote \};/);
  assert.match(QUIZ, /welcomeQueued = saved\.result\.welcomeQueued;/);
  const queued = QUIZ.indexOf("if (welcomeQueued) {");
  const instant = QUIZ.indexOf("await sendQuizResult(");
  assert.ok(queued > 0 && instant > queued, "the queued branch must come before the old instant send");
  // The Cal.com pay-at-end path is not a quiz: it never queues a welcome.
  assert.match(QUIZ_ROW, /str\(payload\.source\) !== "calcom_pay_at_end"\) \{\s*welcomeIdx = await placeColumn\(WELCOME_HEADER\)/);
});

test("a re-post for the same lead cannot re-queue a welcome already sent or settled", () => {
  // Since SEC-05 a re-post writes single cells (lib/quiz-lead-write.ts): the
  // route names the welcome column as one to keep, and the writer reads that
  // one cell and leaves it out of the write when her row already holds a
  // value. The behaviour is run in lib/quiz-lead-write.test.ts.
  // The keep list also carries her first click ids since TRK-06; the welcome is still first in it.
  assert.match(QUIZ_ROW, /keepIfFilled: \[\.\.\.\(welcomeIdx >= 0 \? \[welcomeIdx\] : \[\]\), /);
  const writer = readFileSync(join(import.meta.dirname, "quiz-lead-write.ts"), "utf8");
  assert.match(writer, /if \(String\(got\.data\.valueRanges\?\.\[k\]\?\.values\?\.\[0\]\?\.\[0\] \?\? ""\)\.trim\(\) !== ""\) skip\.add\(i\);/);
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

// ── The result message: assessment_result_v2 (UTILITY) ──────────────────────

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

test("assessment_result_v2 gets its four body values in the approved order, and her lead id for the button", () => {
  const b = fnBody(WA, "sendAssessmentResult");
  assert.match(WA, /export const ASSESSMENT_RESULT_TEMPLATE = 'assessment_result_v2'/);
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

// ── Gated, by budget or by timing: her result, nothing else ─────────────────
//
// assessment_result_v2 is her result and nothing else: no booking line, and its
// "View my result" button opens her result page, which shows a gated woman no
// booking (the timing "not now" too, since 24-Dec-2026). So she keeps it. Both marketing fallbacks ask her to book
// the call, so for her they are never sent.

const GATED_COLS: WelcomeColumns = { ...COLS, gateOutcome: 10 };
const gatedRow = (gate: string, o: RowOpts = {}) => [...row(o), gate];

test("a gated row, money or timing, is still welcomed, flagged result-only; every other row is not", () => {
  const p = planDelayedWelcomes({
    rows: [
      gatedRow("nurture_money", { phone: "919800000001", leadId: "dq_money" }),
      gatedRow("nurture_timing", { phone: "919800000002", leadId: "dq_timing" }),
      gatedRow("eligible", { phone: "919800000003", leadId: "dq_eligible" }),
      gatedRow("", { phone: "919800000004", leadId: "dq_legacy" }),
    ],
    cols: GATED_COLS, now: NOW, cal: OPEN_CAL, limit: 10,
  });
  const byId = Object.fromEntries(p.candidates.map((c) => [c.leadId, c.resultOnly]));
  assert.deepEqual(byId, { dq_money: true, dq_timing: true, dq_eligible: false, dq_legacy: false });
});

test("without a Gate Outcome column nobody is result-only", () => {
  const p = plan([row()]);
  assert.equal(p.candidates[0].resultOnly, false);
});

test("result-only never falls back to a template that asks her to book", () => {
  const b = fnBody(WA, "sendQuizResult");
  assert.match(b, /opts: \{ resultOnly\?: boolean; buttonsApproved\?: boolean \} = \{\}/);
  // No score to send: the plain marketing welcome is the only other choice, so
  // she gets nothing, returned as skipped (the poll settles her row).
  const noScore = b.indexOf("if (!(leadId && personal.score && personal.markers)) {");
  const noScoreGuard = b.indexOf("if (resultOnly) return", noScore);
  assert.ok(noScore > 0 && noScoreGuard > noScore && noScoreGuard < b.indexOf("sendWelcomeLead(phone, fullName)", noScore));
  // The utility send failed on a config error: stop before the marketing chain.
  const utility = b.indexOf("sendAssessmentResult(");
  const guard = b.indexOf("if (resultOnly) {", utility);
  assert.ok(utility > 0 && guard > utility && guard < b.indexOf("sendWelcomeLeadWithLink("), "the guard sits between utility and marketing");
  assert.match(b.slice(guard, b.indexOf("sendWelcomeLeadWithLink(")), /skipped:/);
});

test("the poll and quiz-lead both pass the result-only flag from the Gate Outcome", () => {
  assert.match(CRON, /c\.createdAt,\s*\{ resultOnly: c\.resultOnly, buttonsApproved: resultButtonsApproved \},/);
  assert.match(CRON, /planDelayedWelcomes\(\{[\s\S]*?gateOutcome: freeNudgeColsBase\.gateOutcome,[\s\S]*?\}\);/);
  assert.match(QUIZ, /Date\.now\(\),\s*\{ resultOnly: !offersBooking\(payload\.gateOutcome\) \},/);
});

/** Meta stubbed: every template send fails as "template does not exist", the
 *  config error that makes the normal chain fall back to marketing. */
async function withMissingTemplates(run: (templates: string[]) => Promise<void>) {
  const saved = { fetch: globalThis.fetch, env: { ...process.env } };
  const templates: string[] = [];
  process.env.WHATSAPP_TOKEN = "tok";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "PNID";
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { template?: { name?: string } };
    templates.push(body.template?.name ?? "");
    return new Response(JSON.stringify({ error: { code: 132001, message: "Template name does not exist in the translation" } }), {
      status: 404, headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    await run(templates);
  } finally {
    globalThis.fetch = saved.fetch;
    process.env = saved.env;
  }
}

test("sent result-only, a missing utility template is settled, never replaced by a booking pitch", async () => {
  await withMissingTemplates(async (templates) => {
    const { result } = await sendQuizResult("9876543210", "Meera K", "dq_1_abc", { score: "43", markers: "3" }, NOW, { resultOnly: true });
    assert.equal(result.sent, false);
    assert.match(result.skipped ?? "", /^result only/);
    assert.ok(templates.length > 0, "the utility result was tried");
    assert.deepEqual([...new Set(templates)], ["assessment_result_v2"], "nothing but her result was tried");
  });
});

test("sent result-only with no score, nothing is sent at all", async () => {
  await withMissingTemplates(async (templates) => {
    const { result } = await sendQuizResult("9876543210", "Meera K", "dq_1_abc", { score: "", markers: "" }, NOW, { resultOnly: true });
    assert.equal(result.sent, false);
    assert.match(result.skipped ?? "", /^result only/);
    assert.deepEqual(templates, []);
  });
});

test("without result-only the chain still falls back exactly as before", async () => {
  await withMissingTemplates(async (templates) => {
    await sendQuizResult("9876543210", "Meera K", "dq_1_abc", { score: "43", markers: "3" }, NOW);
    assert.ok(templates.includes("welcome_lead_score_v2"));
    assert.ok(templates.includes("welcome_lead_v2"));
  });
});

// ── A held welcome is sent late, not dropped (12-Dec-2026) ──────────────────
//
// The 40-hour silence: a welcome held for six hours (Cal.com unreadable, the
// STOP list unreadable, the send budget, a poll that did not run) used to be
// stamped "expired", on the idea that the next-morning nudge takes over. That
// nudge leaves out a gated woman, money or timing, and so does every other
// one, so nothing reached her at all.

const DAY = Date.parse("2026-12-01T06:00:00.000Z"); // 11:30 IST, a sending hour
const NIGHT = Date.parse("2026-12-01T18:00:00.000Z"); // 23:30 IST, not one
const hoursBefore = (now: number, h: number) => new Date(now - h * 3_600_000).toISOString();
const lateRow = (now: number, hours: number, gate: string, phone = "919999900001") => [
  hoursBefore(now, hours), "dq_1_test", "Test Lead", phone, "", "", "", WELCOME_DUE, "43", "3", gate,
];
const planAt = (now: number, rows: string[][], cal: typeof OPEN_CAL | null = OPEN_CAL) =>
  planDelayedWelcomes({ rows, cols: GATED_COLS, now, cal, limit: 10 });

test("reproduced: a 'not now' woman whose welcome was held 7 h is planned no nudge at all", () => {
  // Held through her first six hours: Cal.com could not be read.
  const sixHoursIn = DAY - 3_600_000;
  const held = planAt(sixHoursIn, [lateRow(sixHoursIn, 6, "nurture_timing")], null);
  assert.equal(held.skipped.calUnavailable, 1);
  assert.deepEqual(held.settle, [], "held, not settled");

  // At 40 h the next-morning nudge does not plan her: only the welcome can reach her.
  const NUDGE_COLS: FreeBookingNudgeColumns = {
    createdAt: 0, name: 2, phone: 3, email: 4, bookingStatus: 5, sessionDate: 6, paid: 11, nudgeSent: 12, gateOutcome: 10,
  };
  const at40 = planFreeBookingNudges({ rows: [lateRow(DAY, 40, "nurture_timing")], cols: NUDGE_COLS, now: DAY, cal: OPEN_CAL, ...FREE_NUDGE_STAGE1 });
  assert.equal(at40.candidates.length, 0);
  assert.equal(at40.skipped.nurtureTiming, 1);
  // Nor does the day-3 one, at 96 h (24-Dec-2026: the page showed her no booking).
  const at96 = planFreeBookingNudges({ rows: [lateRow(DAY, 96, "nurture_timing")], cols: NUDGE_COLS, now: DAY, cal: OPEN_CAL, ...FREE_NUDGE_STAGE2 });
  assert.equal(at96.candidates.length, 0);
  assert.equal(at96.skipped.nurtureTiming, 1);

  // The fix: an hour later, and at 40 h, her welcome is still sent.
  assert.equal(planAt(DAY, [lateRow(DAY, 7, "nurture_timing")]).candidates.length, 1);
  const p40 = planAt(DAY, [lateRow(DAY, 40, "nurture_timing")]);
  assert.equal(p40.candidates.length, 1);
  assert.equal(p40.skipped.expired, 0);
});

test("a late welcome goes in sending hours and waits through the night, still due", () => {
  const day = planAt(DAY, [lateRow(DAY, 8, "eligible")]);
  assert.equal(day.candidates.length, 1);
  assert.equal(day.candidates[0].name, "Test Lead");

  const night = planAt(NIGHT, [lateRow(NIGHT, 8, "eligible")]);
  assert.equal(night.candidates.length, 0);
  assert.equal(night.skipped.waitsForDay, 1);
  assert.deepEqual(night.settle, [], "left due for the morning");
});

test("inside its first hours a welcome still goes at any hour", () => {
  const p = planAt(NIGHT, [lateRow(NIGHT, WELCOME_ANY_HOUR_HOURS - 0.5, "eligible")]);
  assert.equal(p.candidates.length, 1);
  assert.equal(p.skipped.waitsForDay, 0);
});

test("a woman the next-morning nudge reaches: the welcome expires 6 h before it", () => {
  assert.equal(WELCOME_MAX_AGE_HOURS, FREE_NUDGE_STAGE1_MIN_HOURS - 6);
  assert.equal(planAt(DAY, [lateRow(DAY, WELCOME_MAX_AGE_HOURS - 0.1, "eligible")]).candidates.length, 1);
  const p = planAt(DAY, [lateRow(DAY, WELCOME_MAX_AGE_HOURS + 0.1, "eligible")]);
  assert.equal(p.candidates.length, 0);
  assert.deepEqual(p.settle, [{ rowNumber: 2, outcome: "expired" }]);
  // A row from before the Gate Outcome column is treated the same way.
  assert.equal(planAt(DAY, [lateRow(DAY, WELCOME_MAX_AGE_HOURS + 0.1, "")]).skipped.expired, 1);
});

test("'not now' and money-gated women keep theirs for 66 h, result-only", () => {
  assert.equal(WELCOME_NURTURE_MAX_AGE_HOURS, FREE_NUDGE_STAGE2_MIN_HOURS - 6);
  for (const gate of ["nurture_timing", "nurture_money"]) {
    const kept = planAt(DAY, [lateRow(DAY, WELCOME_NURTURE_MAX_AGE_HOURS - 0.1, gate)]);
    assert.equal(kept.candidates.length, 1, gate);
    assert.equal(kept.candidates[0].resultOnly, true, `${gate} stays result-only`);
    const gone = planAt(DAY, [lateRow(DAY, WELCOME_NURTURE_MAX_AGE_HOURS + 0.1, gate)]);
    assert.deepEqual(gone.settle, [{ rowNumber: 2, outcome: "expired" }], gate);
  }
});

test("welcomeMaxAgeHours reads her Gate Outcome", () => {
  assert.equal(welcomeMaxAgeHours("eligible"), WELCOME_MAX_AGE_HOURS);
  assert.equal(welcomeMaxAgeHours(""), WELCOME_MAX_AGE_HOURS);
  assert.equal(welcomeMaxAgeHours("nurture_timing"), WELCOME_NURTURE_MAX_AGE_HOURS);
  assert.equal(welcomeMaxAgeHours("nurture_money"), WELCOME_NURTURE_MAX_AGE_HOURS);
  assert.equal(welcomeMaxAgeHours("eligible", 3), 3, "the caller's override applies to eligible women");
});

// ── assessment_result_v3 (12-Dec-2026) ──────────────────────────────────────

import {
  resultTemplateFor,
  resultButtonOf,
  resultButtonReply,
  ASSESSMENT_RESULT_V2,
  ASSESSMENT_RESULT_V3,
  RESULT_BOOK_BUTTON,
  RESULT_QUESTION_BUTTON,
} from "./welcome-plan.ts";

test("v3 goes only when its flag is on, and never to a gated woman", () => {
  assert.equal(resultTemplateFor({ buttonsApproved: true, resultOnly: false }), ASSESSMENT_RESULT_V3);
  assert.equal(resultTemplateFor({ buttonsApproved: false, resultOnly: false }), ASSESSMENT_RESULT_V2);
  assert.equal(resultTemplateFor({ buttonsApproved: true, resultOnly: true }), ASSESSMENT_RESULT_V2);
  assert.equal(resultTemplateFor({ buttonsApproved: false, resultOnly: true }), ASSESSMENT_RESULT_V2);
});

test("v3's spec names the same four params and button as v2, and both quick replies", () => {
  const spec = readFileSync(join(import.meta.dirname, "..", "docs/templates/assessment_result_v3.md"), "utf8");
  assert.match(spec, /\| Category \| UTILITY \|/);
  for (const p of ["{{1}}", "{{2}}", "{{3}}", "{{4}}"]) assert.ok(spec.includes(p), p);
  assert.ok(spec.includes(`"${RESULT_BOOK_BUTTON}"`));
  assert.ok(spec.includes(`"${RESULT_QUESTION_BUTTON}"`));
  assert.ok(spec.includes("View my result"));
});

test("a tap is matched to its button however WhatsApp spaced or cased it; other text is not", () => {
  assert.equal(resultButtonOf("Book my call"), "book");
  assert.equal(resultButtonOf("  book  MY call "), "book");
  assert.equal(resultButtonOf("I have a question"), "question");
  assert.equal(resultButtonOf("Confirm my call"), null);
  assert.equal(resultButtonOf(undefined), null);
});

test("each button gets one fixed line; the book reply carries the link it is given", () => {
  const link = "https://www.swapnilumbarkarfitness.in/session-booked?leadId=dq_1_test";
  const book = resultButtonReply("book", link);
  assert.ok(book.includes(link));
  assert.ok(!/\b(cure|reverse|heal)\b/i.test(book));
  assert.equal(resultButtonReply("question", link).includes("http"), false);
});
