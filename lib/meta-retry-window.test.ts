/**
 * How long a failed Meta send is retried (lib/ledger.ts planAfterFailure), run
 * end to end on real SQLite with a clock: the live send (sendThroughLedger),
 * then the timed job (runMetaRetry) every 15 minutes for up to eight days.
 *
 *  - an event Meta refuses every time is tried with growing waits until 6 days
 *    after event_time, then goes 'dead';
 *  - an event Meta takes on day 3 is 'sent', with its first id and event_time;
 *  - Lead and Schedule, which her browser sends too, stop inside the 48 hours
 *    in which Meta pairs the two copies;
 *  - an event already older than 6 days when its first send fails keeps five
 *    tries, inside Meta's 7-day limit;
 *  - a test send and a 'dead' row are never picked up by the timed job;
 *  - rows that keep failing do not hold a new row back.
 *
 * Nothing here reaches Meta: the network call is a fake. Every id is made up.
 */
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  EXPIRY_MARGIN_S,
  MAX_ATTEMPTS,
  META_MAX_EVENT_AGE_S,
  planAfterFailure,
  RETRY_BATCH_SIZE,
  type D1Database,
  type D1PreparedStatement,
  type MetaEventRow,
} from "./ledger.ts";
import { sendThroughLedger, type CAPIEvent, type CAPIResult } from "./server-tracking.ts";
import { runMetaRetry } from "./meta-retry-run.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** The timed job's tick. */
const TICK = 15 * MIN;
/** The live sends happen here, on a tick. */
const T0 = Date.parse("2026-12-10T06:00:00.000Z");
const HASH = "a".repeat(64);
const IP = "203.0.113.7";

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...args: unknown[]): unknown;
    all(...args: unknown[]): unknown[];
    run(...args: unknown[]): { changes: number | bigint };
  };
};

async function openDb(): Promise<D1Database | null> {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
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
  return {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      return Promise.all(statements.map((s) => s.all<T>()));
    },
  };
}

type Sent = { id: string; name: string; eventTime: number; at: number };

/** Meta, faked: refuses an event until `takes` says yes, and notes every try. */
function fakeMeta(takes: (id: string, at: number) => boolean) {
  const tries: Sent[] = [];
  const send = async (events: CAPIEvent[]): Promise<CAPIResult> => {
    const [e] = events;
    const at = Date.now();
    tries.push({ id: e.event_id, name: e.event_name, eventTime: e.event_time, at });
    return takes(e.event_id, at) ? { success: true, events_received: 1 } : { success: false, error: "Meta 500" };
  };
  return { tries, send };
}

const eventOf = (name: string, id: string, eventTimeMs: number): CAPIEvent => ({
  event_name: name,
  event_id: id,
  event_time: Math.floor(eventTimeMs / 1000),
  action_source: "website",
  user_data: { external_id: HASH, client_ip_address: IP, client_user_agent: "UA" },
});

const rowOf = (db: D1Database, id: string) =>
  db.prepare("SELECT * FROM meta_events WHERE event_id = ?1").bind(id).first<MetaEventRow>();
const ipIn = (row: MetaEventRow | null) => JSON.parse(row!.payload_json).user_data.client_ip_address as string | undefined;

/** Everything here reads Date.now(), so the clock is node's own fake one. */
function startClock(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  // The ledger logs one line for each failed send.
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "log", () => {});
}

/** Run the timed job on every tick after T0, up to and including `until`. */
async function runJobUntil(
  t: TestContext,
  db: D1Database,
  send: (events: CAPIEvent[]) => Promise<CAPIResult>,
  until: number,
  eachTick?: (at: number) => Promise<void>,
) {
  for (let at = Date.now() + TICK; at <= until; at += TICK) {
    t.mock.timers.setTime(at);
    await runMetaRetry({ db, send, dryRun: false });
    await eachTick?.(at);
  }
}

/** The three that only the server sends. */
const EVENTS = [
  ["QuizComplete", "quiz_dq_1786000000000_ab12cd"],
  ["CallHeld", "call_AbCdEfGhIjKl"],
  ["Purchase", "program_dq_1786000000000_ab12cd"],
] as const;

