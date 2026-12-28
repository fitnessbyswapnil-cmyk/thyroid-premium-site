/**
 * Send-health numbers (lib/meta-health.ts, TRK-08), on real SQLite with the
 * ledger's own schema. Every id, uid, name, email and phone here is made up.
 *
 * What is held:
 *  - sent / waiting / gave up are counted from real events only, in the last
 *    24 hours; a waiting event is counted whatever its age;
 *  - a booking is covered only by its own schedule_<uid> row, sent, as a real
 *    event; the owner's test bookings and reschedules are on neither side;
 *  - what leaves the module for the desk and the nightly message is counts
 *    only, and a part that could not be read is null, never zero;
 *  - the module reads and never writes, sends or calls out.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";

// A made-up owner test phone, set before the owner rule is first asked.
process.env.OWNER_TEST_PHONES = "9000000009";
const {
  HEALTH_WINDOW_MS,
  healthLines,
  healthSnapshot,
  metaSendHealth,
  scheduleCoverage,
  scheduleEventId,
} = await import("./meta-health.ts");
type CoverageBooking = import("./meta-health.ts").CoverageBooking;
type HealthSnapshot = import("./meta-health.ts").HealthSnapshot;

const NOW = Date.parse("2026-12-09T16:07:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
/** Source with comments removed, so a doc comment naming a word is not code. */
const code = (p: string) =>
  src(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

// ── D1 on node:sqlite (same method as lib/meta-send-claims.test.ts) ──────────
type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...args: unknown[]): unknown;
    all(...args: unknown[]): unknown[];
    run(...args: unknown[]): { changes: number | bigint };
  };
};

async function openDb(
  trouble?: "throw" | "hang",
): Promise<{ db: D1Database; sqlite: SqliteDb; statements: string[] } | null> {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  sqlite.exec(src("migrations/0001_init.sql"));
  const statements: string[] = [];
  const plain = (r: unknown) => (r ? { ...(r as object) } : null);
  const guard = (): Promise<void> => {
    if (trouble === "throw") return Promise.reject(new Error("D1_ERROR: simulated"));
    if (trouble === "hang") return new Promise<void>(() => {});
    return Promise.resolve();
  };
  const prepare = (sql: string): D1PreparedStatement => {
    statements.push(sql);
    let args: unknown[] = [];
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        args = values;
        return stmt;
      },
      async first<T>() {
        await guard();
        return plain(sqlite.prepare(sql).get(...args)) as T | null;
      },
      async all<T>() {
        await guard();
        return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] };
      },
      async run() {
        await guard();
        return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
      },
    };
    return stmt;
  };
  const db: D1Database = {
    prepare,
    async batch<T>(list: D1PreparedStatement[]) {
      return Promise.all(list.map((s) => s.all<T>()));
    },
  };
  return { db, sqlite, statements };
}

type Seed = {
  id: string;
  name?: string;
  status: "sent" | "failed" | "dead";
  /** Milliseconds before NOW the row was created. */
  ago?: number;
  attempts?: number;
  testCode?: string;
};
function seed(sqlite: SqliteDb, rows: Seed[]) {
  const insert = sqlite.prepare(
    `INSERT INTO meta_events
       (event_id, event_name, status, attempts, last_error, payload_json, test_code, created_at, sent_at, next_retry_at)
     VALUES (?1, ?2, ?3, ?8, NULL, '{}', ?4, ?5, ?6, ?7)`,
  );
  for (const r of rows) {
    const created = NOW - (r.ago ?? HOUR);
    insert.run(
      r.id,
      r.name ?? "Schedule",
      r.status,
      r.testCode ?? null,
      created,
      r.status === "sent" ? created : null,
      r.status === "failed" && !r.testCode ? created + 15 * MIN : null,
      r.attempts ?? 1,
    );
  }
}

const booking = (uid: string, over: Partial<CoverageBooking> = {}): CoverageBooking => ({
  uid,
  createdAt: new Date(NOW - 2 * HOUR).toISOString(),
  name: "Asha Example",
  email: "asha.example@example.org",
  phone: "+91 90000 00001",
  ...over,
});

// ═════════════════════════════════════════════════════════════════════════════
// Sent, waiting, gave up
// ═════════════════════════════════════════════════════════════════════════════

