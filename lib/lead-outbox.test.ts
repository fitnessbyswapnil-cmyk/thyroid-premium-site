/**
 * A quiz submission is stored in D1 before the Leads sheet is tried, and a
 * timed run writes the ones the sheet could not take (SEC-06):
 * lib/lead-outbox.ts, lib/lead-outbox-run.ts, lib/quiz-lead-row.ts, with the
 * browser's post rules (lib/bot-check-post.ts) and the 60-second reuse of the
 * /api/lead-status read (lib/timed-cache.ts).
 *
 * The SQL runs for real on node:sqlite behind a small D1 adapter, the way
 * lib/booking-hints.test.ts does it. The sheet is an in-memory grid that
 * records every call. No network: nothing here reaches Google, Meta, WhatsApp
 * or Cal.com. Made-up identities and placeholder answers only.
 * Run: `npm test`
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";
import { colLetter, type SheetsClient } from "./lead-sheet.ts";
import { THYROID_SCORE_HEADER, BLOCKERS_HEADER } from "./leads-header.ts";
import { BUDGET_DISCUSS, BUDGET_ONE_PAYMENT } from "./budget-answers.ts";
import { DECIDES_ALONE, PARTNER_ON_CALL_HEADER } from "./decode-commitment.ts";
import { GATE_OUTCOME_HEADER } from "./decode-gate.ts";
import { QUIZ_TIER_HEADER } from "./lead-scoring.ts";
import { WELCOME_HEADER, WELCOME_DUE } from "./welcome-plan.ts";
import { BOT_CHECK_HEADER, UNVERIFIED } from "./turnstile.ts";
import { FBC_HEADER, FBP_HEADER, pickClickIds } from "./click-ids.ts";
import { fbcFirstSeen, wholeClickId } from "./fbc.ts";
import { quizLeadAnswer } from "./quiz-lead-answer.ts";
import {
  LEAD_ROW_ATTRIBUTION_FIELDS,
  LEAD_ROW_NUMBER_FIELDS,
  LEAD_ROW_TEXT_FIELDS,
  leadRowPayload,
  writeQuizLeadRow,
} from "./quiz-lead-row.ts";
import {
  LEAD_OUTBOX_DDL,
  OUTBOX_BATCH,
  OUTBOX_DEAD_AFTER_MS,
  OUTBOX_LEASE_MS,
  OUTBOX_MIN_AGE_MS,
  OUTBOX_PAYLOAD_MAX_AGE_MS,
  errorLabel,
  leadOutboxCounts,
  leadOutboxLine,
  markLeadWritten,
  outboxWelcomeOn,
  parkLead,
  parseStoredLead,
  queuedReply,
  saveQuizLead,
  type StoredLead,
} from "./lead-outbox.ts";
import { OUTBOX_CALLS_PER_ROW, runLeadOutbox } from "./lead-outbox-run.ts";
import { COUNT_LEAD_ON_SERVER_ERROR, POST_RETRY_WAITS_MS, leadCountedFrom, postJsonWithBotCheck } from "./bot-check-post.ts";
import { timedCache } from "./timed-cache.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

const NOW = Date.parse("2026-12-09T06:00:00.000Z");
const AT = new Date(NOW).toISOString();
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const LEAD = "dq_1796800000000_test01";
const SHEET_NAME = "Leads";

// ── D1 on node:sqlite ────────────────────────────────────────────────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

type OutboxRecord = {
  id: string; lead_id: string; payload_json: string | null; status: string; attempts: number;
  last_error: string | null; received_at: number; done_at: number | null; locked_until: number | null;
};

async function openDb() {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  const statements: string[] = [];
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        args = values;
        return stmt;
      },
      async first<T>() {
        statements.push(sql);
        return plain(sqlite.prepare(sql).get(...args)) as T | null;
      },
      async all<T>() {
        statements.push(sql);
        if (/^\s*(CREATE|DELETE|INSERT|UPDATE)/i.test(sql)) {
          sqlite.prepare(sql).run(...args);
          return { results: [] as T[] };
        }
        return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] };
      },
      async run() {
        statements.push(sql);
        return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
      },
    };
    return stmt;
  };
  const db: D1Database = {
    prepare,
    async batch<T>(list: D1PreparedStatement[]) {
      const out: { results: T[] }[] = [];
      for (const s of list) out.push(await s.all<T>());
      return out;
    },
  };
  const hasTable = () => !!sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'lead_outbox'").get();
  const rows = (): OutboxRecord[] =>
    hasTable() ? (sqlite.prepare("SELECT * FROM lead_outbox ORDER BY received_at, id").all().map(plain) as OutboxRecord[]) : [];
  return { db, sqlite, rows, hasTable, statements };
}

/** A database that answers nothing: every statement fails. */
const brokenDb = (): D1Database => {
  const fail = async (): Promise<never> => {
    throw new Error("D1 is not answering");
  };
  const stmt: D1PreparedStatement = { bind: () => stmt, first: fail, all: fail, run: fail };
  return { prepare: () => stmt, batch: fail };
};

// ── The Leads tab, in memory ────────────────────────────────────────────────

// Deliberately NOT in the order the writer's fallback positions assume, so a
// value that lands in the right column got there by header name.
const HEADER = [
  "Timestamp", "Lead ID", "Phone", "Name", "Email", "Status", "City", "Age", "Thyroid Condition", "Weight Struggles",
  "Main Goal", "Goal", "UTM Source", "UTM Medium", "UTM Campaign", "UTM Content", "UTM Term", "FBclid", "Visitor ID",
  "Lead Tier", "Biggest Challenge", "Diagnosis", "On Medication", "Struggle Duration", "Tried Before", "Amount Spent",
  "Commitment (1-10)", "Timing", "Lead Score", "Budget", "Decision Maker", THYROID_SCORE_HEADER, BLOCKERS_HEADER,
  BOT_CHECK_HEADER, PARTNER_ON_CALL_HEADER, QUIZ_TIER_HEADER, GATE_OUTCOME_HEADER, WELCOME_HEADER, "Profession",
];
/** The same sheet once the owner has added the two click-id headers at the right-hand end. */
const HEADER_WITH_CLICK_IDS = [...HEADER, FBC_HEADER, FBP_HEADER];
const col = (name: string, header: string[] = HEADER) => {
  const i = header.indexOf(name);
  assert.ok(i >= 0, `the fake header has no "${name}"`);
  return i;
};

type SheetCall = { kind: "get" | "batchGet" | "append" | "batchUpdate"; ranges: string[] };

function fakeLeadsSheet(header: string[] = HEADER) {
  const grid: string[][] = [[...header]];
  const calls: SheetCall[] = [];
  const state = { failing: false, failWrites: false };
  const refuse = () => Object.assign(new Error("The service is currently unavailable."), { code: 503 });
  const cellAt = (range: string) => {
    const m = /^Leads!([A-Z]+)(\d+)$/.exec(range);
    assert.ok(m, `a single-cell range was expected, got ${range}`);
    let c = 0;
    for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
    return { c: c - 1, r: Number(m[2]) - 1 };
  };
  const client = {
    spreadsheets: {
      values: {
        get: async ({ range }: { range: string }) => {
          calls.push({ kind: "get", ranges: [range] });
          if (state.failing) throw refuse();
          if (range === "Leads!1:1") return { data: { values: [[...grid[0]]] } };
          if (range === "Leads!B:B") return { data: { values: grid.map((r) => [r[1] ?? ""]) } };
          throw new Error(`the fake sheet has no answer for ${range}`);
        },
        batchGet: async ({ ranges }: { ranges: string[] }) => {
          calls.push({ kind: "batchGet", ranges });
          if (state.failing) throw refuse();
          return {
            data: {
              valueRanges: ranges.map((range) => {
                const { c, r } = cellAt(range);
                const v = grid[r]?.[c] ?? "";
                return v ? { range, values: [[v]] } : { range };
              }),
            },
          };
        },
        append: async (p: { range: string; valueInputOption: string; requestBody: { values: string[][] } }) => {
          calls.push({ kind: "append", ranges: [p.range] });
          if (state.failing || state.failWrites) throw refuse();
          assert.equal(p.valueInputOption, "RAW");
          for (const row of p.requestBody.values) grid.push([...row]);
          return { data: {} };
        },
        batchUpdate: async ({ requestBody }: { requestBody: { valueInputOption: string; data: { range: string; values: string[][] }[] } }) => {
          calls.push({ kind: "batchUpdate", ranges: requestBody.data.map((d) => d.range) });
          if (state.failing || state.failWrites) throw refuse();
          assert.equal(requestBody.valueInputOption, "RAW");
          for (const d of requestBody.data) {
            const { c, r } = cellAt(d.range);
            assert.ok(r >= 1, "row 1 is the header and is never written here");
            while (grid.length <= r) grid.push([]);
            while (grid[r].length <= c) grid[r].push("");
            grid[r][c] = d.values[0][0];
          }
          return { data: {} };
        },
      },
    },
  };
  /** Her row as { header: value }, blanks left out. */
  const rowOf = (rowNumber: number) => {
    const out: Record<string, string> = {};
    (grid[rowNumber - 1] ?? []).forEach((v, i) => {
      if (v) out[header[i]] = v;
    });
    return out;
  };
  const rowsFor = (leadId: string) => grid.filter((r, i) => i > 0 && r[1] === leadId).length;
  const writes = () => calls.filter((c) => c.kind === "append" || c.kind === "batchUpdate");
  return { sheets: client as unknown as SheetsClient, sheetId: "sheet-id", grid, calls, state, rowOf, rowsFor, writes };
}
type FakeSheet = ReturnType<typeof fakeLeadsSheet>;

// ── One made-up submission, as the browser posts it ─────────────────────────

