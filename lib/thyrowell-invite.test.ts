/**
 * "Send ThyroWell invite" (lib/thyrowell-invite.ts), every guard both ways.
 *
 * The SQL runs for real on node:sqlite behind a small D1 adapter (the way
 * lib/booking-hints.test.ts does it). The sheet is a Map and fetch is a fake
 * that records what it was handed: no test here opens a socket, and none
 * calls ThyroWell, Google, Meta, WhatsApp or Cal.com. Every name, number,
 * address and secret is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  GIVE_UP_AFTER_MS,
  INVITE_WAIT_MS,
  MAX_BODY_BYTES,
  MAX_TRIES,
  PROVISION_KEYS,
  RETRY_WAITS_MS,
  RUN_LIMIT,
  THYROWELL_INVITES_DDL,
  cancelInvite,
  cleanName,
  findForInvite,
  inviteMode,
  inviteStatus,
  mapAnswer,
  provisionBody,
  provisionConfig,
  provisionPhone,
  requestInvite,
  runInvites,
  signProvision,
  usableEmail,
  type ProvisionConfig,
  type RowIdentity,
} from "./thyrowell-invite.ts";
import { findInviteRow, identityFromRow, newestRowFor, readInviteRows } from "./thyrowell-invite-sheet.ts";
import {
  INVITE_REASONS,
  INVITE_WORDS,
  SALE_STEP_KEY,
  createdLine,
  failedLine,
  inviteErrorText,
  inviteLine,
  isLiveInvite,
  looksLikeEmail,
  pendingLine,
  saleRecorded,
  type InviteMode,
  type InviteView,
} from "./thyrowell-invite-words.ts";
import { isOwnerTestIdentity, PLACEHOLDER_EMAIL } from "./owner-filter.ts";
import { buildCard, type CardFacts } from "./next-action.ts";
import type { SheetsClient } from "./lead-sheet.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";

const root = (p: string) => join(import.meta.dirname, "..", p);
const src = (p: string) => readFileSync(root(p), "utf8");
/** Source with comments removed, so a sentence in a doc comment is not code. */
const code = (p: string) =>
  src(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

// The sender's own one-line log is kept out of the test output (one test below reads it).
const printLog = console.log;
console.log = (...a: unknown[]) => {
  if (!String(a[0]).startsWith("[thyrowell-invite]")) printLog(...a);
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.parse("2026-12-09T06:30:00.000Z");

const CONFIG: ProvisionConfig = { url: "https://thyrowell.test/api/provision", secret: "test-secret-value" };

// Made-up people. Row 7 is an ordinary lead; row 9 stands for the owner's own test row.
const LEAD: RowIdentity = { leadId: "dq_1700000000001_aaaaaa", name: "Asha Example", phone: "9999900001", email: "lead@example.com" };
const OTHER: RowIdentity = { leadId: "dq_1700000000002_bbbbbb", name: "Bina Example", phone: "9999900002", email: "other@example.com" };
const OWNER: RowIdentity = { leadId: "dq_1700000000009_owner1", name: "Desk Owner", phone: "9999900009", email: "owner.alias@example.com" };
const isOwnerRow = (who: { name: string; email: string; phone: string }) => isOwnerTestIdentity(who, ["owner.alias@example.com"]);

// ── D1 on node:sqlite ────────────────────────────────────────────────────────

type SqliteDb = {
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb() {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  let queries = 0;
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        args = values;
        return stmt;
      },
      async first<T>() {
        queries++;
        return plain(sqlite.prepare(sql).get(...args)) as T | null;
      },
      async all<T>() {
        queries++;
        if (/^\s*(CREATE|DELETE|INSERT|UPDATE)/i.test(sql)) {
          sqlite.prepare(sql).run(...args);
          return { results: [] as T[] };
        }
        return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] };
      },
      async run() {
        queries++;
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
  const hasTable = () => !!sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'thyrowell_invites'").get();
  const invites = () =>
    (hasTable() ? sqlite.prepare("SELECT * FROM thyrowell_invites ORDER BY created_at, id").all().map(plain) : []) as Record<string, unknown>[];
  return { db, sqlite, hasTable, invites, queries: () => queries };
}

// ── The sheet and the wire, faked ───────────────────────────────────────────

function fakeSheet(rows: Record<number, RowIdentity>) {
  const book = new Map(Object.entries(rows).map(([r, who]) => [Number(r), who]));
  let reads = 0;
  return {
    book,
    reads: () => reads,
    readRows: async (asked: number[]) => {
      reads++;
      return new Map(asked.filter((r) => book.has(r)).map((r) => [r, book.get(r)!]));
    },
  };
}

type Call = { url: string; init: RequestInit };
type Answer = Response | Error | (() => Response | Promise<Response>);
const json = (http: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: http, headers: { "content-type": "application/json", ...headers } });

/** Answers in order; "created" once they run out. Records every call. */
function fakeFetch(answers: Answer[] = []) {
  const calls: Call[] = [];
  const fn = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    const a = answers.shift() ?? json(200, { status: "created" });
    if (a instanceof Error) throw a;
    return typeof a === "function" ? a() : a;
  };
  return { fn, calls };
}

/** One desk: a store, a sheet, a wire and a clock that only moves when told to. */
async function desk(o: { mode?: InviteMode; config?: ProvisionConfig | null; answers?: Answer[]; rows?: Record<number, RowIdentity> } = {}) {
  const h = await openDb();
  if (!h) return null;
  const sheet = fakeSheet(o.rows ?? { 7: LEAD, 8: OTHER, 9: OWNER });
  const wire = fakeFetch(o.answers);
  const clock = { now: NOW };
  const state = { mode: o.mode ?? ("on" as InviteMode), config: o.config === undefined ? CONFIG : o.config };
  const db = async () => h.db;
  let n = 0;
  return {
    ...h,
    sheet,
    wire,
    clock,
    state,
    queue: (input: Record<string, unknown>) =>
      requestInvite(input, { ...state, db, readRows: sheet.readRows, now: clock.now, isOwnerRow, newId: () => `inv_${++n}` }),
    cancel: (id: unknown) => cancelInvite(id, { mode: state.mode, db, now: clock.now }),
    status: (leadId: string | null) => inviteStatus(leadId, { ...state, db }),
    run: () => runInvites({ ...state, db, readRows: sheet.readRows, fetch: wire.fn, now: () => clock.now, isOwnerRow }),
  };
}

const ask = (who: RowIdentity, row: number, email = who.email) => ({ row, leadId: who.leadId, last4: who.phone.slice(-4), email });
const view = (r: { body: Record<string, unknown> }) => r.body.invite as InviteView;

// ── The switch, both ways ───────────────────────────────────────────────────

test("the switch: only the exact words owner and on open it; unset or anything else is off", () => {
  assert.equal(inviteMode({}), "off");
  for (const v of ["", "off", "ON", "On", "true", "1", "yes", "owner-only", "hold"]) assert.equal(inviteMode({ THYROWELL_INVITE: v }), "off", JSON.stringify(v));
  assert.equal(inviteMode({ THYROWELL_INVITE: "owner" }), "owner");
  assert.equal(inviteMode({ THYROWELL_INVITE: "on" }), "on");
  // A stray line break from a paste does not change the word.
  assert.equal(inviteMode({ THYROWELL_INVITE: " on\n" }), "on");
});

test("switched off: every call answers 404, the job does nothing, and nothing is read, written or sent", async (t) => {
  const d = await desk({ mode: "off" });
  if (!d) return t.skip("node:sqlite unavailable");
  assert.deepEqual(await d.queue(ask(LEAD, 7)), { http: 404, body: { error: "not_found" } });
  assert.deepEqual(await d.cancel("inv_1"), { http: 404, body: { error: "not_found" } });
  assert.deepEqual(await d.status(null), { http: 404, body: { error: "not_found" } });
  assert.deepEqual(await d.status(LEAD.leadId), { http: 404, body: { error: "not_found" } });
  const find = await findForInvite(LEAD.phone, { ...d.state, db: async () => d.db, findRow: async () => assert.fail("the sheet must not be read") });
  assert.deepEqual(find, { http: 404, body: { error: "not_found" } });
  assert.deepEqual(await d.run(), { ran: false, why: "off" });
  assert.equal(d.sheet.reads(), 0, "the sheet was not read");
  assert.equal(d.queries(), 0, "the store was not touched");
  assert.equal(d.hasTable(), false, "no table was made");
  assert.equal(d.wire.calls.length, 0, "nothing was sent");
});

