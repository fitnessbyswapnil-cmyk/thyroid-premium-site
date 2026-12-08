/**
 * The Meta send timeout (lib/server-tracking.ts sendToCAPI, TRK-08), tested
 * both ways:
 *
 *  IN TIME    a send Meta answers in time goes out exactly once, and the
 *             request is the same as before the timeout existed: same URL,
 *             method, headers and body, byte for byte. Only a signal is new.
 *  TIMED OUT  a send Meta never answers is cut, comes back as `timeout`, is
 *             recorded 'failed' with a retry time, and is not sent a second
 *             time in the same request. The retry cron then resends the same
 *             event, same id, same time, once.
 *
 * Nothing here reaches Meta: fetch is replaced before the sender loads. The
 * pixel id, the token and every identity are made up.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BACKOFF_BASE_MS, type D1Database, type D1PreparedStatement } from "./ledger.ts";
import { scheduleCustomData } from "./meta-custom-data.ts";
import { runMetaRetry } from "./meta-retry-run.ts";
import type { CAPIEvent, CAPIResult } from "./server-tracking.ts";

// ── The wire, faked before the sender loads ──────────────────────────────────
type Init = { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal };
type Call = { url: string; init: Init };
const calls: Call[] = [];
/** What the fake Meta does with the next requests. */
let wire: "ok" | "hang" | "stall_body" | "network_error" | "meta_400" = "ok";

/**
 * Rejects when the request's own signal aborts, as a real fetch does. A
 * request with no signal would hang for good, so it fails at once instead and
 * the test names the missing signal rather than stalling the suite.
 */
const untilAborted = (signal: AbortSignal | undefined) =>
  new Promise<never>((_, reject) => {
    if (!signal) return reject(new Error("the request carries no signal"));
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

process.env.META_PIXEL_ID = "PIXEL_TEST";
process.env.META_CAPI_TOKEN = "TOKEN_TEST";
globalThis.fetch = (async (url: string, init: Init) => {
  calls.push({ url: String(url), init });
  if (wire === "hang") return untilAborted(init.signal);
  if (wire === "network_error") throw new TypeError("fetch failed");
  if (wire === "stall_body") return { ok: true, status: 200, json: () => untilAborted(init.signal) };
  if (wire === "meta_400") {
    return new Response(JSON.stringify({ error: { message: "Invalid parameter" } }), { status: 400 });
  }
  return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
}) as unknown as typeof fetch;

// Loaded as a namespace, so the IN TIME request test can also be run against
// the sender as it was before the timeout (it uses none of the new exports).
const ST = await import("./server-tracking.ts");
const { sendCAPIEvent, sendToCAPI, sendThroughLedger } = ST;

beforeEach(() => {
  calls.length = 0;
  wire = "ok";
});

const NOW = Date.parse("2026-12-09T06:30:00.000Z");
const EVENT_TIME_S = Math.floor(NOW / 1000);
const HASH = "a".repeat(64);
const SHORT_MS = 25;
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/** The request body Meta has always been sent for this Schedule, written out by hand. */
const SCHEDULE_BODY =
  `{"data":[{"event_name":"Schedule","event_id":"schedule_TESTuid0001","event_time":${EVENT_TIME_S},` +
  `"action_source":"website","user_data":{"external_id":"${HASH}"},` +
  `"event_source_url":"https://www.swapnilumbarkarfitness.in/session-booked",` +
  `"custom_data":{"content_name":"strategy_call","value":0,"currency":"INR"}}]}`;
const SCHEDULE_BODY_TEST_CODE = `${SCHEDULE_BODY.slice(0, -1)},"test_event_code":"TEST00000"}`;

const sendSchedule = (testCode?: string) =>
  sendCAPIEvent("Schedule", {
    eventId: "schedule_TESTuid0001",
    sourceUrl: "https://www.swapnilumbarkarfitness.in/session-booked",
    userData: { external_id: HASH },
    customData: scheduleCustomData(),
    eventTime: EVENT_TIME_S,
    ...(testCode ? { testCode } : {}),
  });

const scheduleEvent = (id = "schedule_TESTuid0002"): CAPIEvent => ({
  event_name: "Schedule",
  event_id: id,
  event_time: EVENT_TIME_S,
  action_source: "website",
  user_data: { external_id: HASH },
  event_source_url: "https://www.swapnilumbarkarfitness.in/session-booked",
  custom_data: scheduleCustomData(),
});

// ── D1 on node:sqlite (same method as lib/meta-send-claims.test.ts) ──────────
type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...args: unknown[]): unknown;
    all(...args: unknown[]): unknown[];
    run(...args: unknown[]): { changes: number | bigint };
  };
};