const POSTED = {
  leadId: LEAD,
  name: "Test Lead",
  phone: "9999900001",
  email: "lead@example.com",
  leadEventId: "lead_test_event_1",
  city: "Testville",
  age: "answer-age",
  diagnosis: "answer-a",
  onMedication: "answer-a",
  struggleDuration: "answer-b",
  biggestChallenge: "answer-c",
  triedBefore: "answer-d",
  amountSpent: "answer-e",
  goal: "answer-f",
  budget: "answer-g",
  timing: "answer-h",
  decisionMaker: "answer-i",
  profession: "answer-k",
  partnerOnCall: "",
  gateOutcome: "eligible",
  symptoms: "answer-j",
  leadScore: 72,
  leadTier: "A",
  patternScore: 57,
  markersHit: 4,
  decidesAlone: true,
  source: "decode_quiz",
  turnstileToken: "token-for-the-bot-check",
  attribution: {
    utm_source: "test_source", utm_medium: "test_medium", utm_campaign: "test_campaign", utm_content: "test_content",
    utm_term: "test_term", fbclid: "fbclid_test", visitor_id: "visitor_test", fbc: "fb.1.1.test", fbp: "fb.1.2.test",
  },
};

// Made-up Meta cookie values, in the format lib/booking-hints cleanFbc and
// cleanFbp accept. FIRST_SEEN is three days before she submits.
const FIRST_SEEN = NOW - 3 * DAY;
const COOKIE_FBC = `fb.1.${FIRST_SEEN}.TESTclickCookie01`;
const PAGE_FBC = `fb.1.${FIRST_SEEN + 1000}.TESTclickPage01`;
const COOKIE_FBP = `fb.1.${FIRST_SEEN}.1111111111`;
const PAGE_FBP = `fb.1.${FIRST_SEEN}.2222222222`;

type Posted = Omit<typeof POSTED, "attribution"> & { attribution: Partial<typeof POSTED.attribution> };
type Cookies = { fbc?: string; fbp?: string };

/**
 * What the top of POST /api/quiz-lead decides for one request, the same two
 * calls in the same order: her fbc (lib/fbc.ts), which is the string her
 * booking hint, QuizComplete and Lead carry, and the pair her "FBC" and "FBP"
 * cells are written from (lib/click-ids.ts).
 */
function decided(posted: Posted, at: number, cookies: Cookies = {}) {
  const clickId = wholeClickId(posted.attribution?.fbclid);
  const fbc = fbcFirstSeen({ cookieFbc: cookies.fbc ?? "", pageFbc: posted.attribution?.fbc, fbclid: clickId, firstSeenMs: at }) ?? "";
  const clickIds = pickClickIds({ fbc: [fbc], fbp: [posted.attribution?.fbp, cookies.fbp ?? ""] });
  return { fbc, clickIds };
}

const stored = (over: Partial<StoredLead> = {}): StoredLead => ({
  v: 1, at: AT, unverified: false, payload: leadRowPayload(POSTED), clickIds: decided(POSTED, NOW).clickIds, ...over,
});

/** What POST /api/quiz-lead does with a submission, minus HTTP: decide her click ids, store, then try the sheet. */
function submit(
  db: D1Database | null,
  sheet: FakeSheet,
  o: { at?: number; posted?: Posted; unverified?: boolean; cookies?: Cookies } = {},
) {
  const at = o.at ?? NOW;
  const posted = o.posted ?? POSTED;
  const unverified = o.unverified ?? false;
  const iso = new Date(at).toISOString();
  const { clickIds } = decided(posted, at, o.cookies);
  return saveQuizLead({
    db,
    leadId: posted.leadId,
    receivedAt: at,
    stored: { v: 1, at: iso, unverified, payload: leadRowPayload(posted), clickIds },
    write: () => writeQuizLeadRow({ sheets: sheet.sheets, sheetId: sheet.sheetId, sheetName: SHEET_NAME, payload: posted, unverified, at: iso, clickIds }),
  });
}

/** Runs `work` with the clock refusing to be read: anything that asks the time fails. */
async function withTheClockRefused<T>(work: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => {
    throw new Error("the clock was read");
  };
  try {
    return await work();
  } finally {
    Date.now = real;
  }
}

/** The timed run, with the Sheets client counted. */
function drain(db: D1Database | null, sheet: FakeSheet, o: { nowMs: number; queueWelcome?: boolean; limit?: number }) {
  let clientAsked = 0;
  const run = runLeadOutbox(
    db,
    {
      sheets: async () => {
        clientAsked++;
        return { sheets: sheet.sheets, sheetId: sheet.sheetId };
      },
      sheetName: SHEET_NAME,
      queueWelcome: o.queueWelcome ?? false,
    },
    { nowMs: o.nowMs, limit: o.limit },
  );
  return run.then((r) => ({ ...r, clientAsked }));
}

// ════════════════════════════════════════════════════════════════════════════
// BOTH WAYS. The sheet works / the sheet fails.
// ════════════════════════════════════════════════════════════════════════════

test("the sheet works: one lead write as before, the usual answer, and nothing left for a later run", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();

  const saved = await submit(o.db, sheet);
  assert.equal(saved.kind, "written");
  if (saved.kind !== "written") return;

  // The same three calls the route made before: the header, her lead id's
  // lookup, one appended row. Nothing else is read or written.
  assert.deepEqual(sheet.calls, [
    { kind: "get", ranges: ["Leads!1:1"] },
    { kind: "get", ranges: ["Leads!B:B"] },
    { kind: "append", ranges: ["Leads!A1"] },
  ]);
  assert.equal(sheet.rowsFor(LEAD), 1);
  assert.deepEqual(sheet.rowOf(2), {
    Timestamp: AT, "Lead ID": LEAD, Phone: "9999900001", Name: "Test Lead", Email: "lead@example.com", Status: "lead_captured",
    City: "Testville", Age: "answer-age", "Thyroid Condition": "answer-a", "Weight Struggles": "answer-j", "Main Goal": "answer-f",
    Goal: "answer-f", "UTM Source": "test_source", "UTM Medium": "test_medium", "UTM Campaign": "test_campaign",
    "UTM Content": "test_content", "UTM Term": "test_term", FBclid: "fbclid_test", "Visitor ID": "visitor_test", "Lead Tier": "A",
    "Biggest Challenge": "answer-c", Diagnosis: "answer-a", "On Medication": "answer-a", "Struggle Duration": "answer-b",
    "Tried Before": "answer-d", "Amount Spent": "answer-e", Timing: "answer-h", "Lead Score": "72", Budget: "answer-g",
    "Decision Maker": "answer-i", [THYROID_SCORE_HEADER]: "57", [BLOCKERS_HEADER]: "4", [QUIZ_TIER_HEADER]: "A",
    [GATE_OUTCOME_HEADER]: "eligible", [WELCOME_HEADER]: WELCOME_DUE, Profession: "answer-k",
  });
  // Her first message is the poll's, exactly as before.
  assert.equal(saved.result.welcomeQueued, true);
  assert.deepEqual(saved.result.wrote, { action: "append" });
  // The answer she gets is the one she always got: no `queued`.
  assert.deepEqual(queuedReply({ ok: true }, false), { ok: true });
  for (const answer of [quizLeadAnswer({ ownerTest: false }), quizLeadAnswer({ botCheck: UNVERIFIED, ownerTest: false }), quizLeadAnswer({ ownerTest: true })]) {
    assert.equal(queuedReply(answer, false), answer, "not kept: the very answer the route built, untouched");
  }

  // D1 held her for the length of the request; once the route's after() has
  // run, only the lead id and the times are left.
  assert.equal(o.rows().length, 1);
  assert.equal(o.rows()[0].status, "pending");
  assert.equal(await markLeadWritten(o.db, saved.outboxId, NOW + 500), true);
  const done = o.rows()[0];
  assert.equal(done.status, "done");
  assert.equal(done.payload_json, null);
  assert.equal(done.done_at, NOW + 500);
  assert.equal(done.lead_id, LEAD);

  // No second write later: the timed run finds nothing, and asks Google nothing.
  const before = sheet.calls.length;
  for (const later of [3 * MINUTE, 20 * MINUTE, 2 * DAY]) {
    const run = await drain(o.db, sheet, { nowMs: NOW + later, queueWelcome: true });
    assert.equal(run.due, 0);
    assert.equal(run.clientAsked, 0);
    assert.equal(run.externalCalls, 0);
  }
  assert.equal(sheet.calls.length, before);
  assert.equal(sheet.rowsFor(LEAD), 1);
});

test("the sheet fails: the lead is kept in D1, the answer says queued, and a later run writes her row once", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;

  const saved = await submit(o.db, sheet);
  assert.equal(saved.kind, "kept", "a sheet that cannot be written no longer costs the lead");
  assert.equal(sheet.rowsFor(LEAD), 0);
  assert.deepEqual(queuedReply({ ok: true }, true), { ok: true, queued: true });
  assert.deepEqual(queuedReply({ ok: true, botCheck: UNVERIFIED }, true), { ok: true, botCheck: UNVERIFIED, queued: true });
  // The answer the route builds (lib/quiz-lead-answer.ts, TRK-05) keeps every key it had.
  assert.deepEqual(queuedReply(quizLeadAnswer({ ownerTest: false }), true), { ok: true, queued: true });
  assert.deepEqual(queuedReply(quizLeadAnswer({ botCheck: UNVERIFIED, ownerTest: false }), true), { ok: true, botCheck: UNVERIFIED, queued: true });
  assert.deepEqual(queuedReply(quizLeadAnswer({ ownerTest: true }), true), { ok: true, ownerTest: true, queued: true });

  const kept = o.rows();
  assert.equal(kept.length, 1);
  assert.equal(kept[0].status, "pending");
  assert.equal(kept[0].id, `${LEAD}:${NOW}`);
  assert.deepEqual(parseStoredLead(kept[0].payload_json), stored());

  // The sheet is back. Too soon: the run leaves a row this young alone.
  sheet.state.failing = false;
  const early = await drain(o.db, sheet, { nowMs: NOW + MINUTE });
  assert.equal(early.due, 0);
  assert.equal(sheet.rowsFor(LEAD), 0);

  // The next run writes her: one appended row, with the time she submitted.
  const run = await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE });
  assert.deepEqual(
    { due: run.due, written: run.written, already: run.already, failed: run.failed, skipped: run.skipped },
    { due: 1, written: 1, already: 0, failed: 0, skipped: 0 },
  );
  assert.equal(sheet.rowsFor(LEAD), 1);
  assert.equal(sheet.writes().length, 1);
  assert.equal(sheet.writes()[0].kind, "append");
  assert.equal(sheet.rowOf(2).Timestamp, AT, "the time she submitted, not the time of the late write");
  assert.equal(sheet.rowOf(2).Name, "Test Lead");
  const row = o.rows()[0];
  assert.equal(row.status, "done");
  assert.equal(row.payload_json, null, "the stored submission is erased once the sheet has her");
  assert.equal(row.attempts, 1);

  // A retry after success writes nothing.
  const callsAfter = sheet.calls.length;
  const again = await drain(o.db, sheet, { nowMs: NOW + 31 * MINUTE });
  assert.equal(again.due, 0);
  assert.equal(sheet.calls.length, callsAfter);
  assert.equal(sheet.rowsFor(LEAD), 1);
});

