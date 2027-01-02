/**
 * lib/meta-test-code.ts: SERVER ONLY. The Test Events code the owner pastes on
 * his desk, and the routing that uses it.
 *
 * Meta's Test Events page shows a code (TEST and digits) that changes. He
 * saves the one he sees, and for TTL_MS his own server events carry it, so they
 * show on that page. With no code, or one past its time, none of his server
 * events is sent.
 *
 * Stored in D1 (thyroid-ledger, table settings, migrations/0004_settings.sql)
 * as one row: key "meta_test_code", value {"code","until"}, `until` in epoch
 * milliseconds.
 *
 * A REAL VISITOR NEVER DEPENDS ON IT. Who is the owner is decided first, from
 * the event's own identity (lib/owner-filter) or the browser's word that it is
 * one of his devices (routeMetaSend). Only when the answer is "him"
 * is the row read, so a visitor's request makes no read and cannot carry a
 * code. A read that fails or gives no answer in READ_TIMEOUT_MS is no code.
 *
 * The code is never logged.
 *
 * The functions that reach D1 take an optional database for the tests; called
 * with none they use the worker's binding, getLedgerDb().
 */
import { SETTINGS_TABLE_SQL } from "./bridge-settings.ts";
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { TEST_EVENT_CODE, isOwnerTestIdentity, metaRoutingFor, metaTestRouting, type MetaRouting } from "./owner-filter.ts";

export const META_TEST_CODE_KEY = "meta_test_code";
/** How long a saved code works. */
export const TTL_MS = 24 * 60 * 60 * 1000;
/** The longest a send waits for the row. */
const READ_TIMEOUT_MS = 2000;
/** Two servers' clocks may differ by this much. */
const CLOCK_SLACK_MS = 60 * 1000;

/** A saved code and when it stops working, in epoch milliseconds. */
export type MetaTestCode = { code: string; until: number };

export const NO_DATABASE_HINT =
  "There is no D1 database here (the LEDGER binding exists only on the Cloudflare worker), so the code cannot be stored. Save it on the live desk.";

/** PURE. The code as typed, trimmed, or null when it is not TEST and digits. */
export function cleanTestCode(raw: unknown): string | null {
  const c = typeof raw === "string" ? raw.trim() : "";
  return TEST_EVENT_CODE.test(c) ? c : null;
}

/** PURE. A stored value → the code that works at `now`, or null: none, unreadable, past its time, or set further ahead than TTL_MS. */
export function activeTestCode(value: unknown, now: number): MetaTestCode | null {
  try {
    const row = JSON.parse(String(value ?? "")) as { code?: unknown; until?: unknown } | null;
    const code = cleanTestCode(row?.code);
    const until = row?.until;
    if (!code || typeof until !== "number" || !Number.isFinite(until)) return null;
    return now < until && until <= now + TTL_MS + CLOCK_SLACK_MS ? { code, until } : null;
  } catch {
    return null;
  }
}

/** undefined: the worker's binding. null: no database, as off Cloudflare. */
async function codeDb(db: D1Database | null | undefined): Promise<D1Database | null> {
  return db === undefined ? getLedgerDb() : db;
}

/**
 * The code that works now, for the desk. Throws when the database cannot be
 * read, so the card can say so. `stored: false`: there is no database at all.
 */
export async function loadMetaTestCode(
  db?: D1Database | null,
  now: number = Date.now(),
): Promise<{ active: MetaTestCode | null; stored: boolean }> {
  const d = await codeDb(db);
  if (!d) return { active: null, stored: false };
  try {
    const row = await d.prepare("SELECT value FROM settings WHERE key = ?1").bind(META_TEST_CODE_KEY).first<{ value: string }>();
    return { active: activeTestCode(row?.value, now), stored: true };
  } catch (err) {
    // A database whose settings table was never made holds no code.
    if (/no such table/i.test(err instanceof Error ? err.message : String(err))) return { active: null, stored: true };
    throw err;
  }
}

