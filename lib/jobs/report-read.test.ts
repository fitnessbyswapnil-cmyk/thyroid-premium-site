/**
 * lib/jobs/report-read.ts: one queued report per run, end to end on
 * node:sqlite: consent, the (fake) file, the (fake) API client, the rules,
 * and what lands in D1. Every person, file and extraction is made up; no
 * WhatsApp, Drive or Anthropic call is made.
 */
import test from "node:test";
import { stopListOf } from "./types.ts";
import assert from "node:assert/strict";
import { runReportReadJobs, herRows, type Fetched, type ReportReadDeps } from "./report-read.ts";
import type { JobCtx } from "./types.ts";
import { queueReportRead, recordReportReadingNotice, getReportMarkers } from "../report-markers.ts";
import { CONSENT_WORDING, consentRow, recordConsent } from "../consent.ts";
import { hashKey } from "../journey-store.ts";
import type { ReportExtraction, ReportReadClient } from "../report-read.ts";
import type { D1Database, D1PreparedStatement } from "../ledger.ts";

// 12 Dec 2026, 11:30 IST.
const NOW = Date.parse("2026-12-12T06:00:00Z");
const PHONE = "9999900001";
const LEAD_ID = "dq_1765000000000_testlead";
const FILE = "FILEaaaaaaaaaaaa";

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
  const rows = (table: string) => sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().map(plain) as Record<string, unknown>[];
  return { db, rows };
}

// ── Fixtures ────────────────────────────────────────────────────────────────

const SHEET: JobCtx["sheet"] = {
  header: ["Timestamp", "Lead ID", "Name", "Phone"],
  rows: [
    ["2026-12-01", "dq_1764000000000_someone", "Test Owner", "+91 99999 00009"],
    ["2026-12-05", LEAD_ID, "Test Lead", `+91 ${PHONE}`],
  ],
};

const GOOD: ReportExtraction = {
  patient_name_printed: "MRS. TEST LEAD",
  lab_name: "Example Diagnostics",
  report_date: "2026-11-20",
  markers: [
    { marker: "TSH", value: "6.8", unit: "uIU/mL", ref_low: "0.4", ref_high: "4.2", ref_text: "0.4 - 4.2", flag: "normal" },
    { marker: "Haemoglobin", value: "11.2", unit: "g/dL", ref_low: "12", ref_high: "15.5", ref_text: "12 - 15.5", flag: "low" },
  ],
};
const WRONG_NAME: ReportExtraction = { ...GOOD, patient_name_printed: "MR. OTHER PERSON" };
const OLD: ReportExtraction = { ...GOOD, report_date: "2025-08-14" };
const NOT_A_REPORT: ReportExtraction = { patient_name_printed: "", lab_name: "", report_date: "", markers: [] };
const NO_RANGE: ReportExtraction = {
  ...GOOD,
  markers: [...GOOD.markers, { marker: "Vitamin D", value: "18", unit: "ng/mL", ref_low: "", ref_high: "", ref_text: "", flag: "unknown" }],
};

type World = {
  db: D1Database;
  rows: (table: string) => Record<string, unknown>[];
  deps: Partial<ReportReadDeps>;
  ctx: JobCtx;
  calls: { api: Record<string, unknown>[]; files: string[]; dbOpened: number };
  logs: string[];
};

/**
 * A queued report from Test Lead. `notice` false: the report-ask sentence
 * never went to her. `reply` is what the fake API returns, or an Error to throw.
 */
