/**
 * One CallHeld sender (TRK-06): the desk tap, the Fathom webhook and the
 * Fathom history pull all go through lib/call-held, and this file drives that
 * sender end to end, down to the request Meta would receive.
 *
 * Every guard is tested both ways, and the pairs are named:
 *
 *   OWNER      an owner identity is not sent (or goes to Test Events when a
 *              code is saved on the desk); a real lead is a real send, call_<uid>.
 *   AGE        a call older than 7 days is not sent; one inside 7 days is.
 *   ATTENDED   not attended is not sent; attended is.
 *   SIGNALS    stored click ids ride along when given; without them the
 *              request is byte for byte what the desk sent before.
 *   ONCE       a call that already reached Meta is not sent again, whichever
 *              of the three callers comes second.
 *
 * Nothing here reaches Meta: fetch is replaced before the sender loads. The
 * pixel id, the token and every identity are made up.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";
import type { CallHeldInput } from "./call-held.ts";
import type { CAPIEvent } from "./server-tracking.ts";

// ── The wire, faked before the sender loads ──────────────────────────────────
type Init = { method?: string; headers?: Record<string, string>; body?: string };
const calls: { url: string; init: Init }[] = [];

process.env.META_PIXEL_ID = "PIXEL_TEST";
process.env.META_CAPI_TOKEN = "TOKEN_TEST";
// A made-up owner identity, added the way the worker's own list is extended.
const OWNER_TEST_PHONE = "9999900009";
process.env.OWNER_TEST_PHONES = OWNER_TEST_PHONE;

globalThis.fetch = (async (url: string, init: Init) => {
  calls.push({ url: String(url), init });
  return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
}) as unknown as typeof fetch;

const { sendCallHeld, previewCallHeld } = await import("./call-held.ts");
const { buildUserData, sendThroughLedger, sendToCAPI } = await import("./server-tracking.ts");

beforeEach(() => {
  calls.length = 0;
  codeReads = 0;
});

const NOW = Date.parse("2026-12-09T06:30:00.000Z");
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const UID = "TESTuidCallHeld0001";
const LEAD = { name: "Test Lead", email: "lead@example.com", phone: "9999900001" };
const AT = (agoMs: number) => new Date(NOW - agoMs).toISOString();

/** What /api/fathom-webhook hands the sender, less the lookup of her signals. */
const fathomInput = (over: Partial<CallHeldInput> = {}): CallHeldInput => ({
  attended: true,
  bookingUid: UID,
  occurredAt: AT(DAY),
  ...LEAD,
  ...over,
});

/** The Test Events code saved on the desk, and how often it was asked for. */
let codeReads = 0;
const codeSaved = (code?: string) => async () => { codeReads++; return code; };
const at = { now: () => NOW, readTestCode: codeSaved() };
type Posted = { data: Record<string, unknown>[]; test_event_code?: string };
const posted = (i = 0) => JSON.parse(String(calls[i].init.body)) as Posted;

// ═════════════════════════════════════════════════════════════════════════════
// OWNER
// ═════════════════════════════════════════════════════════════════════════════

test("OWNER: Fathom input for an owner identity → not sent (owner_test)", async () => {
  const out = await sendCallHeld(fathomInput({ name: "Owner Test", email: "", phone: OWNER_TEST_PHONE }), at);
  assert.deepEqual(out.plan, { send: false, reason: "owner_test" });
  assert.equal(calls.length, 0, "no request at all");
});

test("OWNER: Fathom input for an owner identity, with a Test Events code saved on the desk → one Test Events request, call_<uid>", async () => {
  const out = await sendCallHeld(fathomInput({ name: "Owner Test", email: "", phone: OWNER_TEST_PHONE }), {
    ...at,
    readTestCode: codeSaved("TEST00000"),
  });
  assert.equal(out.plan.send, true);
  assert.equal(calls.length, 1);
  assert.equal(posted().test_event_code, "TEST00000", "it is a test event, so it counts for nothing");
  assert.equal(posted().data[0].event_id, `call_${UID}`);
});

