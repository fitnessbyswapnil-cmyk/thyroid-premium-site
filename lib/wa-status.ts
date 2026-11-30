/**
 * lib/wa-status.ts — SERVER ONLY. What happened to every WhatsApp message we
 * sent: sent, delivered, read or failed. D1 (thyroid-ledger), table wa_status,
 * migrations/0009_wa_status.sql.
 *
 * WHY
 * The send API returning a message id only means Meta ACCEPTED the message.
 * Whether her phone ever got it arrives later, as a status webhook. Until this
 * table existed only "failed" was kept (as a "[delivery failed]" row in the
 * Messages tab); delivered and read went to Workers Logs, which keep about
 * seven days, so "did the nudge arrive? did she read it?" could not be
 * answered a week later.
 *
 * WHY D1 AND NOT THE MESSAGES TAB
 * A status row per message in the sheet would roughly triple a tab that
 * already holds about 1,000 rows, and each one costs a Sheets client, a
 * spreadsheets.get and an append. Here a webhook's statuses are one D1 batch.
 * The failed ones are still mirrored into the Messages tab by the webhook, so
 * a dropped message stays visible in her thread.
 *
 * ONE ROW PER MESSAGE, ONLY EVER MOVING FORWARD
 * Meta does not promise order: "read" can arrive before "delivered". A row
 * moves sent -> delivered -> read and never back, so a late "delivered" never
 * hides a "read". "failed" overwrites anything and nothing overwrites it,
 * because a failed message can never be delivered afterwards.
 *
 * PRIVACY
 * message_id is Meta's wamid (no personal data). phone_key is the SHA-256 of
 * "p:" + her last 10 digits (lib/journey-store hashKey), the same key as
 * journey_marks and drive_files. Never the number, never the text.
 *
 * NEVER THROWS
 * Bookkeeping on a webhook that must answer 200. A D1 error is logged and
 * swallowed; a read that fails returns null so a report can say "unknown"
 * rather than "zero".
 *
 * Off Cloudflare (next dev, node --test, the Vercel copy) getLedgerDb() is
 * null: nothing is recorded and every read is null.
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { hashKey } from "./journey-store.ts";

export type WaStatus = "sent" | "delivered" | "read" | "failed";

/** Forward order. failed sits outside it: it wins over everything. */
export const STATUS_RANK: Record<Exclude<WaStatus, "failed">, number> = { sent: 1, delivered: 2, read: 3 };

/** One of Meta's four delivery states, or null for anything else (ignored). */
export function normaliseStatus(s: unknown): WaStatus | null {
  const v = String(s ?? "").trim().toLowerCase();
  return v === "sent" || v === "delivered" || v === "read" || v === "failed" ? v : null;
}

/** Same schema as migrations/0009_wa_status.sql (a test holds the two together). */
export const WA_STATUS_DDL = [
  `CREATE TABLE IF NOT EXISTS wa_status (
    message_id  TEXT PRIMARY KEY,
    status      TEXT NOT NULL,
    status_at   INTEGER NOT NULL,
    error_code  INTEGER,
    phone_key   TEXT NOT NULL DEFAULT '',
    updated_at  INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS wa_status_by_time ON wa_status (status_at)`,
];

/**
 * The forward-only upsert. A new row always lands. An existing one changes
 * only when the incoming status is "failed", or when neither is "failed" and
 * the incoming one is further along.
 */
const UPSERT = `INSERT INTO wa_status (message_id, status, status_at, error_code, phone_key, updated_at)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6)
  ON CONFLICT(message_id) DO UPDATE SET
    status = excluded.status,
    status_at = excluded.status_at,
    error_code = excluded.error_code,
    phone_key = CASE WHEN excluded.phone_key <> '' THEN excluded.phone_key ELSE wa_status.phone_key END,
    updated_at = excluded.updated_at
  WHERE excluded.status = 'failed'
     OR (wa_status.status <> 'failed'
         AND (CASE excluded.status WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 0 END)
           > (CASE wa_status.status WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 0 END))`;

