/**
 * lib/report-markers.ts — SERVER ONLY. The numbers read from her blood report,
 * for the Blocker Map and the Root Cause page, and the queue of reports
 * waiting to be read. D1 (thyroid-ledger), migrations/0031_report_markers.sql.
 *
 * Two tables:
 *   report_markers        one row per saved report file (its Drive file id).
 *                         lib/report-save queues it ('queued'); the five-minute
 *                         job (lib/jobs/report-read) reads it and sets
 *                         'verified' with the markers, or 'needs_check' with a
 *                         reason (lib/report-read NEEDS_CHECK_REASONS).
 *   report_read_notices   one row per phone: when the report-ask message that
 *                         carries the report-reading sentence went out, and
 *                         the version of that sentence. A report received at
 *                         or after that moment is her consent to the reading.
 *
 * READERS
 *   getReportMarkers      the markers of her verified reports, newest first,
 *                         one per test name. Nothing unsure is ever returned.
 *   phoneKeysWithVerifiedReport
 *                         which of many phones have a verified report, in one
 *                         read per 50 phones (the Blocker Map job).
 *   reportMarkersFor      her status for the Root Cause page.
 *   reportsNeedingCheck   the needs_check rows, for the desk's "Needs you".
 *
 * Every function takes the database (or a `db` getter) so the tests run the
 * real SQL on node:sqlite. Each creates the tables itself the first time, so
 * this works before the migration is applied; a test holds the two equal.
 *
 * PRIVACY (migrations/0001): no name, phone or email. Her phone is stored only
 * as phone_key (lib/journey-store hashKey of "p:" + 10 digits). The printed
 * name on her report is never stored.
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { hashKey } from "./journey-store.ts";
import { CONSENT_WORDING } from "./consent-wording.ts";
import type { NeedsCheckReason } from "./report-read.ts";

export type VerifiedMarker = {
  name: string;
  value: number;
  unit: string;
  low: number | null;
  high: number | null;
  /** The report's date as printed, ISO yyyy-mm-dd. */
  reportDate: string;
};

export type ReportReadStatus = "queued" | "verified" | "needs_check";

/** A claim younger than this keeps a second run off the same report. */
export const READ_CLAIM_MS = 10 * 60 * 1000;
/** Runs that may fail to fetch or read one file before it is left to him. */
export const MAX_READ_ATTEMPTS = 3;

/** Same schema as migrations/0031_report_markers.sql (a test holds the two together). */
export const REPORT_MARKERS_DDL = [
  `CREATE TABLE IF NOT EXISTS report_markers (
    file_id      TEXT PRIMARY KEY,
    phone_key    TEXT NOT NULL,
    media_id     TEXT NOT NULL,
    mime         TEXT,
    received_at  INTEGER,
    queued_at    INTEGER NOT NULL,
    status       TEXT NOT NULL DEFAULT 'queued',
    reason       TEXT,
    attempts     INTEGER NOT NULL DEFAULT 0,
    claimed_at   INTEGER,
    read_at      INTEGER,
    model        TEXT,
    report_date  TEXT,
    markers      TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_report_markers_phone ON report_markers (phone_key)`,
  `CREATE INDEX IF NOT EXISTS idx_report_markers_status ON report_markers (status, queued_at)`,
  `CREATE TABLE IF NOT EXISTS report_read_notices (
    phone_key        TEXT PRIMARY KEY,
    wording_version  TEXT NOT NULL,
    sent_at          INTEGER NOT NULL
  )`,
];

/** Keyed by the binding, so a test's fresh database gets its tables too. */
const tablesReady = new WeakMap<D1Database, Promise<void>>();

function ensureTables(db: D1Database): Promise<void> {
  let ready = tablesReady.get(db);
  if (!ready) {
    ready = db.batch(REPORT_MARKERS_DDL.map((sql) => db.prepare(sql))).then(() => undefined);
    // A failed attempt is not remembered: the next call tries again.
    ready.catch(() => tablesReady.delete(db));
    tablesReady.set(db, ready);
  }
  return ready;
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));