test("switched on: a valid request is queued, and the job sends exactly one signed call", async (t) => {
  const d = await desk({ mode: "on" });
  if (!d) return t.skip("node:sqlite unavailable");
  const r = await d.queue(ask(LEAD, 7));
  assert.equal(r.http, 200);
  assert.deepEqual(view(r), { id: "inv_1", leadId: LEAD.leadId, status: "pending", sendAfter: NOW + INVITE_WAIT_MS, doneAt: null, reason: "" });
  assert.equal(d.wire.calls.length, 0, "queueing sends nothing");
  d.clock.now = NOW + INVITE_WAIT_MS;
  assert.deepEqual(await d.run(), { ran: true, due: 1, created: 1, exists: 0, failed: 0, retry: 0, skipped: 0 });
  assert.equal(d.wire.calls.length, 1);
  assert.equal(d.invites()[0].status, "created");
});

// ── Not set up, both ways ───────────────────────────────────────────────────

test("not set up: with either the address or the secret unset, nothing is queued and nothing is sent", async (t) => {
  const env = (o: Record<string, string>) => provisionConfig(o);
  const URL_OK = "https://thyrowell.test/api/provision";
  const SECRET_OK = "test-secret-value";
  assert.equal(env({}), null);
  assert.equal(env({ THYROWELL_PROVISION_URL: URL_OK }), null, "the secret is unset");
  assert.equal(env({ THYROWELL_PROVISION_SECRET: SECRET_OK }), null, "the address is unset");
  assert.equal(env({ THYROWELL_PROVISION_URL: "  ", THYROWELL_PROVISION_SECRET: SECRET_OK }), null);
  assert.equal(env({ THYROWELL_PROVISION_URL: URL_OK, THYROWELL_PROVISION_SECRET: "   " }), null);
  // ThyroWell treats a secret under 16 characters as none; an address that is not https is not one.
  assert.equal(env({ THYROWELL_PROVISION_URL: URL_OK, THYROWELL_PROVISION_SECRET: "short-secret" }), null);
  assert.equal(env({ THYROWELL_PROVISION_URL: "http://thyrowell.test/api/provision", THYROWELL_PROVISION_SECRET: SECRET_OK }), null);
  assert.equal(env({ THYROWELL_PROVISION_URL: "not an address", THYROWELL_PROVISION_SECRET: SECRET_OK }), null);

  for (const mode of ["owner", "on"] as const) {
    const d = await desk({ mode, config: null });
    if (!d) return t.skip("node:sqlite unavailable");
    assert.deepEqual(await d.queue(ask(OWNER, 9)), { http: 503, body: { error: "not_configured" } }, mode);
    const find = await findForInvite(OWNER.phone, { ...d.state, db: async () => d.db, findRow: async () => assert.fail("the sheet must not be read") });
    assert.deepEqual(find, { http: 503, body: { error: "not_configured" } });
    assert.deepEqual(await d.run(), { ran: false, why: "not_configured" });
    // The desk is told, so the button can say so: the switch is on, and it is not ready.
    assert.deepEqual(await d.status(null), { http: 200, body: { ok: true, mode, ready: false } });
    assert.equal(d.sheet.reads(), 0, "the sheet was not read");
    assert.equal(d.hasTable(), false, "nothing was written");
    assert.equal(d.wire.calls.length, 0, "nothing was sent");
  }

  // An invite queued while it was set up is not sent once the setting is taken away.
  const d = await desk({ mode: "on" });
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7));
  d.state.config = null;
  d.clock.now = NOW + HOUR;
  assert.deepEqual(await d.run(), { ran: false, why: "not_configured" });
  assert.equal(d.wire.calls.length, 0);
  assert.equal(d.invites()[0].status, "pending");
  assert.equal(d.invites()[0].tries, 0, "and it is not counted against her invite");
});

test("set up: with both the address and the secret set, the same request is queued and sent to that address", async (t) => {
  assert.deepEqual(
    provisionConfig({ THYROWELL_PROVISION_URL: " https://thyrowell.test/api/provision\n", THYROWELL_PROVISION_SECRET: " test-secret-value " }),
    CONFIG,
    "both set: trimmed and used",
  );
  const d = await desk({ mode: "on", config: CONFIG });
  if (!d) return t.skip("node:sqlite unavailable");
  assert.deepEqual(await d.status(null), { http: 200, body: { ok: true, mode: "on", ready: true } });
  assert.equal((await d.queue(ask(LEAD, 7))).http, 200);
  d.clock.now = NOW + INVITE_WAIT_MS;
  await d.run();
  assert.equal(d.wire.calls.length, 1);
  assert.equal(d.wire.calls[0].url, CONFIG.url, "the address comes from the setting");
});

test("the address is never written in code: the sender has no host of its own", () => {
  for (const f of ["lib/thyrowell-invite.ts", "lib/thyrowell-invite-sheet.ts", "app/api/cron/thyrowell-invites/route.ts", "app/api/admin/thyrowell-invite/route.ts"]) {
    assert.doesNotMatch(code(f), /https?:\/\//, f);
  }
  assert.match(code("lib/thyrowell-invite.ts"), /env\.THYROWELL_PROVISION_URL/);
  assert.match(code("lib/thyrowell-invite.ts"), /env\.THYROWELL_PROVISION_SECRET/);
});

// ── Owner mode, both ways ───────────────────────────────────────────────────

test("owner mode refuses a row that is not his own, and accepts his own test row", async (t) => {
  const d = await desk({ mode: "owner" });
  if (!d) return t.skip("node:sqlite unavailable");
  assert.deepEqual(await d.queue(ask(LEAD, 7)), { http: 403, body: { error: "owner_only" } });
  assert.equal(d.invites().length, 0, "nothing was queued for her");
  // His own row, with an alias of his own address typed in the box.
  const r = await d.queue(ask(OWNER, 9, "owner.alias+t1@example.com"));
  assert.equal(r.http, 200);
  assert.equal(d.invites().length, 1);
  assert.equal(d.invites()[0].email, "owner.alias+t1@example.com");

  // With the repo's own rule and no list handed in, an ordinary made-up row is still refused.
  const plainRule = await requestInvite(ask(LEAD, 7), { mode: "owner", config: CONFIG, db: async () => d.db, readRows: d.sheet.readRows, now: NOW });
  assert.deepEqual(plainRule, { http: 403, body: { error: "owner_only" } });
});

test("owner mode at send time: an invite queued for someone else is left unsent; his own goes", async (t) => {
  const d = await desk({ mode: "on" });
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7));
  await d.queue(ask(OWNER, 9));
  d.state.mode = "owner";
  d.clock.now = NOW + INVITE_WAIT_MS;
  assert.deepEqual(await d.run(), { ran: true, due: 2, created: 1, exists: 0, failed: 0, retry: 0, skipped: 1 });
  assert.equal(d.wire.calls.length, 1);
  assert.equal(JSON.parse(String(d.wire.calls[0].init.body)).ref, OWNER.leadId);
  const mine = d.invites().find((i) => i.lead_id === LEAD.leadId)!;
  assert.equal(mine.status, "pending");
  assert.equal(mine.tries, 0);
});

// ── Who it is for ───────────────────────────────────────────────────────────

test("identity: a wrong lead id or wrong last four digits answers 409 and nothing is inserted; the right pair inserts", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  const mismatch = { http: 409, body: { error: "row_mismatch" } };
  // The row now holds someone else (the sheet was sorted since his screen loaded).
  assert.deepEqual(await d.queue({ ...ask(LEAD, 7), row: 8 }), mismatch);
  assert.deepEqual(await d.queue({ ...ask(LEAD, 7), leadId: OTHER.leadId }), mismatch);
  assert.deepEqual(await d.queue({ ...ask(LEAD, 7), last4: "0002" }), mismatch);
  // A row past the end of the sheet.
  assert.deepEqual(await d.queue({ ...ask(LEAD, 7), row: 400 }), mismatch);
  assert.equal(d.invites().length, 0, "nothing was inserted");

  assert.equal((await d.queue(ask(LEAD, 7))).http, 200);
  assert.equal(d.invites().length, 1);
  assert.deepEqual(
    { lead_id: d.invites()[0].lead_id, row: d.invites()[0].row, email: d.invites()[0].email },
    { lead_id: LEAD.leadId, row: 7, email: LEAD.email },
  );
});