test("the late write puts the same values in the same columns as the live write", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const live = fakeLeadsSheet();
  assert.equal((await submit(null, live)).kind, "written");

  const late = fakeLeadsSheet();
  late.state.failing = true;
  assert.equal((await submit(o.db, late)).kind, "kept");
  late.state.failing = false;
  await drain(o.db, late, { nowMs: NOW + 16 * MINUTE, queueWelcome: true });
  assert.deepEqual(late.rowOf(2), live.rowOf(2), "with the welcome switch on the two rows are identical");
});

test("a late write that already landed is settled without a second write, even when the bookkeeping was missed", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  // The live write worked, but the request ended before its row was marked done.
  assert.equal((await submit(o.db, sheet)).kind, "written");
  assert.equal(o.rows()[0].status, "pending");
  const before = structuredClone(sheet.grid);

  const run = await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE, queueWelcome: true });
  assert.equal(run.already, 1);
  assert.equal(run.written, 0);
  assert.equal(sheet.writes().length, 1, "only the live append; the run wrote nothing");
  assert.deepEqual(sheet.grid, before);
  assert.equal(o.rows()[0].status, "done");
  assert.equal(o.rows()[0].payload_json, null);
});

test("two runs at the same moment write one row: the second cannot take a row the first holds", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;
  await submit(o.db, sheet);
  sheet.state.failing = false;

  // Both runs have read the list of due rows before either takes one.
  let waiting = 0;
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const deps = {
    sheets: async () => {
      waiting++;
      if (waiting === 2) open();
      await gate;
      return { sheets: sheet.sheets, sheetId: sheet.sheetId };
    },
    sheetName: SHEET_NAME,
    queueWelcome: false,
  };
  const [a, b] = await Promise.all([
    runLeadOutbox(o.db, deps, { nowMs: NOW + 16 * MINUTE }),
    runLeadOutbox(o.db, deps, { nowMs: NOW + 16 * MINUTE }),
  ]);
  assert.equal(a.due + b.due, 2, "both saw her as due");
  assert.equal(a.written + b.written, 1);
  assert.equal(a.skipped + b.skipped, 1);
  assert.equal(sheet.rowsFor(LEAD), 1);
  assert.equal(sheet.writes().length, 1);
  assert.equal(o.rows()[0].attempts, 1);
});

test("a row another run still holds is not listed, and is listed again once that hold has run out", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;
  await submit(o.db, sheet);
  sheet.state.failing = false;
  // A run took her and died before finishing.
  o.sqlite.exec(`UPDATE lead_outbox SET attempts = 1, locked_until = ${NOW + 16 * MINUTE + OUTBOX_LEASE_MS}`);

  const held = await drain(o.db, sheet, { nowMs: NOW + 20 * MINUTE });
  assert.equal(held.due, 0);
  assert.equal(sheet.rowsFor(LEAD), 0);

  const free = await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE + OUTBOX_LEASE_MS });
  assert.equal(free.written, 1);
  assert.equal(sheet.rowsFor(LEAD), 1);
});

// ── D1 unavailable: exactly as before this table existed ────────────────────

test("D1 fails and the sheet works: she is saved and answered as always", async () => {
  for (const db of [null, brokenDb()]) {
    const sheet = fakeLeadsSheet();
    const saved = await submit(db, sheet);
    assert.equal(saved.kind, "written");
    if (saved.kind !== "written") return;
    assert.equal(saved.outboxId, null);
    assert.equal(sheet.rowsFor(LEAD), 1);
    assert.equal(saved.result.welcomeQueued, true);
    assert.deepEqual(queuedReply({ ok: true }, false), { ok: true });
    assert.equal(await markLeadWritten(db, saved.outboxId, NOW), false, "nothing to mark, and it does not throw");
  }
});

test("D1 fails and the sheet fails: the same error as before, nothing claimed as saved", async () => {
  for (const db of [null, brokenDb()]) {
    const sheet = fakeLeadsSheet();
    sheet.state.failing = true;
    const saved = await submit(db, sheet);
    assert.equal(saved.kind, "lost");
  }
  // The route turns `lost`, and only `lost`, into the 500 it always answered.
  const route = src("app/api/quiz-lead/route.ts");
  assert.match(route, /if \(saved\.kind === "lost"\) return NextResponse\.json\(\{ error: "sheet_write_failed" \}, \{ status: 500 \}\);/);
  assert.equal(route.match(/sheet_write_failed/g)?.length, 1);
});

test("before the migration is applied: no table yet, and the first submission creates it", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.equal(o.hasTable(), false);
  // The timed run and the counts on a database that has never stored one.
  const sheet = fakeLeadsSheet();
  const run = await drain(o.db, sheet, { nowMs: NOW });
  assert.deepEqual({ due: run.due, clientAsked: run.clientAsked }, { due: 0, clientAsked: 0 });
  assert.deepEqual(await leadOutboxCounts(o.db, NOW), { pending: 0, dead: 0, oldestPendingMinutes: null });
  assert.equal(o.hasTable(), false, "neither of them creates anything");

  sheet.state.failing = true;
  assert.equal((await submit(o.db, sheet)).kind, "kept");
  assert.equal(o.hasTable(), true);
  assert.equal(o.rows().length, 1);
});

test("a submission with no lead id is not stored: a later write could not tell whether her row exists", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.equal(await parkLead(o.db, { leadId: "  ", receivedAt: NOW, stored: stored() }), null);
  assert.equal(o.rows().length, 0);
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;
  assert.equal((await submit(o.db, sheet, { posted: { ...POSTED, leadId: "" } })).kind, "lost", "as before: an error");
});

// ── The late write against a row that already exists ────────────────────────

test("her row is already in the sheet from an earlier submission: the run updates it, never appends, and keeps its Status", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  // An hour ago she submitted and was written; the desk has moved her on since.
  assert.equal((await submit(null, sheet, { at: NOW - 60 * MINUTE, posted: { ...POSTED, city: "Oldtown" } })).kind, "written");
  sheet.grid[1][col("Status")] = "call_booked";
  sheet.grid[1][col(WELCOME_HEADER)] = "sent";

  // Now she resubmits and the sheet is down.
  sheet.state.failing = true;
  assert.equal((await submit(o.db, sheet)).kind, "kept");
  sheet.state.failing = false;
  const writesBefore = sheet.writes().length;

  const run = await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE, queueWelcome: true });
  assert.equal(run.written, 1);
  assert.equal(sheet.rowsFor(LEAD), 1, "one woman, one row");
  assert.equal(sheet.grid.length, 2);
  const late = sheet.writes().slice(writesBefore);
  assert.deepEqual(late.map((c) => c.kind), ["batchUpdate"]);
  const row = sheet.rowOf(2);
  assert.equal(row.City, "Testville", "her newer answer landed");
  assert.equal(row.Timestamp, AT);
  assert.equal(row.Status, "call_booked", "a Status her row already holds stays");
  assert.equal(row[WELCOME_HEADER], "sent", "a welcome already sent is not queued again");
  assert.equal(o.rows()[0].status, "done");
});

test("a newer submission already holds her row: the late write fills only its empty cells", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;
  assert.equal((await submit(o.db, sheet)).kind, "kept");
  sheet.state.failing = false;
  // Ten minutes later a second post for the same lead gets through, carrying less.
  const later = NOW + 10 * MINUTE;
  const second = { ...POSTED, city: "Newtown", budget: "", decisionMaker: "", attribution: {} as typeof POSTED.attribution };
  assert.equal((await submit(null, sheet, { at: later, posted: second })).kind, "written");
  assert.equal(sheet.rowOf(2).Budget, undefined);

  const run = await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE });
  assert.equal(run.written, 1);
  assert.equal(sheet.rowsFor(LEAD), 1);
  const row = sheet.rowOf(2);
  assert.equal(row.City, "Newtown", "the older answer does not replace the newer one");
  assert.equal(row.Timestamp, new Date(later).toISOString(), "nor the older time the newer one");
  assert.equal(row.Budget, "answer-g", "what the newer post left empty is filled");
  assert.equal(row["UTM Source"], "test_source");
});

// ── Her work, in the Profession column ──────────────────────────────────────

test("her work goes to the column headed Profession, wherever that column is", async () => {
  // First after the pinned Timestamp and Lead ID, then as the last column.
  const moved = [...HEADER.slice(0, 2), "Profession", ...HEADER.slice(2).filter((h) => h !== "Profession")];
  for (const header of [HEADER, moved]) {
    const sheet = fakeLeadsSheet(header);
    assert.equal((await submit(null, sheet)).kind, "written");
    assert.equal(sheet.grid[1][col("Profession", header)], "answer-k");
    const row = sheet.rowOf(2);
    assert.equal(Object.values(row).filter((v) => v === "answer-k").length, 1, "in one column only");
    assert.equal(row["Weight Struggles"], "answer-j", "the sentence older readers use is still written");
    assert.deepEqual(sheet.grid[0], header, "row 1 is untouched");
  }
});