// ── Written by others ───────────────────────────────────────────────────────

/**
 * A report saved to her Drive folder, queued for the next run. Called by
 * lib/report-save right after a save; a file already queued stays as it is.
 */
export async function queueReportRead(
  db: D1Database,
  r: { phoneKey: string; fileId: string; mediaId: string; mime: string | null; receivedAt: number | null; now: number },
): Promise<void> {
  await ensureTables(db);
  await db
    .prepare(
      `INSERT INTO report_markers (file_id, phone_key, media_id, mime, received_at, queued_at, status, attempts)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'queued', 0)
       ON CONFLICT(file_id) DO NOTHING`,
    )
    .bind(r.fileId, r.phoneKey, r.mediaId, r.mime, r.receivedAt, r.now)
    .run();
}

/**
 * The report-ask message carrying the report-reading sentence went to her.
 * Call it once that message is sent. The first time per sentence version is
 * kept, so a later ask does not move the moment her consent counts from.
 * True when the row is on record. Never throws.
 */
export async function recordReportReadingNotice(db: D1Database | null, phone: string, at: number): Promise<boolean> {
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (!db || digits.length < 10 || !Number.isFinite(at)) return false;
  try {
    await ensureTables(db);
    await db
      .prepare(
        `INSERT INTO report_read_notices (phone_key, wording_version, sent_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(phone_key) DO UPDATE SET wording_version = excluded.wording_version, sent_at = excluded.sent_at
         WHERE report_read_notices.wording_version <> excluded.wording_version`,
      )
      .bind(await hashKey(`p:${digits.slice(-10)}`), CONSENT_WORDING.report_reading.version, at)
      .run();
    return true;
  } catch (err) {
    console.error("[report-markers] notice not recorded:", errText(err));
    return false;
  }
}

// ── The job's queue ─────────────────────────────────────────────────────────

export type QueuedRead = {
  fileId: string;
  phoneKey: string;
  mediaId: string;
  mime: string | null;
  receivedAt: number | null;
  queuedAt: number;
  attempts: number;
};

type QueueRow = {
  file_id: string;
  phone_key: string;
  media_id: string;
  mime: string | null;
  received_at: number | null;
  queued_at: number;
  attempts: number;
};

const toQueued = (r: QueueRow): QueuedRead => ({
  fileId: String(r.file_id),
  phoneKey: String(r.phone_key),
  mediaId: String(r.media_id),
  mime: r.mime == null ? null : String(r.mime),
  receivedAt: num(r.received_at),
  queuedAt: Number(r.queued_at),
  attempts: Number(r.attempts ?? 0),
});

/** Queued reports no live run holds: fewest attempts first, then oldest. */
export async function queuedReads(db: D1Database, now: number, limit: number): Promise<QueuedRead[]> {
  await ensureTables(db);
  const { results } = await db
    .prepare(
      `SELECT file_id, phone_key, media_id, mime, received_at, queued_at, attempts FROM report_markers
       WHERE status = 'queued' AND (claimed_at IS NULL OR claimed_at <= ?1)
       ORDER BY attempts, queued_at LIMIT ?2`,
    )
    .bind(now - READ_CLAIM_MS, limit)
    .all<QueueRow>();
  return (results ?? []).map(toQueued);
}

/**
 * Take one queued report for this run, counting the attempt. False when
 * another run holds it or it is no longer queued. One statement decides.
 */
export async function claimRead(db: D1Database, fileId: string, now: number): Promise<boolean> {
  await ensureTables(db);
  const res = await db
    .prepare(
      `UPDATE report_markers SET claimed_at = ?2, attempts = attempts + 1
       WHERE file_id = ?1 AND status = 'queued' AND (claimed_at IS NULL OR claimed_at <= ?3)`,
    )
    .bind(fileId, now, now - READ_CLAIM_MS)
    .run();
  return Number(res?.meta?.changes ?? 0) > 0;
}