test("OWNER: Fathom input for a real lead → a real send with call_<uid>, never a test event even when a code is saved", async () => {
  const out = await sendCallHeld(fathomInput(), { ...at, readTestCode: codeSaved("TEST00000") });
  assert.equal(out.plan.send, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://graph.facebook.com/v19.0/PIXEL_TEST/events");
  assert.equal(posted().data[0].event_name, "CallHeld");
  assert.equal(posted().data[0].event_id, `call_${UID}`);
  assert.equal("test_event_code" in posted(), false);
  assert.equal(codeReads, 0, "the code is not even read for her");
});

// ═════════════════════════════════════════════════════════════════════════════
// AGE
// ═════════════════════════════════════════════════════════════════════════════

test("AGE: Fathom input for a call 8 days old → not sent (too_old)", async () => {
  const out = await sendCallHeld(fathomInput({ occurredAt: AT(8 * DAY) }), at);
  assert.deepEqual(out.plan, { send: false, reason: "too_old" });
  assert.equal(calls.length, 0);
});

test("AGE: a normal call 1 day old → sent once, id call_<uid>, at the call's own time, no custom_data", async () => {
  const out = await sendCallHeld(fathomInput({ occurredAt: AT(DAY) }), at);
  assert.equal(out.plan.send, true);
  assert.equal(calls.length, 1, "exactly one request");
  const ev = posted().data[0];
  assert.equal(posted().data.length, 1, "exactly one event in it");
  assert.equal(ev.event_id, `call_${UID}`);
  assert.equal(ev.event_time, Math.floor((NOW - DAY) / 1000));
  assert.equal(ev.action_source, "phone_call");
  assert.equal("custom_data" in ev, false, "no custom_data at all");
  assert.doesNotMatch(String(calls[0].init.body), /partner/i, "and nothing about who else was on the call");
});

test("AGE: the line is 7 days less the sender's one-hour margin, on both sides of it", async () => {
  const inside = await sendCallHeld(fathomInput({ occurredAt: AT(7 * DAY - 2 * HOUR) }), at);
  assert.equal(inside.plan.send, true);
  assert.equal(calls.length, 1);
  const outside = await sendCallHeld(fathomInput({ bookingUid: "TESTuidCallHeld0002", occurredAt: AT(7 * DAY - HOUR / 2) }), at);
  assert.deepEqual(outside.plan, { send: false, reason: "too_old" });
  assert.equal(calls.length, 1, "still one");
});

// ═════════════════════════════════════════════════════════════════════════════
// ATTENDED, and the other reasons nothing goes
// ═════════════════════════════════════════════════════════════════════════════

test("ATTENDED: not attended → not sent; attended → sent", async () => {
  const no = await sendCallHeld(fathomInput({ attended: false }), at);
  assert.deepEqual(no.plan, { send: false, reason: "not_attended" });
  assert.equal(calls.length, 0);
  const yes = await sendCallHeld(fathomInput({ attended: true }), at);
  assert.equal(yes.plan.send, true);
  assert.equal(calls.length, 1);
});

test("a booking with no email and no phone is not sent; either one is enough", async () => {
  const none = await sendCallHeld(fathomInput({ email: "", phone: "" }), at);
  assert.deepEqual(none.plan, { send: false, reason: "no_identity" });
  assert.equal(calls.length, 0);
  await sendCallHeld(fathomInput({ email: "" }), at);
  await sendCallHeld(fathomInput({ bookingUid: "TESTuidCallHeld0003", phone: "" }), at);
  assert.equal(calls.length, 2);
});

test("a dry run's preview is the plan the send would make, and sends nothing", async () => {
  assert.deepEqual(await previewCallHeld(fathomInput(), NOW, codeSaved()), {
    send: true,
    eventId: `call_${UID}`,
    eventTime: Math.floor((NOW - DAY) / 1000),
  });
  assert.deepEqual(await previewCallHeld(fathomInput({ occurredAt: AT(8 * DAY) }), NOW, codeSaved()), { send: false, reason: "too_old" });
  assert.deepEqual(await previewCallHeld(fathomInput({ attended: false }), NOW, codeSaved()), { send: false, reason: "not_attended" });
  assert.deepEqual(await previewCallHeld(fathomInput({ email: "", phone: OWNER_TEST_PHONE }), NOW, codeSaved()), { send: false, reason: "owner_test" });
  assert.deepEqual(await previewCallHeld(fathomInput({ email: "", phone: OWNER_TEST_PHONE }), NOW, codeSaved("TEST00000")), {
    send: true,
    eventId: `call_${UID}`,
    eventTime: Math.floor((NOW - DAY) / 1000),
    testCode: "TEST00000",
  });
  assert.equal(codeReads, 2, "read for the owner only");
  assert.equal(calls.length, 0);
});

// ═════════════════════════════════════════════════════════════════════════════
// SIGNALS
// ═════════════════════════════════════════════════════════════════════════════

const FBC = "fb.1.1765000000000.TESTclick0001";
const FBP = "fb.1.1765000000000.1234567890";
const VISITOR = "visitor-test-0001";

/** The request the desk tap sent before stored click ids existed, written out. */
const bodyBefore = (occurredAt: string) =>
  JSON.stringify({
    data: [
      {
        event_name: "CallHeld",
        event_id: `call_${UID}`,
        event_time: Math.floor(Date.parse(occurredAt) / 1000),
        action_source: "phone_call",
        user_data: buildUserData({ email: LEAD.email, phone: LEAD.phone, firstName: "Test", country: "in" }),
      },
    ],
  });

test("SIGNALS: signals absent → the request equals today's, byte for byte (all three callers)", async () => {
  const occurredAt = AT(DAY);
  await sendCallHeld(fathomInput({ occurredAt }), at);
  await sendCallHeld(fathomInput({ occurredAt, signals: undefined }), at);
  await sendCallHeld(fathomInput({ occurredAt, signals: async () => null }), at);
  await sendCallHeld(fathomInput({ occurredAt, signals: {} }), at);
  await sendCallHeld(fathomInput({ occurredAt, signals: { fbc: "", fbp: null, externalId: "  " } }), at);
  assert.equal(calls.length, 5);
  for (const c of calls) assert.equal(c.init.body, bodyBefore(occurredAt));
  assert.deepEqual(Object.keys(posted().data[0].user_data as object), ["em", "ph", "fn", "country"]);
});

test("SIGNALS: signals present → fbc, fbp and external_id are in user data, and nothing else changes", async () => {
  const occurredAt = AT(DAY);
  await sendCallHeld(fathomInput({ occurredAt, signals: async () => ({ fbc: FBC, fbp: FBP, externalId: VISITOR }) }), at);
  assert.equal(calls.length, 1);
  const ev = posted().data[0];
  const ud = ev.user_data as Record<string, string>;
  assert.equal(ud.fbc, FBC, "as her browser held it, not hashed");
  assert.equal(ud.fbp, FBP);
  assert.equal(ud.external_id, buildUserData({ externalId: VISITOR }).external_id, "the visitor id, hashed");
  assert.match(ud.external_id, /^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(ud).sort(), ["country", "em", "external_id", "fbc", "fbp", "fn", "ph"]);
  // Take the three away and it is the old request again.
  const rest = Object.fromEntries(Object.entries(ud).filter(([k]) => !["fbc", "fbp", "external_id"].includes(k)));
  assert.equal(JSON.stringify({ data: [{ ...ev, user_data: rest }] }), bodyBefore(occurredAt));
  assert.equal("custom_data" in ev, false);
});

// ═════════════════════════════════════════════════════════════════════════════
// ONCE
// ═════════════════════════════════════════════════════════════════════════════

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...args: unknown[]): unknown;
    all(...args: unknown[]): unknown[];
    run(...args: unknown[]): { changes: number | bigint };
  };
};

