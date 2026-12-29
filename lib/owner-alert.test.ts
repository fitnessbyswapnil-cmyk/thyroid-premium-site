/**
 * The alerts to the coach's own WhatsApp (lib/owner-alert.ts).
 *
 * What these tests hold, each guard both ways:
 *  - the words: a fixed reason, her first name, a time; never her message,
 *    her phone or her email;
 *  - the one recipient: the configured alert number, never a lead's;
 *  - the switch: off sends nothing, on sends, "owner" only his test identity;
 *  - once only: the dedupe key, the 30-minute quiet period for replies, the
 *    daily cap, and no alert about his own alert number;
 *  - the reply hook (runOwnerAlerts) and the "Did she join?" hook
 *    (runJoinAlerts), and where the routes call them.
 *
 * Nothing here reaches WhatsApp, Meta, Cal.com or Google: the sender, the
 * switches and the bookings are fakes, and D1 is SQLite in memory. Every
 * number, name and address is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import type { D1Database } from "./ledger.ts";
import {
  ALERT_REASONS,
  DAILY_ALERT_CAP,
  JOIN_CHECK_MAX_MINUTES,
  JOIN_CHECK_MIN_MINUTES,
  MAX_JOIN_ALERTS_PER_RUN,
  MAX_REPLY_ALERTS_PER_REQUEST,
  OWNER_ALERT_CLAIM_KIND,
  OWNER_ALERT_PHONE_ENV,
  OWNER_ALERT_TEMPLATE,
  REPLY_QUIET_MS,
  alertCounterKey,
  alertFirstName,
  alertText,
  alertTime,
  alertWhen,
  bookingAlertKey,
  joinChecksDue,
  liveBookingFor,
  ownerAlertPhone,
  ownerAlertPhoneStatus,
  replyAlertCandidatesOf,
  replyQuietKey,
  runJoinAlerts,
  runOwnerAlerts,
  sendOwnerAlert,
  startedCallsOf,
  takeDailyAlertSlot,
  type AlertDeps,
  type AlertOpts,
  type AlertOutcome,
  type AlertReason,
  type AlertWho,
} from "./owner-alert.ts";
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { allModesOff, type Modes, type SendMode } from "./send-modes.ts";
import { confirmCallWhatsAppHref } from "./business-whatsapp.ts";
import { CALL_MINUTES } from "./next-action.ts";
import type { UpcomingBooking } from "./precall-story.ts";
import type { WaInbound, WaWebhook } from "./wa-webhook.ts";
import type { WhatsAppResult } from "./whatsapp.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

// ── Made-up people ───────────────────────────────────────────────────────────

/** The alert number, as the env var would hold it, and as the Cloud API wants it. */
const OWNER_RAW = "9999900009";
const OWNER_TO = "919999900009";
const HER = "919999900001";
const HER10 = "9999900001";
const OTHER = "919999900002";
const LEAD: AlertWho = { name: "Test Lead", email: "lead@example.com", phone: HER10 };
const OWNER_EMAILS = ["owner@example.com"];
const OWNER_TEST: AlertWho = { name: "Sample Tester", email: "owner@example.com", phone: "9999900003" };
const BODY = "Can we do 8 pm instead? My TSH is high and I am worried";

const MIN = 60_000;
const HOUR = 3_600_000;
/** 7-Dec-2026 15:30 IST, a Monday. */
const NOW = Date.parse("2026-12-07T10:00:00Z");

// ── A fake D1 that is real SQLite underneath ─────────────────────────────────

type SqliteStatement = { get(...p: unknown[]): unknown; run(...p: unknown[]): { changes: number | bigint }; all(...p: unknown[]): unknown[] };
type Sqlite = { prepare(sql: string): SqliteStatement; exec(sql: string): void };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

