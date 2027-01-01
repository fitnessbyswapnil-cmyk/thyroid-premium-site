/**
 * lib/call-fee-store.ts: SERVER ONLY. The call fee in D1 (thyroid-ledger),
 * tables call_fees and call_fee_bookings, migrations/0038_call_fees.sql. The
 * rules are in lib/call-fee.ts.
 *
 * A FAILURE IS AN ERROR HERE, never an empty answer: every function rejects
 * when D1 fails or takes longer than 2 seconds. "She has no fee" and "her fee
 * could not be read" must not look alike to the caller, or a woman who has
 * paid would be asked to pay again.
 *
 * ONE PAYMENT, ONE FEE. The return page and Cashfree's message both report the
 * same payment. settlePaid() moves a row out of 'created' with one conditional
 * UPDATE, so whichever comes first counts it and the other changes nothing.
 *
 * PRIVACY. A row holds her lead id and her phone KEY (lib/journey-store.ts
 * hashKey of "p:" + the last ten digits), never a name, phone or email.
 *
 * The tables are made here, lazily, so this works before the migration is
 * applied; a test holds the two equal.
 */
import { CALL_FEE } from "../app/lib/pricing.ts";
import {
  DAY_MS, FEE_VALID_MS, HOUR_MS, MINUTE_MS, ORDER_REUSE_MS, cancelEffect, parseFeeOrderId, usedWhy,
  type BookingKind, type CancelEffect, type CancelledBy, type FeeBookingRow, type FeeRow, type RefundWhy,
} from "./call-fee.ts";
import { SETTINGS_TABLE_SQL } from "./bridge-settings.ts";
import { hashKey } from "./journey-store.ts";
import type { D1Database } from "./ledger.ts";

export const CALL_FEE_DDL = [
  `CREATE TABLE IF NOT EXISTS call_fees (
    order_id      TEXT PRIMARY KEY,
    lead_id       TEXT NOT NULL,
    phone_key     TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL,
    amount        REAL NOT NULL,
    created_at    INTEGER NOT NULL,
    session_id    TEXT,
    checked_at    INTEGER,
    paid_at       INTEGER,
    valid_until   INTEGER,
    booking_uid   TEXT,
    booking_at    INTEGER,
    bookings      INTEGER NOT NULL DEFAULT 0,
    moves         INTEGER NOT NULL DEFAULT 0,
    used_why      TEXT,
    schedule_uid  TEXT,
    nudge1_at     INTEGER,
    nudge2_at     INTEGER,
    no_time_at    INTEGER,
    refund_why    TEXT,
    acked         TEXT NOT NULL DEFAULT '',
    updated_at    INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_call_fees_lead ON call_fees (lead_id)`,
  `CREATE INDEX IF NOT EXISTS idx_call_fees_phone ON call_fees (phone_key)`,
  `CREATE TABLE IF NOT EXISTS call_fee_bookings (
    uid         TEXT PRIMARY KEY,
    lead_id     TEXT NOT NULL,
    phone_key   TEXT NOT NULL DEFAULT '',
    order_id    TEXT,
    kind        TEXT NOT NULL,
    schedule    TEXT NOT NULL,
    start_ms    INTEGER NOT NULL,
    status      TEXT NOT NULL,
    acked       TEXT NOT NULL DEFAULT '',
    at          INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_call_fee_bookings_lead ON call_fee_bookings (lead_id)`,
];

const D1_TIMEOUT_MS = 2000;

/** Rejects when D1 takes too long, so a page never hangs on it. */
function within<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`call fee: no answer from D1 in ${D1_TIMEOUT_MS} ms`)), D1_TIMEOUT_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const tableReady = new WeakMap<D1Database, Promise<void>>();

async function ensureTables(db: D1Database): Promise<void> {
  let ready = tableReady.get(db);
  if (!ready) {
    ready = (async () => {
      await db.batch(CALL_FEE_DDL.map((sql) => db.prepare(sql)));
    })();
    // A failed attempt is not remembered: the next call tries again.
    ready.catch(() => tableReady.delete(db));
    tableReady.set(db, ready);
  }
  await ready;
}

