/**
 * lib/roadmap.ts — her post-call roadmap (/r/<token>): whether it may go by
 * itself or waits for his price tap, the record of it in D1 (thyroid-ledger,
 * table roadmaps, migrations/0033), the recording-consent check that comes
 * before a transcript is read, and the readers the page, the desk and the
 * follow-ups use.
 *
 * WHO WRITES WHAT
 *   saveRoadmapFacts     the Fathom webhook, after the transcript was read
 *                        (only when callRecordingConsent says "granted")
 *   lib/jobs/roadmap.ts  ensureRoadmap, then holdRoadmap or readyRoadmap,
 *                        then claim, send, markRoadmapSent
 *   confirmRoadmapPrice  his one tap on the desk: the price he said; the next
 *                        poll sends it under the same rules as any other, or,
 *                        by hand, the poll leaves it and he sends it (BY_HAND)
 *   markRoadmapSent      also for "I sent the link from my phone" (via phone)
 *   roadmapForPage       her page: the price, the extras, the call date
 *   markRoadmapOpened    her page, after the response, on her first real open
 *   listRoadmapHolds     the desk's "Confirm price" items, and sends to check by hand
 *   readSentRoadmaps     the follow-ups: when each one went, and its link
 *
 * THE DECISION (decideRoadmap, pure): it goes by itself only when she agreed
 * to the recording, the transcript was read, exactly one programme total was
 * said, plainly, with no lower figure offered, that total is a configured
 * price with a payment link, and it matches any price he typed on the desk.
 * Anything else waits for his tap, with the reason and a price to offer first.
 *
 * Every D1 function takes the database first; the job and the routes pass
 * getLedgerDb(), the tests pass node:sqlite. The table is created lazily, so
 * nothing waits for the migration.
 *
 * PRIVACY (migrations/0001): no raw name, phone or email in D1. Her phone is
 * stored as phone_key (lib/journey-store hashKey of "p:" + 10 digits).
 */
import type { D1Database } from "./ledger.ts";
import { hashKey } from "./journey-store.ts";
import { isPriceTier, payLinkFor, type PaymentLinks } from "./payment-links.ts";
import { isRoadmapExtraId, type RoadmapExtraId } from "./roadmap-copy.ts";

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

/** Her page's address, before the token. */
export const ROADMAP_BASE = "https://www.swapnilumbarkarfitness.in/r/";
/** How long her page stays open after the price is set. */
export const PAGE_DAYS = 30;
/**
 * A claim is dropped only when the send did not go, and cleared when it is
 * marked sent; it is never taken over. One older than this was neither, so
 * whether her message went is not known: the desk lists it to check by hand.
 */
export const CLAIM_TTL_MS = 2 * MINUTE;
/**
 * hold_reason of a priced roadmap he sends himself. The job never sends it and
 * never changes the mark; it stays until markRoadmapSent, or until he sets the
 * price again without it.
 */
export const BY_HAND = "by_hand";
/** How far back the desk lists calls that still wait for a price. */
export const HOLD_LIST_DAYS = 7;

/** Same schema as migrations/0033_roadmaps.sql (a test holds the two together). */
export const ROADMAPS_DDL = [
  `CREATE TABLE IF NOT EXISTS roadmaps (
  booking_uid TEXT PRIMARY KEY,
  token       TEXT NOT NULL UNIQUE,
  phone_key   TEXT NOT NULL,
  call_at     INTEGER,
  facts       TEXT,
  status      TEXT NOT NULL DEFAULT 'new',
  hold_reason TEXT,
  suggested   INTEGER,
  price       INTEGER,
  extras      TEXT,
  claimed_at  INTEGER,
  sent_at     INTEGER,
  sent_via    TEXT,
  priced_by   TEXT,
  opened_at   INTEGER,
  expires_at  INTEGER,
  created_at  INTEGER NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS idx_roadmaps_phone ON roadmaps (phone_key)`,
];

// ── The token ────────────────────────────────────────────────────────────────

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** 32 random bytes as base64url: 43 characters, nothing about her in it. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function isToken(s: unknown): s is string {
  return typeof s === "string" && TOKEN_RE.test(s);
}