test("a resubmit updates her work, and a post without it leaves the cell alone", async () => {
  const sheet = fakeLeadsSheet();
  assert.equal((await submit(null, sheet)).kind, "written");
  assert.equal((await submit(null, sheet, { at: NOW + MINUTE, posted: { ...POSTED, profession: "answer-k2" } })).kind, "written");
  assert.equal(sheet.rowsFor(LEAD), 1);
  assert.equal(sheet.rowOf(2).Profession, "answer-k2");

  const without: Partial<Posted> = { ...POSTED };
  delete without.profession;
  for (const posted of [{ ...POSTED, profession: "" }, { ...POSTED, profession: "   " }, without as Posted]) {
    const before = sheet.writes().length;
    assert.equal((await submit(null, sheet, { at: NOW + 2 * MINUTE, posted })).kind, "written");
    const ranges = sheet.writes().slice(before).flatMap((c) => c.ranges);
    assert.ok(ranges.length > 0 && !ranges.includes(`Leads!${colLetter(col("Profession"))}2`), "the cell is not written at all");
    assert.equal(sheet.rowOf(2).Profession, "answer-k2");
  }
});

test("she changes her answers and the partner question no longer applies: a resubmit empties the old answer", async (t) => {
  const cellOf = (s: FakeSheet) => s.rowOf(2)[PARTNER_ON_CALL_HEADER];
  const asked = { ...POSTED, budget: BUDGET_DISCUSS, decisionMaker: DECIDES_ALONE, partnerOnCall: "yes" };
  const changed = { ...asked, budget: BUDGET_ONE_PAYMENT, partnerOnCall: "" };

  const sheet = fakeLeadsSheet();
  assert.equal((await submit(null, sheet, { posted: asked })).kind, "written");
  assert.equal(cellOf(sheet), "yes");
  assert.equal((await submit(null, sheet, { at: NOW + MINUTE, posted: changed })).kind, "written");
  assert.equal(sheet.rowsFor(LEAD), 1);
  assert.equal(cellOf(sheet), undefined);
  assert.equal(sheet.rowOf(2).Budget, BUDGET_ONE_PAYMENT);

  // Left alone: the question still applies, the post does not carry the
  // field, or it does not say who decides.
  const noField: Partial<Posted> = { ...changed };
  delete noField.partnerOnCall;
  for (const posted of [{ ...asked, partnerOnCall: "" }, noField as Posted, { ...changed, decisionMaker: "" }]) {
    const other = fakeLeadsSheet();
    await submit(null, other, { posted: asked });
    await submit(null, other, { at: NOW + MINUTE, posted });
    assert.equal(cellOf(other), "yes");
  }

  // A sheet without the column: nothing to empty, and no header added.
  const header = HEADER.filter((h) => h !== PARTNER_ON_CALL_HEADER);
  const without = fakeLeadsSheet(header);
  await submit(null, without, { posted: changed });
  assert.equal((await submit(null, without, { at: NOW + MINUTE, posted: changed })).kind, "written");
  assert.deepEqual(without.grid[0], header);

  // A late write empties nothing.
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const late = fakeLeadsSheet();
  await submit(null, late, { posted: asked });
  late.state.failing = true;
  assert.equal((await submit(o.db, late, { at: NOW + MINUTE, posted: changed })).kind, "kept");
  late.state.failing = false;
  assert.equal((await drain(o.db, late, { nowMs: NOW + 17 * MINUTE })).written, 1);
  assert.equal(cellOf(late), "yes");
});

test("a new lead with no answer about her work: no cell, and no header added for it", async () => {
  const header = HEADER.filter((h) => h !== "Profession");
  const sheet = fakeLeadsSheet(header);
  assert.equal((await submit(null, sheet, { posted: { ...POSTED, profession: "" } })).kind, "written");
  assert.deepEqual(sheet.grid[0], header);
  assert.ok(!Object.values(sheet.rowOf(2)).includes("answer-k"));
  assert.equal("profession" in leadRowPayload({ ...POSTED, profession: "" }), false);
});

test("a lead kept in D1 keeps her work, and the late write puts it in her row", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;
  assert.equal((await submit(o.db, sheet)).kind, "kept");
  assert.equal(parseStoredLead(o.rows()[0].payload_json)?.payload.profession, "answer-k");
  sheet.state.failing = false;
  const run = await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE });
  assert.equal(run.written, 1);
  assert.equal(sheet.grid[1][col("Profession")], "answer-k");
});

test("the quiz posts her work at the gate and with a booking, and the booking card passes it on", () => {
  const quiz = src("app/decode/DecodeQuiz.tsx");
  assert.equal(quiz.match(/(?<=[\s,])profession: a\.profession \?\? ""/g)?.length, 3, "the score, the gate's post, the booking");
  const gate = quiz.slice(quiz.indexOf('"/api/quiz-lead", {'), quiz.indexOf("consentVersion: CONSENT_WORDING.quiz_gate.version"));
  assert.match(gate, /profession: a\.profession \?\? ""/);
  const booking = quiz.slice(quiz.indexOf("const bookingAnswers = {"), quiz.indexOf("leadTier: lead?.tier"));
  assert.match(booking, /profession: a\.profession \?\? ""/);
  for (const post of [gate, booking]) assert.match(post, /\| Work: \$\{a\.profession/, "the sentence older readers use stays");
  assert.match(src("app/schedule/ScheduleClient.tsx"), /\.\.\.\(extraAnswers \?\? \{\}\),/);
});

// ════════════════════════════════════════════════════════════════════════════
// Her click ids ("FBC" and "FBP", TRK-06 and TRK-07), on a live write and a late one.
// ════════════════════════════════════════════════════════════════════════════

/** POSTED with its click-id fields replaced: none unless given. */
const withClick = (attribution: Partial<typeof POSTED.attribution>, over: Partial<Posted> = {}): Posted => ({
  ...POSTED,
  ...over,
  attribution: { ...POSTED.attribution, fbclid: "", fbc: "", fbp: "", ...attribution },
});

test("the fbc on a late-written row equals the fbc sent with her Lead: her cookie, the page's value, or one stamped with the time she submitted", async (t) => {
  const cases: { name: string; posted: Posted; cookies: Cookies; fbc: string; fbp: string | undefined }[] = [
    { name: "her _fbc cookie", posted: withClick({ fbclid: "TESTclickCookie01", fbc: PAGE_FBC }), cookies: { fbc: COOKIE_FBC, fbp: COOKIE_FBP }, fbc: COOKIE_FBC, fbp: COOKIE_FBP },
    { name: "the value her page read", posted: withClick({ fbc: PAGE_FBC, fbp: PAGE_FBP }), cookies: { fbp: COOKIE_FBP }, fbc: PAGE_FBC, fbp: PAGE_FBP },
    { name: "built from her click id", posted: withClick({ fbclid: "TESTclickBare01" }), cookies: {}, fbc: `fb.1.${NOW}.TESTclickBare01`, fbp: undefined },
  ];
  for (const c of cases) {
    const o = await openDb();
    if (!o) return t.skip("node:sqlite unavailable");
    // The one string the route hands to her booking hint, QuizComplete and Lead.
    const sent = decided(c.posted, NOW, c.cookies).fbc;
    assert.equal(sent, c.fbc, c.name);

    // The sheet works: her cells hold that string, and her browser id.
    const live = fakeLeadsSheet(HEADER_WITH_CLICK_IDS);
    assert.equal((await submit(null, live, { posted: c.posted, cookies: c.cookies })).kind, "written");
    assert.equal(live.rowOf(2)[FBC_HEADER], sent, `${c.name}: live`);
    assert.equal(live.rowOf(2)[FBP_HEADER], c.fbp, `${c.name}: live`);

    // The sheet fails: she is kept, and sixteen minutes later the timed run
    // writes her row. The clock refuses to be read for the whole of that run.
    const late = fakeLeadsSheet(HEADER_WITH_CLICK_IDS);
    late.state.failing = true;
    assert.equal((await submit(o.db, late, { posted: c.posted, cookies: c.cookies })).kind, "kept");
    late.state.failing = false;
    const run = await withTheClockRefused(() => drain(o.db, late, { nowMs: NOW + 16 * MINUTE, queueWelcome: true }));
    assert.equal(run.written, 1, c.name);
    assert.equal(late.rowOf(2)[FBC_HEADER], sent, `${c.name}: the late row holds the string her Lead carried`);
    assert.equal(late.rowOf(2)[FBP_HEADER], c.fbp, `${c.name}: late`);
    assert.ok(!JSON.stringify(late.rowOf(2)).includes(String(NOW + 16 * MINUTE)), "nothing on her row is stamped with the time of the late write");
    assert.deepEqual(late.rowOf(2), live.rowOf(2), `${c.name}: the two rows are identical`);
    assert.deepEqual(late.grid[0], HEADER_WITH_CLICK_IDS, "row 1 is untouched");
  }
});

test("a sheet without the FBC and FBP columns: no cell and no header, on a live write and on a late one", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const posted = withClick({ fbclid: "TESTclickCookie01" });
  const cookies = { fbc: COOKIE_FBC, fbp: COOKIE_FBP };
  const live = fakeLeadsSheet();
  assert.equal((await submit(null, live, { posted, cookies })).kind, "written");
  const late = fakeLeadsSheet();
  late.state.failing = true;
  assert.equal((await submit(o.db, late, { posted, cookies })).kind, "kept");
  late.state.failing = false;
  await drain(o.db, late, { nowMs: NOW + 16 * MINUTE, queueWelcome: true });
  for (const sheet of [live, late]) {
    assert.deepEqual(sheet.grid[0], HEADER, "neither header is added");
    assert.equal(sheet.grid[1].length <= HEADER.length, true, "and no cell is written past the columns in use");
    assert.ok(!JSON.stringify(sheet.grid[1]).includes(COOKIE_FBC) && !JSON.stringify(sheet.grid[1]).includes(COOKIE_FBP));
  }
  assert.deepEqual(late.rowOf(2), live.rowOf(2));
});