async function world(o: {
  reply?: ReportExtraction | Error | null;
  notice?: boolean;
  noticeAt?: number;
  receivedAt?: number;
  file?: Fetched;
  apiKey?: string;
  dryRun?: boolean;
} = {}): Promise<World | null> {
  const opened = await openDb();
  if (!opened) return null;
  const { db, rows } = opened;
  const phoneKey = await hashKey(`p:${PHONE}`);
  if (o.notice !== false) await recordReportReadingNotice(db, `91${PHONE}`, o.noticeAt ?? NOW - 2 * 3_600_000);
  await queueReportRead(db, { phoneKey, fileId: FILE, mediaId: "100000000001", mime: "image/jpeg", receivedAt: o.receivedAt ?? NOW - 3_600_000, now: NOW - 3_000_000 });

  const calls: World["calls"] = { api: [], files: [], dbOpened: 0 };
  const logs: string[] = [];
  const reply = o.reply === undefined ? GOOD : o.reply;
  const client = {
    messages: {
      parse: async (params: Record<string, unknown>) => {
        calls.api.push(params);
        if (reply instanceof Error) throw reply;
        return { stop_reason: reply ? "end_turn" : "refusal", parsed_output: reply };
      },
    },
  } as unknown as ReportReadClient;
  const deps: Partial<ReportReadDeps> = {
    apiKey: () => ("apiKey" in o ? o.apiKey : "test-key-not-real"),
    model: () => "model-under-test",
    client: () => client,
    fetchFile: async (mediaId) => {
      calls.files.push(mediaId);
      return o.file ?? { ok: true, bytes: new Uint8Array([1, 2, 3]), mimeType: "image/jpeg" };
    },
    log: (line) => logs.push(line),
  };
  const ctx: JobCtx = {
    now: NOW,
    dryRun: o.dryRun ?? false,
    takeSend: () => true,
    db: async () => (calls.dbOpened++, db),
    sheet: SHEET,
    optedOut: stopListOf(),
    messagesOff: new Set(),
  };
  return { db, rows, deps, ctx, calls, logs };
}

const reportRow = (w: World) => w.rows("report_markers")[0];

// ── The cases the owner asked for ───────────────────────────────────────────

test("a good report is verified, its markers stored by phone key, and her consent recorded", async (t) => {
  const w = await world();
  if (!w) return t.skip("node:sqlite unavailable");
  const r = await runReportReadJobs(w.ctx, w.deps);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.items, [{ who: "…0001", action: "verified", detail: "2 markers" }]);
  assert.equal(w.calls.api.length, 1);
  assert.equal((w.calls.api[0] as { model: string }).model, "model-under-test");

  const row = reportRow(w);
  assert.equal(row.status, "verified");
  assert.equal(row.reason, null);
  assert.equal(row.report_date, "2026-11-20");
  assert.equal(row.model, "model-under-test");
  assert.equal(row.claimed_at, null);
  const stored = JSON.stringify(w.rows("report_markers"));
  assert.ok(!stored.includes("TEST LEAD") && !stored.includes("Test Lead"), "the printed name is never stored");
  assert.ok(!stored.includes("Example Diagnostics"), "nor the lab");
  assert.ok(!stored.includes("flag"), "nor the model's flag");

  const markers = await getReportMarkers(await hashKey(`p:${PHONE}`), { db: async () => w.db });
  assert.deepEqual(markers, [
    { name: "TSH", value: 6.8, unit: "uIU/mL", low: 0.4, high: 4.2, reportDate: "2026-11-20" },
    { name: "Haemoglobin", value: 11.2, unit: "g/dL", low: 12, high: 15.5, reportDate: "2026-11-20" },
  ]);

  const consents = w.rows("consents");
  assert.equal(consents.length, 1);
  assert.equal(consents[0].kind, "report_reading");
  assert.equal(consents[0].wording_version, CONSENT_WORDING.report_reading.version);
  assert.equal(consents[0].granted, 1);
  assert.equal(consents[0].lead_id, LEAD_ID);
  assert.equal(consents[0].source, "whatsapp_report");

  assert.ok(w.logs.every((l) => !l.includes(PHONE) && !/Test|LEAD|6\.8/.test(l)), "logs carry no phone, name or value");
});