export const roadmapUrl = (token: string) => `${ROADMAP_BASE}${token}`;

/** "p:" + her last 10 digits, hashed: the ledger's phone key. "" for fewer digits. */
export async function phoneKeyOf(phone: string): Promise<string> {
  const d = String(phone ?? "").replace(/\D/g, "").slice(-10);
  return d.length === 10 ? hashKey(`p:${d}`) : "";
}

// ── The facts read from the call ─────────────────────────────────────────────

export type RoadmapFacts = {
  /** Every different full-programme total he said, in the order said. */
  totals: number[];
  /** One total, said plainly, nothing later that could change it. */
  priceClear: boolean;
  /** A figure below the first total was offered. */
  discount: boolean;
  /** The extras he named, as ids from lib/roadmap-copy. */
  extras: RoadmapExtraId[];
};

/** The fields of lib/call-extract's CallExtraction this file reads. */
export type ExtractionForRoadmap = {
  programme_totals_quoted?: number[] | null;
  price_clear?: boolean | null;
  discount_offered?: boolean | null;
  roadmap_extras_named?: readonly string[] | null;
  price_pitched?: number | null;
};

/**
 * The facts as stored. Totals are whole rupees above zero, each once. An
 * extraction from before the roadmap fields existed gives its first price
 * and is never counted as clear.
 */
export function factsFromExtraction(x: ExtractionForRoadmap): RoadmapFacts {
  const listed = Array.isArray(x.programme_totals_quoted) ? x.programme_totals_quoted : null;
  const raw = listed ?? (x.price_pitched != null ? [x.price_pitched] : []);
  const totals: number[] = [];
  for (const n of raw) {
    const r = Math.round(Number(n));
    if (Number.isFinite(r) && r > 0 && !totals.includes(r)) totals.push(r);
  }
  const extras = [...new Set((x.roadmap_extras_named ?? []).filter(isRoadmapExtraId))];
  return {
    totals,
    priceClear: listed !== null && x.price_clear === true,
    discount: x.discount_offered === true,
    extras,
  };
}

function parseFacts(json: string | null): RoadmapFacts | null {
  if (!json) return null;
  try {
    const f = JSON.parse(json) as Partial<RoadmapFacts>;
    return {
      totals: Array.isArray(f.totals) ? f.totals.filter((n) => Number.isFinite(n) && n > 0) : [],
      priceClear: f.priceClear === true,
      discount: f.discount === true,
      extras: Array.isArray(f.extras) ? f.extras.filter(isRoadmapExtraId) : [],
    };
  } catch {
    return null;
  }
}

function parseExtras(json: string | null): RoadmapExtraId[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter(isRoadmapExtraId) : [];
  } catch {
    return [];
  }
}

// ── The decision ─────────────────────────────────────────────────────────────

export type ConsentState = "granted" | "refused" | "unknown";

export type HoldReason =
  | "no_consent" // she did not agree to the recording, or no answer is on record
  | "not_read" // no transcript was read for this call
  | "no_price" // no programme price was said
  | "two_prices" // more than one total was said
  | "discount" // a lower figure was offered
  | "unsure" // the reader was not sure of the price
  | "not_a_tier" // the price said is not one of the configured prices
  | "no_link" // that price has no payment link saved
  | "typed_differs"; // the price typed on the desk is not the price heard

export type Decision =
  | { send: true; price: number; extras: RoadmapExtraId[] }
  | { send: false; reason: HoldReason; suggested: number | null; extras: RoadmapExtraId[] };

/**
 * Send, at which price, with which extras; or hold, why, and the price to
 * offer first on his tap. `typedPrice` is the price he typed on the desk for
 * this call, if any. Without consent the facts are not used at all.
 */