function fakeD1(opts: { failWrites?: boolean } = {}) {
  const sql = new DatabaseSync(":memory:");
  let calls = 0;
  const make = (query: string) => {
    let params: unknown[] = [];
    const exec = <T,>(work: (s: SqliteStatement) => T): T => {
      calls++;
      if (opts.failWrites && /^\s*(INSERT|DELETE|UPDATE)/i.test(query)) throw new Error("D1_ERROR: Network connection lost.");
      return work(sql.prepare(query));
    };
    const stmt = {
      bind(...values: unknown[]) { params = values; return stmt; },
      async first<T>() { return (exec((s) => s.get(...params)) as T | undefined) ?? null; },
      async run() { const r = exec((s) => s.run(...params)); return { meta: { changes: Number(r.changes) } }; },
      async all<T>() { return { results: exec((s) => s.all(...params)) as T[] }; },
    };
    return stmt;
  };
  const db = {
    prepare: make,
    async batch(stmts: { run(): Promise<unknown> }[]) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
  const claims = () =>
    (sql.prepare("SELECT uid, kind FROM booking_claims ORDER BY uid").all() as { uid: string; kind: string }[]).map((r) => ({ ...r }));
  const setting = (key: string) =>
    (sql.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
  return { db: db as unknown as D1Database, sql, claims, setting, calls: () => calls };
}

const modesOf = (owner_alerts: SendMode, nightly_summary: SendMode = "off"): Modes => ({
  ...allModesOff(),
  owner_alerts,
  nightly_summary,
});

type Sent = { to: string; template: string; params: string[] };

/** Everything sendOwnerAlert touches, faked. `sent` is every message that "went". */
function rig(over: { mode?: SendMode; phone?: string; now?: number; db?: D1Database | null; sendResult?: WhatsAppResult } = {}) {
  const d = fakeD1();
  const sent: Sent[] = [];
  const logs: string[] = [];
  const clock = { now: over.now ?? NOW };
  const state = { mode: over.mode ?? "on", result: over.sendResult ?? ({ sent: true, messageId: "wamid.test" } as WhatsAppResult) };
  const deps: AlertDeps = {
    ownerPhone: () => ownerAlertPhone(over.phone ?? OWNER_RAW),
    modes: async () => modesOf(state.mode),
    db: async () => (over.db === undefined ? d.db : over.db),
    send: async (to, template, params) => {
      if (state.result.sent) sent.push({ to, template, params });
      return state.result;
    },
    now: () => clock.now,
    ownerEmails: OWNER_EMAILS,
    log: (l) => logs.push(l),
    error: (l) => logs.push(l),
  };
  return { d, sent, logs, clock, state, deps };
}

const key = (k: string): AlertOpts => ({ dedupeKey: k });

// ── The number ───────────────────────────────────────────────────────────────

test("the alert number comes from OWNER_ALERT_PHONE, and anything unusable means none", () => {
  assert.equal(OWNER_ALERT_PHONE_ENV, "OWNER_ALERT_PHONE");
  assert.equal(ownerAlertPhone(OWNER_RAW), OWNER_TO);
  assert.equal(ownerAlertPhone("+91 99999 00009"), OWNER_TO);
  for (const bad of [undefined, null, "", "   ", "not a number", "12345"]) {
    assert.equal(ownerAlertPhone(bad), "", `${JSON.stringify(bad)} is no number`);
    assert.equal(ownerAlertPhoneStatus(bad), "unset");
  }
  assert.equal(ownerAlertPhoneStatus(OWNER_RAW), "set");
  // Under node --test the variable is not set: the default is "nothing sends".
  if (!process.env[OWNER_ALERT_PHONE_ENV]) assert.equal(ownerAlertPhone(), "");
});

test("no number is written into the new files: it can only come from the env var", () => {
  for (const file of [
    "lib/owner-alert.ts",
    "lib/owner-summary.ts",
    "lib/send-modes.ts",
    "app/api/cron/owner-summary/route.ts",
  ]) {
    assert.doesNotMatch(src(file), /\d{10,}/, `${file} holds a run of ten or more digits`);
  }
  const lib = src("lib/owner-alert.ts");
  assert.match(lib, /process\.env\[OWNER_ALERT_PHONE_ENV\]/);
  assert.doesNotMatch(lib, /BUILT_IN_OWNER_PHONES/, "his test phones are not the alert number");
});

// ── The words ────────────────────────────────────────────────────────────────

test("alertText: the twelve reasons, in the agreed words", () => {
  assert.deepEqual([...ALERT_REASONS], [
    "reply", "ideal_booked", "cancelled", "reschedule_asked", "moved", "delete_request", "did_she_join", "joining_5m",
    "fee_db_unreadable", "fee_sheet_unreadable", "fee_order_failed", "no_time_suits",
  ]);
  for (const reason of ["fee_db_unreadable", "fee_sheet_unreadable"] as const) {
    assert.equal(alertText(reason, null), `The ${CALL_FEE_TEXT} fee could not be read. She was asked to try again`);
  }
  assert.equal(alertText("fee_order_failed", null), `A ${CALL_FEE_TEXT} order could not be made. She was asked to try again`);
  assert.equal(alertText("no_time_suits", "Test Lead"), "No time suits her (Test)");
  assert.equal(alertText("joining_5m", "Test Lead"), "She is joining in 5 minutes (Test)");
  assert.equal(alertText("joining_5m", "Test Lead", "7 pm"), "She is joining in 5 minutes (Test)", "no time is printed for this one");
  assert.equal(alertText("reply", "Test Lead"), "Reply from a booked lead (Test)");
  assert.equal(alertText("ideal_booked", "Test Lead", "7 pm"), "Ideal client booked for 7 pm");
  assert.equal(alertText("ideal_booked", "Test Lead", "Fri 7 pm"), "Ideal client booked for Fri 7 pm");
  assert.equal(alertText("cancelled", "Test Lead", "Fri 7 pm"), "Call cancelled (Test, Fri 7 pm)");
  assert.equal(alertText("reschedule_asked", "Test Lead"), "Reschedule asked (Test)");
  assert.equal(alertText("moved", "Test Lead", "Fri 7 pm"), "Call moved to Fri 7 pm (Test)");
  assert.equal(alertText("delete_request", "Test Lead"), "Delete request (Test)");
  assert.equal(alertText("did_she_join", "Test Lead", "7 pm"), "Did she join? Test, 7 pm. Mark it on Today");
});

test("alertText: with no time to print, the sentence still reads", () => {
  assert.equal(alertText("ideal_booked", "Test Lead"), "Ideal client booked");
  assert.equal(alertText("cancelled", "Test Lead", ""), "Call cancelled (Test)");
  assert.equal(alertText("moved", "Test Lead", null), "Call moved (Test)");
  assert.equal(alertText("did_she_join", "Test Lead"), "Did she join? Test. Mark it on Today");
});

test("the first name: first word, letters only, at most 20 characters, else \"a lead\"", () => {
  assert.equal(alertFirstName("Test Lead"), "Test");
  assert.equal(alertFirstName("  Test   Lead  "), "Test");
  assert.equal(alertFirstName("Test-Lead Sample"), "TestLead");
  assert.equal(alertFirstName("Abcdefghijklmnopqrstuvwxyz Lead"), "Abcdefghijklmnopqrst");
  assert.equal(alertFirstName("टेस्ट लीड"), "टेस्ट", "a name in Devanagari keeps its letters and marks");
  for (const empty of ["", "   ", null, undefined, "9999900001", "12 Test Road", "lead@example.com", "@test", "!!!"]) {
    assert.equal(alertFirstName(empty), "a lead", `${JSON.stringify(empty)} gives no name`);
  }
});

test("alertText never carries a phone, an email, a line break or anything typed after the first word", () => {
  for (const reason of ALERT_REASONS) {
    const hostile = [
      `Test ${HER10} ${LEAD.email} ${BODY}`,
      `${HER10} Test`,
      `${LEAD.email} Test`,
      `Test\n${BODY}`,
      `Test\t${HER10}`,
    ];
    for (const name of hostile) {
      const text = alertText(reason, name, "7 pm\n");
      assert.doesNotMatch(text, /\d{5,}/, `${reason}: no run of digits`);
      assert.doesNotMatch(text, /@/, `${reason}: no email`);
      assert.doesNotMatch(text, /[\n\r\t]/, `${reason}: one line`);
      assert.doesNotMatch(text, /TSH|worried|instead/i, `${reason}: none of her words`);
      assert.ok(text.length <= 80, `${reason}: short`);
    }
  }
});

test("the time of a call: clock time today, the weekday on another day, the date a week or more away", () => {
  assert.equal(alertTime(Date.parse("2026-12-07T13:30:00Z")), "7 pm");
  assert.equal(alertTime(Date.parse("2026-12-07T14:00:00Z")), "7:30 pm");
  assert.equal(alertTime(Date.parse("2026-12-07T03:35:00Z")), "9:05 am");
  assert.equal(alertTime(Date.parse("2026-12-07T18:30:00Z")), "12 am");
  assert.equal(alertTime(Date.parse("2026-12-07T06:30:00Z")), "12 pm");
  assert.equal(alertTime(NaN), "");
  assert.equal(alertTime(null), "");

  const today7pm = Date.parse("2026-12-07T13:30:00Z");
  const fri7pm = Date.parse("2026-12-11T13:30:00Z");
  const farFri = Date.parse("2026-12-18T13:30:00Z");
  assert.equal(alertWhen(today7pm, NOW), "7 pm");
  assert.equal(alertWhen(today7pm, NOW, true), "Mon 7 pm");
  assert.equal(alertWhen(fri7pm, NOW), "Fri 7 pm");
  assert.equal(alertWhen(farFri, NOW), "Fri 18 Dec 7 pm");
  assert.equal(alertWhen(null, NOW), "");
  // 00:30 IST on the 8th is "tomorrow" in India though still the 7th in UTC.
  assert.equal(alertWhen(Date.parse("2026-12-07T19:00:00Z"), NOW), "Tue 12:30 am");
});

// ── The switch, both ways ────────────────────────────────────────────────────

test("switch off: nothing is sent and nothing is claimed", async () => {
  const r = rig({ mode: "off" });
  assert.equal(await sendOwnerAlert("reply", LEAD, key("wamid.A"), r.deps), "off");
  assert.equal(r.sent.length, 0);
  assert.equal(r.d.calls(), 0, "the ledger is not even touched");
});

test("switch on: one message goes, to the alert number only", async () => {
  const r = rig({ mode: "on" });
  assert.equal(await sendOwnerAlert("reply", LEAD, key("wamid.A"), r.deps), "sent");
  assert.deepEqual(r.sent, [{ to: OWNER_TO, template: OWNER_ALERT_TEMPLATE, params: ["Reply from a booked lead (Test)"] }]);
});

test("the recipient is never the lead: every alert, every reason, goes to the alert number", async () => {
  const r = rig({ mode: "on" });
  for (const [i, reason] of ALERT_REASONS.entries()) {
    assert.equal(await sendOwnerAlert(reason, LEAD, { dedupeKey: `k${i}`, startMs: NOW + HOUR }, r.deps), "sent");
  }
  assert.equal(r.sent.length, ALERT_REASONS.length);
  for (const m of r.sent) {
    assert.equal(m.to, OWNER_TO);
    assert.notEqual(m.to, HER);
    assert.ok(!m.to.endsWith(HER10), "never her number");
    assert.equal(m.template, OWNER_ALERT_TEMPLATE);
    assert.equal(m.params.length, 1);
    assert.ok(!m.params[0].includes(HER10) && !m.params[0].includes("lead@example.com"), "never her phone or email");
  }
});

test("alert number unset: nothing is sent even with the switch on", async () => {
  const unset = rig({ mode: "on", phone: "" });
  assert.equal(await sendOwnerAlert("reply", LEAD, key("wamid.A"), unset.deps), "off");
  assert.equal(unset.sent.length, 0);
  assert.equal(unset.d.calls(), 0);
  // The same call with the number set goes.
  const set = rig({ mode: "on" });
  assert.equal(await sendOwnerAlert("reply", LEAD, key("wamid.A"), set.deps), "sent");
});

test("switch \"owner\": an ordinary lead is not covered", async () => {
  const r = rig({ mode: "owner" });
  assert.equal(await sendOwnerAlert("reply", LEAD, key("wamid.A"), r.deps), "not_covered");
  assert.equal(r.sent.length, 0);
  assert.equal(r.d.calls(), 0, "nothing was claimed for her");
});

test("switch \"owner\": his own test identity is covered, and it still goes to the alert number", async () => {
  const r = rig({ mode: "owner" });
  assert.equal(await sendOwnerAlert("reply", OWNER_TEST, key("wamid.A"), r.deps), "sent");
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0].to, OWNER_TO);
});