const root = (p: string) => join(import.meta.dirname, "..", p);

/** D1 on node:sqlite, the same method as lib/meta-send-claims.test.ts. */
async function openDb(): Promise<{ db: D1Database; sqlite: SqliteDb } | null> {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  sqlite.exec(readFileSync(root("migrations/0001_init.sql"), "utf8"));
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

/** sendCallHeld's sender, bound to a ledger: what sendCAPIEvent does on the worker. */
function throughLedger(db: D1Database) {
  type Opts = { eventId: string; eventTime: number; actionSource: CAPIEvent["action_source"]; userData: CAPIEvent["user_data"]; testCode?: string };
  const send = (async (name: string, opts: Opts) =>
    sendThroughLedger(
      { event_name: name, event_id: opts.eventId, event_time: opts.eventTime, action_source: opts.actionSource, user_data: opts.userData },
      opts.testCode,
      { db, send: sendToCAPI, now: () => NOW },
    )) as unknown as NonNullable<NonNullable<Parameters<typeof sendCallHeld>[1]>["send"]>;
  return { ...at, send };
}

test("ONCE: a call that already reached Meta is not sent again by the desk tap or the history pull", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const deps = throughLedger(o.db);

  // The recording arrives first.
  const first = await sendCallHeld(fathomInput(), deps);
  assert.equal(first.result?.success, true);
  assert.equal(calls.length, 1);
  assert.equal(posted().data[0].event_id, `call_${UID}`);

  // Then he marks her attended on the desk: her row now has click ids, and it still does not go again.
  const desk = await sendCallHeld(fathomInput({ signals: { fbc: FBC, fbp: FBP, externalId: VISITOR } }), deps);
  assert.equal(desk.result?.duplicate, true);
  // Then a history pull covers the same meeting.
  const pull = await sendCallHeld(fathomInput(), deps);
  assert.equal(pull.result?.duplicate, true);

  assert.equal(calls.length, 1, "one request in total");
  const row = o.sqlite.prepare("SELECT status FROM meta_events WHERE event_id = ?1").get(`call_${UID}`) as { status: string };
  assert.equal(row.status, "sent");
});

