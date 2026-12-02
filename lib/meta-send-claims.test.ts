/**
 * The Meta send claim (lib/ledger.ts claimMetaSend, used by
 * lib/server-tracking.ts sendThroughLedger), run against real SQLite.
 *
 * Why it exists: on the owner's E2E booking of 2-Dec-2026, Cal.com delivered
 * BOOKING_CREATED twice and Meta received the server Schedule twice (same
 * schedule_<uid>, 19:46:05). The ledger was read -> send -> record, so two
 * racing invocations both read "not sent" and both sent.
 *
 * Tested both ways: the claim must stop the second send, and it must never
 * stop a send that ought to happen (a dead holder, a broken or slow D1, a test
 * send next to a real one).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BACKOFF_BASE_MS,
  claimMetaSend,
  listDueRetries,
  META_SEND_CLAIM_PURGE_AGE_MS,
  RETRY_BATCH_SIZE,
  META_SEND_CLAIMS_DDL,
  META_SEND_LEASE_MS,
  META_SEND_PENDING_RETRY_MS,
  recordMetaSendPending,
  releaseMetaSendClaim,
  retryDecision,
  type D1Database,
  type D1PreparedStatement,
} from "./ledger.ts";
import { IN_FLIGHT_RESULT, sendThroughLedger, type CAPIEvent, type CAPIResult } from "./server-tracking.ts";
import { runMetaRetry } from "./meta-retry-run.ts";

const NOW = Date.parse("2026-12-02T14:16:05.000Z");
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...args: unknown[]): unknown;
    all(...args: unknown[]): unknown[];
    run(...args: unknown[]): { changes: number | bigint };
  };
};

/**
 * D1 on node:sqlite. `trouble` makes every statement that touches the claim
 * table throw, or never answer, to prove the send goes out regardless.
 */
async function openDb(
  trouble?: "throw" | "hang",
  /** Which statements get the trouble. Default: everything touching the claim table. */
  hits: (sql: string) => boolean = (sql) => sql.includes("meta_send_claims"),
): Promise<{ db: D1Database; sqlite: SqliteDb } | null> {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  sqlite.exec(src("migrations/0001_init.sql"));
  const plain = (r: unknown) => (r ? { ...(r as object) } : null);
  const guard = (sql: string): Promise<void> => {
    if (!trouble || !hits(sql)) return Promise.resolve();
    if (trouble === "throw") return Promise.reject(new Error("D1_ERROR: simulated"));
    return new Promise<void>(() => {}); // never answers
  };
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        args = values;
        return stmt;
      },
      async first<T>() {
        await guard(sql);
        return plain(sqlite.prepare(sql).get(...args)) as T | null;
      },
      async all<T>() {
        await guard(sql);
        return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] };
      },
      async run() {
        await guard(sql);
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

const schedule = (id = "schedule_E2Euid"): CAPIEvent => ({
  event_name: "Schedule",
  event_id: id,
  event_time: Math.floor(NOW / 1000),
  action_source: "website",
  user_data: { external_id: "a".repeat(64) },
  event_source_url: "https://www.swapnilumbarkarfitness.in/booking-confirmed",
});

/** Stands in for sendToCAPI: counts calls and takes a moment, like the network. */
function fakeMeta(result: CAPIResult = { success: true, events_received: 1 }) {
  const calls: { id: string; testCode?: string }[] = [];
  const send = async (events: CAPIEvent[], testCode?: string): Promise<CAPIResult> => {
    calls.push({ id: events[0].event_id, testCode });
    await new Promise((r) => setTimeout(r, 5));
    return result;
  };
  return { calls, send };
}

const claimRow = (sqlite: SqliteDb, id: string, kind: string) =>
  sqlite.prepare("SELECT at FROM meta_send_claims WHERE event_id = ?1 AND kind = ?2").get(id, kind) as
    | { at: number }
    | undefined;
const metaRow = (sqlite: SqliteDb, id: string) =>
  sqlite.prepare("SELECT status, attempts, next_retry_at FROM meta_events WHERE event_id = ?1").get(id) as
    | { status: string; attempts: number; next_retry_at: number | null }
    | undefined;

// ── The race it exists for ──────────────────────────────────────────────────

test("Cal.com delivers one booking twice at once: Meta gets the Schedule ONCE", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const meta = fakeMeta();
  const deps = { db: o.db, send: meta.send, now: () => NOW };
  const [a, b] = await Promise.all([
    sendThroughLedger(schedule(), undefined, deps),
    sendThroughLedger(schedule(), undefined, deps),
  ]);
  assert.equal(meta.calls.length, 1, "exactly one network send");
  const held = [a, b].filter((r) => r.inFlight);
  assert.equal(held.length, 1, "the other invocation is told the event is in flight");
  assert.equal(held[0].success, false, "in flight is never reported as accepted");
  assert.equal(metaRow(o.sqlite, "schedule_E2Euid")?.status, "sent");
  assert.equal(metaRow(o.sqlite, "schedule_E2Euid")?.attempts, 1);
});