const run = async (db: D1Database, sql: string, ...args: unknown[]): Promise<number> => {
  await within(ensureTables(db));
  const r = await within(db.prepare(sql).bind(...args).run());
  return Number((r as { meta?: { changes?: number } }).meta?.changes ?? 0);
};
/** Both statements or neither. Returns how many rows the second one changed. */
const runBoth = async (db: D1Database, ...both: [Stmt, Stmt]): Promise<number> => {
  await within(ensureTables(db));
  const r = await within(db.batch(both.map((s) => db.prepare(s.sql).bind(...s.args))));
  return Number((r[1] as { meta?: { changes?: number } }).meta?.changes ?? 0);
};
type Stmt = { sql: string; args: unknown[] };
const all = async <T>(db: D1Database, sql: string, ...args: unknown[]): Promise<T[]> => {
  await within(ensureTables(db));
  return (await within(db.prepare(sql).bind(...args).all<T>())).results ?? [];
};
const first = async <T>(db: D1Database, sql: string, ...args: unknown[]): Promise<T | null> =>
  (await all<T>(db, sql, ...args))[0] ?? null;

/** Who she is here: her lead id, and the key of her phone when it is known. */
export type Her = { leadId: string; phoneKey: string };

/** The key of a phone in any format. "" when it holds fewer than ten digits. */
export async function feePhoneKey(phone: string | null | undefined): Promise<string> {
  const digits = String(phone ?? "").replace(/\.0$/, "").replace(/\D/g, "");
  return digits.length >= 10 ? hashKey(`p:${digits.slice(-10)}`) : "";
}

/** Rows of one woman: her lead id, or the same phone on another quiz. ?1 and ?2 in every query. */
const HERS = `(lead_id = ?1 OR (?2 <> '' AND phone_key = ?2))`;

// ── Orders and payments ──────────────────────────────────────────────────────

/** An order she is about to pay. Written before Cashfree is asked, and again with its payment page. */
export async function recordOrder(
  db: D1Database,
  o: Her & { orderId: string; amount: number; now: number; sessionId?: string },
): Promise<void> {
  await run(
    db,
    `INSERT INTO call_fees (order_id, lead_id, phone_key, status, amount, created_at, session_id, updated_at)
     VALUES (?1, ?2, ?3, 'created', ?4, ?5, ?6, ?5)
     ON CONFLICT(order_id) DO UPDATE SET session_id = COALESCE(excluded.session_id, session_id), updated_at = excluded.updated_at`,
    o.orderId, o.leadId, o.phoneKey, o.amount, o.now, o.sessionId ?? null,
  );
}

export type Settled =
  /** Counted now, as her fee. */
  | "paid"
  /** Counted now, on top of a fee that still counts: he refunds it. */
  | "extra"
  /** Counted earlier. Nothing changed. */
  | "already"
  | "wrong_amount"
  | "not_a_fee";