test("ONCE: the other order too: marked on the desk first, the recording second sends nothing", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const deps = throughLedger(o.db);
  await sendCallHeld(fathomInput({ signals: { fbc: FBC } }), deps);
  const later = await sendCallHeld(fathomInput(), deps);
  assert.equal(later.result?.duplicate, true);
  assert.equal(calls.length, 1);
});

// ═════════════════════════════════════════════════════════════════════════════
// The code: one sender, three callers
// ═════════════════════════════════════════════════════════════════════════════

const read = (p: string) => readFileSync(root(p), "utf8");
// The Fathom history pull (/api/admin/fathom-backfill) was the third caller. It
// was retired on 9-Dec-2026 (OPS-03, retired/2026-12/).
const FATHOM_ROUTES = ["app/api/fathom-webhook/route.ts"];

test('the Fathom route does not contain sendCAPIEvent("CallHeld"): it hands the call to sendCallHeld under the booking uid', () => {
  for (const f of FATHOM_ROUTES) {
    const src = read(f);
    assert.doesNotMatch(src, /sendCAPIEvent\(\s*["']CallHeld["']/, `${f} has no send of its own`);
    assert.doesNotMatch(src, /sendCAPIEvent\(/, `${f} sends nothing to Meta itself`);
    assert.doesNotMatch(src, /from "@\/lib\/server-tracking"/, `${f} does not import the Meta sender`);
    assert.doesNotMatch(src, /buildUserData|fireCallHeld/, `${f} builds no user data`);
    assert.doesNotMatch(src, /partner_present/, `${f} sends nothing about who else was on the call`);
    assert.match(src, /import \{[^}]*\bsendCallHeld\b[^}]*\} from "@\/lib\/call-held";/, `${f} imports the one sender`);
    assert.match(src, /bookingUid: match\.uid,/, `${f} keys it to the booking uid, so the id stays call_<uid>`);
    assert.equal(src.match(/\bsendCallHeld\(/g)?.length, 1, `${f} calls it once`);
  }
  // The webhook passes the meeting's own time, and her stored signals as a
  // lookup the sender runs only when the event goes out. What it finds is run
  // down to the request in lib/fathom-callheld-signals.test.ts.
  const src = read(FATHOM_ROUTES[0]);
  const from = src.indexOf("await sendCallHeld({");
  const block = src.slice(from, src.indexOf("});", from));
  assert.match(block, /occurredAt: fields\.occurredAt \?\? "",/);
  assert.match(block, /signals: \(\) => storedSignals\(\{ phone: fields\.phone, email: fields\.email \}\),/);
  assert.match(src, /import \{ storedSignals \} from "@\/lib\/call-signals";/);
  assert.equal(existsSync(root("app/api/admin/fathom-backfill/route.ts")), false, "the history pull is retired");
});

test("in the whole app, CallHeld is sent from lib/call-held and nowhere else", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(root(dir))) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const rel = `${dir}/${name}`;
      if (statSync(root(rel)).isDirectory()) walk(rel);
      else if (/\.(ts|tsx|js|mjs)$/.test(name) && !/\.test\.ts$/.test(name)) files.push(rel);
    }
  };
  for (const top of ["app", "lib", "components"]) {
    try {
      walk(top);
    } catch {
      // a top-level folder this checkout does not have
    }
  }
  assert.ok(files.length > 100, "the walk found the app");
  const senders = files.filter((f) => /\(\s*["']CallHeld["']\s*,/.test(read(f)));
  assert.deepEqual(senders, ["lib/call-held.ts"]);
  assert.equal(read("lib/call-held.ts").match(/\(\s*["']CallHeld["']\s*,/g)?.length, 1, "and it has one send");
});

test("the desk tap looks her click ids up by name of column, inside the same after(), and only for an attended call", () => {
  const src = read("app/api/admin/call-outcome/route.ts");
  const call = src.indexOf("sendCallHeld({");
  const block = src.slice(call, src.indexOf("\n    );", call));
  assert.match(block, /signals: \(\) =>\s*getSheetsClient\(\)\.then\(/, "a lookup, run only once the plan says send");
  assert.match(block, /readLeadSignals\(\{/);
  assert.match(block, /who: \{ phone: fields\.phone, email: fields\.email \}/);
  assert.match(src, /import \{ readLeadSignals \} from "@\/lib\/click-ids";/);
});
