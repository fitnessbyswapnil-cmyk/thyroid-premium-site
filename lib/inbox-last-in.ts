/**
 * lib/inbox-last-in.ts — SERVER ONLY. When the WhatsApp webhook last saved a
 * message FROM someone, as one row of settings. The desk asks for it often
 * (lib/desk-mcp/tools-core desk_status) and reads the Messages tab again only
 * when it moved, so the row is written after the tab has the message.
 *
 * The time only: never a number, a name or any words.
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";

export const LAST_IN_KEY = "inbox_last_in";

/** Remember that a message was saved at `at`. One statement; an earlier time never replaces a later one. Never throws. */
export async function recordLastIn(at: number, db?: D1Database | null): Promise<void> {
  try {
    const d = db === undefined ? await getLedgerDb() : db;
    if (!d) return;
    await d
      .prepare(
        "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) " +
          "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE excluded.updated_at > settings.updated_at",
      )
      .bind(LAST_IN_KEY, String(at), at)
      .run();
  } catch (err) {
    console.warn("[inbox-last-in] time not saved (swallowed):", err instanceof Error ? err.message : String(err));
  }
}

/** The time saved last, in ms, or 0 when there is none. Throws when the database cannot be read. */
export async function readLastIn(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?1").bind(LAST_IN_KEY).first<{ value: string }>();
  return Number(row?.value) || 0;
}