test("3 sent, 1 waiting and 1 given up in the window come back as those counts", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  seed(o.sqlite, [
    { id: "schedule_uidA", status: "sent" },
    { id: "lead_evt_0001", name: "Lead", status: "sent", ago: 3 * HOUR },
    { id: "call_uidA", name: "CallHeld", status: "sent", ago: 23 * HOUR },
    { id: "schedule_uidB", status: "failed", ago: 40 * MIN },
    { id: "quiz_lead_0002", name: "QuizComplete", status: "dead", ago: 5 * HOUR },
  ]);
  assert.deepEqual(await metaSendHealth(o.db, NOW), { sent: 3, failed: 1, dead: 1, oldestFailedMinutes: 40 });
});

test("Test Events rows are counted nowhere", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  seed(o.sqlite, [
    { id: "schedule_real", status: "sent" },
    { id: "schedule_test1", status: "sent", testCode: "TEST00000" },
    { id: "schedule_test2", status: "failed", testCode: "TEST00000" },
    { id: "schedule_test3", status: "dead", testCode: "TEST00000" },
  ]);
  assert.deepEqual(await metaSendHealth(o.db, NOW), { sent: 1, failed: 0, dead: 0, oldestFailedMinutes: null });
});

test("a sale given up after 6 days of tries is counted that night", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  seed(o.sqlite, [
    { id: "program_gaveup", name: "Purchase", status: "dead", attempts: 17, ago: 6 * HEALTH_WINDOW_MS },
    { id: "program_gaveup_test", name: "Purchase", status: "dead", attempts: 17, ago: 6 * HEALTH_WINDOW_MS, testCode: "TEST00000" },
  ]);
  assert.equal((await metaSendHealth(o.db, NOW))?.dead, 1);
});

test("sent and given-up rows older than 24 hours are left out; the edge of the window is in", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  seed(o.sqlite, [
    { id: "schedule_old_sent", status: "sent", ago: HEALTH_WINDOW_MS + MIN },
    { id: "schedule_old_dead", status: "dead", ago: 3 * HEALTH_WINDOW_MS },
    { id: "schedule_edge", status: "sent", ago: HEALTH_WINDOW_MS },
  ]);
  assert.deepEqual(await metaSendHealth(o.db, NOW), { sent: 1, failed: 0, dead: 0, oldestFailedMinutes: null });
});

test("an event still waiting after more than 24 hours is counted, and dates the oldest wait", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  seed(o.sqlite, [
    { id: "schedule_stuck", status: "failed", ago: 30 * HOUR },
    { id: "schedule_fresh", status: "failed", ago: 10 * MIN },
  ]);
  assert.deepEqual(await metaSendHealth(o.db, NOW), { sent: 0, failed: 2, dead: 0, oldestFailedMinutes: 30 * 60 });
});

test("an empty ledger is zeros; a ledger that cannot be read is null, never zeros", async (t) => {
  const empty = await openDb();
  if (!empty) return t.skip("node:sqlite unavailable");
  assert.deepEqual(await metaSendHealth(empty.db, NOW), { sent: 0, failed: 0, dead: 0, oldestFailedMinutes: null });
  assert.equal(await metaSendHealth(null, NOW), null, "no ledger on this host");
  const broken = await openDb("throw");
  assert.equal(await metaSendHealth(broken!.db, NOW), null, "D1 error");
  assert.equal(await scheduleCoverage(broken!.db, [booking("uidA")], NOW), null, "D1 error");
  assert.equal(await scheduleCoverage(null, [booking("uidA")], NOW), null, "no ledger on this host");
});

test("a ledger that never answers is given up after two seconds, as null", async (t) => {
  const o = await openDb("hang");
  if (!o) return t.skip("node:sqlite unavailable");
  const started = Date.now();
  const [meta, coverage] = await Promise.all([metaSendHealth(o.db, NOW), scheduleCoverage(o.db, [booking("uidA")], NOW)]);
  assert.equal(meta, null);
  assert.equal(coverage, null);
  assert.ok(Date.now() - started < 4000, "side by side, not one after the other");
});

// ═════════════════════════════════════════════════════════════════════════════
// Bookings against Schedule
// ═════════════════════════════════════════════════════════════════════════════

test("2 bookings and 1 Schedule row: the other booking is the missing one", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  seed(o.sqlite, [{ id: "schedule_uidA", status: "sent" }]);
  assert.deepEqual(await scheduleCoverage(o.db, [booking("uidA"), booking("uidB")], NOW), {
    bookings: 2,
    scheduleSent: 1,
    missingUids: ["uidB"],
  });
});