test("a request without all four values is refused before the sheet is read", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  const bad = { http: 400, body: { error: "bad_request" } };
  for (const input of [
    {},
    { ...ask(LEAD, 7), row: 1 },
    { ...ask(LEAD, 7), row: "seven" },
    { ...ask(LEAD, 7), leadId: "" },
    { ...ask(LEAD, 7), leadId: "dq 1;=HYPERLINK(1)" },
    { ...ask(LEAD, 7), last4: "001" },
    { ...ask(LEAD, 7), last4: "abcd" },
  ]) {
    assert.deepEqual(await d.queue(input), bad, JSON.stringify(input));
  }
  assert.equal(d.sheet.reads(), 0);
  assert.equal(d.hasTable(), false);
});

test("no email: an address that is not one, or the shared placeholder, is refused and nothing is inserted", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  for (const email of ["", "   ", "lead", "lead@example", "lead @example.com", "a@b@c.com", PLACEHOLDER_EMAIL, PLACEHOLDER_EMAIL.toUpperCase()]) {
    assert.deepEqual(await d.queue(ask(LEAD, 7, email)), { http: 422, body: { error: "no_email" } }, JSON.stringify(email));
  }
  assert.equal(d.invites().length, 0);
  // Typed with capitals and spaces: stored trimmed and lower-cased.
  assert.equal((await d.queue(ask(LEAD, 7, "  Lead.Two@Example.com "))).http, 200);
  assert.equal(d.invites()[0].email, "lead.two@example.com");
});

test("the sheet cannot be read: nothing is queued, and the answer says so", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  const r = await requestInvite(ask(LEAD, 7), {
    ...d.state,
    db: async () => d.db,
    readRows: async () => {
      throw new Error("sheet down");
    },
    now: NOW,
  });
  assert.deepEqual(r, { http: 503, body: { error: "sheet_unavailable" } });
  assert.equal(d.hasTable(), false);
  // And with no store on this host.
  const noDb = await requestInvite(ask(LEAD, 7), { ...d.state, db: async () => null, readRows: d.sheet.readRows, now: NOW });
  assert.deepEqual(noDb, { http: 503, body: { error: "no_ledger" } });
});

// ── The 15 minutes, and cancel ──────────────────────────────────────────────

test("the wait: an invite is not sent before its 15 minutes are up, and is sent after", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7));
  for (const at of [NOW, NOW + MIN, NOW + INVITE_WAIT_MS - 1]) {
    d.clock.now = at;
    assert.deepEqual(await d.run(), { ran: true, due: 0, created: 0, exists: 0, failed: 0, retry: 0, skipped: 0 });
  }
  assert.equal(d.wire.calls.length, 0, "nothing left before the time");
  assert.equal(d.sheet.reads(), 1, "a run with nothing due does not read the sheet (the one read was the queue's)");
  d.clock.now = NOW + INVITE_WAIT_MS;
  assert.equal((await d.run() as { created: number }).created, 1);
  assert.equal(d.wire.calls.length, 1);
  // Done is done: a later run sends nothing more.
  d.clock.now = NOW + 2 * HOUR;
  await d.run();
  assert.equal(d.wire.calls.length, 1);
});

test("cancel: a cancelled invite is never sent, and only a pending invite can be cancelled", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  const id = view(await d.queue(ask(LEAD, 7))).id;
  d.clock.now = NOW + 5 * MIN;
  const c = await d.cancel(id);
  assert.equal(c.http, 200);
  assert.equal(c.body.cancelled, true);
  assert.deepEqual(view(c), { id, leadId: LEAD.leadId, status: "cancelled", sendAfter: NOW + INVITE_WAIT_MS, doneAt: NOW + 5 * MIN, reason: "" });
  d.clock.now = NOW + HOUR;
  assert.deepEqual(await d.run(), { ran: true, due: 0, created: 0, exists: 0, failed: 0, retry: 0, skipped: 0 });
  assert.equal(d.wire.calls.length, 0, "a cancelled invite is never sent");

  // The other way: one that was sent cannot be cancelled afterwards.
  const second = view(await d.queue(ask(OTHER, 8))).id;
  d.clock.now = NOW + 2 * HOUR;
  await d.run();
  const late = await d.cancel(second);
  assert.equal(late.body.cancelled, false);
  assert.equal(view(late).status, "created");
  assert.deepEqual(await d.cancel("no-such-id"), { http: 404, body: { error: "invite_not_found" } });
  assert.deepEqual(await d.cancel(""), { http: 400, body: { error: "bad_request" } });
});

test("a cancel that lands while the call is in flight does not hide an account that was made", async (t) => {
  let cancelNow: () => Promise<unknown> = async () => undefined;
  const d = await desk({
    answers: [
      async () => {
        await cancelNow();
        return json(200, { status: "created" });
      },
    ],
  });
  if (!d) return t.skip("node:sqlite unavailable");
  const id = view(await d.queue(ask(LEAD, 7))).id;
  d.clock.now = NOW + INVITE_WAIT_MS;
  cancelNow = () => d.cancel(id);
  await d.run();
  assert.equal(d.invites()[0].status, "created", "ThyroWell made the account: the desk says so");
});

// ── One invite per woman ────────────────────────────────────────────────────

test("a second request for the same email returns the first invite unchanged; so does a second for the same lead", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  const first = await d.queue(ask(LEAD, 7));
  d.clock.now = NOW + 3 * MIN;
  const again = await d.queue(ask(LEAD, 7));
  assert.equal(again.body.existing, true);
  assert.deepEqual(view(again), view(first), "unchanged: the 15 minutes did not start again");
  // Same lead, another address typed: still the first invite, so she cannot get two.
  const otherAddress = await d.queue(ask(LEAD, 7, "second@example.com"));
  assert.deepEqual(view(otherAddress), view(first));
  // Another lead, the same address.
  const otherLead = await d.queue(ask(OTHER, 8, LEAD.email));
  assert.deepEqual(view(otherLead), view(first));
  assert.equal(d.invites().length, 1);

  // Still one once it is done: "created" and "exists" both hold the place.
  d.clock.now = NOW + INVITE_WAIT_MS;
  await d.run();
  d.clock.now = NOW + HOUR;
  assert.equal(view(await d.queue(ask(LEAD, 7))).status, "created");
  assert.equal(d.invites().length, 1);
  assert.equal(d.wire.calls.length, 1);
});

test("after a cancel or a failure a new invite can be queued; the database itself refuses a second live one", async (t) => {
  const d = await desk({ answers: [json(403, { status: "refused", reason: "conflict" })] });
  if (!d) return t.skip("node:sqlite unavailable");
  const a = view(await d.queue(ask(LEAD, 7))).id;
  await d.cancel(a);
  const b = view(await d.queue(ask(LEAD, 7)));
  assert.notEqual(b.id, a);
  assert.equal(b.status, "pending");
  d.clock.now = NOW + INVITE_WAIT_MS;
  await d.run();
  assert.equal(d.invites().find((i) => i.id === b.id)!.status, "failed");
  const c = view(await d.queue(ask(LEAD, 7)));
  assert.equal(c.status, "pending");
  assert.equal(d.invites().length, 3);
  // Two taps in the same second: the unique index is the rule, not the read before the insert.
  assert.throws(() =>
    d.sqlite
      .prepare(`INSERT INTO thyrowell_invites (id, lead_id, "row", email, status, send_after, tries, created_at) VALUES ('x', ?, 7, 'new@example.com', 'pending', 0, 0, 0)`)
      .run(LEAD.leadId),
  );
  assert.throws(() =>
    d.sqlite
      .prepare(`INSERT INTO thyrowell_invites (id, lead_id, "row", email, status, send_after, tries, created_at) VALUES ('y', 'dq_1700000000003_cccccc', 7, ?, 'pending', 0, 0, 0)`)
      .run(LEAD.email),
  );
});

// ── Send time ───────────────────────────────────────────────────────────────

