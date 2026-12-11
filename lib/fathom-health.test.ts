/**
 * lib/fathom-health: the verdict both ways, every unknown read as unhealthy,
 * and the two stored facts through a real settings table (node:sqlite).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";
import {
  FATHOM_INGEST_KEY,
  FATHOM_SLOTS_KEY,
  INGEST_DUE_MS,
  RECENT_INGEST_MS,
  SLOTS_FRESH_MS,
  fathomHealth,
  fathomHealthy,
  heldSlotsValue,
  judgeFathomHealth,
  parseHeldSlots,
  recordFathomIngest,
  readFathomHealthInputs,
  saveHeldSlots,
  type FathomHealthInputs,
} from "./fathom-health.ts";
import { CALL_MINUTES } from "./next-action.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-12T06:00:00.000Z");
const CALL = CALL_MINUTES * MIN;

/** A slot that started `ago` ms before NOW. */
const slot = (ago: number) => NOW - ago;

const healthy = (over: Partial<FathomHealthInputs> = {}): FathomHealthInputs => ({
  lastIngestAt: NOW - 2 * HOUR,
  slotStarts: [slot(3 * DAY), slot(2 * HOUR + CALL)],
  slotsAt: NOW - 5 * MIN,
  ...over,
});

// ── The verdict ──────────────────────────────────────────────────────────────

test("HEALTHY: a recent ingest, a fresh slot list, and every slot older than a day has an ingest since it began", () => {
  assert.deepEqual(judgeFathomHealth(healthy(), NOW), { healthy: true, reason: "ok" });
});

test("SILENT AFTER A SLOT, both ways: a call that ended more than 24 h ago with no ingest since it began is unhealthy", () => {
  // The last ingest came before the slot began, and the slot ended 25 h ago.
  const start = slot(25 * HOUR + CALL);
  const silent = healthy({ lastIngestAt: start - HOUR, slotStarts: [start] });
  assert.deepEqual(judgeFathomHealth(silent, NOW), { healthy: false, reason: "silent_after_slot" });
  // The same slot with an ingest after it began.
  assert.equal(judgeFathomHealth({ ...silent, lastIngestAt: start + 10 * MIN }, NOW).healthy, true);
});

test("SILENT AFTER A SLOT: the line is 24 hours after the booked end, on both sides of it", () => {
  const lastIngestAt = NOW - 3 * DAY;
  const endedJustInside = slot(INGEST_DUE_MS - MIN + CALL); // ended 23 h 59 min ago
  const endedJustOutside = slot(INGEST_DUE_MS + MIN + CALL); // ended 24 h 01 min ago
  assert.equal(judgeFathomHealth(healthy({ lastIngestAt, slotStarts: [endedJustInside] }), NOW).healthy, true, "still inside the 24 h grace");
  assert.deepEqual(judgeFathomHealth(healthy({ lastIngestAt, slotStarts: [endedJustOutside] }), NOW), { healthy: false, reason: "silent_after_slot" });
});

test("a no-show he leaves after ten minutes is delivered before the booked hour ends, and still counts", () => {
  const start = slot(2 * DAY);
  const ingestBeforeBookedEnd = start + 15 * MIN; // before start + 60 min
  assert.equal(judgeFathomHealth(healthy({ lastIngestAt: ingestBeforeBookedEnd, slotStarts: [start] }), NOW).healthy, true);
});

test("one silent slot among recorded ones is enough to be unhealthy", () => {
  const older = slot(3 * DAY);
  const newer = slot(2 * DAY);
  // Ingest after the older slot began, before the newer one.
  const v = judgeFathomHealth(healthy({ lastIngestAt: older + HOUR, slotStarts: [older, newer] }), NOW);
  assert.deepEqual(v, { healthy: false, reason: "silent_after_slot" });
});

test("no held slots at all: healthy only on a recent ingest", () => {
  assert.equal(judgeFathomHealth(healthy({ slotStarts: [] }), NOW).healthy, true);
  assert.deepEqual(judgeFathomHealth(healthy({ slotStarts: [], lastIngestAt: null }), NOW), { healthy: false, reason: "no_ingest" });
});

test("NO INGEST: never ingested is unhealthy", () => {
  assert.deepEqual(judgeFathomHealth(healthy({ lastIngestAt: null }), NOW), { healthy: false, reason: "no_ingest" });
});

test("STALE INGEST, both ways: the last ingest must be at most seven days old", () => {
  assert.deepEqual(
    judgeFathomHealth(healthy({ lastIngestAt: NOW - RECENT_INGEST_MS - MIN, slotStarts: [] }), NOW),
    { healthy: false, reason: "ingest_stale" },
  );
  assert.equal(judgeFathomHealth(healthy({ lastIngestAt: NOW - RECENT_INGEST_MS + MIN, slotStarts: [] }), NOW).healthy, true);
});