/** This run could not finish it: drop the claim, so a later run tries again. */
export async function releaseRead(db: D1Database, fileId: string): Promise<void> {
  await ensureTables(db);
  await db.prepare("UPDATE report_markers SET claimed_at = NULL WHERE file_id = ?1 AND status = 'queued'").bind(fileId).run();
}

export type ReadResult =
  | { status: "verified"; reportDate: string; markers: Omit<VerifiedMarker, "reportDate">[] }
  | { status: "needs_check"; reason: NeedsCheckReason };

/** The report's final state. Markers are stored for a verified report only. */
export async function finishRead(
  db: D1Database,
  fileId: string,
  result: ReadResult,
  at: { now: number; model: string | null },
): Promise<void> {
  await ensureTables(db);
  const verified = result.status === "verified";
  await db
    .prepare(
      `UPDATE report_markers
          SET status = ?2, reason = ?3, report_date = ?4, markers = ?5, read_at = ?6, model = ?7, claimed_at = NULL
        WHERE file_id = ?1`,
    )
    .bind(
      fileId,
      result.status,
      verified ? null : result.reason,
      verified ? result.reportDate : null,
      verified ? JSON.stringify(result.markers) : null,
      at.now,
      at.model,
    )
    .run();
}

/** Her notice: when the sentence went out, and which version. null when none is on record. */
export async function readNotice(db: D1Database, phoneKey: string): Promise<{ version: string; sentAt: number } | null> {
  await ensureTables(db);
  const r = await db
    .prepare("SELECT wording_version, sent_at FROM report_read_notices WHERE phone_key = ?1")
    .bind(phoneKey)
    .first<{ wording_version: string; sent_at: number }>();
  return r ? { version: String(r.wording_version), sentAt: Number(r.sent_at) } : null;
}

/** A yes to report reading under this version is in the consents table (lib/consent). */
export async function hasReadingConsent(db: D1Database, phoneKey: string, version: string): Promise<boolean> {
  try {
    const r = await db
      .prepare(
        `SELECT 1 AS yes FROM consents
         WHERE phone_key = ?1 AND kind = 'report_reading' AND wording_version = ?2 AND granted = 1 LIMIT 1`,
      )
      .bind(phoneKey, version)
      .first<{ yes: number }>();
    return Boolean(r);
  } catch {
    // No consents table yet: nothing is on record.
    return false;
  }
}

// ── Readers ─────────────────────────────────────────────────────────────────

type DbDeps = { db?: () => Promise<D1Database | null> };