/** Saves a code for TTL_MS from `now`, in place of any before it. Throws on a bad code, no database or a failed write. */
export async function saveMetaTestCode(raw: unknown, db?: D1Database | null, now: number = Date.now()): Promise<MetaTestCode> {
  const code = cleanTestCode(raw);
  if (!code) throw new Error("not a Test Events code");
  const d = await codeDb(db);
  if (!d) throw new Error(NO_DATABASE_HINT);
  await d.prepare(SETTINGS_TABLE_SQL).run();
  const saved: MetaTestCode = { code, until: now + TTL_MS };
  await d
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(META_TEST_CODE_KEY, JSON.stringify(saved), now)
    .run();
  return saved;
}

/** "Stop": removes the code. Throws on no database or a failed write. */
export async function clearMetaTestCode(db?: D1Database | null): Promise<void> {
  const d = await codeDb(db);
  if (!d) throw new Error(NO_DATABASE_HINT);
  await d.prepare(SETTINGS_TABLE_SQL).run();
  await d.prepare("DELETE FROM settings WHERE key = ?1").bind(META_TEST_CODE_KEY).run();
}

/** One of his test events, as the card lists it. Event, time and outcome only. */
export type TestEventLine = { event: string; at: number; outcome: "sent" | "failed" };

/** How many test events the card lists. */
export const TEST_EVENTS_SHOWN = 5;

/**
 * His newest test events in the ledger. Selects the event's name, status and
 * time and no other column, so nothing about a person or a booking can be
 * returned. PageView is not in the ledger. Throws when it cannot be read.
 */
export async function lastTestEvents(db?: D1Database | null): Promise<TestEventLine[]> {
  const d = await codeDb(db);
  if (!d) return [];
  const { results } = await d
    .prepare(
      `SELECT event_name, status, COALESCE(sent_at, created_at) AS at FROM meta_events
       WHERE test_code IS NOT NULL ORDER BY COALESCE(sent_at, created_at) DESC LIMIT ?1`,
    )
    .bind(TEST_EVENTS_SHOWN)
    .all<{ event_name: string; status: string; at: number }>();
  return (results ?? []).map((r) => ({
    event: String(r.event_name ?? ""),
    at: Number(r.at),
    outcome: r.status === "sent" ? "sent" : "failed",
  }));
}

/** The code a send may use now. NEVER THROWS: a failed or slow read is no code. */
export async function readMetaTestCode(db?: D1Database | null, now: number = Date.now()): Promise<string | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer in ${READ_TIMEOUT_MS} ms`)), READ_TIMEOUT_MS);
    });
    return (await Promise.race([loadMetaTestCode(db, now), late])).active?.code;
  } catch (err) {
    console.error("[meta-test-code] read failed, treated as no code:", err instanceof Error ? err.message : String(err));
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Reads the code. The senders use readMetaTestCode; a test passes its own. */
export type ReadTestCode = () => Promise<string | undefined>;
const fromD1: ReadTestCode = () => readMetaTestCode();

/** The code for this person's event: read only when the person is the owner, undefined with no read for anyone else. */
export async function testCodeFor(
  who: { name?: string; email?: string; phone?: string },
  read: ReadTestCode = fromD1,
): Promise<string | undefined> {
  return isOwnerTestIdentity(who) ? read() : undefined;
}

/**
 * The one call a server Meta sender makes: lib/owner-filter's metaRoutingFor
 * with the stored code.
 *
 * `ownerDevice` is the browser's word that it is one of his devices
 * (lib/pageview-beacon isOwnerDevice), for a test under another name, number
 * and email. Only the literal true counts. The word is not checked and need not
 * be: all it can do is mark or hold back the sender's own event. It opens
 * nothing.
 */
export async function routeMetaSend(
  who: { name?: string; email?: string; phone?: string; ownerDevice?: unknown },
  read: ReadTestCode = fromD1,
): Promise<MetaRouting> {
  if (who.ownerDevice === true) return routeMetaDevice(true, read);
  return metaRoutingFor(who, await testCodeFor(who, read));
}

/**
 * routeMetaSend for a send that carries no identity (/api/events). Its one
 * owner signal is the browser's word that it is one of his devices
 * (lib/pageview-beacon owner_device). That word is not verified and need not
 * be: it can only give the event the test code or hold it back.
 */
export async function routeMetaDevice(ownerDevice: boolean, read: ReadTestCode = fromD1): Promise<MetaRouting> {
  const his = ownerDevice === true;
  return metaTestRouting(his, his ? await read() : undefined);
}
