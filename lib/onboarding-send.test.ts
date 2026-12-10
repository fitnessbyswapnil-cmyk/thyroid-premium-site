/**
 * lib/onboarding-send.ts: the claim that keeps one onboarding letter from
 * going twice, and the checks on what the send route is given. The SQL runs
 * for real on node:sqlite behind a small D1 adapter, the way
 * lib/legal/acceptance.test.ts does it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CLAIM_TTL_MS,
  EMAIL_RE,
  MAX_STATUS_IDS,
  ONBOARDING_LETTERS_DDL,
  checkLetterSend,
  claimLetterSend,
  isSendableEmail,
  markLetterSent,
  parseLetterIds,
  readLetterStatus,
  releaseLetterClaim,
} from "./onboarding-send.ts";
import { hashKey } from "./journey-store.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

const NOW = Date.parse("2026-12-10T09:00:00Z");
const PHONE = "9000000001";
const OTHER_PHONE = "9000000002";
const LETTER = "ol_2026-12-10_a1";
const FILE = "FILEaaaaaaaaaaaa";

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
  const rows = () => sqlite.prepare("SELECT * FROM onboarding_letters ORDER BY letter_id").all().map(plain) as Record<string, unknown>[];
  return { db, sqlite, rows };
}

// ── The table ───────────────────────────────────────────────────────────────

test("the lazy DDL and migrations/0030 describe the same table", () => {
  const norm = (sql: string) =>
    sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").replace(/\s*;\s*/g, ";").replace(/;$/, "").trim();
  const file = read("migrations/0030_onboarding_letters.sql");
  assert.equal(norm(ONBOARDING_LETTERS_DDL), norm(file));
  assert.match(file, /Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote/);
  assert.doesNotMatch(file.replace(/--[^\n]*/g, ""), /\b(DROP|DELETE)\b/i);
  // Nothing about her but a hashed phone: no address, no name, no health data.
  assert.doesNotMatch(norm(file), /\b(email|name|phone10|phone TEXT|tsh|report)\b/i);
});

test("the address check is the same pattern the Apps Script enforces", () => {
  const gs = read("scripts/drive-bridge.gs");
  const declared = gs.match(/^var EMAIL_RE_ = (\/.+\/);$/m)?.[1];
  assert.ok(declared, "scripts/drive-bridge.gs no longer declares var EMAIL_RE_");
  assert.equal(declared, String(EMAIL_RE));
});

// ── The address ─────────────────────────────────────────────────────────────

test("exactly one plain address is sendable; a list, a display name or a header trick is not", () => {
  for (const ok of ["a@example.com", "first.last+tag@example.co.in", "A_B-c@sub.example.org"]) {
    assert.equal(isSendableEmail(ok), true, ok);
  }
  for (const no of [
    "", "a", "a@", "@example.com", "a@example", "a@@example.com",
    "a@example.com,b@example.com", "a@example.com;b@example.com", "a@example.com b@example.com",
    "Her <a@example.com>", "a@example.com\r\nBcc: b@example.com", "a@example.com\n", " a@example.com",
    "a@-example.com", `${"x".repeat(250)}@example.com`, null, undefined, 42, ["a@example.com"],
  ]) {
    assert.equal(isSendableEmail(no), false, JSON.stringify(no));
  }
});

// ── The route's body ────────────────────────────────────────────────────────

const body = (over: Record<string, unknown> = {}) => ({
  letterId: LETTER, phone: `+91 ${PHONE}`, fileId: FILE, to: "a@example.com",
  subject: "Your onboarding letter", textBody: "Hello", htmlBody: "<p>Hello</p>", name: "Coach", ...over,
});

test("a complete body is accepted and normalised", () => {
  const r = checkLetterSend(body({ to: "  a@example.com ", subject: "Line one\r\nline two", name: "Coach\n<x>" }));
  assert.ok(r.ok);
  assert.deepEqual(r.value, {
    letterId: LETTER, phone10: PHONE, fileId: FILE, to: "a@example.com", subject: "Line one line two",
    textBody: "Hello", htmlBody: "<p>Hello</p>", name: "Coach x", resend: false,
  });
  const again = checkLetterSend(body({ resend: true }));
  assert.ok(again.ok && again.value.resend === true);
  // Only a real true resends.
  const truthy = checkLetterSend(body({ resend: "yes" }));
  assert.ok(truthy.ok && truthy.value.resend === false);
});