test("send time: a row that moved fails with Row moved and no outbound call; a row that stayed is sent", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7));
  await d.queue(ask(OTHER, 8));
  // The sheet is sorted before the 15 minutes are up: row 7 now holds another woman.
  d.sheet.book.set(7, { leadId: "dq_1700000000004_dddddd", name: "Chitra Example", phone: "9999900004", email: "c@example.com" });
  d.clock.now = NOW + INVITE_WAIT_MS;
  assert.deepEqual(await d.run(), { ran: true, due: 2, created: 1, exists: 0, failed: 1, retry: 0, skipped: 0 });
  assert.equal(d.wire.calls.length, 1, "one call, and it is not hers");
  assert.equal(JSON.parse(String(d.wire.calls[0].init.body)).ref, OTHER.leadId);
  const moved = d.invites().find((i) => i.lead_id === LEAD.leadId)!;
  assert.equal(moved.status, "failed");
  assert.equal(moved.last_error, "row_moved");
  assert.equal(moved.tries, 0);
  assert.equal(failedLine("row_moved"), "Invite failed: Row moved. Try again.");
});

test("send time: a row that is gone, or has no name, sends nothing", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7));
  await d.queue(ask(OTHER, 8));
  d.sheet.book.delete(7);
  d.sheet.book.set(8, { ...OTHER, name: "  " });
  d.clock.now = NOW + INVITE_WAIT_MS;
  assert.deepEqual(await d.run(), { ran: true, due: 2, created: 0, exists: 0, failed: 2, retry: 0, skipped: 0 });
  assert.equal(d.wire.calls.length, 0);
  assert.deepEqual(d.invites().map((i) => i.last_error).sort(), ["no_name", "row_moved"]);
});

test("send time: the sheet cannot be read, so nothing is sent and nothing is counted against her invite", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7));
  const run = await runInvites({
    ...d.state,
    db: async () => d.db,
    readRows: async () => {
      throw new Error("sheet down");
    },
    fetch: d.wire.fn,
    now: () => NOW + INVITE_WAIT_MS,
  });
  assert.deepEqual(run, { ran: false, why: "sheet_unavailable" });
  assert.equal(d.wire.calls.length, 0);
  assert.equal(d.invites()[0].status, "pending");
  assert.equal(d.invites()[0].tries, 0);
});

test("one run sends at most five, oldest first, and reads the sheet once", async (t) => {
  const rows: Record<number, RowIdentity> = {};
  for (let i = 0; i < 7; i++) rows[20 + i] = { leadId: `dq_17000000001${i}0_run${i}aa`, name: `Lead ${i} Example`, phone: `99999001${String(i).padStart(2, "0")}`, email: `run${i}@example.com` };
  const d = await desk({ rows });
  if (!d) return t.skip("node:sqlite unavailable");
  for (let i = 0; i < 7; i++) {
    d.clock.now = NOW + i * 1000;
    await d.queue(ask(rows[20 + i], 20 + i));
  }
  const before = d.sheet.reads();
  d.clock.now = NOW + HOUR;
  assert.equal(RUN_LIMIT, 5);
  assert.deepEqual(await d.run(), { ran: true, due: 5, created: 5, exists: 0, failed: 0, retry: 0, skipped: 0 });
  assert.equal(d.wire.calls.length, 5);
  assert.equal(d.sheet.reads() - before, 1, "one sheet read for the whole run");
  assert.deepEqual(d.wire.calls.map((c) => JSON.parse(String(c.init.body)).ref), [0, 1, 2, 3, 4].map((i) => rows[20 + i].leadId));
  await d.run();
  assert.equal(d.wire.calls.length, 7, "the other two go on the next run");
});

// ── The signature and the body ──────────────────────────────────────────────

test("signature: the agreed vector, the same one ThyroWell's own tests hold", async () => {
  // lib/provision/core.test.mjs in the ThyroWell app: "signature: the agreed vector".
  const body = '{"email":"test@example.com","fullName":"Test Client","phone":"+91 90000 00000","source":"site","ref":"dq_1234567890123_abc"}';
  assert.equal(provisionBody({ email: "test@example.com", fullName: "Test Client", phone: "+91 90000 00000", ref: "dq_1234567890123_abc" }), body);
  assert.deepEqual(await signProvision("test-secret-value", "1800000000", body), {
    "Content-Type": "application/json",
    "X-Provision-Timestamp": "1800000000",
    "X-Provision-Signature": "sha256=9b2f2e7e9f6c2607b49e64d3ac2d8d16b130340be2edb4ceb1fc7590ceafda03",
  });
  // The same digest by another route, and not a fixed string: one byte changes it.
  const node = (secret: string, ts: string, raw: string) => `sha256=${createHmac("sha256", secret).update(`${ts}.${raw}`, "utf8").digest("hex")}`;
  assert.equal((await signProvision("test-secret-value", "1800000000", body))["X-Provision-Signature"], node("test-secret-value", "1800000000", body));
  assert.notEqual((await signProvision("test-secret-value", "1800000001", body))["X-Provision-Signature"], node("test-secret-value", "1800000000", body));
  assert.notEqual((await signProvision("another-secret-value", "1800000000", body))["X-Provision-Signature"], node("test-secret-value", "1800000000", body));
  // Not ASCII: the bytes signed are UTF-8, as the receiver reads them.
  const accented = provisionBody({ email: "test@example.com", fullName: "Tést Clïent", ref: "dq_1234567890123_abc" })!;
  assert.equal((await signProvision("test-secret-value", "1800000000", accented))["X-Provision-Signature"], node("test-secret-value", "1800000000", accented));
});

test("the body has exactly the five allowed keys, and nothing else can ride along", () => {
  assert.deepEqual([...PROVISION_KEYS], ["email", "fullName", "phone", "source", "ref"]);
  const withExtras = { email: " Lead@Example.com ", fullName: "  Asha   Example ", phone: "+919999900001", ref: LEAD.leadId, condition: "x", answers: ["y"], amount: 20000, stage: "won", notes: "z" };
  const body = JSON.parse(provisionBody(withExtras)!);
  assert.deepEqual(Object.keys(body), ["email", "fullName", "phone", "source", "ref"]);
  assert.deepEqual(body, { email: "lead@example.com", fullName: "Asha Example", phone: "+919999900001", source: "site", ref: LEAD.leadId });
  // No phone on her row: the key is left out, not sent empty.
  assert.deepEqual(Object.keys(JSON.parse(provisionBody({ email: "lead@example.com", fullName: "Asha Example", phone: "", ref: LEAD.leadId })!)), ["email", "fullName", "source", "ref"]);
  // What ThyroWell would refuse is never sent.
  assert.equal(provisionBody({ email: "not-an-address", fullName: "Asha Example", ref: LEAD.leadId }), null);
  assert.equal(provisionBody({ email: "lead@example.com", fullName: " \n ", ref: LEAD.leadId }), null);
  assert.equal(provisionBody({ email: "lead@example.com", fullName: "Asha Example", ref: "has space" }), null);
  assert.equal(provisionBody({ email: "lead@example.com", fullName: "Asha Example", ref: "a".repeat(65) }), null);
  // Always inside the 4096 bytes: the name is cut at 80 characters and the address at 254.
  const longest = provisionBody({ email: `${"a".repeat(242)}@example.com`, fullName: "N".repeat(500), phone: "+919999900001", ref: "r".repeat(64) })!;
  assert.ok(new TextEncoder().encode(longest).length <= MAX_BODY_BYTES);
  assert.equal(JSON.parse(longest).fullName.length, 80);
  assert.equal(provisionBody({ email: `${"a".repeat(260)}@example.com`, fullName: "Asha Example", ref: LEAD.leadId }), null);
});

test("her name and number are tidied the way ThyroWell reads them", () => {
  assert.equal(cleanName("  Asha\tExample\n"), "Asha Example");
  assert.equal(cleanName("A".repeat(90)).length, 80);
  assert.equal(cleanName(null), "");
  assert.equal(provisionPhone("9999900001"), "+919999900001");
  assert.equal(provisionPhone("9999900001.0"), "+919999900001", "Sheets can hand a number back with .0");
  assert.equal(provisionPhone("+91 99999 00001"), "+919999900001");
  assert.equal(provisionPhone("09999900001"), "+919999900001");
  assert.equal(provisionPhone("12345"), "");
  assert.equal(provisionPhone(""), "");
  assert.equal(usableEmail(" Lead@Example.com "), "lead@example.com");
  assert.equal(usableEmail(PLACEHOLDER_EMAIL), "");
  assert.equal(usableEmail("nope"), "");
});

