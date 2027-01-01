/**
 * lib/call-pick.ts: SERVER ONLY. She picks her call time once, before she pays,
 * and it is booked at Cal.com when her payment is through (D1 call_picks,
 * migrations/0039_call_picks.sql).
 *
 * ONE FEE, ONE BOOKING. A pick is tied to the call-fee order she is about to
 * pay (tiePick), and is booked on that fee only. Cal.com is asked once for each
 * pick, never twice: the row is moved from "new" to "asked" first, by one
 * conditional UPDATE, and only the request that moved it asks.
 *
 * WHAT CAL.COM ANSWERED decides the rest:
 *   a booking id          booked
 *   a clear no (4xx)      taken or refused: the calendar opens
 *   anything else         nobody knows. The row stays "asked". Her booking is
 *                         looked for where /api/cal-webhook writes it and in
 *                         Cal.com's own list, by her page and by the
 *                         five-minute job. Only a list that was read, SURE_MS
 *                         after the question, and does not hold it, says
 *                         "not_made".
 * While a row is "asked", lib/fee-state.ts answers "booking" and no page opens
 * the calendar.
 *
 * WHAT IS KEPT: her lead id, the time, and the details Cal.com needs. The
 * details are emptied when the answer is known.
 *
 * NOTHING HERE DECIDES WHETHER SHE HAS PAID: the caller does (lib/fee-state.ts).
 *
 * The booking reaches the sheet, WhatsApp and Meta the way every booking does,
 * through Cal.com's own message to /api/cal-webhook.
 */
import { isBookingUid } from "./booking-handoff.ts";
import { CAL_UTM_KEYS, CAL_UTM_MAX_LENGTH } from "./cal-metadata.ts";
import { bookedAt, bookingStatus, clearUnsureAck } from "./call-fee-store.ts";
import { recordingOkLabel } from "./consent-wording.ts";
import { isSlot } from "./free-times.ts";
import { isLeadIdShape } from "./lead-lookup.ts";
import type { D1Database } from "./ledger.ts";
import { indianMobileDigits, isIndianMobile } from "./phone-check.ts";

export const CALL_PICK_DDL = `CREATE TABLE IF NOT EXISTS call_picks (
  lead_id    TEXT NOT NULL,
  order_id   TEXT NOT NULL DEFAULT '',
  slot       TEXT NOT NULL,
  details    TEXT NOT NULL,
  state      TEXT NOT NULL DEFAULT 'new',
  picked_at  INTEGER NOT NULL,
  asked_at   INTEGER,
  looked_at  INTEGER,
  uid        TEXT,
  booked_at  INTEGER,
  PRIMARY KEY (lead_id, order_id)
)`;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** How long a pick may still be booked. */
export const PICK_VALID_MS = 24 * 60 * MINUTE;
const PICK_KEPT_MS = 48 * 60 * MINUTE;
/** Without an answer for this long she is told that her time is confirmed on WhatsApp, and he gets a card. */
export const LATE_MS = 30 * SECOND;
/** Her booking is looked for at most this often, by all her tabs together. */
export const LOOK_EVERY_MS = 4 * SECOND;
/** A booking that Cal.com does not list this long after it was asked for was not made. */
export const SURE_MS = 10 * MINUTE;
/** This long after the booking its id is still told, so that her page can open the booked page. */
export const FRESH_MS = 10 * MINUTE;
const D1_TIMEOUT_MS = 2000;
const CAL_TIMEOUT_MS = 12 * SECOND;

/** What travels with the booking as Cal.com metadata, by the names /api/cal-webhook reads. */
const SIGNALS = ["fbc", "fbp", "visitor_id", ...CAL_UTM_KEYS] as const;

export type Pick = {
  leadId: string;
  slot: string;
  /** Or "" when the form held none: her row has it. */
  name: string;
  email: string;
  /** Ten digits, or "" when the form held none: her row has it. */
  phone: string;
  /** Her answer to the recording question, as Cal.com shows it: "yes", "no", or "" when she was not asked. */
  recordingOk: string;
  signals: Record<string, string>;
};