for (const [name, id] of EVENTS) {
  test(`${name}: refused every time, it is tried with growing waits until 6 days after it happened, then goes dead`, async (t) => {
    const db = await openDb();
    if (!db) return t.skip("node:sqlite unavailable");
    startClock(t);
    const meta = fakeMeta(() => false);
    const e = eventOf(name, id, T0);
    await sendThroughLedger(e, undefined, { db, send: meta.send });

    await runJobUntil(t, db, meta.send, T0 + 8 * DAY, async (at) => {
      const row = await rowOf(db, id);
      assert.equal(ipIn(row), row!.status === "failed" ? IP : undefined, `IP at ${(at - T0) / HOUR} h`);
    });

    const at = meta.tries.map((s) => s.at - T0);
    const waits = at.slice(1).map((ms, i) => ms - at[i]);
    const last = at[at.length - 1];
    assert.ok(last > 5 * DAY, `still tried after day 5 (last try at ${last / HOUR} h)`);
    assert.ok(last <= 6 * DAY, `never tried later than day 6 (last try at ${last / HOUR} h)`);
    assert.deepEqual(waits.slice(0, 4), [15 * MIN, 30 * MIN, HOUR, 2 * HOUR], "the first four waits");
    waits.forEach((w, i) => assert.ok(i === 0 || w >= waits[i - 1], `wait ${i + 1} is not shorter than the one before`));
    assert.ok(Math.max(...waits) <= 12 * HOUR, "no wait is longer than 12 hours");

    assert.deepEqual([...new Set(meta.tries.map((s) => `${s.name} ${s.id} ${s.eventTime}`))], [`${name} ${id} ${e.event_time}`]);

    const row = await rowOf(db, id);
    assert.equal(row?.status, "dead");
    assert.equal(row?.attempts, meta.tries.length);
    assert.equal(row?.next_retry_at, null);
    assert.match(row?.last_error ?? "", new RegExp(`gave up after ${meta.tries.length} attempts`));
  });

  test(`${name}: refused until day 3, then taken: sent once, with its first id and event_time`, async (t) => {
    const db = await openDb();
    if (!db) return t.skip("node:sqlite unavailable");
    startClock(t);
    const back = T0 + 3 * DAY;
    const meta = fakeMeta((_, at) => at >= back);
    const e = eventOf(name, id, T0);
    await sendThroughLedger(e, undefined, { db, send: meta.send });
    await runJobUntil(t, db, meta.send, T0 + 8 * DAY);

    const taken = meta.tries.filter((s) => s.at >= back);
    assert.deepEqual(taken.map((s) => [s.name, s.id, s.eventTime]), [[name, id, e.event_time]], "Meta took it once");
    assert.ok(taken[0].at <= back + 12 * HOUR, "within one wait of Meta answering again");
    const row = await rowOf(db, id);
    assert.equal(row?.status, "sent");
    assert.equal(row?.sent_at, taken[0].at);
    assert.equal(JSON.parse(row!.payload_json).event_time, e.event_time);
    assert.equal(ipIn(row), undefined);
  });

  test(`${name}: from 6.5 days ago when its first send fails, it keeps five tries, inside Meta's limit`, async (t) => {
    const db = await openDb();
    if (!db) return t.skip("node:sqlite unavailable");
    startClock(t);
    const meta = fakeMeta(() => false);
    const happened = T0 - 6.5 * DAY;
    await sendThroughLedger(eventOf(name, id, happened), undefined, { db, send: meta.send });
    await runJobUntil(t, db, meta.send, T0 + 2 * DAY);

    assert.deepEqual(meta.tries.slice(0, 5).map((s) => (s.at - T0) / MIN), [0, 15, 45, 105, 225]);
    const last = meta.tries[meta.tries.length - 1].at;
    assert.ok(last <= happened + (META_MAX_EVENT_AGE_S - EXPIRY_MARGIN_S) * 1000, "an hour or more inside the 7 days");
    assert.equal((await rowOf(db, id))?.status, "dead");
  });
}

/** The two her browser sends as well, with the same id. Meta pairs the copies only when both arrive within 48 hours. */
const PAIRED = [
  ["Lead", "lead_1786000000_ab12"],
  ["Schedule", "schedule_AbCdEfGhIjKl"],
] as const;

for (const [name, id] of PAIRED) {
  test(`${name}: her browser sends it too, so it is never tried again 48 hours after it happened`, async (t) => {
    const db = await openDb();
    if (!db) return t.skip("node:sqlite unavailable");
    startClock(t);
    const meta = fakeMeta((_, at) => at >= T0 + 48 * HOUR);
    await sendThroughLedger(eventOf(name, id, T0), undefined, { db, send: meta.send });
    await runJobUntil(t, db, meta.send, T0 + 8 * DAY);

    const last = meta.tries[meta.tries.length - 1].at - T0;
    assert.ok(last < 48 * HOUR, `last try at ${last / HOUR} h`);
    assert.ok(last > 24 * HOUR, `still tried on the second day (last try at ${last / HOUR} h)`);
    const row = await rowOf(db, id);
    assert.equal(row?.status, "dead");
    assert.match(row?.last_error ?? "", /48 hours/);
    assert.equal(ipIn(row), undefined);
  });

  test(`${name}: refused until hour 20, then taken: sent once, with its first id and event_time`, async (t) => {
    const db = await openDb();
    if (!db) return t.skip("node:sqlite unavailable");
    startClock(t);
    const meta = fakeMeta((_, at) => at >= T0 + 20 * HOUR);
    const e = eventOf(name, id, T0);
    await sendThroughLedger(e, undefined, { db, send: meta.send });
    await runJobUntil(t, db, meta.send, T0 + 8 * DAY);
    const taken = meta.tries.filter((s) => s.at >= T0 + 20 * HOUR);
    assert.deepEqual(taken.map((s) => [s.name, s.id, s.eventTime]), [[name, id, e.event_time]]);
    assert.equal((await rowOf(db, id))?.status, "sent");
  });

  test(`${name}: a retry the timed job reaches only after 48 hours is not sent`, async (t) => {
    const db = await openDb();
    if (!db) return t.skip("node:sqlite unavailable");
    startClock(t);
    const meta = fakeMeta((_, at) => at > T0);
    await sendThroughLedger(eventOf(name, id, T0), undefined, { db, send: meta.send });
    t.mock.timers.setTime(T0 + 49 * HOUR); // the job did not run for two days
    await runMetaRetry({ db, send: meta.send, dryRun: false });
    assert.equal(meta.tries.length, 1, "the live send only");
    assert.equal((await rowOf(db, id))?.status, "dead");
  });
}

