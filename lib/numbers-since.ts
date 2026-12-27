/**
 * lib/numbers-since.ts — SERVER ONLY. The date behind "Since last change" on
 * the Numbers tab: the day he changed something, from which the same counts
 * are shown (lib/numbers sinceChangeOf).
 *
 * One key in D1's settings table (migrations/0004_settings.sql), created
 * lazily as lib/bridge-settings does. Off Cloudflare there is no D1: reading
 * answers null and saving throws.
 *
 * Each function takes an optional database for the tests; called without one
 * it uses the worker's binding, getLedgerDb().
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { SETTINGS_TABLE_SQL } from "./bridge-settings.ts";
import { istDayKey } from "./ist-day.ts";

export const CHANGE_DATE_KEY = "numbers_change_date";
/** The oldest date accepted, in days before today. */
export const CHANGE_DATE_MAX_DAYS = 365;

const DAY_MS = 86_400_000;
const NO_DB = "There is no D1 database here (the LEDGER binding exists only on the Cloudflare worker), so the date cannot be stored.";

/** PURE. A real calendar date, yyyy-mm-dd, from 365 days ago to today in India; anything else is null. */
export function parseChangeDate(raw: unknown, now: number): string | null {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  // 31 February either does not parse or comes back as a day in March.
  const t = Date.parse(`${raw}T00:00:00Z`);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== raw) return null;
  const day = raw.replace(/-/g, "");
  return day <= istDayKey(now) && day >= istDayKey(now - CHANGE_DATE_MAX_DAYS * DAY_MS) ? raw : null;
}

/** Keyed by the binding, so a test's fresh database gets its table too. */
const tableReady = new WeakMap<D1Database, Promise<void>>();

function ensureTable(db: D1Database): Promise<void> {
  let ready = tableReady.get(db);
  if (!ready) {
    ready = db.prepare(SETTINGS_TABLE_SQL).run().then(() => undefined);
    // A failed attempt is not remembered: the next call tries again.
    ready.catch(() => tableReady.delete(db));
    tableReady.set(db, ready);
  }
  return ready;
}

/**
 * The saved date, or null when none is set. The stored value is checked again
 * on the way out, so a date more than a year old reads as none. Throws when
 * the database cannot be read.
 */
export async function readChangeDate(db?: D1Database | null): Promise<string | null> {
  const d = db === undefined ? await getLedgerDb() : db;
  if (!d) return null;
  await ensureTable(d);
  const row = await d.prepare("SELECT value FROM settings WHERE key = ?1").bind(CHANGE_DATE_KEY).first<{ value: string }>();
  return parseChangeDate(row?.value, Date.now());
}

/** Save (or overwrite) the date; null removes it. Takes a date parseChangeDate accepted. */
export async function saveChangeDate(date: string | null, db?: D1Database | null): Promise<void> {
  const d = db === undefined ? await getLedgerDb() : db;
  if (!d) throw new Error(NO_DB);
  await ensureTable(d);
  if (date === null) {
    await d.prepare("DELETE FROM settings WHERE key = ?1").bind(CHANGE_DATE_KEY).run();
    return;
  }
  await d
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(CHANGE_DATE_KEY, date, Date.now())
    .run();
}