export type StatusInput = {
  messageId: string;
  status: string;
  /** Meta's timestamp, Unix SECONDS as a string. Missing or garbage: now. */
  timestamp?: string;
  errorCode?: number;
  /** recipient_id, any format. Only its last 10 digits are hashed. */
  phone?: string;
};

export type StatusRow = { messageId: string; status: WaStatus; statusAt: number; errorCode: number | null };

/** For the tests only: the webhook uses the worker's binding and the real clock. */
export type StatusDeps = { db?: () => Promise<D1Database | null>; now?: () => number };

const WRITE_TIMEOUT_MS = 2500;
const READ_TIMEOUT_MS = 2500;
const MAX_ID = 200;

const digits10 = (s: string) => String(s ?? "").replace(/\D/g, "").slice(-10);
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const ready = new WeakSet<D1Database>();

/** Once per isolate (per binding), so statuses land before the migration is applied. */
async function ensureTable(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  await db.batch(WA_STATUS_DDL.map((sql) => db.prepare(sql)));
  ready.add(db);
}

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

function statusAtMs(timestamp: string | undefined, now: number): number {
  const s = Number(timestamp);
  return Number.isFinite(s) && s > 0 ? Math.round(s * 1000) : now;
}

/**
 * Every status in one webhook, as one D1 batch. Unknown states and rows with
 * no message id are dropped. Returns how many statements were sent (0 when
 * there was nothing to write or no database). Never throws.
 */
export async function recordStatuses(items: StatusInput[], deps: StatusDeps = {}): Promise<number> {
  try {
    const now = (deps.now ?? Date.now)();
    const clean = items
      .map((i) => ({ ...i, status: normaliseStatus(i.status), messageId: String(i.messageId ?? "").trim().slice(0, MAX_ID) }))
      .filter((i): i is typeof i & { status: WaStatus } => !!i.status && !!i.messageId);
    if (!clean.length) return 0;
    const db = await (deps.db ?? getLedgerDb)();
    if (!db) return 0;
    await within(WRITE_TIMEOUT_MS, ensureTable(db));
    const statements = await Promise.all(
      clean.map(async (i) => {
        const p = digits10(i.phone ?? "");
        const key = p.length === 10 ? await hashKey(`p:${p}`) : "";
        const code = Number.isFinite(i.errorCode) ? Math.trunc(Number(i.errorCode)) : null;
        return db.prepare(UPSERT).bind(i.messageId, i.status, statusAtMs(i.timestamp, now), code, key, now);
      }),
    );
    await within(WRITE_TIMEOUT_MS, db.batch(statements));
    return statements.length;
  } catch (err) {
    console.error("[wa-status] write failed (swallowed):", errText(err));
    return 0;
  }
}

/**
 * Every status row whose latest state is at or after `sinceMs`. Null when the
 * database is absent or the read failed, so a report can say "unknown".
 */
export async function readStatuses(sinceMs: number, deps: StatusDeps = {}): Promise<StatusRow[] | null> {
  try {
    const db = await (deps.db ?? getLedgerDb)();
    if (!db) return null;
    await within(READ_TIMEOUT_MS, ensureTable(db));
    const res = await within(
      READ_TIMEOUT_MS,
      db
        .prepare("SELECT message_id, status, status_at, error_code FROM wa_status WHERE status_at >= ?1")
        .bind(Math.trunc(sinceMs))
        .all<{ message_id: string; status: string; status_at: number; error_code: number | null }>(),
    );
    const out: StatusRow[] = [];
    for (const r of res.results ?? []) {
      const status = normaliseStatus(r.status);
      if (!status) continue;
      out.push({
        messageId: String(r.message_id),
        status,
        statusAt: Number(r.status_at),
        errorCode: r.error_code === null || r.error_code === undefined ? null : Number(r.error_code),
      });
    }
    return out;
  } catch (err) {
    console.error("[wa-status] read failed (swallowed):", errText(err));
    return null;
  }
}