export function decideRoadmap(o: {
  consent: ConsentState;
  facts: RoadmapFacts | null;
  links: PaymentLinks;
  typedPrice?: number | null;
}): Decision {
  const typed = o.typedPrice != null && Number.isFinite(o.typedPrice) && o.typedPrice > 0 ? Math.round(o.typedPrice) : null;
  const firstTier = (...ns: (number | null | undefined)[]) => ns.find((n) => n != null && isPriceTier(n)) ?? null;
  const hold = (reason: HoldReason, suggested: number | null, extras: RoadmapExtraId[] = []): Decision => ({
    send: false,
    reason,
    suggested,
    extras,
  });

  if (o.consent !== "granted") return hold("no_consent", firstTier(typed));
  const f = o.facts;
  if (!f) return hold("not_read", firstTier(typed));
  const said = f.totals[0] ?? null;
  const suggested = firstTier(typed, said, f.totals[f.totals.length - 1]);
  if (f.totals.length === 0) return hold("no_price", suggested, f.extras);
  if (f.totals.length > 1) return hold("two_prices", suggested, f.extras);
  if (f.discount) return hold("discount", suggested, f.extras);
  if (!f.priceClear) return hold("unsure", suggested, f.extras);
  if (said == null || !isPriceTier(said)) return hold("not_a_tier", suggested, f.extras);
  if (typed != null && typed !== said) return hold("typed_differs", suggested, f.extras);
  if (!payLinkFor(said, o.links)) return hold("no_link", suggested, f.extras);
  return { send: true, price: said, extras: f.extras };
}

// ── D1 ───────────────────────────────────────────────────────────────────────

export type RoadmapStatus = "new" | "held" | "ready" | "sent";

export type RoadmapRow = {
  booking_uid: string;
  token: string;
  phone_key: string;
  call_at: number | null;
  facts: string | null;
  status: RoadmapStatus;
  hold_reason: string | null;
  suggested: number | null;
  price: number | null;
  extras: string | null;
  claimed_at: number | null;
  sent_at: number | null;
  sent_via: string | null;
  priced_by: string | null;
  opened_at: number | null;
  expires_at: number | null;
  created_at: number;
};

/** Keyed by the binding, so a test's fresh database gets its table too. */
const tableReady = new WeakMap<D1Database, Promise<void>>();

function ensureTable(db: D1Database): Promise<void> {
  let ready = tableReady.get(db);
  if (!ready) {
    ready = (async () => {
      for (const sql of ROADMAPS_DDL) await db.prepare(sql).run();
    })();
    // A failed attempt is not remembered: the next call tries again.
    ready.catch(() => tableReady.delete(db));
    tableReady.set(db, ready);
  }
  return ready;
}

const changed = (res: { meta?: { changes?: number } } | null | undefined) => Number(res?.meta?.changes ?? 0) > 0;

/** Her call's row, made (with a fresh token) the first time it is asked for. */
export async function ensureRoadmap(
  db: D1Database,
  call: { bookingUid: string; phoneKey: string; callAt: number | null; now: number },
): Promise<RoadmapRow | null> {
  await ensureTable(db);
  await db
    .prepare(
      `INSERT INTO roadmaps (booking_uid, token, phone_key, call_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(booking_uid) DO NOTHING`,
    )
    .bind(call.bookingUid, newToken(), call.phoneKey, call.callAt, call.now)
    .run();
  return readRoadmap(db, call.bookingUid);
}

export async function readRoadmap(db: D1Database, bookingUid: string): Promise<RoadmapRow | null> {
  await ensureTable(db);
  return db.prepare("SELECT * FROM roadmaps WHERE booking_uid = ?1").bind(bookingUid).first<RoadmapRow>();
}

/** Several calls' rows at once, keyed by booking uid. */
export async function readRoadmaps(db: D1Database, bookingUids: readonly string[]): Promise<Map<string, RoadmapRow>> {
  await ensureTable(db);
  const out = new Map<string, RoadmapRow>();
  // D1 takes at most 100 bound values in one statement.
  for (let i = 0; i < bookingUids.length; i += 90) {
    const part = bookingUids.slice(i, i + 90);
    if (!part.length) continue;
    const marks = part.map((_, j) => `?${j + 1}`).join(", ");
    const res = await db.prepare(`SELECT * FROM roadmaps WHERE booking_uid IN (${marks})`).bind(...part).all<RoadmapRow>();
    for (const r of res.results ?? []) out.set(r.booking_uid, r);
  }
  return out;
}