test("an unreadable switch is off: the default switches (no database) send nothing", async () => {
  const r = rig();
  const deps = { ...r.deps, modes: undefined };
  assert.equal(await sendOwnerAlert("reply", LEAD, key("wamid.A"), deps), "off");
  assert.equal(r.sent.length, 0);
});

// ── Once only ────────────────────────────────────────────────────────────────

test("the same dedupe key twice sends once; a different key sends again", async () => {
  const r = rig();
  assert.equal(await sendOwnerAlert("cancelled", LEAD, key("bk_1:cancelled"), r.deps), "sent");
  assert.equal(await sendOwnerAlert("cancelled", LEAD, key("bk_1:cancelled"), r.deps), "duplicate");
  assert.equal(r.sent.length, 1);
  assert.equal(await sendOwnerAlert("moved", LEAD, key("bk_1:moved"), r.deps), "sent");
  assert.equal(r.sent.length, 2);
  assert.ok(r.d.claims().every((c) => c.kind === OWNER_ALERT_CLAIM_KIND));
});

test("no dedupe key, or no ledger: nothing is sent", async () => {
  const noKey = rig();
  assert.equal(await sendOwnerAlert("reply", LEAD, key(""), noKey.deps), "no_key");
  assert.equal(await sendOwnerAlert("reply", LEAD, key("   "), noKey.deps), "no_key");
  assert.equal(noKey.sent.length, 0);

  const noDb = rig({ db: null });
  assert.equal(await sendOwnerAlert("reply", LEAD, key("wamid.A"), noDb.deps), "no_ledger");
  assert.equal(noDb.sent.length, 0);

  const broken = fakeD1({ failWrites: true });
  const failing = rig({ db: broken.db });
  const original = console.error;
  console.error = () => {};
  try {
    assert.equal(await sendOwnerAlert("reply", LEAD, key("wamid.A"), failing.deps), "no_ledger");
  } finally {
    console.error = original;
  }
  assert.equal(failing.sent.length, 0);
});

test("the quiet period: a second reply from the same woman inside the 30-minute block is silent", async () => {
  // Start of a block, so "inside the block" is exact.
  const start = Math.floor(NOW / REPLY_QUIET_MS) * REPLY_QUIET_MS;
  const r = rig({ now: start });
  const reply = (id: string) => ({ dedupeKey: id, quiet: true });
  assert.equal(await sendOwnerAlert("reply", LEAD, reply("wamid.1"), r.deps), "sent");
  r.clock.now = start + 29 * MIN;
  assert.equal(await sendOwnerAlert("reply", LEAD, reply("wamid.2"), r.deps), "quiet");
  assert.equal(r.sent.length, 1);
  // The same message redelivered stays silent too.
  assert.equal(await sendOwnerAlert("reply", LEAD, reply("wamid.2"), r.deps), "duplicate");
});

test("the quiet period lets through: the next block, and another woman in the same block", async () => {
  const start = Math.floor(NOW / REPLY_QUIET_MS) * REPLY_QUIET_MS;
  const r = rig({ now: start });
  const reply = (id: string) => ({ dedupeKey: id, quiet: true });
  assert.equal(await sendOwnerAlert("reply", LEAD, reply("wamid.1"), r.deps), "sent");
  assert.equal(await sendOwnerAlert("reply", { ...LEAD, phone: "9999900002" }, reply("wamid.2"), r.deps), "sent");
  r.clock.now = start + REPLY_QUIET_MS;
  assert.equal(await sendOwnerAlert("reply", LEAD, reply("wamid.3"), r.deps), "sent");
  assert.equal(r.sent.length, 3);
  // A booking event is never held by the quiet period.
  assert.equal(await sendOwnerAlert("cancelled", LEAD, key("bk_1:cancelled"), r.deps), "sent");
});