/** Cashfree says this order is paid. Safe to call any number of times. */
export async function settlePaid(
  db: D1Database,
  p: { orderId: string; amount: number; paidAt: number; now: number; phoneKey?: string },
): Promise<Settled> {
  const id = parseFeeOrderId(p.orderId);
  if (!id) return "not_a_fee";
  const known = await first<FeeRow>(db, `SELECT * FROM call_fees WHERE order_id = ?1`, p.orderId);
  if (p.amount !== (known?.amount ?? CALL_FEE)) return "wrong_amount";
  if (known && known.status !== "created") {
    // An earlier report may have counted the payment and stopped before this.
    await coverUnpaidCall(db, p.orderId, p.now);
    return "already";
  }
  if (!known) await recordOrder(db, { orderId: p.orderId, leadId: id.leadId, phoneKey: p.phoneKey ?? "", amount: p.amount, now: id.at });

  const phoneKey = known?.phone_key || p.phoneKey || "";
  const changed = await run(
    db,
    `UPDATE call_fees SET
       status = CASE WHEN EXISTS (
         SELECT 1 FROM call_fees o
         WHERE o.order_id <> ?3 AND o.status IN ('paid', 'waived')
           AND (o.lead_id = ?1 OR (?2 <> '' AND o.phone_key = ?2))
           AND ((o.booking_uid IS NULL AND o.valid_until > ?5) OR o.booking_at > ?5)
       ) THEN 'extra' ELSE 'paid' END,
       phone_key = ?2, paid_at = ?4, valid_until = ?4 + ${FEE_VALID_MS}, updated_at = ?5
     WHERE order_id = ?3 AND status = 'created'`,
    id.leadId, phoneKey, p.orderId, p.paidAt, p.now,
  );
  if (changed === 0) return "already";
  const row = await first<FeeRow>(db, `SELECT * FROM call_fees WHERE order_id = ?1`, p.orderId);
  if (row?.status !== "paid") return "extra";
  await coverUnpaidCall(db, p.orderId, p.now);
  return "paid";
}

/** A fee that is free covers the call she has already booked without one. Any other fee changes nothing. */
async function coverUnpaidCall(db: D1Database, orderId: string, now: number): Promise<void> {
  const fee = await first<FeeRow>(
    db,
    `SELECT * FROM call_fees WHERE order_id = ?1 AND status IN ('paid', 'waived') AND booking_uid IS NULL AND valid_until > ?2`,
    orderId, now,
  );
  if (!fee) return;
  const call = await first<FeeBookingRow>(
    db,
    `SELECT * FROM call_fee_bookings WHERE ${HERS} AND kind = 'none' AND status = 'booked' AND start_ms > ?3 ORDER BY start_ms LIMIT 1`,
    fee.lead_id, fee.phone_key, now,
  );
  if (!call) return;
  await runBoth(
    db,
    {
      sql: `UPDATE call_fees SET booking_uid = ?2, booking_at = ?3, bookings = bookings + 1, moves = 0,
              no_time_at = NULL, refund_why = NULL, acked = '', updated_at = ?4
            WHERE order_id = ?1 AND booking_uid IS NULL AND NOT EXISTS (SELECT 1 FROM call_fees WHERE booking_uid = ?2)`,
      args: [orderId, call.uid, call.start_ms, now],
    },
    {
      sql: `UPDATE call_fee_bookings SET kind = ?2, order_id = ?3, updated_at = ?4
            WHERE uid = ?1 AND EXISTS (SELECT 1 FROM call_fees WHERE order_id = ?3 AND booking_uid = ?1)`,
      args: [call.uid, fee.status, orderId, now],
    },
  );
}

/** Every fee row found for her, newest first. */
export function readFees(db: D1Database, her: Her): Promise<FeeRow[]> {
  return all<FeeRow>(db, `SELECT * FROM call_fees WHERE ${HERS} ORDER BY created_at DESC, order_id DESC`, her.leadId, her.phoneKey);
}

/** Her unpaid order that is still young enough to open again, with its payment page. */
export function openOrder(fees: readonly FeeRow[], now: number): FeeRow | null {
  return fees.find((f) => f.status === "created" && f.session_id && f.amount === CALL_FEE && now - f.created_at < ORDER_REUSE_MS) ?? null;
}

// ── Bookings ─────────────────────────────────────────────────────────────────

export type BookedOn = { schedule: "send" | "no"; kind: BookingKind };

/** A booking waits this long for the payment of an order she has just made. */
const PAYMENT_WAIT_MS = HOUR_MS;

/**
 * A new booking takes her fee. The answer for one booking never changes,
 * however often it is asked. An expired fee is not taken: he extends or refunds
 * it. Rejects while an order of the last hour may still turn out to be paid, so
 * the booking is decided once that is known.
 */