/** Puts a plan he sends by hand, not sent yet, under another number of hers. Answers the row as it is after. */
export async function moveRoadmapPhone(db: D1Database, bookingUid: string, phoneKey: string): Promise<RoadmapRow | null> {
  await ensureTable(db);
  await db
    .prepare(`UPDATE roadmaps SET phone_key = ?2 WHERE booking_uid = ?1 AND status = 'ready' AND hold_reason = '${BY_HAND}' AND claimed_at IS NULL`)
    .bind(bookingUid, phoneKey)
    .run();
  return readRoadmap(db, bookingUid);
}

/**
 * The facts read from her call's transcript. Call it only after
 * callRecordingConsent said "granted"; the job checks consent again before it
 * uses them. Facts arriving after the call was held are used on the next poll.
 * After his own price tap, also once her plan was sent, they only add the
 * extras he named to a page that names none.
 */
export async function saveRoadmapFacts(
  db: D1Database,
  call: { bookingUid: string; phone: string; callAt: number | null; facts: RoadmapFacts; now: number },
): Promise<boolean> {
  const phoneKey = await phoneKeyOf(call.phone);
  if (!call.bookingUid || !phoneKey) return false;
  await ensureTable(db);
  const res = await db
    .prepare(
      `INSERT INTO roadmaps (booking_uid, token, phone_key, call_at, facts, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(booking_uid) DO UPDATE SET facts = excluded.facts,
         extras = CASE WHEN roadmaps.priced_by = 'owner' THEN ?7 ELSE roadmaps.extras END
       WHERE roadmaps.status IN ('new', 'held')
          OR (roadmaps.priced_by = 'owner' AND COALESCE(roadmaps.extras, '[]') = '[]')`,
    )
    .bind(call.bookingUid, newToken(), phoneKey, call.callAt, JSON.stringify(call.facts), call.now, JSON.stringify(call.facts.extras))
    .run();
  return changed(res);
}

/** The facts stored for a row, or null. */
export const roadmapFacts = (row: Pick<RoadmapRow, "facts">) => parseFacts(row.facts);

/** It waits for his tap: why, the price to offer first, the extras for her page. */
export async function holdRoadmap(
  db: D1Database,
  bookingUid: string,
  hold: { reason: HoldReason | "late"; suggested: number | null; extras: RoadmapExtraId[] },
): Promise<boolean> {
  await ensureTable(db);
  const res = await db
    .prepare(
      `UPDATE roadmaps SET status = 'held', hold_reason = ?2, suggested = ?3, extras = ?4
        WHERE booking_uid = ?1 AND status IN ('new', 'held')`,
    )
    .bind(bookingUid, hold.reason, hold.suggested, JSON.stringify(hold.extras))
    .run();
  return changed(res);
}

/**
 * The price is set (read from the call, or his tap): her page opens, the
 * message waits for its turn, or for him (byHand). A price read from the call
 * never replaces one he sends by hand.
 */
export async function readyRoadmap(
  db: D1Database,
  bookingUid: string,
  set: { price: number; extras: RoadmapExtraId[] | null; by: "auto" | "owner"; now: number; byHand?: boolean },
): Promise<boolean> {
  if (!isPriceTier(set.price)) return false;
  await ensureTable(db);
  const res = await db
    .prepare(
      `UPDATE roadmaps SET status = 'ready', price = ?2, extras = COALESCE(?3, extras), priced_by = ?4,
              hold_reason = ?6, expires_at = ?5
        WHERE booking_uid = ?1 AND status IN ('new', 'held', 'ready') AND claimed_at IS NULL
          AND (?4 = 'owner' OR COALESCE(hold_reason, '') <> '${BY_HAND}')`,
    )
    .bind(bookingUid, set.price, set.extras ? JSON.stringify(set.extras) : null, set.by, set.now + PAGE_DAYS * DAY, set.byHand ? BY_HAND : null)
    .run();
  return changed(res);
}

export type ConfirmResult = { ok: true } | { ok: false; reason: "not_a_tier" | "not_found" | "already_sent" | "in_flight" };

/**
 * His one tap: the price he said on the call. The next poll sends it, with
 * the mode, STOP, sending hours and her window checked as for any send. With
 * byHand it never goes by itself: he sends it. The extras read from the call
 * go on her page when she agreed to the recording.
 */