test("the quiet key holds a hash of her number, never the number", async () => {
  const k = await replyQuietKey(HER, NOW);
  assert.match(k, /^[0-9a-f]{16,}:reply:\d+$/);
  assert.ok(!k.includes(HER10));
  assert.equal(k, await replyQuietKey(HER10, NOW), "the country code does not change the key");
  assert.equal(await replyQuietKey("", NOW), "");
  const r = rig();
  await sendOwnerAlert("reply", LEAD, { dedupeKey: "wamid.1", quiet: true }, r.deps);
  for (const c of r.d.claims()) assert.ok(!c.uid.includes(HER10), "no claim row holds her number");
});

test("the daily cap: alert 30 goes, alert 31 does not, and tomorrow starts again", async () => {
  const r = rig();
  for (let i = 1; i <= DAILY_ALERT_CAP; i++) {
    assert.equal(await sendOwnerAlert("cancelled", LEAD, key(`bk_${i}:cancelled`), r.deps), "sent", `alert ${i}`);
  }
  assert.equal(r.sent.length, DAILY_ALERT_CAP);
  assert.equal(r.d.setting(alertCounterKey(NOW)), String(DAILY_ALERT_CAP));

  assert.equal(await sendOwnerAlert("cancelled", LEAD, key("bk_31:cancelled"), r.deps), "capped");
  assert.equal(await sendOwnerAlert("cancelled", LEAD, key("bk_32:cancelled"), r.deps), "capped");
  assert.equal(r.sent.length, DAILY_ALERT_CAP, "nothing past the cap was sent");
  assert.equal(r.d.setting(alertCounterKey(NOW)), String(DAILY_ALERT_CAP), "the counter stops at the cap");
  assert.ok(r.logs.some((l) => l.includes("daily cap")), "the cap is logged");

  r.clock.now = NOW + 24 * HOUR;
  assert.equal(await sendOwnerAlert("cancelled", LEAD, key("bk_33:cancelled"), r.deps), "sent");
  assert.equal(r.d.setting(alertCounterKey(r.clock.now)), "1");
});

test("the daily counter is keyed by the Indian day and counts one at a time", async () => {
  assert.equal(alertCounterKey(Date.parse("2026-12-07T18:29:00Z")), "alerts:20261207");
  assert.equal(alertCounterKey(Date.parse("2026-12-07T18:30:00Z")), "alerts:20261208");
  const d = fakeD1();
  assert.equal(await takeDailyAlertSlot(d.db, NOW), "ok");
  assert.equal(await takeDailyAlertSlot(d.db, NOW), "ok");
  assert.equal(d.setting(alertCounterKey(NOW)), "2");
});

test("an alert about the alert number itself never sends (no loop)", async () => {
  const r = rig();
  for (const phone of [OWNER_RAW, OWNER_TO, `+${OWNER_TO}`]) {
    assert.equal(await sendOwnerAlert("reply", { name: "Test Lead", phone }, key(`wamid.${phone}`), r.deps), "from_owner");
  }
  assert.equal(r.sent.length, 0);
  assert.equal(r.d.calls(), 0);
  // The same alert about another number goes.
  assert.equal(await sendOwnerAlert("reply", LEAD, key("wamid.A"), r.deps), "sent");
});

test("a send Meta refuses frees the claim, so the next delivery can try again", async () => {
  const r = rig({ sendResult: { sent: false, error: "(#132001) Template name does not exist" } });
  assert.equal(await sendOwnerAlert("reply", LEAD, { dedupeKey: "wamid.A", quiet: true }, r.deps), "send_failed");
  assert.deepEqual(r.d.claims(), [], "both the message claim and the quiet claim are released");
  r.state.result = { sent: true, messageId: "wamid.ok" };
  assert.equal(await sendOwnerAlert("reply", LEAD, { dedupeKey: "wamid.A", quiet: true }, r.deps), "sent");
  assert.equal(r.sent.length, 1);
});

test("a sender that throws is swallowed and reported as a failed send", async () => {
  const r = rig();
  const deps: AlertDeps = { ...r.deps, send: async () => { throw new Error("network down"); } };
  assert.equal(await sendOwnerAlert("reply", LEAD, key("wamid.A"), deps), "send_failed");
  assert.deepEqual(r.d.claims(), []);
});

test("the log says the reason and the outcome, never a name, a number or her words", async () => {
  const r = rig();
  await sendOwnerAlert("reply", LEAD, { dedupeKey: "wamid.A", quiet: true }, r.deps);
  await sendOwnerAlert("reply", LEAD, { dedupeKey: "wamid.A", quiet: true }, r.deps);
  assert.deepEqual(r.logs, ["[owner-alert] reason=reply outcome=sent", "[owner-alert] reason=reply outcome=duplicate"]);
});

test("the real sender is asked not to mirror the alert into the Messages tab", () => {
  const lib = src("lib/owner-alert.ts");
  assert.match(lib, /sendWhatsAppTemplate\(recipient, template, params, undefined, undefined, false\)/);
  assert.equal(OWNER_ALERT_TEMPLATE, "owner_alert_v1");
  assert.doesNotMatch(lib, /owner_daily_summary_v1/, "the summary rides on owner_alert_v1");
});

// ── A reply from a booked lead ───────────────────────────────────────────────

function delivery(...messages: WaInbound[]): WaWebhook {
  return { entry: [{ changes: [{ value: { messages } }] }] } as WaWebhook;
}
const text = (from: string, body: string, id = "wamid.in1"): WaInbound => ({ from, id, type: "text", text: { body } });

function booking(over: Partial<UpcomingBooking> = {}): UpcomingBooking {
  return {
    uid: "bk_1",
    startMs: NOW + 2 * HOUR,
    status: "accepted",
    eventSlug: "60min",
    phones: [HER10],
    name: "Test Lead",
    email: "lead@example.com",
    rescheduledFromUid: "",
    ...over,
  };
}

type AlertCall = { reason: AlertReason; who: AlertWho; opts: AlertOpts };

function replyRig(over: { mode?: SendMode; phone?: string; bookings?: UpcomingBooking[] | null } = {}) {
  const calls: AlertCall[] = [];
  const reads = { bookings: 0, modes: 0 };
  const deps = {
    readBookings: async () => {
      reads.bookings++;
      return over.bookings === undefined ? [booking()] : over.bookings;
    },
    alert: async (reason: AlertReason, who: AlertWho, opts: AlertOpts): Promise<AlertOutcome> => {
      calls.push({ reason, who, opts });
      return "sent";
    },
    ownerPhone: () => ownerAlertPhone(over.phone ?? OWNER_RAW),
    modes: async () => {
      reads.modes++;
      return modesOf(over.mode ?? "on");
    },
    now: () => NOW,
  };
  return { calls, reads, deps };
}

