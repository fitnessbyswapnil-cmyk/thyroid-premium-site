/**
 * lib/wa-optout.ts — SERVER ONLY. "Reply STOP any time" made true.
 *
 * The quiz (app/decode/DecodeQuiz.tsx) and the privacy page promise she can
 * reply stop and the messages end. Until this file nothing recorded a STOP and
 * no sender looked for one: the only keyword list lived in the auto-reply,
 * which is OFF (intended-flow D4) and imported by nothing.
 *
 * THREE PARTS
 *  - isStopMessage / isStopInbound: PURE. Does this inbound message ask us to
 *    stop? The WHOLE message must be a stop phrase once trimmed, lower-cased
 *    and stripped of punctuation, so "I can't stop eating sweets" is a woman
 *    talking, not an opt-out.
 *  - recordOptOut: the webhook stores her number's hash in D1, table
 *    wa_optout (migrations/0010_wa_optout.sql), only from a trusted request
 *    (signature valid, or no secret set yet). The STOP that first puts her
 *    on the list gets one reply, STOP_REPLY_TEXT; a repeat gets nothing. The
 *    general auto-reply is OFF and stays off.
 *  - optedOutSet / isOptedOut / optOutSkip: what every automated sender asks
 *    before it sends. A bulk job (the reminder cron, a broadcast) asks once per
 *    run for its whole list, which keeps it inside the free plan's 50 D1
 *    queries per invocation; a single send asks for one number.
 *
 * WHO IS SKIPPED
 *  - Marketing (the free nudges, the welcome, broadcasts, follow-ups): always.
 *  - Booking messages (the confirmation of a slot she just booked, the 24h and
 *    1h call reminders): skipped too, while OPTED_OUT_GETS_BOOKING_MESSAGES is
 *    false. Whether a woman who said STOP still gets the reminder for a call
 *    she booked herself is the owner's call; it is one constant.
 *  - His own manual replies from the inbox are not automated and are never
 *    blocked: she may write again and he may answer.
 *
 * UNKNOWN (D1 down or slow): a bulk MARKETING run holds its sends (a nudge
 * that waits for the next run costs nothing); a single send or a booking
 * message goes out. Off Cloudflare there is no database, nothing can have been
 * recorded, and every check says "not opted out".
 *
 * PRIVACY: phone_key is the SHA-256 of "p:" + her last 10 digits (lib/journey-
 * store hashKey). Never the number, never her words.
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { hashKey } from "./journey-store.ts";

// ── Deciding what counts as STOP (pure) ──────────────────────────────────────

/**
 * Whole-message phrases, after normalise(). Carried over from the retired
 * auto-reply's opt-out rule (retired/2026-11/lib/wa-autoreply.ts) and widened
 * with the common English variants. "stop promotions" is the label of Meta's
 * own opt-out quick reply on marketing templates.
 *
 * The Hinglish ones ("band karo", "mat bhejo") are in on purpose and are on
 * the owner's list to confirm.
 */
export const STOP_PHRASES: ReadonlySet<string> = new Set([
  "stop",
  "stop all",
  "stopall",
  "stop please",
  "please stop",
  "stop it",
  "stop messages",
  "stop messaging",
  "stop messaging me",
  "stop sending",
  "stop sending messages",
  "stop promotions",
  "unsubscribe",
  "opt out",
  "optout",
  "do not message",
  "do not message me",
  "dont message",
  "dont message me",
  "no more messages",
  "remove me",
  "band karo",
  "message band karo",
  "messages band karo",
  "mat bhejo",
  "message mat bhejo",
  "msg mat bhejo",
]);