test("the same race with the claim table unavailable still sends (fail-open) — which is exactly the old double send", async (t) => {
  const o = await openDb("throw");
  if (!o) return t.skip("node:sqlite unavailable");
  const meta = fakeMeta();
  const deps = { db: o.db, send: meta.send, now: () => NOW };
  await Promise.all([sendThroughLedger(schedule(), undefined, deps), sendThroughLedger(schedule(), undefined, deps)]);
  assert.equal(meta.calls.length, 2, "without a claim both go, as before 2-Dec: never fewer than before");
});

// ── It must stop the second send ────────────────────────────────────────────

test("a send in flight elsewhere holds the id: this one is skipped", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.equal(await claimMetaSend(o.db, "schedule_E2Euid", "live", NOW - 1_000), "claimed");
  const meta = fakeMeta();
  const r = await sendThroughLedger(schedule(), undefined, { db: o.db, send: meta.send, now: () => NOW });
  assert.equal(meta.calls.length, 0);
  assert.deepEqual(r, IN_FLIGHT_RESULT);
  assert.equal(r.success, false, "held is not success: nobody has confirmed Meta accepted it");
  assert.equal(r.duplicate, undefined, "and it is not the ledger's 'already reached Meta' either");
});

test("an id already sent is skipped before any claim is made, as before", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const meta = fakeMeta();
  await sendThroughLedger(schedule(), undefined, { db: o.db, send: meta.send, now: () => NOW });
  // A Cal.com retry an hour later, long after the lease.
  const later = NOW + 60 * 60 * 1000;
  const r = await sendThroughLedger(schedule(), undefined, { db: o.db, send: meta.send, now: () => later });
  assert.equal(meta.calls.length, 1);
  assert.equal(r.duplicate, true);
  assert.equal(claimRow(o.sqlite, "schedule_E2Euid", "live")?.at, NOW, "the ledger answered first; the claim was not touched");
});

// ── It must never stop a send that ought to happen ──────────────────────────

test("a holder that died: inside the lease the id waits, after it the next delivery takes over and sends", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await claimMetaSend(o.db, "schedule_E2Euid", "live", NOW); // claimed, then the invocation died
  const meta = fakeMeta();

  const inside = NOW + META_SEND_LEASE_MS - 1_000;
  await sendThroughLedger(schedule(), undefined, { db: o.db, send: meta.send, now: () => inside });
  assert.equal(meta.calls.length, 0, "59 s on, the first sender may still be sending");

  const after = NOW + META_SEND_LEASE_MS + 1_000;
  const r = await sendThroughLedger(schedule(), undefined, { db: o.db, send: meta.send, now: () => after });
  assert.equal(meta.calls.length, 1, "61 s on, the claim is taken over: the Schedule is not lost");
  assert.equal(r.success, true);
  assert.equal(claimRow(o.sqlite, "schedule_E2Euid", "live")?.at, after);
  assert.equal(metaRow(o.sqlite, "schedule_E2Euid")?.status, "sent");
});

