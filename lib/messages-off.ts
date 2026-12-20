/**
 * lib/messages-off.ts — SERVER ONLY. His do-not-message list, as the website's
 * own WhatsApp messages read it.
 *
 * The list is the D1 table desk_no_message (lib/desk-mcp/guard.ts writes it
 * from his desk, one row per number, its last 10 digits). A number on it gets
 * no automatic WhatsApp message of any kind. What he types or presses himself
 * for one woman (the inbox reply, her two PDFs) still goes: those callers say
 * { byHand: true } to the sender in lib/whatsapp.ts.
 *
 * This is not the STOP list (lib/wa-optout). STOP is what she asked for; this
 * is what he decided. They are read, counted and worded apart.
 *
 * READS: the whole list in ONE query, kept in module memory for a minute per
 * database, so a run with many sends asks once. A change saved here, or a
 * check by the desk before a send (lib/desk-mcp/guard.ts), makes the next call
 * read again. A read that fails answers with the last list read, and the next
 * call tries again; a `fresh` read that fails answers null, so the poll holds
 * its marketing. A read already under way when a change is saved is not kept.
 *
 * UNKNOWN (D1 down or slow, and no list read yet): the rule of lib/wa-optout. A bulk marketing run
 * and the automatic jobs hold their sends, a single send or a booking message
 * goes out. Off Cloudflare there is no database, so nobody is on the list.
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { digits10, within } from "./wa-optout.ts";

/** What a sender answers in `skipped` for a number on the list. */
export const MESSAGES_OFF = "messages_off";

/** What his desk says when a press is refused for this. */
export const MESSAGES_OFF_HINT = "She is on your do-not-message list, so nothing was sent.";

/** What the Welcome column holds for a due welcome that is not sent for this. */
export const WELCOME_MESSAGES_OFF = "skipped: messages off";

/** How long a list that was read is used again before the next read. */
export const MESSAGES_OFF_KEEP_MS = 60_000;

const TIMEOUT_MS = 2500;

/**
 * `fresh`: read the database now, whatever is kept (the poll's one read).
 * `db` and `now` are for the tests only: the senders use the worker's binding
 * and the real clock.
 */
export type MessagesOffDeps = { fresh?: boolean; db?: () => Promise<D1Database | null>; now?: () => number };

const kept = new WeakMap<D1Database, { at: number; phones: ReadonlySet<string> }>();
/** How many times the list was forgotten, per database. */
const forgotten = new WeakMap<D1Database, number>();

/** The next call reads the list again. The old one is used only if that read fails. */
export function forgetMessagesOff(db: D1Database): void {
  forgotten.set(db, (forgotten.get(db) ?? 0) + 1);
  const last = kept.get(db);
  if (last) kept.set(db, { ...last, at: -Infinity });
}

/**
 * The whole list, as last-10-digit strings. Empty off Cloudflare and while the
 * table does not exist; null when it could not be read and no earlier list may
 * stand in. Never throws.
 */
export async function messagesOffSet(deps: MessagesOffDeps = {}): Promise<ReadonlySet<string> | null> {
  let db: D1Database | null = null;
  try {
    db = await (deps.db ?? getLedgerDb)();
    if (!db) return new Set();
    const now = (deps.now ?? Date.now)();
    const last = kept.get(db);
    if (!deps.fresh && last && now - last.at >= 0 && now - last.at < MESSAGES_OFF_KEEP_MS) return last.phones;
    const before = forgotten.get(db);
    const phones = await within(TIMEOUT_MS, readList(db));
    if (forgotten.get(db) === before) kept.set(db, { at: now, phones });
    return phones;
  } catch (err) {
    console.error("[messages-off] do-not-message list unreadable:", err instanceof Error ? err.message : String(err));
    return (!deps.fresh && db && kept.get(db)?.phones) || null;
  }
}

async function readList(db: D1Database): Promise<ReadonlySet<string>> {
  try {
    const { results } = await db.prepare("SELECT phone FROM desk_no_message").all<{ phone: string }>();
    return new Set((results ?? []).map((r) => digits10(r.phone)).filter((p) => p.length === 10));
  } catch (err) {
    // The desk makes the table on first use. Until then nobody is on the list.
    if (/no such table/i.test(err instanceof Error ? err.message : String(err))) return new Set();
    throw err;
  }
}

/** One number: true, false, or null when the list could not be read. */
export async function isMessagesOff(phone: string, deps: MessagesOffDeps = {}): Promise<boolean | null> {
  const off = await messagesOffSet(deps);
  return off === null ? null : off.has(digits10(phone));
}

/**
 * The sheet rows with the phone blanked on every row whose number is on the
 * list, so no planner picks her, and the sheet row numbers (index + 2) of
 * those rows. Other rows are the same arrays; positions never move.
 */
export function withoutMessagesOff(
  rows: string[][],
  phoneCol: number,
  off: ReadonlySet<string> | null,
): { rows: string[][]; off: Set<number> } {
  const blanked = new Set<number>();
  if (!off?.size) return { rows, off: blanked };
  const out = rows.map((row, i) => {
    if (!off.has(digits10(row?.[phoneCol] ?? ""))) return row;
    blanked.add(i + 2);
    return Object.assign([...row], { [phoneCol]: "" });
  });
  return { rows: out, off: blanked };
}