/** Lower-cased, punctuation and emoji stripped, spaces collapsed. "Don't!" -> "dont". */
export function normalise(text: string): string {
  return String(text ?? "")
    .toLowerCase()
    .replace(/['‘’`]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isStopMessage(text: string | null | undefined): boolean {
  const n = normalise(String(text ?? ""));
  return n.length > 0 && STOP_PHRASES.has(n);
}

/**
 * ThyroWell's nightly check-in uses this same number and signs its buttons
 * with these payload prefixes (open PR #170, lib/wa-coaching-tap). A coaching
 * tap is never a STOP, whatever its label says.
 */
const COACHING_PREFIXES = ["twd:", "twm:"] as const;

export type InboundStopShape = {
  text?: { body?: string };
  button?: { payload?: string; text?: string };
  interactive?: { button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } };
};

/**
 * Does this inbound message ask us to stop? Her typed text, a template
 * button's label or payload (Meta's "Stop promotions"), or an interactive
 * reply. Never a ThyroWell coaching tap: a coaching prefix on ANY of her
 * reply ids (template button payload, button reply, list reply) rules it out.
 */
export function isStopInbound(m: InboundStopShape): boolean {
  const replyIds = [m.button?.payload, m.interactive?.button_reply?.id, m.interactive?.list_reply?.id].map((v) => String(v ?? ""));
  if (replyIds.some((id) => COACHING_PREFIXES.some((p) => id.startsWith(p)))) return false;
  return [
    m.text?.body,
    m.button?.text,
    m.button?.payload,
    m.interactive?.button_reply?.title,
    m.interactive?.button_reply?.id,
    m.interactive?.list_reply?.title,
  ].some((t) => isStopMessage(t));
}

// ── Policy (pure) ────────────────────────────────────────────────────────────

/** marketing: nudges, welcome, broadcasts, follow-ups. booking: confirmation and call reminders. */
export type SendKind = "marketing" | "booking";

/**
 * OWNER DECISION, open: does a woman who replied STOP still get the utility
 * messages about a call she booked herself (the confirmation and the 24h / 1h
 * reminders)? false = no, she said stop. Cal.com's own confirmation and
 * reminder emails still reach her either way.
 *
 * Part of the same decision: Meta defines its "Stop promotions" quick reply
 * as an opt-out from MARKETING only, but it is stored here like a typed STOP,
 * so with this false a tap on a free nudge also silences the WhatsApp
 * confirmation and reminders of a call she books later. The options are a
 * stored scope (marketing-only for the button, everything for a typed STOP)
 * or booking messages kept for button opt-outs.
 */
export const OPTED_OUT_GETS_BOOKING_MESSAGES = false;

/** Is this kind of message withheld from an opted-out number? */
export function optOutBlocks(kind: SendKind, keepBooking: boolean = OPTED_OUT_GETS_BOOKING_MESSAGES): boolean {
  return kind === "marketing" || !keepBooking;
}

/**
 * Templates Meta has approved as UTILITY (audit/meta/whatsapp-templates.md,
 * read 28-Nov-2026). Every other name counts as marketing, including drafts
 * whose category is not known yet (call_thank_you_v1, followup_day*_v1):
 * an unknown template to an opted-out number is refused, not guessed at.
 *
 * A template Meta has moved to Marketing must be taken off this list in the
 * next pull request (the Today screen and the owner alert say when that
 * happens, lib/wa-template-moves). The list is never changed at run time.
 * The 24-hour hold after a #131049 block (lib/wa-cap) reads this list too:
 * it holds marketing templates and never a Utility one.
 */
export const UTILITY_TEMPLATES: ReadonlySet<string> = new Set([
  "booking_confirmed_free_v4", // approved as Utility in WhatsApp Manager, 7-Dec-2026 (premium copy)
  "booking_rescheduled_v2", // approved as Utility in WhatsApp Manager, 7-Dec-2026 (premium copy)
  "booking_cancelled_v2", // approved as Utility in WhatsApp Manager, 7-Dec-2026 (premium copy)
  "call_reminder_24h_v3", // approved as Utility in WhatsApp Manager, 7-Dec-2026 (premium copy)
  "call_reminder_1h_v3", // approved as Utility in WhatsApp Manager, 7-Dec-2026 (premium copy)
  "assessment_result_v2", // approved as Utility in WhatsApp Manager, 7-Dec-2026 (premium copy)
  "booking_confirmed_free_v3", // approved as Utility in WhatsApp Manager, 7-Dec-2026
  "assessment_result_v1", // approved as Utility in WhatsApp Manager, 2-Dec-2026
  "booking_confirmed_free_v2",
  "booking_confirmed_free",
  "booking_confirmed_partner_v1",
  "call_reminder_24h",
  "call_reminder_1h",
  "call_reminder_24h_v2", // approved as Utility in WhatsApp Manager, 7-Dec-2026
  "call_reminder_1h_v2", // approved as Utility in WhatsApp Manager, 7-Dec-2026
  "booking_rescheduled_v1", // approved as Utility in WhatsApp Manager, 7-Dec-2026
  "booking_cancelled_v1", // approved as Utility in WhatsApp Manager, 7-Dec-2026
  "payment_receipt_v2",
  "payment_confirmed_v2",
  "call_morning_of_v1", // approved as Utility in WhatsApp Manager, seen 24-Dec-2026
  "call_starting_10m_v1", // approved as Utility in WhatsApp Manager, seen 24-Dec-2026
  "noshow_rebook_v1", // approved as Utility in WhatsApp Manager, seen 24-Dec-2026
]);

export function isMarketingTemplate(name: string): boolean {
  return !UTILITY_TEMPLATES.has(String(name ?? "").trim());
}

/**
 * Split a bulk list by the opted-out set (last-10-digit keys). Index order is
 * kept, so per-row sheet stamping still lands on the right rows.
 */
export function splitByOptOut<T extends { phone: string }>(
  items: T[],
  optedOut: ReadonlySet<string>,
): { keep: T[]; optedOut: T[] } {
  const keep: T[] = [];
  const out: T[] = [];
  for (const it of items) (optedOut.has(digits10(it.phone)) ? out : keep).push(it);
  return { keep, optedOut: out };
}

/**
 * A bulk job's list after the opt-out list. `optedOut` is the set from ONE
 * optedOutSet call for the whole run, or null when it could not be read:
 * then a marketing list is held whole (it goes on the next run) and a booking
 * list goes out (a reminder for a call she booked is time-critical).
 */
export function applyOptOut<T extends { phone: string }>(
  items: T[],
  optedOut: ReadonlySet<string> | null,
  kind: SendKind,
  keepBooking: boolean = OPTED_OUT_GETS_BOOKING_MESSAGES,
): { keep: T[]; optedOut: number; held: number } {
  if (!optOutBlocks(kind, keepBooking)) return { keep: items, optedOut: 0, held: 0 };
  if (optedOut === null) {
    return kind === "marketing" ? { keep: [], optedOut: 0, held: items.length } : { keep: items, optedOut: 0, held: 0 };
  }
  const s = splitByOptOut(items, optedOut);
  return { keep: s.keep, optedOut: s.optedOut.length, held: 0 };
}

// ── D1 ───────────────────────────────────────────────────────────────────────

/** Same schema as migrations/0010_wa_optout.sql (a test holds the two together). */
export const WA_OPTOUT_DDL = [
  `CREATE TABLE IF NOT EXISTS wa_optout (
    phone_key  TEXT PRIMARY KEY,
    at         INTEGER NOT NULL
  )`,
];

/** For the tests only: the routes use the worker's binding and the real clock. */
export type OptOutDeps = { db?: () => Promise<D1Database | null>; now?: () => number };

/** D1 caps bound parameters per query at 100. */
const IN_CHUNK = 50;
const TIMEOUT_MS = 2500;

/** Her number's last 10 digits, the form both lists compare by. */
export function digits10(s: string): string {
  // Sheets can hand back a number cell as "98xxxxxxxx.0".
  return String(s ?? "").trim().replace(/\.0$/, "").replace(/\D/g, "").slice(-10);
}
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const params = (n: number) => Array.from({ length: n }, (_, i) => `?${i + 1}`).join(", ");

const ready = new WeakSet<D1Database>();

async function ensureTable(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  await db.batch(WA_OPTOUT_DDL.map((sql) => db.prepare(sql)));
  ready.add(db);
}

/** Rejects when `work` has not answered after `ms`. */
export function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * What recordOptOut did. "added": this call put her on the list (the INSERT
 * changed a row), which happens once per number, ever, since nothing removes
 * a row. "already": she was on it before, or D1 did not say whether a row
 * changed. false: nothing could be stored (not a number, no database, D1
 * down). Both truthy answers mean she is on the list.
 */
export type OptOutRecord = "added" | "already" | false;

/**
 * The one reply to a STOP that put her on the list (lib/wa-webhook sends it
 * free-form, inside the window her message opened). Never sent for a repeat.
 */
export const STOP_REPLY_TEXT = "Done ✅ You will not get any more messages from us.";

/**
 * She asked us to stop. Keeps the FIRST time she said it. Never throws.
 */
export async function recordOptOut(phone: string, deps: OptOutDeps = {}): Promise<OptOutRecord> {
  try {
    const p = digits10(phone);
    if (p.length !== 10) return false;
    const db = await (deps.db ?? getLedgerDb)();
    if (!db) return false;
    await within(TIMEOUT_MS, ensureTable(db));
    const r = await within(
      TIMEOUT_MS,
      db
        .prepare("INSERT INTO wa_optout (phone_key, at) VALUES (?1, ?2) ON CONFLICT(phone_key) DO NOTHING")
        .bind(await hashKey(`p:${p}`), (deps.now ?? Date.now)())
        .run(),
    );
    // Unknown counts as "already": a missing count must never send a reply twice.
    return Number(r?.meta?.changes ?? 0) > 0 ? "added" : "already";
  } catch (err) {
    console.error("[wa-optout] record failed (swallowed):", errText(err));
    return false;
  }
}

/**
 * The numbers among `phones` that opted out, as last-10-digit strings. ONE
 * D1 batch for the whole list. An empty set off Cloudflare; null when the
 * read failed (the caller decides what unknown means for its messages).
 */
export async function optedOutSet(phones: string[], deps: OptOutDeps = {}): Promise<Set<string> | null> {
  const out = new Set<string>();
  const unique = [...new Set(phones.map(digits10).filter((p) => p.length === 10))];
  if (!unique.length) return out;
  try {
    const db = await (deps.db ?? getLedgerDb)();
    if (!db) return out;
    const hashes = await Promise.all(unique.map((p) => hashKey(`p:${p}`)));
    const byKey = new Map(hashes.map((h, i) => [h, unique[i]]));
    await within(TIMEOUT_MS, ensureTable(db));
    const keys = [...byKey.keys()];
    const statements = [];
    for (let i = 0; i < keys.length; i += IN_CHUNK) {
      const part = keys.slice(i, i + IN_CHUNK);
      statements.push(db.prepare(`SELECT phone_key FROM wa_optout WHERE phone_key IN (${params(part.length)})`).bind(...part));
    }
    const results = await within(TIMEOUT_MS, db.batch<{ phone_key: string }>(statements));
    for (const res of results) {
      for (const r of res.results ?? []) {
        const p = byKey.get(r.phone_key);
        if (p) out.add(p);
      }
    }
    return out;
  } catch (err) {
    console.error("[wa-optout] read failed (swallowed):", errText(err));
    return null;
  }
}

/** One number: true, false, or null when it could not be read. */
export async function isOptedOut(phone: string, deps: OptOutDeps = {}): Promise<boolean | null> {
  const p = digits10(phone);
  if (p.length !== 10) return false;
  const set = await optedOutSet([p], deps);
  return set === null ? null : set.has(p);
}

/**
 * For a single automated send: "opted_out" when this message must not go to
 * her, null when it may. Unknown goes out (see the header).
 */
export async function optOutSkip(phone: string, kind: SendKind, deps: OptOutDeps = {}): Promise<"opted_out" | null> {
  if (!optOutBlocks(kind)) return null;
  const out = await isOptedOut(phone, deps);
  if (out === null) console.warn(`[wa-optout] opt-out list unreadable for ***${digits10(phone).slice(-4)}; ${kind} message sent anyway`);
  return out ? "opted_out" : null;
}

/** How many numbers are on the list, or null when it could not be read. */
export async function countOptedOut(deps: OptOutDeps = {}): Promise<number | null> {
  try {
    const db = await (deps.db ?? getLedgerDb)();
    if (!db) return null;
    await within(TIMEOUT_MS, ensureTable(db));
    const r = await within(TIMEOUT_MS, db.prepare("SELECT COUNT(*) AS n FROM wa_optout").first<{ n: number }>());
    return Number(r?.n ?? 0);
  } catch (err) {
    console.error("[wa-optout] count failed (swallowed):", errText(err));
    return null;
  }
}