export async function bookFee(db: D1Database, b: Her & { uid: string; startMs: number; now: number }): Promise<BookedOn> {
  const read = () => first<BookedOn>(db, `SELECT schedule, kind FROM call_fee_bookings WHERE uid = ?1`, b.uid);
  const known = await read();
  if (known) return known;
  // The NOT EXISTS keeps two copies of one webhook from taking two fees.
  await run(
    db,
    `UPDATE call_fees SET booking_uid = ?3, booking_at = ?4, bookings = bookings + 1, moves = 0,
       schedule_uid = CASE WHEN status = 'paid' THEN COALESCE(schedule_uid, ?3) ELSE schedule_uid END,
       no_time_at = NULL, refund_why = NULL, acked = '', updated_at = ?5
     WHERE order_id = (
       SELECT order_id FROM call_fees WHERE ${HERS} AND status IN ('paid', 'waived') AND booking_uid IS NULL AND valid_until > ?5
       ORDER BY status = 'paid' DESC, paid_at LIMIT 1
     ) AND NOT EXISTS (SELECT 1 FROM call_fees WHERE booking_uid = ?3)`,
    b.leadId, b.phoneKey, b.uid, b.startMs, b.now,
  );
  const fee = await first<FeeRow>(db, `SELECT * FROM call_fees WHERE booking_uid = ?1`, b.uid);
  if (!fee) {
    const order = await first(
      db,
      `SELECT order_id FROM call_fees WHERE ${HERS} AND status = 'created' AND created_at > ?3 LIMIT 1`,
      b.leadId, b.phoneKey, b.now - PAYMENT_WAIT_MS,
    );
    if (order) throw new Error("her payment may still be on its way");
  }
  const kind: BookingKind = fee ? (fee.status === "waived" ? "waived" : "paid") : "none";
  const schedule = kind === "paid" && fee?.schedule_uid === b.uid ? "send" : "no";
  await insertBooking(db, { ...b, orderId: fee?.order_id ?? null, kind, schedule });
  return (await read()) ?? { schedule, kind };
}

async function insertBooking(
  db: D1Database,
  b: Her & { uid: string; startMs: number; now: number; orderId: string | null; kind: BookingKind; schedule: "send" | "no"; acked?: string },
): Promise<void> {
  await run(
    db,
    `INSERT INTO call_fee_bookings (uid, lead_id, phone_key, order_id, kind, schedule, start_ms, status, acked, at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'booked', ?8, ?9, ?9) ON CONFLICT(uid) DO NOTHING`,
    b.uid, b.leadId, b.phoneKey, b.orderId, b.kind, b.schedule, b.startMs, b.acked ?? "", b.now,
  );
}

/**
 * Her call moved from one booking to another. The fee goes with it and no
 * second Schedule is due. A booking this table never saw was made before the
 * fee existed, and stays valid.
 */
export async function moveFee(
  db: D1Database,
  m: Her & { fromUid: string; uid: string; startMs: number; now: number },
): Promise<void> {
  const from = await first<FeeBookingRow>(db, `SELECT * FROM call_fee_bookings WHERE uid = ?1`, m.fromUid);
  const moved = await run(
    db,
    `UPDATE call_fees SET booking_uid = ?2, booking_at = ?3, moves = moves + 1, updated_at = ?4 WHERE booking_uid = ?1 AND booking_at > ?4`,
    m.fromUid, m.uid, m.startMs, m.now,
  );
  const tied = moved > 0 || (await first(db, `SELECT order_id FROM call_fees WHERE booking_uid = ?1`, m.uid)) !== null;
  // A call that had already started when it was moved is a new call.
  const kind: BookingKind = !from ? "before" : from.order_id && !tied ? "none" : from.kind;
  await insertBooking(db, { ...m, orderId: tied ? (from?.order_id ?? null) : null, kind, schedule: "no", acked: from?.acked });
  await run(db, `UPDATE call_fee_bookings SET status = 'moved', updated_at = ?2 WHERE uid = ?1 AND status = 'booked'`, m.fromUid, m.now);
}

