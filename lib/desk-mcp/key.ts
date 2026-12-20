/**
 * lib/desk-mcp/key.ts — SERVER ONLY. The key of the desk connection
 * (/api/desk-mcp).
 *
 * mintDeskKey makes it, returns it once and stores only its SHA-256 hash, in
 * D1 (table settings, beside the Drive pairing). Claude sends it back as
 * `Authorization: Bearer <key>` and verifyDeskKey compares the hashes through
 * the desk's one comparison (lib/admin-key.ts). There is one key at a time:
 * making a new one replaces the old one, and revoking leaves none.
 *
 * verifyDeskKey answers false for every doubt: no database, no stored key, a
 * read that failed, a header of any other shape. The key is never logged.
 *
 * Each function takes an optional database for the tests; with no argument it
 * uses the worker's binding, getLedgerDb().
 */
import { adminKeyMatches } from "../admin-key.ts";
import { SETTINGS_TABLE_SQL } from "../bridge-settings.ts";
import { getLedgerDb, type D1Database } from "../ledger.ts";

const HASH_KEY = "desk_mcp_key_hash";
const USED_KEY = "desk_mcp_key_used";
const PREFIX = "desk_";
/** "Last used" is written at most this often, so reading the desk does not write on every call. */
const USED_EVERY_MS = 5 * 60_000;

const UPSERT_SQL =
  "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) " +
  "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at";

export type DeskKeyStatus = { exists: boolean; createdAt: number | null; lastUsedAt: number | null };
type Row = { hash: string | null; created: number | null; used: number | null };

async function openDb(db: D1Database | null | undefined): Promise<D1Database | null> {
  const d = db === undefined ? await getLedgerDb() : db;
  if (d) await d.prepare(SETTINGS_TABLE_SQL).run();
  return d;
}

async function needDb(db: D1Database | null | undefined): Promise<D1Database> {
  const d = await openDb(db);
  if (!d) throw new Error("There is no D1 database here (the LEDGER binding exists only on the Cloudflare worker), so the desk key cannot be stored.");
  return d;
}

const readRow = (d: D1Database): Promise<Row | null> =>
  d.prepare(
    "SELECT (SELECT value FROM settings WHERE key = ?1) AS hash, (SELECT updated_at FROM settings WHERE key = ?1) AS created, " +
      "(SELECT updated_at FROM settings WHERE key = ?2) AS used",
  ).bind(HASH_KEY, USED_KEY).first<Row>();

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Make a key, replacing any other, and return it. It cannot be read again. Throws when it could not be stored. */
export async function mintDeskKey(db?: D1Database | null): Promise<string> {
  const d = await needDb(db);
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const key = PREFIX + btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await d.batch([
    d.prepare(UPSERT_SQL).bind(HASH_KEY, await sha256Hex(key), Date.now()),
    d.prepare("DELETE FROM settings WHERE key = ?1").bind(USED_KEY),
  ]);
  return key;
}

/** Forget the key: the connection refuses everyone until a new one is made. Throws when it could not be removed. */
export async function revokeDeskKey(db?: D1Database | null): Promise<void> {
  const d = await needDb(db);
  await d.prepare("DELETE FROM settings WHERE key IN (?1, ?2)").bind(HASH_KEY, USED_KEY).run();
}

/** Whether a key exists, when it was made and when it was last used (to within five minutes). Throws when it cannot be read. */
export async function deskKeyStatus(db?: D1Database | null): Promise<DeskKeyStatus> {
  const d = await openDb(db);
  const row = d ? await readRow(d) : null;
  if (!row?.hash) return { exists: false, createdAt: null, lastUsedAt: null };
  return { exists: true, createdAt: row.created, lastUsedAt: row.used };
}

/** True only for `Bearer <the current key>`. Never throws. */
export async function verifyDeskKey(header: string | null | undefined, db?: D1Database | null): Promise<boolean> {
  const given = /^Bearer +([A-Za-z0-9_-]{20,200})$/i.exec(String(header ?? "").trim())?.[1];
  if (!given) return false;
  try {
    // The table is not made here: with no table there is no key, and the read fails.
    const d = db === undefined ? await getLedgerDb() : db;
    if (!d) return false;
    const row = await readRow(d);
    if (!adminKeyMatches(await sha256Hex(given), row?.hash)) return false;
    const now = Date.now();
    if (now - (row?.used ?? 0) > USED_EVERY_MS) {
      await d.prepare(UPSERT_SQL).bind(USED_KEY, "1", now).run().catch(() => console.warn("[desk-mcp] last use not saved"));
    }
    return true;
  } catch {
    console.error("[desk-mcp] the key could not be checked");
    return false;
  }
}