test("the holder's send failed: the twin was told in flight, the row is left for the retry cron, the claim is released", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const meta = fakeMeta({ success: false, error: "Meta 500" });
  const deps = { db: o.db, send: meta.send, now: () => NOW };
  const results = await Promise.all([sendThroughLedger(schedule(), undefined, deps), sendThroughLedger(schedule(), undefined, deps)]);
  assert.equal(meta.calls.length, 1);
  assert.equal(results.filter((r) => r.inFlight).length, 1);
  const row = metaRow(o.sqlite, "schedule_E2Euid");
  assert.equal(row?.status, "failed");
  assert.equal(row?.attempts, 1, "the written-first row does not count as an attempt; the failed send does");
  assert.equal(row?.next_retry_at, NOW + BACKOFF_BASE_MS, "/api/cron/meta-retry will resend it on the normal backoff");
  assert.equal(claimRow(o.sqlite, "schedule_E2Euid", "live"), undefined, "the failed sender gave its claim back");
});

test("no ledger (Vercel copy, next dev): the plain send, exactly as before", async () => {
  const meta = fakeMeta();
  const r = await sendThroughLedger(schedule(), undefined, { db: null, send: meta.send, now: () => NOW });
  assert.equal(meta.calls.length, 1);
  assert.equal(r.success, true);
});

test("the claim table throws: the event still goes, and the send is still recorded", async (t) => {
  const o = await openDb("throw");
  if (!o) return t.skip("node:sqlite unavailable");
  const meta = fakeMeta();
  const r = await sendThroughLedger(schedule(), undefined, { db: o.db, send: meta.send, now: () => NOW });
  assert.equal(meta.calls.length, 1);
  assert.equal(r.success, true);
  assert.equal(metaRow(o.sqlite, "schedule_E2Euid")?.status, "sent");
});

test("the claim never answers: it gives up after 2 s and the event goes", async (t) => {
  const o = await openDb("hang");
  if (!o) return t.skip("node:sqlite unavailable");
  const meta = fakeMeta();
  const started = Date.now();
  const r = await sendThroughLedger(schedule(), undefined, { db: o.db, send: meta.send, now: () => NOW });
  assert.equal(meta.calls.length, 1);
  assert.equal(r.success, true);
  assert.ok(Date.now() - started < 5_000, "bounded by the ledger's 2 s timeout");
});

test("a Test Events send never holds back the real send of the same id, nor the other way round", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await claimMetaSend(o.db, "schedule_E2Euid", "test", NOW - 1_000);
  const meta = fakeMeta();
  await sendThroughLedger(schedule(), undefined, { db: o.db, send: meta.send, now: () => NOW });
  assert.equal(meta.calls.length, 1, "a fresh TEST claim does not block the live send");

  await claimMetaSend(o.db, "schedule_other", "live", NOW - 1_000);
  await sendThroughLedger(schedule("schedule_other"), "TEST86963", { db: o.db, send: meta.send, now: () => NOW });
  assert.equal(meta.calls.length, 2, "a fresh LIVE claim does not block a test send");
  assert.equal(meta.calls[1].testCode, "TEST86963");
});

// ── claimMetaSend itself ────────────────────────────────────────────────────

test("claimMetaSend: claimed, then held inside the lease, then claimed again after it", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.equal(await claimMetaSend(o.db, "lead_1_x", "live", NOW), "claimed");
  assert.equal(await claimMetaSend(o.db, "lead_1_x", "live", NOW + 1), "held");
  assert.equal(await claimMetaSend(o.db, "lead_1_x", "live", NOW + META_SEND_LEASE_MS), "held", "the edge is still inside");
  assert.equal(await claimMetaSend(o.db, "lead_1_x", "live", NOW + META_SEND_LEASE_MS + 1), "claimed");
  assert.equal(await claimMetaSend(o.db, "lead_1_x", "test", NOW + 1), "claimed", "kinds are separate");
  assert.equal(await claimMetaSend(null, "lead_1_x", "live", NOW), "unclaimed");
  assert.equal(await claimMetaSend(o.db, "", "live", NOW), "unclaimed");
});