/**
 * Her booking was cancelled. "not_ours": no fee stands behind this booking now,
 * or the call had already started. For a call he missed there is his own tap.
 */
export async function cancelFee(db: D1Database, c: { uid: string; by: CancelledBy; now: number }): Promise<CancelEffect | "not_ours"> {
  await run(db, `UPDATE call_fee_bookings SET status = 'cancelled', updated_at = ?2 WHERE uid = ?1 AND status = 'booked' AND start_ms > ?2`, c.uid, c.now);
  const fee = await first<FeeRow>(db, `SELECT * FROM call_fees WHERE booking_uid = ?1 AND booking_at > ?2 AND status IN ('paid', 'waived')`, c.uid, c.now);
  if (!fee) return "not_ours";
  const effect = cancelEffect(fee, c.by, c.now);
  const changed =
    effect === "used"
      ? await run(db, `UPDATE call_fees SET status = 'used', used_why = ?3, updated_at = ?2 WHERE booking_uid = ?1 AND status IN ('paid', 'waived')`, c.uid, c.now, usedWhy(fee, c.now))
      : c.by === "him"
        ? await freeFee(db, fee.order_id, "he_cancelled", c.now)
        : await run(db, `UPDATE call_fees SET booking_uid = NULL, booking_at = NULL, moves = 0, updated_at = ?2 WHERE booking_uid = ?1`, c.uid, c.now);
  if (!changed) return "not_ours";
  // She may have booked the new time before she cancelled this one.
  if (effect !== "used") await coverUnpaidCall(db, fee.order_id, c.now);
  return effect;
}

/** The fee opens the calendar again because he cancelled or missed the call. A call that is over is marked as missed by him. */
function freeFee(db: D1Database, orderId: string, why: RefundWhy, now: number): Promise<number> {
  return runBoth(
    db,
    {
      sql: `UPDATE call_fee_bookings SET status = 'missed', updated_at = ?2
            WHERE status = 'booked' AND start_ms <= ?2 AND uid = (SELECT booking_uid FROM call_fees WHERE order_id = ?1 AND status IN ('paid', 'waived', 'used'))`,
      args: [orderId, now],
    },
    {
      sql: `UPDATE call_fees SET status = CASE WHEN amount > 0 THEN 'paid' ELSE 'waived' END,
              booking_uid = NULL, booking_at = NULL, bookings = MAX(0, bookings - 1), moves = 0, used_why = NULL, refund_why = ?2,
              valid_until = MAX(valid_until, ?3 + ${FEE_VALID_MS}), updated_at = ?3
            WHERE order_id = ?1 AND booking_uid IS NOT NULL AND status IN ('paid', 'waived', 'used')`,
      args: [orderId, why, now],
    },
  );
}

/** Whether this booking's Schedule goes to Meta. null: the booking has not reached us yet. */
export async function readSchedule(db: D1Database, uid: string): Promise<"send" | "no" | null> {
  return (await first<{ schedule: "send" | "no" }>(db, `SELECT schedule FROM call_fee_bookings WHERE uid = ?1`, uid))?.schedule ?? null;
}

/** What we know of one booking, or null while Cal.com has not told us about it. */
export async function bookingStatus(db: D1Database, uid: string): Promise<FeeBookingRow["status"] | null> {
  return (await first<FeeBookingRow>(db, `SELECT status FROM call_fee_bookings WHERE uid = ?1`, uid))?.status ?? null;
}

/** Her live booking at this time, as Cal.com's message told us. "" when there is none. */
export async function bookedAt(db: D1Database, leadId: string, startMs: number): Promise<string> {
  return (await first<{ uid: string }>(db, `SELECT uid FROM call_fee_bookings WHERE lead_id = ?1 AND start_ms = ?2 AND status = 'booked' LIMIT 1`, leadId, startMs))?.uid ?? "";
}