async function openDb(): Promise<{ db: D1Database; sqlite: SqliteDb } | null> {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  sqlite.exec(src("migrations/0001_init.sql"));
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
  const db: D1Database = {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      return Promise.all(statements.map((s) => s.all<T>()));
    },
  };
  return { db, sqlite };
}

type MetaRow = { status: string; attempts: number; last_error: string | null; next_retry_at: number | null; sent_at: number | null };
const metaRow = (sqlite: SqliteDb, id: string) =>
  sqlite
    .prepare("SELECT status, attempts, last_error, next_retry_at, sent_at FROM meta_events WHERE event_id = ?1")
    .get(id) as MetaRow | undefined;
const claims = (sqlite: SqliteDb, id: string) =>
  (sqlite.prepare("SELECT COUNT(*) AS n FROM meta_send_claims WHERE event_id = ?1").get(id) as { n: number }).n;

/** sendToCAPI with the short wait, the way sendWithLedger passes the real one. */
const shortSend = (events: CAPIEvent[], testCode?: string): Promise<CAPIResult> =>
  sendToCAPI(events, testCode, { timeoutMs: SHORT_MS });

// ═════════════════════════════════════════════════════════════════════════════
// IN TIME
// ═════════════════════════════════════════════════════════════════════════════

test("IN TIME: a send Meta answers in time goes out exactly once, with the same request bytes as before", async () => {
  const result = await sendSchedule();
  assert.equal(calls.length, 1, "exactly one request");
  const { url, init } = calls[0];
  assert.equal(url, "https://graph.facebook.com/v19.0/PIXEL_TEST/events");
  assert.equal(init.method, "POST");
  assert.deepEqual(init.headers, { "Content-Type": "application/json", Authorization: "Bearer TOKEN_TEST" });
  assert.equal(init.body, SCHEDULE_BODY, "the body, byte for byte");
  assert.equal(result.success, true);
  assert.equal(result.events_received, 1);
  assert.deepEqual(result.raw, { events_received: 1 });
});

test("IN TIME: a Test Events send keeps its body too, the code last", async () => {
  await sendSchedule("TEST00000");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.body, SCHEDULE_BODY_TEST_CODE);
});

test("IN TIME: the only new thing on the request is a signal, set to ten seconds", async () => {
  assert.equal(ST.CAPI_SEND_TIMEOUT_MS, 10_000);
  const asked: number[] = [];
  const real = AbortSignal.timeout;
  AbortSignal.timeout = (ms: number) => {
    asked.push(ms);
    return real.call(AbortSignal, ms);
  };
  try {
    await sendSchedule();
  } finally {
    AbortSignal.timeout = real;
  }
  assert.deepEqual(asked, [10_000], "one signal a send, at the real figure when no test passes its own");
  assert.deepEqual(Object.keys(calls[0].init).sort(), ["body", "headers", "method", "signal"]);
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.equal(calls[0].init.signal.aborted, false, "an answered send is never cut");
});

test("IN TIME: through the ledger it is sent once, recorded sent, and a second call sends nothing", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const event = scheduleEvent();
  const deps = { db: o.db, send: shortSend, now: () => NOW };
  const first = await sendThroughLedger(event, undefined, deps);
  assert.equal(first.success, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.body, JSON.stringify({ data: [event] }));
  assert.equal(metaRow(o.sqlite, event.event_id)?.status, "sent");

  const second = await sendThroughLedger(event, undefined, deps);
  assert.equal(second.duplicate, true);
  assert.equal(calls.length, 1, "still one request");
});

// ═════════════════════════════════════════════════════════════════════════════
// TIMED OUT
// ═════════════════════════════════════════════════════════════════════════════