test("each missing or bad field is named, with the fix", () => {
  const err = (over: Record<string, unknown>) => {
    const r = checkLetterSend(body(over));
    assert.ok(!r.ok, JSON.stringify(over));
    assert.ok(r.hint.length > 0);
    return r.error;
  };
  assert.equal(err({ letterId: "" }), "bad_letter");
  assert.equal(err({ letterId: "a b" }), "bad_letter");
  assert.equal(err({ phone: "12345" }), "need_phone");
  assert.equal(err({ fileId: "" }), "need_file");
  assert.equal(err({ fileId: "../../etc" }), "need_file");
  assert.equal(err({ to: "a@example.com, b@example.com" }), "bad_recipient");
  assert.equal(err({ subject: "  " }), "no_subject");
  assert.equal(err({ subject: "x".repeat(201) }), "too_long");
  assert.equal(err({ textBody: "", htmlBody: " " }), "no_body");
  assert.equal(err({ textBody: "x".repeat(20_001) }), "too_long");
  assert.equal(err({ htmlBody: "x".repeat(20_001) }), "too_long");
  assert.equal(err({ name: "x".repeat(81) }), "too_long");
  for (const garbage of [null, undefined, "x", 1, []]) assert.equal(checkLetterSend(garbage).ok, false);
});

test("the hints never repeat her address back", () => {
  const r = checkLetterSend(body({ to: "a@example.com;b@example.com" }));
  assert.ok(!r.ok);
  assert.doesNotMatch(r.hint, /example\.com/);
});

test("status ids: valid ones only, no repeats, capped", () => {
  assert.deepEqual(parseLetterIds("a, b,,a, bad id ,c"), ["a", "b", "c"]);
  assert.deepEqual(parseLetterIds(null), []);
  const many = Array.from({ length: MAX_STATUS_IDS + 20 }, (_, i) => `id${i}`).join(",");
  assert.equal(parseLetterIds(many).length, MAX_STATUS_IDS);
});

// ── The claim ───────────────────────────────────────────────────────────────

test("first press claims, a second press inside two minutes is in_flight", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite is not available");
  assert.deepEqual(await claimLetterSend(h.db, LETTER, PHONE, NOW, false), { ok: true });
  assert.deepEqual(await claimLetterSend(h.db, LETTER, PHONE, NOW + 1000, false), { ok: false, reason: "in_flight" });
  assert.deepEqual(await claimLetterSend(h.db, LETTER, PHONE, NOW + 1000, true), { ok: false, reason: "in_flight" });
  const [row] = h.rows();
  assert.equal(row.phone_key, await hashKey(`p:${PHONE}`));
  assert.equal(row.claimed_at, NOW);
  assert.equal(row.sent_at, null);
  assert.equal(row.send_count, 0);
});

test("a claim that died is taken over after two minutes", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite is not available");
  await claimLetterSend(h.db, LETTER, PHONE, NOW, false);
  assert.deepEqual(await claimLetterSend(h.db, LETTER, PHONE, NOW + CLAIM_TTL_MS - 1, false), { ok: false, reason: "in_flight" });
  assert.deepEqual(await claimLetterSend(h.db, LETTER, PHONE, NOW + CLAIM_TTL_MS, false), { ok: true });
  assert.equal(h.rows()[0].claimed_at, NOW + CLAIM_TTL_MS);
});