test("a report with someone else's name needs a check and stores no markers", async (t) => {
  const w = await world({ reply: WRONG_NAME });
  if (!w) return t.skip("node:sqlite unavailable");
  const r = await runReportReadJobs(w.ctx, w.deps);
  assert.deepEqual(r.items, [{ who: "…0001", action: "needs_check", detail: "name_mismatch" }]);
  assert.equal(reportRow(w).status, "needs_check");
  assert.equal(reportRow(w).reason, "name_mismatch");
  assert.equal(reportRow(w).markers, null);
  assert.deepEqual(await getReportMarkers(await hashKey(`p:${PHONE}`), { db: async () => w.db }), []);
});

test("a report older than 12 months needs a check", async (t) => {
  const w = await world({ reply: OLD });
  if (!w) return t.skip("node:sqlite unavailable");
  await runReportReadJobs(w.ctx, w.deps);
  assert.equal(reportRow(w).status, "needs_check");
  assert.equal(reportRow(w).reason, "too_old");
});

test("a photo that is not a lab report needs a check", async (t) => {
  const w = await world({ reply: NOT_A_REPORT });
  if (!w) return t.skip("node:sqlite unavailable");
  await runReportReadJobs(w.ctx, w.deps);
  assert.equal(reportRow(w).reason, "not_a_lab_report");
});

test("a value without a printed range holds the report back", async (t) => {
  const w = await world({ reply: NO_RANGE });
  if (!w) return t.skip("node:sqlite unavailable");
  await runReportReadJobs(w.ctx, w.deps);
  assert.equal(reportRow(w).status, "needs_check");
  assert.equal(reportRow(w).reason, "no_range");
});

test("no consent: the file is never fetched or sent, and the report needs a check", async (t) => {
  for (const o of [{ notice: false }, { noticeAt: NOW - 3_000_000, receivedAt: NOW - 3_600_000 }]) {
    const w = await world(o);
    if (!w) return t.skip("node:sqlite unavailable");
    const r = await runReportReadJobs(w.ctx, w.deps);
    assert.deepEqual(r.items, [{ who: "…0001", action: "needs_check", detail: "no_consent" }], JSON.stringify(o));
    assert.equal(w.calls.files.length, 0, "not fetched");
    assert.equal(w.calls.api.length, 0, "not sent to the API");
    assert.equal(reportRow(w).reason, "no_consent");
    assert.equal(reportRow(w).model, null);
  }
});

test("no Leads row to record her consent against: no consent, nothing sent", async (t) => {
  const w = await world();
  if (!w) return t.skip("node:sqlite unavailable");
  const r = await runReportReadJobs({ ...w.ctx, sheet: { header: SHEET.header, rows: [SHEET.rows[0]] } }, w.deps);
  assert.equal(r.items[0].detail, "no_consent");
  assert.equal(r.items[0].who.startsWith("key "), true, "no phone to mask: the key's start");
  assert.equal(w.calls.api.length, 0);
});

test("a consent already on record is used, not stored twice", async (t) => {
  const w = await world();
  if (!w) return t.skip("node:sqlite unavailable");
  await recordConsent(w.db, await consentRow({ leadId: LEAD_ID, kind: "report_reading", granted: true, phone: PHONE, now: NOW - 7_200_000, source: "whatsapp_report" }));
  await runReportReadJobs(w.ctx, w.deps);
  assert.equal(reportRow(w).status, "verified");
  assert.equal(w.rows("consents").length, 1);
});

test("with ANTHROPIC_API_KEY unset the job is a logged no-op", async (t) => {
  for (const dryRun of [false, true]) {
    const w = await world({ apiKey: undefined, dryRun });
    if (!w) return t.skip("node:sqlite unavailable");
    const r = await runReportReadJobs(w.ctx, w.deps);
    assert.deepEqual(r, { job: "report-read", items: [], sent: 0, failed: 0, skipped: {} });
    assert.equal(w.calls.dbOpened, 0, "D1 not even opened");
    assert.equal(w.calls.api.length + w.calls.files.length, 0);
    assert.equal(reportRow(w).status, "queued");
    assert.equal(reportRow(w).attempts, 0);
    assert.deepEqual(w.logs, ["[report-read] ANTHROPIC_API_KEY is not set: no report read this run"]);
  }
});