export async function confirmRoadmapPrice(db: D1Database, bookingUid: string, tier: number, now: number, byHand = false): Promise<ConfirmResult> {
  if (!isPriceTier(tier)) return { ok: false, reason: "not_a_tier" };
  const before = await readRoadmap(db, bookingUid);
  const named = (before && roadmapFacts(before)?.extras) || [];
  const extras = before && named.length && (await callRecordingConsent(db, { phoneKey: before.phone_key })) === "granted" ? named : null;
  if (await readyRoadmap(db, bookingUid, { price: tier, extras, by: "owner", now, byHand })) return { ok: true };
  const row = await readRoadmap(db, bookingUid);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.status === "sent") return { ok: false, reason: "already_sent" };
  return { ok: false, reason: "in_flight" };
}

/** Why a ready one has not gone yet (her window is shut and the template is not approved), or NULL. */
export async function noteRoadmapWaiting(db: D1Database, bookingUid: string, reason: string | null): Promise<void> {
  await ensureTable(db);
  await db
    .prepare(
      `UPDATE roadmaps SET hold_reason = ?2
        WHERE booking_uid = ?1 AND status = 'ready' AND COALESCE(hold_reason, '') NOT IN (COALESCE(?2, ''), '${BY_HAND}')`,
    )
    .bind(bookingUid, reason)
    .run();
}

/**
 * Take the claim before a send. One statement decides, so two runs cannot
 * both win. A claim already there is never taken over, however old: its send
 * may have gone (see CLAIM_TTL_MS). One he sends by hand is never claimed.
 */
export async function claimRoadmapSend(db: D1Database, bookingUid: string, now: number): Promise<boolean> {
  await ensureTable(db);
  const res = await db
    .prepare(
      `UPDATE roadmaps SET claimed_at = ?2
        WHERE booking_uid = ?1 AND status = 'ready' AND claimed_at IS NULL
          AND COALESCE(hold_reason, '') <> '${BY_HAND}'`,
    )
    .bind(bookingUid, now)
    .run();
  return changed(res);
}

/**
 * It went (or he sent the link from his own phone): record when and how, and
 * drop the claim. By hand (phone) it is refused while a send that began less
 * than CLAIM_TTL_MS ago holds the claim.
 */
export async function markRoadmapSent(
  db: D1Database,
  bookingUid: string,
  sent: { via: "session" | "template" | "phone"; now: number },
): Promise<boolean> {
  await ensureTable(db);
  const res = await db
    .prepare(
      `UPDATE roadmaps SET status = 'sent', sent_at = ?2, sent_via = ?3, claimed_at = NULL, hold_reason = NULL
        WHERE booking_uid = ?1 AND status = 'ready'
          AND (?3 <> 'phone' OR claimed_at IS NULL OR claimed_at <= ?4)`,
    )
    .bind(bookingUid, sent.now, sent.via, sent.now - CLAIM_TTL_MS)
    .run();
  return changed(res);
}

/** Meta said no, or nothing was attempted: drop the claim so the next poll can try again, with the reason. */
export async function releaseRoadmapClaim(db: D1Database, bookingUid: string, reason: string | null): Promise<void> {
  await ensureTable(db);
  await db
    .prepare("UPDATE roadmaps SET claimed_at = NULL, hold_reason = ?2 WHERE booking_uid = ?1 AND status = 'ready'")
    .bind(bookingUid, reason)
    .run();
}

// ── Readers ──────────────────────────────────────────────────────────────────

export type RoadmapHold = {
  bookingUid: string;
  phoneKey: string;
  callAt: number | null;
  /**
   * confirm_price: waits for his price tap (reason: a HoldReason or "late").
   * waiting: priced, but it cannot go by itself (reason "window_closed": her
   * window is shut and the template is not approved; "no_link": that price
   * has no payment link saved; BY_HAND: he said he sends it himself).
   * check_send: a send was tried and whether it reached her is not known
   * (reason "send_unsure"). It never goes again by itself: he looks in her
   * chat, and sends her link from his phone only if it is not there.
   */
  kind: "confirm_price" | "waiting" | "check_send";
  reason: string | null;
  suggested: number | null;
  price: number | null;
  /** Her page, once priced, so he can send it from his own phone. */
  url: string | null;
};