test("once sent, a plain press is already_sent with the time; resend sends again", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite is not available");
  await claimLetterSend(h.db, LETTER, PHONE, NOW, false);
  await markLetterSent(h.db, LETTER, { fileId: FILE, messageId: "MSG1", now: NOW + 5000 });
  let [row] = h.rows();
  assert.deepEqual(
    { sent_at: row.sent_at, claimed_at: row.claimed_at, drive_file_id: row.drive_file_id, gmail_message_id: row.gmail_message_id, send_count: row.send_count },
    { sent_at: NOW + 5000, claimed_at: null, drive_file_id: FILE, gmail_message_id: "MSG1", send_count: 1 },
  );

  assert.deepEqual(await claimLetterSend(h.db, LETTER, PHONE, NOW + 9000, false), { ok: false, reason: "already_sent", sentAt: NOW + 5000 });
  // Still already_sent hours later: the claim timeout never turns into a silent resend.
  assert.deepEqual(await claimLetterSend(h.db, LETTER, PHONE, NOW + 86_400_000, false), { ok: false, reason: "already_sent", sentAt: NOW + 5000 });

  assert.deepEqual(await claimLetterSend(h.db, LETTER, PHONE, NOW + 10_000, true), { ok: true });
  // A double click on Resend is still one email.
  assert.deepEqual(await claimLetterSend(h.db, LETTER, PHONE, NOW + 11_000, true), { ok: false, reason: "in_flight" });
  await markLetterSent(h.db, LETTER, { fileId: FILE, messageId: "MSG2", now: NOW + 12_000 });
  [row] = h.rows();
  assert.equal(row.send_count, 2);
  assert.equal(row.gmail_message_id, "MSG2");
  assert.equal(row.sent_at, NOW + 12_000);
});

test("a failed send releases the claim, so the next press can try at once", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite is not available");
  await claimLetterSend(h.db, LETTER, PHONE, NOW, false);
  await releaseLetterClaim(h.db, LETTER);
  assert.equal(h.rows()[0].claimed_at, null);
  assert.deepEqual(await claimLetterSend(h.db, LETTER, PHONE, NOW + 1000, false), { ok: true });
  // Releasing after a send keeps the send on record.
  await markLetterSent(h.db, LETTER, { fileId: FILE, messageId: "MSG1", now: NOW + 2000 });
  await claimLetterSend(h.db, LETTER, PHONE, NOW + 3000, true);
  await releaseLetterClaim(h.db, LETTER);
  const [row] = h.rows();
  assert.equal(row.sent_at, NOW + 2000);
  assert.equal(row.send_count, 1);
  assert.deepEqual(await claimLetterSend(h.db, LETTER, PHONE, NOW + 4000, false), { ok: false, reason: "already_sent", sentAt: NOW + 2000 });
});

test("a letter id on record for another phone is refused, and nothing changes", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite is not available");
  await claimLetterSend(h.db, LETTER, PHONE, NOW, false);
  await releaseLetterClaim(h.db, LETTER);
  assert.deepEqual(await claimLetterSend(h.db, LETTER, OTHER_PHONE, NOW + 1000, false), { ok: false, reason: "wrong_client" });
  assert.equal(h.rows()[0].claimed_at, null);
  assert.equal(h.rows()[0].phone_key, await hashKey(`p:${PHONE}`));
});

test("no raw phone or address ever reaches the table", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite is not available");
  await claimLetterSend(h.db, LETTER, `+91 ${PHONE}`, NOW, false);
  await markLetterSent(h.db, LETTER, { fileId: FILE, messageId: "MSG1", now: NOW });
  const dump = JSON.stringify(h.rows());
  assert.ok(!dump.includes(PHONE));
  assert.ok(!dump.includes("@"));
});

test("status: sent time and count for the letters on record, nothing for the rest", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite is not available");
  assert.deepEqual(await readLetterStatus(h.db, []), {});
  await claimLetterSend(h.db, "a", PHONE, NOW, false);
  await markLetterSent(h.db, "a", { fileId: FILE, messageId: "M", now: NOW + 1 });
  await claimLetterSend(h.db, "b", PHONE, NOW, false);
  assert.deepEqual(await readLetterStatus(h.db, ["a", "b", "c", "bad id"]), {
    a: { sentAt: NOW + 1, sendCount: 1 },
    b: { sentAt: null, sendCount: 0 },
  });
});

test("every function works on a database where the migration was never applied", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite is not available");
  assert.deepEqual(await readLetterStatus(h.db, ["x"]), {});
  await releaseLetterClaim(h.db, "x");
  await markLetterSent(h.db, "x", { fileId: FILE, messageId: "M", now: NOW });
  assert.deepEqual(h.rows(), []);
});
