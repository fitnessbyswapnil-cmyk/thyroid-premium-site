/**
 * lib/call-pick.ts: SERVER ONLY. She picks her call time once, before she pays.
 * The pick is kept here (D1 call_picks, migrations/0039_call_picks.sql) and
 * booked at Cal.com when her payment is through, on whichever browser she comes
 * back to.
 *
 * WHAT IS KEPT: her lead id, the time, and the details Cal.com needs. They are
 * emptied when the booking is made, a pick is used for one day at most, and
 * every new pick deletes the rows older than two.
 *
 * NOTHING HERE DECIDES WHETHER SHE HAS PAID: bookPick() runs only for the
 * caller's "open" (lib/fee-state.ts). When it cannot book, she sees the normal
 * calendar, so a failure costs her one more tap and never her fee.
 *
 * The booking reaches the sheet, WhatsApp and Meta the way every booking does,
 * through Cal.com's own message to /api/cal-webhook.
 */
import { isBookingUid } from "./booking-handoff.ts";
import { CAL_UTM_KEYS, CAL_UTM_MAX_LENGTH } from "./cal-metadata.ts";
import { isSlot } from "./free-times.ts";
import { isLeadIdShape } from "./lead-lookup.ts";
import type { D1Database } from "./ledger.ts";
import { indianMobileDigits, isIndianMobile } from "./phone-check.ts";

export const CALL_PICK_DDL = `CREATE TABLE IF NOT EXISTS call_picks (
  lead_id    TEXT PRIMARY KEY,
  slot       TEXT NOT NULL,
  details    TEXT NOT NULL,
  picked_at  INTEGER NOT NULL,
  tried_at   INTEGER,
  uid        TEXT,
  booked_at  INTEGER
)`;

const MINUTE = 60_000;
/** How long a pick may still be booked. */
export const PICK_VALID_MS = 24 * 60 * MINUTE;
const PICK_KEPT_MS = 48 * 60 * MINUTE;
/** One request books at a time; a try that died may be made again after this. */
export const TRY_AGAIN_MS = MINUTE;
/** A second look this soon after the booking gets the same booking. */
export const SAME_BOOKING_MS = 5 * MINUTE;
const D1_TIMEOUT_MS = 2000;
const CAL_TIMEOUT_MS = 12_000;

/** What travels with the booking as Cal.com metadata, by the names /api/cal-webhook reads. */
const SIGNALS = ["fbc", "fbp", "visitor_id", ...CAL_UTM_KEYS] as const;

export type Pick = {
  leadId: string;
  slot: string;
  name: string;
  email: string;
  /** Ten digits, or "" when the form held none: her row has it. */
  phone: string;
  /** Her answer to the recording question, as Cal.com shows it. */
  recordingOk: string;
  signals: Record<string, string>;
};

type Row = { lead_id: string; slot: string; details: string; picked_at: number; tried_at: number | null; uid: string | null; booked_at: number | null };

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** What the form sent, checked. null when it cannot be booked. */
export function readPick(body: unknown, now: number): Pick | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (!isLeadIdShape(b.leadId) || !isSlot(b.slot) || Date.parse(b.slot) <= now) return null;
  const name = text(b.name, 100);
  const email = text(b.email, 200).toLowerCase();
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const phone = indianMobileDigits(b.phone);
  const given = (b.signals && typeof b.signals === "object" ? b.signals : {}) as Record<string, unknown>;
  const signals: Record<string, string> = {};
  for (const key of SIGNALS) {
    const v = text(given[key], key.startsWith("utm_") ? CAL_UTM_MAX_LENGTH : 500);
    if (v) signals[key] = v;
  }
  return {
    leadId: b.leadId, slot: b.slot, name, email,
    phone: isIndianMobile(phone) ? phone : "",
    recordingOk: b.recordingOk === true ? "yes" : "no",
    signals,
  };
}

