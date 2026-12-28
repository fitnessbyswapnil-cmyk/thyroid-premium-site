/**
 * lib/lead-outbox.ts — SERVER-ONLY. A quiz submission is put in D1 before the
 * Leads sheet is tried, so a sheet that cannot be written at that moment does
 * not cost the lead (SEC-06). Table lead_outbox, migrations/0024_lead_outbox.sql.
 *
 * THE LIFE OF A ROW
 *   pending  stored when she submits, before the sheet write.
 *   done     the sheet has her. The stored submission is erased in the same
 *            statement; only the lead id and the times stay.
 *   dead     seven days of tries did not get her into the sheet. The stored
 *            submission is kept so it can be recovered by hand, and erased
 *            thirty days after she submitted.
 *
 * In the normal case the request that stored the row marks it done a moment
 * later. Only when the sheet write failed does the row wait, and the timed run
 * (lib/lead-outbox-run.ts, from /api/cron/meta-retry) writes it.
 *
 * WHAT IS STORED, AND FOR HOW LONG
 * payload_json holds what her sheet row is built from: her name, number and
 * quiz answers (lib/quiz-lead-row.ts leadRowPayload), and the two click-id
 * strings her "FBC" and "FBP" cells are written from (`clickIds`: her Meta
 * click id and browser id, exactly as the route decided them when she
 * submitted, so a row written later carries the strings her events carried).
 * It is the only place in this database with a lead's own details, so:
 *   - it is erased the moment the sheet has her (normally within the same
 *     request), and at the latest thirty days after she submitted;
 *   - nothing here logs it, returns it to a caller outside the write path, or
 *     puts any part of it in last_error (a status code or an error name only);
 *   - no route reads this table. leadOutboxCounts below gives counts only.
 * Never a bot-check token, a Meta event id or an IP address, and nothing of
 * her cookies beyond those two strings.
 *
 * FAIL-OPEN. Nothing here throws, and every D1 call gives up after 2 s. No
 * binding (next dev, node --test), no table, an error or a timeout all mean
 * "not stored", and the route then behaves exactly as it did before this
 * table existed.
 *
 * The table is created on first use, like the other ledger tables, so this
 * works before the migration file is applied; applying it keeps the schema on
 * record.
 */
import type { D1Database } from "./ledger.ts";
import type { QuizLeadRowPayload } from "./quiz-lead-row.ts";
import type { ClickIdPair } from "./click-ids.ts";

/** Same schema as migrations/0024_lead_outbox.sql (a test holds the two together). */
export const LEAD_OUTBOX_DDL = [
  `CREATE TABLE IF NOT EXISTS lead_outbox (
    id           TEXT PRIMARY KEY,
    lead_id      TEXT NOT NULL,
    payload_json TEXT,
    status       TEXT NOT NULL CHECK (status IN ('pending','done','dead')),
    attempts     INTEGER NOT NULL DEFAULT 0,
    last_error   TEXT,
    received_at  INTEGER NOT NULL,
    done_at      INTEGER,
    locked_until INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_lead_outbox_status ON lead_outbox (status, received_at)`,
];

/** The timed run leaves a row alone this long, so it never meets a request still in flight. */
export const OUTBOX_MIN_AGE_MS = 2 * 60 * 1000;
/** After this a pending row is given up ('dead'). */
export const OUTBOX_DEAD_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
/** The longest any stored submission is kept, counted from when she submitted. */
export const OUTBOX_PAYLOAD_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** How long one run holds a row it is writing, so a second run skips it. */
export const OUTBOX_LEASE_MS = 10 * 60 * 1000;
/** Rows per run: each costs up to five calls to Google, and the run shares its 50 with other jobs. */
export const OUTBOX_BATCH = 3;

const D1_TIMEOUT_MS = 2000;
const MAX_LABEL_LENGTH = 40;

/**
 * What is stored for one submission. `at` is her Timestamp cell, as ISO text.
 * `clickIds` is her fbc and fbp as the route decided them at that moment
 * (lib/click-ids pickClickIds); a late write uses these and makes none.
 */
export type StoredLead = { v: 1; at: string; unverified: boolean; payload: QuizLeadRowPayload; clickIds: ClickIdPair };

export type OutboxRow = { id: string; lead_id: string; payload_json: string | null; attempts: number; received_at: number };

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** The error's own text, for the worker log. Never a stored value. */
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 200);