/**
 * The desk's "Confirm price" items, newest call first: calls from the last
 * HOLD_LIST_DAYS that wait for his price tap, priced ones that cannot go by
 * themselves, and claims older than CLAIM_TTL_MS (a send whose outcome is not
 * known). One he sends by hand is listed for as long as her page is open,
 * however old the call. Name and number come from the Calls tab by booking uid.
 * [] when D1 cannot be read.
 */
export async function listRoadmapHolds(db: D1Database | null, now: number, limit = 60): Promise<RoadmapHold[]> {
  if (!db) return [];
  try {
    await ensureTable(db);
    const res = await db
      .prepare(
        `SELECT booking_uid, phone_key, call_at, status, hold_reason, suggested, price, token, claimed_at FROM roadmaps
          WHERE (status = 'held'
                 OR (status = 'ready' AND (hold_reason IN ('window_closed', 'no_link', '${BY_HAND}') OR claimed_at <= ?3)))
            AND (call_at >= ?1 OR (hold_reason = '${BY_HAND}' AND expires_at > ?4))
          ORDER BY call_at DESC LIMIT ?2`,
      )
      .bind(now - HOLD_LIST_DAYS * DAY, limit, now - CLAIM_TTL_MS, now)
      .all<RoadmapRow>();
    return (res.results ?? []).map((r) => {
      const unsure = r.status === "ready" && r.claimed_at != null && r.claimed_at <= now - CLAIM_TTL_MS;
      return {
        bookingUid: r.booking_uid,
        phoneKey: r.phone_key,
        callAt: r.call_at,
        kind: r.status === "held" ? "confirm_price" : unsure ? "check_send" : "waiting",
        reason: unsure ? "send_unsure" : r.hold_reason,
        suggested: r.suggested,
        price: r.price,
        url: r.status === "ready" ? roadmapUrl(r.token) : null,
      };
    });
  } catch (err) {
    console.error("[roadmap] holds read failed:", err instanceof Error ? err.message : String(err));
    return [];
  }
}

export type SentRoadmap = { phoneKey: string; bookingUid: string; sentAt: number; price: number | null; url: string };

/**
 * Every roadmap sent since `sinceMs`, newest first, for the day 1, 3 and 7
 * follow-ups: when it went, the price and her page. [] when D1 cannot be read.
 */
export async function readSentRoadmaps(db: D1Database | null, sinceMs: number): Promise<SentRoadmap[]> {
  if (!db) return [];
  try {
    await ensureTable(db);
    const res = await db
      .prepare(
        `SELECT phone_key, booking_uid, sent_at, price, token FROM roadmaps
          WHERE status = 'sent' AND sent_at >= ?1 ORDER BY sent_at DESC`,
      )
      .bind(sinceMs)
      .all<RoadmapRow>();
    return (res.results ?? []).map((r) => ({
      phoneKey: r.phone_key,
      bookingUid: r.booking_uid,
      sentAt: Number(r.sent_at),
      price: r.price,
      url: roadmapUrl(r.token),
    }));
  } catch (err) {
    console.error("[roadmap] sent read failed:", err instanceof Error ? err.message : String(err));
    return [];
  }
}

/** The latest roadmap send per phone key (the newest wins). */
export function latestSentByPhone(sent: readonly SentRoadmap[]): Map<string, SentRoadmap> {
  const out = new Map<string, SentRoadmap>();
  for (const s of sent) {
    const had = out.get(s.phoneKey);
    if (!had || s.sentAt > had.sentAt) out.set(s.phoneKey, s);
  }
  return out;
}

export type RoadmapPage = { price: number; extras: RoadmapExtraId[]; callAt: number | null; openedAt: number | null };

/**
 * What her page shows, or null for 404: an unknown token, no price set yet,
 * or a page past its date. `openedAt`: her first open, null until
 * markRoadmapOpened records one.
 */
