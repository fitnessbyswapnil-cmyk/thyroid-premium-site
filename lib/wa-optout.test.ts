/**
 * "Reply STOP any time", end to end in the pieces that decide it: what counts
 * as STOP (and what does not), the D1 list, and how each sender treats an
 * opted-out number. The D1 parts run the real migration on SQLite.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  isStopMessage,
  isStopInbound,
  normalise,
  recordOptOut,
  optedOutSet,
  isOptedOut,
  optOutSkip,
  countOptedOut,
  applyOptOut,
  optOutBlocks,
  isMarketingTemplate,
  OPTED_OUT_GETS_BOOKING_MESSAGES,
} from "./wa-optout.ts";
import { hashKey } from "./journey-store.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";

const NOW = Date.parse("2026-11-30T10:00:00Z");

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb(opts: { migrate?: boolean } = {}) {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  if (opts.migrate !== false) sqlite.exec(readFileSync(new URL("../migrations/0010_wa_optout.sql", import.meta.url), "utf8"));
  let batches = 0;
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) { args = values; return stmt; },
      async first<T>() { return plain(sqlite.prepare(sql).get(...args)) as T | null; },
      async all<T>() { return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] }; },
      async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }; },
    };
    return stmt;
  };
  const db: D1Database = {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      batches++;
      const out = [];
      for (const s of statements) out.push(await s.all<T>());
      return out;
    },
  };
  return { db, sqlite, batches: () => batches };
}
const deps = (db: D1Database, now = NOW) => ({ db: async () => db, now: () => now });

// ── What counts as STOP ──────────────────────────────────────────────────────

test("STOP in every ordinary shape is an opt-out", () => {
  for (const t of ["STOP", "stop", " Stop. ", "STOP!", "stop 🙏", "Unsubscribe", "stop all", "Don't message me", "Stop promotions", "opt-out", "Band karo", "mat bhejo"]) {
    assert.equal(isStopMessage(t), true, t);
  }
});

test("a woman using the word 'stop' in a sentence is not an opt-out", () => {
  for (const t of [
    "I can't stop eating sweets",
    "stop and think, my TSH is 6",
    "How do I stop gaining weight?",
    "Please don't stop the reminders",
    "bus stop",
    "stopped my medicine",
    "",
    "   ",
    "Hi",
  ]) {
    assert.equal(isStopMessage(t), false, t);
  }
  assert.equal(normalise("Don’t   STOP!!"), "dont stop");
});

test("a button tap counts by label or payload; ThyroWell coaching taps never do", () => {
  assert.equal(isStopInbound({ button: { text: "Stop promotions", payload: "Stop promotions" } }), true);
  assert.equal(isStopInbound({ interactive: { button_reply: { id: "STOP", title: "Stop" } } }), true);
  assert.equal(isStopInbound({ text: { body: "stop" } }), true);
  assert.equal(isStopInbound({ text: { body: "I can't stop eating" } }), false);
  // ThyroWell (PR #170) signs its buttons twd:/twm:. Never an opt-out, whatever the label.
  assert.equal(isStopInbound({ button: { payload: "twd:20261108:n:AbC", text: "Stop" } }), false);
  assert.equal(isStopInbound({ interactive: { button_reply: { id: "twm:20261108:f:AbC", title: "stop" } } }), false);
  // A list reply carrying a coaching id is a coaching tap too; a plain one titled Stop is still a STOP.
  assert.equal(isStopInbound({ interactive: { list_reply: { id: "twm:20261108:f:AbC", title: "Stop" } } }), false);
  assert.equal(isStopInbound({ interactive: { list_reply: { id: "row_3", title: "Stop" } } }), true);
  assert.equal(isStopInbound({ button: { payload: "Yes", text: "Yes" } }), false);
  assert.equal(isStopInbound({}), false);
});

// ── Who is skipped ───────────────────────────────────────────────────────────

test("marketing is always withheld; booking messages are withheld while the owner's switch is off", () => {
  assert.equal(OPTED_OUT_GETS_BOOKING_MESSAGES, false);
  assert.equal(optOutBlocks("marketing"), true);
  assert.equal(optOutBlocks("booking"), true);
  assert.equal(optOutBlocks("booking", true), false);
  assert.equal(optOutBlocks("marketing", true), true);
});

test("only approved Utility templates are not marketing; drafts and unknown names count as marketing", () => {
  for (const n of ["booking_confirmed_free_v4", "booking_rescheduled_v2", "booking_cancelled_v2", "call_reminder_24h_v3", "call_reminder_1h_v3", "assessment_result_v2", "booking_confirmed_free_v3", "call_reminder_1h_v2", "call_reminder_24h_v2", "booking_rescheduled_v1", "booking_cancelled_v1", "assessment_result_v1", "booking_confirmed_free_v2", "booking_confirmed_partner_v1", "call_reminder_24h", "call_reminder_1h"]) {
    assert.equal(isMarketingTemplate(n), false, n);
  }
  for (const n of ["free_booking_nudge_v1", "free_booking_nudge_day3_v1", "welcome_lead_score_v2", "welcome_lead_v2", "followup_day1_v1", "call_thank_you_v1", "something_new"]) {
    assert.equal(isMarketingTemplate(n), true, n);
  }
});

test("a bulk list loses its opted-out women and keeps its order; unknown holds marketing, sends booking", () => {
  const rows = [
    { rowNumber: 2, phone: "9876543210" },
    { rowNumber: 3, phone: "+91 98765 43211" },
    { rowNumber: 4, phone: "919876543212" },
  ];
  const stopped = new Set(["9876543211"]);
  const nudges = applyOptOut(rows, stopped, "marketing");
  assert.deepEqual(nudges.keep.map((r) => r.rowNumber), [2, 4]);
  assert.equal(nudges.optedOut, 1);
  const reminders = applyOptOut(rows, stopped, "booking");
  assert.deepEqual(reminders.keep.map((r) => r.rowNumber), [2, 4]);
  // The owner's switch on: booking messages still reach her.
  assert.equal(applyOptOut(rows, stopped, "booking", true).keep.length, 3);
  // The list could not be read.
  assert.deepEqual(applyOptOut(rows, null, "marketing"), { keep: [], optedOut: 0, held: 3 });
  assert.equal(applyOptOut(rows, null, "booking").keep.length, 3);
});

// ── The D1 list ──────────────────────────────────────────────────────────────

test("a STOP is stored under the hash of her digits, once, and found again by any format of her number", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.equal(await recordOptOut("919876543210", deps(o.db)), "added", "the first STOP puts her on the list");
  assert.equal(await recordOptOut("+91 98765 43210", deps(o.db, NOW + 60_000)), "already", "a repeat, in any format, adds nothing");
  const rows = o.sqlite.prepare("SELECT * FROM wa_optout").all().map(plain);
  assert.deepEqual(rows, [{ phone_key: await hashKey("p:9876543210"), at: NOW }], "first time kept, never the number");
  assert.equal(await isOptedOut("09876543210", deps(o.db)), true);
  assert.equal(await isOptedOut("9876543299", deps(o.db)), false);
  assert.equal(await countOptedOut(deps(o.db)), 1);
});

test("the cron's whole list is one batch: 120 numbers, chunks of 50", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const phones = Array.from({ length: 120 }, (_, i) => `9${String(100000000 + i).padStart(9, "0")}`);
  await recordOptOut(phones[7], deps(o.db));
  await recordOptOut(phones[99], deps(o.db));
  const before = o.batches();
  const set = await optedOutSet(phones, deps(o.db));
  assert.equal(o.batches() - before, 1, "one round trip");
  assert.deepEqual([...(set ?? [])].sort(), [phones[7], phones[99]].sort());
});

test("a single send asks one number: opted out is skipped, unreadable goes, no database goes", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await recordOptOut("9876543210", deps(o.db));
  assert.equal(await optOutSkip("919876543210", "marketing", deps(o.db)), "opted_out");
  assert.equal(await optOutSkip("919876543210", "booking", deps(o.db)), "opted_out");
  assert.equal(await optOutSkip("919876543211", "marketing", deps(o.db)), null);
  const broken: D1Database = { prepare() { throw new Error("down"); }, async batch() { throw new Error("down"); } };
  assert.equal(await optOutSkip("919876543210", "marketing", { db: async () => broken }), null);
  assert.equal(await optedOutSet(["9876543210"], { db: async () => broken }), null);
  assert.equal(await optOutSkip("919876543210", "marketing", { db: async () => null }), null);
  assert.deepEqual([...((await optedOutSet(["9876543210"], { db: async () => null })) ?? [])], []);
  assert.equal(await recordOptOut("9876543210", { db: async () => broken }), false);
  assert.equal(await recordOptOut("12345", deps(o.db)), false, "not a number");
});

test("the migration and the code's own CREATE TABLE build the same table", async (t) => {
  const migrated = await openDb({ migrate: true });
  const lazy = await openDb({ migrate: false });
  if (!migrated || !lazy) return t.skip("node:sqlite unavailable");
  await recordOptOut("9876543210", deps(lazy.db));
  await recordOptOut("9876543210", deps(migrated.db));
  const shape = (s: SqliteDb) => s.prepare("PRAGMA table_info(wa_optout)").all().map(plain);
  assert.deepEqual(shape(lazy.sqlite), shape(migrated.sqlite));
});

// ── Every automated sender asks ──────────────────────────────────────────────
// Source reads, like lib/quiz-lead-no-make.test.ts: the risk is a sender that
// never asks, which no unit of this file can see.

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

test("the welcome and the booking confirmations ask before they send", () => {
  const wa = src("lib/whatsapp.ts");
  const body = (fn: string) => {
    const at = wa.indexOf(`export async function ${fn}(`);
    assert.ok(at > 0, fn);
    return wa.slice(at, wa.indexOf("\n}\n", at));
  };
  for (const [fn, kind] of [
    ["sendWelcomeLead", "marketing"],
    ["sendWelcomeLeadWithLink", "marketing"],
    // Utility to Meta, but a woman who replied STOP still does not get it.
    ["sendAssessmentResult", "marketing"],
    ["sendBookingConfirmedFree", "booking"],
    ["sendBookingConfirmedSlot", "booking"],
  ] as const) {
    const b = body(fn);
    const ask = b.indexOf(`optOutSkip(phone, '${kind}')`);
    assert.ok(ask > 0, `${fn} asks the opt-out list as ${kind}`);
    assert.ok(ask < b.indexOf("sendWhatsAppTemplate("), `${fn} asks before it sends`);
  }
});

test("the reminder cron filters every job once per run, before anything is sent", () => {
  const cron = src("app/api/cron/payment-reminder/route.ts");
  const read = cron.indexOf("await optedOutSet(everyone)");
  assert.ok(read > 0, "one read for the whole run");
  // One read for the jobs below; the automatic jobs (lib/jobs) are handed a
  // reader inside runJobs, after its switch, and each asks for its own numbers.
  // The day 7 and day 30 messages (lib/timing-followup) are handed one too, used only when one is due.
  assert.equal(cron.split("optedOutSet(").length - 1, 3, "one D1 read per run, plus the two readers");
  assert.ok(cron.includes("optedOut: (phones) => optedOutSet(phones)"));
  const jobsRead = cron.indexOf("optedOut: (phones) => optedOutSet([...phones])");
  assert.ok(jobsRead > cron.indexOf("const runJobs = async"), "the reader belongs to runJobs");
  assert.ok(jobsRead > cron.indexOf('if (!dryRun && process.env.AUTOMATION_JOBS !== "on") return null;'), "and only after its switch");
  for (const line of [
    'applyOptOut(freeNudgePlan.candidates, optedOut, "marketing")',
    'applyOptOut(freeNudge2Plan.candidates, optedOut, "marketing")',
    'applyOptOut(call24Plan.candidates, optedOut, "booking")',
    'applyOptOut(call1Plan.candidates, optedOut, "booking")',
  ]) {
    const at = cron.indexOf(line);
    assert.ok(at > read, line);
    assert.ok(at < cron.indexOf("if (dryRun)"), `${line} runs before the dry run returns`);
    assert.ok(at < cron.indexOf("sendWhatsAppTemplate(c.phone"), `${line} runs before any send`);
  }
});

test("send-template refuses marketing to an opted-out number", () => {
  // The bulk sender, the other marketing path this test covered, was retired
  // on 9-Dec-2026 (OPS-03): send-template is the desk's only template send.
  const s = src("app/api/admin/send-template/route.ts");
  const check = s.indexOf("isMarketingTemplate(template)");
  assert.ok(check > 0 && check < s.indexOf("await sendWhatsAppTemplate("), "checked before the send");
  assert.match(s, /error: "opted_out"/);
});

test("a number Sheets hands back as 98xxxxxxxx.0 is found on the STOP list", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await recordOptOut("919999900001", deps(o.db));
  const set = await optedOutSet(["9999900001.0", "9999900002.0"], deps(o.db));
  assert.deepEqual([...(set ?? [])], ["9999900001"]);
});