/**
 * PURE. What goes in last_error and in the log for a failed sheet write: the
 * HTTP status Google answered with, or the error's class name. Never the
 * error's message, which could repeat a value from her row.
 */
export function errorLabel(err: unknown): string {
  const e = err as { code?: unknown; status?: unknown; response?: { status?: unknown }; name?: unknown } | null;
  for (const c of [e?.response?.status, e?.status, e?.code]) {
    const n = typeof c === "string" && /^\d{3}$/.test(c) ? Number(c) : c;
    if (typeof n === "number" && Number.isInteger(n) && n >= 100 && n <= 599) return `sheets_${n}`;
  }
  const name = typeof e?.name === "string" ? e.name.replace(/[^A-Za-z0-9_]/g, "") : "";
  return (name || "error").slice(0, MAX_LABEL_LENGTH);
}

/** PURE. The stored text → the submission, or null when it cannot be read back. */
export function parseStoredLead(json: string | null | undefined): StoredLead | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as Partial<StoredLead> | null;
    if (!v || typeof v !== "object" || v.v !== 1) return null;
    if (typeof v.at !== "string" || !Number.isFinite(Date.parse(v.at))) return null;
    if (!v.payload || typeof v.payload !== "object") return null;
    // Text only, under the two known keys. Whether each is a real Meta cookie
    // value is checked again where the cells are made (lib/click-ids).
    const ids = (v.clickIds && typeof v.clickIds === "object" ? v.clickIds : {}) as Record<string, unknown>;
    const clickIds: ClickIdPair = {};
    if (typeof ids.fbc === "string" && ids.fbc) clickIds.fbc = ids.fbc;
    if (typeof ids.fbp === "string" && ids.fbp) clickIds.fbp = ids.fbp;
    return { v: 1, at: v.at, unverified: v.unverified === true, payload: v.payload, clickIds };
  } catch {
    return null;
  }
}

const tableReady = new WeakSet<D1Database>();

async function ensureTable(db: D1Database): Promise<void> {
  if (tableReady.has(db)) return;
  await db.batch(LEAD_OUTBOX_DDL.map((sql) => db.prepare(sql)));
  tableReady.add(db);
}

// ── On the request path ─────────────────────────────────────────────────────

/**
 * Store one submission as 'pending'. Returns its outbox id, or null when it
 * was not stored (no database, no lead id, D1 not answering). One statement in
 * the normal case; the table is created first only when the insert finds none.
 * Never throws, and never takes longer than 2 s in all.
 */
export async function parkLead(
  db: D1Database | null,
  lead: { leadId: string; receivedAt: number; stored: StoredLead },
): Promise<string | null> {
  const leadId = (lead.leadId ?? "").trim();
  // Without a lead id a later write could not tell whether her row exists.
  if (!db || !leadId || !Number.isFinite(lead.receivedAt)) return null;
  const id = `${leadId}:${lead.receivedAt}`;
  const insert = () =>
    db
      .prepare(
        `INSERT INTO lead_outbox (id, lead_id, payload_json, status, attempts, received_at)
         VALUES (?1, ?2, ?3, 'pending', 0, ?4)`,
      )
      .bind(id, leadId, JSON.stringify(lead.stored), lead.receivedAt)
      .run();
  try {
    await within(
      D1_TIMEOUT_MS,
      (async () => {
        if (tableReady.has(db)) return insert();
        try {
          const r = await insert();
          tableReady.add(db);
          return r;
        } catch {
          await ensureTable(db);
          return insert();
        }
      })(),
    );
    return id;
  } catch (err) {
    console.error("[lead-outbox] not stored (the sheet write goes ahead without it):", errText(err));
    return null;
  }
}

/**
 * The sheet has her: mark the row done and erase the stored submission, in one
 * statement. False when it did not land; the timed run then finds her row in
 * the sheet and settles it without writing anything.
 */
export async function markLeadWritten(db: D1Database | null, id: string | null, nowMs: number): Promise<boolean> {
  if (!db || !id) return false;
  try {
    const r = await within(
      D1_TIMEOUT_MS,
      db
        .prepare(
          `UPDATE lead_outbox
           SET status = 'done', payload_json = NULL, done_at = ?2, last_error = NULL, locked_until = NULL
           WHERE id = ?1`,
        )
        .bind(id, nowMs)
        .run(),
    );
    return (r?.meta?.changes ?? 0) >= 1;
  } catch (err) {
    console.error("[lead-outbox] not marked done (the timed run settles it):", errText(err));
    return false;
  }
}