test("what leaves: one POST to the configured address, three headers, and the signature is over the exact text sent", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7, "typed@example.com"));
  d.clock.now = NOW + INVITE_WAIT_MS + 1234;
  await d.run();
  const { url, init } = d.wire.calls[0];
  assert.equal(url, CONFIG.url);
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "manual", "the signed body is not carried on to another address");
  assert.ok(init.signal instanceof AbortSignal, "the call has its 10-second limit");
  const headers = init.headers as Record<string, string>;
  assert.deepEqual(Object.keys(headers).sort(), ["Content-Type", "X-Provision-Signature", "X-Provision-Timestamp"]);
  assert.equal(headers["Content-Type"], "application/json");
  assert.equal(headers["X-Provision-Timestamp"], String(Math.floor(d.clock.now / 1000)), "Unix seconds, now");
  const raw = String(init.body);
  assert.equal(typeof init.body, "string");
  assert.equal(headers["X-Provision-Signature"], `sha256=${createHmac("sha256", CONFIG.secret).update(`${headers["X-Provision-Timestamp"]}.${raw}`, "utf8").digest("hex")}`);
  assert.match(headers["X-Provision-Signature"], /^sha256=[0-9a-f]{64}$/);
  // The email is the one he typed; her name and number come from her row at send time.
  assert.deepEqual(JSON.parse(raw), { email: "typed@example.com", fullName: LEAD.name, phone: "+919999900001", source: "site", ref: LEAD.leadId });
});

// ── What ThyroWell answers ──────────────────────────────────────────────────

test("answers: created, exists, no_email, 401, each 403 reason, and an unknown answer each end in the right status", async (t) => {
  const cases: [Answer, string, string | null][] = [
    [json(200, { status: "created" }), "created", null],
    [json(200, { status: "exists" }), "exists", null],
    [json(200, { status: "no_email" }), "failed", "no_email"],
    [json(401, { status: "unauthorized" }), "failed", "unauthorized"],
    [json(403, { status: "refused", reason: "invalid" }), "failed", "refused_invalid"],
    [json(403, { status: "refused", reason: "conflict" }), "failed", "refused_conflict"],
    [json(403, { status: "refused", reason: "owner_only" }), "failed", "refused_owner_only"],
    [json(403, { status: "refused", reason: "something new" }), "failed", "refused"],
    [json(200, { status: "something new" }), "failed", "unexpected"],
    [json(404, { error: "not found" }), "failed", "unexpected"],
    [json(405, {}), "failed", "unexpected"],
    [new Response(null, { status: 302, headers: { location: "https://elsewhere.test/" } }), "failed", "unexpected"],
    [new Response("<html>not json</html>", { status: 200 }), "failed", "unexpected"],
  ];
  for (const [answer, status, reason] of cases) {
    const d = await desk({ answers: [answer] });
    if (!d) return t.skip("node:sqlite unavailable");
    await d.queue(ask(LEAD, 7));
    d.clock.now = NOW + INVITE_WAIT_MS;
    await d.run();
    const inv = d.invites()[0];
    assert.equal(inv.status, status, `${status} / ${reason}`);
    assert.equal(inv.last_error, reason, `${status} / ${reason}`);
    assert.equal(inv.done_at, d.clock.now);
    assert.equal(inv.tries, 1);
    // Stopped is stopped: it is never retried by itself.
    d.clock.now = NOW + 30 * HOUR;
    await d.run();
    assert.equal(d.wire.calls.length, 1, `${status} / ${reason}: one call only`);
  }
});

test("a 500 leaves it pending with one more try, and it is tried again only after the wait", async (t) => {
  const d = await desk({ answers: [json(503, { status: "unavailable" }), new Error("network down"), json(200, { status: "created" })] });
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7));
  const first = NOW + INVITE_WAIT_MS;
  d.clock.now = first;
  assert.deepEqual(await d.run(), { ran: true, due: 1, created: 0, exists: 0, failed: 0, retry: 1, skipped: 0 });
  let inv = d.invites()[0];
  assert.deepEqual({ status: inv.status, tries: inv.tries, send_after: inv.send_after, last_error: inv.last_error, done_at: inv.done_at },
    { status: "pending", tries: 1, send_after: first + RETRY_WAITS_MS[0], last_error: "gave_up", done_at: null });

  d.clock.now = first + RETRY_WAITS_MS[0] - 1;
  await d.run();
  assert.equal(d.wire.calls.length, 1, "not before the wait is over");

  // No answer at all is the same as a 5xx.
  d.clock.now = first + RETRY_WAITS_MS[0];
  await d.run();
  inv = d.invites()[0];
  assert.deepEqual({ status: inv.status, tries: inv.tries, send_after: inv.send_after }, { status: "pending", tries: 2, send_after: d.clock.now + RETRY_WAITS_MS[1] });

  d.clock.now += RETRY_WAITS_MS[1];
  await d.run();
  inv = d.invites()[0];
  assert.deepEqual({ status: inv.status, tries: inv.tries }, { status: "created", tries: 3 });
  assert.equal(d.wire.calls.length, 3);
  // Each try is signed afresh with its own time.
  const stamps = d.wire.calls.map((c) => (c.init.headers as Record<string, string>)["X-Provision-Timestamp"]);
  assert.equal(new Set(stamps).size, 3);
});

test("429: Retry-After is obeyed, and it is not tried sooner", async (t) => {
  const d = await desk({ answers: [json(429, { status: "retry_later" }, { "retry-after": "7200" }), json(429, { status: "retry_later" }, { "retry-after": "60" })] });
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7));
  const first = NOW + INVITE_WAIT_MS;
  d.clock.now = first;
  await d.run();
  let inv = d.invites()[0];
  assert.deepEqual({ status: inv.status, tries: inv.tries, send_after: inv.send_after, last_error: inv.last_error },
    { status: "pending", tries: 1, send_after: first + 7200 * 1000, last_error: "busy" });
  // The desk's own wait (15 minutes) has passed; ThyroWell's two hours have not.
  d.clock.now = first + HOUR;
  await d.run();
  assert.equal(d.wire.calls.length, 1, "not sooner than Retry-After");
  d.clock.now = first + 2 * HOUR;
  await d.run();
  assert.equal(d.wire.calls.length, 2);
  // A short Retry-After never shortens the desk's own wait.
  inv = d.invites()[0];
  assert.equal(inv.send_after, d.clock.now + RETRY_WAITS_MS[1]);

  assert.deepEqual(mapAnswer({ http: 429, status: "retry_later", reason: "", retryAfter: "3600" }), { kind: "retry", reason: "busy", waitMs: 3600_000 });
  assert.deepEqual(mapAnswer({ http: 429, status: "", reason: "", retryAfter: null }), { kind: "retry", reason: "busy", waitMs: 0 });
  assert.deepEqual(mapAnswer({ http: 429, status: "", reason: "", retryAfter: "Wed, 09 Dec 2026 07:00:00 GMT" }), { kind: "retry", reason: "busy", waitMs: 0 });
  assert.deepEqual(mapAnswer({ http: 429, status: "", reason: "", retryAfter: "999999" }), { kind: "retry", reason: "busy", waitMs: 24 * HOUR });
  assert.deepEqual(mapAnswer("network"), { kind: "retry", reason: "gave_up", waitMs: 0 });
  assert.deepEqual(mapAnswer({ http: 500, status: "created", reason: "", retryAfter: null }), { kind: "retry", reason: "gave_up", waitMs: 0 }, "a word of success on an error code is not success");
});

test("at most six tries inside a day, then it stops and says so", async (t) => {
  const d = await desk({ answers: Array.from({ length: 10 }, () => json(500, {})) });
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7));
  assert.equal(MAX_TRIES, 6);
  assert.equal(RETRY_WAITS_MS.length, MAX_TRIES - 1);
  assert.ok(RETRY_WAITS_MS.reduce((a, b) => a + b, 0) < GIVE_UP_AFTER_MS, "six tries fit inside the day");
  d.clock.now = NOW + INVITE_WAIT_MS;
  // Each run is at the moment the invite is next due, as the job would find it.
  for (let i = 0; i < 12; i++) {
    await d.run();
    if (d.invites()[0].status !== "pending") break;
    d.clock.now = Number(d.invites()[0].send_after);
  }
  assert.equal(d.wire.calls.length, 6, "six calls and no more");
  d.clock.now += 12 * HOUR;
  await d.run();
  assert.equal(d.wire.calls.length, 6, "and none after it stopped");
  const inv = d.invites()[0];
  assert.deepEqual({ status: inv.status, tries: inv.tries, last_error: inv.last_error }, { status: "failed", tries: 6, last_error: "gave_up" });
});

