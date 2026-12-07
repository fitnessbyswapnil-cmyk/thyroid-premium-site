/**
 * lib/wa-flow-state.ts: the report question's state, the once-only claims
 * (ack, nudge, story) and the outgoing message → booking map, on the real SQL
 * against node:sqlite. Fake identities only. Run: `npm test`
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";
import {
  REPORT_ACK_GAP_MS,
  STORY_WINDOW_MS,
  WA_FLOW_DDL,
  claimReportAck,
  claimReportNudge,
  claimStory,
  lookupMessage,
  markReportAsked,
  markReportReceived,
  phone10Of,
  phoneKeyOf,
  readFlowState,
  readFlowStates,
  recordMessage,
  recordReportAnswer,
} from "./wa-flow-state.ts";
import { hashKey } from "./journey-store.ts";

const src = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const NOW = Date.parse("2026-12-07T10:00:00Z");
const HOUR = 60 * 60 * 1000;
const PHONE = "9999900001";
const OTHER = "9999900002";

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb(opts: { migrate?: boolean } = {}) {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  if (opts.migrate !== false) sqlite.exec(src("migrations/0014_wa_flow_state.sql"));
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
    } as D1PreparedStatement;
    return stmt;
  };
  const db = {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      return Promise.all(statements.map((s) => s.all<T>()));
    },
  } as unknown as D1Database;
  return { db, sqlite };
}

test("the lazy DDL and migrations/0014 describe the same tables", () => {
  const norm = (sql: string) =>
    sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").replace(/\s*;\s*/g, ";").replace(/;$/, "").trim();
  assert.equal(norm(WA_FLOW_DDL.join(";")), norm(src("migrations/0014_wa_flow_state.sql")));
  assert.match(src("migrations/0014_wa_flow_state.sql"), /Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote/);
});

test("the phone key is drive_files' key: hashKey('p:<10 digits>'), whatever the format", async () => {
  const want = await hashKey(`p:${PHONE}`);
  assert.equal(await phoneKeyOf(PHONE), want);
  assert.equal(await phoneKeyOf(`+91 ${PHONE}`), want);
  assert.equal(await phoneKeyOf(`91${PHONE}`), want);
  assert.equal(await phoneKeyOf("12345"), "");
  assert.equal(phone10Of("+91-99999-00001"), PHONE);
});

test("no ledger: reads are empty or null, claims are unclaimed, nothing throws", async () => {
  assert.equal(await readFlowState(null, PHONE), null);
  assert.equal(await readFlowStates(null, [PHONE]), null);
  assert.equal(await markReportAsked(null, PHONE, NOW), "unclaimed");
  assert.equal(await recordReportAnswer(null, PHONE, "yes", NOW), "unclaimed");
  assert.equal(await claimReportAck(null, PHONE, NOW), "unclaimed");
  assert.equal(await claimReportNudge(null, PHONE, NOW), "unclaimed");
  assert.equal(await claimStory(null, PHONE, NOW), "unclaimed");
  assert.equal(await recordMessage(null, { messageId: "wamid.1", uid: "u", kind: "confirm", startMs: 1, at: NOW }), false);
  assert.equal(await lookupMessage(null, "wamid.1"), null);
});

test("works before the migration is applied (lazy DDL)", async (t) => {
  const o = await openDb({ migrate: false });
  if (!o) return t.skip("node:sqlite unavailable");
  assert.equal(await markReportAsked(o.db, PHONE, NOW), "won");
  assert.equal((await readFlowState(o.db, PHONE))?.reportAskedAt, NOW);
});

test("asked and received stamp once; the answer keeps the latest change", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.equal(await markReportAsked(o.db, PHONE, NOW), "won");
  assert.equal(await markReportAsked(o.db, PHONE, NOW + HOUR), "taken");

  assert.equal(await recordReportAnswer(o.db, PHONE, "no", NOW + HOUR), "won");
  assert.equal(await recordReportAnswer(o.db, PHONE, "no", NOW + 2 * HOUR), "taken", "a double tap changes nothing");
  assert.equal(await recordReportAnswer(o.db, PHONE, "yes", NOW + 3 * HOUR), "won", "she changed her mind");
  assert.equal(await recordReportAnswer(o.db, PHONE, "maybe" as never, NOW), "unclaimed");

  assert.equal(await markReportReceived(o.db, PHONE, NOW + 4 * HOUR), "won");
  assert.equal(await markReportReceived(o.db, PHONE, NOW + 5 * HOUR), "taken");

  const s = await readFlowState(o.db, PHONE);
  assert.equal(s?.reportAnswer, "yes");
  assert.equal(s?.reportAskedAt, NOW);
  assert.equal(s?.reportAnsweredAt, NOW + 3 * HOUR);
  assert.equal(s?.reportReceivedAt, NOW + 4 * HOUR);
  assert.equal(await readFlowState(o.db, OTHER), null);

  const stored = JSON.stringify(o.sqlite.prepare("SELECT * FROM wa_flow_state").all());
  assert.ok(!stored.includes(PHONE), "no raw phone stored");
});