test("a click id already on her row is kept on a late write", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet(HEADER_WITH_CLICK_IDS);
  // An hour ago she submitted, on the click she first arrived with, and was written.
  const first = withClick({ fbclid: "TESTclickCookie01" }, { city: "Oldtown" });
  assert.equal((await submit(null, sheet, { at: NOW - 60 * MINUTE, posted: first, cookies: { fbc: COOKIE_FBC, fbp: COOKIE_FBP } })).kind, "written");
  assert.equal(sheet.rowOf(2)[FBC_HEADER], COOKIE_FBC);
  assert.equal(sheet.rowOf(2)[FBP_HEADER], COOKIE_FBP);

  // Now she comes back through another click, with another browser id, and the sheet is down.
  const second = withClick({ fbclid: "TESTclickLater02", fbp: PAGE_FBP });
  assert.equal(decided(second, NOW).fbc, `fb.1.${NOW}.TESTclickLater02`);
  sheet.state.failing = true;
  assert.equal((await submit(o.db, sheet, { posted: second })).kind, "kept");
  sheet.state.failing = false;

  const run = await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE, queueWelcome: true });
  assert.equal(run.written, 1);
  assert.equal(sheet.rowsFor(LEAD), 1);
  const row = sheet.rowOf(2);
  assert.equal(row.City, "Testville", "her newer answers landed");
  assert.equal(row[FBC_HEADER], COOKIE_FBC, "the click she first arrived with is not replaced");
  assert.equal(row[FBP_HEADER], COOKIE_FBP, "nor her first browser id");
});

test("a blank click id on her row is filled by a late write", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet(HEADER_WITH_CLICK_IDS);
  // An hour ago she submitted with no click id and no Meta cookie at all.
  assert.equal((await submit(null, sheet, { at: NOW - 60 * MINUTE, posted: withClick({}, { city: "Oldtown" }) })).kind, "written");
  assert.equal(sheet.rowOf(2)[FBC_HEADER], undefined);
  assert.equal(sheet.rowOf(2)[FBP_HEADER], undefined);

  // Now she comes back from an ad and the sheet is down.
  const second = withClick({ fbclid: "TESTclickCookie01", fbp: PAGE_FBP });
  sheet.state.failing = true;
  assert.equal((await submit(o.db, sheet, { posted: second, cookies: { fbc: COOKIE_FBC } })).kind, "kept");
  sheet.state.failing = false;

  const run = await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE });
  assert.equal(run.written, 1);
  assert.equal(sheet.rowsFor(LEAD), 1);
  assert.equal(sheet.rowOf(2)[FBC_HEADER], COOKIE_FBC, "the empty cell is filled with the fbc her Lead carried");
  assert.equal(sheet.rowOf(2)[FBP_HEADER], PAGE_FBP);
});

test("a newer submission holds her row: its own click id stays, and one it lacks is filled from the kept submission", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet(HEADER_WITH_CLICK_IDS);
  sheet.state.failing = true;
  assert.equal((await submit(o.db, sheet, { posted: withClick({ fbclid: "TESTclickCookie01" }), cookies: { fbc: COOKIE_FBC, fbp: COOKIE_FBP } })).kind, "kept");
  sheet.state.failing = false;
  // Ten minutes later a second post for the same lead gets through: a browser id, no click id.
  assert.equal((await submit(null, sheet, { at: NOW + 10 * MINUTE, posted: withClick({ fbp: PAGE_FBP }) })).kind, "written");
  assert.equal(sheet.rowOf(2)[FBC_HEADER], undefined);
  assert.equal(sheet.rowOf(2)[FBP_HEADER], PAGE_FBP);

  const run = await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE });
  assert.equal(run.written, 1);
  assert.equal(sheet.rowOf(2)[FBP_HEADER], PAGE_FBP, "the value the newer post wrote stays");
  assert.equal(sheet.rowOf(2)[FBC_HEADER], COOKIE_FBC, "the one it left empty is filled");
});

test("her raw click id is kept whole or not at all, on a late write as on a live one", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const long = "T".repeat(900);
  // In the stored copy: whole, not cut at the 500 characters other text is capped to.
  assert.equal(leadRowPayload({ attribution: { fbclid: `  ${long}  ` } }).attribution?.fbclid, long);
  assert.equal(leadRowPayload({ attribution: { fbclid: "T".repeat(1001) } }).attribution, undefined, "too long: dropped whole, never shortened");
  assert.equal(leadRowPayload({ attribution: { utm_source: "x".repeat(900) } }).attribution?.utm_source?.length, 500, "the cap on the other fields is unchanged");

  const posted = withClick({ fbclid: long });
  assert.equal(decided(posted, NOW).fbc, "", "too long for an fbc: none is made");
  const live = fakeLeadsSheet(HEADER_WITH_CLICK_IDS);
  assert.equal((await submit(null, live, { posted })).kind, "written");
  const late = fakeLeadsSheet(HEADER_WITH_CLICK_IDS);
  late.state.failing = true;
  assert.equal((await submit(o.db, late, { posted })).kind, "kept");
  late.state.failing = false;
  await drain(o.db, late, { nowMs: NOW + 16 * MINUTE, queueWelcome: true });
  for (const sheet of [live, late]) {
    assert.equal(sheet.rowOf(2).FBclid, long);
    assert.equal(sheet.rowOf(2)[FBC_HEADER], undefined);
  }
});

test("a stored click id is text under its own key or it is nothing, and only Meta's cookie format reaches a cell", async (t) => {
  // An older stored copy without the key reads back with none.
  assert.deepEqual(parseStoredLead(JSON.stringify({ v: 1, at: AT, unverified: false, payload: {} }))?.clickIds, {});
  assert.deepEqual(
    parseStoredLead(JSON.stringify({ v: 1, at: AT, unverified: false, payload: {}, clickIds: { fbc: 5, fbp: PAGE_FBP, other: "x" } }))?.clickIds,
    { fbp: PAGE_FBP },
  );
  assert.deepEqual(parseStoredLead(JSON.stringify({ v: 1, at: AT, unverified: false, payload: {}, clickIds: "fb" }))?.clickIds, {});

  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet(HEADER_WITH_CLICK_IDS);
  sheet.state.failing = true;
  await submit(o.db, sheet, { posted: withClick({ fbclid: "TESTclickCookie01" }), cookies: { fbc: COOKIE_FBC, fbp: COOKIE_FBP } });
  sheet.state.failing = false;
  // The stored text is changed by hand to something that is not a cookie value.
  const kept = JSON.parse(o.rows()[0].payload_json ?? "{}") as StoredLead;
  kept.clickIds = { fbc: "=NOT(A_COOKIE)", fbp: COOKIE_FBP };
  o.sqlite.prepare("UPDATE lead_outbox SET payload_json = ?").run(JSON.stringify(kept));
  const run = await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE });
  assert.equal(run.written, 1);
  assert.equal(sheet.rowOf(2)[FBC_HEADER], undefined, "no cell is written from it");
  assert.equal(sheet.rowOf(2)[FBP_HEADER], COOKIE_FBP);
});