export type LeadSave<T> =
  /** The sheet has her. `outboxId` is the row to mark done after the response. */
  | { kind: "written"; outboxId: string | null; result: T }
  /** The sheet write failed and her submission is in D1: the timed run writes it. */
  | { kind: "kept"; outboxId: string; error: string }
  /** The sheet write failed and nothing could be stored. As before the outbox: an error. */
  | { kind: "lost"; error: string };

/**
 * The order POST /api/quiz-lead follows: store, then try the sheet.
 * `onStored` is called once her submission is in D1, before the sheet is
 * tried; it is not called when nothing was stored (the result then has no
 * outboxId). `write` is the sheet write and may throw. Never throws itself.
 */
export async function saveQuizLead<T>(o: {
  db: D1Database | null;
  leadId: string;
  receivedAt: number;
  stored: StoredLead;
  onStored?: () => void;
  write: () => Promise<T>;
}): Promise<LeadSave<T>> {
  const outboxId = await parkLead(o.db, { leadId: o.leadId, receivedAt: o.receivedAt, stored: o.stored });
  if (outboxId) {
    try {
      o.onStored?.();
    } catch (err) {
      console.error("[lead-outbox] onStored failed (the sheet write goes ahead):", errText(err));
    }
  }
  try {
    return { kind: "written", outboxId, result: await o.write() };
  } catch (err) {
    const error = errText(err);
    return outboxId ? { kind: "kept", outboxId, error } : { kind: "lost", error };
  }
}

/** PURE. The route's answer with `queued: true` added when her submission is waiting in D1. */
export function queuedReply<T extends object>(reply: T, kept: boolean): T | (T & { queued: true }) {
  return kept ? { ...reply, queued: true as const } : reply;
}

// ── The timed run's statements (lib/lead-outbox-run.ts) ─────────────────────

/**
 * What a run starts with, in ONE round trip: a pending row older than seven
 * days becomes 'dead', a dead row loses its stored submission thirty days
 * after she submitted, and the rows to write now are listed: pending, old
 * enough, and not held by another run. Fewest tries first, then oldest, so
 * one row that keeps failing cannot hold up the rest.
 *
 * Null when D1 did not answer. A database with no table yet has stored
 * nothing, so there is nothing to do: an empty list.
 */
export async function openOutboxRun(db: D1Database, nowMs: number, limit: number = OUTBOX_BATCH): Promise<OutboxRow[] | null> {
  try {
    const res = await within(
      D1_TIMEOUT_MS,
      db.batch<OutboxRow>([
        db
          .prepare(`UPDATE lead_outbox SET status = 'dead', locked_until = NULL WHERE status = 'pending' AND received_at < ?1`)
          .bind(nowMs - OUTBOX_DEAD_AFTER_MS),
        db
          .prepare(
            `UPDATE lead_outbox SET payload_json = NULL
             WHERE status = 'dead' AND payload_json IS NOT NULL AND received_at < ?1`,
          )
          .bind(nowMs - OUTBOX_PAYLOAD_MAX_AGE_MS),
        db
          .prepare(
            `SELECT id, lead_id, payload_json, attempts, received_at FROM lead_outbox
             WHERE status = 'pending' AND received_at <= ?1 AND (locked_until IS NULL OR locked_until <= ?2)
             ORDER BY attempts, received_at LIMIT ?3`,
          )
          .bind(nowMs - OUTBOX_MIN_AGE_MS, nowMs, Math.max(1, Math.floor(limit))),
      ]),
    );
    return res?.[2]?.results ?? [];
  } catch (err) {
    if (/no such table/i.test(errText(err))) return [];
    console.error("[lead-outbox] run could not start:", errText(err));
    return null;
  }
}

/**
 * Take one row for this run. ONE statement, so two runs at the same moment
 * cannot both take it: the second changes nothing and skips the row. False
 * also when D1 did not answer: no claim, no write.
 */
