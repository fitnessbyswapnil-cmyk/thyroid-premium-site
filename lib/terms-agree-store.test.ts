/**
 * lib/terms-agree-store.ts: her "I AGREE" in D1 (LEG-04). The SQL runs for
 * real on node:sqlite behind a small D1 adapter, the way
 * lib/legal/acceptance.test.ts does it. No network, no WhatsApp, no Meta.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { queueTermsAgree, readPrePaymentAccepted, recordTermsAgree, type TermsAgreeInput } from "./terms-agree-store.ts";
import { PRE_PAYMENT_SOURCE } from "./terms-agree.ts";
import { TERMS_ACCEPTANCES_DDL, recordAcceptance } from "./legal/acceptance.ts";
import { LEGAL_EFFECTIVE_DATES, LEGAL_VERSION } from "./legal/details.ts";
import { hashKey } from "./journey-store.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

// 14:32:05 in India is 09:02:05 UTC. Meta stamps whole seconds.
const AT = Date.parse("2026-12-10T09:02:05Z");
const PHONE = "9999900001";
const WA_ID = `91${PHONE}`;
const OTHER = "9999900002";
const OLDER = Object.keys(LEGAL_EFFECTIVE_DATES).find((v) => v !== LEGAL_VERSION) as string;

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
  const rows = () => sqlite.prepare("SELECT * FROM terms_acceptances ORDER BY id").all().map(plain) as Record<string, unknown>[];
  const createTable = () => {
    for (const sql of TERMS_ACCEPTANCES_DDL) sqlite.exec(sql);
  };
  return { db, sqlite, rows, createTable, deps: { db: async () => db }, queries: () => queries };
}

const broken: D1Database = {
  prepare() {
    throw new Error("D1 down");
  },
  async batch() {
    throw new Error("D1 down");
  },
};

// ── The row ─────────────────────────────────────────────────────────────────

test("her I AGREE is one row: pre_payment, the version in force, the IST time, her phone key and nothing else about her", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  assert.equal(await recordTermsAgree({ phone: WA_ID, at: AT }, h.deps), "recorded");
  const rows = h.rows();
  assert.equal(rows.length, 1);
  assert.deepEqual(
    { ...rows[0], id: undefined },
    {
      id: undefined,
      lead_id: null,
      phone_key: await hashKey(`p:${PHONE}`),
      terms_version: LEGAL_VERSION,
      terms_accepted: 1,
      lifestyle_ack: null,
      accepted_at: "2026-12-10T14:32:05+05:30",
      page_url: null,
      ip_address: null,
      source: PRE_PAYMENT_SOURCE,
      at: AT,
    },
  );
  assert.ok(!JSON.stringify(rows).includes(PHONE), "her number is never stored, only its hash");
});

test("the table is made on the first write, so the record works before any migration is applied", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  assert.equal(await recordTermsAgree({ phone: PHONE, at: AT }, h.deps), "recorded");
  assert.equal(h.rows().length, 1);
});

test("the same message delivered twice is one row; a later I AGREE is its own row", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  assert.equal(await recordTermsAgree({ phone: WA_ID, at: AT }, h.deps), "recorded");
  assert.equal(await recordTermsAgree({ phone: WA_ID, at: AT }, h.deps), "already");
  assert.equal(h.rows().length, 1);
  assert.equal(await recordTermsAgree({ phone: WA_ID, at: AT + 60_000 }, h.deps), "recorded");
  assert.equal(await recordTermsAgree({ phone: OTHER, at: AT }, h.deps), "recorded", "another woman in the same second is not a repeat");
  assert.equal(h.rows().length, 3);
});

test("nothing is recorded, and nothing throws: no number, no time, no database, a failing database", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  assert.equal(await recordTermsAgree({ phone: "12345", at: AT }, h.deps), "not_recorded");
  assert.equal(await recordTermsAgree({ phone: "", at: AT }, h.deps), "not_recorded");
  assert.equal(await recordTermsAgree({ phone: PHONE, at: Number.NaN }, h.deps), "not_recorded");
  assert.equal(await recordTermsAgree({ phone: PHONE, at: 0 }, h.deps), "not_recorded");
  assert.equal(h.queries(), 0, "none of those reached D1");
  assert.equal(await recordTermsAgree({ phone: PHONE, at: AT }, { db: async () => null }), "not_recorded");
  assert.equal(await recordTermsAgree({ phone: PHONE, at: AT }, { db: async () => broken }), "not_recorded");
  assert.equal(
    await recordTermsAgree({ phone: PHONE, at: AT }, { db: async () => { throw new Error("no binding"); } }),
    "not_recorded",
  );
  // Off Cloudflare (this test run) the default binding is null.
  assert.equal(await recordTermsAgree({ phone: PHONE, at: AT }), "not_recorded");
});

// ── The webhook's hand-over ─────────────────────────────────────────────────

test("queueTermsAgree does its work inside after(), with Meta's time on her message, and logs no number and no words", async () => {
  const after: (() => Promise<void>)[] = [];
  const got: TermsAgreeInput[] = [];
  const logs: string[] = [];
  queueTermsAgree(
    { phone: WA_ID, messageId: "wamid.AGREE", timestampS: String(AT / 1000) },
    {
      after: (w) => { after.push(w); },
      record: async (a) => { got.push(a); return "recorded"; },
      log: (l) => logs.push(l),
      error: (l) => logs.push(l),
    },
  );
  assert.equal(got.length, 0, "nothing runs before after()");
  assert.equal(after.length, 1);
  await after[0]();
  assert.deepEqual(got, [{ phone: WA_ID, at: AT }]);
  assert.deepEqual(logs, ["[wa-webhook] terms agree from ***0001 id=wamid.AGREE: recorded"]);
  assert.ok(!logs.join("\n").includes(PHONE));
});

test("queueTermsAgree swallows a throwing store, and falls back to now when Meta sent no time", async () => {
  const after: (() => Promise<void>)[] = [];
  const got: TermsAgreeInput[] = [];
  const logs: string[] = [];
  const io = {
    after: (w: () => Promise<void>) => { after.push(w); },
    log: (l: string) => logs.push(l),
    error: (l: string) => logs.push(l),
  };
  queueTermsAgree({ phone: WA_ID, messageId: "wamid.X" }, { ...io, record: async () => { throw new Error("D1 down"); } });
  await assert.doesNotReject(after[0]());
  assert.match(logs[0], /terms agree store threw \(swallowed\) for \*\*\*0001 id=wamid\.X: D1 down/);
  const before = Date.now();
  queueTermsAgree({ phone: WA_ID, messageId: "" }, { ...io, record: async (a) => { got.push(a); return "recorded"; } });
  await after[1]();
  assert.ok(got[0].at >= before && got[0].at <= Date.now());
  assert.match(logs[1], /id=\(none\): recorded/);
});

// ── Who has accepted ────────────────────────────────────────────────────────

test("readPrePaymentAccepted: her I AGREE for the current version counts, by her number in any form", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  await recordTermsAgree({ phone: WA_ID, at: AT }, h.deps);
  assert.deepEqual([...(await readPrePaymentAccepted([`+91 ${PHONE}`, OTHER, PHONE, "123"], h.deps))], [PHONE]);
});

test("readPrePaymentAccepted: an older version, another form's row and an unaccepted row do not count", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  h.createTable();
  const key = await hashKey(`p:${PHONE}`);
  const insert = (version: string, source: string, accepted: number) =>
    h.sqlite
      .prepare(
        `INSERT INTO terms_acceptances (lead_id, phone_key, terms_version, terms_accepted, accepted_at, source, at)
         VALUES (NULL, ?, ?, ?, '2026-12-10T14:32:05+05:30', ?, ?)`,
      )
      .run(key, version, accepted, source, AT);
  insert(OLDER, PRE_PAYMENT_SOURCE, 1);
  assert.equal((await readPrePaymentAccepted([PHONE], h.deps)).size, 0, "an acceptance of an older version");
  insert(LEGAL_VERSION, "decode_quiz", 1);
  insert(LEGAL_VERSION, "quiz", 1);
  assert.equal((await readPrePaymentAccepted([PHONE], h.deps)).size, 0, "a row from a form");
  // A form's acceptance written through recordAcceptance is not one either.
  await recordAcceptance(h.db, { phone: PHONE, source: "schedule_page", at: AT });
  assert.equal((await readPrePaymentAccepted([PHONE], h.deps)).size, 0);
  insert(LEGAL_VERSION, PRE_PAYMENT_SOURCE, 0);
  assert.equal((await readPrePaymentAccepted([PHONE], h.deps)).size, 0, "a row that is not an acceptance");
  insert(LEGAL_VERSION, PRE_PAYMENT_SOURCE, 1);
  assert.deepEqual([...(await readPrePaymentAccepted([PHONE], h.deps))], [PHONE], "and the real one does");
});

test("readPrePaymentAccepted: nobody to ask about means no D1 query at all", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  assert.equal((await readPrePaymentAccepted([], h.deps)).size, 0);
  assert.equal((await readPrePaymentAccepted(["", "123", "abc"], h.deps)).size, 0);
  assert.equal(h.queries(), 0);
});

test("readPrePaymentAccepted: a long list goes in chunks, and every woman is still answered", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  const many = Array.from({ length: 120 }, (_, i) => `99999${String(10000 + i)}`);
  await recordTermsAgree({ phone: many[0], at: AT }, h.deps);
  await recordTermsAgree({ phone: many[70], at: AT }, h.deps);
  await recordTermsAgree({ phone: many[119], at: AT }, h.deps);
  const before = h.queries();
  const got = await readPrePaymentAccepted(many, h.deps);
  assert.deepEqual([...got].sort(), [many[0], many[70], many[119]].sort());
  assert.equal(h.queries() - before, 3, "120 numbers are three statements of at most 50");
});

test("readPrePaymentAccepted never throws: no database, no table, a failing database all mean nobody", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  assert.equal((await readPrePaymentAccepted([PHONE], { db: async () => null })).size, 0);
  assert.equal((await readPrePaymentAccepted([PHONE], { db: async () => broken })).size, 0);
  assert.equal((await readPrePaymentAccepted([PHONE], h.deps)).size, 0, "the table does not exist yet");
  assert.equal((await readPrePaymentAccepted([PHONE])).size, 0, "off Cloudflare the default binding is null");
});

// ── What this file may touch ────────────────────────────────────────────────

test("the store touches no Meta or WhatsApp sender, never edits a row, and never types the version", () => {
  const file = src("lib/terms-agree-store.ts");
  const imports = file.split("\n").filter((l) => /^(import|export)\b.*\bfrom\b/.test(l)).join("\n");
  assert.doesNotMatch(imports, /server-tracking|meta|whatsapp|wa-|google|lead-sheet|leads-header/i);
  assert.match(imports, /import \{ LEGAL_VERSION \} from "\.\/legal\/details\.ts";/);
  assert.doesNotMatch(file, /\bUPDATE\s+terms_acceptances|\bDELETE\s+FROM\s+terms_acceptances/i);
  assert.doesNotMatch(file, /["']1\.\d["']/, "the Terms version is never typed here");
  assert.doesNotMatch(file, /sendWhatsApp|sendCAPIEvent|fetch\(/);
});