test("her click ids are decided once, in the route, and handed unchanged to the live write, the stored copy and the late write", () => {
  const route = src("app/api/quiz-lead/route.ts");
  const row = src("lib/quiz-lead-row.ts");
  const run = src("lib/lead-outbox-run.ts");
  const codeOf = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  // Decided beside the one fbc, before anything is stored or written.
  const decide = route.indexOf("const clickIds = pickClickIds({");
  assert.ok(
    route.includes(["  const clickIds = pickClickIds({", "    fbc: [fbc],", "    fbp: [payload.attribution?.fbp, cookieFbp],", "  });"].join("\n")),
    "fbc: the one value decided for this request; fbp: the page's value first, then the request's cookie",
  );
  assert.equal(route.match(/pickClickIds\(/g)?.length, 1);
  assert.ok(decide > route.indexOf("const fbc =") && decide < route.indexOf("const saved = await saveQuizLead({"));
  // The same object goes to both.
  assert.match(route, /stored: \{ v: 1, at: rowAt\.toISOString\(\), unverified, payload: leadRowPayload\(payload\), clickIds \},/);
  assert.match(route, /return writeQuizLeadRow\(\{ sheets, sheetId, sheetName: SHEET_NAME, payload, unverified, at: rowAt\.toISOString\(\), clickIds \}\);/);
  // The timed run hands back what was stored.
  assert.match(run, /clickIds: stored\.clickIds,/);
  // The row writer makes its cells from what it is handed, and from nothing else.
  assert.ok(
    row.includes(["  const clickCells = clickIdCells(hdr, {", "    fbc: [opts.clickIds?.fbc],", "    fbp: [opts.clickIds?.fbp],", "  });"].join("\n")),
  );
  // None of the three makes an fbc, and the row writer never reads the clock.
  for (const [name, text] of [["quiz-lead-row", row], ["lead-outbox-run", run], ["lead-outbox", src("lib/lead-outbox.ts")]] as const) {
    assert.doesNotMatch(codeOf(text), /fb\.1\.|fbcFirstSeen|fbcForSend|pickClickIds|getCookieFromReq/, name);
  }
  assert.doesNotMatch(codeOf(row), /Date\.now\(|new Date\(/, "the row writer takes its one time from the caller");
  // And no log line in any of them names a click id.
  for (const [name, text] of [["quiz-lead-row", row], ["lead-outbox-run", run], ["lead-outbox", src("lib/lead-outbox.ts")]] as const) {
    for (const line of codeOf(text).match(/console\.(log|warn|error|info)\([^;]*;/g) ?? []) {
      assert.doesNotMatch(line, /clickIds|clickCells|clickId\b|fbc|fbp/i, `${name}: ${line.slice(0, 80)}`);
    }
  }
});

// ── Failing, giving up, and how long anything is kept ───────────────────────

test("a failed late write records a label, frees the row, and ends the run without trying the others", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;
  await submit(o.db, sheet);
  await submit(o.db, sheet, { at: NOW + 1000, posted: { ...POSTED, leadId: "dq_1796800000001_test02", phone: "9999900002" } });

  const run = await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE });
  assert.deepEqual({ due: run.due, failed: run.failed, written: run.written }, { due: 2, failed: 1, written: 0 });
  const [first, second] = o.rows();
  assert.equal(first.status, "pending");
  assert.equal(first.attempts, 1);
  assert.equal(first.last_error, "sheets_503");
  assert.equal(first.locked_until, null, "free for the next run");
  assert.ok(first.payload_json, "still stored");
  assert.equal(second.attempts, 0, "not tried: the sheet is not answering");

  // The next run takes the one with fewer tries first, and then the other.
  sheet.state.failing = false;
  const next = await drain(o.db, sheet, { nowMs: NOW + 31 * MINUTE });
  assert.equal(next.written, 2);
  assert.equal(sheet.grid.length, 3);
  assert.deepEqual(o.rows().map((r) => [r.status, r.payload_json]), [["done", null], ["done", null]]);
});

test("the label kept for a failure is a status code or an error name, never the error's text", () => {
  const text = "Test Lead 9999900001 could not be written";
  assert.equal(errorLabel(Object.assign(new Error(text), { code: 503 })), "sheets_503");
  assert.equal(errorLabel(Object.assign(new Error(text), { response: { status: 429 } })), "sheets_429");
  assert.equal(errorLabel(Object.assign(new Error(text), { code: "ECONNRESET" })), "Error");
  assert.equal(errorLabel(new TypeError(text)), "TypeError");
  assert.equal(errorLabel(text), "error");
  assert.equal(errorLabel(null), "error");
  for (const e of [new Error(text), new TypeError(text), text]) assert.ok(!errorLabel(e).includes("9999900001"));
});

test("a row is given up after seven days, and its stored submission is erased thirty days after she submitted", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;
  await submit(o.db, sheet);

  // Just inside seven days it is still tried.
  const inside = await drain(o.db, sheet, { nowMs: NOW + OUTBOX_DEAD_AFTER_MS - MINUTE });
  assert.equal(inside.due, 1);
  assert.equal(o.rows()[0].status, "pending");

  // Past seven days: given up. Nothing is written even though the sheet is back.
  sheet.state.failing = false;
  const past = await drain(o.db, sheet, { nowMs: NOW + OUTBOX_DEAD_AFTER_MS + MINUTE });
  assert.equal(past.due, 0);
  assert.equal(o.rows()[0].status, "dead");
  assert.ok(o.rows()[0].payload_json, "kept so it can be recovered by hand");
  assert.equal(sheet.rowsFor(LEAD), 0);
  assert.deepEqual(await leadOutboxCounts(o.db, NOW + 8 * DAY), { pending: 0, dead: 1, oldestPendingMinutes: null });

  // Twenty-nine days: still held. Thirty days and a minute: erased.
  await drain(o.db, sheet, { nowMs: NOW + 29 * DAY });
  assert.ok(o.rows()[0].payload_json);
  await drain(o.db, sheet, { nowMs: NOW + OUTBOX_PAYLOAD_MAX_AGE_MS + MINUTE });
  assert.equal(o.rows()[0].payload_json, null);
  assert.equal(o.rows()[0].status, "dead");
  assert.equal(o.rows()[0].lead_id, LEAD);
});

test("a stored submission that cannot be read back is given up, not written as a blank row", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;
  await submit(o.db, sheet);
  sheet.state.failing = false;
  o.sqlite.exec(`UPDATE lead_outbox SET payload_json = '{"v":2}'`);
  const run = await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE });
  assert.equal(run.failed, 1);
  assert.equal(sheet.writes().length, 0);
  assert.equal(o.rows()[0].status, "dead");
  assert.equal(o.rows()[0].last_error, "unreadable");
  for (const bad of [null, "", "not json", "[]", '{"v":1}', '{"v":1,"at":"never","payload":{}}', '{"v":1,"at":"2026-12-09T06:00:00.000Z"}']) {
    assert.equal(parseStoredLead(bad), null);
  }
});

test("the run takes three rows at most, and tells the next job how many calls to Google it may have made", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.equal(OUTBOX_BATCH, 3);
  assert.equal(OUTBOX_MIN_AGE_MS, 2 * MINUTE);
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;
  const ids = ["a", "b", "c", "d"].map((x) => `dq_1796800000000_many0${x}`);
  for (const [k, id] of ids.entries()) await submit(o.db, sheet, { at: NOW + k, posted: { ...POSTED, leadId: id } });
  sheet.state.failing = false;

  const run = await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE });
  assert.equal(run.due, OUTBOX_BATCH);
  assert.equal(run.written, OUTBOX_BATCH);
  assert.equal(run.externalCalls, 1 + OUTBOX_BATCH * OUTBOX_CALLS_PER_ROW);
  assert.ok(sheet.calls.length <= run.externalCalls, "the count it reports covers the calls it made");
  assert.equal(o.rows().filter((r) => r.status === "pending").length, 1, "the fourth waits for the next run");
});

// ── Her result message: the timed run sends nothing, and the stamp has a switch ──

test("welcome switch off (the default): a late-written row carries no welcome stamp, so the poll sends nothing for it", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;
  await submit(o.db, sheet);
  sheet.state.failing = false;
  await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE, queueWelcome: outboxWelcomeOn(undefined) });
  assert.equal(sheet.rowsFor(LEAD), 1);
  assert.equal(sheet.rowOf(2)[WELCOME_HEADER], undefined);
  assert.equal(sheet.rowOf(2).Name, "Test Lead", "everything else is written");
});

test("welcome switch on: a late-written row is stamped due, the same stamp a live write places", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;
  await submit(o.db, sheet);
  sheet.state.failing = false;
  await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE, queueWelcome: outboxWelcomeOn("on") });
  assert.equal(sheet.rowOf(2)[WELCOME_HEADER], WELCOME_DUE);
});

test("the welcome switch is on only for the exact value on", () => {
  for (const v of ["on", "ON", " on "]) assert.equal(outboxWelcomeOn(v), true, v);
  for (const v of [undefined, null, "", "off", "true", "1", "yes", "owner", "onn"]) assert.equal(outboxWelcomeOn(v), false, String(v));
});

test("an unverified submission written late keeps its marker and is never stamped for a welcome", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;
  await submit(o.db, sheet, { unverified: true });
  sheet.state.failing = false;
  await drain(o.db, sheet, { nowMs: NOW + 16 * MINUTE, queueWelcome: true });
  assert.equal(sheet.rowOf(2)[BOT_CHECK_HEADER], UNVERIFIED);
  assert.equal(sheet.rowOf(2)[WELCOME_HEADER], undefined);
});

