/**
 * lib/wa-cap.ts — SERVER ONLY. The 24-hour hold after Meta's per-user limit
 * on marketing templates (#131049), as the senders use it (WA-10).
 *
 * THE RULE (lib/wa-delivery holdForCap): a MARKETING template is not sent to a
 * number that had a #131049 failure in the last 24 hours. A utility template
 * is never held. The failure arrives as a delivery status, so D1 wa_status
 * (lib/wa-status) is the record, keyed by the hash of her number.
 *
 * WHO ASKS
 *  - The five-minute poll: readCapHold once for the women a marketing
 *    template could reach this run, then splitByCap on each list. A held row
 *    is not sent, not stamped and takes nothing from the send budget, so it
 *    comes back on a later run.
 *  - The quiz result's marketing fallbacks (lib/whatsapp sendQuizResult) and
 *    POST /api/admin/send-template: isCappedNow for the one number.
 *  - POST /api/admin/broadcast: readCapHold for its list.
 *
 * HER OPEN WINDOW COMES FIRST (12-Dec-2026). A woman who wrote to us in the
 * last 24 hours can be sent the same words as free-form text: no template, so
 * no #131049 and no charge. The poll reads the Messages tab's first three
 * columns once (windowMessagesFrom), asks openWindowPhones for the women on
 * its marketing lists, and splitMarketingByWindow sends the open ones as text
 * whether or not they are held, and the rest down the template path above.
 *
 * A HOLD ONLY EVER REMOVES A SEND. Nothing here sends, and nothing here can
 * add a message for anyone.
 *
 * UNKNOWN IS "NOT HELD": no database (next dev, node --test), or a read that
 * failed, holds nobody, so every sender behaves as it did before this file.
 *
 * COST: one D1 read per call. Hashing happens only when that read found a
 * capped number, and then only for the numbers asked about.
 *
 * PRIVACY: only hashes are compared. Never the number in a log.
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { hashKey } from "./journey-store.ts";
import { cappedKeys, holdForCap } from "./wa-delivery.ts";
import { replyWindow } from "./summary.ts";

/** What a held send answers with, and the `error` of the admin routes' 409. */
export const CAP_HOLD_ERROR = "capped_24h";

/** The words the admin screen shows for a held send. */
export const CAP_HOLD_HINT =
  "WhatsApp blocked a marketing message to her in the last 24 hours. Try again tomorrow, or send from your phone.";

/** For the tests only: the routes use the worker's binding and the real clock. */
export type CapDeps = { db?: () => Promise<D1Database | null>; now?: () => number };

const digits10 = (s: string) => String(s ?? "").replace(/\D/g, "").slice(-10);

/** wa_status.phone_key for a number: the hash of "p:" + her last 10 digits. "" for anything shorter. */
export async function capKeyOf(phone: string): Promise<string> {
  const p = digits10(phone);
  return p.length === 10 ? hashKey(`p:${p}`) : "";
}

/**
 * Of `phones`, the ones a marketing template must not go to now, as
 * last-10-digit strings. `capped` is the set from cappedKeys. An empty set
 * costs nothing: no number is hashed.
 */
export async function heldAmong(phones: readonly string[], capped: ReadonlySet<string>): Promise<Set<string>> {
  const held = new Set<string>();
  if (!capped.size) return held;
  const unique = [...new Set(phones.map(digits10).filter((p) => p.length === 10))];
  const keys = await Promise.all(unique.map((p) => hashKey(`p:${p}`)));
  unique.forEach((p, i) => {
    if (holdForCap(true, keys[i], capped)) held.add(p);
  });
  return held;
}

/**
 * For a bulk job: the numbers among `phones` that are held for a marketing
 * template right now (last-10-digit strings). ONE D1 read for the whole
 * list, and none when the list is empty. Never throws; unknown holds nobody.
 */
export async function readCapHold(phones: readonly string[], deps: CapDeps = {}): Promise<Set<string>> {
  try {
    if (!phones.length) return new Set<string>();
    const db = await (deps.db ?? getLedgerDb)();
    if (!db) return new Set<string>();
    return await heldAmong(phones, await cappedKeys(db, (deps.now ?? Date.now)()));
  } catch (err) {
    console.error("[wa-cap] hold list unreadable, nothing held:", err instanceof Error ? err.message : String(err));
    return new Set<string>();
  }
}

/** PURE. Split a list by the held set from readCapHold. Order is kept. */
export function splitByCap<T extends { phone: string }>(items: readonly T[], held: ReadonlySet<string>): { keep: T[]; held: T[] } {
  const keep: T[] = [];
  const out: T[] = [];
  for (const it of items) (held.size && held.has(digits10(it.phone)) ? out : keep).push(it);
  return { keep, held: out };
}

/** One number: is a marketing template to her held right now? Unknown is false. */
export async function isCappedNow(phone: string, deps: CapDeps = {}): Promise<boolean> {
  const p = digits10(phone);
  if (p.length !== 10) return false;
  return (await readCapHold([p], deps)).has(p);
}

// ── Her 24-hour window, before any marketing template ──────────────────────

/** One Messages tab line as replyWindow reads it. */
export type WindowMessage = { phone: string; direction: "in" | "out"; ts: string };

/**
 * PURE. The rows of a `Messages!A2:C` read (A time, B phone, C direction) as
 * replyWindow reads them. Rows without a time or a phone are dropped.
 */
export function windowMessagesFrom(values: readonly (readonly unknown[])[] | null | undefined): WindowMessage[] {
  const out: WindowMessage[] = [];
  for (const r of values ?? []) {
    const ts = String(r?.[0] ?? "").trim();
    const phone = String(r?.[1] ?? "").replace(/\D/g, "");
    if (!ts || !phone) continue;
    out.push({ ts, phone, direction: String(r?.[2] ?? "in").trim() === "out" ? "out" : "in" });
  }
  return out;
}

/**
 * PURE. Of `phones`, the ones whose 24-hour window is open at `now`, as
 * last-10-digit strings, by lib/summary replyWindow (her last inbound line in
 * the last 24 hours). Null `messages` (the tab could not be read) answers
 * null: every window unknown, so every send takes the template path.
 * One pass over the messages, whatever the number of phones.
 */
export function openWindowPhones(
  messages: readonly WindowMessage[] | null,
  phones: readonly string[],
  now: number,
): Set<string> | null {
  if (!messages) return null;
  const want = new Set(phones.map(digits10).filter((p) => p.length === 10));
  const open = new Set<string>();
  if (!want.size) return open;
  const theirs = messages.filter((m) => m.direction === "in" && want.has(digits10(m.phone)));
  for (const p of want) if (replyWindow(theirs, p, now).open) open.add(p);
  return open;
}

/**
 * PURE. Split a marketing list by her window, then by the cap. Order is kept.
 *   text      window open: the same words as free-form text, held or not.
 *   template  window shut or unknown, not held: the template as before.
 *   held      window shut or unknown, held for #131049: nothing this run.
 */
export function splitMarketingByWindow<T extends { phone: string }>(
  items: readonly T[],
  open: ReadonlySet<string> | null,
  held: ReadonlySet<string>,
): { text: T[]; template: T[]; held: T[] } {
  const out = { text: [] as T[], template: [] as T[], held: [] as T[] };
  for (const it of items) {
    const p = digits10(it.phone);
    if (open?.has(p)) out.text.push(it);
    else if (held.has(p)) out.held.push(it);
    else out.template.push(it);
  }
  return out;
}
