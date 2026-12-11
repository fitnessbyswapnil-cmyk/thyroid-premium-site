/**
 * lib/report-markers.ts: the queue, the notice, and the readers the Blocker
 * Map, the Root Cause page and the desk use. The SQL runs for real on
 * node:sqlite behind a small D1 adapter, the way lib/onboarding-send.test.ts
 * does it. Every person and value here is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  REPORT_MARKERS_DDL,
  claimRead,
  finishRead,
  getReportMarkers,
  phoneKeysWithVerifiedReport,
  queueReportRead,
  queuedReads,
  readNotice,
  recordReportReadingNotice,
  reportMarkersFor,
  reportsNeedingCheck,
} from "./report-markers.ts";
import { CONSENT_WORDING } from "./consent-wording.ts";
import { hashKey } from "./journey-store.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const NOW = Date.parse("2026-12-12T06:00:00Z");
const PHONE = "9999900001";

// ── D1 on node:sqlite ────────────────────────────────────────────────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb() {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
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
  const db: D1Database = {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      const out: { results: T[] }[] = [];
      for (const s of statements) out.push(await s.all<T>());
      return out;
    },
  };
  const rows = (table = "report_markers") => sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().map(plain) as Record<string, unknown>[];
  return { db, sqlite, rows };
}

const keyOf = (phone: string) => hashKey(`p:${phone}`);
const queued = async (db: D1Database, o: { fileId: string; phoneKey: string; at?: number }) =>
  queueReportRead(db, { phoneKey: o.phoneKey, fileId: o.fileId, mediaId: "100000000001", mime: "image/jpeg", receivedAt: (o.at ?? NOW) - 1000, now: o.at ?? NOW });

// ── The tables ──────────────────────────────────────────────────────────────

test("the lazy DDL and migrations/0031 describe the same tables", () => {
  const norm = (sql: string) => sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").replace(/\s*;\s*/g, ";").replace(/;$/, "").trim();
  const file = read("migrations/0031_report_markers.sql");
  assert.equal(norm(REPORT_MARKERS_DDL.join(";")), norm(file));
  assert.match(file, /Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote/);
  assert.doesNotMatch(file.replace(/--[^\n]*/g, ""), /\b(DROP|DELETE|ALTER)\b/i);
  // Her phone only as a key, and never her name.
  assert.doesNotMatch(norm(file), /\b(name|email|phone TEXT|phone10|patient)\b/i);
});

test("lib/report-save queues a report right after it is saved, and nowhere else", () => {
  const src = code(read("lib/report-save.ts"));
  assert.equal(src.match(/queueReportRead\(/g)?.length, 1);
  assert.match(src, /await recordSaved\(db, \{[\s\S]*?\}\)\.catch\(logged\("D1 write"\)\);\s*await queueReportRead\(db, \{\s*phoneKey: facts\.phoneKey, fileId: file\.id, mediaId, mime: mimeType, receivedAt: facts\.receivedAt, now: d\.now\(\),\s*\}\)\.catch\(logged\("D1 queue"\)\);/);
});

// ── The queue ───────────────────────────────────────────────────────────────

test("a file is queued once; a second save of it changes nothing", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const key = await keyOf(PHONE);
  await queued(o.db, { fileId: "FILEaaaaaaaaaaaa", phoneKey: key });
  await queued(o.db, { fileId: "FILEaaaaaaaaaaaa", phoneKey: key, at: NOW + 60_000 });
  const rows = o.rows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "queued");
  assert.equal(rows[0].queued_at, NOW);
  assert.equal(rows[0].phone_key, key);
});

test("a claim keeps a second run off the report until it goes stale", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await queued(o.db, { fileId: "FILEaaaaaaaaaaaa", phoneKey: await keyOf(PHONE) });
  assert.equal(await claimRead(o.db, "FILEaaaaaaaaaaaa", NOW), true);
  assert.equal(await claimRead(o.db, "FILEaaaaaaaaaaaa", NOW + 60_000), false, "held");
  assert.deepEqual(await queuedReads(o.db, NOW + 60_000, 5), [], "a held report is not offered");
  assert.equal(await claimRead(o.db, "FILEaaaaaaaaaaaa", NOW + 11 * 60_000), true, "stale after 10 minutes");
  assert.equal(o.rows()[0].attempts, 2, "each claim counts as an attempt");
});

// ── The notice ──────────────────────────────────────────────────────────────

test("the notice keeps its first moment for a version, by phone key only", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.equal(await recordReportReadingNotice(o.db, `+91 ${PHONE}`, NOW), true);
  assert.equal(await recordReportReadingNotice(o.db, `91${PHONE}`, NOW + 86_400_000), true);
  assert.deepEqual(await readNotice(o.db, await keyOf(PHONE)), { version: CONSENT_WORDING.report_reading.version, sentAt: NOW });
  assert.ok(!JSON.stringify(o.rows("report_read_notices")).includes(PHONE), "no phone digits stored");
  assert.equal(await recordReportReadingNotice(null, PHONE, NOW), false, "no database: false, no throw");
  assert.equal(await recordReportReadingNotice(o.db, "12345", NOW), false, "no phone: nothing stored");
});

// ── The readers ─────────────────────────────────────────────────────────────