test("reply: free text from a booked woman gives exactly one alert", async () => {
  const r = replyRig();
  const out = await runOwnerAlerts(delivery(text(HER, BODY)), { trusted: true }, r.deps);
  assert.deepEqual(out, [{ result: "sent" }]);
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].reason, "reply");
  assert.equal(r.calls[0].opts.dedupeKey, "wamid.in1", "claimed on the inbound message id");
  assert.equal(r.calls[0].opts.quiet, true);
  assert.equal(r.calls[0].who.name, "Test Lead", "the name comes from her booking, not her message");
  assert.equal(r.reads.bookings, 1);
});

test("reply: end to end, the message that goes holds her first name and none of her words", async () => {
  const d = fakeD1();
  const sent: Sent[] = [];
  const alert = (reason: AlertReason, who: AlertWho, opts: AlertOpts) =>
    sendOwnerAlert(reason, who, opts, {
      ownerPhone: () => OWNER_TO,
      db: async () => d.db,
      send: async (to, template, params) => { sent.push({ to, template, params }); return { sent: true }; },
      now: () => NOW,
      log: () => {},
    });
  const r = replyRig();
  const body = delivery(text(HER, BODY, "wamid.in1"), text(HER, "and one more thing", "wamid.in2"));
  await runOwnerAlerts(body, { trusted: true }, { ...r.deps, alert });
  // Meta redelivers the same webhook: still one alert.
  await runOwnerAlerts(body, { trusted: true }, { ...r.deps, alert });
  assert.deepEqual(sent, [{ to: OWNER_TO, template: OWNER_ALERT_TEMPLATE, params: ["Reply from a booked lead (Test)"] }]);
});

test("reply: an untrusted delivery gives nothing, and reads nothing", async () => {
  const r = replyRig();
  const out = await runOwnerAlerts(delivery(text(HER, BODY)), { trusted: false }, r.deps);
  assert.deepEqual(out, [{ result: "untrusted" }]);
  assert.equal(r.calls.length, 0);
  assert.deepEqual(r.reads, { bookings: 0, modes: 0 });
});

test("reply: a button tap gives nothing", async () => {
  const r = replyRig();
  const taps: WaInbound[] = [
    { from: HER, id: "wamid.t1", type: "button", button: { text: "Confirm my call", payload: "Confirm my call" } },
    { from: HER, id: "wamid.t2", type: "button", button: { text: "I need to reschedule" } },
    { from: HER, id: "wamid.t3", type: "interactive", interactive: { button_reply: { id: "report_yes", title: "Yes" } } },
    { from: HER, id: "wamid.t4", type: "reaction" },
  ];
  for (const tap of taps) {
    assert.deepEqual(replyAlertCandidatesOf(delivery(tap), OWNER_TO), [], `${tap.type} ${tap.id}`);
    assert.deepEqual(await runOwnerAlerts(delivery(tap), { trusted: true }, r.deps), []);
  }
  assert.equal(r.calls.length, 0);
  assert.deepEqual(r.reads, { bookings: 0, modes: 0 }, "nothing is read for a delivery with no typed message");
});

test("reply: STOP, START and DELETE give nothing; an ordinary sentence with those words does", async () => {
  const r = replyRig();
  for (const word of ["STOP", "stop", "Stop.", "START", "start", "DELETE", "delete", "Delete my data"]) {
    assert.deepEqual(await runOwnerAlerts(delivery(text(HER, word)), { trusted: true }, r.deps), [], word);
  }
  assert.equal(r.calls.length, 0);
  const out = await runOwnerAlerts(delivery(text(HER, "When do we start? Please do not delete my slot")), { trusted: true }, r.deps);
  assert.deepEqual(out, [{ result: "sent" }]);
  assert.equal(r.calls.length, 1);
});

test("reply: the booked page's confirm sentence gives nothing; any other typed message from her still does", async () => {
  const sentence = (name: string, date: string, time: string) =>
    decodeURIComponent(confirmCallWhatsAppHref(name, date, time, "").split("?text=")[1]);
  const r = replyRig();
  // Blocked: the page's own words, with or without the optional parts, and with a line of her own added.
  for (const body of [
    sentence("Test Lead", "Saturday, 12 December 2026", "10:00 am"),
    sentence("", "", ""),
    `${sentence("Test Lead", "", "")} See you then.`,
    "confirming  i will be there.",
  ]) {
    assert.deepEqual(replyAlertCandidatesOf(delivery(text(HER, body)), OWNER_TO), [], body);
    assert.deepEqual(await runOwnerAlerts(delivery(text(HER, body)), { trusted: true }, r.deps), [], body);
  }
  assert.equal(r.calls.length, 0);
  assert.deepEqual(r.reads, { bookings: 0, modes: 0 }, "nothing is read for the confirm sentence");

  // Passes: words that only look like it.
  for (const body of ["I booked my call", "Hi Swapnil, I booked my call for Saturday.", "I will be there"]) {
    assert.equal(replyAlertCandidatesOf(delivery(text(HER, body)), OWNER_TO).length, 1, body);
  }
  assert.deepEqual(await runOwnerAlerts(delivery(text(HER, "I booked my call")), { trusted: true }, r.deps), [{ result: "sent" }]);
  assert.equal(r.calls.length, 1);

  // The sentence and then a real message in one delivery: the real one is the candidate.
  const both = delivery(text(HER, sentence("Test Lead", "", ""), "wamid.c1"), text(HER, BODY, "wamid.c2"));
  assert.deepEqual(replyAlertCandidatesOf(both, OWNER_TO).map((c) => c.messageId), ["wamid.c2"]);
});

test("reply: free text from a woman with no upcoming booking gives nothing", async () => {
  const none = replyRig({ bookings: [] });
  assert.deepEqual(await runOwnerAlerts(delivery(text(HER, BODY)), { trusted: true }, none.deps), [{ result: "no_booking" }]);
  assert.equal(none.calls.length, 0);

  // Someone else's booking, a cancelled one, another event, and one long past are not hers.
  const notHers = replyRig({
    bookings: [
      booking({ uid: "bk_other", phones: ["9999900002"] }),
      booking({ uid: "bk_cancelled", status: "cancelled" }),
      booking({ uid: "bk_paid", eventSlug: "programme-call" }),
      booking({ uid: "bk_old", startMs: NOW - 5 * HOUR }),
    ],
  });
  assert.deepEqual(await runOwnerAlerts(delivery(text(HER, BODY)), { trusted: true }, notHers.deps), [{ result: "no_booking" }]);
  assert.equal(notHers.calls.length, 0);
});