test("the store and the timed run cannot send: no Meta or WhatsApp sender, and no network call, is in either file", () => {
  for (const f of ["lib/lead-outbox.ts", "lib/lead-outbox-run.ts", "lib/quiz-lead-row.ts"]) {
    const code = src(f).split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    assert.doesNotMatch(code, /server-tracking|whatsapp|meta-|sendCAPIEvent|sendToCAPI|sendQuizResult|sendTemplate|graph\.facebook/i, f);
    assert.doesNotMatch(code, /\bfetch\(/, f);
  }
});

test("for a kept lead the route sends the same Lead and QuizComplete, with the same ids, from her own request", () => {
  const route = src("app/api/quiz-lead/route.ts");
  // Stored: the Meta work starts from onStored, before the sheet is tried, and
  // after() is handed its promise. Not stored: it waits for the sheet write,
  // and `lost` leaves before it. Both are run in lib/quiz-lead-meta.test.ts.
  const save = route.indexOf("const saved = await saveQuizLead({");
  const lost = route.indexOf('if (saved.kind === "lost") return');
  const fence = route.lastIndexOf("if (str(payload.phone) && !unverified) {");
  assert.ok(save > 0 && lost > save && fence > lost);
  assert.match(route.slice(save, lost), /onStored: \(\) => after\(sendToMeta\(\)\),\s*write: async/);
  assert.equal(route.match(/sendToMeta\b(?! above)/g)?.length, 3, "made once, called in those two places");
  assert.ok(route.indexOf("after(sendToMeta);") > lost);
  // Only `lost` leaves before the rest of the after() work; `kept` runs on to it.
  const between = route.slice(route.indexOf("\n", lost), fence).split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  assert.equal(between.match(/\breturn\b/g), null, "no other way out between the save and the rest");
  // One sender each, each with the id it always had.
  assert.equal(route.match(/sendCAPIEvent\(/g)?.length, 2);
  assert.match(route, /sendCAPIEvent\("QuizComplete", \{\s*eventId: `quiz_\$\{leadId\}`,/);
  assert.match(route, /sendCAPIEvent\("Lead", \{\s*eventId: leadEventId,/);
  assert.match(route, /const leadEventId = str\(payload\.leadEventId\);/);
  // A kept lead is never sent her first message from the route.
  const keptBranch = route.slice(route.indexOf("} else {", lost), fence);
  assert.match(keptBranch, /welcomeQueued = true;/);
  assert.ok(route.indexOf("if (welcomeQueued) {") < route.indexOf("await sendQuizResult("));
  // The reply: her usual one (lib/quiz-lead-answer.ts, with the owner-test
  // key it carries since TRK-05), with queued added only when kept.
  assert.match(
    route,
    /return NextResponse\.json\(\s*queuedReply\(quizLeadAnswer\(\{ botCheck: unverified \? UNVERIFIED : undefined, ownerTest: isOwnerRouting\(metaRouting\) \}\), kept\),\s*\);/,
  );
  // Six since QZ-04: the number check adds one early refusal (invalid_phone).
  assert.equal(route.match(/NextResponse\.json\(/g)?.length, 6, "bad_json, missing fields, invalid phone, bot check, lost, and the one answer");
  // The D1 row is settled after her answer has gone.
  assert.match(route, /after\(async \(\) => \{\s*await markLeadWritten\(await getLedgerDb\(\), outboxId, Date\.now\(\)\);\s*\}\);/);
});

test("the timed run rides the 15-minute job, after the Meta resends, never on a dry run, with the switch read from the environment", () => {
  const route = src("app/api/cron/meta-retry/route.ts");
  const call = route.indexOf("await runLeadOutbox(");
  assert.ok(call > route.indexOf("await runMetaRetry("), "after the Meta resends");
  assert.ok(call > route.indexOf("await purgeBookingHints("), "after the purge");
  assert.ok(route.lastIndexOf("if (!dryRun) {", call) > route.indexOf("await purgeBookingHints("), "only when not a dry run");
  assert.match(route, /queueWelcome: outboxWelcomeOn\(process\.env\.LEAD_OUTBOX_WELCOME\)/);
  assert.match(route, /return NextResponse\.json\(\{ ok: true, dryRun, \.\.\.run, hintsPurged \}\);/, "its answer is unchanged");
  // No new timed trigger, and the five-minute poll is not involved.
  assert.match(src("custom-worker.js"), /"\*\/15 \* \* \* \*": \[[^\]]*"\/api\/cron\/meta-retry"/);
  assert.doesNotMatch(src("app/api/cron/payment-reminder/route.ts"), /lead-outbox|runLeadOutbox/);
});

// ── What is stored ──────────────────────────────────────────────────────────

test("what is stored is what her row is built from: no bot-check token, no Meta event id, and of her click ids only the two strings her cells are written from", async (t) => {
  const picked = leadRowPayload(POSTED);
  const json = JSON.stringify(picked);
  for (const absent of ["turnstileToken", "token-for-the-bot-check", "leadEventId", "lead_test_event_1", '"fbc"', '"fbp"', "fb.1.1.test", "fb.1.2.test", "decidesAlone"]) {
    assert.ok(!json.includes(absent), `${absent} is stored`);
  }
  assert.deepEqual(Object.keys(picked.attribution ?? {}).sort(), [...LEAD_ROW_ATTRIBUTION_FIELDS].sort());

  // The whole stored copy, read back from D1: her answers, and beside them
  // the two click-id strings decided when she submitted. Nothing else.
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet(HEADER_WITH_CLICK_IDS);
  sheet.state.failing = true;
  const posted: Posted = { ...POSTED, attribution: { ...POSTED.attribution, fbc: "not a cookie value", fbp: PAGE_FBP } };
  await submit(o.db, sheet, { posted, cookies: { fbc: COOKIE_FBC, fbp: COOKIE_FBP } });
  const text = o.rows()[0].payload_json ?? "";
  const kept = JSON.parse(text) as Record<string, unknown>;
  assert.deepEqual(Object.keys(kept).sort(), ["at", "clickIds", "payload", "unverified", "v"]);
  assert.deepEqual(kept.clickIds, { fbc: COOKIE_FBC, fbp: PAGE_FBP }, "one fbc and one fbp: the two her cells are written from");
  assert.deepEqual(kept.payload, leadRowPayload(posted));
  for (const absent of ["not a cookie value", COOKIE_FBP, "token-for-the-bot-check", "lead_test_event_1"]) {
    assert.ok(!text.includes(absent), `${absent} is stored`);
  }
  // A value that is not Meta's cookie format is never stored, whatever its length.
  assert.deepEqual(pickClickIds({ fbc: ["x".repeat(5000)], fbp: ["<script>", "fb.1.2.test"] }), {});
  // Text is trimmed and capped the way the writer caps it; blanks are left out.
  const long = leadRowPayload({ name: `  ${"x".repeat(900)}  `, city: "   ", leadScore: Number.NaN });
  assert.equal(long.name?.length, 500);
  assert.equal("city" in long, false);
  assert.equal("leadScore" in long, false);
  assert.deepEqual(leadRowPayload({}), {});
});

test("the field lists hold every field the writer reads, so nothing her row needs is left out of D1", () => {
  const code = src("lib/quiz-lead-row.ts");
  const writer = code.slice(code.indexOf("export async function writeQuizLeadRow("));
  const attribution = new Set([...writer.matchAll(/payload\.attribution\?\.(\w+)/g)].map((m) => m[1]));
  const fields = new Set([...writer.matchAll(/payload\.(\w+)/g)].map((m) => m[1]));
  fields.delete("attribution");
  assert.ok(fields.size > 15 && attribution.size > 5, "the scan found the writer");
  assert.deepEqual([...fields].sort(), [...LEAD_ROW_TEXT_FIELDS, ...LEAD_ROW_NUMBER_FIELDS].sort());
  assert.deepEqual([...attribution].sort(), [...LEAD_ROW_ATTRIBUTION_FIELDS].sort());
});

test("nothing logs a stored submission, and no route hands the table out", () => {
  for (const f of ["lib/lead-outbox.ts", "lib/lead-outbox-run.ts"]) {
    for (const line of src(f).split("\n").filter((l) => /console\.(log|warn|error|info)\(/.test(l))) {
      assert.doesNotMatch(line, /payload|lead\.stored|stored\.|JSON\.stringify/, `${f}: ${line.trim()}`);
    }
  }
  // The table is named only in the store itself.
  const store = src("lib/lead-outbox.ts");
  assert.doesNotMatch(src("lib/lead-outbox-run.ts"), /lead_outbox\b.*(SELECT|INSERT|UPDATE)/i);
  const reads = [...store.matchAll(/SELECT[^`]*FROM lead_outbox/g)].map((m) => m[0]);
  assert.equal(reads.length, 2, "the timed run's list and the counts");
  assert.equal(
    reads.filter((q) => /payload_json(?! IS (NOT )?NULL)/.test(q)).length,
    1,
    "one read of the stored text, the timed run's own list; the counts only ask whether it is there",
  );
  for (const f of ["app/api/quiz-lead/route.ts", "app/api/cron/meta-retry/route.ts", "app/api/lead-status/route.ts"]) {
    assert.doesNotMatch(src(f), /payload_json|FROM lead_outbox/, f);
  }
});

test("the table made at run time is the table in migrations/0024", async (t) => {
  const a = await openDb();
  const b = await openDb();
  if (!a || !b) return t.skip("node:sqlite unavailable");
  for (const sql of LEAD_OUTBOX_DDL) a.sqlite.exec(sql);
  b.sqlite.exec(src("migrations/0024_lead_outbox.sql"));
  const shape = (db: SqliteDb) => ({
    columns: db.prepare("PRAGMA table_info(lead_outbox)").all().map(plain),
    indexes: db.prepare("SELECT name, tbl_name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(plain),
    indexColumns: db.prepare("PRAGMA index_info(idx_lead_outbox_status)").all().map(plain),
  });
  assert.deepEqual(shape(a.sqlite), shape(b.sqlite));
  assert.equal((shape(a.sqlite).columns as unknown[]).length, 9);
  // The status rule is the same in both: anything else is refused.
  for (const db of [a.sqlite, b.sqlite]) {
    assert.throws(() => db.exec(`INSERT INTO lead_outbox (id, lead_id, status, received_at) VALUES ('x:1', 'x', 'waiting', 1)`));
    db.exec(`INSERT INTO lead_outbox (id, lead_id, status, received_at) VALUES ('x:1', 'x', 'pending', 1)`);
  }
});

// ── Health numbers and the nightly sentence ─────────────────────────────────

test("the counts: waiting, given up and still recoverable, and the age of the oldest waiting one", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeadsSheet();
  sheet.state.failing = true;
  await submit(o.db, sheet, { at: NOW - 50 * MINUTE });
  await submit(o.db, sheet, { at: NOW - 5 * MINUTE, posted: { ...POSTED, leadId: "dq_1796800000001_test02" } });
  await submit(o.db, sheet, { at: NOW - 9 * DAY, posted: { ...POSTED, leadId: "dq_1796800000002_test03" } });
  o.sqlite.exec(`UPDATE lead_outbox SET status = 'dead' WHERE received_at < ${NOW - 8 * DAY}`);
  const counts = await leadOutboxCounts(o.db, NOW);
  assert.deepEqual(counts, { pending: 2, dead: 1, oldestPendingMinutes: 50 });
  assert.equal(leadOutboxLine(counts), "Leads waiting for the sheet: 2. Could not be written: 1.");
  assert.equal(leadOutboxLine({ pending: 0, dead: 0, oldestPendingMinutes: null }), "Leads waiting for the sheet: 0. Could not be written: 0.");
  // "Could not count" is never shown as zero.
  assert.equal(await leadOutboxCounts(null, NOW), null);
  assert.equal(await leadOutboxCounts(brokenDb(), NOW), null);
  assert.equal(leadOutboxLine(null), "Leads waiting for the sheet: could not be counted.");
  // Counts only: the answer has no lead id and no stored text.
  assert.deepEqual(Object.keys(counts ?? {}).sort(), ["dead", "oldestPendingMinutes", "pending"]);
});

// ── The browser: when a submission counts, and when the post is repeated ────

const answer = (status: number, body: unknown = { ok: true }) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("leadCounted: 200 counts, 200 queued counts, 500 does not, 403 does not", async () => {
  assert.equal(COUNT_LEAD_ON_SERVER_ERROR, false);
  assert.equal(await leadCountedFrom(answer(200)), true);
  assert.equal(await leadCountedFrom(answer(200, { ok: true, queued: true })), true);
  assert.equal(await leadCountedFrom(answer(500, { error: "sheet_write_failed" })), false);
  assert.equal(await leadCountedFrom(answer(503)), false);
  assert.equal(await leadCountedFrom(answer(403, { error: "bot_check_failed" })), false);
  // Unchanged: an unverified save does not count, an unreadable 200 does.
  assert.equal(await leadCountedFrom(answer(200, { ok: true, botCheck: "unverified" })), false);
  assert.equal(await leadCountedFrom(answer(200, { ok: true, botCheck: "unverified", queued: true })), false);
  assert.equal(await leadCountedFrom(new Response("not json", { status: 200 })), true);
  // The widget's two functions are these rules and nothing more.
  const widget = src("app/components/TurnstileWidget.tsx");
  assert.match(widget, /export async function leadCounted\(res: Response\): Promise<boolean> \{\s*return leadCountedFrom\(res\);\s*\}/);
  assert.match(widget, /Promise<Response> \{\s*return postJsonWithBotCheck\(bot, url, body\);\s*\}/);
});

/** A bot check that hands out numbered tokens and counts its resets. */
function fakeBot(enabled: boolean) {
  const seen = { tokens: 0, resets: 0 };
  return {
    seen,
    bot: {
      enabled,
      getToken: async () => `token-${++seen.tokens}`,
      reset: () => {
        seen.resets++;
      },
    },
  };
}

function fakeFetch(answers: (number | Error)[]) {
  const bodies: string[] = [];
  const sleeps: number[] = [];
  let n = 0;
  return {
    bodies,
    sleeps,
    io: {
      fetchImpl: async (_url: string, init: RequestInit) => {
        bodies.push(String(init.body));
        const next = answers[Math.min(n++, answers.length - 1)];
        if (next instanceof Error) throw next;
        return answer(next);
      },
      sleep: async (ms: number) => {
        sleeps.push(ms);
      },
    },
  };
}

const BODY = { leadId: LEAD, leadEventId: "lead_test_event_1", name: "Test Lead" };

test("postWithBotCheck: none on 200, two retries on 500 after 1 and 3 seconds, the same body every time", async () => {
  assert.deepEqual([...POST_RETRY_WAITS_MS], [1000, 3000]);

  const ok = fakeFetch([200]);
  assert.equal((await postJsonWithBotCheck(fakeBot(false).bot, "/api/quiz-lead", BODY, ok.io)).status, 200);
  assert.equal(ok.bodies.length, 1);
  assert.deepEqual(ok.sleeps, []);
  assert.equal(ok.bodies[0], JSON.stringify(BODY), "with the bot check off the body is exactly what was passed");

  const down = fakeFetch([500]);
  assert.equal((await postJsonWithBotCheck(fakeBot(false).bot, "/api/quiz-lead", BODY, down.io)).status, 500);
  assert.equal(down.bodies.length, 3, "one try and two retries");
  assert.deepEqual(down.sleeps, [1000, 3000]);
  assert.equal(new Set(down.bodies).size, 1, "the same lead id and the same Meta event id on every try");

  const recovers = fakeFetch([502, 200]);
  assert.equal((await postJsonWithBotCheck(fakeBot(false).bot, "/api/quiz-lead", BODY, recovers.io)).status, 200);
  assert.equal(recovers.bodies.length, 2);
  assert.deepEqual(recovers.sleeps, [1000]);

  for (const status of [400, 403, 404]) {
    const refused = fakeFetch([status]);
    assert.equal((await postJsonWithBotCheck(fakeBot(false).bot, "/api/quiz-lead", BODY, refused.io)).status, status);
    assert.equal(refused.bodies.length, 1, `a ${status} is not repeated with the bot check off`);
  }
});

test("postWithBotCheck: a request that gets no answer is retried the same way, and the last failure is the caller's", async () => {
  const flaky = fakeFetch([new TypeError("Failed to fetch"), 200]);
  assert.equal((await postJsonWithBotCheck(fakeBot(false).bot, "/api/quiz-lead", BODY, flaky.io)).status, 200);
  assert.deepEqual(flaky.sleeps, [1000]);

  const offline = fakeFetch([new TypeError("Failed to fetch")]);
  await assert.rejects(postJsonWithBotCheck(fakeBot(false).bot, "/api/quiz-lead", BODY, offline.io), /Failed to fetch/);
  assert.equal(offline.bodies.length, 3);
  assert.deepEqual(offline.sleeps, [1000, 3000]);
});

test("postWithBotCheck with the bot check on: a fresh token per try, and the one 403 retry it always had", async () => {
  const b = fakeBot(true);
  const down = fakeFetch([500]);
  await postJsonWithBotCheck(b.bot, "/api/quiz-lead", BODY, down.io);
  assert.deepEqual(down.bodies.map((x) => JSON.parse(x).turnstileToken), ["token-1", "token-2", "token-3"]);
  assert.equal(b.seen.resets, 3);
  for (const x of down.bodies) assert.deepEqual({ ...JSON.parse(x), turnstileToken: undefined }, { ...BODY, turnstileToken: undefined });

  const once = fakeFetch([403, 200]);
  assert.equal((await postJsonWithBotCheck(fakeBot(true).bot, "/api/quiz-lead", BODY, once.io)).status, 200);
  assert.equal(once.bodies.length, 2);
  assert.deepEqual(once.sleeps, [], "the 403 retry does not wait");

  const refused = fakeFetch([403]);
  assert.equal((await postJsonWithBotCheck(fakeBot(true).bot, "/api/quiz-lead", BODY, refused.io)).status, 403);
  assert.equal(refused.bodies.length, 2, "a second refusal is final");
});

/** What `keepalive` was on each request. */
async function keepaliveOf(body: Record<string, unknown>, answers: (number | Error)[] = [200], bot = fakeBot(false).bot) {
  const seen: boolean[] = [];
  const io = fakeFetch(answers).io;
  const fetchImpl = (url: string, init: RequestInit) => {
    seen.push(init.keepalive === true);
    return io.fetchImpl(url, init);
  };
  await postJsonWithBotCheck(bot, "/api/quiz-lead", body, { ...io, fetchImpl });
  return seen;
}

test("A1 the quiz post outlives the page: keepalive on every try the server answered", async () => {
  assert.deepEqual(await keepaliveOf(POSTED), [true]);
  assert.deepEqual(await keepaliveOf(POSTED, [500, 502, 200]), [true, true, true]);
  assert.deepEqual(await keepaliveOf(POSTED, [403, 200], fakeBot(true).bot), [true, true]);
});

test("A1 a body near the browser's 64 KB for keepalive goes without it, counted in bytes and with the token", async () => {
  const LIMIT = 64 * 1024;
  assert.deepEqual(await keepaliveOf({ ...POSTED, note: "x".repeat(20_000) }), [true]);
  for (const size of [LIMIT - 2_000, LIMIT, LIMIT * 3]) assert.deepEqual(await keepaliveOf({ note: "x".repeat(size) }), [false], String(size));
  // 22,000 Devanagari letters are 66,000 bytes.
  assert.deepEqual(await keepaliveOf({ note: "\u0905".repeat(22_000) }), [false]);
  const bigToken = { ...fakeBot(true).bot, getToken: async () => "t".repeat(LIMIT) };
  assert.deepEqual(await keepaliveOf(POSTED, [200], bigToken), [false]);
});

test("A1 a try that got no answer is followed by a plain one, so a browser that refused keepalive still posts her", async () => {
  assert.deepEqual(await keepaliveOf(POSTED, [new TypeError("Failed to fetch"), 500, 200]), [true, false, false]);
});

// ── /api/lead-status: one sheet read a minute ───────────────────────────────

test("lead-status cache: two calls inside 60 seconds make one sheet read; a call after 61 seconds makes a second", async () => {
  let clock = NOW;
  let reads = 0;
  const cache = timedCache<string[][]>(60_000, () => clock);
  const load = async () => {
    reads++;
    return [["Timestamp", "Lead ID"], [AT, `${LEAD}_${reads}`]];
  };
  const first = await cache.get(load);
  clock = NOW + 59_000;
  const second = await cache.get(load);
  assert.equal(reads, 1);
  assert.equal(second, first, "the held copy, not a new read");
  clock = NOW + 61_000;
  const third = await cache.get(load);
  assert.equal(reads, 2);
  assert.equal(third[1][1], `${LEAD}_2`);
  // The minute is counted from the read that filled it.
  clock = NOW + 61_000 + 59_000;
  await cache.get(load);
  assert.equal(reads, 2);
});

test("lead-status cache: a failed read is not kept, calls in flight share one read, and a clock set back is not trusted", async () => {
  let clock = NOW;
  let reads = 0;
  const cache = timedCache<number>(60_000, () => clock);
  await assert.rejects(cache.get(async () => {
    reads++;
    throw new Error("the sheet did not answer");
  }));
  assert.equal(await cache.get(async () => ++reads), 2, "the next call reads again");

  const shared = timedCache<number>(60_000, () => clock);
  let slow = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const load = async () => {
    slow++;
    await held;
    return slow;
  };
  const both = Promise.all([shared.get(load), shared.get(load)]);
  release();
  assert.deepEqual(await both, [1, 1]);
  assert.equal(slow, 1);

  clock = NOW - 5_000;
  assert.equal(await shared.get(async () => 7), 7, "a clock that went backwards reads again");
  shared.clear();
  assert.equal(await shared.get(async () => 9), 9);
});

test("/api/lead-status reuses its sheet read for 60 seconds, in memory only, and its answer is unchanged", () => {
  const route = src("app/api/lead-status/route.ts");
  assert.match(route, /const SHEET_REUSE_MS = 60_000;/);
  assert.match(route, /const leadsRows = timedCache<string\[\]\[\]>\(SHEET_REUSE_MS\);/);
  assert.match(route, /const all = await leadsRows\.get\(async \(\) => \{/);
  assert.match(route, /return NextResponse\.json\(leadStatusFrom\(all, leadId\)\);/);
  assert.match(route, /!A1:DZ`/);
  assert.doesNotMatch(route, /export const revalidate/);
  assert.match(route, /export const dynamic = "force-dynamic";/);
  // The id is still refused before anything is read, cached or not.
  assert.ok(route.indexOf("isLeadIdShape(") < route.indexOf("leadsRows.get("));
  // The read fails inside the route's own try: an error still answers "unknown".
  assert.ok(route.indexOf("try {") < route.indexOf("leadsRows.get(") && route.indexOf("leadsRows.get(") < route.indexOf("} catch (err) {"));
});