test("only verified markers are ever returned: newest report first, one per test", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const key = await keyOf(PHONE);
  for (const f of ["FILEold000000000", "FILEnew000000000", "FILEpage20000000", "FILEunsure000000"]) await queued(o.db, { fileId: f, phoneKey: key });
  const at = { now: NOW, model: "model-a" };
  await finishRead(o.db, "FILEold000000000", { status: "verified", reportDate: "2026-06-01", markers: [{ name: "TSH", value: 9.1, unit: "uIU/mL", low: 0.4, high: 4.2 }] }, at);
  await finishRead(o.db, "FILEnew000000000", { status: "verified", reportDate: "2026-11-20", markers: [{ name: "TSH", value: 6.8, unit: "uIU/mL", low: 0.4, high: 4.2 }] }, at);
  await finishRead(o.db, "FILEpage20000000", { status: "verified", reportDate: "2026-11-20", markers: [{ name: "Ferritin", value: 9, unit: "ng/mL", low: 13, high: 150 }] }, at);
  await finishRead(o.db, "FILEunsure000000", { status: "needs_check", reason: "name_mismatch" }, at);

  const got = await getReportMarkers(key, { db: async () => o.db });
  assert.deepEqual(got.map((m) => [m.name, m.value, m.reportDate]).sort(), [["Ferritin", 9, "2026-11-20"], ["TSH", 6.8, "2026-11-20"]]);
  assert.deepEqual(await getReportMarkers(await keyOf("9999900002"), { db: async () => o.db }), [], "another phone has none");
  assert.deepEqual(await getReportMarkers(key, { db: async () => null }), [], "no database: none");

  const her = await reportMarkersFor(key, { db: async () => o.db });
  assert.equal(her.status, "verified");
  assert.equal(her.markers.length, 2);
});

test("which phones have a verified report: one read per 50 phones, verified rows only", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const at = { now: NOW, model: "model-a" };
  const tsh = [{ name: "TSH", value: 6.8, unit: "uIU/mL", low: 0.4, high: 4.2 }];
  const keys = await Promise.all(Array.from({ length: 60 }, (_, i) => keyOf(`99999${String(i).padStart(5, "0")}`)));
  // Verified: the first and the 55th (past the first 50). Queued: the second. Needs a check: the third.
  for (const [i, f] of [[0, "FILEv0"], [54, "FILEv54"], [1, "FILEq1"], [2, "FILEn2"]] as const) await queued(o.db, { fileId: f, phoneKey: keys[i] });
  await finishRead(o.db, "FILEv0", { status: "verified", reportDate: "2026-11-20", markers: tsh }, at);
  await finishRead(o.db, "FILEv54", { status: "verified", reportDate: "2026-11-20", markers: tsh }, at);
  await finishRead(o.db, "FILEn2", { status: "needs_check", reason: "name_mismatch" }, at);

  let selects = 0;
  const counted = { ...o.db, prepare: (sql: string) => (/^\s*SELECT/i.test(sql) && selects++, o.db.prepare(sql)) } as typeof o.db;
  const got = await phoneKeysWithVerifiedReport(counted, [...keys, keys[0]]);
  assert.deepEqual([...got].sort(), [keys[0], keys[54]].sort());
  assert.equal(selects, 2, "60 phones: two reads");

  selects = 0;
  assert.equal((await phoneKeysWithVerifiedReport(counted, [])).size, 0);
  assert.equal(selects, 0, "no phones: no read");
  assert.deepEqual([...(await phoneKeysWithVerifiedReport(o.db, [keys[1], keys[2]]))], [], "queued and needs_check do not count");

  const broken = {
    ...o.db,
    prepare: (sql: string) => {
      if (/^\s*SELECT/i.test(sql)) throw new Error("D1 down");
      return o.db.prepare(sql);
    },
  } as typeof o.db;
  await assert.rejects(phoneKeysWithVerifiedReport(broken, [keys[0]]), /D1 down/, "a failed read is not an empty answer");
});

test("her status when nothing is verified: the newest report's, with its reason", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const key = await keyOf(PHONE);
  const deps = { db: async () => o.db };
  assert.deepEqual(await reportMarkersFor(key, deps), { status: "none", reason: null, markers: [] });
  await queued(o.db, { fileId: "FILEa00000000000", phoneKey: key });
  assert.deepEqual(await reportMarkersFor(key, deps), { status: "queued", reason: null, markers: [] });
  await finishRead(o.db, "FILEa00000000000", { status: "needs_check", reason: "too_old" }, { now: NOW, model: "m" });
  assert.deepEqual(await reportMarkersFor(key, deps), { status: "needs_check", reason: "too_old", markers: [] });
  const row = o.rows()[0];
  assert.equal(row.markers, null, "nothing kept from a report that did not pass");
  assert.equal(row.report_date, null);
});

test("the Needs-you list: needs_check rows only, newest first, with phone key, reason and when it arrived", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const key = await keyOf(PHONE);
  await queued(o.db, { fileId: "FILEa00000000000", phoneKey: key, at: NOW - 3_600_000 });
  await queued(o.db, { fileId: "FILEb00000000000", phoneKey: key, at: NOW });
  await queued(o.db, { fileId: "FILEc00000000000", phoneKey: key, at: NOW });
  await finishRead(o.db, "FILEa00000000000", { status: "needs_check", reason: "no_consent" }, { now: NOW, model: null });
  await finishRead(o.db, "FILEb00000000000", { status: "needs_check", reason: "no_range" }, { now: NOW, model: "m" });
  const list = await reportsNeedingCheck({ db: async () => o.db });
  assert.deepEqual(list, [
    { phoneKey: key, fileId: "FILEb00000000000", reason: "no_range", receivedAt: NOW - 1000 },
    { phoneKey: key, fileId: "FILEa00000000000", reason: "no_consent", receivedAt: NOW - 3_600_000 - 1000 },
  ]);
});