test("reply: a call that started within the last two hours still counts as booked", () => {
  assert.equal(liveBookingFor([booking({ startMs: NOW - 90 * MIN })], HER, NOW)?.uid, "bk_1");
  assert.equal(liveBookingFor([booking({ startMs: NOW - 121 * MIN })], HER, NOW), null);
  const two = [booking({ uid: "later", startMs: NOW + 30 * HOUR }), booking({ uid: "sooner", startMs: NOW + HOUR })];
  assert.equal(liveBookingFor(two, HER, NOW)?.uid, "sooner");
});

test("reply: a photo or a document from a booked woman alerts too", async () => {
  for (const type of ["image", "document", "audio", "video", "sticker"]) {
    const r = replyRig();
    const m = { from: HER, id: `wamid.${type}`, type, [type]: { id: "media_1" } } as WaInbound;
    assert.deepEqual(await runOwnerAlerts(delivery(m), { trusted: true }, r.deps), [{ result: "sent" }], type);
  }
});

test("reply: a message from the alert number itself never alerts", async () => {
  const r = replyRig({ bookings: [booking({ phones: ["9999900009"] })] });
  assert.deepEqual(replyAlertCandidatesOf(delivery(text(OWNER_TO, "testing")), OWNER_TO), []);
  assert.deepEqual(await runOwnerAlerts(delivery(text(OWNER_TO, "testing")), { trusted: true }, r.deps), []);
  assert.equal(r.calls.length, 0);
  // The same message from any other booked number does.
  assert.equal(replyAlertCandidatesOf(delivery(text(HER, "testing")), OWNER_TO).length, 1);
});

test("reply: switch off reads no bookings; alert number unset reads nothing at all", async () => {
  const off = replyRig({ mode: "off" });
  assert.deepEqual(await runOwnerAlerts(delivery(text(HER, BODY)), { trusted: true }, off.deps), [{ result: "off" }]);
  assert.deepEqual(off.reads, { bookings: 0, modes: 1 });
  assert.equal(off.calls.length, 0);

  const unset = replyRig({ phone: "" });
  assert.deepEqual(await runOwnerAlerts(delivery(text(HER, BODY)), { trusted: true }, unset.deps), [{ result: "off" }]);
  assert.deepEqual(unset.reads, { bookings: 0, modes: 0 });
  assert.equal(unset.calls.length, 0);
});

test("reply: Cal.com unreadable gives nothing; one alert per sender; a cap per request", async () => {
  const down = replyRig({ bookings: null });
  assert.deepEqual(await runOwnerAlerts(delivery(text(HER, BODY)), { trusted: true }, down.deps), [{ result: "cal_unavailable" }]);
  assert.equal(down.calls.length, 0);

  const twice = replyRig();
  await runOwnerAlerts(delivery(text(HER, "one", "wamid.1"), text(HER, "two", "wamid.2")), { trusted: true }, twice.deps);
  assert.equal(twice.calls.length, 1, "two messages from one woman in a delivery are one alert");
  assert.equal(twice.calls[0].opts.dedupeKey, "wamid.1");

  const senders = Array.from({ length: MAX_REPLY_ALERTS_PER_REQUEST + 2 }, (_, i) => `99999001${String(i).padStart(2, "0")}`);
  const many = replyRig({ bookings: senders.map((p, i) => booking({ uid: `bk_${i}`, phones: [p] })) });
  const out = await runOwnerAlerts(delivery(...senders.map((p, i) => text(`91${p}`, "hello", `wamid.${i}`))), { trusted: true }, many.deps);
  assert.equal(many.calls.length, MAX_REPLY_ALERTS_PER_REQUEST);
  assert.equal(out.filter((o) => o.result === "over_cap").length, 2);
  assert.equal(many.reads.bookings, 1, "Cal.com is read once for the whole delivery");
});

test("reply: a malformed body never throws", async () => {
  const r = replyRig();
  for (const body of [null, undefined, {}, { entry: "x" }, { entry: [{ changes: [{ value: { messages: "x" } }] }] }]) {
    assert.deepEqual(await runOwnerAlerts(body as WaWebhook, { trusted: true }, r.deps), []);
  }
});

// ── "Did she join?" ──────────────────────────────────────────────────────────

const startedAgo = (minutes: number, over: Partial<UpcomingBooking> = {}) => booking({ startMs: NOW - minutes * MIN, ...over });

test("did she join: due only between 65 and 95 minutes after the start, once the 60-minute call is over", () => {
  assert.equal(JOIN_CHECK_MIN_MINUTES, 65);
  assert.equal(JOIN_CHECK_MAX_MINUTES, 95);
  assert.ok(JOIN_CHECK_MIN_MINUTES > CALL_MINUTES, "never while the call is on");
  const due = (minutes: number) => joinChecksDue([startedAgo(minutes)], NOW, OWNER_EMAILS).length;
  assert.equal(due(20), 0, "she is on the call");
  assert.equal(due(64), 0);
  assert.equal(due(65), 1);
  assert.equal(due(80), 1);
  assert.equal(due(95), 1);
  assert.equal(due(96), 0);
  assert.equal(due(-10), 0, "a call still ahead is not due");
  assert.deepEqual(joinChecksDue(null, NOW), []);
});

test("did she join: a cancelled call, another event and his own test booking are skipped; a real one is not", () => {
  const list = [
    startedAgo(70, { uid: "real" }),
    startedAgo(70, { uid: "cancelled", status: "cancelled" }),
    startedAgo(70, { uid: "paid", eventSlug: "programme-call" }),
    startedAgo(70, { uid: "owner", name: "Sample Tester", email: "owner@example.com" }),
    startedAgo(70, { uid: "real" }),
  ];
  assert.deepEqual(joinChecksDue(list, NOW, OWNER_EMAILS).map((b) => b.uid), ["real"]);
});

function joinRig(over: { mode?: SendMode; phone?: string } = {}) {
  const calls: AlertCall[] = [];
  const reads = { modes: 0 };
  const deps = {
    alert: async (reason: AlertReason, who: AlertWho, opts: AlertOpts): Promise<AlertOutcome> => {
      calls.push({ reason, who, opts });
      return "sent";
    },
    ownerPhone: () => ownerAlertPhone(over.phone ?? OWNER_RAW),
    modes: async () => {
      reads.modes++;
      return modesOf(over.mode ?? "on");
    },
    now: () => NOW,
    ownerEmails: OWNER_EMAILS,
  };
  return { calls, reads, deps };
}

test("did she join: one alert per due call, keyed by the booking uid, with the slot time", async () => {
  const r = joinRig();
  const out = await runJoinAlerts([startedAgo(70, { uid: "bk_7" })], r.deps);
  assert.deepEqual(out, { due: 1, sent: 1 });
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].reason, "did_she_join");
  assert.equal(r.calls[0].opts.dedupeKey, "bk_7:did_she_join");
  assert.equal(r.calls[0].opts.startMs, NOW - 70 * MIN);
});

