/**
 * D1 wa_status: every delivery outcome kept, one row per message, only ever
 * moving forward. Runs the real migration and the real SQL on SQLite
 * (node:sqlite), as lib/journey-marks.test.ts does.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { recordStatuses, readStatuses, normaliseStatus } from "./wa-status.ts";
import { hashKey } from "./journey-store.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";

const NOW = Date.parse("2026-11-30T10:00:00Z");
const T = (s: number) => String(Math.floor(NOW / 1000) + s);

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
  if (opts.migrate !== false) sqlite.exec(readFileSync(new URL("../migrations/0008_wa_status.sql", import.meta.url), "utf8"));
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
const row = (s: SqliteDb, id: string) => plain(s.prepare("SELECT * FROM wa_status WHERE message_id = ?").get(id));

test("every status is stored, not only failed: one row per message, keyed by wamid, number hashed", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const n = await recordStatuses(
    [
      { messageId: "wamid.A", status: "sent", timestamp: T(0), phone: "919876543210" },
      { messageId: "wamid.B", status: "delivered", timestamp: T(5), phone: "919876543211" },
      { messageId: "wamid.C", status: "read", timestamp: T(9), phone: "919876543212" },
    ],
    deps(o.db),
  );
  assert.equal(n, 3);
  assert.equal(o.batches(), 2, "the table check and ONE batch for the whole webhook");
  assert.equal(row(o.sqlite, "wamid.B")?.status, "delivered");
  assert.equal(row(o.sqlite, "wamid.B")?.status_at, NOW + 5000);
  assert.equal(row(o.sqlite, "wamid.A")?.phone_key, await hashKey("p:9876543210"));
  const all = JSON.stringify(o.sqlite.prepare("SELECT * FROM wa_status").all().map(plain));
  assert.ok(!all.includes("9876543210"), "never the number");
});

test("only forward: read is not undone by a late delivered or sent", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await recordStatuses([{ messageId: "wamid.A", status: "read", timestamp: T(30) }], deps(o.db));
  await recordStatuses([{ messageId: "wamid.A", status: "delivered", timestamp: T(10) }], deps(o.db));
  await recordStatuses([{ messageId: "wamid.A", status: "sent", timestamp: T(0) }], deps(o.db));
  assert.equal(row(o.sqlite, "wamid.A")?.status, "read");
  assert.equal(row(o.sqlite, "wamid.A")?.status_at, NOW + 30_000);
  // And forward it does move.
  await recordStatuses([{ messageId: "wamid.B", status: "sent", timestamp: T(0) }], deps(o.db));
  await recordStatuses([{ messageId: "wamid.B", status: "delivered", timestamp: T(3) }], deps(o.db));
  assert.equal(row(o.sqlite, "wamid.B")?.status, "delivered");
});

test("failed overwrites anything, keeps its error code, and nothing overwrites it", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await recordStatuses([{ messageId: "wamid.A", status: "sent", timestamp: T(0) }], deps(o.db));
  await recordStatuses([{ messageId: "wamid.A", status: "failed", timestamp: T(2), errorCode: 131049 }], deps(o.db));
  await recordStatuses([{ messageId: "wamid.A", status: "read", timestamp: T(9) }], deps(o.db));
  const r = row(o.sqlite, "wamid.A");
  assert.equal(r?.status, "failed");
  assert.equal(r?.error_code, 131049);
  assert.equal(r?.status_at, NOW + 2000);
});

test("unknown states and rows without an id are ignored; garbage time is now", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const n = await recordStatuses(
    [
      { messageId: "", status: "read" },
      { messageId: "wamid.X", status: "deleted" },
      { messageId: "wamid.Y", status: "DELIVERED", timestamp: "not a time" },
    ],
    deps(o.db),
  );
  assert.equal(n, 1);
  assert.equal(row(o.sqlite, "wamid.Y")?.status_at, NOW);
  assert.equal(row(o.sqlite, "wamid.X"), null);
  assert.equal(normaliseStatus("warning"), null);
});

test("readStatuses returns the window; null when there is no database or it fails", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await recordStatuses(
    [
      { messageId: "wamid.OLD", status: "delivered", timestamp: String(Math.floor((NOW - 40 * 86400000) / 1000)) },
      { messageId: "wamid.NEW", status: "failed", timestamp: T(0), errorCode: 131049 },
    ],
    deps(o.db),
  );
  const rows = await readStatuses(NOW - 30 * 86400000, deps(o.db));
  assert.deepEqual(rows, [{ messageId: "wamid.NEW", status: "failed", statusAt: NOW, errorCode: 131049 }]);
  assert.equal(await readStatuses(0, { db: async () => null }), null);
});

test("never throws: a broken database costs the row, not the webhook's 200", async () => {
  const broken: D1Database = {
    prepare() { throw new Error("D1 is down"); },
    async batch() { throw new Error("D1 is down"); },
  };
  assert.equal(await recordStatuses([{ messageId: "wamid.A", status: "sent" }], { db: async () => broken }), 0);
  assert.equal(await readStatuses(0, { db: async () => broken }), null);
  assert.equal(await recordStatuses([{ messageId: "wamid.A", status: "sent" }], { db: async () => null }), 0);
});

test("the migration and the code's own CREATE TABLE build the same table", async (t) => {
  const migrated = await openDb({ migrate: true });
  const lazy = await openDb({ migrate: false });
  if (!migrated || !lazy) return t.skip("node:sqlite unavailable");
  await recordStatuses([{ messageId: "wamid.A", status: "sent" }], deps(lazy.db));
  await recordStatuses([{ messageId: "wamid.A", status: "sent" }], deps(migrated.db));
  const shape = (s: SqliteDb) => ({
    columns: s.prepare("PRAGMA table_info(wa_status)").all().map(plain),
    indexes: s.prepare("PRAGMA index_list(wa_status)").all().map(plain).map((r) => ({ name: r?.name, unique: r?.unique, origin: r?.origin })),
  });
  assert.deepEqual(shape(lazy.sqlite), shape(migrated.sqlite));
  assert.deepEqual(shape(lazy.sqlite).columns.map((c) => c?.name), ["message_id", "status", "status_at", "error_code", "phone_key", "updated_at"]);
});