test("SLOTS UNKNOWN, both ways: the poll's slot list must be fresh and readable", () => {
  assert.deepEqual(judgeFathomHealth(healthy({ slotsAt: null }), NOW), { healthy: false, reason: "slots_unknown" });
  assert.deepEqual(judgeFathomHealth(healthy({ slotStarts: null }), NOW), { healthy: false, reason: "slots_unknown" });
  assert.deepEqual(judgeFathomHealth(healthy({ slotsAt: NOW - SLOTS_FRESH_MS - MIN }), NOW), { healthy: false, reason: "slots_unknown" });
  assert.deepEqual(judgeFathomHealth(healthy({ slotStarts: [Number.NaN] }), NOW), { healthy: false, reason: "slots_unknown" });
  assert.equal(judgeFathomHealth(healthy({ slotsAt: NOW - SLOTS_FRESH_MS + MIN }), NOW).healthy, true);
});

test("UNKNOWN: nothing read, a bad clock, or a stored time in the future is unhealthy", () => {
  assert.deepEqual(judgeFathomHealth(null, NOW), { healthy: false, reason: "unknown" });
  assert.deepEqual(judgeFathomHealth(healthy(), Number.NaN), { healthy: false, reason: "unknown" });
  assert.deepEqual(judgeFathomHealth(healthy({ lastIngestAt: NOW + HOUR }), NOW), { healthy: false, reason: "unknown" });
  assert.deepEqual(judgeFathomHealth(healthy({ slotsAt: NOW + HOUR }), NOW), { healthy: false, reason: "slots_unknown" });
  // A few minutes of clock difference is not a fault.
  assert.equal(judgeFathomHealth(healthy({ lastIngestAt: NOW + MIN }), NOW).healthy, true);
});

test("the stored slot list keeps exactly {at, starts}, deduplicated and sorted, and anything else parses to unknown", () => {
  const v = heldSlotsValue([3, 1, 3, Number.NaN, 2.7], 99.5);
  assert.equal(v, JSON.stringify({ at: 99, starts: [1, 2, 3] }));
  assert.deepEqual(parseHeldSlots(v), { slotStarts: [1, 2, 3], slotsAt: 99 });
  for (const bad of [undefined, "", "not json", "null", '{"at":"x","starts":[1]}', '{"at":1,"starts":["1"]}']) {
    const p = parseHeldSlots(bad);
    assert.ok(p.slotStarts === null || p.slotsAt === null, String(bad));
  }
});

// ── Stored in D1 ─────────────────────────────────────────────────────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};

/** D1 on node:sqlite with the real settings table (migrations/0004_settings.sql). */
async function openDb(): Promise<{ db: D1Database; sqlite: SqliteDb } | null> {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  sqlite.exec(readFileSync(join(import.meta.dirname, "..", "migrations/0004_settings.sql"), "utf8"));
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

test("D1: a fresh database is unhealthy; an ingest and a fresh slot list make it healthy", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.deepEqual(await fathomHealth(NOW, o.db), { healthy: false, reason: "no_ingest" });

  assert.equal(await recordFathomIngest(NOW - HOUR, o.db), true);
  assert.deepEqual(await fathomHealth(NOW, o.db), { healthy: false, reason: "slots_unknown" }, "no slot list yet");

  const start = slot(2 * DAY);
  assert.equal(await saveHeldSlots([start], NOW - 5 * MIN, o.db), true);
  assert.equal(await fathomHealthy(NOW, o.db), true);
  assert.deepEqual(await readFathomHealthInputs(o.db), { lastIngestAt: NOW - HOUR, slotStarts: [start], slotsAt: NOW - 5 * MIN });

  // Only the two keys are written, and nothing about anyone.
  const keys = (o.sqlite.prepare("SELECT key FROM settings ORDER BY key").all() as { key: string }[]).map((r) => r.key);
  assert.deepEqual(keys, [FATHOM_SLOTS_KEY, FATHOM_INGEST_KEY].sort());
});

test("D1: a later ingest overwrites the earlier one", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const start = slot(2 * DAY);
  await saveHeldSlots([start], NOW, o.db);
  await recordFathomIngest(start - HOUR, o.db);
  assert.deepEqual(await fathomHealth(NOW, o.db), { healthy: false, reason: "silent_after_slot" });
  await recordFathomIngest(start + 20 * MIN, o.db);
  assert.equal(await fathomHealthy(NOW, o.db), true);
});

test("D1: no database, a database that throws, or a value that does not parse is unhealthy, and nothing throws", async (t) => {
  assert.equal(await fathomHealthy(NOW, null), false);
  assert.equal(await recordFathomIngest(NOW, null), false);
  assert.equal(await saveHeldSlots([], NOW, null), false);

  const broken: D1Database = {
    prepare() {
      throw new Error("d1 down");
    },
    batch: async () => [],
  };
  assert.equal(await fathomHealthy(NOW, broken), false);
  assert.equal(await recordFathomIngest(NOW, broken), false);
  assert.equal(await readFathomHealthInputs(broken), null);

  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  o.sqlite.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(FATHOM_INGEST_KEY, "yesterday", NOW);
  o.sqlite.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(FATHOM_SLOTS_KEY, "{oops", NOW);
  assert.deepEqual(await readFathomHealthInputs(o.db), { lastIngestAt: null, slotStarts: null, slotsAt: null });
  assert.equal(await fathomHealthy(NOW, o.db), false);
});