test("claimMetaSend reads D1's change count: 1 claimed, 0 held, anything else unclaimed", async () => {
  const fake = (changes: number | undefined): D1Database => {
    const stmt: D1PreparedStatement = {
      bind: () => stmt,
      first: async () => null,
      all: async () => ({ results: [] }),
      run: async () => ({ meta: { changes } }),
    };
    return { prepare: () => stmt, batch: async () => [] };
  };
  assert.equal(await claimMetaSend(fake(1), "e", "live", NOW), "claimed");
  assert.equal(await claimMetaSend(fake(0), "e", "live", NOW), "held");
  assert.equal(await claimMetaSend(fake(undefined), "e", "live", NOW), "unclaimed");
});

test("the lazy DDL and migrations/0011 describe the same table", () => {
  const norm = (s: string) =>
    s.replace(/--.*$/gm, "").replace(/\s+/g, " ").replace(/\s*([(),;])\s*/g, "$1").trim().replace(/;$/, "");
  assert.equal(norm(META_SEND_CLAIMS_DDL.join(";")), norm(src("migrations/0011_meta_send_claims.sql")));
  assert.match(src("migrations/0011_meta_send_claims.sql"), /Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote/);
});

test("the live send path claims before the network call and keeps fail-open", () => {
  const st = src("lib/server-tracking.ts");
  const fn = st.slice(st.indexOf("export async function sendThroughLedger("));
  const dup = fn.indexOf("isDuplicateSend(previous, testCode)");
  const claim = fn.indexOf("await claimMetaSend(db, event.event_id, kind, claimedAt)");
  const held = fn.indexOf("if (claim === 'held')");
  const pending = fn.indexOf("await recordMetaSendPending(db, event, claimedAt)");
  const send = fn.indexOf("const result = await send([event], testCode)");
  const release = fn.indexOf("await releaseMetaSendClaim(db, event.event_id, kind, claimedAt)");
  assert.ok(
    dup > 0 && dup < claim && claim < held && held < pending && pending < send && send < release,
    "ledger check, claim, in-flight answer, row written first, send, release on failure",
  );
  assert.match(fn, /if \(!result\.success && claim === 'claimed'\) \{\s*await releaseMetaSendClaim/);
  assert.match(fn, /if \(!testCode && \(!previous \|\| previous\.test_code \|\| previous\.status === 'dead'\)\) \{\s*await recordMetaSendPending/);
  assert.match(fn, /if \(result\.success && !recorded && !testCode\) \{\s*if \(!\(await markMetaEventSent/);
  assert.match(st, /async function sendWithLedger[\s\S]*?sendThroughLedger\(event, testCode, \{ db, send: sendToCAPI \}\)/);
});

// ── Review fixes (2-Dec-2026): a failed send, a held send, a dead holder ─────

test("a failed send gives its claim back: a resend seconds later really resends", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const down = fakeMeta({ success: false, error: "Meta 500" });
  const first = await sendThroughLedger(schedule(), undefined, { db: o.db, send: down.send, now: () => NOW });
  assert.equal(first.success, false);

  const up = fakeMeta();
  const again = await sendThroughLedger(schedule(), undefined, { db: o.db, send: up.send, now: () => NOW + 5_000 });
  assert.equal(up.calls.length, 1, "5 s later, inside the old lease, the event is sent again");
  assert.equal(again.success, true);
  assert.equal(again.inFlight, undefined);
  const row = metaRow(o.sqlite, "schedule_E2Euid");
  assert.equal(row?.status, "sent");
  assert.equal(row?.attempts, 2, "two real attempts, the failed one and this one");
});

test("a failed TEST send also gives its claim back (test sends are never retried, so it must not be held)", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await sendThroughLedger(schedule(), "TEST86963", { db: o.db, send: fakeMeta({ success: false, error: "x" }).send, now: () => NOW });
  const up = fakeMeta();
  const r = await sendThroughLedger(schedule(), "TEST86963", { db: o.db, send: up.send, now: () => NOW + 1_000 });
  assert.equal(up.calls.length, 1);
  assert.equal(r.success, true);
});

test("a release deletes only its own claim, never a newer one another sender took over", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await claimMetaSend(o.db, "schedule_E2Euid", "live", NOW);
  const takeover = NOW + META_SEND_LEASE_MS + 1;
  assert.equal(await claimMetaSend(o.db, "schedule_E2Euid", "live", takeover), "claimed");
  await releaseMetaSendClaim(o.db, "schedule_E2Euid", "live", NOW); // the first sender, failing late
  assert.equal(claimRow(o.sqlite, "schedule_E2Euid", "live")?.at, takeover, "the newer claim stands");
  await releaseMetaSendClaim(o.db, "schedule_E2Euid", "live", takeover);
  assert.equal(claimRow(o.sqlite, "schedule_E2Euid", "live"), undefined);
});

test("held is never reported as accepted, by any field a caller could read as success", () => {
  assert.equal(IN_FLIGHT_RESULT.success, false);
  assert.equal(IN_FLIGHT_RESULT.inFlight, true);
  assert.equal(IN_FLIGHT_RESULT.duplicate, undefined);
  assert.equal(IN_FLIGHT_RESULT.events_received, 0);
  assert.match(IN_FLIGHT_RESULT.error ?? "", /^in_flight/);
});

test("a live send writes its row BEFORE the network call; a test send does not", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const seen: { live?: ReturnType<typeof metaRow>; test?: ReturnType<typeof metaRow> | "unset" } = { test: "unset" };
  await sendThroughLedger(schedule(), undefined, {
    db: o.db,
    now: () => NOW,
    send: async () => {
      seen.live = metaRow(o.sqlite, "schedule_E2Euid");
      return { success: true, events_received: 1 };
    },
  });
  assert.equal(seen.live?.status, "failed", "while the send is in the air the row says: not confirmed");
  assert.equal(seen.live?.attempts, 0, "and counts no attempt yet");
  assert.equal(seen.live?.next_retry_at, NOW + META_SEND_PENDING_RETRY_MS, "due for the cron only after the lease");
  assert.equal(metaRow(o.sqlite, "schedule_E2Euid")?.status, "sent", "then the outcome replaces it");
  assert.equal(metaRow(o.sqlite, "schedule_E2Euid")?.attempts, 1);

  await sendThroughLedger(schedule("schedule_testonly"), "TEST86963", {
    db: o.db,
    now: () => NOW,
    send: async () => {
      seen.test = metaRow(o.sqlite, "schedule_testonly");
      return { success: true, events_received: 1 };
    },
  });
  assert.equal(seen.test, undefined, "a test send is never retried, so nothing is written first");
});

test("a dead holder: its twin was told in flight, and after the lease the retry cron finds the event", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  // Sender A claims and writes its row first, then dies before sending or recording.
  assert.equal(await claimMetaSend(o.db, "schedule_E2Euid", "live", NOW), "claimed");
  await recordMetaSendPending(o.db, schedule(), NOW);

  // Its twin B (Cal.com's second delivery) is told in flight and answers 200.
  const meta = fakeMeta();
  const b = await sendThroughLedger(schedule(), undefined, { db: o.db, send: meta.send, now: () => NOW + 500 });
  assert.equal(b.inFlight, true);
  assert.equal(meta.calls.length, 0);

  // Inside the lease the cron leaves it alone; after it, the row is due.
  assert.deepEqual(await listDueRetries(o.db, NOW + 30_000), [], "not while A might still be sending");
  const due = await listDueRetries(o.db, NOW + META_SEND_PENDING_RETRY_MS + 1);
  assert.deepEqual(due.map((r) => r.event_id), ["schedule_E2Euid"], "the cron finds it");
  assert.equal(retryDecision(due[0], Math.floor(NOW / 1000), NOW + META_SEND_PENDING_RETRY_MS + 1), "retry");
  assert.equal(due[0].attempts, 0, "the dead attempt is not counted: nothing is known to have reached Meta");
  assert.equal(JSON.parse(due[0].payload_json).event_id, "schedule_E2Euid", "the stored payload is resendable");
});

