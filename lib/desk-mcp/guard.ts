/**
 * lib/desk-mcp/guard.ts — SERVER ONLY. What stands between a tool of the desk
 * connection and a message to someone.
 *
 * 1. The no-message list: the numbers no tool may contact, by their last 10
 *    digits. A tool that reaches someone is refused when her number is on it,
 *    when the list was never set, when it cannot be read, and when the number
 *    is not a 10-digit one. The "set" marker is written only by
 *    syncNoMessage, with at least one number on the list.
 * 2. The send claim, for every tool that reaches someone: the same thing to
 *    the same number goes once in 15 minutes, and at most 40 go in an hour. One
 *    INSERT decides both, so two presses at the same moment cannot both win.
 *    The claim is freed only when it surely did not go; otherwise it runs out
 *    by itself.
 *
 * Tables: desk_no_message and desk_sends (migrations/0037_desk_connection.sql),
 * also created here on first use, and one row of settings. desk_sends holds a
 * SHA-256 of the number and the words, never either of them.
 */
import { SETTINGS_TABLE_SQL } from "../bridge-settings.ts";
import type { D1Database } from "../ledger.ts";
import { forgetMessagesOff } from "../messages-off.ts";

export const NO_MESSAGE_TABLE_SQL = "CREATE TABLE IF NOT EXISTS desk_no_message (phone TEXT PRIMARY KEY, added_at INTEGER NOT NULL)";
export const SENDS_TABLE_SQL = "CREATE TABLE IF NOT EXISTS desk_sends (token TEXT PRIMARY KEY, what TEXT NOT NULL, at INTEGER NOT NULL)";
const SET_KEY = "desk_no_message_set";

export const SAME_SEND_MS = 15 * 60_000;
export const HOUR_MS = 60 * 60_000;
export const SENDS_PER_HOUR = 40;

export type Refused = { ok: false; status: number; error: string; hint: string };
const refuse = (status: number, error: string, hint: string): Refused => ({ ok: false, status, error, hint });

/** The 10 digits of a plainly Indian number (10 digits, 91 + 10, 0 + 10), or "". */
export function tenDigits(raw: unknown): string {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (String(raw ?? "").trim().startsWith("+") && d.length !== 12) return "";
  if (d.length === 10) return d;
  if (d.length === 12 && d.startsWith("91")) return d.slice(2);
  if (d.length === 11 && d.startsWith("0")) return d.slice(1);
  return "";
}

/** How the list keeps a number: its last 10 digits, whatever the country. "" when there are fewer. */
export function listKey(raw: unknown): string {
  const d = String(raw ?? "").replace(/\D/g, "");
  return d.length >= 10 && d.length <= 15 ? d.slice(-10) : "";
}

/** The databases whose tables are known to exist, so they are made once per binding. A failed attempt is not remembered. */
const tablesMade = new WeakSet<D1Database>();

async function ready(db: D1Database): Promise<void> {
  if (tablesMade.has(db)) return;
  await db.batch([db.prepare(SETTINGS_TABLE_SQL), db.prepare(NO_MESSAGE_TABLE_SQL), db.prepare(SENDS_TABLE_SQL)]);
  tablesMade.add(db);
}

// ── The no-message list ──────────────────────────────────────────────────────

/** The list and whether it was ever set. Throws when it cannot be read. */
export async function readNoMessage(db: D1Database): Promise<{ listSet: boolean; phones: string[] }> {
  await ready(db);
  const marker = await db.prepare("SELECT value FROM settings WHERE key = ?1").bind(SET_KEY).first<{ value: string }>();
  const { results } = await db.prepare("SELECT phone FROM desk_no_message ORDER BY added_at, phone").all<{ phone: string }>();
  return { listSet: !!marker, phones: results.map((r) => r.phone) };
}

/** Put one number on the list or take it off. Does not mark the list as set. `key` comes from listKey. */
export async function setNoMessage(db: D1Database, key: string, on: boolean, now: number): Promise<void> {
  await ready(db);
  await (on
    ? db.prepare("INSERT INTO desk_no_message (phone, added_at) VALUES (?1, ?2) ON CONFLICT(phone) DO NOTHING").bind(key, now)
    : db.prepare("DELETE FROM desk_no_message WHERE phone = ?1").bind(key)
  ).run();
  forgetMessagesOff(db);
}

/** Add these numbers and mark the list as set, together. Never removes one. `keys` come from listKey. */
export async function syncNoMessage(db: D1Database, keys: readonly string[], now: number): Promise<void> {
  if (!keys.length) throw new Error("no numbers to add");
  await ready(db);
  await db.batch([
    db.prepare("INSERT INTO desk_no_message (phone, added_at) SELECT value, ?2 FROM json_each(?1) WHERE true ON CONFLICT(phone) DO NOTHING")
      .bind(JSON.stringify(keys), now),
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?1, '1', ?2) ON CONFLICT(key) DO UPDATE SET updated_at = excluded.updated_at")
      .bind(SET_KEY, now),
  ]);
  forgetMessagesOff(db);
}

