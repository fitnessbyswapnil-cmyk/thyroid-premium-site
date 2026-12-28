import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  HEALTH_CHECK_KEYS,
  HEALTH_HEARTBEATS_DDL,
  STORED_CHECKS,
  WA_FAILURE_ALERT_RATE,
  healthDot,
  healthReport,
  heartbeatChanges,
  istYesterday,
  readHealthAlertInputs,
  readHealthHeartbeats,
  waFailureRateOf,
  writeHealthHeartbeats,
  yesterdaySpendOf,
  type HealthAlertInputs,
  type StoredCheck,
} from "./health-alerts.ts";
import { POLL_HEARTBEAT_KEY, POLL_STALE_BANNER_MS } from "./poll-health.ts";
import { INGEST_DUE_MS, RECENT_INGEST_MS, type FathomHealthReason } from "./fathom-health.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

// 12-Dec-2026 10:00 IST.
const NOW = Date.parse("2026-12-12T04:30:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;

const healthy: HealthAlertInputs = {
  yesterdaySpend: 550,
  waFailureRate: 0.02,
  fathom: "ok",
  deadMetaEvents24h: 0,
  pollLastRunAt: NOW - 4 * MIN,
};

test("all five checks fine: green, no reasons", () => {
  const d = healthDot(healthy, NOW);
  assert.equal(d.dot, "green");
  assert.deepEqual(d.reasons, []);
  for (const k of HEALTH_CHECK_KEYS) assert.equal(d.checks[k], "ok", k);
});

test("each alert turns the dot red with its own reason", () => {
  const cases: [Partial<HealthAlertInputs>, string, RegExp][] = [
    [{ yesterdaySpend: 0 }, "ads", /Ads spent ₹0 yesterday/],
    [{ waFailureRate: 0.11 }, "whatsapp", /WhatsApp: 11% of messages failed in the last 24 hours/],
    [{ fathom: "ingest_stale" }, "fathom", /^Fathom: no recording has arrived in 7 days\.$/],
    [{ fathom: "silent_after_slot" }, "fathom", /^Fathom: a held call has no recording 24 hours after it ended\.$/],
    [{ deadMetaEvents24h: 1 }, "meta", /Meta: 1 event could not be delivered/],
    [{ pollLastRunAt: NOW - POLL_STALE_BANNER_MS - MIN }, "cron", /Timed messages have not run since/],
    [{ pollLastRunAt: null }, "cron", /never reported a run/],
  ];
  for (const [change, key, reason] of cases) {
    const d = healthDot({ ...healthy, ...change }, NOW);
    assert.equal(d.dot, "red", key);
    assert.equal(d.checks[key as keyof typeof d.checks], "alert", key);
    assert.equal(d.reasons.length, 1, key);
    assert.match(d.reasons[0], reason);
  }
});

test("exactly 10% WhatsApp failures is not above 10%", () => {
  assert.equal(healthDot({ ...healthy, waFailureRate: WA_FAILURE_ALERT_RATE }, NOW).checks.whatsapp, "ok");
});

test("unknown never turns the dot red", () => {
  const d = healthDot(
    { yesterdaySpend: null, waFailureRate: null, fathom: null, deadMetaEvents24h: null, pollLastRunAt: undefined },
    NOW,
  );
  assert.equal(d.dot, "green");
  assert.deepEqual(d.reasons, []);
  for (const k of HEALTH_CHECK_KEYS) assert.equal(d.checks[k], "unknown", k);
});

test("Fathom: only a real fault is red; unknown, a stale slot list and never ingested are unknown", () => {
  const unknown: FathomHealthReason[] = ["unknown", "slots_unknown", "no_ingest"];
  for (const fathom of unknown) {
    const d = healthDot({ ...healthy, fathom }, NOW);
    assert.equal(d.checks.fathom, "unknown", fathom);
    assert.equal(d.dot, "green", fathom);
    assert.deepEqual(d.reasons, [], fathom);
  }
  assert.equal(healthDot({ ...healthy, fathom: "ok" }, NOW).checks.fathom, "ok");
  const stale = healthDot({ ...healthy, fathom: "ingest_stale" }, NOW);
  const silent = healthDot({ ...healthy, fathom: "silent_after_slot" }, NOW);
  assert.equal(stale.checks.fathom, "alert");
  assert.equal(silent.checks.fathom, "alert");
  assert.notEqual(stale.reasons[0], silent.reasons[0], "each fault has its own line");
});

test("Fathom's lines name the same spans lib/fathom-health judges by", () => {
  assert.equal(RECENT_INGEST_MS, 7 * 24 * HOUR, "the ingest_stale line says 7 days");
  assert.equal(INGEST_DUE_MS, 24 * HOUR, "the silent_after_slot line says 24 hours");
});

test("several alerts: reasons in check order", () => {
  const d = healthDot({ ...healthy, deadMetaEvents24h: 2, yesterdaySpend: 0 }, NOW);
  assert.deepEqual(d.reasons, ["Ads spent ₹0 yesterday.", "Meta: 2 events could not be delivered after repeated tries."]);
});

// ── Yesterday's spend ───────────────────────────────────────────────────────

test("yesterday is India's calendar day, also just after midnight IST", () => {
  assert.equal(istYesterday(NOW), "2026-12-11");
  // 00:10 IST on 12-Dec is still 11-Dec in UTC; yesterday is 11-Dec in India.
  assert.equal(istYesterday(Date.parse("2026-12-11T18:40:00Z")), "2026-12-11");
  // 23:50 IST on 11-Dec: yesterday is 10-Dec.
  assert.equal(istYesterday(Date.parse("2026-12-11T18:20:00Z")), "2026-12-10");
});

test("yesterday's spend: a clean refresh after midnight decides; a missing day is ₹0 only then", () => {
  const fresh = new Date(NOW - HOUR).toISOString();
  const daily = [
    { date: "2026-12-10", spend: 600 },
    { date: "2026-12-11", spend: 412.5 },
  ];
  assert.equal(yesterdaySpendOf({ daily, asOf: fresh, lastRefresh: null }, NOW), 412.5);
  // No row for yesterday after a clean refresh: nothing was spent.
  assert.equal(yesterdaySpendOf({ daily: daily.slice(0, 1), asOf: null, lastRefresh: { at: fresh, error: "" } }, NOW), 0);
  // Last refresh was before midnight IST: yesterday is not fetched yet.
  const stale = new Date(Date.parse("2026-12-11T18:00:00Z")).toISOString();
  assert.equal(yesterdaySpendOf({ daily: daily.slice(0, 1), asOf: stale, lastRefresh: { at: stale, error: "" } }, NOW), null);
  // A refresh that failed does not count as fetched.
  assert.equal(yesterdaySpendOf({ daily: daily.slice(0, 1), asOf: stale, lastRefresh: { at: fresh, error: "windsor 500" } }, NOW), null);
  assert.equal(yesterdaySpendOf(null, NOW), null);
});

test("WhatsApp failure rate: failed and capped (#131049) over all messages in 24 hours; no messages is no rate", () => {
  const rows = (failed: number, ok: number, capped = 0) => [
    ...Array.from({ length: failed }, (_, i) => ({ messageId: `f${i}`, status: "failed" as const, statusAt: NOW - 1000, errorCode: 131026 })),
    ...Array.from({ length: capped }, (_, i) => ({ messageId: `c${i}`, status: "failed" as const, statusAt: NOW - 1000, errorCode: 131049 })),
    ...Array.from({ length: ok }, (_, i) => ({ messageId: `o${i}`, status: (["sent", "delivered", "read"] as const)[i % 3], statusAt: NOW - 1000, errorCode: null })),
  ];
  assert.equal(waFailureRateOf(rows(1, 9), NOW), 0.1);
  assert.equal(waFailureRateOf(rows(1, 8, 1), NOW), 0.2, "the cap counts as a failure");
  assert.equal(healthDot({ ...healthy, waFailureRate: waFailureRateOf(rows(2, 8), NOW) }, NOW).checks.whatsapp, "alert");
  assert.equal(waFailureRateOf([], NOW), null);
  assert.equal(waFailureRateOf(null, NOW), null);
});

// ── Since when ──────────────────────────────────────────────────────────────

test("only a stored check whose state changed is written, and the cron check never is", () => {
  const stored = new Map<string, StoredCheck>([
    ["ads", { state: "ok", since: NOW - 9 * HOUR }],
    ["whatsapp", { state: "alert", since: NOW - 2 * HOUR }],
    ["fathom", { state: "ok", since: NOW - 9 * HOUR }],
  ]);
  const d = healthDot({ ...healthy, waFailureRate: 0.5, deadMetaEvents24h: 3, pollLastRunAt: null }, NOW);
  const rows = heartbeatChanges(stored, d.checks, NOW);
  assert.deepEqual(rows, [{ key: "meta", state: "alert", since: NOW }]);
  assert.ok(!STORED_CHECKS.includes("cron" as never));
});

test("since: a stored alert keeps its time; a new alert has none yet; cron uses its last run", () => {
  const stored = new Map<string, StoredCheck>([
    ["whatsapp", { state: "alert", since: NOW - 2 * HOUR }],
    ["ads", { state: "ok", since: NOW - 9 * HOUR }],
  ]);
  const lastRun = NOW - HOUR;
  const d = healthDot({ ...healthy, waFailureRate: 0.5, yesterdaySpend: 0, pollLastRunAt: lastRun }, NOW);
  const r = healthReport(d, stored, lastRun);
  assert.deepEqual(r.since, {
    whatsapp: new Date(NOW - 2 * HOUR).toISOString(),
    cron: new Date(lastRun).toISOString(),
  });
});

// ── D1 ──────────────────────────────────────────────────────────────────────

test("the lazy DDL and migrations/0036 describe the same table, holding nothing about anyone", () => {
  const norm = (sql: string) =>
    sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").replace(/\s*;\s*/g, ";").replace(/;$/, "").trim();
  const file = read("migrations/0036_health_heartbeats.sql");
  assert.equal(norm(HEALTH_HEARTBEATS_DDL), norm(file));
  assert.match(file, /Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote/);
  assert.doesNotMatch(file.replace(/--[^\n]*/g, ""), /\b(DROP|DELETE)\b/i);
  assert.doesNotMatch(norm(file), /\b(email|name|phone|phone_key|tsh|report)\b/i);
});

test("heartbeats: written before the migration, read back, then only changes move", async () => {
  const d = sqliteD1();
  assert.equal((await readHealthHeartbeats(d.db)).size, 0, "no table yet reads as nothing stored");
  assert.equal(await writeHealthHeartbeats(d.db, [{ key: "ads", state: "alert", since: NOW }]), true);
  assert.deepEqual([...(await readHealthHeartbeats(d.db))], [["ads", { state: "alert", since: NOW }]]);
  await writeHealthHeartbeats(d.db, [{ key: "ads", state: "ok", since: NOW + HOUR }]);
  assert.deepEqual((await readHealthHeartbeats(d.db)).get("ads"), { state: "ok", since: NOW + HOUR });
  assert.equal(await writeHealthHeartbeats(d.db, []), false, "nothing to write: no statement");
  assert.equal(await writeHealthHeartbeats(null, [{ key: "ads", state: "ok", since: NOW }]), false);
});

test("a database that is down: nothing stored, nothing thrown", async () => {
  const down = sqliteD1({ schema: [HEALTH_HEARTBEATS_DDL], failReads: true, failWrites: true });
  assert.equal((await readHealthHeartbeats(down.db)).size, 0);
  assert.equal(await writeHealthHeartbeats(down.db, [{ key: "meta", state: "ok", since: NOW }]), false);
});

// ── The reader ──────────────────────────────────────────────────────────────

const tables = () => [
  read("migrations/0001_init.sql"),
  read("migrations/0002_ads_cache.sql"),
  read("migrations/0004_settings.sql"),
];

test("reader: heartbeat, dead events and the injected answers reach the dot", async () => {
  const d = sqliteD1({ schema: tables() });
  d.sql.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(
    POLL_HEARTBEAT_KEY, JSON.stringify({ sent: 1, sheetOk: true, pendingStale: false, waTokenError: false }), NOW - 3 * MIN,
  );
  d.sql.prepare(
    "INSERT INTO meta_events (event_id, event_name, status, attempts, payload_json, created_at) VALUES (?, ?, 'dead', 5, '{}', ?)",
  ).run("evt_aaaa", "SomeEvent", NOW - 2 * HOUR);
  const inputs = await readHealthAlertInputs({
    db: d.db,
    now: NOW,
    ads: { daily: [{ date: "2026-12-11", spend: 0 }], asOf: new Date(NOW - HOUR).toISOString(), lastRefresh: null },
    fathomHealth: async () => ({ healthy: true, reason: "ok" }),
    waFailureRate: async (now) => (now === NOW ? 0.25 : null),
  });
  assert.deepEqual(inputs, {
    yesterdaySpend: 0,
    waFailureRate: 0.25,
    fathom: "ok",
    deadMetaEvents24h: 1,
    pollLastRunAt: NOW - 3 * MIN,
  });
  assert.deepEqual(healthDot(inputs, NOW).checks, { ads: "alert", whatsapp: "alert", fathom: "ok", meta: "alert", cron: "ok" });
});

test("reader: no database, a throwing Fathom check and no rate supplied are all unknown", async () => {
  const inputs = await readHealthAlertInputs({
    db: null,
    now: NOW,
    ads: null,
    fathomHealth: async () => {
      throw new Error("down");
    },
  });
  assert.deepEqual(inputs, {
    yesterdaySpend: null,
    waFailureRate: null,
    fathom: null,
    deadMetaEvents24h: null,
    pollLastRunAt: undefined,
  });
  assert.equal(healthDot(inputs, NOW).dot, "green");
});

test("reader: Fathom's reason reaches the dot; never ingested stays unknown, a held call with no recording is red", async () => {
  const dotFor = async (reason: FathomHealthReason) =>
    healthDot(await readHealthAlertInputs({ db: null, now: NOW, ads: null, fathomHealth: async () => ({ healthy: false, reason }) }), NOW);
  const never = await dotFor("no_ingest");
  assert.equal(never.checks.fathom, "unknown");
  assert.equal(never.dot, "green");
  const silent = await dotFor("silent_after_slot");
  assert.equal(silent.checks.fathom, "alert");
  assert.deepEqual(silent.reasons, ["Fathom: a held call has no recording 24 hours after it ended."]);
});

test("nothing here can send: no Meta sender, no WhatsApp sender", () => {
  const src = read("lib/health-alerts.ts").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(src, /server-tracking|sendCAPIEvent|whatsapp\.ts|sendWhatsApp/);
});
