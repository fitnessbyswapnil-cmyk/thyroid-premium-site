/**
 * lib/legal/acceptance.ts: the record that she accepted the Terms of Service
 * and the No-Refund Policy (developer instructions §6, 6-Dec-2026). It was
 * written by /api/quiz-lead until QZ-04; the quiz shows no Terms, so it now
 * records her tick at the gate instead (lib/consent.ts) and this record waits
 * for the step where the Terms are shown. The last test here holds that.
 *
 * The SQL runs for real on node:sqlite behind a small D1 adapter, the way
 * lib/booking-hints.test.ts does it. The tests below are the ways the record
 * could be wrong (wrong version, UTC time, a page with her lead id in it),
 * could leak (a raw phone in D1, a forged IP), could cost her the lead (a
 * throw), or could quietly stop being written (the wiring moving).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  TERMS_ACCEPTANCES_DDL,
  acceptanceRow,
  cleanPageUrl,
  cleanSource,
  istTimestamp,
  recordAcceptance,
} from "./acceptance.ts";
import { LEGAL_VERSION } from "./details.ts";
import { hashKey } from "../journey-store.ts";
import type { D1Database, D1PreparedStatement } from "../ledger.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", "..", p), "utf8");

// 14:32:05 in India is 09:02:05 UTC.
const NOW = Date.parse("2026-12-10T09:02:05.481Z");
const LEAD = "dq_1796220933529_ixdcsg";
const PHONE = "9876543210";
const PAGE = "https://www.swapnilumbarkarfitness.in/decode/quiz";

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
        if (/^\s*(CREATE|DELETE|INSERT|UPDATE)/i.test(sql)) {
          sqlite.prepare(sql).run(...args);
          return { results: [] as T[] };
        }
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
  const rows = () => sqlite.prepare("SELECT * FROM terms_acceptances ORDER BY id").all().map(plain) as Record<string, unknown>[];
  return { db, sqlite, rows };
}

// ── The fields ───────────────────────────────────────────────────────────────

test("accepted_at is the time in India with a +05:30 offset, to the second", () => {
  assert.equal(istTimestamp(NOW), "2026-12-10T14:32:05+05:30");
  // After 18:30 UTC it is already the next day in India.
  assert.equal(istTimestamp(Date.parse("2026-12-10T20:00:00Z")), "2026-12-11T01:30:00+05:30");
  assert.match(istTimestamp(Date.now()), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+05:30$/);
  // It names the same instant it was given.
  assert.equal(Date.parse(istTimestamp(NOW)), Math.floor(NOW / 1000) * 1000);
});

test("page_url keeps the page and drops the query string, where her lead id and click id travel", () => {
  assert.equal(cleanPageUrl(`${PAGE}?leadId=${LEAD}&fbclid=IwAR3x#gate`), PAGE);
  assert.equal(cleanPageUrl("https://www.swapnilumbarkarfitness.in/decode"), "https://www.swapnilumbarkarfitness.in/decode");
  assert.equal(cleanPageUrl("http://localhost:3000/decode/quiz?x=1"), "http://localhost:3000/decode/quiz");
  for (const bad of ["", "   ", null, undefined, "not a url", "javascript:alert(1)", "data:text/html,hi", "=HYPERLINK(\"x\")"]) {
    assert.equal(cleanPageUrl(bad), null, `refused: ${String(bad)}`);
  }
  assert.equal(cleanPageUrl(`https://a.example/${"x".repeat(400)}`), null, "an absurdly long page is not kept");
});

test("source is kept only as a plain slug", () => {
  assert.equal(cleanSource("decode_quiz"), "decode_quiz");
  assert.equal(cleanSource("schedule_page"), "schedule_page");
  assert.equal(cleanSource(""), null);
  assert.equal(cleanSource("=cmd()"), null);
  assert.equal(cleanSource("x".repeat(41)), null);
});

test("the row: version 1.1 from lib/legal/details, accepted, IST time, page, IP", async () => {
  const row = await acceptanceRow({ leadId: LEAD, phone: PHONE, source: "decode_quiz", pageUrl: `${PAGE}?leadId=${LEAD}`, ip: "203.0.113.7", at: NOW });
  assert.deepEqual(row, {
    lead_id: LEAD,
    phone_key: await hashKey(`p:${PHONE}`),
    terms_version: LEGAL_VERSION,
    terms_accepted: 1,
    lifestyle_ack: null,
    accepted_at: "2026-12-10T14:32:05+05:30",
    page_url: PAGE,
    ip_address: "203.0.113.7",
    source: "decode_quiz",
    at: NOW,
  });
  // "1.0" until WP-A11: an acceptance written from now on is of version 1.1,
  // and the row says so because it reads LEGAL_VERSION, never a typed string.
  assert.equal(LEGAL_VERSION, "1.1");
  assert.equal(row?.terms_version, "1.1");
  assert.match(src("lib/legal/acceptance.ts"), /terms_version: LEGAL_VERSION,/);
});

test("her phone key is the ledger's key for her last 10 digits, whatever the formatting", async () => {
  const want = await hashKey(`p:${PHONE}`);
  for (const phone of [PHONE, "+91 98765 43210", "91-9876543210", "098765 43210"]) {
    assert.equal((await acceptanceRow({ phone, at: NOW }))?.phone_key, want, phone);
  }
  assert.equal((await acceptanceRow({ leadId: LEAD, phone: "12345", at: NOW }))?.phone_key, null, "too short: no key");
});

test("a lead id is kept only in the shape the funnel mints, so it can never carry a phone number", async () => {
  assert.equal((await acceptanceRow({ leadId: "sched_1796220933529_ab12", phone: PHONE, at: NOW }))?.lead_id, "sched_1796220933529_ab12");
  for (const leadId of [PHONE, "dq_9876543210", "lead-1", "=1+1", ""]) {
    assert.equal((await acceptanceRow({ leadId, phone: PHONE, at: NOW }))?.lead_id, null, leadId);
  }
});

test("a submission that names nobody gets no record", async () => {
  assert.equal(await acceptanceRow({ at: NOW }), null);
  assert.equal(await acceptanceRow({ leadId: "nope", phone: "123", at: NOW }), null);
});

test("only a real IP address is kept; missing headers leave the field empty, not the record", async () => {
  const row = await acceptanceRow({ leadId: LEAD, ip: "2001:db8::1", at: NOW });
  assert.equal(row?.ip_address, "2001:db8::1");
  for (const ip of ["999.1.1.1", "1.2.3.4, 5.6.7.8", "<script>", ""]) {
    assert.equal((await acceptanceRow({ leadId: LEAD, ip, at: NOW }))?.ip_address, null, ip);
  }
  const bare = await acceptanceRow({ leadId: LEAD, at: NOW });
  assert.equal(bare?.ip_address, null);
  assert.equal(bare?.page_url, null);
  assert.equal(bare?.terms_accepted, 1);
});

test("lifestyle_ack is NULL unless a payment form passes it", async () => {
  assert.equal((await acceptanceRow({ leadId: LEAD, at: NOW }))?.lifestyle_ack, null);
  assert.equal((await acceptanceRow({ leadId: LEAD, lifestyleAck: true, at: NOW }))?.lifestyle_ack, 1);
  assert.equal((await acceptanceRow({ leadId: LEAD, lifestyleAck: false, at: NOW }))?.lifestyle_ack, 0);
});

// ── Stored in D1 ─────────────────────────────────────────────────────────────

test("a submission is stored, with the table created on first use (no migration needed)", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  assert.equal(
    await recordAcceptance(h.db, { leadId: LEAD, phone: PHONE, source: "decode_quiz", pageUrl: PAGE, ip: "203.0.113.7", at: NOW }),
    true,
  );
  const [r] = h.rows();
  assert.equal(r.lead_id, LEAD);
  assert.equal(r.terms_version, "1.1");
  assert.equal(r.terms_accepted, 1);
  assert.equal(r.lifestyle_ack, null);
  assert.equal(r.accepted_at, "2026-12-10T14:32:05+05:30");
  assert.equal(r.page_url, PAGE);
  assert.equal(r.ip_address, "203.0.113.7");
  assert.equal(r.source, "decode_quiz");
  assert.equal(r.at, NOW);
});

test("every submission is its own row: a resubmission never overwrites the first acceptance", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  await recordAcceptance(h.db, { leadId: LEAD, phone: PHONE, pageUrl: PAGE, ip: "203.0.113.7", at: NOW });
  await recordAcceptance(h.db, { leadId: LEAD, phone: PHONE, pageUrl: PAGE, at: NOW + 60_000 });
  const rows = h.rows();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].ip_address, "203.0.113.7", "the first record is untouched");
  assert.equal(rows[1].ip_address, null);
});

test("a row written under version 1.0 keeps saying 1.0 after the current version moved to 1.1", async (t) => {
  // WP-A11. Clients are bound by the version they accepted, and the record
  // is what proves which one that was. Rows are only ever added: nothing
  // here rewrites an earlier row's version when LEGAL_VERSION changes.
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  for (const sql of TERMS_ACCEPTANCES_DDL) h.sqlite.exec(sql);
  h.sqlite
    .prepare(
      `INSERT INTO terms_acceptances (lead_id, phone_key, terms_version, terms_accepted, accepted_at, page_url, at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(LEAD, await hashKey(`p:${PHONE}`), "1.0", 1, "2026-12-07T10:00:00+05:30", PAGE, NOW - 3 * 86_400_000);
  assert.equal(await recordAcceptance(h.db, { leadId: LEAD, phone: PHONE, pageUrl: PAGE, at: NOW }), true);
  const rows = h.rows();
  assert.deepEqual(rows.map((r) => r.terms_version), ["1.0", "1.1"], "the old row is untouched; the new one names the new version");
  assert.equal(rows[0].accepted_at, "2026-12-07T10:00:00+05:30");
  // And no statement in the module can change a stored row.
  assert.doesNotMatch(src("lib/legal/acceptance.ts"), /\bUPDATE\s+terms_acceptances|\bDELETE\s+FROM\s+terms_acceptances/i);
});

test("D1 never holds her raw phone number", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  await recordAcceptance(h.db, { leadId: LEAD, phone: `+91 ${PHONE}`, pageUrl: `${PAGE}?phone=${PHONE}`, ip: "203.0.113.7", at: NOW });
  const stored = JSON.stringify(h.rows());
  assert.doesNotMatch(stored, new RegExp(PHONE));
});

test("never throws and never blocks: no ledger, a failing ledger, an unnamed submission", async () => {
  assert.equal(await recordAcceptance(null, { leadId: LEAD, at: NOW }), false);
  const broken: D1Database = {
    prepare() {
      throw new Error("D1 is down");
    },
    async batch() {
      throw new Error("D1 is down");
    },
  };
  assert.equal(await recordAcceptance(broken, { leadId: LEAD, phone: PHONE, at: NOW }), false);
  let touched = false;
  const watched: D1Database = {
    prepare() {
      touched = true;
      throw new Error("should not be reached");
    },
    async batch() {
      touched = true;
      return [];
    },
  };
  assert.equal(await recordAcceptance(watched, { at: NOW }), false);
  assert.equal(touched, false, "nothing is written for a submission that names nobody");
});

// ── Schema record ────────────────────────────────────────────────────────────

test("the lazy DDL and migrations/0013 describe the same table", () => {
  const norm = (s: string) =>
    s.replace(/--.*$/gm, "").replace(/\s+/g, " ").replace(/\s*([(),;])\s*/g, "$1").trim().replace(/;$/, "");
  assert.equal(norm(TERMS_ACCEPTANCES_DDL.join(";")), norm(src("migrations/0013_terms_acceptances.sql")));
  assert.match(src("migrations/0013_terms_acceptances.sql"), /Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote/);
});