test("writing first never touches a real row: a 'sent' row stays final, a 'failed' row keeps its count and retry time", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await sendThroughLedger(schedule("s_sent"), undefined, { db: o.db, send: fakeMeta().send, now: () => NOW });
  await recordMetaSendPending(o.db, schedule("s_sent"), NOW + 1_000); // a racer that read "no row" a moment ago
  assert.deepEqual({ ...metaRow(o.sqlite, "s_sent") }, { status: "sent", attempts: 1, next_retry_at: null });

  await sendThroughLedger(schedule("s_failed"), undefined, { db: o.db, send: fakeMeta({ success: false, error: "x" }).send, now: () => NOW });
  const before = { ...metaRow(o.sqlite, "s_failed") };
  await recordMetaSendPending(o.db, schedule("s_failed"), NOW + 1_000);
  assert.deepEqual({ ...metaRow(o.sqlite, "s_failed") }, before);
});

test("a live send after a Test Events send of the same id replaces the test row and counts afresh", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await sendThroughLedger(schedule(), "TEST86963", { db: o.db, send: fakeMeta().send, now: () => NOW });
  const meta = fakeMeta();
  const r = await sendThroughLedger(schedule(), undefined, { db: o.db, send: meta.send, now: () => NOW + 1_000 });
  assert.equal(meta.calls.length, 1, "a test row never holds back the real send");
  assert.equal(r.success, true);
  const row = o.sqlite.prepare("SELECT status, attempts, test_code FROM meta_events WHERE event_id = ?1").get("schedule_E2Euid") as
    | { status: string; attempts: number; test_code: string | null }
    | undefined;
  assert.deepEqual({ ...row }, { status: "sent", attempts: 1, test_code: null });
});