test("a day after its time an invite still pending is stopped, unsent", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7));
  // The switch was off for two days, then on again: the old invite does not go out late.
  d.clock.now = NOW + INVITE_WAIT_MS + GIVE_UP_AFTER_MS + 1;
  assert.deepEqual(await d.run(), { ran: true, due: 1, created: 0, exists: 0, failed: 1, retry: 0, skipped: 0 });
  assert.equal(d.wire.calls.length, 0);
  assert.equal(d.invites()[0].last_error, "timed_out");
  // The other way: one second inside the day, it is sent.
  const e = await desk();
  if (!e) return t.skip("node:sqlite unavailable");
  await e.queue(ask(LEAD, 7));
  e.clock.now = NOW + INVITE_WAIT_MS + GIVE_UP_AFTER_MS;
  await e.run();
  assert.equal(e.wire.calls.length, 1);
});

test("a retry that would fall past the day stops now, with ThyroWell's reason", async (t) => {
  const d = await desk({ answers: [json(429, { status: "retry_later" }, { "retry-after": "86400" })] });
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7));
  d.clock.now = NOW + INVITE_WAIT_MS + HOUR;
  await d.run();
  assert.deepEqual({ status: d.invites()[0].status, last_error: d.invites()[0].last_error }, { status: "failed", last_error: "busy" });
});

test("two runs at once: the second leaves an invite the first is sending alone", async (t) => {
  let second: Promise<unknown> = Promise.resolve();
  const d = await desk({
    answers: [
      async () => {
        second = d!.run();
        await second;
        return json(200, { status: "created" });
      },
    ],
  });
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7));
  d.clock.now = NOW + INVITE_WAIT_MS;
  await d.run();
  assert.deepEqual(await second, { ran: true, due: 0, created: 0, exists: 0, failed: 0, retry: 0, skipped: 0 });
  assert.equal(d.wire.calls.length, 1, "one call for one invite");
  assert.equal(d.invites()[0].tries, 1);
});

// ── What is kept, and what is logged ────────────────────────────────────────

test("the store keeps the listed columns and nothing about her beyond the email he typed", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  await d.queue(ask(LEAD, 7));
  const cols = (d.sqlite.prepare("PRAGMA table_info(thyrowell_invites)").all() as { name: string }[]).map((c) => c.name);
  assert.deepEqual(cols, ["id", "lead_id", "row", "email", "status", "send_after", "tries", "last_error", "created_at", "done_at"]);
  d.clock.now = NOW + INVITE_WAIT_MS;
  await d.run();
  const stored = JSON.stringify(d.invites());
  assert.ok(!stored.includes(LEAD.name), "her name is not stored");
  assert.ok(!stored.includes(LEAD.phone), "her number is not stored");
  assert.equal(THYROWELL_INVITES_DDL.length, 4);
});

test("the log holds an invite id and a status, never her email, name or number, the secret, or ThyroWell's answer", async (t) => {
  const d = await desk({ answers: [json(403, { status: "refused", reason: "conflict", detail: "PRIVATE-ANSWER-TEXT" }), json(200, { status: "created" })] });
  if (!d) return t.skip("node:sqlite unavailable");
  const lines: string[] = [];
  const real = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
  try {
    const id = view(await d.queue(ask(LEAD, 7))).id;
    await d.queue(ask(OTHER, 8));
    d.clock.now = NOW + INVITE_WAIT_MS;
    await d.run();
    await d.cancel(id);
  } finally {
    Object.assign(console, real);
  }
  assert.ok(lines.length >= 4, "queued twice, failed once, created once");
  for (const line of lines) {
    assert.match(line, /^\[thyrowell-invite\] id=inv_\d+ status=(pending|created|exists|cancelled|failed)$/, line);
  }
  const all = lines.join("\n");
  for (const secret of [LEAD.email, LEAD.name, LEAD.phone, OTHER.email, OTHER.name, OTHER.phone, CONFIG.secret, CONFIG.url, "PRIVATE-ANSWER-TEXT", "conflict"]) {
    assert.ok(!all.includes(secret), `the log must not hold ${secret}`);
  }
});