export async function roadmapForPage(db: D1Database | null, token: string, now: number): Promise<RoadmapPage | null> {
  if (!db || !isToken(token)) return null;
  await ensureTable(db);
  const row = await db
    .prepare("SELECT price, extras, call_at, expires_at, opened_at FROM roadmaps WHERE token = ?1")
    .bind(token)
    .first<Pick<RoadmapRow, "price" | "extras" | "call_at" | "expires_at" | "opened_at">>();
  if (!row || row.price == null || !isPriceTier(row.price)) return null;
  if (row.expires_at == null || row.expires_at <= now) return null;
  return {
    price: row.price,
    extras: parseExtras(row.extras),
    callAt: row.call_at,
    openedAt: row.opened_at == null ? null : Number(row.opened_at),
  };
}

/** Her first open of her page. A later open keeps the first time. */
export async function markRoadmapOpened(db: D1Database, token: string, now: number): Promise<void> {
  await ensureTable(db);
  await db.prepare("UPDATE roadmaps SET opened_at = ?2 WHERE token = ?1 AND opened_at IS NULL").bind(token, now).run();
}

// ── Consent ──────────────────────────────────────────────────────────────────

/**
 * Her latest answer to the recording question (lib/consent, kind
 * call_recording), found by her phone key or any of her lead ids. "unknown"
 * when no answer is on record or D1 cannot be read; only "granted" lets a
 * transcript be read.
 */
export async function callRecordingConsent(
  db: D1Database | null,
  who: { phoneKey?: string | null; leadIds?: readonly string[] },
): Promise<ConsentState> {
  return (await callRecordingConsents(db, [who]))[0];
}

type ConsentRow = { phone_key: string | null; lead_id: string | null; granted: number };

/**
 * callRecordingConsent for several women in one D1 read (one statement per
 * 90 bound values, so one for a normal week of calls): the answers in the
 * order asked. All "unknown" when D1 cannot be read.
 */
export async function callRecordingConsents(
  db: D1Database | null,
  whos: readonly { phoneKey?: string | null; leadIds?: readonly string[] }[],
): Promise<ConsentState[]> {
  const asked = whos.map((who) => ({
    phoneKey: String(who.phoneKey ?? "").trim(),
    leadIds: [...new Set((who.leadIds ?? []).map((s) => String(s ?? "").trim()).filter(Boolean))].slice(0, 20),
  }));
  const answers: ConsentState[] = asked.map(() => "unknown");
  if (!db) return answers;

  // Women in groups whose keys fit one statement; D1 takes at most 100 bound values.
  const groups: number[][] = [];
  let size = 0;
  asked.forEach((a, i) => {
    const n = (a.phoneKey ? 1 : 0) + a.leadIds.length;
    if (!n) return;
    if (!groups.length || size + n > 90) {
      groups.push([]);
      size = 0;
    }
    groups[groups.length - 1].push(i);
    size += n;
  });

  try {
    for (const group of groups) {
      const phoneKeys = [...new Set(group.map((i) => asked[i].phoneKey).filter(Boolean))];
      const leadIds = [...new Set(group.flatMap((i) => asked[i].leadIds))];
      const binds: string[] = [];
      const list = (values: string[]) =>
        values
          .map((v) => {
            binds.push(v);
            return `?${binds.length}`;
          })
          .join(", ");
      const where: string[] = [];
      if (phoneKeys.length) where.push(`phone_key IN (${list(phoneKeys)})`);
      if (leadIds.length) where.push(`lead_id IN (${list(leadIds)})`);
      const res = await db
        .prepare(
          `SELECT phone_key, lead_id, granted FROM consents WHERE kind = 'call_recording' AND (${where.join(" OR ")})
            ORDER BY id DESC`,
        )
        .bind(...binds)
        .all<ConsentRow>();
      const rows = res.results ?? [];
      for (const i of group) {
        const a = asked[i];
        // Newest first: her latest answer decides.
        const row = rows.find((r) => (!!a.phoneKey && r.phone_key === a.phoneKey) || (r.lead_id != null && a.leadIds.includes(r.lead_id)));
        if (row) answers[i] = Number(row.granted) === 1 ? "granted" : "refused";
      }
    }
    return answers;
  } catch (err) {
    console.error("[roadmap] consent read failed (treated as unknown):", err instanceof Error ? err.message : String(err));
    return asked.map(() => "unknown");
  }
}