// ── Second review (2-Dec-2026) ───────────────────────────────────────────────

/** recordMetaSend's own upsert (the only meta_events INSERT using excluded.status). */
const isOutcomeWrite = (sql: string) => sql.includes("INSERT INTO meta_events") && sql.includes("excluded.status");
/** markMetaEventSent's fallback. */
const isSentFallback = (sql: string) => sql.includes("SET status = 'sent', sent_at = ?1");

test("Meta accepted it but the outcome write was lost: the fallback marks it sent, and the cron never resends it", async (t) => {
  const o = await openDb("throw", isOutcomeWrite);
  if (!o) return t.skip("node:sqlite unavailable");
  const r = await sendThroughLedger(schedule(), undefined, { db: o.db, send: fakeMeta().send, now: () => NOW });
  assert.equal(r.success, true);
  const row = metaRow(o.sqlite, "schedule_E2Euid");
  assert.equal(row?.status, "sent", "the minimal fallback landed");
  assert.equal(row?.attempts, 1, "the written-first row had 0; this send makes 1");
  assert.equal(row?.next_retry_at, null);
  assert.deepEqual(await listDueRetries(o.db, NOW + META_SEND_PENDING_RETRY_MS + 60_000), [], "nothing left for the cron to resend");
});

test("both ledger writes lost after Meta accepted it: logged loudly with the event id (Meta's event_id dedupe is the last line)", async (t) => {
  const o = await openDb("throw", (sql) => isOutcomeWrite(sql) || isSentFallback(sql));
  if (!o) return t.skip("node:sqlite unavailable");
  const logged: string[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); };
  try {
    await sendThroughLedger(schedule(), undefined, { db: o.db, send: fakeMeta().send, now: () => NOW });
  } finally {
    console.error = original;
  }
  assert.ok(logged.some((l) => l.includes("schedule_E2Euid") && l.includes("lost twice")), "the loud log names the event");
});

