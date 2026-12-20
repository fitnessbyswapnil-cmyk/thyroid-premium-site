/**
 * lib/jobs/fathom-heartbeat: which sheet rows are held slots, and what a dry
 * run and a live run store. Made-up people only; the owner's test identity is
 * the phone in OWNER_TEST_PHONES.
 */
import { test } from "node:test";
import { stopListOf } from "./types.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1Database, D1PreparedStatement } from "../ledger.ts";
import type { JobCtx } from "./types.ts";

process.env.OWNER_TEST_PHONES = "9999900009";

const { heldSlotStarts, runFathomHeartbeatJobs } = await import("./fathom-heartbeat.ts");
const { FATHOM_SLOTS_KEY, parseHeldSlots, recordFathomIngest } = await import("../fathom-health.ts");
const { istSlotCells } = await import("../booking-state.ts");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-12T06:00:00.000Z");

// The live layout puts Booking Status and Session Date at S and T; this
// header has them elsewhere, so only a lookup by name finds them.
const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "Session Date", "", "Booking Status", "Status"];
const row = (name: string, phone: string, startMs: number | null, status = "Booked"): string[] => {
  const cells = startMs === null ? { date: "", time: "" } : istSlotCells(new Date(startMs).toISOString())!;
  return ["2026-12-01T00:00:00Z", `lead_${phone}`, name, phone, `${phone}@example.com`, cells.date, cells.time, status, "booked"];
};

const recent = NOW - 2 * DAY;
const SHEET = {
  header: HEADER,
  rows: [
    row("Test Lead", "9999900001", recent),
    row("Test Lead Two", "9999900002", NOW - 3 * HOUR),
    row("Test Cancel", "9999900003", NOW - DAY, "Cancelled"),
    row("Test Owner", "9999900009", NOW - DAY),
    row("Test Future", "9999900004", NOW + DAY),
    row("Test Old", "9999900005", NOW - 8 * DAY),
    row("Test Unbooked", "9999900006", null, ""),
    row("Test Lead Dup", "9999900007", recent),
  ],
};

test("held slots: booked, begun in the last week, not cancelled, not the owner's test; found by column name", () => {
  const starts = heldSlotStarts(SHEET, NOW);
  assert.deepEqual(starts, [recent, NOW - 3 * HOUR], "two distinct slots, oldest first");
});

test("held slots: the time comes from the unheaded cell right of Session Date", () => {
  const start = Date.parse("2026-12-10T15:30:00.000Z"); // 21:00 IST
  const r = row("Test Lead", "9999900001", start);
  assert.equal(r[6], "21:00");
  assert.deepEqual(heldSlotStarts({ header: HEADER, rows: [r] }, NOW), [start]);
});

test("held slots: a sheet without Session Date or Booking Status says nothing (null), never an empty list", () => {
  assert.equal(heldSlotStarts({ header: HEADER.filter((h) => h !== "Session Date"), rows: SHEET.rows }, NOW), null);
  assert.equal(heldSlotStarts({ header: HEADER.filter((h) => h !== "Booking Status"), rows: SHEET.rows }, NOW), null);
  assert.equal(heldSlotStarts({ header: [], rows: [] }, NOW), null);
});

// ── The job ──────────────────────────────────────────────────────────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};

async function openDb(): Promise<{ db: D1Database; sqlite: SqliteDb } | null> {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  sqlite.exec(readFileSync(join(import.meta.dirname, "..", "..", "migrations/0004_settings.sql"), "utf8"));
  const plain = (r: unknown) => (r ? { ...(r as object) } : null);
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        args = values;
        return stmt;
      },
      async first<T>() {
        return plain(sqlite.prepare(sql).get(...args)) as T | null;
      },
      async all<T>() {
        return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] };
      },
      async run() {
        return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
      },
    };
    return stmt;
  };
  return { db: { prepare, batch: async () => [] }, sqlite };
}

const ctxFor = (db: D1Database | null, over: Partial<JobCtx> = {}): JobCtx => ({
  now: NOW,
  dryRun: false,
  takeSend: () => {
    throw new Error("the heartbeat sends nothing");
  },
  db: async () => db,
  sheet: SHEET,
  optedOut: stopListOf(),
  messagesOff: new Set(),
  ...over,
});

const storedSlots = (sqlite: SqliteDb) =>
  sqlite.prepare("SELECT value FROM settings WHERE key = ?").get(FATHOM_SLOTS_KEY) as { value: string } | undefined;

test("DRY RUN: stores nothing, says what it would store and the verdict it would give", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await recordFathomIngest(recent + HOUR, o.db);
  const r = await runFathomHeartbeatJobs(ctxFor(o.db, { dryRun: true }));
  assert.equal(r.error, undefined);
  assert.equal(r.sent, 0);
  assert.equal(storedSlots(o.sqlite), undefined, "nothing written");
  assert.deepEqual(r.items, [{ who: "fathom", action: "would store held slots", detail: "2 held slot(s) in the last 7 days; Fathom healthy" }]);
});

test("LIVE: stores the slot starts with the run's time; the verdict follows the ingest", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await recordFathomIngest(recent - HOUR, o.db); // before the two-day-old slot began
  const r = await runFathomHeartbeatJobs(ctxFor(o.db));
  assert.equal(r.error, undefined);
  assert.deepEqual(parseHeldSlots(storedSlots(o.sqlite)?.value), { slotStarts: [recent, NOW - 3 * HOUR], slotsAt: NOW });
  assert.deepEqual(r.items, [{ who: "fathom", action: "stored held slots", detail: "2 held slot(s) in the last 7 days; Fathom unhealthy (silent_after_slot)" }]);
});

test("a sheet without the booking columns stores nothing and reports an error, so the check goes stale", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const r = await runFathomHeartbeatJobs(ctxFor(o.db, { sheet: { header: [], rows: [] } }));
  assert.match(String(r.error), /no Session Date or Booking Status column/);
  assert.equal(storedSlots(o.sqlite), undefined);
});

test("no database (off Cloudflare) or a database that throws: nothing stored, nothing thrown, verdict unknown", async () => {
  const r = await runFathomHeartbeatJobs(ctxFor(null));
  assert.equal(r.error, undefined);
  assert.deepEqual(r.items, [{ who: "fathom", action: "held slots not stored", detail: "2 held slot(s) in the last 7 days; Fathom unhealthy (unknown)" }]);
  const broken: D1Database = {
    prepare() {
      throw new Error("d1 down");
    },
    batch: async () => [],
  };
  const r2 = await runFathomHeartbeatJobs(ctxFor(broken));
  assert.equal(r2.items[0].action, "held slots not stored");
  assert.match(String(r2.items[0].detail), /unhealthy \(unknown\)/);
});