/** A new question to Cal.com: his "Done" on an older unconfirmed booking of this fee does not hide the next one. */
export async function clearUnsureAck(db: D1Database, orderId: string): Promise<void> {
  await run(
    db,
    `UPDATE call_fees SET acked = TRIM(REPLACE(',' || acked || ',', ',booking_unsure,', ','), ',') WHERE order_id = ?1 AND acked LIKE '%booking_unsure%'`,
    orderId,
  );
}

// ── His taps ─────────────────────────────────────────────────────────────────

/** "Let her book without the fee". False when she already has a fee that counts. */
export async function waiveFee(db: D1Database, w: Her & { now: number }): Promise<boolean> {
  const orderId = `waive_${w.leadId}_${w.now}`;
  const made = await run(
    db,
    `INSERT INTO call_fees (order_id, lead_id, phone_key, status, amount, created_at, paid_at, valid_until, updated_at)
     SELECT ?3, ?1, ?2, 'waived', 0, ?4, ?4, ?4 + ${FEE_VALID_MS}, ?4
     WHERE NOT EXISTS (
       SELECT 1 FROM call_fees WHERE ${HERS} AND status IN ('paid', 'waived')
         AND ((booking_uid IS NULL AND valid_until > ?4) OR booking_at > ?4)
     )`,
    w.leadId, w.phoneKey, orderId, w.now,
  );
  if (made) await coverUnpaidCall(db, orderId, w.now);
  return made > 0;
}

export type FeeAction = "he_missed" | "extend" | "refunded";

/** One of his answers to a fee. False when it does not apply to that fee. */
export async function actOnFee(db: D1Database, a: { orderId: string; action: FeeAction; now: number }): Promise<boolean> {
  const changed =
    a.action === "he_missed"
      ? await freeFee(db, a.orderId, "he_missed", a.now)
      : a.action === "extend"
        ? await run(
            db,
            `UPDATE call_fees SET valid_until = ?2 + ${FEE_VALID_MS}, updated_at = ?2 WHERE order_id = ?1 AND status IN ('paid', 'waived') AND booking_uid IS NULL`,
            a.orderId, a.now,
          )
        : await run(db, `UPDATE call_fees SET status = 'refunded', updated_at = ?2 WHERE order_id = ?1 AND status IN ('paid', 'used', 'extra')`, a.orderId, a.now);
  if (changed && a.action !== "refunded") await coverUnpaidCall(db, a.orderId, a.now);
  return changed > 0;
}

/** He has answered this card: it does not come back. */
export async function ackCard(db: D1Database, a: { table: "fee" | "booking"; id: string; kind: string; now: number }): Promise<boolean> {
  const [table, key] = a.table === "fee" ? ["call_fees", "order_id"] : ["call_fee_bookings", "uid"];
  return (
    (await run(
      db,
      `UPDATE ${table} SET acked = CASE WHEN acked = '' THEN ?2 ELSE acked || ',' || ?2 END WHERE ${key} = ?1 AND ',' || acked || ',' NOT LIKE '%,' || ?2 || ',%'`,
      a.id, a.kind,
    )) > 0
  );
}

/** She told him that no open time suits her, again too when he has answered it before. False when she has no fee waiting for a time. */
export async function markNoTime(db: D1Database, m: Her & { now: number }): Promise<boolean> {
  return (
    (await run(
      db,
      `UPDATE call_fees SET no_time_at = ?3, acked = TRIM(REPLACE(',' || acked || ',', ',no_time_suits,', ','), ','), updated_at = ?3 WHERE ${HERS} AND status IN ('paid', 'waived') AND booking_uid IS NULL`,
      m.leadId, m.phoneKey, m.now,
    )) > 0
  );
}

// ── Messages ─────────────────────────────────────────────────────────────────

const NUDGE_COLUMN = { 1: "nudge1_at", 2: "nudge2_at" } as const;

