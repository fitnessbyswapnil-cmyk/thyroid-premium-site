/**
 * The three-way switches (lib/send-modes), against a fake D1 that is real
 * SQLite underneath (node:sqlite, as automation-flags.test.ts does).
 *
 * The rule under test: a new message ships switched off, and every way of not
 * knowing a switch (no database, a failed read) reads as off. Both ways for
 * each guard: what must be blocked is blocked, what must pass passes.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { D1Database } from "./ledger.ts";
import {
  MODE_DEFAULTS,
  MODE_KEYS,
  MODE_PREFIX,
  SEND_MODES,
  allModesOff,
  defaultModes,
  isModeKey,
  isSendMode,
  loadModes,
  modeCovers,
  readModes,
  setMode,
  type ModeKey,
  type SendMode,
} from "./send-modes.ts";
import { FLAG_KEYS, loadFlags, setFlag } from "./automation-flags.ts";

type SqliteStatement = { get(...p: unknown[]): unknown; run(...p: unknown[]): { changes: number | bigint }; all(...p: unknown[]): unknown[] };
type Sqlite = { prepare(sql: string): SqliteStatement; exec(sql: string): void };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

function fakeD1(opts: { failReads?: boolean } = {}) {
  const sql = new DatabaseSync(":memory:");
  let reads = 0;
  const db = {
    prepare(query: string) {
      let params: unknown[] = [];
      const exec = <T,>(work: (s: SqliteStatement) => T): T => {
        if (/^\s*SELECT/i.test(query)) {
          reads++;
          if (opts.failReads) throw new Error("D1_ERROR: Network connection lost.");
        }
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
  const rows = () => sql.prepare("SELECT key, value FROM settings ORDER BY key").all() as { key: string; value: string }[];
  return { db: db as unknown as D1Database, sql, rows, reads: () => reads };
}

const OWNER_EMAILS = ["owner@example.com"];
const OWNER = { name: "Test Owner", email: "owner@example.com", phone: "9999900009" };
const LEAD = { name: "Test Lead", email: "lead@example.com", phone: "9999900001" };

const LEAD_MODES = [
  "confirm_text", "partner_ask", "morning_of", "starting_10m", "waiting_nudge", "noshow_rebook",
  "blocker_map", "roadmap", "followups_auto", "confirm_reminder_auto", "sale_auto_record", "onboarding_auto",
  "result_reply",
  "timing_followup",
] as const;

test("the switches: the two to the owner's number start off, the thirteen about a lead start on only-me, none starts on", () => {
  assert.deepEqual([...MODE_KEYS], ["owner_alerts", "nightly_summary", ...LEAD_MODES]);
  assert.deepEqual(defaultModes(), {
    owner_alerts: "off",
    nightly_summary: "off",
    confirm_text: "owner",
    partner_ask: "owner",
    morning_of: "owner",
    starting_10m: "owner",
    waiting_nudge: "owner",
    noshow_rebook: "owner",
    blocker_map: "owner",
    roadmap: "owner",
    followups_auto: "owner",
    confirm_reminder_auto: "owner",
    sale_auto_record: "owner",
    onboarding_auto: "owner",
    result_reply: "owner",
    timing_followup: "owner",
  });
  for (const k of ["owner_alerts", "nightly_summary"] as const) assert.equal(MODE_DEFAULTS[k], "off", `${k} must ship off`);
  for (const k of LEAD_MODES) assert.equal(MODE_DEFAULTS[k], "owner", `${k} must ship on only-me`);
  for (const k of MODE_KEYS) assert.notEqual(MODE_DEFAULTS[k], "on", `${k} must not ship on`);
  // Only-me reaches the owner's test identity and nobody else.
  for (const k of LEAD_MODES) {
    assert.equal(modeCovers(MODE_DEFAULTS[k], LEAD, OWNER_EMAILS), false, `${k} must not reach a lead as shipped`);
    assert.equal(modeCovers(MODE_DEFAULTS[k], OWNER, OWNER_EMAILS), true, `${k} reaches the owner's test identity as shipped`);
  }
  assert.deepEqual([...SEND_MODES], ["off", "owner", "on"]);
  for (const k of MODE_KEYS) assert.ok(isModeKey(k));
  for (const bad of ["", "mode:owner_alerts", "OWNER_ALERTS", "thank_you_auto", null, 1, undefined]) assert.equal(isModeKey(bad), false);
  for (const m of SEND_MODES) assert.ok(isSendMode(m));
  for (const bad of ["", "ON", "true", "yes", 1, true, null, undefined]) assert.equal(isSendMode(bad), false);
});

test("a missing row gives the default", async () => {
  const fresh = fakeD1();
  assert.deepEqual(await readModes(fresh.db), defaultModes());
  assert.deepEqual(await loadModes(fresh.db), { modes: defaultModes(), stored: true });
  // One set, one left alone: the untouched one still reads its default.
  await setMode("owner_alerts", "on", fresh.db);
  assert.deepEqual(await readModes(fresh.db), { ...defaultModes(), owner_alerts: "on" });
});

test("an unknown stored value gives the default, and an unknown key is ignored", async () => {
  const d = fakeD1();
  await setMode("owner_alerts", "on", d.db);
  for (const junk of ["ON", "true", "1", "yes", "", "owner "]) {
    d.sql.prepare("UPDATE settings SET value = ? WHERE key = ?").run(junk, `${MODE_PREFIX}owner_alerts`);
    assert.equal((await readModes(d.db)).owner_alerts, MODE_DEFAULTS.owner_alerts, `${JSON.stringify(junk)} is not a mode`);
  }
  d.sql.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(`${MODE_PREFIX}something_else`, "on", 1);
  assert.deepEqual(Object.keys(await readModes(d.db)).sort(), [...MODE_KEYS].sort());
});

test("no database: every switch is off, and nothing can be stored", async () => {
  assert.deepEqual(await readModes(null), allModesOff());
  // No argument is the worker's binding, absent under node --test.
  assert.deepEqual(await readModes(), allModesOff());
  assert.deepEqual(await loadModes(null), { modes: allModesOff(), stored: false });
  await assert.rejects(() => setMode("owner_alerts", "on", null), /no D1 database/i);
});

test("a failed read: every switch is off, even one that was stored on; the admin read throws instead", async () => {
  const good = fakeD1();
  await setMode("owner_alerts", "on", good.db);
  await setMode("nightly_summary", "on", good.db);
  assert.deepEqual(await readModes(good.db), { ...defaultModes(), owner_alerts: "on", nightly_summary: "on" }, "the healthy read sees both on");

  const broken = fakeD1({ failReads: true });
  await setMode("owner_alerts", "on", broken.db);
  await setMode("nightly_summary", "on", broken.db);
  const errors: unknown[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => { errors.push(a); };
  try {
    assert.deepEqual(await readModes(broken.db), allModesOff());
  } finally {
    console.error = original;
  }
  assert.equal(errors.length, 1, "the failure is logged once");
  await assert.rejects(() => loadModes(broken.db), /Network connection lost/);
});

test("readModes is one read", async () => {
  const d = fakeD1();
  await setMode("owner_alerts", "owner", d.db);
  const before = d.reads();
  await readModes(d.db);
  assert.equal(d.reads() - before, 1);
});

test("setMode round-trips every mode, keeps one row per switch, and refuses anything else", async () => {
  const d = fakeD1();
  for (const k of MODE_KEYS) {
    for (const m of SEND_MODES) {
      await setMode(k, m, d.db);
      assert.equal((await readModes(d.db))[k], m);
    }
  }
  assert.deepEqual(d.rows().map((r) => r.key), MODE_KEYS.map((k) => `${MODE_PREFIX}${k}`).sort());
  await assert.rejects(() => setMode("nope" as ModeKey, "on", d.db), /Unknown switch/);
  await assert.rejects(() => setMode("owner_alerts", "yes" as SendMode, d.db), /"off", "owner" or "on"/);
});

test("modeCovers on: an owner identity and a normal identity are both covered", () => {
  assert.equal(modeCovers("on", OWNER, OWNER_EMAILS), true);
  assert.equal(modeCovers("on", LEAD, OWNER_EMAILS), true);
  assert.equal(modeCovers("on", null, OWNER_EMAILS), true);
});

test("modeCovers owner: an owner identity is covered, a normal identity is not", () => {
  assert.equal(modeCovers("owner", OWNER, OWNER_EMAILS), true);
  assert.equal(modeCovers("owner", LEAD, OWNER_EMAILS), false);
  assert.equal(modeCovers("owner", null, OWNER_EMAILS), false);
  assert.equal(modeCovers("owner", {}, OWNER_EMAILS), false);
});

test("modeCovers off, or anything that is not a mode: nobody is covered", () => {
  for (const mode of ["off", null, undefined, "ON", "true"] as (SendMode | null | undefined)[]) {
    assert.equal(modeCovers(mode, OWNER, OWNER_EMAILS), false, `${String(mode)} / owner`);
    assert.equal(modeCovers(mode, LEAD, OWNER_EMAILS), false, `${String(mode)} / lead`);
  }
});

test("the modes and the on/off switches share the settings table without touching each other", async () => {
  const d = fakeD1();
  await setMode("owner_alerts", "on", d.db);
  await setFlag("thank_you_auto", true, d.db);
  const flags = await loadFlags(d.db);
  assert.deepEqual(Object.keys(flags.flags).sort(), [...FLAG_KEYS].sort(), "no mode leaked into the flags");
  assert.equal(flags.flags.thank_you_auto, true);
  assert.deepEqual(await readModes(d.db), { ...defaultModes(), owner_alerts: "on" });
});

test("the admin screen and its route know every mode, and the client imports types only", () => {
  const ui = readFileSync(new URL("../app/admin/AutomationToggles.tsx", import.meta.url), "utf8");
  for (const k of MODE_KEYS) assert.match(ui, new RegExp(`\\b${k}:\\s*\\{`), `AutomationToggles has no row for ${k}`);
  assert.match(ui, /const MODE_ROWS: Record<ModeKey, ModeRow>/, "the rows are keyed by the mode name type");
  assert.doesNotMatch(ui, /import\s+\{[^}]*\}\s+from\s+"@\/lib\/send-modes"/, "the client may import types only");
  assert.doesNotMatch(ui, /from\s+"@\/lib\/owner-alert"/, "the client never imports the sender");

  const route = readFileSync(new URL("../app/api/admin/automation/route.ts", import.meta.url), "utf8");
  assert.match(route, /if \(!isModeKey\(name\)\) return fail\(400, \{ error: "unknown_mode"/);
  assert.match(route, /if \(!isSendMode\(value\)\) return fail\(400, \{ error: "bad_value"/);
  assert.match(route, /ownerAlertPhone: ownerAlertPhoneStatus\(\)/, "the screen is told set or unset, never the number");
  // The one env read is #265's switch modes, parsed to mode words in lib/env-switches.
  assert.equal(route.split("process.env").length - 1, 1, "the route reads one env value: the switch modes");
  assert.match(route, /const switches = envSwitchStatus\(process\.env\);/);
});