test("the owner's own test booking is on neither side, sent or not", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  seed(o.sqlite, [
    { id: "schedule_uidA", status: "sent" },
    { id: "schedule_ownerSent", status: "sent", testCode: "TEST00000" },
    { id: "schedule_ownerReal", status: "sent" },
  ]);
  const coverage = await scheduleCoverage(
    o.db,
    [
      booking("uidA"),
      // His domain, his test phone: each alone marks the booking as his.
      booking("ownerSent", { name: "Test Booking", email: "anything@swapnilumbarkarfitness.in", phone: "" }),
      booking("ownerReal", { name: "Test Booking", email: "tester@example.org", phone: "+91 90000 00009" }),
      booking("ownerNone", { name: "Test Booking", email: "anything@swapnilumbarkarfitness.in", phone: "" }),
    ],
    NOW,
  );
  assert.deepEqual(coverage, { bookings: 1, scheduleSent: 1, missingUids: [] });
});

test("only the booking's own Schedule, sent as a real event, covers it", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  seed(o.sqlite, [
    { id: "schedule_waiting", status: "failed" },
    { id: "schedule_gaveup", status: "dead" },
    { id: "schedule_testonly", status: "sent", testCode: "TEST00000" },
    { id: "qsched_otherevent", name: "QualifiedSchedule", status: "sent" },
    { id: "schedule_covered", status: "sent", ago: 20 * HOUR },
  ]);
  const coverage = await scheduleCoverage(
    o.db,
    ["waiting", "gaveup", "testonly", "otherevent", "norow", "covered"].map((uid) => booking(uid)),
    NOW,
  );
  assert.deepEqual(coverage, {
    bookings: 6,
    scheduleSent: 1,
    missingUids: ["waiting", "gaveup", "testonly", "otherevent", "norow"],
  });
});

test("a reschedule, an older booking, a repeat and a blank uid are not bookings in the window", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  seed(o.sqlite, [{ id: "schedule_uidA", status: "sent" }]);
  const coverage = await scheduleCoverage(
    o.db,
    [
      booking("uidA"),
      booking("uidA"),
      booking("  "),
      booking("moved", { rescheduledFromUid: "uidA" }),
      booking("lastweek", { createdAt: new Date(NOW - HEALTH_WINDOW_MS - MIN).toISOString() }),
      booking("epoch", { createdAt: NOW - 5 * MIN }),
    ],
    NOW,
  );
  assert.deepEqual(coverage, { bookings: 2, scheduleSent: 1, missingUids: ["epoch"] });
});

test("no bookings is zeros without asking the ledger; bookings with no readable date are null", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.deepEqual(await scheduleCoverage(o.db, [], NOW), { bookings: 0, scheduleSent: 0, missingUids: [] });
  assert.deepEqual(o.statements, [], "no D1 call for an empty day");
  assert.equal(
    await scheduleCoverage(o.db, [booking("uidA", { createdAt: "" }), booking("uidB", { createdAt: "not a date" })], NOW),
    null,
    "a list whose dates cannot be read is not 'nobody booked'",
  );
  // One readable date is enough to trust the list; the undated booking is left out.
  seed(o.sqlite, [{ id: "schedule_uidC", status: "sent" }]);
  assert.deepEqual(await scheduleCoverage(o.db, [booking("uidA", { createdAt: "" }), booking("uidC")], NOW), {
    bookings: 1,
    scheduleSent: 1,
    missingUids: [],
  });
});

test("a long day is looked up in parts and still counted whole", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const uids = Array.from({ length: 200 }, (_, i) => `bulk${String(i).padStart(3, "0")}`);
  seed(o.sqlite, uids.slice(0, 150).map((uid) => ({ id: `schedule_${uid}`, status: "sent" as const })));
  const coverage = await scheduleCoverage(o.db, uids.map((uid) => booking(uid)), NOW);
  assert.equal(coverage?.bookings, 200);
  assert.equal(coverage?.scheduleSent, 150);
  assert.deepEqual(coverage?.missingUids, uids.slice(150));
  assert.ok(o.statements.length >= 3, "more than one statement, each under D1's bound-value limit");
  for (const sql of o.statements) assert.ok((sql.match(/\?\d+/g) ?? []).length <= 100);
});

test("the Schedule id is the one the sender mints", () => {
  assert.equal(scheduleEventId("abc123"), "schedule_abc123");
  assert.match(src("app/api/cal-webhook/route.ts"), /const eventId = `schedule_\$\{uid\}`/);
});

// ═════════════════════════════════════════════════════════════════════════════
// The snapshot and its sentences
// ═════════════════════════════════════════════════════════════════════════════