function parseMarkers(json: unknown, reportDate: string): VerifiedMarker[] {
  let list: unknown;
  try {
    list = JSON.parse(String(json ?? "[]"));
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: VerifiedMarker[] = [];
  for (const m of list as Record<string, unknown>[]) {
    const value = Number(m?.value);
    if (!m || typeof m.name !== "string" || !Number.isFinite(value)) continue;
    out.push({ name: m.name, value, unit: String(m.unit ?? ""), low: num(m.low), high: num(m.high), reportDate });
  }
  return out;
}

/**
 * The markers of her verified reports: from the newest report first, one per
 * test name, so a two-page report gives both pages and a newer report's value
 * replaces an older one. [] when nothing is verified or D1 cannot be read.
 */
export async function getReportMarkers(phoneKey: string, deps: DbDeps = {}): Promise<VerifiedMarker[]> {
  const db = await (deps.db ?? getLedgerDb)();
  if (!db || !phoneKey) return [];
  try {
    await ensureTables(db);
    const { results } = await db
      .prepare(
        `SELECT report_date, markers FROM report_markers
         WHERE phone_key = ?1 AND status = 'verified'
         ORDER BY report_date DESC, read_at DESC`,
      )
      .bind(phoneKey)
      .all<{ report_date: string; markers: string }>();
    const seen = new Set<string>();
    const out: VerifiedMarker[] = [];
    for (const r of results ?? []) {
      for (const m of parseMarkers(r.markers, String(r.report_date ?? ""))) {
        const k = m.name.trim().toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(m);
      }
    }
    return out;
  } catch (err) {
    console.error("[report-markers] read failed:", errText(err));
    return [];
  }
}

/**
 * The phone keys among these that have at least one verified report: one
 * SELECT per 50 keys. Throws when D1 cannot be read, so the caller decides
 * nothing from a failed read.
 */
export async function phoneKeysWithVerifiedReport(db: D1Database, phoneKeys: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const keys = [...new Set(phoneKeys.filter(Boolean))];
  if (!keys.length) return out;
  await ensureTables(db);
  for (let i = 0; i < keys.length; i += 50) {
    const part = keys.slice(i, i + 50);
    const marks = part.map((_, j) => `?${j + 1}`).join(", ");
    const { results } = await db
      .prepare(`SELECT DISTINCT phone_key FROM report_markers WHERE status = 'verified' AND phone_key IN (${marks})`)
      .bind(...part)
      .all<{ phone_key: string }>();
    for (const r of results ?? []) out.add(String(r.phone_key));
  }
  return out;
}

export type HerReportStatus = {
  /** "none": no report of hers is queued or read. */
  status: ReportReadStatus | "none";
  /** Set when status is "needs_check": the newest report's reason. */
  reason: NeedsCheckReason | null;
  /** Her verified markers; [] unless status is "verified". */
  markers: VerifiedMarker[];
};

/**
 * Her status for the Root Cause page: "verified" when any report of hers is,
 * else the newest report's own status.
 */
export async function reportMarkersFor(phoneKey: string, deps: DbDeps = {}): Promise<HerReportStatus> {
  const markers = await getReportMarkers(phoneKey, deps);
  if (markers.length) return { status: "verified", reason: null, markers };
  const db = await (deps.db ?? getLedgerDb)();
  if (!db || !phoneKey) return { status: "none", reason: null, markers: [] };
  try {
    await ensureTables(db);
    const r = await db
      .prepare(
        `SELECT status, reason FROM report_markers WHERE phone_key = ?1 AND status IN ('queued', 'needs_check')
         ORDER BY queued_at DESC LIMIT 1`,
      )
      .bind(phoneKey)
      .first<{ status: string; reason: string | null }>();
    if (!r) return { status: "none", reason: null, markers: [] };
    const status: ReportReadStatus = r.status === "needs_check" ? "needs_check" : "queued";
    return { status, reason: status === "needs_check" ? ((r.reason ?? null) as NeedsCheckReason | null) : null, markers: [] };
  } catch (err) {
    console.error("[report-markers] status read failed:", errText(err));
    return { status: "none", reason: null, markers: [] };
  }
}

export type ReportNeedingCheck = { phoneKey: string; fileId: string; reason: NeedsCheckReason; receivedAt: number | null };

/** Reports the rules would not pass, newest first, for the desk's "Needs you". [] when D1 cannot be read. */
export async function reportsNeedingCheck(deps: DbDeps & { limit?: number } = {}): Promise<ReportNeedingCheck[]> {
  const db = await (deps.db ?? getLedgerDb)();
  if (!db) return [];
  try {
    await ensureTables(db);
    const { results } = await db
      .prepare(
        `SELECT phone_key, file_id, reason, received_at FROM report_markers WHERE status = 'needs_check'
         ORDER BY COALESCE(received_at, queued_at) DESC LIMIT ?1`,
      )
      .bind(deps.limit ?? 20)
      .all<{ phone_key: string; file_id: string; reason: string; received_at: number | null }>();
    return (results ?? []).map((r) => ({
      phoneKey: String(r.phone_key),
      fileId: String(r.file_id),
      reason: String(r.reason) as NeedsCheckReason,
      receivedAt: num(r.received_at),
    }));
  } catch (err) {
    console.error("[report-markers] needs-check read failed:", errText(err));
    return [];
  }
}
