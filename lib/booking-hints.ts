/**
 * lib/booking-hints.ts — SERVER-ONLY. Her own browser's IP address and user
 * agent, kept for a few days so the server-side Meta Schedule can carry them.
 *
 * WHY (2-Dec-2026). Schedule is the event the ads optimise for, and its server
 * leg is sent by /api/cal-webhook. That request comes from Cal.com's server, so
 * the route rightly never reads the request's IP or user agent: they would be
 * Cal's datacenter, not her. The result was a server Schedule with NO device
 * signals at all. Counted from the D1 ledger on 2-Dec, real server events since
 * 10-Oct carried client_user_agent on 100% of Lead and QuizComplete and on 0%
 * of Schedule. Meta requires client_user_agent for action_source "website" and
 * recommends client_ip_address. Under the cancelled Stape setup they arrived
 * without anyone asking, because Stape's server received the browser's own
 * request.
 *
 * HOW. /api/quiz-lead sees her real browser request when she submits the quiz
 * gate. For a verified submission it saves (lead id, IP, user agent, fbc, fbp)
 * here. When she books, /session-booked passes the same lead id to Cal.com as
 * booking metadata, and /api/cal-webhook reads the hint back by that id.
 *
 * fbc / fbp too, as a FALLBACK only. The same ledger count showed the server
 * Schedule with a click id (fbc) on 77% of real bookings against 92% of Leads,
 * and a browser id (fbp) on 95%: some bookings reach Cal.com without them in
 * the booking metadata. The webhook keeps the metadata value first, then the
 * request cookie, and uses the hint only when both are empty (firstSignal).
 *
 * FAIL-OPEN. Nothing here throws, and every D1 call gives up after 2 s. No
 * binding (Vercel copy, next dev, node --test), a missing table, an error or a
 * timeout all mean "no hint": the Schedule goes exactly as it did before.
 *
 * PRIVACY. An IP address is personal data. A row holds only the lead id (a
 * random id, never a phone or email), the IP and the user agent. It is kept at
 * most HINT_MAX_AGE_MS: purgeBookingHints deletes older rows from the
 * every-15-minutes /api/cron/meta-retry run (so the limit holds even when no
 * quiz comes in for weeks), every save deletes them too, and a read ignores
 * them. fbc and fbp are Meta's own cookie values, kept on the same terms.
 * A Schedule carries the hint's IP to Meta. If that send fails, the ledger
 * keeps the event, IP included, until its last retry: at most 6 days after the
 * booking (lib/ledger.ts, PRIVACY).
 * Never a name, phone or email.
 */
import type { D1Database } from "./ledger.ts";

/** A booking more than a week after the quiz goes without device signals. */
export const HINT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Same schema as migrations/0012_booking_hints.sql (a test holds the two together). */
export const BOOKING_HINTS_DDL = [
  `CREATE TABLE IF NOT EXISTS booking_hints (
    lead_id TEXT PRIMARY KEY,
    ip      TEXT,
    ua      TEXT,
    fbc     TEXT,
    fbp     TEXT,
    at      INTEGER NOT NULL
  )`,
];

export type BookingHint = { ip: string | null; ua: string | null; fbc: string | null; fbp: string | null };

const D1_TIMEOUT_MS = 2000;
const MAX_UA_LENGTH = 512;
const MAX_FBC_LENGTH = 256;
const MAX_FBP_LENGTH = 128;
const readyDbs = new WeakSet<D1Database>();

/**
 * Exactly the ids the two booking paths mint, and nothing else:
 *   app/decode/DecodeQuiz.tsx      `dq_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
 *   app/schedule/ScheduleClient.tsx `sched_${Date.now()}_${…same…}`
 * Date.now() is 13 digits; slice(2, 8) gives 1 to 6 base-36 characters. A
 * 10-digit run (a phone number) can never match, whatever its prefix.
 */
const LEAD_ID = /^(dq|sched)_\d{13}_[a-z0-9]{1,6}$/;

export function isHintLeadId(leadId: string): boolean {
  return typeof leadId === "string" && LEAD_ID.test(leadId);
}

/** A plain IPv4 or IPv6 address, or null. Anything else is not kept. */
export function cleanIp(ip: string | null | undefined): string | null {
  const s = String(ip ?? "").trim();
  if (!s) return null;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (v4) return v4.slice(1).every((n) => Number(n) <= 255) ? s : null;
  if (s.length <= 45 && s.includes(":") && /^[0-9a-fA-F:.]+$/.test(s)) return s;
  return null;
}

export function cleanUa(ua: string | null | undefined): string | null {
  const s = String(ua ?? "").trim();
  return s ? s.slice(0, MAX_UA_LENGTH) : null;
}

/**
 * Meta's cookie format, "fb.<subdomain index>.<creation time ms>.<value>":
 * fbc carries the fbclid as its value, fbp a random number. Meta's own pixel
 * script may add one more part at the end, of 2 or 8 characters, and that part
 * belongs to the value: it is kept as it is. Anything else is not kept, so a
 * mangled value can never reach Meta from here.
 */
const META_COOKIE = /^fb\.\d\.\d{10,16}\.[A-Za-z0-9_-]+(?:\.(?:[A-Za-z0-9_-]{2}|[A-Za-z0-9_-]{8}))?$/;