function within<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => {
    timer = setTimeout(() => no(new Error("call pick: no answer from D1")), D1_TIMEOUT_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
const run = async (db: D1Database, sql: string, ...args: unknown[]): Promise<number> => {
  const r = await within(db.prepare(sql).bind(...args).run());
  return Number((r as { meta?: { changes?: number } }).meta?.changes ?? 0);
};
const ready = new WeakSet<D1Database>();
async function ensureTable(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  await within(db.prepare(CALL_PICK_DDL).run());
  ready.add(db);
}
const rowOf = async (db: D1Database, leadId: string): Promise<Row | null> => {
  await ensureTable(db);
  return (await within(db.prepare(`SELECT * FROM call_picks WHERE lead_id = ?1`).bind(leadId).first<Row>())) ?? null;
};

/** Keeps her newest pick. Rejects when it could not be stored. */
export async function savePick(db: D1Database, pick: Pick, now: number): Promise<void> {
  await ensureTable(db);
  const { leadId, slot, ...details } = pick;
  await run(
    db,
    `INSERT INTO call_picks (lead_id, slot, details, picked_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(lead_id) DO UPDATE SET slot = excluded.slot, details = excluded.details, picked_at = excluded.picked_at,
       tried_at = NULL, uid = NULL, booked_at = NULL`,
    leadId, slot, JSON.stringify(details), now,
  );
  await run(db, `DELETE FROM call_picks WHERE picked_at < ?1`, now - PICK_KEPT_MS);
}

const usable = (row: Row | null, now: number): row is Row =>
  !!row && !row.uid && now - row.picked_at < PICK_VALID_MS && isSlot(row.slot) && Date.parse(row.slot) > now;

/** The time she picked and has not booked yet, or "". Never rejects. */
export async function pickedSlot(db: D1Database | null, leadId: string, now: number): Promise<string> {
  try {
    const row = db ? await rowOf(db, leadId) : null;
    return usable(row, now) ? row.slot : "";
  } catch {
    return "";
  }
}

// ── Cal.com ──────────────────────────────────────────────────────────────────

const CAL = "https://api.cal.com/v2/bookings";
const CAL_USER = "swapnilumbarkarfitness";
const CAL_EVENT = "60min";

export type CalDeps = { fetchImpl?: typeof fetch; apiKey?: string };

type CalAnswer = { status: number; body: unknown };
async function askCal(url: string, init: RequestInit, deps: CalDeps): Promise<CalAnswer> {
  try {
    const res = await (deps.fetchImpl ?? fetch)(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(CAL_TIMEOUT_MS) });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { status: 0, body: null };
  }
}
const uidOf = (v: unknown): string => {
  const uid = (v as { uid?: unknown } | null)?.uid;
  return typeof uid === "string" && isBookingUid(uid) ? uid : "";
};

/** Makes the booking. "" with refused: Cal.com said no. "" without: nobody knows. */
async function makeBooking(p: Pick, deps: CalDeps): Promise<{ uid: string; refused: boolean }> {
  const { status, body } = await askCal(CAL, {
    method: "POST",
    headers: { "content-type": "application/json", "cal-api-version": "2024-08-13" },
    body: JSON.stringify({
      start: p.slot,
      username: CAL_USER,
      eventTypeSlug: CAL_EVENT,
      attendee: { name: p.name, email: p.email, phoneNumber: `+91${p.phone}`, timeZone: "Asia/Kolkata", language: "en" },
      metadata: { leadId: p.leadId, ...p.signals, recording_ok: p.recordingOk },
    }),
  }, deps);
  const uid = status >= 200 && status < 300 ? uidOf((body as { data?: unknown } | null)?.data) : "";
  if (!uid) console.error("[call-pick] Cal.com made no booking:", status);
  return { uid, refused: status >= 400 && status < 500 };
}

/** Her live booking at this time, when an earlier try made it. "" when there is none or it cannot be read. */
async function madeEarlier(p: Pick, deps: CalDeps): Promise<string> {
  if (!deps.apiKey) return "";
  const query = new URLSearchParams({ status: "upcoming", attendeeEmail: p.email, take: "20" });
  const { body } = await askCal(`${CAL}?${query}`, {
    headers: { Authorization: `Bearer ${deps.apiKey}`, "cal-api-version": "2024-08-13" },
  }, deps);
  const list = (body as { data?: unknown } | null)?.data;
  const hers = (Array.isArray(list) ? list : []).find((b) => {
    const at = Date.parse(String((b as { start?: unknown }).start ?? ""));
    const lead = (b as { metadata?: { leadId?: unknown } }).metadata?.leadId;
    return at === Date.parse(p.slot) && lead === p.leadId;
  });
  return uidOf(hers);
}

// ── Pay, then booked ─────────────────────────────────────────────────────────

export type PickAnswer =
  | { state: "booked"; uid: string; start: string }
  /** Another request of hers is booking it now. Ask again. */
  | { state: "wait" }
  /** The time she picked is not free any more. */
  | { state: "taken" }
  /** No pick to book: she sees the calendar. */
  | { state: "none" };

/**
 * Books the time she picked. Call only when her fee is open. `rowPhone` is
 * asked for her number when the form held none. Never rejects.
 */
export async function bookPick(
  db: D1Database | null,
  leadId: string,
  now: number,
  rowPhone: () => Promise<string>,
  deps: CalDeps = { apiKey: process.env.CAL_API_KEY },
): Promise<PickAnswer> {
  try {
    if (!db) return { state: "none" };
    const row = await rowOf(db, leadId);
    if (row?.uid && now - (row.booked_at ?? 0) < SAME_BOOKING_MS) return { state: "booked", uid: row.uid, start: row.slot };
    if (!usable(row, now)) return { state: "none" };
    const mine = await run(
      db,
      `UPDATE call_picks SET tried_at = ?2 WHERE lead_id = ?1 AND uid IS NULL AND picked_at = ?3 AND (tried_at IS NULL OR tried_at <= ?4)`,
      leadId, now, row.picked_at, now - TRY_AGAIN_MS,
    );
    if (!mine) return { state: "wait" };

    const pick = { ...(JSON.parse(row.details) as Omit<Pick, "leadId" | "slot">), leadId, slot: row.slot };
    if (!pick.phone) pick.phone = indianMobileDigits(await rowPhone());
    if (!isIndianMobile(pick.phone)) return { state: "none" };

    // A try that died may have booked: look before a second one is made.
    const again = row.tried_at !== null;
    let uid = again ? await madeEarlier(pick, deps) : "";
    let refused = false;
    if (!uid) {
      ({ uid, refused } = await makeBooking(pick, deps));
      if (!uid) uid = await madeEarlier(pick, deps);
    }
    if (uid) {
      await run(db, `UPDATE call_picks SET uid = ?2, booked_at = ?3, details = '{}' WHERE lead_id = ?1`, leadId, uid, now)
        .catch((err) => console.error("[call-pick] booking not noted:", err instanceof Error ? err.message : String(err)));
      return { state: "booked", uid, start: row.slot };
    }
    await run(db, `DELETE FROM call_picks WHERE lead_id = ?1`, leadId).catch(() => 0);
    return { state: refused ? "taken" : "none" };
  } catch (err) {
    console.error("[call-pick] not booked:", err instanceof Error ? err.message : String(err));
    return { state: "none" };
  }
}