/** May a tool contact this number? Null when yes. The sender then reads the list as it is now too (lib/messages-off). */
export async function refusalFor(db: D1Database | null, rawPhone: unknown): Promise<Refused | null> {
  const phone = tenDigits(rawPhone);
  if (!phone) return refuse(400, "bad_phone", "This is not a 10-digit Indian number, so nothing was sent.");
  if (!db) return refuse(503, "no_database", "The do-not-message list cannot be read here, so nothing was sent.");
  forgetMessagesOff(db);
  try {
    await ready(db);
    const row = await db
      .prepare("SELECT EXISTS (SELECT 1 FROM settings WHERE key = ?1) AS listSet, EXISTS (SELECT 1 FROM desk_no_message WHERE phone = ?2) AS blocked")
      .bind(SET_KEY, phone)
      .first<{ listSet: number; blocked: number }>();
    if (row?.blocked === 1) return refuse(403, "no_message", "She is on your do-not-message list, so nothing was sent.");
    if (row?.listSet !== 1) return refuse(409, "list_not_set", "Your do-not-message list is not saved on the website yet, so nothing was sent. Open the desk's Settings and save it.");
    return null;
  } catch {
    return refuse(503, "list_unreadable", "The do-not-message list could not be read, so nothing was sent. Try again in a minute.");
  }
}

// ── The send claim ───────────────────────────────────────────────────────────

export type SendClaim = { ok: true; free: () => Promise<void> };

/** Claim one send of `words` to `rawPhone`, or say why not. A claim that cannot be written is a refusal. */
export async function claimSend(db: D1Database | null, rawPhone: unknown, words: string, now: number): Promise<SendClaim | Refused> {
  if (!db) return refuse(503, "no_database", "This send could not be checked, so nothing was sent.");
  try {
    await ready(db);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${tenDigits(rawPhone)}\n${words.trim()}`));
    const what = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    const token = crypto.randomUUID();
    await db.prepare("DELETE FROM desk_sends WHERE at <= ?1").bind(now - HOUR_MS).run();
    const put = await db
      .prepare(
        "INSERT INTO desk_sends (token, what, at) SELECT ?1, ?2, ?3 " +
          "WHERE NOT EXISTS (SELECT 1 FROM desk_sends WHERE what = ?2 AND at > ?4) AND (SELECT COUNT(*) FROM desk_sends WHERE at > ?5) < ?6",
      )
      .bind(token, what, now, now - SAME_SEND_MS, now - HOUR_MS, SENDS_PER_HOUR)
      .run();
    if (put.meta?.changes === 1) {
      return {
        ok: true,
        free: async () => {
          await db.prepare("DELETE FROM desk_sends WHERE token = ?1").bind(token).run().catch(() => console.warn("[desk-mcp] a send claim was not freed"));
        },
      };
    }
    const twice = await db.prepare("SELECT 1 AS yes FROM desk_sends WHERE what = ?1 AND at > ?2").bind(what, now - SAME_SEND_MS).first();
    return twice
      ? refuse(409, "double_press", "This was pressed for her less than 15 minutes ago, so it did not go again. Check whether it reached her first.")
      : refuse(429, "too_many", `${SENDS_PER_HOUR} messages, emails and invites went from the desk in the last hour, so this one was not sent. Try again later.`);
  } catch {
    return refuse(503, "claim_failed", "This send could not be checked, so nothing was sent. Try again in a minute.");
  }
}

/**
 * The codes of a 502 answer given before anything went out: WhatsApp is not
 * set up, the sender held the message back, the booking or the once-only record could not be read
 * (waiting-nudge), or his Google script refused the email (onboarding/send).
 */
const NOTHING_WENT: ReadonlySet<string> = new Set([
  "whatsapp_not_configured", "invalid_phone", "messages_off", "cal_unavailable", "no_ledger",
  "unauthorized", "script_not_configured", "unknown_action", "folder_not_found", "bad_json",
  "bad_recipient", "no_subject", "no_body", "too_long", "file_not_allowed",
]);
/** Meta's own refusal, "131026: ...", at the start or in brackets. A 5xx number is not one. */
const META_SAID_NO = /(?:^|\()\s*(?!5\d\d:)\d+:/;

/**
 * True when a failed answer of a route that reaches someone means it surely
 * did not go: the route refused before sending (any 4xx, or 503), nothing was
 * tried, or Meta answered no. Anything else (a timeout, a crash) may have
 * reached her. The thank-you route puts Meta's words in its `hint`.
 */
export function surelyNotSent(status: number, error: string, hint = ""): boolean {
  if (status === 503) return true;
  if (status >= 400 && status < 500) return !hint.includes("template did not go through") || META_SAID_NO.test(hint);
  if (status !== 502) return false;
  return NOTHING_WENT.has(error) || error.startsWith("Her 24-hour reply window has closed") || META_SAID_NO.test(error === "send_failed" ? hint : error);
}