export function cleanFbc(v: string | null | undefined): string | null {
  const s = String(v ?? "").trim();
  return s && s.length <= MAX_FBC_LENGTH && META_COOKIE.test(s) ? s : null;
}

export function cleanFbp(v: string | null | undefined): string | null {
  const s = String(v ?? "").trim();
  return s && s.length <= MAX_FBP_LENGTH && META_COOKIE.test(s) ? s : null;
}

/**
 * The first non-empty value, and where it came from. cal-webhook passes the
 * booking metadata first, then the request cookie, then the hint, so the hint
 * only ever FILLS a gap: it never replaces a value the booking carried.
 */
export function firstSignal(
  ...candidates: [source: string, value: string | null | undefined][]
): { value: string; source: string } {
  for (const [source, value] of candidates) {
    const v = String(value ?? "").trim();
    if (v) return { value: v, source };
  }
  return { value: "", source: "none" };
}

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Save her device signals under her lead id, and drop every row past
 * HINT_MAX_AGE_MS in the same batch. True only when the write landed.
 *
 * A second post for the same lead (the gate's Back button resubmits it) keeps
 * what the first one had unless it brings a newer value: a later post without
 * her click id must not wipe the one she arrived with (COALESCE below).
 */
export async function saveBookingHint(
  db: D1Database | null,
  h: { leadId: string; ip?: string | null; ua?: string | null; fbc?: string | null; fbp?: string | null; at: number },
): Promise<boolean> {
  if (!db || !isHintLeadId(h.leadId)) return false;
  const ip = cleanIp(h.ip);
  const ua = cleanUa(h.ua);
  const fbc = cleanFbc(h.fbc);
  const fbp = cleanFbp(h.fbp);
  if (!ip && !ua && !fbc && !fbp) return false;
  try {
    if (!readyDbs.has(db)) {
      await within(D1_TIMEOUT_MS, db.batch(BOOKING_HINTS_DDL.map((sql) => db.prepare(sql))));
      readyDbs.add(db);
    }
    await within(
      D1_TIMEOUT_MS,
      db.batch([
        db
          .prepare(
            `INSERT INTO booking_hints (lead_id, ip, ua, fbc, fbp, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT (lead_id) DO UPDATE SET
               ip  = COALESCE(excluded.ip,  booking_hints.ip),
               ua  = COALESCE(excluded.ua,  booking_hints.ua),
               fbc = COALESCE(excluded.fbc, booking_hints.fbc),
               fbp = COALESCE(excluded.fbp, booking_hints.fbp),
               at  = excluded.at`,
          )
          .bind(h.leadId, ip, ua, fbc, fbp, h.at),
        db.prepare(`DELETE FROM booking_hints WHERE at < ?1`).bind(h.at - HINT_MAX_AGE_MS),
      ]),
    );
    return true;
  } catch (err) {
    console.error("[booking-hints] save failed (Schedule will go without device signals):", err instanceof Error ? err.message : String(err));
    return false;
  }
}

/**
 * Her saved device signals, or null when there is no fresh hint or the ledger
 * could not answer. Never creates the table: a read before the first save
 * simply finds nothing.
 */
export async function readBookingHint(db: D1Database | null, leadId: string, nowMs: number): Promise<BookingHint | null> {
  if (!db || !isHintLeadId(leadId)) return null;
  try {
    const row = await within(
      D1_TIMEOUT_MS,
      db
        .prepare(`SELECT ip, ua, fbc, fbp FROM booking_hints WHERE lead_id = ?1 AND at >= ?2`)
        .bind(leadId, nowMs - HINT_MAX_AGE_MS)
        .first<{ ip: string | null; ua: string | null; fbc: string | null; fbp: string | null }>(),
    );
    if (!row) return null;
    const hint: BookingHint = { ip: cleanIp(row.ip), ua: cleanUa(row.ua), fbc: cleanFbc(row.fbc), fbp: cleanFbp(row.fbp) };
    return hint.ip || hint.ua || hint.fbc || hint.fbp ? hint : null;
  } catch (err) {
    console.error("[booking-hints] read failed (Schedule goes without device signals):", err instanceof Error ? err.message : String(err));
    return null;
  }
}

/**
 * Delete every hint older than HINT_MAX_AGE_MS. Called by /api/cron/meta-retry
 * every 15 minutes, which is what guarantees the 7-day limit: the purge inside
 * saveBookingHint only runs while quizzes keep coming. Best-effort: the number
 * of rows deleted, 0 before the table exists, null on any other failure.
 * Never throws, gives up after 2 s.
 */
export async function purgeBookingHints(db: D1Database | null, nowMs: number): Promise<number | null> {
  if (!db) return null;
  try {
    const r = await within(
      D1_TIMEOUT_MS,
      db.prepare(`DELETE FROM booking_hints WHERE at < ?1`).bind(nowMs - HINT_MAX_AGE_MS).run(),
    );
    return Number(r?.meta?.changes ?? 0);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/no such table/i.test(msg)) return 0;
    console.error("[booking-hints] purge failed (retried on the next run):", msg);
    return null;
  }
}

/** For logs: which signals a hint carries, never their values. */
export function describeHint(h: BookingHint | null): string {
  if (!h) return "none";
  return [h.ip ? "ip" : "", h.ua ? "ua" : "", h.fbc ? "fbc" : "", h.fbp ? "fbp" : ""].filter(Boolean).join("+") || "empty";
}