test("a FAILED send whose outcome write is lost is not marked sent by the fallback", async (t) => {
  const o = await openDb("throw", isOutcomeWrite);
  if (!o) return t.skip("node:sqlite unavailable");
  await sendThroughLedger(schedule(), undefined, { db: o.db, send: fakeMeta({ success: false, error: "x" }).send, now: () => NOW });
  assert.equal(metaRow(o.sqlite, "schedule_E2Euid")?.status, "failed", "still the written-first row: due, so the cron resends it");
});

test("a real 'dead' row: written first (back to 'failed', attempts kept), so a holder that dies cannot leave it behind", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  o.sqlite
    .prepare(
      `INSERT INTO meta_events (event_id, event_name, status, attempts, last_error, payload_json, test_code, created_at, sent_at, next_retry_at)
       VALUES ('schedule_E2Euid', 'Schedule', 'dead', 3, 'old', '{}', NULL, ?1, NULL, NULL)`,
    )
    .run(NOW - 60_000);
  const seen: { during?: ReturnType<typeof metaRow> } = {};
  const r = await sendThroughLedger(schedule(), undefined, {
    db: o.db,
    now: () => NOW,
    send: async () => {
      seen.during = metaRow(o.sqlite, "schedule_E2Euid");
      return { success: true, events_received: 1 };
    },
  });
  assert.equal(seen.during?.status, "failed");
  assert.equal(seen.during?.attempts, 3, "its attempts are kept");
  assert.equal(seen.during?.next_retry_at, NOW + META_SEND_PENDING_RETRY_MS);
  assert.equal(r.success, true);
  assert.deepEqual({ ...metaRow(o.sqlite, "schedule_E2Euid") }, { status: "sent", attempts: 4, next_retry_at: null });

  // And if the holder dies on a dead row, the cron finds it after the lease.
  o.sqlite
    .prepare(
      `INSERT INTO meta_events (event_id, event_name, status, attempts, last_error, payload_json, test_code, created_at, sent_at, next_retry_at)
       VALUES ('schedule_dead2', 'Schedule', 'dead', 2, 'old', '{}', NULL, ?1, NULL, NULL)`,
    )
    .run(NOW - 60_000);
  await recordMetaSendPending(o.db, schedule("schedule_dead2"), NOW);
  const due = await listDueRetries(o.db, NOW + META_SEND_PENDING_RETRY_MS + 1);
  assert.ok(due.some((d) => d.event_id === "schedule_dead2" && d.attempts === 2));
});

// ── The retry cron and the live claim ───────────────────────────────────────

/** A real row due for the cron now, with a resendable payload. */
async function dueRow(o: { db: D1Database }, id = "schedule_E2Euid") {
  await sendThroughLedger(schedule(id), undefined, { db: o.db, send: fakeMeta({ success: false, error: "Meta 500" }).send, now: () => NOW });
  return NOW + BACKOFF_BASE_MS + 1; // when it is due
}