// ── Dry run, retries, one a run ─────────────────────────────────────────────

test("a dry run lists what would be read and reads, claims and writes nothing", async (t) => {
  const w = await world({ dryRun: true });
  if (!w) return t.skip("node:sqlite unavailable");
  const r = await runReportReadJobs(w.ctx, w.deps);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].action, "would read this run");
  assert.equal(w.calls.api.length + w.calls.files.length, 0);
  const row = reportRow(w);
  assert.equal(row.status, "queued");
  assert.equal(row.attempts, 0);
  assert.equal(row.claimed_at, null);
  assert.equal(w.rows("report_markers").length, 1);
});

test("an API failure is tried on later runs, then left to him as unreadable", async (t) => {
  const w = await world({ reply: new Error("network down") });
  if (!w) return t.skip("node:sqlite unavailable");
  for (let run = 1; run <= 3; run++) {
    const r = await runReportReadJobs({ ...w.ctx, now: NOW + run * 5 * 60_000 }, w.deps);
    const want = run < 3 ? "retry_later" : "needs_check";
    assert.equal(r.items[0]?.action, want, `run ${run}`);
    assert.equal(r.failed, run < 3 ? 1 : 0);
  }
  assert.equal(reportRow(w).status, "needs_check");
  assert.equal(reportRow(w).reason, "unreadable");
  assert.equal(reportRow(w).attempts, 3);
});

test("a file WhatsApp no longer has, or one the API cannot read, is unreadable at once", async (t) => {
  const gone = await world({ file: { ok: false, final: true, why: "media_expired" } });
  if (!gone) return t.skip("node:sqlite unavailable");
  await runReportReadJobs(gone.ctx, gone.deps);
  assert.equal(reportRow(gone).reason, "unreadable");
  assert.equal(gone.calls.api.length, 0);

  const odd = await world({ file: { ok: true, bytes: new Uint8Array([1]), mimeType: "application/vnd.ms-excel" } });
  if (!odd) return t.skip("node:sqlite unavailable");
  await runReportReadJobs(odd.ctx, odd.deps);
  assert.equal(reportRow(odd).reason, "unreadable");
  assert.equal(odd.calls.api.length, 0);

  const refused = await world({ reply: null });
  if (!refused) return t.skip("node:sqlite unavailable");
  await runReportReadJobs(refused.ctx, refused.deps);
  assert.equal(reportRow(refused).reason, "unreadable");
  assert.equal(reportRow(refused).model, "model-under-test");
});

test("one report a run", async (t) => {
  const w = await world();
  if (!w) return t.skip("node:sqlite unavailable");
  await queueReportRead(w.db, { phoneKey: await hashKey(`p:${PHONE}`), fileId: "FILEbbbbbbbbbbbb", mediaId: "100000000002", mime: "image/png", receivedAt: NOW - 1000, now: NOW });
  await runReportReadJobs(w.ctx, w.deps);
  assert.equal(w.calls.api.length, 1);
  assert.deepEqual(w.rows("report_markers").map((r) => r.status), ["verified", "queued"]);
});

test("herRows finds her by phone key: newest Lead ID, every first name, columns by header", async () => {
  const sheet = {
    header: ["Phone", "x", "name", "LEAD ID"],
    rows: [[`91${PHONE}`, "", "Testa Lead", "sched_1765000000000_a"], ["+1 555", "", "Nobody", "dq_1"], [PHONE, "", "Test", "dq_1765100000000_b"]],
  };
  assert.deepEqual(await herRows(sheet, await hashKey(`p:${PHONE}`)), { phone: PHONE, leadId: "dq_1765100000000_b", firstNames: ["Test", "Testa"] });
  assert.equal(await herRows(sheet, await hashKey("p:9999900002")), null);
  assert.equal(await herRows({ header: ["Name"], rows: [] }, "k"), null);
});