/** Take one message before it is sent. False: another run has it, or she has picked a time. */
export async function claimNudge(db: D1Database, orderId: string, stage: 1 | 2, now: number): Promise<boolean> {
  const col = NUDGE_COLUMN[stage];
  return (
    (await run(db, `UPDATE call_fees SET ${col} = ?2 WHERE order_id = ?1 AND ${col} IS NULL AND status = 'paid' AND booking_uid IS NULL AND bookings = 0`, orderId, now)) > 0
  );
}

/** The send did not go: the next run may try again. */
export async function releaseNudge(db: D1Database, orderId: string, stage: 1 | 2): Promise<void> {
  await run(db, `UPDATE call_fees SET ${NUDGE_COLUMN[stage]} = NULL WHERE order_id = ?1`, orderId);
}

// ── What the desk and the five-minute job read ───────────────────────────────

/** Every fee and booking that may still need a message, a card or his eye. */
export async function readLive(db: D1Database, now: number): Promise<{ fees: FeeRow[]; bookings: FeeBookingRow[] }> {
  const fees = await all<FeeRow>(
    db,
    `SELECT * FROM call_fees WHERE status = 'extra' OR (status = 'used' AND updated_at > ?1 - ${7 * DAY_MS})
       OR (status IN ('paid', 'waived') AND (booking_uid IS NULL OR booking_at > ?1)) ORDER BY created_at LIMIT 500`,
    now,
  );
  const bookings = await all<FeeBookingRow>(
    db,
    `SELECT * FROM call_fee_bookings WHERE status IN ('booked', 'missed') AND start_ms > ?1 - ${7 * DAY_MS} ORDER BY uid LIMIT 500`,
    now,
  );
  return { fees, bookings };
}

/** Every woman who paid the fee or was let in without it. */
export async function readPayers(db: D1Database): Promise<{ leadIds: Set<string>; phoneKeys: Set<string> }> {
  const rows = await all<{ lead_id: string; phone_key: string }>(db, `SELECT DISTINCT lead_id, phone_key FROM call_fees WHERE status <> 'created'`);
  return { leadIds: new Set(rows.map((r) => r.lead_id)), phoneKeys: new Set(rows.map((r) => r.phone_key).filter(Boolean)) };
}

/** Unpaid orders to ask Cashfree about again. Taking one keeps the next runs off it for 20 minutes. */
export async function takeOrdersToCheck(db: D1Database, now: number, limit = 3): Promise<FeeRow[]> {
  const due = await all<FeeRow>(
    db,
    `SELECT * FROM call_fees WHERE status = 'created' AND session_id IS NOT NULL
       AND created_at BETWEEN ?1 - ${DAY_MS} AND ?1 - ${5 * MINUTE_MS}
       AND (checked_at IS NULL OR checked_at < ?1 - ${20 * MINUTE_MS}) ORDER BY checked_at, created_at LIMIT ?2`,
    now, limit,
  );
  for (const o of due) await run(db, `UPDATE call_fees SET checked_at = ?2 WHERE order_id = ?1`, o.order_id, now);
  return due;
}

const LIVE_SINCE_KEY = "call_fee_since";

/** When the fee went live: the first time this was asked. */
export async function feeLiveSince(db: D1Database, now: number): Promise<number> {
  await within(db.prepare(SETTINGS_TABLE_SQL).run());
  await run(db, `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO NOTHING`, LIVE_SINCE_KEY, String(now), now);
  return Number((await first<{ value: string }>(db, `SELECT value FROM settings WHERE key = ?1`, LIVE_SINCE_KEY))?.value ?? now);
}

/** Which of these bookings this table has not decided yet. */
export async function unseenBookings(db: D1Database, uids: readonly string[]): Promise<string[]> {
  if (!uids.length) return [];
  const known = await all<{ uid: string }>(db, `SELECT uid FROM call_fee_bookings WHERE uid IN (SELECT value FROM json_each(?1))`, JSON.stringify(uids));
  const seen = new Set(known.map((r) => r.uid));
  return uids.filter((u) => !seen.has(u));
}