export async function claimLead(db: D1Database, id: string, nowMs: number): Promise<boolean> {
  try {
    const r = await within(
      D1_TIMEOUT_MS,
      db
        .prepare(
          `UPDATE lead_outbox SET attempts = attempts + 1, locked_until = ?2
           WHERE id = ?1 AND status = 'pending' AND (locked_until IS NULL OR locked_until <= ?3)`,
        )
        .bind(id, nowMs + OUTBOX_LEASE_MS, nowMs)
        .run(),
    );
    return r?.meta?.changes === 1;
  } catch (err) {
    console.error("[lead-outbox] claim failed:", errText(err));
    return false;
  }
}

/** A write that failed: record why (a label only) and free the row for the next run. */
export async function failLead(db: D1Database, id: string, label: string): Promise<void> {
  try {
    await within(
      D1_TIMEOUT_MS,
      db
        .prepare(`UPDATE lead_outbox SET last_error = ?2, locked_until = NULL WHERE id = ?1 AND status = 'pending'`)
        .bind(id, label.slice(0, MAX_LABEL_LENGTH))
        .run(),
    );
  } catch (err) {
    console.error("[lead-outbox] failure not recorded:", errText(err));
  }
}

/** A row whose stored submission cannot be read back: nothing can be written from it. */
export async function retireUnreadableLead(db: D1Database, id: string): Promise<void> {
  try {
    await within(
      D1_TIMEOUT_MS,
      db
        .prepare(`UPDATE lead_outbox SET status = 'dead', last_error = 'unreadable', locked_until = NULL WHERE id = ?1`)
        .bind(id)
        .run(),
    );
  } catch (err) {
    console.error("[lead-outbox] unreadable row not retired:", errText(err));
  }
}

// ── Health numbers ──────────────────────────────────────────────────────────

export type LeadOutboxCounts = {
  /** Submissions waiting for the sheet right now. */
  pending: number;
  /** Given up after seven days and still recoverable by hand (the stored submission is still held). */
  dead: number;
  /** Age of the oldest waiting one in whole minutes; null when none is waiting. */
  oldestPendingMinutes: number | null;
};

/**
 * Counts only. Null when there is no ledger or it did not answer: "0 waiting"
 * and "could not count" must not look alike. A database that has never stored
 * a submission has no table yet, and that is a true zero.
 */
export async function leadOutboxCounts(db: D1Database | null, nowMs: number): Promise<LeadOutboxCounts | null> {
  if (!db) return null;
  try {
    const row = await within(
      D1_TIMEOUT_MS,
      db
        .prepare(
          `SELECT
             SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
             SUM(CASE WHEN status = 'dead' AND payload_json IS NOT NULL THEN 1 ELSE 0 END) AS dead,
             MIN(CASE WHEN status = 'pending' THEN received_at END) AS oldest
           FROM lead_outbox`,
        )
        .first<{ pending: number | null; dead: number | null; oldest: number | null }>(),
    );
    const pending = Number(row?.pending) || 0;
    const oldest = Number(row?.oldest);
    return {
      pending,
      dead: Number(row?.dead) || 0,
      oldestPendingMinutes:
        pending > 0 && Number.isFinite(oldest) && oldest > 0 ? Math.max(0, Math.floor((nowMs - oldest) / 60_000)) : null,
    };
  } catch (err) {
    if (/no such table/i.test(errText(err))) return { pending: 0, dead: 0, oldestPendingMinutes: null };
    console.error("[lead-outbox] counts failed:", errText(err));
    return null;
  }
}

/** The nightly owner message's sentence for these numbers. */
export function leadOutboxLine(c: LeadOutboxCounts | null): string {
  return c
    ? `Leads waiting for the sheet: ${c.pending}. Could not be written: ${c.dead}.`
    : "Leads waiting for the sheet: could not be counted.";
}

// ── The one switch ──────────────────────────────────────────────────────────

/**
 * LEAD_OUTBOX_WELCOME. May a lead the timed run writes late still be queued
 * for her result message? Only the exact value "on" says yes. Unset, empty or
 * anything else: her row is written without the welcome stamp, so the poll
 * sends her nothing on account of the late write.
 *
 * With "on" the poll treats her like any other row: it sends within its usual
 * rules (not booked, not opted out, inside six hours of her quiz) and under
 * its usual switches. Nothing in this file or in the timed run sends a message.
 */
export function outboxWelcomeOn(value: string | undefined | null): boolean {
  return (value ?? "").trim().toLowerCase() === "on";
}