type PickState = "new" | "asked" | "booked" | "taken" | "refused" | "not_made";
type Row = {
  lead_id: string; order_id: string; slot: string; details: string; state: PickState;
  picked_at: number; asked_at: number | null; looked_at: number | null; uid: string | null; booked_at: number | null;
};

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** What the form sent, checked. null when it cannot be booked. */
export function readPick(body: unknown, now: number): Pick | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (!isLeadIdShape(b.leadId) || !isSlot(b.slot) || Date.parse(b.slot) <= now) return null;
  const name = text(b.name, 100);
  const email = text(b.email, 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const phone = indianMobileDigits(b.phone);
  const given = (b.signals && typeof b.signals === "object" ? b.signals : {}) as Record<string, unknown>;
  const signals: Record<string, string> = {};
  for (const key of SIGNALS) {
    const v = text(given[key], key.startsWith("utm_") ? CAL_UTM_MAX_LENGTH : 500);
    if (v) signals[key] = v;
  }
  // One of the owner's own devices: lib/fee-schedule.ts sendSchedule treats the booking as his test.
  if (given.owner_device === "1") signals.owner_device = "1";
  return {
    leadId: b.leadId, slot: b.slot, name, email,
    phone: isIndianMobile(phone) ? phone : "",
    recordingOk: recordingOkLabel(b.recordingOk),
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
const ready = new WeakSet<D1Database>();
async function ensureTable(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  await within(db.prepare(CALL_PICK_DDL).run());
  ready.add(db);
}
const run = async (db: D1Database, sql: string, ...args: unknown[]): Promise<number> => {
  await ensureTable(db);
  const r = await within(db.prepare(sql).bind(...args).run());
  return Number((r as { meta?: { changes?: number } }).meta?.changes ?? 0);
};
const rowsOf = async (db: D1Database, sql: string, ...args: unknown[]): Promise<Row[]> => {
  await ensureTable(db);
  return (await within(db.prepare(sql).bind(...args).all<Row>())).results ?? [];
};
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const startOf = (row: Row) => Date.parse(row.slot);

// ── Before she pays ──────────────────────────────────────────────────────────

const INSERT = `INSERT INTO call_picks (lead_id, order_id, slot, details, picked_at) VALUES (?1, ?2, ?3, ?4, ?5)`;
const detailsOf = (pick: Pick): string => {
  const { name, email, phone, recordingOk, signals } = pick;
  return JSON.stringify({ name, email, phone, recordingOk, signals });
};

/** Deletes what is over. A time still waited for, or booked and still ahead, stays. */
export const dropOldPicks = (db: D1Database, now: number): Promise<number> =>
  run(
    db,
    `DELETE FROM call_picks WHERE picked_at < ?1 AND (state NOT IN ('asked', 'booked') OR slot < ?2)`,
    now - PICK_KEPT_MS, new Date(now).toISOString(),
  );

/** Keeps her newest pick before she leaves this browser to pay in another one. Rejects when it could not be stored. */
export async function savePick(db: D1Database, pick: Pick, now: number): Promise<void> {
  await run(
    db,
    `${INSERT} ON CONFLICT(lead_id, order_id) DO UPDATE SET slot = excluded.slot, details = excluded.details, picked_at = excluded.picked_at`,
    pick.leadId, "", pick.slot, detailsOf(pick), now,
  );
  await dropOldPicks(db, now);
}

/** She left with no time picked: an older pick is not shown to her. */
export const forgetPick = (db: D1Database, leadId: string): Promise<number> =>
  run(db, `DELETE FROM call_picks WHERE lead_id = ?1 AND order_id = ''`, leadId);

const inTime = (row: Picked, now: number) => now - row.picked_at < PICK_VALID_MS && isSlot(row.slot) && Date.parse(row.slot) > now;
type Picked = { slot: string; picked_at: number };

const keptPick = async (db: D1Database, leadId: string, now: number): Promise<Row | null> =>
  (await rowsOf(db, `SELECT * FROM call_picks WHERE lead_id = ?1 AND order_id = ''`, leadId)).find((r) => inTime(r, now)) ?? null;

/** The time the pay screen shows her, or "". Never rejects. */
export async function pickedSlot(db: D1Database | null, leadId: string, now: number): Promise<string> {
  try {
    return (db && (await keptPick(db, leadId, now))?.slot) || "";
  } catch {
    return "";
  }
}

export type TieQuestion = {
  leadId: string;
  orderId: string;
  /** The pick as the booking card sent it with her tap. */
  pick?: Pick | null;
  /** The time the pay screen showed her: the kept pick is used only when it is this one. */
  slot?: string;
  now: number;
};

/**
 * Ties the time she has now to the order she is about to pay, and drops every
 * older time of hers that was not asked for yet. "none": she has no time now.
 * "busy": a time is being booked on this order already, and stays. Rejects when
 * it could not be written: that order must not be paid for an older time.
 */
export async function tiePick(db: D1Database, q: TieQuestion): Promise<"tied" | "none" | "busy"> {
  const { leadId, orderId, now } = q;
  const kept = !q.pick && q.slot ? await keptPick(db, leadId, now) : null;
  const pick = q.pick
    ? { slot: q.pick.slot, details: detailsOf(q.pick) }
    : kept && kept.slot === q.slot ? { slot: kept.slot, details: kept.details } : null;
  // A fee can be found by her phone under an older quiz: its order id names it then.
  const was = await rowsOf(db, `SELECT * FROM call_picks WHERE order_id = ?1`, orderId);
  for (const row of was) if (row.state === "asked" || (row.state === "booked" && (await isLive(db, row, now)))) return "busy";
  const over = JSON.stringify(was.map((row) => row.uid).filter(Boolean));
  const drop = db
    .prepare(
      `DELETE FROM call_picks WHERE order_id <> '' AND ((state = 'new' AND (lead_id = ?1 OR order_id = ?2))
         OR (order_id = ?2 AND state <> 'asked' AND (uid IS NULL OR uid IN (SELECT value FROM json_each(?3)))))`,
    )
    .bind(leadId, orderId, over);
  if (!pick) {
    await within(drop.run());
    return "none";
  }
  const [, added] = await within(db.batch([
    drop,
    db.prepare(`${INSERT} ON CONFLICT(lead_id, order_id) DO NOTHING`).bind(leadId, orderId, pick.slot, pick.details, now),
    // Her link from WhatsApp shows this time too, until it is booked.
    db.prepare(`${INSERT} ON CONFLICT(lead_id, order_id) DO UPDATE SET slot = excluded.slot, details = excluded.details, picked_at = excluded.picked_at`)
      .bind(leadId, "", pick.slot, pick.details, now),
  ]));
  return Number((added as { meta?: { changes?: number } }).meta?.changes ?? 0) > 0 ? "tied" : "busy";
}

// ── Where her pick stands ────────────────────────────────────────────────────

/** Is the booking we made still hers? Until /api/cal-webhook has written it down, yes. */
async function isLive(db: D1Database, row: Row, now: number): Promise<boolean> {
  if (!row.uid || startOf(row) <= now) return false;
  const status = await bookingStatus(db, row.uid);
  return status === null || status === "booked";
}

/** The fee she would book on, as lib/fee-state.ts found it. */
export type PickQuestion = {
  leadId: string;
  /** The order of the fee that is open, or that covers her call. */
  orderId: string;
  /** When she last made another order: a pick from before it is an old one. */
  otherOrderAt: number;
};

export type Standing =
  /** No pick of hers belongs to this fee. */
  | { kind: "none" }
  /** To be booked, or asked for and not answered. */
  | { kind: "booking"; slot: string }
  | { kind: "booked"; slot: string; uid: string; fresh: boolean }
  /** Cal.com did not book it. */
  | { kind: "not_booked"; why: "taken" | "other" };

async function current(db: D1Database, q: PickQuestion, now: number): Promise<{ row: Row; standing: Standing } | null> {
  const rows = await rowsOf(db, `SELECT * FROM call_picks WHERE order_id <> '' AND (lead_id = ?1 OR order_id = ?2) ORDER BY picked_at DESC`, q.leadId, q.orderId);
  // A question that is still open comes before everything else, whatever it was paid with.
  const asked = rows.find((r) => r.state === "asked" && startOf(r) > now);
  if (asked) return { row: asked, standing: { kind: "booking", slot: asked.slot } };
  for (const row of rows) {
    if (row.state === "booked" && (await isLive(db, row, now))) {
      return { row, standing: { kind: "booked", slot: row.slot, uid: row.uid!, fresh: now - (row.booked_at ?? 0) < FRESH_MS } };
    }
  }
  const row = rows.find((r) => r.order_id === q.orderId);
  if (!row) return null;
  if (row.state === "new") return inTime(row, now) && row.picked_at >= q.otherOrderAt ? { row, standing: { kind: "booking", slot: row.slot } } : null;
  if (row.state === "booked" || row.state === "asked") return null;
  return { row, standing: { kind: "not_booked", why: row.state === "taken" ? "taken" : "other" } };
}

/** Where her pick stands. Rejects when it cannot be read: the caller must not take that for "none". */
export const pickStanding = async (db: D1Database, q: PickQuestion, now: number): Promise<Standing> =>
  (await current(db, q, now))?.standing ?? { kind: "none" };

// ── Cal.com ──────────────────────────────────────────────────────────────────

const CAL = "https://api.cal.com/v2/bookings";
const CAL_USER = "swapnilumbarkarfitness";
const CAL_EVENT = "60min";
/** Cal.com refuses a booking without a name. Her messages then begin "Hi there", as firstNameOf() has it. */
const NO_NAME = "there";

export type CalDeps = { fetchImpl?: typeof fetch; apiKey?: string };
const liveCal = (): CalDeps => ({ apiKey: process.env.CAL_API_KEY });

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

/** Cal.com's words for a time that is not free. */
const NOT_FREE = /already has (a )?booking|not available|no_available|unavailable|already booked|booking_conflict/i;

type Made = { uid: string } | "taken" | "refused" | "unknown";

/** Asks Cal.com for the booking. "unknown": no answer, or one that says neither yes nor no. */
async function makeBooking(p: Pick, deps: CalDeps): Promise<Made> {
  const { status, body } = await askCal(CAL, {
    method: "POST",
    headers: { "content-type": "application/json", "cal-api-version": "2024-08-13" },
    body: JSON.stringify({
      start: p.slot,
      username: CAL_USER,
      eventTypeSlug: CAL_EVENT,
      attendee: { name: p.name, email: p.email, phoneNumber: `+91${p.phone}`, timeZone: "Asia/Kolkata", language: "en" },
      metadata: { leadId: p.leadId, ...p.signals, ...(p.recordingOk ? { recording_ok: p.recordingOk } : {}) },
    }),
  }, deps);
  const uid = status >= 200 && status < 300 ? uidOf((body as { data?: unknown } | null)?.data) : "";
  if (uid) return { uid };
  console.error("[call-pick] Cal.com gave no booking:", status);
  // 408 and 499 end a request that may have been carried out.
  if (status < 400 || status >= 500 || status === 408 || status === 499) return "unknown";
  return status === 409 || NOT_FREE.test(JSON.stringify((body as { error?: unknown } | null)?.error ?? "")) ? "taken" : "refused";
}

/** Her booking at this time in Cal.com's list: its id, "" when the list does not hold it, null when it could not be read. */
async function listed(p: Pick, deps: CalDeps): Promise<string | null> {
  if (!deps.apiKey) return null;
  const query = new URLSearchParams({ status: "upcoming", attendeeEmail: p.email, take: "20" });
  const { status, body } = await askCal(`${CAL}?${query}`, {
    headers: { Authorization: `Bearer ${deps.apiKey}`, "cal-api-version": "2024-08-13" },
  }, deps);
  const list = (body as { data?: unknown } | null)?.data;
  if (status < 200 || status >= 300 || !Array.isArray(list)) return null;
  return uidOf(list.find((b) => {
    const at = Date.parse(String((b as { start?: unknown }).start ?? ""));
    const lead = (b as { metadata?: { leadId?: unknown } | null }).metadata?.leadId;
    return at === Date.parse(p.slot) && lead === p.leadId;
  }));
}

// ── Pay, then booked ─────────────────────────────────────────────────────────

export type PickAnswer =
  | { state: "booked"; uid: string; start: string }
  /** It is being booked. Ask again. */
  | { state: "wait" }
  /** The same, for so long that she is told to expect her time on WhatsApp. */
  | { state: "late" }
  /** Nothing is being booked: GET /api/booking-access says what she sees. */
  | { state: "none" };

const pickOf = (row: Row): Pick => ({ ...(JSON.parse(row.details) as Omit<Pick, "leadId" | "slot">), leadId: row.lead_id, slot: row.slot });

/** Writes the answer on a row that still waits for one. */
const settle = (db: D1Database, row: Row, state: PickState, now: number, uid: string | null = null): Promise<number> =>
  run(
    db,
    `UPDATE call_picks SET state = ?3, uid = ?4, booked_at = ?5, details = '{}' WHERE lead_id = ?1 AND order_id = ?2 AND state = 'asked'`,
    row.lead_id, row.order_id, state, uid, uid ? now : null,
  );

async function booked(db: D1Database, row: Row, uid: string, now: number): Promise<PickAnswer> {
  // Not written: the next look finds the booking again.
  await settle(db, row, "booked", now, uid).then(() => forgetPick(db, row.lead_id))
    .catch((err) => console.error("[call-pick] booking not noted:", errText(err)));
  return { state: "booked", uid, start: row.slot };
}

/** Looks for the booking of a row that has no answer yet. */
async function lookFor(db: D1Database, row: Row, now: number, deps: CalDeps): Promise<PickAnswer> {
  const since = now - (row.asked_at ?? now);
  const waiting: PickAnswer = { state: since < LATE_MS ? "wait" : "late" };
  const told = await bookedAt(db, row.lead_id, startOf(row));
  if (told) return booked(db, row, told, now);
  const mine = await run(
    db,
    `UPDATE call_picks SET looked_at = ?3 WHERE lead_id = ?1 AND order_id = ?2 AND state = 'asked' AND looked_at <= ?4`,
    row.lead_id, row.order_id, now, now - LOOK_EVERY_MS,
  );
  if (!mine) return waiting;
  const uid = await listed(pickOf(row), deps);
  if (uid) return booked(db, row, uid, now);
  if (uid === null || since < SURE_MS) return waiting;
  await settle(db, row, "not_made", now);
  return { state: "none" };
}

/**
 * Books the time she picked, or says how far its booking is. Call it only for a
 * fee that is open or covers her call. `onRow` is asked for her name and number
 * when the form did not hold both. Never rejects, and a failure of ours is
 * "wait": only an answer that is written down ends it.
 */
export async function bookPick(
  db: D1Database | null,
  q: PickQuestion & { open: boolean },
  now: number,
  onRow: () => Promise<{ name: string; phone: string }>,
  deps: CalDeps = liveCal(),
): Promise<PickAnswer> {
  try {
    if (!db) return { state: "wait" };
    const at = await current(db, q, now);
    if (!at || at.standing.kind === "not_booked") return { state: "none" };
    const { row, standing } = at;
    if (standing.kind === "booked") return standing.fresh ? { state: "booked", uid: standing.uid, start: row.slot } : { state: "none" };
    if (row.state === "asked") return await lookFor(db, row, now, deps);
    if (!q.open) return { state: "none" };

    const pick = pickOf(row);
    if (!pick.phone || !pick.name) {
      const hers = await onRow();
      pick.phone ||= indianMobileDigits(hers.phone);
      pick.name ||= text(hers.name, 100) || NO_NAME;
    }
    // One question for one fee: not while another time of hers waits, nor on a fee that covers a call.
    const mine = await run(
      db,
      `UPDATE call_picks SET state = 'asked', asked_at = ?3, looked_at = ?3
       WHERE lead_id = ?1 AND order_id = ?2 AND state = 'new' AND picked_at = ?4
         AND NOT EXISTS (SELECT 1 FROM call_picks o WHERE (o.lead_id = ?1 OR o.order_id = ?2) AND o.state = 'asked')
         AND NOT EXISTS (SELECT 1 FROM call_fees f WHERE f.order_id = ?2 AND f.booking_uid IS NOT NULL)`,
      row.lead_id, row.order_id, now, row.picked_at,
    );
    if (!mine) return { state: "wait" };
    if (!isIndianMobile(pick.phone)) {
      await settle(db, row, "refused", now);
      return { state: "none" };
    }
    await clearUnsureAck(db, row.order_id).catch(() => undefined);
    const made = await makeBooking(pick, deps);
    if (typeof made === "object") return await booked(db, row, made.uid, now);
    if (made === "unknown") return { state: "wait" };
    await settle(db, row, made, now);
    return { state: "none" };
  } catch (err) {
    console.error("[call-pick] not known:", errText(err));
    return { state: "wait" };
  }
}

// ── The desk and the five-minute job ─────────────────────────────────────────

/** A time she paid for whose booking is not known, or was not made after all. */
export type UnsurePick = { orderId: string; slot: string; askedAt: number; open: boolean };

const unsure = (r: Row): UnsurePick => ({ orderId: r.order_id, slot: r.slot, askedAt: r.asked_at ?? r.picked_at, open: r.state === "asked" });

/** What his desk shows, and what holds back the "you have not picked a time" message, by order id. */
export async function unsurePicks(db: D1Database, now: number): Promise<Map<string, UnsurePick>> {
  const rows = await rowsOf(
    db,
    `SELECT * FROM call_picks WHERE slot > ?1 AND (state = 'not_made' OR (state = 'asked' AND asked_at <= ?2)) LIMIT 100`,
    new Date(now).toISOString(), now - LATE_MS,
  );
  return new Map(rows.map((r) => [r.order_id, unsure(r)]));
}

/** Looks once more for one booking that her page is not asking about any more. */
export async function settleUnsure(db: D1Database, orderId: string, now: number, deps: CalDeps = liveCal()): Promise<PickAnswer["state"]> {
  const row = (await rowsOf(db, `SELECT * FROM call_picks WHERE order_id = ?1 AND state = 'asked'`, orderId))[0];
  return row ? (await lookFor(db, row, now, deps)).state : "none";
}