test("the routes log counts and codes only, and no address ever carries her number or email", () => {
  const cron = code("app/api/cron/thyrowell-invites/route.ts");
  const admin = code("app/api/admin/thyrowell-invite/route.ts");
  for (const [name, text] of [["cron", cron], ["admin", admin], ["lib", code("lib/thyrowell-invite.ts")]] as const) {
    for (const m of text.matchAll(/console\.(log|warn|error)\(([^;]*)\);/g)) {
      assert.doesNotMatch(m[2], /email|phone|name|body|secret|reason/i, `${name}: ${m[0]}`);
    }
  }
  // The only thing read from the address is the lead id; her number is in the POST body.
  assert.deepEqual([...admin.matchAll(/searchParams\.get\("([^"]+)"\)/g)].map((m) => m[1]), ["leadId"]);
  const card = code("app/admin/ThyroWellInvite.tsx");
  assert.deepEqual([...card.matchAll(/\?(\w+)=/g)].map((m) => m[1]), ["leadId"]);
  assert.match(card, /find: \{ phone \}/);
});

// ── The desk's own reads ────────────────────────────────────────────────────

test("GET: the switch and whether it is ready; with a lead id, her latest invite", async (t) => {
  const d = await desk({ mode: "owner" });
  if (!d) return t.skip("node:sqlite unavailable");
  assert.deepEqual(await d.status(null), { http: 200, body: { ok: true, mode: "owner", ready: true } });
  assert.deepEqual(await d.status(OWNER.leadId), { http: 200, body: { ok: true, mode: "owner", ready: true, invite: null } });
  const first = view(await d.queue(ask(OWNER, 9))).id;
  await d.cancel(first);
  d.clock.now = NOW + MIN;
  const second = view(await d.queue(ask(OWNER, 9)));
  assert.deepEqual((await d.status(OWNER.leadId)).body.invite, second, "the latest one, not the cancelled one");
  assert.deepEqual(await d.status("not a lead id"), { http: 400, body: { error: "bad_request" } });
});

test("find: her newest row by her number, the email worth prefilling, and her invite if she has one", async (t) => {
  const d = await desk();
  if (!d) return t.skip("node:sqlite unavailable");
  const deps = (findRow: (p: string) => Promise<({ row: number } & RowIdentity) | null>, mode: InviteMode = "on") => ({ mode, config: CONFIG, db: async () => d.db, findRow, isOwnerRow });
  const asked: string[] = [];
  const found = await findForInvite("+91 99999 00001", deps(async (p) => (asked.push(p), { row: 7, ...LEAD })));
  assert.deepEqual(asked, ["9999900001"], "looked up by the last ten digits");
  assert.deepEqual(found, { http: 200, body: { ok: true, row: 7, leadId: LEAD.leadId, last4: "0001", email: LEAD.email, invite: null } });
  // What it returns is exactly what the queue call has to match.
  const b = found.body as { row: number; leadId: string; last4: string; email: string };
  const queued = view(await d.queue({ row: b.row, leadId: b.leadId, last4: b.last4, email: b.email }));
  assert.deepEqual((await findForInvite(LEAD.phone, deps(async () => ({ row: 7, ...LEAD })))).body.invite, queued);

  // The shared placeholder is not her address: the box starts empty.
  assert.equal((await findForInvite(OTHER.phone, deps(async () => ({ row: 8, ...OTHER, email: PLACEHOLDER_EMAIL })))).body.email, "");
  assert.deepEqual(await findForInvite(OTHER.phone, deps(async () => null)), { http: 404, body: { error: "lead_not_found" } });
  assert.deepEqual(await findForInvite(OTHER.phone, deps(async () => ({ row: 8, ...OTHER, leadId: "" }))), { http: 404, body: { error: "lead_not_found" } });
  assert.deepEqual(await findForInvite("12345", deps(async () => assert.fail("not a number: the sheet is not read"))), { http: 400, body: { error: "bad_request" } });
  assert.deepEqual(await findForInvite(OTHER.phone, deps(async () => { throw new Error("sheet down"); })), { http: 503, body: { error: "sheet_unavailable" } });
  // Owner mode, both ways.
  assert.deepEqual(await findForInvite(LEAD.phone, deps(async () => ({ row: 7, ...LEAD }), "owner")), { http: 403, body: { error: "owner_only" } });
  assert.equal((await findForInvite(OWNER.phone, deps(async () => ({ row: 9, ...OWNER }), "owner"))).http, 200);
});

// ── The sheet reads ─────────────────────────────────────────────────────────

const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "City", "Paid"];

test("a row is read by header name, wherever the columns sit, with the old positions as the fallback", () => {
  assert.deepEqual(identityFromRow(HEADER, ["t", LEAD.leadId, LEAD.name, "9999900001.0", LEAD.email, "Pune", "Y"]), LEAD);
  // Columns moved and renamed in case: still found by name.
  const moved = ["Timestamp", "City", "email", "PHONE ", "name", " lead id"];
  assert.deepEqual(identityFromRow(moved, ["t", "Pune", LEAD.email, "+91 99999 00001", LEAD.name, LEAD.leadId]), { ...LEAD, phone: "919999900001" });
  // No header at all (a failed read of row 1): B, C, D, E as the funnel has always kept them.
  assert.deepEqual(identityFromRow([], ["t", LEAD.leadId, LEAD.name, LEAD.phone, LEAD.email]), LEAD);
  assert.deepEqual(identityFromRow(HEADER, []), { leadId: "", name: "", phone: "", email: "" });
});

test("her row is the newest one with her number that carries a lead id", () => {
  const leadIds = ["Lead ID", "dq_old", "dq_other", "dq_new", ""];
  const phones = ["Phone", "9999900001", "9999900002", "919999900001.0", "9999900001"];
  assert.equal(newestRowFor("9999900001", { leadIds, phones }), 4, "row 4: the newest with a lead id; row 5 has none");
  assert.equal(newestRowFor("9999900002", { leadIds, phones }), 3);
  assert.equal(newestRowFor("9999900003", { leadIds, phones }), null);
  assert.equal(newestRowFor("Phone", { leadIds, phones }), null, "the header row is never a match");
  assert.equal(newestRowFor("", { leadIds, phones }), null);
});

/** A sheets client that answers from a grid and records the ranges asked for. */
function fakeSheets(grid: string[][]) {
  const asked: { kind: string; ranges: string[]; majorDimension?: string }[] = [];
  const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
  const read = (range: string, byColumn: boolean): string[][] => {
    const a1 = range.split("!")[1];
    const rowOnly = /^(\d+):\1$/.exec(a1);
    if (rowOnly) {
      const row = grid[Number(rowOnly[1]) - 1];
      return row ? [row] : [];
    }
    const col = /^([A-Z]+):\1$/.exec(a1);
    assert.ok(col, `unexpected range ${range}`);
    const values = grid.map((r) => r[colIndex(col[1])] ?? "");
    return byColumn ? [values] : values.map((v) => [v]);
  };
  const client = {
    spreadsheets: {
      values: {
        get: async (o: { range: string }) => (asked.push({ kind: "get", ranges: [o.range] }), { data: { values: read(o.range, false) } }),
        batchGet: async (o: { ranges: string[]; majorDimension?: string }) => {
          asked.push({ kind: "batchGet", ranges: o.ranges, majorDimension: o.majorDimension });
          return { data: { valueRanges: o.ranges.map((r) => ({ values: read(r, o.majorDimension === "COLUMNS") })) } };
        },
      },
    },
  };
  return { client: client as unknown as SheetsClient, asked };
}

const GRID = [
  HEADER,
  ["t1", LEAD.leadId, LEAD.name, LEAD.phone, LEAD.email, "Pune", ""],
  ["t2", OTHER.leadId, OTHER.name, OTHER.phone, OTHER.email, "Pune", ""],
  [],
  ["t4", "dq_1700000000005_eeeeee", "Asha Example", LEAD.phone, "", "Pune", "Y"],
];

test("readInviteRows: row 1 and the rows asked for in one call, whole rows, and nothing written", async () => {
  const s = fakeSheets(GRID);
  const got = await readInviteRows(s.client, "sheet-id", [2, 3, 4, 99, 2]);
  assert.deepEqual(s.asked, [{ kind: "batchGet", ranges: ["Leads!1:1", "Leads!2:2", "Leads!3:3", "Leads!4:4", "Leads!99:99"], majorDimension: undefined }]);
  assert.deepEqual([...got.keys()], [2, 3], "an empty row and a row past the end are left out");
  assert.deepEqual(got.get(2), LEAD);
  assert.deepEqual(got.get(3), OTHER);
  // Row 1 is never asked for as a data row, and no rows means no call.
  const none = fakeSheets(GRID);
  assert.equal((await readInviteRows(none.client, "sheet-id", [1, 0])).size, 0);
  assert.deepEqual(none.asked, []);
  assert.doesNotMatch(code("lib/thyrowell-invite-sheet.ts"), /\.(update|append|batchUpdate|clear)\(/, "the invite never writes to the sheet");
});

test("findInviteRow: two calls, four columns by their letters, and the newest row is hers", async () => {
  const s = fakeSheets(GRID);
  const found = await findInviteRow(s.client, "sheet-id", LEAD.phone);
  assert.deepEqual(found, { row: 5, leadId: "dq_1700000000005_eeeeee", name: "Asha Example", phone: LEAD.phone, email: "" });
  assert.deepEqual(s.asked, [
    { kind: "get", ranges: ["Leads!1:1"] },
    { kind: "batchGet", ranges: ["Leads!B:B", "Leads!C:C", "Leads!D:D", "Leads!E:E"], majorDimension: "COLUMNS" },
  ]);
  assert.equal(await findInviteRow(fakeSheets(GRID).client, "sheet-id", "9999900003"), null);
});

// ── The words ───────────────────────────────────────────────────────────────

const INVITE: InviteView = { id: "inv_1", leadId: LEAD.leadId, status: "pending", sendAfter: Date.parse("2026-12-09T09:45:00.000Z"), doneAt: null, reason: "" };

test("the desk's words are the guide's, word for word", () => {
  assert.equal(INVITE_WORDS.button, "Send ThyroWell invite");
  assert.equal(INVITE_WORDS.emailLabel, "Her email");
  assert.equal(INVITE_WORDS.formLine, "She gets an email with a link to set up her ThyroWell account.");
  assert.equal(INVITE_WORDS.queue, "Send in 15 minutes");
  assert.equal(INVITE_WORDS.close, "Close");
  assert.equal(INVITE_WORDS.cancel, "Cancel");
  assert.equal(pendingLine("3:15 pm"), "Invite goes out at 3:15 pm.");
  assert.equal(INVITE_WORDS.exists, "She already has a ThyroWell account.");
  assert.equal(INVITE_WORDS.noEmail, "Add her email first.");
  assert.equal(INVITE_WORDS.cancelled, "Invite cancelled.");
  assert.equal(INVITE_WORDS.rowMismatch, "This row changed. Refresh and try again.");
  assert.equal(failedLine("row_moved"), "Invite failed: Row moved. Try again.");
});

test("each state has its line, in India's time", () => {
  // 09:45 UTC is 3:15 pm in India.
  assert.match(inviteLine(INVITE), /^Invite goes out at 3:15\s?pm\.$/i);
  assert.equal(inviteLine({ ...INVITE, status: "exists" }), "She already has a ThyroWell account.");
  assert.equal(inviteLine({ ...INVITE, status: "cancelled" }), "Invite cancelled.");
  assert.equal(inviteLine({ ...INVITE, status: "failed", reason: "no_email" }), "Add her email first.");
  assert.equal(inviteLine({ ...INVITE, status: "failed", reason: "refused_conflict" }), "Invite failed: her email or phone is on another ThyroWell account. Try again.");
  assert.equal(inviteLine({ ...INVITE, status: "failed", reason: "a code from a later version" }), `Invite failed: ${INVITE_REASONS.unexpected}. Try again.`);
  // 20:00 UTC on the 9th is the 10th in India.
  assert.match(inviteLine({ ...INVITE, status: "created", doneAt: Date.parse("2026-12-09T20:00:00.000Z") }), /^Her ThyroWell account was made 10 Dec\. /);
  // Every reason the sender can store has words.
  for (const reason of ["row_moved", "no_name", "unauthorized", "refused_invalid", "refused_conflict", "refused_owner_only", "refused", "gave_up", "busy", "timed_out", "unexpected"]) {
    assert.ok(INVITE_REASONS[reason], reason);
  }
});

test("after ThyroWell answers created, the desk never says a mail was sent", () => {
  const line = createdLine("9 Dec");
  assert.equal(line, "Her ThyroWell account was made 9 Dec. Her login link goes out from ThyroWell.");
  assert.doesNotMatch(line, /\bsent\b|\bemailed\b|\bmailed\b/i);
  assert.doesNotMatch(inviteLine({ ...INVITE, status: "created", doneAt: NOW }), /\bsent\b|\bemailed\b|\bmailed\b/i);
  assert.doesNotMatch(INVITE_WORDS.exists, /\bsent\b/i);
  // The store's word for it is ThyroWell's own word, not "sent".
  assert.doesNotMatch(code("lib/thyrowell-invite.ts"), /'sent'|"sent"/);
});

test("each refusal has its sentence, and an unknown one shows its number", () => {
  assert.equal(inviteErrorText("row_mismatch", 409), INVITE_WORDS.rowMismatch);
  assert.equal(inviteErrorText("no_email", 422), INVITE_WORDS.noEmail);
  assert.equal(inviteErrorText("owner_only", 403), INVITE_WORDS.ownerOnly);
  assert.equal(inviteErrorText("not_configured", 503), INVITE_WORDS.notSetUp);
  assert.equal(inviteErrorText("lead_not_found", 404), INVITE_WORDS.notFound);
  assert.equal(inviteErrorText("sheet_unavailable", 503), INVITE_WORDS.unavailable);
  assert.equal(inviteErrorText("not_found", 404), INVITE_WORDS.switchedOff);
  assert.equal(inviteErrorText(undefined, 500), "HTTP 500");
  assert.ok(isLiveInvite(INVITE) && isLiveInvite({ ...INVITE, status: "created" }) && isLiveInvite({ ...INVITE, status: "exists" }));
  assert.ok(!isLiveInvite({ ...INVITE, status: "cancelled" }) && !isLiveInvite({ ...INVITE, status: "failed" }) && !isLiveInvite(null));
  assert.ok(looksLikeEmail("lead@example.com") && !looksLikeEmail("lead@example") && !looksLikeEmail(""));
});

// ── Where the button lives ──────────────────────────────────────────────────

function facts(o: Partial<CardFacts> = {}): CardFacts {
  return {
    key: "p:9999900001", name: LEAD.name, phone: LEAD.phone, email: LEAD.email, stage: "new",
    reached: { new: { at: new Date(NOW - 3 * 24 * HOUR).toISOString(), inferred: false } },
    firstLeadAt: new Date(NOW - 3 * 24 * HOUR).toISOString(),
    booking: null, call: null, won: false, agreedButUnpaid: false, report: null, marks: {},
    inbox: { lastIn: 0, lastOut: 0, lastManualOut: 0, lastFailed: 0, lastReminder: 0 },
    action: null, queueIndex: -1, draft: null, payLink: null, templates: { followups: false, reminder: false }, paidAsk: null, badge: null,
    ...o,
  };
}

test("the button is on a card only when her programme sale is recorded: the same won fact the card uses", () => {
  const won = buildCard(facts({ won: true, stage: "won", reached: { won: { at: new Date(NOW - HOUR).toISOString(), inferred: false } } }), NOW);
  assert.equal(saleRecorded(won), true);
  assert.ok(won.steps.some((s) => s.key === SALE_STEP_KEY));
  // Not won: a new lead, and a woman being asked "Did she pay?".
  assert.equal(saleRecorded(buildCard(facts(), NOW)), false);
  const asked = buildCard(facts({ stage: "pitched", paidAsk: { row: 7, leadId: "dq_test_asked", phoneLast4: "0001", pitched: 20000, objection: "", daysSince: 1, dmPresent: "" } }), NOW);
  assert.equal(asked.primary?.kind, "paid");
  assert.equal(saleRecorded(asked), false, "the invite is not offered while the desk is still asking whether she paid");
});

test("the card: its own button outside Did she pay, and marking a sale never queues an invite", () => {
  const card = code("app/admin/JourneyCard.tsx");
  assert.match(card, /\{saleRecorded\(card\) && card\.phone \? \(\s*<ThyroWellInvite /);
  // PaidControl is the "Did she pay?" control: the invite is not inside it.
  const paid = card.slice(card.indexOf("export function PaidControl"), card.indexOf("function ActionView"));
  assert.ok(paid.length > 500, "PaidControl was found");
  assert.doesNotMatch(paid, /ThyroWell|thyrowell/);
  // The routes that record a sale know nothing of the invite.
  for (const f of ["app/api/admin/mark/route.ts", "app/api/admin/record-sale/route.ts", "lib/leads-mark.ts", "lib/record-only-sale.ts", "lib/old-sale.ts"]) {
    assert.doesNotMatch(src(f), /thyrowell/i, f);
  }
});

test("the card shows nothing unless the switch is on, and the test box only in owner mode", () => {
  const ui = code("app/admin/ThyroWellInvite.tsx");
  assert.match(ui, /if \(flag\?\.mode !== "on" \|\| phone\.length !== 10\) return null;/);
  assert.match(ui, /if \(flag\?\.mode !== "owner"\) return null;/);
  // 404 from the route (the switch is off) reads as "no flag": nothing renders.
  assert.match(ui, /if \(!r\.ok\) return null;/);
  // Switched on, not set up: the tap says so before anything is asked of the server.
  const press = ui.slice(ui.indexOf("const press = "), ui.indexOf("const queue = "));
  assert.ok(press.indexOf("if (!ready)") > 0 && press.indexOf("if (!ready)") < press.indexOf("call("), "the not-set-up check comes before any call");
  assert.match(press, /setNote\(INVITE_WORDS\.notSetUp\);\s*return;/);
  assert.match(code("app/admin/Today.tsx"), /<ThyroWellInviteTest t=\{t\} adminKey=\{adminKey\} nowMs=\{nowMs\} box=\{box\} \/>/);
});

// ── The routes ──────────────────────────────────────────────────────────────

test("the admin route checks the admin key in every method before anything else", () => {
  const admin = code("app/api/admin/thyrowell-invite/route.ts");
  const methods = [...admin.matchAll(/export async function (\w+)\(req: NextRequest\) \{\s*([^\n]+)/g)];
  assert.deepEqual(methods.map((m) => m[1]), ["GET", "POST", "DELETE"]);
  for (const m of methods) assert.equal(m[2].trim(), "if (!checkAdminKey(req)) return refused();", m[1]);
});

test("the send job is protected like the Meta retry job and rides its 15-minute trigger, second", () => {
  const cron = code("app/api/cron/thyrowell-invites/route.ts");
  assert.match(cron, /const isCron = !!cronSecret && auth === `Bearer \$\{cronSecret\}`;\s*if \(!isCron && !checkAdminKey\(req\)\) \{\s*return NextResponse\.json\(\{ error: "unauthorized" \}, \{ status: 401 \}\);/);
  assert.ok(cron.indexOf("status: 401") < cron.indexOf("runInvites("), "nothing runs before the check");
  assert.doesNotMatch(cron, /export async function (POST|PUT|PATCH|DELETE)/);
  assert.match(src("custom-worker.js"), /"\*\/15 \* \* \* \*": \["\/api\/cron\/meta-retry", "\/api\/cron\/thyrowell-invites"\],/);
  // No new trigger: the list in wrangler.jsonc is as it was.
  assert.match(src("wrangler.jsonc"), /"crons": \["30 2 \* \* \*", "\*\/5 \* \* \* \*", "\*\/15 \* \* \* \*", "7 \* \* \* \*"\]/);
});

test("nothing here sends to Meta or WhatsApp, and no event is added", () => {
  for (const f of [
    "lib/thyrowell-invite.ts",
    "lib/thyrowell-invite-sheet.ts",
    "lib/thyrowell-invite-words.ts",
    "app/api/admin/thyrowell-invite/route.ts",
    "app/api/cron/thyrowell-invites/route.ts",
    "app/admin/ThyroWellInvite.tsx",
  ]) {
    const text = code(f);
    assert.doesNotMatch(text, /server-tracking|meta-conversion|sendCAPI|sendToCAPI|fbq\(|dataLayer|graph\.facebook|from "@\/lib\/whatsapp"|from "\.\/whatsapp|wa-messages|sendTemplate/, f);
  }
});