test("the snapshot is counts only: no uid, no event id, no identity", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  seed(o.sqlite, [
    { id: "schedule_uidA", status: "sent" },
    { id: "schedule_uidB", status: "failed", ago: 12 * MIN },
  ]);
  const snapshot = await healthSnapshot({ db: o.db, bookings: [booking("uidA"), booking("uidB")], nowMs: NOW });
  assert.deepEqual(snapshot, {
    generatedAt: "2026-12-09T16:07:00.000Z",
    windowHours: 24,
    meta: { sent: 1, failed: 1, dead: 0, oldestFailedMinutes: 12 },
    schedule: { bookings: 2, scheduleSent: 1, missing: 1 },
  });
  const wire = JSON.stringify({ ...snapshot, lines: healthLines(snapshot) });
  assert.doesNotMatch(wire, /uidA|uidB|schedule_|Asha|example\.org|90000/);
});

test("no bookings list, or no ledger, is a null part and not a zero", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const noCal = await healthSnapshot({ db: o.db, bookings: null, nowMs: NOW });
  assert.deepEqual(noCal.meta, { sent: 0, failed: 0, dead: 0, oldestFailedMinutes: null });
  assert.equal(noCal.schedule, null);
  const noLedger = await healthSnapshot({ db: null, bookings: [booking("uidA")], nowMs: NOW });
  assert.equal(noLedger.meta, null);
  assert.equal(noLedger.schedule, null);
});

const snap = (over: Partial<HealthSnapshot>): HealthSnapshot => ({
  generatedAt: "2026-12-09T16:07:00.000Z",
  windowHours: 24,
  meta: { sent: 7, failed: 0, dead: 0, oldestFailedMinutes: null },
  schedule: { bookings: 2, scheduleSent: 2, missing: 0 },
  ...over,
});

test("the nightly lines, word for word", () => {
  assert.deepEqual(healthLines(snap({})), [
    "Meta events, last 24 h: 7 sent, 0 waiting, 0 gave up.",
    "Bookings 2, Schedule sent 2.",
  ]);
  assert.deepEqual(
    healthLines(
      snap({
        meta: { sent: 4, failed: 2, dead: 1, oldestFailedMinutes: 95 },
        schedule: { bookings: 3, scheduleSent: 1, missing: 2 },
      }),
    ),
    [
      "Meta events, last 24 h: 4 sent, 2 waiting, 1 gave up.",
      "Bookings 3, Schedule sent 1.",
      "Missing Schedule for 2 booking(s).",
    ],
  );
});

test("a part that could not be read says so, instead of going quiet", () => {
  assert.deepEqual(healthLines(snap({ meta: null, schedule: null })), [
    "Meta events, last 24 h: could not be counted.",
    "Bookings against Schedule: could not be counted.",
  ]);
});

// ═════════════════════════════════════════════════════════════════════════════
// Read-only, counts only: held in the source
// ═════════════════════════════════════════════════════════════════════════════

test("the module reads the ledger and nothing else: no write, no send, no outside call", () => {
  const lib = code("lib/meta-health.ts");
  assert.doesNotMatch(lib, /\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/, "no statement that changes the ledger");
  assert.doesNotMatch(lib, /\bfetch\(|sendCAPIEvent|sendToCAPI|server-tracking/, "no network call, no sender");
  assert.doesNotMatch(lib, /last_error|payload_json/, "no error text and no stored payload is read");
  assert.deepEqual(
    [...lib.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]).sort(),
    // poll-health: one line of SQL, from a file with no runtime import of its own.
    ["./ledger.ts", "./owner-filter.ts", "./poll-health.ts"],
  );
});

test("the desk route is behind the admin key and answers with the snapshot only", () => {
  const route = code("app/api/admin/health/route.ts");
  const guard = route.indexOf("if (!checkAdminKey(req))");
  assert.ok(guard > 0, "the key is checked");
  for (const later of ["getLedgerDb()", "fetchBookings(", "healthSnapshot("]) {
    assert.ok(route.indexOf(later) > guard, `${later} runs only after the key check`);
  }
  assert.doesNotMatch(route, /missingUids|scheduleCoverage|ledgerSummary|last_error/, "no id list, no error text");
  assert.doesNotMatch(route, /error:\s*cal\.error|cal\.error\s*[,}]/, "the Cal.com read's error text never leaves");
  assert.doesNotMatch(route, /sendCAPIEvent|sendToCAPI|\bafter\(/, "it sends nothing");
  assert.match(route, /\{ ok: true, \.\.\.snapshot, lines: healthLines\(snapshot\) \}/);
  assert.doesNotMatch(route, /export async function (POST|PUT|PATCH|DELETE)/, "GET only");
});