test("the thank-you goes at most once a day", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.equal(await claimReportAck(o.db, PHONE, NOW), "won");
  assert.equal(await claimReportAck(o.db, PHONE, NOW + HOUR), "taken");
  assert.equal(await claimReportAck(o.db, PHONE, NOW + REPORT_ACK_GAP_MS - 1), "taken");
  assert.equal(await claimReportAck(o.db, PHONE, NOW + REPORT_ACK_GAP_MS), "won");
});

test("the free reminder: once, only after yes/old, never once a report arrived", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.equal(await claimReportNudge(o.db, PHONE, NOW), "taken", "no answer yet");
  await recordReportAnswer(o.db, PHONE, "no", NOW);
  assert.equal(await claimReportNudge(o.db, PHONE, NOW), "taken", "she said no");
  await recordReportAnswer(o.db, PHONE, "old", NOW);
  assert.equal(await claimReportNudge(o.db, PHONE, NOW + HOUR), "won");
  assert.equal(await claimReportNudge(o.db, PHONE, NOW + 2 * HOUR), "taken", "only one");

  await recordReportAnswer(o.db, OTHER, "yes", NOW);
  await markReportReceived(o.db, OTHER, NOW + HOUR);
  assert.equal(await claimReportNudge(o.db, OTHER, NOW + 2 * HOUR), "taken", "her report is in");
  assert.equal((await readFlowState(o.db, PHONE))?.reportNudgedAt, NOW + HOUR);
});

test("the story goes once across a reschedule chain, again only after the window", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.equal(await claimStory(o.db, PHONE, NOW), "won");
  assert.equal(await claimStory(o.db, PHONE, NOW + 48 * HOUR), "taken");
  assert.equal(await claimStory(o.db, PHONE, NOW + STORY_WINDOW_MS), "won");
});

test("one bulk read returns every stored phone, keyed by 10 digits", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  await recordReportAnswer(o.db, PHONE, "yes", NOW);
  await recordReportAnswer(o.db, OTHER, "no", NOW);
  const m = await readFlowStates(o.db, [`+91${PHONE}`, OTHER, "9999900003"]);
  assert.ok(m);
  assert.equal(m.size, 2);
  assert.equal(m.get(PHONE)?.reportAnswer, "yes");
  assert.equal(m.get(OTHER)?.reportAnswer, "no");
  assert.deepEqual(await readFlowStates(o.db, []), new Map());
});

test("the message map: a tapped message id resolves to its booking and slot", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const slot = Date.parse("2026-12-09T12:30:00Z");
  assert.equal(await recordMessage(o.db, { messageId: "wamid.A", uid: "uid_1", kind: "confirm", startMs: slot, at: NOW }), true);
  assert.equal(await recordMessage(o.db, { messageId: "wamid.B", uid: "uid_2", kind: "rescheduled", startMs: null, at: NOW }), true);
  assert.deepEqual(await lookupMessage(o.db, "wamid.A"), { messageId: "wamid.A", uid: "uid_1", kind: "confirm", startMs: slot, at: NOW });
  assert.equal((await lookupMessage(o.db, "wamid.B"))?.startMs, null);
  assert.equal(await lookupMessage(o.db, "wamid.none"), null);
  assert.equal(await recordMessage(o.db, { messageId: "", uid: "uid_1", kind: "confirm", startMs: slot, at: NOW }), false);
});

test("a stamp is given back only by the call that wrote it", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const { releaseReportAsked, releaseStoryStamp } = await import("./wa-flow-state.ts");
  assert.equal(await markReportAsked(o.db, PHONE, NOW), "won");
  assert.equal(await releaseReportAsked(o.db, PHONE, NOW + 1), false, "another call's stamp stays");
  assert.equal(await releaseReportAsked(o.db, PHONE, NOW), true);
  assert.equal(await markReportAsked(o.db, PHONE, NOW + HOUR), "won", "asked again on her next tap");

  assert.equal(await claimStory(o.db, PHONE, NOW), "won");
  assert.equal(await releaseStoryStamp(o.db, PHONE, NOW), true);
  assert.equal(await claimStory(o.db, PHONE, NOW + HOUR), "won");
  assert.equal(await releaseStoryStamp(null, PHONE, NOW), false);
});
