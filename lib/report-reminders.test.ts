/**
 * The report reminders (lib/reminder-plan): which 24-hour reminder template
 * she gets (call_reminder_24h_v3 with the report line, or today's
 * call_reminder_24h), the config-error fallback between them, and the one free
 * report reminder (2 h after yes/old, 3 h unanswered, 1 h same day). Pure planners plus the claim-then-send step with fake
 * senders; the claim itself runs on the real SQL against node:sqlite.
 * No network, fake identities only. Run: `npm test`
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";
import {
  CALL_REMINDER_24H_TEMPLATE,
  CALL_REMINDER_24H_V2_TEMPLATE,
  REPORT_NUDGE_AFTER_MS,
  REPORT_NUDGE_UNANSWERED_AFTER_MS,
  REPORT_NUDGE_UNANSWERED_TEXT,
  REPORT_NUDGE_SAME_DAY_AFTER_MS,
  REPORT_NUDGE_CALL_MIN_HOURS,
  reportNudgeTiming,
  REPORT_NUDGE_TEXT,
  REPORT_NUDGE_UNTIL_MS,
  formatSessionTimeIST,
  planCallReminder24h,
  planReportNudgeBase,
  planReportNudges,
  sendReportNudge,
  sendTemplateAttempts,
  type CallReminderCalGate,
  type CallReminderCandidate,
  type ReportFlowState,
  type SendOutcome,
  type TemplateAttempt,
} from "./reminder-plan.ts";
import { claimReportNudge, markReportAsked, markReportReceived, readFlowStates, recordReportAnswer } from "./wa-flow-state.ts";

const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;
// 12:00 IST on 8 Dec 2026: inside 09:00-21:00.
const NOW = Date.parse("2026-12-08T06:30:00Z");
// Her call: 9 Dec 2026, 19:00 IST, 31 h after NOW.
const SLOT = Date.parse("2026-12-09T13:30:00Z");
const HER = "9999900001";
const OTHER = "9999900002";

function state(o: Partial<ReportFlowState> = {}): ReportFlowState {
  return { reportAnswer: null, reportAskedAt: null, reportAnsweredAt: null, reportReceivedAt: null, reportNudgedAt: null, ...o };
}
const flowsOf = (s: ReportFlowState, phone = HER) => new Map([[phone, s]]);

// ── 24-hour reminder: v2 or today's ──────────────────────────────────────────

test("24h: the report line goes only to a covered woman with no report in who did not say no", () => {
  const v1 = { template: CALL_REMINDER_24H_TEMPLATE, params: ["Asha", formatSessionTimeIST(SLOT)] };
  const v2 = { template: CALL_REMINDER_24H_V2_TEMPLATE, params: ["Asha", formatSessionTimeIST(SLOT)] };
  const plan = (v3: boolean, flows: ReadonlyMap<string, ReportFlowState> | null, phone = HER) =>
    planCallReminder24h({ name: "Asha Testcase", phone, sessionAt: SLOT, v3, flows });

  // Uncovered: today's template, whatever is stored.
  assert.deepEqual(plan(false, flowsOf(state({ reportAnswer: "yes", reportAnsweredAt: NOW }))), { attempts: [v1], reason: "v3_off" });
  assert.deepEqual(plan(false, null), { attempts: [v1], reason: "v3_off" });
  // Covered, ledger down: today's.
  assert.deepEqual(plan(true, null), { attempts: [v1], reason: "ledger_down" });
  // Covered, a report already arrived (even after a yes): today's.
  assert.deepEqual(
    plan(true, flowsOf(state({ reportAnswer: "yes", reportAnsweredAt: NOW - HOUR, reportReceivedAt: NOW }))),
    { attempts: [v1], reason: "report_in" },
  );
  assert.deepEqual(plan(true, flowsOf(state({ reportReceivedAt: NOW }))), { attempts: [v1], reason: "report_in" });
  // Covered, answered no: today's.
  assert.deepEqual(plan(true, flowsOf(state({ reportAnswer: "no", reportAnsweredAt: NOW }))), { attempts: [v1], reason: "answered_no" });
  // Covered, answered yes / old: v2, today's behind it.
  for (const answer of ["yes", "old"] as const) {
    assert.deepEqual(plan(true, flowsOf(state({ reportAnswer: answer, reportAnsweredAt: NOW }))), { attempts: [v2, v1], reason: "v2" }, answer);
  }
  // Covered, never answered, or nothing stored at all (an empty map is a
  // ledger that answered): v2.
  assert.deepEqual(plan(true, flowsOf(state())), { attempts: [v2, v1], reason: "v2" });
  assert.deepEqual(plan(true, new Map()), { attempts: [v2, v1], reason: "v2" });
  // Another woman's "no" never decides hers.
  assert.deepEqual(plan(true, flowsOf(state({ reportAnswer: "no", reportAnsweredAt: NOW }), OTHER)).reason, "v2");
});

test("24h: her state is found by her last 10 digits, however the sheet wrote the phone", () => {
  const flows = flowsOf(state({ reportAnswer: "no", reportAnsweredAt: NOW }));
  for (const phone of [HER, `91${HER}`, `+91 ${HER.slice(0, 5)} ${HER.slice(5)}`]) {
    assert.equal(planCallReminder24h({ name: "Asha", phone, sessionAt: SLOT, v3: true, flows }).reason, "answered_no", phone);
  }
});

test("24h: v3 takes the same two params as today's, the slot exactly as call_reminder_24h's {{2}}", () => {
  const p = planCallReminder24h({ name: "Asha Testcase", phone: HER, sessionAt: SLOT, v3: true, flows: new Map() });
  assert.equal(CALL_REMINDER_24H_TEMPLATE, "call_reminder_24h");
  assert.equal(CALL_REMINDER_24H_V2_TEMPLATE, "call_reminder_24h_v3");
  assert.deepEqual(p.attempts[0].params, p.attempts[1].params);
  assert.match(p.attempts[0].params[1], /^7:00\s?pm$/i, "no zone suffix, as today's template");
  assert.equal(p.attempts.at(-1)?.template, CALL_REMINDER_24H_TEMPLATE, "the last attempt is always today's");
});

// ── The fallback when Meta refuses v2 ────────────────────────────────────────

const isConfigError = (e?: string) => /132001|132000|does not exist|number of parameters/i.test(e ?? "");
const V2: TemplateAttempt = { template: CALL_REMINDER_24H_V2_TEMPLATE, params: ["Asha", "7:00 pm"] };
const V1: TemplateAttempt = { template: CALL_REMINDER_24H_TEMPLATE, params: ["Asha", "7:00 pm"] };

function fakeSender(answers: Record<string, SendOutcome>) {
  const calls: string[] = [];
  return {
    calls,
    send: async (a: TemplateAttempt): Promise<SendOutcome> => {
      calls.push(a.template);
      return answers[a.template] ?? { sent: false, error: "no answer" };
    },
  };
}

test("fallback: v2 not approved yet (config error) sends today's template to her in the same run", async () => {
  const s = fakeSender({
    [CALL_REMINDER_24H_V2_TEMPLATE]: { sent: false, error: "(#132001) Template name does not exist in the translation" },
    [CALL_REMINDER_24H_TEMPLATE]: { sent: true, messageId: "wamid.fake1" },
  });
  let budget = 5;
  const out = await sendTemplateAttempts({
    attempts: [V2, V1], newTemplate: CALL_REMINDER_24H_V2_TEMPLATE, send: s.send, isConfigError,
    takeSend: () => budget-- > 0,
  });
  assert.deepEqual(s.calls, [CALL_REMINDER_24H_V2_TEMPLATE, CALL_REMINDER_24H_TEMPLATE]);
  assert.equal(out.result.sent, true);
  assert.equal(out.template, CALL_REMINDER_24H_TEMPLATE, "the result names the template that went");
  assert.equal(out.newRefused, true, "the run stops trying v2");
  assert.equal(budget, 4, "the fallback asked the budget once");

  // Wrong param count is a config error too.
  const p = fakeSender({
    [CALL_REMINDER_24H_V2_TEMPLATE]: { sent: false, error: "(#132000) Number of parameters does not match" },
    [CALL_REMINDER_24H_TEMPLATE]: { sent: true },
  });
  const out2 = await sendTemplateAttempts({ attempts: [V2, V1], newTemplate: V2.template, send: p.send, isConfigError, takeSend: () => true });
  assert.equal(out2.template, CALL_REMINDER_24H_TEMPLATE);
  assert.equal(out2.newRefused, true);
});

test("fallback: a v2 that goes, or fails for any other reason, is never followed by a second message", async () => {
  const ok = fakeSender({ [CALL_REMINDER_24H_V2_TEMPLATE]: { sent: true } });
  const a = await sendTemplateAttempts({ attempts: [V2, V1], newTemplate: V2.template, send: ok.send, isConfigError, takeSend: () => true });
  assert.deepEqual(ok.calls, [CALL_REMINDER_24H_V2_TEMPLATE]);
  assert.equal(a.template, CALL_REMINDER_24H_V2_TEMPLATE);
  assert.equal(a.newRefused, false);

  const flaky = fakeSender({ [CALL_REMINDER_24H_V2_TEMPLATE]: { sent: false, error: "500: timeout" } });
  const b = await sendTemplateAttempts({ attempts: [V2, V1], newTemplate: V2.template, send: flaky.send, isConfigError, takeSend: () => true });
  assert.deepEqual(flaky.calls, [CALL_REMINDER_24H_V2_TEMPLATE], "a transient failure is retried next poll, not doubled now");
  assert.equal(b.result.sent, false);
  assert.equal(b.newRefused, false);
});

test("fallback: no budget left for the second send means nothing more this run (row stays unstamped)", async () => {
  const s = fakeSender({ [CALL_REMINDER_24H_V2_TEMPLATE]: { sent: false, error: "132001" }, [CALL_REMINDER_24H_TEMPLATE]: { sent: true } });
  const out = await sendTemplateAttempts({ attempts: [V2, V1], newTemplate: V2.template, send: s.send, isConfigError, takeSend: () => false });
  assert.deepEqual(s.calls, [CALL_REMINDER_24H_V2_TEMPLATE]);
  assert.equal(out.result.sent, false);
  assert.equal(out.newRefused, true);
});

test("fallback: today's template alone, refused, is just a failure (nothing to fall back to)", async () => {
  const s = fakeSender({ [CALL_REMINDER_24H_TEMPLATE]: { sent: false, error: "132001" } });
  const out = await sendTemplateAttempts({ attempts: [V1], newTemplate: V2.template, send: s.send, isConfigError, takeSend: () => true });
  assert.deepEqual(s.calls, [CALL_REMINDER_24H_TEMPLATE]);
  assert.equal(out.result.sent, false);
  assert.equal(out.newRefused, false);
});

// ── The report reminder ──────────────────────────────────────────────────────

const COLS = { name: 0, phone: 1, email: 2, bookingStatus: 3, sessionDate: 4, sessionTime: 5 };
const bookedRow = (o: { phone?: string; status?: string; date?: string; time?: string } = {}) => [
  "Asha Testcase", o.phone ?? HER, "asha@example.com", o.status ?? "Booked", o.date ?? "9 Dec 2026", o.time ?? "19:00",
];
const gate = (starts: Record<string, number[]>, cancelled: string[] = []): CallReminderCalGate => ({
  activeStarts: new Map(Object.entries(starts)),
  cancelled: new Set(cancelled),
});
const LIVE = gate({ [HER]: [SLOT] });

function base(rows: string[][] = [bookedRow()], cal: CallReminderCalGate | null = LIVE, now = NOW) {
  return planReportNudgeBase({ rows, cols: COLS, now, cal }).candidates;
}

function nudges(o: {
  answeredAgo?: number;
  s?: Partial<ReportFlowState>;
  flows?: ReadonlyMap<string, ReportFlowState> | null;
  v3?: boolean;
  optedOut?: ReadonlySet<string> | null;
  civilHour?: boolean;
  candidates?: CallReminderCandidate[];
  now?: number;
}) {
  const now = o.now ?? NOW;
  const s = state({ reportAnswer: "yes", reportAnsweredAt: now - (o.answeredAgo ?? 7 * HOUR), ...o.s });
  return planReportNudges({
    base: o.candidates ?? base(undefined, undefined, now),
    now,
    v3For: () => o.v3 ?? true,
    flows: o.flows === undefined ? flowsOf(s) : o.flows,
    optedOut: o.optedOut === undefined ? new Set<string>() : o.optedOut,
    civilHour: o.civilHour ?? true,
  });
}

test("nudge text: exactly as written, no dash, no banned word, no price", () => {
  assert.equal(
    REPORT_NUDGE_TEXT,
    "Hi 🙂 Just a gentle reminder to send your thyroid report here when you get a minute.\n\n📄 No report? That is fine, come to the call anyway.",
  );
  assert.doesNotMatch(REPORT_NUDGE_TEXT, /[–—]|unlock|elevate|transform|journey|weigh|₹|rs\.?\s?\d/i);
});

test("nudge text: exactly as written, no dash, no banned word, no price", () => {
  assert.equal(
    REPORT_NUDGE_UNANSWERED_TEXT,
    "Hi 🙂 Did you see my question above about your thyroid blood report (TSH, T3, T4)?\n\n📄 If you have one, send a photo or the PDF right here. No report? That is fine, come to the call anyway.",
  );
  assert.doesNotMatch(REPORT_NUDGE_UNANSWERED_TEXT, /[–—]|unlock|elevate|transform|journey|weigh|₹|rs\.?\s?\d/i);
});

test("nudge window (next-day call, she said yes): 1h59 no, 2h yes, 23h yes, 23h and a minute no", () => {
  assert.equal(REPORT_NUDGE_AFTER_MS, 2 * HOUR);
  assert.equal(REPORT_NUDGE_UNTIL_MS, 23 * HOUR);
  const early = nudges({ answeredAgo: 2 * HOUR - MIN });
  assert.equal(early.candidates.length, 0);
  assert.equal(early.skipped.tooSoon, 1);

  const due = nudges({ answeredAgo: 2 * HOUR });
  assert.equal(due.candidates.length, 1);
  assert.equal(due.candidates[0].phone, HER);
  assert.equal(due.candidates[0].kind, "answered");
  assert.equal(due.candidates[0].answer, "yes");
  assert.equal(due.candidates[0].refAt, NOW - 2 * HOUR);
  assert.equal(due.candidates[0].sameDay, false);

  assert.equal(nudges({ answeredAgo: 23 * HOUR }).candidates.length, 1);
  const late = nudges({ answeredAgo: 23 * HOUR + MIN });
  assert.equal(late.candidates.length, 0);
  assert.equal(late.skipped.windowClosed, 1);
});

test("nudge, no button tapped (next-day call): 3 h after the question, the unanswered kind", () => {
  assert.equal(REPORT_NUDGE_UNANSWERED_AFTER_MS, 3 * HOUR);
  const asked = (ago: number) => ({ reportAnswer: null, reportAnsweredAt: null, reportAskedAt: NOW - ago });
  const early = nudges({ s: asked(3 * HOUR - MIN) });
  assert.equal(early.candidates.length, 0);
  assert.equal(early.skipped.tooSoon, 1);
  const due = nudges({ s: asked(3 * HOUR) });
  assert.equal(due.candidates.length, 1);
  assert.equal(due.candidates[0].kind, "unanswered");
  assert.equal(due.candidates[0].answer, null);
  assert.equal(due.candidates[0].refAt, NOW - 3 * HOUR);
  assert.equal(nudges({ s: asked(23 * HOUR + MIN) }).skipped.windowClosed, 1);
  // Never asked: nothing to remind her about.
  assert.equal(nudges({ s: { reportAnswer: null, reportAnsweredAt: null, reportAskedAt: null } }).skipped.notAsked, 1);
});

test("nudge timing: same IST date, or a call under 6 h away, is same day (1 h, 1 h floor); otherwise 2 h / 3 h and a 2 h floor", () => {
  // 10:00 IST on 9 Dec, call 16:00 IST the same day.
  const ten = Date.parse("2026-12-09T04:30:00Z");
  const four = Date.parse("2026-12-09T10:30:00Z");
  assert.deepEqual(reportNudgeTiming("answered", ten, four), { sameDay: true, afterMs: REPORT_NUDGE_SAME_DAY_AFTER_MS, callMinHours: 1 });
  assert.deepEqual(reportNudgeTiming("unanswered", ten, four), { sameDay: true, afterMs: HOUR, callMinHours: 1 });
  // 22:00 IST on 8 Dec, call 03:00 IST on 9 Dec: another date but under 6 h away.
  assert.equal(reportNudgeTiming("answered", Date.parse("2026-12-08T16:30:00Z"), Date.parse("2026-12-08T21:30:00Z")).sameDay, true);
  // Next day.
  assert.deepEqual(reportNudgeTiming("answered", NOW, SLOT), { sameDay: false, afterMs: 2 * HOUR, callMinHours: REPORT_NUDGE_CALL_MIN_HOURS });
  assert.deepEqual(reportNudgeTiming("unanswered", NOW, SLOT), { sameDay: false, afterMs: 3 * HOUR, callMinHours: 2 });
});

test("nudge, same-day call: due 1 h after her answer or the question, and held off once the call is 1 h away", () => {
  // Her call at 16:00 IST on 9 Dec; she answered (or was asked) at 10:00 IST.
  const ten = Date.parse("2026-12-09T04:30:00Z");
  const four = Date.parse("2026-12-09T10:30:00Z");
  const sameDayBase = (now: number) => base([bookedRow({ time: "16:00" })], gate({ [HER]: [four] }), now);
  const at = (now: number, s: Partial<ReportFlowState>) =>
    nudges({ now, candidates: sameDayBase(now), s: { reportAnsweredAt: ten, ...s } });

  assert.equal(at(ten + HOUR - MIN, {}).skipped.tooSoon, 1);
  const yes = at(ten + HOUR, {});
  assert.equal(yes.candidates.length, 1);
  assert.equal(yes.candidates[0].sameDay, true);
  const none = at(ten + HOUR, { reportAnswer: null, reportAnsweredAt: null, reportAskedAt: ten });
  assert.equal(none.candidates.length, 1);
  assert.equal(none.candidates[0].kind, "unanswered");
  // 1 h 30 before the call: a same-day call still gets it (its floor is 1 h).
  assert.equal(at(four - 90 * MIN, {}).candidates.length, 1);
});

test("nudge, next-day call: nothing once the call is 2 h away or nearer", () => {
  const close: CallReminderCandidate = { rowNumber: 2, name: "Asha", phone: HER, sessionAt: NOW + 2 * HOUR, hoursUntil: 2 };
  // She answered yesterday, so the call is not same day.
  const p = nudges({ candidates: [close], s: { reportAnsweredAt: NOW - 20 * HOUR } });
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.callTooClose, 1);
  const ok: CallReminderCandidate = { ...close, sessionAt: NOW + 2 * HOUR + MIN, hoursUntil: 2.02 };
  assert.equal(nudges({ candidates: [ok], s: { reportAnsweredAt: NOW - 20 * HOUR } }).candidates.length, 1);
});

test("nudge: after yes, an old report, or an unanswered question; never after no, a report, or a nudge already sent", () => {
  assert.equal(nudges({ s: { reportAnswer: "old" } }).candidates.length, 1);
  assert.equal(nudges({ s: { reportAnswer: "no" } }).skipped.answeredNo, 1);
  assert.equal(nudges({ s: { reportAnswer: null, reportAnsweredAt: null } }).skipped.notAsked, 1, "no answer and never asked");
  assert.equal(nudges({ flows: new Map() }).skipped.notAsked, 1, "nothing stored for her");
  assert.equal(nudges({ s: { reportReceivedAt: NOW - HOUR } }).skipped.reportIn, 1);
  assert.equal(nudges({ s: { reportNudgedAt: NOW - HOUR } }).skipped.alreadyNudged, 1);
});

test("nudge: switch off, ledger down, opted out, opt-out list unreadable, outside civil hours: nothing", () => {
  assert.equal(nudges({ v3: false }).skipped.v3Off, 1);
  const down = nudges({ flows: null });
  assert.equal(down.candidates.length, 0);
  assert.equal(down.skipped.ledgerDown, 1);
  const out = nudges({ optedOut: new Set([HER]) });
  assert.equal(out.candidates.length, 0);
  assert.equal(out.skipped.optedOut, 1);
  assert.equal(nudges({ optedOut: new Set([OTHER]) }).candidates.length, 1, "another number's STOP is not hers");
  assert.equal(nudges({ optedOut: null }).skipped.optOutUnknown, 1);
  assert.equal(nudges({ civilHour: false }).skipped.outsideHours, 1);
});

test("nudge: her call within the hour gets nothing (the base drops it, the planner re-checks)", () => {
  // 31 h out: in the base. 59 min out, or exactly 1 h out: not.
  assert.equal(base().length, 1);
  assert.equal(base(undefined, undefined, SLOT - 59 * MIN).length, 0);
  assert.equal(base(undefined, undefined, SLOT - HOUR).length, 0);
  assert.equal(base(undefined, undefined, SLOT - HOUR - MIN).length, 1);
  // A base candidate whose call has since come within the hour (same day: 1 h floor).
  const close: CallReminderCandidate = { rowNumber: 2, name: "Asha", phone: HER, sessionAt: NOW + 30 * MIN, hoursUntil: 0.5 };
  const p = nudges({ candidates: [close] });
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.callTooClose, 1);
});

test("nudge: a cancelled call gets nothing, whether the sheet or only Cal.com knows", () => {
  assert.equal(base([bookedRow({ status: "Cancelled" })]).length, 0, "cancelled in the sheet");
  assert.equal(base([bookedRow()], gate({}, [HER])).length, 0, "cancelled in Cal.com only");
  assert.equal(base([bookedRow()], gate({ [HER]: [SLOT + 24 * HOUR] })).length, 0, "moved: the sheet's slot is not live");
  assert.equal(base([bookedRow()], null).length, 0, "Cal.com unreadable: nobody");
  assert.equal(base([bookedRow({ date: "" })]).length, 0, "no booking at all");
  assert.equal(nudges({ candidates: base([bookedRow({ status: "Cancelled" })]) }).candidates.length, 0);
});

test("nudge base: one per phone, the soonest call, and a far-off call still counts", () => {
  const rows = [
    bookedRow({ date: "20 Dec 2026" }),
    bookedRow(),
    bookedRow({ phone: OTHER }),
  ];
  const later = Date.parse("2026-12-20T13:30:00Z");
  const b = base(rows, gate({ [HER]: [SLOT, later], [OTHER]: [SLOT] }));
  assert.deepEqual(b.map((c) => [c.phone, c.sessionAt]), [[HER, SLOT], [OTHER, SLOT]]);
  assert.equal(base([bookedRow({ date: "20 Dec 2026" })], gate({ [HER]: [later] })).length, 1);
});

// ── Claim, then send, then mirror ────────────────────────────────────────────

function nudgeDeps(claim: "won" | "taken" | "unclaimed", send: SendOutcome = { sent: true, messageId: "wamid.fake2" }) {
  const log: string[] = [];
  return {
    log,
    deps: {
      now: NOW,
      claim: async (phone: string) => { log.push(`claim ${phone.slice(-4)}`); return claim; },
      send: async (phone: string, text: string) => { log.push(`send ${phone.slice(-4)} ${text}`); return send; },
      mirror: async (phone: string, text: string, id: string) => { log.push(`mirror ${phone.slice(-4)} ${id}`); },
    },
  };
}

test("send: claim taken or unclaimed sends nothing and mirrors nothing", async () => {
  for (const c of ["taken", "unclaimed"] as const) {
    const { log, deps } = nudgeDeps(c);
    const out = await sendReportNudge(HER, "answered", deps);
    assert.deepEqual(out, { claim: c, sent: false, mirrored: false, detail: `claim ${c}` });
    assert.deepEqual(log, ["claim 0001"], c);
  }
  // A claim that throws counts as unclaimed.
  const { deps } = nudgeDeps("won");
  const out = await sendReportNudge(HER, "answered", { ...deps, claim: async () => { throw new Error("d1 down"); } });
  assert.equal(out.claim, "unclaimed");
  assert.equal(out.sent, false);
});

test("send: a won claim sends the exact text once and mirrors it with its message id", async () => {
  const { log, deps } = nudgeDeps("won");
  const out = await sendReportNudge(HER, "answered", deps);
  assert.deepEqual(out, { claim: "won", sent: true, mirrored: true });
  assert.deepEqual(log, ["claim 0001", `send 0001 ${REPORT_NUDGE_TEXT}`, "mirror 0001 wamid.fake2"]);
});

test("send: a refused send (her window closed) is reported and not mirrored; a failed mirror never fails the send", async () => {
  const closed = nudgeDeps("won", { sent: false, error: "Her 24-hour reply window has closed" });
  const a = await sendReportNudge(HER, "answered", closed.deps);
  assert.equal(a.sent, false);
  assert.match(a.detail ?? "", /window has closed/);
  assert.equal(closed.log.some((l) => l.startsWith("mirror")), false);

  const { deps } = nudgeDeps("won");
  const b = await sendReportNudge(HER, "answered", { ...deps, mirror: async () => { throw new Error("sheets down"); } });
  assert.deepEqual(b, { claim: "won", sent: true, mirrored: false });
});

// ── End to end on the real flow-state SQL (node:sqlite) ──────────────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb(): Promise<D1Database | null> {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  sqlite.exec(readFileSync(join(process.cwd(), "migrations/0014_wa_flow_state.sql"), "utf8"));
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt = {
      bind(...values: unknown[]) { args = values; return stmt; },
      async first<T>() { return plain(sqlite.prepare(sql).get(...args)) as T | null; },
      async all<T>() { return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] }; },
      async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }; },
    } as unknown as D1PreparedStatement;
    return stmt;
  };
  return {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) { return Promise.all(statements.map((s) => s.all<T>())); },
  } as unknown as D1Database;
}

test("end to end: one bulk read plans her, the claim sends once, a report in between stops it", async (t) => {
  const db = await openDb();
  if (!db) return t.skip("node:sqlite not available");
  await recordReportAnswer(db, HER, "yes", NOW - 7 * HOUR);
  await recordReportAnswer(db, OTHER, "old", NOW - 7 * HOUR);

  const flows = await readFlowStates(db, [HER, OTHER]);
  assert.ok(flows);
  const rows = [bookedRow(), bookedRow({ phone: OTHER })];
  const plan = planReportNudges({
    base: base(rows, gate({ [HER]: [SLOT], [OTHER]: [SLOT] })),
    now: NOW, v3For: () => true, flows, optedOut: new Set(), civilHour: true,
  });
  assert.deepEqual(plan.candidates.map((c) => c.phone), [HER, OTHER]);
  // The 24h reminder for the same read: v2 for both (yes / old, nothing in).
  assert.equal(planCallReminder24h({ name: "Asha", phone: HER, sessionAt: SLOT, v3: true, flows }).reason, "v2");

  // A report from the second woman lands after the read, before her send.
  await markReportReceived(db, OTHER, NOW);

  const sent: string[] = [];
  const deps = {
    now: NOW,
    claim: (phone: string, at: number, kind: "answered" | "unanswered") => claimReportNudge(db, phone, at, kind),
    send: async (phone: string) => { sent.push(phone); return { sent: true, messageId: "wamid.fake3" }; },
    mirror: async () => {},
  };
  const first = await Promise.all(plan.candidates.map((c) => sendReportNudge(c.phone, c.kind, deps)));
  assert.deepEqual(first.map((o) => o.claim), ["won", "taken"]);
  assert.deepEqual(sent, [HER]);

  // The next poll (or a second isolate) never sends hers again.
  const again = await sendReportNudge(HER, "answered", deps);
  assert.equal(again.claim, "taken");
  assert.deepEqual(sent, [HER]);
  const after = await readFlowStates(db, [HER]);
  assert.equal(after?.get(HER)?.reportNudgedAt, NOW);
  assert.equal(
    planReportNudges({ base: base(), now: NOW + 5 * MIN, v3For: () => true, flows: after, optedOut: new Set(), civilHour: true }).skipped.alreadyNudged,
    1,
  );
});

test("send: the unanswered kind claims as unanswered and sends its own text", async () => {
  const kinds: string[] = [];
  const texts: string[] = [];
  const out = await sendReportNudge(HER, "unanswered", {
    now: NOW,
    claim: async (_p, _a, kind) => { kinds.push(kind); return "won"; },
    send: async (_p, text) => { texts.push(text); return { sent: true, messageId: "wamid.fake4" }; },
    mirror: async () => {},
  });
  assert.deepEqual(out, { claim: "won", sent: true, mirrored: true });
  assert.deepEqual(kinds, ["unanswered"]);
  assert.deepEqual(texts, [REPORT_NUDGE_UNANSWERED_TEXT]);
});

test("end to end, no button tapped: asked 3 h ago is nudged once; an answer or a report in between stops it", async (t) => {
  const db = await openDb();
  if (!db) return t.skip("node:sqlite not available");
  await markReportAsked(db, HER, NOW - 3 * HOUR);
  await markReportAsked(db, OTHER, NOW - 3 * HOUR);
  const flows = await readFlowStates(db, [HER, OTHER]);
  const plan = planReportNudges({
    base: base([bookedRow(), bookedRow({ phone: OTHER })], gate({ [HER]: [SLOT], [OTHER]: [SLOT] })),
    now: NOW, v3For: () => true, flows, optedOut: new Set(), civilHour: true,
  });
  assert.deepEqual(plan.candidates.map((c) => [c.phone, c.kind]), [[HER, "unanswered"], [OTHER, "unanswered"]]);

  // The second woman taps "No report yet" after the read, before her send.
  await recordReportAnswer(db, OTHER, "no", NOW);
  const sent: string[] = [];
  const deps = {
    now: NOW,
    claim: (phone: string, at: number, kind: "answered" | "unanswered") => claimReportNudge(db, phone, at, kind),
    send: async (phone: string) => { sent.push(phone); return { sent: true, messageId: "wamid.fake5" }; },
    mirror: async () => {},
  };
  const out = await Promise.all(plan.candidates.map((c) => sendReportNudge(c.phone, c.kind, deps)));
  assert.deepEqual(out.map((o) => o.claim), ["won", "taken"]);
  assert.deepEqual(sent, [HER]);

  // She then taps yes: the shared stamp means no second reminder.
  await recordReportAnswer(db, HER, "yes", NOW + HOUR);
  assert.equal(await claimReportNudge(db, HER, NOW + 4 * HOUR, "answered"), "taken");
});