test("a sale two hours inside Meta's limit gets only the tries that still fit", async (t) => {
  const db = await openDb();
  if (!db) return t.skip("node:sqlite unavailable");
  startClock(t);
  const meta = fakeMeta(() => false);
  await sendThroughLedger(eventOf("Purchase", "program_old", T0 - 7 * DAY + 2 * HOUR), undefined, { db, send: meta.send });
  await runJobUntil(t, db, meta.send, T0 + DAY);
  assert.deepEqual(meta.tries.map((s) => (s.at - T0) / MIN), [0, 15, 45], "the next one would be past 6 days 23 hours");
  const row = await rowOf(db, "program_old");
  assert.equal(row?.status, "dead");
  assert.match(row?.last_error ?? "", /7-day/);
});

test("the timed job never sends a test event or a row that is already dead", async (t) => {
  const db = await openDb();
  if (!db) return t.skip("node:sqlite unavailable");
  startClock(t);
  const meta = fakeMeta(() => false);
  await sendThroughLedger(eventOf("Schedule", "schedule_test", T0), "TEST00000", { db, send: meta.send });
  await sendThroughLedger(eventOf("Schedule", "schedule_dead", T0), undefined, { db, send: meta.send });
  await db.prepare("UPDATE meta_events SET status = 'dead', attempts = 5, next_retry_at = NULL WHERE event_id = 'schedule_dead'").run();
  assert.equal(meta.tries.length, 2, "the two live sends");

  await runJobUntil(t, db, meta.send, T0 + 7 * DAY);
  assert.equal(meta.tries.length, 2);
  assert.equal((await rowOf(db, "schedule_test"))?.status, "failed");
  assert.equal((await rowOf(db, "schedule_dead"))?.status, "dead");
});

test("rows that keep failing do not hold a new one back", async (t) => {
  const db = await openDb();
  if (!db) return t.skip("node:sqlite unavailable");
  startClock(t);
  const meta = fakeMeta((id) => id === "schedule_new");
  const stuck = 3 * RETRY_BATCH_SIZE;
  for (let i = 0; i < stuck; i++) {
    await sendThroughLedger(eventOf("Lead", `lead_stuck_${i}`, T0), undefined, { db, send: meta.send });
  }
  await runJobUntil(t, db, meta.send, T0 + DAY);

  // Her live send fails once; Meta would take it from the next try on.
  const booked = Date.now();
  await sendThroughLedger(eventOf("Schedule", "schedule_new", booked), undefined, {
    db,
    send: async () => ({ success: false, error: "Meta 500" }),
  });
  await runJobUntil(t, db, meta.send, booked + DAY);

  const taken = meta.tries.filter((s) => s.id === "schedule_new");
  assert.equal(taken.length, 1);
  // Due after one tick, behind at most the rows due before it.
  assert.ok(taken[0].at <= booked + (1 + stuck / RETRY_BATCH_SIZE) * TICK, `sent ${(taken[0].at - booked) / MIN} min after booking`);
  assert.equal((await rowOf(db, "schedule_new"))?.status, "sent");
  const stuckTries = meta.tries.filter((s) => s.id.startsWith("lead_stuck_") && s.at > booked);
  assert.ok(stuckTries.length >= stuck, "and the failing rows are still being tried");
});

test("an event_time that never ages still ends: the count has a limit of its own", () => {
  let nowMs = T0;
  let attempts = 0;
  let plan;
  do {
    attempts++;
    plan = planAfterFailure({ attempts, nowMs, eventTimeS: Math.floor(nowMs / 1000) });
    nowMs = plan.nextRetryAt ?? nowMs;
  } while (plan.status === "failed" && attempts < 1000);
  assert.equal(attempts, MAX_ATTEMPTS);
  assert.equal(plan.status, "dead");
  assert.ok(MAX_ATTEMPTS >= 30, "far above the tries that fit in 6 days, so time decides first");
});