test("TIMED OUT: a send Meta never answers is recorded failed for the retry cron and is not sent twice in the same request", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const event = scheduleEvent();
  wire = "hang";
  const started = Date.now();
  const result = await sendThroughLedger(event, undefined, { db: o.db, send: shortSend, now: () => NOW });
  const took = Date.now() - started;

  assert.deepEqual(result, { success: false, error: "timeout" });
  assert.equal(ST.CAPI_TIMEOUT_ERROR, "timeout");
  assert.ok(took < 2000, `cut at the timeout, not left hanging (took ${took} ms)`);
  assert.equal(calls.length, 1, "one request, no second try inside the request");
  assert.equal(calls[0].init.signal?.aborted, true, "the request itself was cut");
  const firstBody = calls[0].init.body;

  // Recorded for the existing retry path: 'failed', one attempt, due one backoff later.
  const row = metaRow(o.sqlite, event.event_id);
  assert.equal(row?.status, "failed");
  assert.equal(row?.attempts, 1);
  assert.equal(row?.last_error, "timeout");
  assert.equal(row?.next_retry_at, NOW + BACKOFF_BASE_MS);
  assert.equal(row?.sent_at, null);
  assert.equal(claims(o.sqlite, event.event_id), 0, "the send claim is given back, as after any failed send");

  // Not due yet: the cron leaves it alone.
  wire = "ok";
  const early = await runMetaRetry({ db: o.db, send: (e) => shortSend(e), dryRun: false, now: () => NOW + 60_000 });
  assert.equal(early.due, 0);
  assert.equal(calls.length, 1);

  // Due: the cron resends the same event once, same id, same time, same bytes.
  const at = NOW + BACKOFF_BASE_MS;
  const run = await runMetaRetry({ db: o.db, send: (e) => shortSend(e), dryRun: false, now: () => at });
  assert.equal(run.sent, 1);
  assert.equal(calls.length, 2, "the retry is the one and only resend");
  assert.equal(calls[1].init.body, firstBody, "the resend is the same event: same event_id, same event_time");
  assert.equal(metaRow(o.sqlite, event.event_id)?.status, "sent");
  assert.equal(metaRow(o.sqlite, event.event_id)?.attempts, 2);

  // And never again.
  const again = await runMetaRetry({ db: o.db, send: (e) => shortSend(e), dryRun: false, now: () => at + BACKOFF_BASE_MS });
  assert.equal(again.due, 0);
  assert.equal(calls.length, 2);
});

test("TIMED OUT: a body that stalls after the status line is cut the same way", async () => {
  wire = "stall_body";
  const result = await shortSend([scheduleEvent()]);
  assert.deepEqual(result, { success: false, error: "timeout" });
  assert.equal(calls.length, 1);
});

test("TIMED OUT: a send with no ledger (PageView) fails once and is not retried", async () => {
  wire = "hang";
  const result = await shortSend([{ ...scheduleEvent("pv_TEST0001"), event_name: "PageView" }]);
  assert.deepEqual(result, { success: false, error: "timeout" });
  assert.equal(calls.length, 1);
});

test("a failure that is not the timeout keeps its own error text", async () => {
  wire = "network_error";
  const network = await shortSend([scheduleEvent()]);
  assert.equal(network.success, false);
  assert.equal(network.error, "TypeError: fetch failed");

  wire = "meta_400";
  const refused = await shortSend([scheduleEvent()]);
  assert.equal(refused.success, false);
  assert.equal(refused.error, "Invalid parameter");
  assert.equal(calls.length, 2, "one request each");
});

test("the sender makes one network call, and no caller passes its own timeout", () => {
  const sender = src("lib/server-tracking.ts");
  assert.equal(sender.match(/\bfetch\(/g)?.length, 1, "sendToCAPI holds the only fetch");
  assert.match(sender, /const signal = AbortSignal\.timeout\(timeoutMs\)/);
  // The one production call that passes arguments by hand is the retry cron.
  assert.match(src("app/api/cron/meta-retry/route.ts"), /send: \(events\) => sendToCAPI\(events\)/);
  assert.match(sender, /\{ db, send: sendToCAPI \}/);
});
