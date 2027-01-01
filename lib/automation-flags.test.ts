/**
 * The automation switches, against a fake D1 that is real SQLite underneath
 * (node:sqlite, as bridge-settings.test.ts does), so the upsert and the
 * migration's table are executed rather than pattern-matched.
 *
 * The rule under test: every switch is OFF until he turns it on, and every
 * way of not knowing (no database, no row, a bad value, a failed read) reads
 * as off, which can only stop an automatic message, never start one.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { D1Database } from "./ledger.ts";
import {
  COMING_LATER, FLAG_KEYS, FLAG_PREFIX, defaultFlags, isFlagKey, loadFlags, readFlags, setFlag, type FlagKey,
} from "./automation-flags.ts";
import { saveBridgePairing, loadBridgePairing } from "./bridge-settings.ts";

type SqliteStatement = { get(...p: unknown[]): unknown; run(...p: unknown[]): { changes: number | bigint }; all(...p: unknown[]): unknown[] };
type Sqlite = { prepare(sql: string): SqliteStatement; exec(sql: string): void };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

const MIGRATION = readFileSync(new URL("../migrations/0004_settings.sql", import.meta.url), "utf8");

function fakeD1(opts: { failReads?: boolean } = {}) {
  const sql = new DatabaseSync(":memory:");
  const db = {
    prepare(query: string) {
      let params: unknown[] = [];
      const exec = <T,>(work: (s: SqliteStatement) => T): T => {
        if (/^\s*SELECT/i.test(query) && opts.failReads) throw new Error("D1_ERROR: Network connection lost.");
        return work(sql.prepare(query));
      };
      const stmt = {
        bind(...values: unknown[]) { params = values; return stmt; },
        async first<T>() { return (exec((s) => s.get(...params)) as T | undefined) ?? null; },
        async run() { const r = exec((s) => s.run(...params)); return { meta: { changes: Number(r.changes) } }; },
        async all<T>() { return { results: exec((s) => s.all(...params)) as T[] }; },
      };
      return stmt;
    },
    async batch() { throw new Error("batch is not used here"); },
  };
  const rows = () => sql.prepare("SELECT key, value, updated_at FROM settings ORDER BY key").all() as { key: string; value: string; updated_at: number }[];
  return { db: db as unknown as D1Database, sql, rows };
}

const allOff = () => Object.fromEntries(FLAG_KEYS.map((k) => [k, false]));

test("the sixteen switches, all known, and the three reserved ones", () => {
  assert.deepEqual([...FLAG_KEYS], [
    "thank_you_auto",
    "thank_you_template_approved",
    "followup_templates_approved",
    "confirm_reminder_template_approved",
    "followups_enabled",
    "onboarding_enabled",
    "precall_map_template_approved",
    "roadmap_template_approved",
    "show_up_templates_approved",
    "result_buttons_template_approved",
    "band_routing",
    "cancel_page_template_approved",
    "fee_received_template_approved",
    "call_nudge_templates_approved",
    "books_offer",
    "quiz_start_server",
  ]);
  for (const k of FLAG_KEYS) assert.ok(isFlagKey(k));
  for (const bad of ["", "thank_you", "flag:thank_you_auto", "THANK_YOU_AUTO", null, 1, undefined]) assert.equal(isFlagKey(bad), false);
  assert.deepEqual([...COMING_LATER].sort(), ["band_routing", "followups_enabled", "onboarding_enabled"]);
});

test("every switch defaults to off: no database, a fresh database, and the migrated one", async () => {
  assert.deepEqual(defaultFlags(), allOff());
  assert.deepEqual(await readFlags(null), allOff());
  // No argument is the worker's binding, absent under node --test.
  assert.deepEqual(await readFlags(), allOff());
  assert.deepEqual(await loadFlags(null), { flags: allOff(), stored: false });

  const fresh = fakeD1();
  assert.deepEqual(await readFlags(fresh.db), allOff());
  assert.deepEqual(await loadFlags(fresh.db), { flags: allOff(), stored: true });

  const migrated = fakeD1();
  migrated.sql.exec(MIGRATION);
  assert.deepEqual(await readFlags(migrated.db), allOff());
});

test("a database that never answers reads as every switch off, in about two seconds", async () => {
  const silent = { prepare: () => ({ bind: () => silent.prepare(), all: () => new Promise(() => {}), run: () => new Promise(() => {}) }), batch: () => new Promise(() => {}), exec: () => new Promise(() => {}) } as unknown as Parameters<typeof readFlags>[0] & { prepare: () => unknown };
  const hold = setTimeout(() => {}, 10_000); // keeps this test alive while nothing else is pending
  const startedAt = Date.now();
  const flags = await Promise.race([readFlags(silent), new Promise((r) => setTimeout(() => r("still waiting"), 4_000))]);
  clearTimeout(hold);
  assert.deepEqual(flags, allOff());
  assert.ok(Date.now() - startedAt < 3_000);
});

test("a switch turned on reads back on, stored as flag:<name> = on, with the others still off", async () => {
  const d = fakeD1();
  await setFlag("thank_you_auto", true, d.db);
  const flags = await readFlags(d.db);
  assert.equal(flags.thank_you_auto, true);
  for (const k of FLAG_KEYS.filter((x) => x !== "thank_you_auto")) assert.equal(flags[k], false, k);
  const [row] = d.rows();
  assert.equal(row.key, `${FLAG_PREFIX}thank_you_auto`);
  assert.equal(row.value, "on");
  assert.ok(Math.abs(row.updated_at - Date.now()) < 60_000, "updated_at is epoch milliseconds");
});

test("turning it off writes off rather than deleting, so the row says when", async () => {
  const d = fakeD1();
  await setFlag("thank_you_template_approved", true, d.db);
  await setFlag("thank_you_template_approved", false, d.db);
  assert.equal((await readFlags(d.db)).thank_you_template_approved, false);
  assert.deepEqual(d.rows().map((r) => [r.key, r.value]), [["flag:thank_you_template_approved", "off"]]);
});

test("only exactly 'on' is on: a hand-edited or mistyped value is the safe side", async () => {
  const d = fakeD1();
  await readFlags(d.db); // makes the table
  const put = d.sql.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, 1)");
  put.run("flag:thank_you_auto", "ON");
  put.run("flag:followup_templates_approved", "true");
  put.run("flag:confirm_reminder_template_approved", "1");
  put.run("flag:not_a_switch", "on");
  assert.deepEqual(await readFlags(d.db), allOff());
  put.run("flag:onboarding_enabled", "on");
  assert.equal((await readFlags(d.db)).onboarding_enabled, true);
  assert.equal(Object.keys(await readFlags(d.db)).length, FLAG_KEYS.length, "an unknown key never appears");
});

test("the booking reminder and cancel message switches: off in a database already in use, on only under their exact name, one at a time", async () => {
  const d = fakeD1();
  await setFlag("thank_you_auto", true, d.db);
  await setFlag("show_up_templates_approved", true, d.db);
  const put = d.sql.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, 1)");
  // The switch of the reminders these two replaced: it opens nothing.
  put.run("flag:nudge_templates_approved", "on");
  put.run("flag:call_nudge_day1_v1", "on");
  put.run("flag:cancel_page_templates_approved", "on");
  put.run("mode:call_nudge_templates_approved", "on");
  put.run("mode:cancel_page_template_approved", "on");
  let flags = await readFlags(d.db);
  assert.equal(flags.call_nudge_templates_approved, false);
  assert.equal(flags.cancel_page_template_approved, false);

  await setFlag("call_nudge_templates_approved", true, d.db);
  flags = await readFlags(d.db);
  assert.deepEqual([flags.call_nudge_templates_approved, flags.cancel_page_template_approved], [true, false]);
  await setFlag("call_nudge_templates_approved", false, d.db);
  await setFlag("cancel_page_template_approved", true, d.db);
  flags = await readFlags(d.db);
  assert.deepEqual([flags.call_nudge_templates_approved, flags.cancel_page_template_approved], [false, true]);
});

test("a read that fails is every switch off for the senders, and an error for the admin screen", async () => {
  const broken = fakeD1({ failReads: true });
  await setFlag("thank_you_auto", true, broken.db);
  assert.deepEqual(await readFlags(broken.db), allOff());
  await assert.rejects(loadFlags(broken.db), /Network connection lost/);
});

test("nowhere to save, an unknown switch or a non-boolean is refused, not pretended", async () => {
  await assert.rejects(setFlag("thank_you_auto", true, null), /no D1 database/);
  await assert.rejects(setFlag("thank_you_auto", true), /no D1 database/);
  const d = fakeD1();
  await assert.rejects(setFlag("bogus" as FlagKey, true, d.db), /Unknown switch/);
  await assert.rejects(setFlag("thank_you_auto", "yes" as unknown as boolean, d.db), /true or false/);
  // Refused before the database was touched at all: not even the table was made.
  assert.throws(() => d.rows(), /no such table/);
  assert.deepEqual(await readFlags(d.db), allOff());
});

test("the switches share the settings table with the Drive pairing and never disturb it", async () => {
  const d = fakeD1();
  const pairing = { url: "https://script.google.com/macros/s/AKfyc1/exec", secret: "pair-secret-0123456789abcdef" };
  await saveBridgePairing(pairing, d.db);
  await setFlag("thank_you_auto", true, d.db);
  await setFlag("thank_you_auto", false, d.db);
  assert.deepEqual(await loadBridgePairing(d.db), pairing);
  assert.deepEqual(d.rows().map((r) => r.key), ["drive_bridge_secret", "drive_bridge_url", "flag:thank_you_auto"]);
});

test("the admin screen has a row for every switch, and the route refuses the reserved ones", () => {
  const ui = readFileSync(new URL("../app/admin/AutomationToggles.tsx", import.meta.url), "utf8");
  for (const k of FLAG_KEYS) assert.match(ui, new RegExp(`\\b${k}:\\s*\\{`), `AutomationToggles has no row for ${k}`);
  assert.match(ui, /Draft, not submitted to Meta/);
  // The reserved switches keep their rows but are not shown.
  for (const k of COMING_LATER) assert.match(ui, new RegExp(`\\b${k}:\\s*\\{\\s*kind: "later"`), `${k} is reserved but its row is shown`);
  assert.match(ui, /const ORDER = \(Object\.keys\(ROWS\) as FlagKey\[\]\)\.filter\(\(k\) => ROWS\[k\]\.kind !== "later"\);/);
  assert.doesNotMatch(ui, /import\s+\{[^}]*\}\s+from\s+"@\/lib\/automation-flags"/, "the client may import types only");
  const route = readFileSync(new URL("../app/api/admin/automation/route.ts", import.meta.url), "utf8");
  assert.match(route, /COMING_LATER\.has\(key\) && body\.on/);
});

test("the booking reminder and cancel message rows name their templates and say what happens until they are approved", () => {
  const ui = readFileSync(new URL("../app/admin/AutomationToggles.tsx", import.meta.url), "utf8");
  const row = (k: FlagKey) => ui.match(new RegExp(`\\n  ${k}: \\{\\n([\\s\\S]*?)\\n  \\},`))?.[1] ?? "";
  const nudge = row("call_nudge_templates_approved");
  assert.match(nudge, /kind: "approval"/);
  assert.match(nudge, /template: "call_nudge_day1_v1 and call_nudge_day3_v1"/);
  assert.match(nudge, /Off: neither goes\./);
  assert.match(nudge, /women from the last 10 days who have not booked get theirs/);
  assert.match(nudge, /until: "Until it is, neither reminder goes\."/);
  const cancel = row("cancel_page_template_approved");
  assert.match(cancel, /kind: "approval"/);
  assert.match(cancel, /template: "booking_cancelled_v3"/);
  assert.match(cancel, /your own booking page instead of Cal\.com/);
  assert.match(cancel, /until: "Until it is, the cancel message goes as it does today\."/);
  const fee = row("fee_received_template_approved");
  assert.match(fee, /kind: "approval"/);
  assert.match(fee, /template: "call_fee_received_v1"/);
  assert.match(fee, /until: "Until it is, this message does not go\."/);
  assert.doesNotMatch(ui, /[^_]nudge_templates_approved/, "the old row is gone");
  for (const text of [nudge, cancel, fee]) assert.doesNotMatch(text, /[\u2013\u2014]/);
  // The confirm step uses the row's own sentence; a row without one keeps the usual words.
  assert.match(ui, /\{row\.until \?\? "Until it is, sends fall back to your phone\."\}/);
});

test("the QuizStart row is a plain switch that says what must come first", () => {
  const ui = readFileSync(new URL("../app/admin/AutomationToggles.tsx", import.meta.url), "utf8");
  const row = ui.match(/\n  quiz_start_server: \{\n([\s\S]*?)\n  \},/)?.[1] ?? "";
  assert.match(row, /kind: "switch"/);
  assert.match(row, /label: "QuizStart server copy"/);
  assert.match(row, /only after the GTM change for tag 210 is published/);
  assert.match(row, /counted twice/);
  assert.doesNotMatch(row, /[\u2013\u2014]/);
});