test("did she join: nothing due reads nothing; switch off or number unset sends nothing", async () => {
  const idle = joinRig();
  assert.deepEqual(await runJoinAlerts([startedAgo(5)], idle.deps), { due: 0, sent: 0 });
  assert.deepEqual(await runJoinAlerts(null, idle.deps), { due: 0, sent: 0 });
  assert.equal(idle.reads.modes, 0);

  const off = joinRig({ mode: "off" });
  assert.deepEqual(await runJoinAlerts([startedAgo(70)], off.deps), { due: 1, sent: 0 });
  assert.equal(off.calls.length, 0);

  const unset = joinRig({ phone: "" });
  assert.deepEqual(await runJoinAlerts([startedAgo(70)], unset.deps), { due: 1, sent: 0 });
  assert.equal(unset.calls.length, 0);
  assert.equal(unset.reads.modes, 0);
});

test("did she join: the poll's send budget is asked first; when it says no, nothing is sent", async () => {
  const no = joinRig();
  let asked = 0;
  const out = await runJoinAlerts([startedAgo(70)], { ...no.deps, takeSend: () => { asked++; return false; } });
  assert.deepEqual(out, { due: 1, sent: 0 });
  assert.equal(asked, 1);
  assert.equal(no.calls.length, 0);

  const yes = joinRig();
  const out2 = await runJoinAlerts([startedAgo(70)], { ...yes.deps, takeSend: () => true });
  assert.deepEqual(out2, { due: 1, sent: 1 });
  assert.equal(yes.calls.length, 1);
});

test("did she join: at most two alerts in one run", async () => {
  const r = joinRig();
  const list = [1, 2, 3, 4].map((n) => startedAgo(70, { uid: `bk_${n}`, phones: [`999990010${n}`] }));
  const out = await runJoinAlerts(list, r.deps);
  assert.equal(MAX_JOIN_ALERTS_PER_RUN, 2);
  assert.deepEqual(out, { due: 4, sent: 2 });
  assert.deepEqual(r.calls.map((c) => c.opts.dedupeKey), ["bk_1:did_she_join", "bk_2:did_she_join"]);
});

test("did she join: end to end, six polls in the window send one message", async () => {
  const d = fakeD1();
  const sent: Sent[] = [];
  let now = NOW;
  const started = [booking({ uid: "bk_9", startMs: NOW - 66 * MIN })];
  for (let poll = 0; poll < 6; poll++) {
    const at = now;
    await runJoinAlerts(started, {
      ownerPhone: () => OWNER_TO,
      modes: async () => modesOf("on"),
      now: () => at,
      ownerEmails: OWNER_EMAILS,
      alert: (reason, who, opts) =>
        sendOwnerAlert(reason, who, opts, {
          ownerPhone: () => OWNER_TO,
          db: async () => d.db,
          send: async (to, template, params) => { sent.push({ to, template, params }); return { sent: true }; },
          now: () => at,
          ownerEmails: OWNER_EMAILS,
          log: () => {},
        }),
    });
    now += 5 * MIN;
  }
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, OWNER_TO);
  // The slot was 66 minutes before 15:30 IST.
  assert.deepEqual(sent[0].params, ["Did she join? Test, 2:24 pm. Mark it on Today"]);
});

/** One raw Cal.com booking, as the poll's window read returns it. */
const rawCall = (uid: string, startMs: number, status = "accepted") => ({
  uid,
  status,
  start: new Date(startMs).toISOString(),
  eventType: { slug: "60min" },
  attendees: [{ name: "Test Lead", email: "lead@example.com", phoneNumber: "+919000000001" }],
});

/**
 * The poll, every five minutes from `from` to `to` minutes after NOW, exactly
 * as the route chains it: raw bookings, startedCallsOf, runJoinAlerts, the
 * real sendOwnerAlert on a real ledger. Returns the minutes an alert went.
 */
async function pollJoin(
  rawAt: (minute: number) => unknown[],
  over: { from?: number; to?: number; db?: D1Database; takeSend?: (minute: number) => boolean } = {},
): Promise<number[]> {
  const db = over.db ?? fakeD1().db;
  const went: number[] = [];
  for (let minute = over.from ?? 0; minute <= (over.to ?? 120); minute += 5) {
    const at = NOW + minute * MIN;
    await runJoinAlerts(startedCallsOf(rawAt(minute), at), {
      ownerPhone: () => OWNER_TO,
      modes: async () => modesOf("on"),
      now: () => at,
      ownerEmails: OWNER_EMAILS,
      ...(over.takeSend ? { takeSend: () => over.takeSend!(minute) } : {}),
      alert: (reason, who, opts) =>
        sendOwnerAlert(reason, who, opts, {
          ownerPhone: () => OWNER_TO,
          db: async () => db,
          send: async () => { went.push(minute); return { sent: true }; },
          now: () => at,
          ownerEmails: OWNER_EMAILS,
          log: () => {},
        }),
    });
  }
  return went;
}

test("did she join: a call that started 70 minutes ago gets through the whole chain; 64 and 96 minutes do not", async () => {
  const chain = async (minutes: number) => {
    const started = startedCallsOf([rawCall("bk_1", NOW - minutes * MIN)], NOW);
    const r = joinRig();
    const out = await runJoinAlerts(started, r.deps);
    return { started: started.length, due: joinChecksDue(started, NOW, OWNER_EMAILS).length, sent: out.sent, calls: r.calls.length };
  };
  assert.deepEqual(await chain(70), { started: 1, due: 1, sent: 1, calls: 1 });
  assert.deepEqual(await chain(64), { started: 1, due: 0, sent: 0, calls: 0 });
  assert.deepEqual(await chain(96), { started: 0, due: 0, sent: 0, calls: 0 });
});

test("did she join: polls every five minutes from the start to two hours on send one alert, after the call", async () => {
  assert.deepEqual(await pollJoin(() => [rawCall("bk_1", NOW)]), [65]);
  // Polls that fall between the five-minute marks still land in the window.
  assert.deepEqual(await pollJoin(() => [rawCall("bk_1", NOW)], { from: 3 }), [68]);
});

test("did she join: a call already asked about under an earlier window is not asked about again", async () => {
  const d = fakeD1();
  await sendOwnerAlert("did_she_join", LEAD, { dedupeKey: "bk_1:did_she_join", startMs: NOW }, {
    ownerPhone: () => OWNER_TO, modes: async () => modesOf("on"), db: async () => d.db,
    send: async () => ({ sent: true }), now: () => NOW + 15 * MIN, ownerEmails: OWNER_EMAILS, log: () => {},
  });
  assert.deepEqual(d.claims(), [{ uid: "bk_1:did_she_join", kind: OWNER_ALERT_CLAIM_KIND }]);
  assert.deepEqual(await pollJoin(() => [rawCall("bk_1", NOW)], { from: 20, db: d.db }), []);
});