test("the cron skips a row a live send is sending right now, and leaves it due", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const at = await dueRow(o);
  await claimMetaSend(o.db, "schedule_E2Euid", "live", at - 1_000); // a Cal.com retry, in flight
  const meta = fakeMeta();
  const run = await runMetaRetry({ db: o.db, send: meta.send, dryRun: false, now: () => at });
  assert.equal(meta.calls.length, 0);
  assert.deepEqual(run.results.map((r) => r.outcome), ["live_send_in_flight"]);
  assert.equal(metaRow(o.sqlite, "schedule_E2Euid")?.next_retry_at, NOW + BACKOFF_BASE_MS, "retry time untouched: due next run");

  // Once that claim is past its lease, the next run sends it.
  const later = at + META_SEND_LEASE_MS + 1;
  const run2 = await runMetaRetry({ db: o.db, send: meta.send, dryRun: false, now: () => later });
  assert.equal(meta.calls.length, 1);
  assert.equal(run2.sent, 1);
});

test("while the cron resends, a live resend of the same id is told in flight: Meta gets it once; the claim is given back after", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const at = await dueRow(o);
  let liveDuring: CAPIResult | undefined;
  let calls = 0;
  const cronSend = async (): Promise<CAPIResult> => {
    calls++;
    liveDuring = await sendThroughLedger(schedule(), undefined, {
      db: o.db,
      now: () => at + 100,
      send: async () => { calls++; return { success: true, events_received: 1 }; },
    });
    return { success: true, events_received: 1 };
  };
  const run = await runMetaRetry({ db: o.db, send: cronSend, dryRun: false, now: () => at });
  assert.equal(run.sent, 1);
  assert.equal(liveDuring?.inFlight, true, "the live resend did not send");
  assert.equal(calls, 1, "one call to Meta in all");
  assert.equal(claimRow(o.sqlite, "schedule_E2Euid", "live"), undefined, "the cron gave the claim back");
  assert.equal(metaRow(o.sqlite, "schedule_E2Euid")?.status, "sent");
});

test("the cron with the claim table broken (unclaimed) resends exactly as before", async (t) => {
  const o = await openDb("throw");
  if (!o) return t.skip("node:sqlite unavailable");
  const at = await dueRow(o);
  const meta = fakeMeta();
  const run = await runMetaRetry({ db: o.db, send: meta.send, dryRun: false, now: () => at });
  assert.equal(meta.calls.length, 1);
  assert.equal(run.sent, 1);
});

test("the cron purges claims older than a day, keeps fresh ones, and purges nothing on a dry run", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await claimMetaSend(o.db, "old_1", "live", NOW - META_SEND_CLAIM_PURGE_AGE_MS - 1);
  await claimMetaSend(o.db, "old_2", "test", NOW - 3 * META_SEND_CLAIM_PURGE_AGE_MS);
  await claimMetaSend(o.db, "fresh", "live", NOW - 60_000);
  const count = () => (o.sqlite.prepare("SELECT COUNT(*) AS n FROM meta_send_claims").get() as { n: number }).n;

  const dry = await runMetaRetry({ db: o.db, send: fakeMeta().send, dryRun: true, now: () => NOW });
  assert.equal(dry.purgedClaims, null);
  assert.equal(count(), 3);

  const run = await runMetaRetry({ db: o.db, send: fakeMeta().send, dryRun: false, now: () => NOW });
  assert.equal(run.purgedClaims, 2);
  assert.equal(count(), 1);
  assert.ok(claimRow(o.sqlite, "fresh", "live"));
});

test("a broken claim table never fails the cron: the purge just reports null", async (t) => {
  const o = await openDb("throw");
  if (!o) return t.skip("node:sqlite unavailable");
  const run = await runMetaRetry({ db: o.db, send: fakeMeta().send, dryRun: false, now: () => NOW });
  assert.equal(run.purgedClaims, null);
  assert.equal(run.due, 0);
});

test("a full cron run fits the free plan's 50 subrequests even if every D1 call counts", () => {
  const fixed = 4; // due list, claim table create-if-missing, claim purge, booking-hint purge (route)
  const perRow = 5; // live claim, run lease, Meta send, outcome write, claim release
  assert.ok(fixed + RETRY_BATCH_SIZE * perRow <= 50, `${fixed} + ${RETRY_BATCH_SIZE} × ${perRow}`);
});