// ── Wiring: the quiz records her tick at the gate, never a Terms acceptance ──
//
// Until QZ-04 this test pinned the opposite: /api/quiz-lead wrote one
// terms_acceptances row for every saved quiz lead. The quiz shows her no
// Terms, so that row said something that had not happened. The quiz now
// records the one box she does tick (lib/consent.ts, kind "quiz_gate"); a
// Terms acceptance belongs to the step where the Terms are shown. The rows
// already in terms_acceptances are left as they are.

test("the quiz records a quiz_gate consent in after(), once the lead row is saved, and never a Terms acceptance", () => {
  const ROUTE = src("app/api/quiz-lead/route.ts");
  assert.doesNotMatch(ROUTE, /recordAcceptance|acceptanceRow|legal\/acceptance|terms_acceptances/, "no Terms acceptance from the quiz");
  assert.match(ROUTE, /import \{ consentRow, recordConsent \} from "@\/lib\/consent";/);
  const call = ROUTE.indexOf("await recordConsent(");
  assert.ok(call > 0, "recordConsent is called");
  assert.equal(ROUTE.split("recordConsent(").length - 1, 1, "called once");
  // Post-response work goes through after(), never a bare promise.
  const wrapper = ROUTE.lastIndexOf("after(async () => {", call);
  assert.ok(wrapper > 0 && call - wrapper < 200, "the call sits directly inside after()");
  // Only a real `true` from the post is a tick; anything else records nothing
  // and still saves the lead.
  const guard = ROUTE.lastIndexOf("if (payload.consent === true) {", wrapper);
  assert.ok(guard > 0 && wrapper - guard < 80, "after() is entered only for a real true");
  assert.doesNotMatch(ROUTE, /if \(!payload\.consent\)|payload\.consent !== true/, "a post without the tick is not refused");
  // After the sheet write: a lead that was not saved leaves no record.
  assert.ok(ROUTE.indexOf('"sheet_write_failed"') < guard, "recorded only after the row is saved");
  // Inside neither bot-check fence, the Meta one (sendToMeta, above the sheet
  // write) nor the WhatsApp one: an unverified lead is still a saved row.
  const fences = [...ROUTE.matchAll(/if \(str\(payload\.phone\) && !unverified\) \{/g)].map((m) => {
    let end = m.index + m[0].length;
    for (let depth = 1; depth > 0; end++) {
      assert.ok(end < ROUTE.length, "the fence is closed");
      if (ROUTE[end] === "{") depth++;
      else if (ROUTE[end] === "}") depth--;
    }
    return { start: m.index, end, code: ROUTE.slice(m.index, end) };
  });
  assert.equal(fences.length, 2, "one fence for Meta, one for WhatsApp");
  assert.match(fences[0].code, /sendCAPIEvent\("QuizComplete"[\s\S]*sendCAPIEvent\("Lead"/);
  assert.match(fences[1].code, /sendQuizResult\(/);
  for (const f of fences) assert.ok(call < f.start || call > f.end, "outside the fence");
  // The request header is read before the response, never inside after().
  const body = ROUTE.indexOf("await req.json()");
  const referer = ROUTE.indexOf('req.headers.get("referer")');
  assert.ok(referer > 0 && referer < body, "the Referer is read at the top of POST");
  const record = ROUTE.slice(wrapper, ROUTE.indexOf("});", call));
  assert.match(record, /kind: "quiz_gate",\s*granted: true,/);
  // The version her page showed is checked against the one in force
  // (lib/consent.test.ts); a post that names none stores nothing.
  assert.match(record, /wordingVersion: payload\.consentVersion \?\? null,/);
  assert.match(record, /phone: str\(payload\.phone\),\s*now: submittedAt,\s*pageUrl: submittedFrom,/);
  assert.doesNotMatch(record, /\breq\b/, "nothing inside after() touches the request");
});

test("the record touches no Meta or WhatsApp sender", () => {
  const imports = src("lib/legal/acceptance.ts").split("\n").filter((l) => /^import\b/.test(l)).join("\n");
  assert.match(imports, /from "\.\/details\.ts"/);
  assert.doesNotMatch(imports, /server-tracking|meta|whatsapp|wa-|google|lead-sheet|leads-header/i);
});