test("did she join: a run with no send budget left leaves the call for the next poll", async () => {
  assert.deepEqual(await pollJoin(() => [rawCall("bk_1", NOW)], { takeSend: (minute) => minute >= 90 }), [90]);
});

test("did she join: a moved call is asked about once, at its new time only", async () => {
  // Moved half an hour in, to a slot an hour after the first: Cal.com cancels the old uid and makes a new one.
  const raw = (minute: number) =>
    minute < 30
      ? [rawCall("bk_old", NOW)]
      : [rawCall("bk_old", NOW, "cancelled"), rawCall("bk_new", NOW + 60 * MIN)];
  assert.deepEqual(await pollJoin(raw, { to: 240 }), [125]);
});

test("the calls that started inside the join window's look-back, from raw Cal.com bookings, once per uid", () => {
  const iso = (ms: number) => new Date(ms).toISOString();
  const raw = [
    { uid: "a", status: "accepted", start: iso(NOW - 20 * MIN), eventType: { slug: "60min" }, attendees: [{ name: "Test Lead", email: "lead@example.com", phoneNumber: "+919999900001" }] },
    { uid: "a", status: "accepted", start: iso(NOW - 20 * MIN), attendees: [{ name: "Test Lead" }] },
    { uid: "ahead", status: "accepted", start: iso(NOW + 20 * MIN), attendees: [{ name: "Test Lead" }] },
    { uid: "edge", status: "accepted", start: iso(NOW - JOIN_CHECK_MAX_MINUTES * MIN), attendees: [{ name: "Test Lead" }] },
    { uid: "old", status: "accepted", start: iso(NOW - (JOIN_CHECK_MAX_MINUTES + 1) * MIN), attendees: [{ name: "Test Lead" }] },
    { uid: "", status: "accepted", start: iso(NOW - 20 * MIN) },
    { uid: "nodate", status: "accepted" },
    null,
  ];
  const started = startedCallsOf(raw, NOW);
  assert.deepEqual(started.map((b) => b.uid), ["a", "edge"]);
  assert.deepEqual(started[0].phones, [HER10]);
  assert.deepEqual(startedCallsOf(null, NOW), []);
  assert.deepEqual(startedCallsOf(undefined, NOW), []);
});

test("the once-only key of a booking event", () => {
  assert.equal(bookingAlertKey("bk_1", "cancelled"), "bk_1:cancelled");
  assert.equal(bookingAlertKey(" bk_1 ", "moved"), "bk_1:moved");
  assert.equal(bookingAlertKey("", "cancelled"), "", "no uid, no key, so no alert");
});

// ── Where the routes call it ─────────────────────────────────────────────────

test("the WhatsApp webhook registers the reply alert in after(), for a trusted delivery only", () => {
  const route = src("app/api/whatsapp-webhook/route.ts");
  const gate = route.indexOf("if (gate.trusted && replyAlertCandidatesOf(body, ownerAlertPhone()).length) {");
  const job = route.indexOf("await runOwnerAlerts(body, { trusted: gate.trusted }, { readBookings: readUpcoming });");
  assert.ok(gate > 0, "registered only when trusted and a typed message is present");
  const afterAt = route.indexOf("after(async () => {", gate);
  assert.ok(afterAt > gate && afterAt < job, "the job runs inside after()");
  assert.doesNotMatch(route, /^\s*(void\s+)?runOwnerAlerts\(/m, "never a bare promise");
  // The reschedule tap tells him too, from inside that job's own after().
  const resched = route.indexOf("await runRescheduleReplies(");
  const asked = route.indexOf('"reschedule_asked"', resched);
  assert.ok(resched > 0 && asked > resched && asked < route.indexOf("[reschedule-reply] threw", resched));
});

test("the Cal.com webhook alerts for an ideal client only after the stamp landed, on a signed post, inside after()", () => {
  const route = src("app/api/cal-webhook/route.ts");
  const stamp = route.indexOf("const stamped = await stampIdealClientOnSheet(");
  const guard = route.indexOf("if (stamped === 'stamped' && sig === 'valid') {", stamp);
  const alert = route.indexOf("'ideal_booked'", guard);
  const registered = route.indexOf("after(qualifyBooking)");
  assert.ok(stamp > 0 && guard > stamp && alert > guard && alert < registered);
  // Not for his own test bookings: the alert sits in the branch a test code never reaches.
  const testBranch = route.indexOf("if (testCode) {", route.indexOf("const qualifyBooking = async () => {"));
  assert.ok(testBranch > 0 && testBranch < guard);
  assert.match(route, /bookingAlertKey\(uid, 'ideal_booked'\)/);
});

test("the poll sends \"Did she join?\" after every message to a lead, through the same send budget, and never on a dry run", () => {
  const cron = src("app/api/cron/payment-reminder/route.ts");
  const lastLeadSend = cron.lastIndexOf("await writeStamps(stageStamps);");
  const join = cron.indexOf("const ownerAlerts = await runJoinAlerts(startedCalls, { takeSend });");
  const dry = cron.indexOf("if (dryRun) {");
  const idle = cron.indexOf("const ownerAlerts = await runJoinAlerts(startedCalls);");
  assert.ok(lastLeadSend > 0 && join > lastLeadSend, "last in the run");
  assert.ok(dry > 0 && idle > dry && join > dry, "both calls sit after the dry run has returned");
  assert.equal([...cron.matchAll(/runJoinAlerts\(/g)].length, 2);
  // No extra Cal.com read: the list comes from the state the poll already built.
  assert.match(cron, /const startedCalls = cal\?\.state\.startedCalls \?\? null;/);
  const lib = src("app/api/admin/_lib.ts");
  assert.match(lib, /state\.startedCalls = startedCallsOf\(/);
  assert.equal([...lib.matchAll(/readRecentCalWindow\(/g)].length, 1, "still one window read");
});

test("the booking webhook's owner alert is wired to the alert sender with a per-booking key", () => {
  const sheet = src("lib/booking-state-sheet.ts");
  assert.match(sheet, /ownerAlert: \(reason, booker\) =>\s*sendOwnerAlert\(/);
  assert.match(sheet, /dedupeKey: bookingAlertKey\(booker\.uid, reason\)/);
  const route = src("app/api/cal-webhook/route.ts");
  assert.match(route, /if \(sig !== 'valid'\) \{[\s\S]{0,260}after\(\(\) => applyBookingState\(trigger, statePayload\)\)/, "signed posts only, inside after()");
});
