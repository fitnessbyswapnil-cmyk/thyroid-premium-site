/**
 * lib/pay-asks.ts — SERVER-ONLY. Two lists on Today (DATA-01, OPS-02):
 *
 *   1. payAsks: whose card asks "Did she pay?".
 *   2. paymentsToConfirm: which Cashfree payments wait for "Confirm this sale".
 *
 * Both only decide what the screen offers. Neither writes the sheet, and
 * neither sends anything: a sale still reaches Meta from one place only,
 * /api/admin/mark, when the owner presses the button.
 *
 * 1. "DID SHE PAY?"
 * The list used to start from the Calls sheet and keep only calls marked
 * attended, so a call nobody had marked never asked about the money. It now
 * starts from BOOKINGS:
 *   - every booking that is not cancelled, is not a test identity, and whose
 *     slot ended in the last 14 days is asked about (the catch-up view of
 *     "Calls to mark" widens the 14 days to its own range);
 *   - a booking whose Calls row says she joined is asked about whatever its
 *     age, as it always was;
 *   - dropped: the Calls row says she did not join; a row of hers already
 *     holds a sale; a test identity.
 * The lead row is found by the booking's phone, then its email. Never by name:
 * a name match is one collision away from a sale on the wrong woman's row. A
 * booking with no lead row (Instant Form, a direct Cal.com link) stays in the
 * list with `row: null`, and the screen shows a note instead of amount fields;
 * such a booking is asked about inside the 14 days only, marked or not.
 * One sale is marked in one place (decision 4, lib/sale-place): a booking with
 * no Leads row, and one whose row has no quiz behind it, carry `noQuizRow`.
 * The screen then shows the same note and no amount fields.
 *
 * 2. "CONFIRM THIS SALE"
 * D1 `payments` rows with the status a recorded payment has ('paid'), of
 * PROGRAMME_MIN_AMOUNT or more, paid in the last 14 days, that he has not
 * answered. The lead row is found by the payment's lead id and nothing else.
 * A payment with no lead id, or one the sheet does not hold on a row with a
 * quiz behind it, is listed as unmatched, with its amount and date only. A
 * lead whose row already holds a sale gets no card.
 *
 * Nothing here is logged with a name, a phone or an amount.
 */
import { MARK_WINDOW_DAYS, PLACEHOLDER_EMAIL, PROGRAMME_MIN_AMOUNT, isTestIdentity } from "./metrics.ts";
import { rowIdentity } from "./mark-identity.ts";
import { isQuizRow } from "./sale-place.ts";
import { CALL_MINUTES } from "./next-action.ts";
import { CONFIRM_SALE_ANSWERS, type ConfirmSale } from "./confirm-sale.ts";
import type { D1Database, PaymentRecord } from "./ledger.ts";

const DAY = 86_400_000;
const CALL_MS = CALL_MINUTES * 60_000;
/** Sheet row of the first data row: row 1 is the header. */
const FIRST_DATA_ROW = 2;

/** How far back an unmarked booking is asked about, on an ordinary day. */
export const PAY_ASK_DAYS = MARK_WINDOW_DAYS;
/** How long a payment waits for his answer before it leaves the screen. */
export const CONFIRM_SALE_DAYS = 14;

// ── Reading the Leads rows ──────────────────────────────────────────────────

/** Where each column the two lists read is, in the Leads rows handed in. -1 = the sheet has none. */
export type PayColumns = {
  name: number;
  phone: number;
  email: number;
  /** "Closed ₹" and "Programme Value": above 0 in either means her sale is recorded. */
  closed: number;
  programmeValue: number;
  dmPresent: number;
  /** "Lead ID" and "Phone" as /api/admin/mark finds them (lib/leads-mark IDENTITY_TITLES). */
  identity: { leadId: number; phone: number };
  /** "Status" as /api/admin/mark finds it (lib/leads-mark saleStatusColumn). */
  status: number;
};

/** One Leads row, as much of it as the two lists need. */
export type SaleLead = {
  /** 1-based sheet row. */
  row: number;
  /** Who the row is, for the mark that writes it (lib/mark-identity). */
  leadId: string;
  phoneLast4: string;
  name: string;
  phone: string;
  email: string;
  /** Her sale is already recorded on this row. */
  settled: boolean;
  dmPresent: string;
  /** The row has a quiz behind it, so a sale is marked on it here (lib/sale-place). False: it is marked in the CRM. */
  quizRow: boolean;
};

type Row = readonly string[];
const cell = (r: Row | undefined, i: number) => (i >= 0 ? String(r?.[i] ?? "").trim() : "");
/** The sheet can hand a phone back as "9000000001.0": last 10 digits of the number itself. */
const digits10 = (s: unknown) => String(s ?? "").trim().replace(/\.0$/, "").replace(/\D/g, "").slice(-10);
const amountOf = (s: string) => (s ? Number(s.replace(/[^\d.]/g, "")) || 0 : 0);
/** The shared placeholder address belongs to nobody, so it never joins a booking to a row. */
const emailKey = (s: unknown) => {
  const e = String(s ?? "").trim().toLowerCase();
  return e === PLACEHOLDER_EMAIL ? "" : e;
};

function leadAt(rows: readonly Row[], c: PayColumns, index: number): SaleLead {
  const r = rows[index];
  return {
    row: index + FIRST_DATA_ROW,
    ...rowIdentity(cell(r, c.identity.leadId), cell(r, c.identity.phone)),
    name: cell(r, c.name),
    phone: cell(r, c.phone),
    email: cell(r, c.email),
    settled: amountOf(cell(r, c.closed)) > 0 || amountOf(cell(r, c.programmeValue)) > 0,
    dmPresent: cell(r, c.dmPresent),
    quizRow: isQuizRow({ leadId: cell(r, c.identity.leadId), status: cell(r, c.status) }),
  };
}

/** Every Leads row as a SaleLead. `rows` are the data rows, sheet row 2 first. */
export function saleLeads(rows: readonly Row[], columns: PayColumns): SaleLead[] {
  return rows.map((_, i) => leadAt(rows, columns, i));
}

/**
 * The same, from lib/metrics' lead records (for a caller that holds those and
 * not the raw rows). Those records carry no Status today, so without one the
 * Lead ID alone says whether the row has a quiz behind it.
 */
export function saleLeadsOfRecords(
  leads: readonly { row: number; leadId?: string; name: string; phone: string; email: string; closedAmt: number | null; programmeValue?: number | null; status?: string }[],
): SaleLead[] {
  return leads.map((l) => ({
    row: l.row,
    ...rowIdentity(l.leadId, l.phone),
    name: l.name,
    phone: l.phone,
    email: l.email,
    settled: (l.closedAmt ?? 0) > 0 || (l.programmeValue ?? 0) > 0,
    dmPresent: "",
    quizRow: isQuizRow({ leadId: l.leadId, status: l.status ?? "" }),
  }));
}

// ── 1. Did she pay? ─────────────────────────────────────────────────────────

/** A row of the Calls sheet, as much as this list reads. */
export type PayCall = {
  bookingUid?: string;
  /** "Y" / "N" as the desk writes it; blank when nobody has said. */
  attended?: unknown;
  occurredAt?: string;
  name?: string;
  email?: string;
  phone?: string;
  pricePitched?: unknown;
  objection?: string;
};

export type PayBooking = { uid: string; startAt: string; cancelled: boolean; name: string; email: string; phone: string };

export type PayAsk = {
  /** The sheet row /api/admin/mark writes, or null when she has no Leads row. */
  row: number | null;
  name: string;
  phone: string;
  email: string;
  /** Who `row` is. Both "" when `row` is null. */
  leadId: string;
  phoneLast4: string;
  pitched: number;
  objection: string;
  occurredAt: string;
  daysSince: number;
  dmPresent: string;
  bookingUid: string;
  /** Nobody has said whether she joined this call. */
  unmarked: boolean;
  /**
   * Her sale is not marked on the site: she has no Leads row, or her row has
   * no quiz behind it (lib/sale-place). The card shows the note, no amount fields.
   */
  noQuizRow: boolean;
};

/** Counts at each step, for the feed's debug block: a join that finds nothing must not look like "nothing to do". */
export type PayAsksDebug = {
  calls: number; attended: number; bookings: number; uidHit: number; leadHit: number;
  settled: number; ownerTest: number; unmarked: number; noRow: number; didNotJoin: number;
};

/** true = she joined, false = she did not, null = nobody has said. */
function joined(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  const s = String(v ?? "").trim();
  if (/^(1|y|yes|true)$/i.test(s)) return true;
  if (/^(0|n|no|false)$/i.test(s)) return false;
  return null;
}

export function payAsks(o: {
  calls: readonly PayCall[];
  bookings: readonly PayBooking[];
  /** The Leads data rows, sheet row 2 first. */
  leadRows: readonly Row[];
  columns: PayColumns;
  now: number;
  /** How far back an unmarked booking is asked about. Default PAY_ASK_DAYS. */
  days?: number;
}): { asks: PayAsk[]; debug: PayAsksDebug } {
  const { calls, bookings, leadRows, columns: c, now } = o;
  const days = Number.isFinite(o.days) && (o.days as number) > 0 ? (o.days as number) : PAY_ASK_DAYS;
  const debug: PayAsksDebug = {
    calls: calls.length, attended: 0, bookings: bookings.length, uidHit: 0, leadHit: 0,
    settled: 0, ownerTest: 0, unmarked: 0, noRow: 0, didNotJoin: 0,
  };

  // Her row by phone, then by email: the first row that carries it, as before.
  // And every phone and email that already has a sale on ANY of its rows, so a
  // woman with two rows is not asked again because the sale sits on the other.
  const byPhone = new Map<string, number>();
  const byEmail = new Map<string, number>();
  const soldPhone = new Set<string>();
  const soldEmail = new Set<string>();
  leadRows.forEach((r, i) => {
    const p = digits10(cell(r, c.phone));
    const e = emailKey(cell(r, c.email));
    const sold = amountOf(cell(r, c.closed)) > 0 || amountOf(cell(r, c.programmeValue)) > 0;
    if (p.length === 10) {
      if (!byPhone.has(p)) byPhone.set(p, i);
      if (sold) soldPhone.add(p);
    }
    if (e) {
      if (!byEmail.has(e)) byEmail.set(e, i);
      if (sold) soldEmail.add(e);
    }
  });

  const bookingByUid = new Map(bookings.map((b) => [b.uid, b]));
  // One Calls row per booking; when there are two, the one that carries an answer.
  const callByUid = new Map<string, PayCall>();
  for (const call of calls) {
    const uid = String(call.bookingUid ?? "").trim();
    if (!uid) continue;
    const had = callByUid.get(uid);
    if (!had || (joined(had.attended) === null && joined(call.attended) !== null)) callByUid.set(uid, call);
  }

  type Candidate = { uid: string; booking?: PayBooking; call?: PayCall; unmarked: boolean; fromBooking: boolean };
  const candidates: Candidate[] = [];
  const seen = new Set<string>();

  // From bookings: every one whose slot has ended.
  for (const b of bookings) {
    if (!b.uid || b.cancelled || seen.has(b.uid)) continue;
    const start = Date.parse(b.startAt);
    if (!Number.isFinite(start) || start + CALL_MS > now) continue;
    seen.add(b.uid);
    const call = callByUid.get(b.uid);
    const verdict = joined(call?.attended);
    if (verdict === false) {
      debug.didNotJoin++;
      continue;
    }
    // Unmarked: only inside the window. Marked "joined": whatever its age, as before.
    if (verdict === null && now - (start + CALL_MS) > days * DAY) continue;
    candidates.push({ uid: b.uid, booking: b, call, unmarked: verdict === null, fromBooking: true });
  }
  // From the Calls sheet: a call marked "joined" that the loop above did not
  // reach (its booking is not in the list, or is cancelled). Unchanged.
  for (const call of calls) {
    if (joined(call.attended) !== true) continue;
    debug.attended++;
    const uid = String(call.bookingUid ?? "").trim();
    const booking = uid ? bookingByUid.get(uid) : undefined;
    if (booking) debug.uidHit++;
    if (uid && seen.has(uid)) continue;
    if (uid) seen.add(uid);
    candidates.push({ uid, booking, call, unmarked: false, fromBooking: false });
  }

  const asks: PayAsk[] = [];
  for (const k of candidates) {
    const b = k.booking;
    const call = k.call;
    const email = emailKey(b?.email || call?.email);
    const phone = digits10(b?.phone || call?.phone);
    const index = (phone.length === 10 ? byPhone.get(phone) : undefined) ?? (email ? byEmail.get(email) : undefined);
    const occurredAt = String(call?.occurredAt || b?.startAt || "");
    const when = Date.parse(occurredAt);
    const about = {
      pitched: amountOf(String(call?.pricePitched ?? "")),
      objection: String(call?.objection ?? ""),
      occurredAt,
      daysSince: Number.isFinite(when) ? Math.max(0, Math.floor((now - when) / DAY)) : 0,
      bookingUid: k.uid,
      unmarked: k.unmarked,
    };

    if (index === undefined) {
      // A call with no booking behind it and no row has nothing to hang a card on.
      if (!k.fromBooking || !b) continue;
      // New to the list, so inside the window only, marked or not: an old
      // call with no row was never asked about, and still is not.
      if (now - (Date.parse(b.startAt) + CALL_MS) > days * DAY) continue;
      if (isTestIdentity({ name: b.name, email: b.email, phone: b.phone })) {
        debug.ownerTest++;
        continue;
      }
      debug.noRow++;
      if (k.unmarked) debug.unmarked++;
      asks.push({ row: null, name: b.name, phone, email, leadId: "", phoneLast4: "", dmPresent: "", noQuizRow: true, ...about });
      continue;
    }

    debug.leadHit++;
    const lead = leadAt(leadRows, c, index);
    const name = lead.name || String(b?.name || call?.name || "");
    if (isTestIdentity({ name, email: lead.email, phone: lead.phone }) || (b && isTestIdentity({ name: b.name, email: b.email, phone: b.phone }))) {
      debug.ownerTest++;
      continue;
    }
    // Already settled: a sale is recorded on this row, or on another row of hers.
    const hersPhone = digits10(lead.phone);
    const hersEmail = emailKey(lead.email);
    if (lead.settled || (hersPhone.length === 10 && soldPhone.has(hersPhone)) || (hersEmail && soldEmail.has(hersEmail))) {
      debug.settled++;
      continue;
    }
    if (k.unmarked) debug.unmarked++;
    asks.push({
      row: lead.row,
      name,
      phone: hersPhone || phone,
      email: lead.email || email,
      leadId: lead.leadId,
      phoneLast4: lead.phoneLast4,
      dmPresent: lead.dmPresent,
      noQuizRow: !lead.quizRow,
      ...about,
    });
  }
  asks.sort((x, y) => x.daysSince - y.daysSince);
  return { asks, debug };
}

// ── 2. Confirm this sale ────────────────────────────────────────────────────

/** The status lib/ledger recordPayment writes for a payment that was recorded. */
export const PAID_STATUS: PaymentRecord["status"] = "paid";

/** One row of D1 `payments`, with when he answered it (null = not answered). */
export type PaymentRow = {
  order_ref: string;
  lead_id: string | null;
  amount: number;
  /** Unix ms. */
  paid_at: number;
  status: string;
  answered_at?: number | null;
};

export type LeadsInput = readonly SaleLead[] | (() => readonly SaleLead[]);

/**
 * PURE. Which payments get a card. `leads` may be a function: it is only
 * called when at least one payment is in range, which on most days is none.
 */
export function salesToConfirm(o: { payments: readonly PaymentRow[]; leads: LeadsInput; now: number }): ConfirmSale[] {
  const { now } = o;
  const due = o.payments.filter((p) => {
    if (p.status !== PAID_STATUS || p.answered_at) return false;
    const amount = Number(p.amount);
    const paid = Number(p.paid_at);
    if (!Number.isFinite(amount) || amount < PROGRAMME_MIN_AMOUNT) return false;
    return Number.isFinite(paid) && paid > 0 && now - paid <= CONFIRM_SALE_DAYS * DAY;
  });
  if (due.length === 0) return [];

  const idOf = (p: PaymentRow) => String(p.lead_id ?? "").trim();
  const wanted = new Set(due.map(idOf).filter(Boolean));
  const byLeadId = new Map<string, SaleLead[]>();
  if (wanted.size > 0) {
    for (const lead of typeof o.leads === "function" ? o.leads() : o.leads) {
      if (!lead.leadId || !wanted.has(lead.leadId)) continue;
      const list = byLeadId.get(lead.leadId) ?? [];
      list.push(lead);
      byLeadId.set(lead.leadId, list);
    }
  }

  const out: ConfirmSale[] = [];
  for (const p of [...due].sort((x, y) => y.paid_at - x.paid_at)) {
    const amount = Number(p.amount);
    const paidAt = new Date(Math.min(Number(p.paid_at), now)).toISOString();
    const hers = byLeadId.get(idOf(p));
    if (!hers || hers.length === 0) {
      out.push({ kind: "unmatched", orderRef: p.order_ref, amount, paidAt });
      continue;
    }
    // A sale already recorded on any row with this lead id: nothing to confirm.
    if (hers.some((l) => l.settled)) continue;
    const byRow = [...hers].sort((x, y) => x.row - y.row);
    // Her first row with a quiz behind it: the one a sale is marked on here.
    const lead = byRow.find((l) => l.quizRow);
    // His own test payment gets no card, whichever kind of row holds it.
    const who = lead ?? byRow[0];
    if (isTestIdentity({ name: who.name, email: who.email, phone: who.phone })) continue;
    // A lead id held only by rows with no quiz behind them (lib/sale-place) is
    // listed like one the sheet does not hold: no row, and so no button.
    if (!lead) {
      out.push({ kind: "unmatched", orderRef: p.order_ref, amount, paidAt });
      continue;
    }
    out.push({
      kind: "match",
      orderRef: p.order_ref,
      amount,
      paidAt,
      row: lead.row,
      leadId: lead.leadId,
      phoneLast4: lead.phoneLast4,
      first: lead.name.trim().split(/\s+/)[0] ?? "",
    });
  }
  return out;
}

const D1_TIMEOUT_MS = 2000;

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const PAYMENT_COLUMNS = "p.order_ref, p.lead_id, p.amount, p.paid_at, p.status";
const answerMarks = CONFIRM_SALE_ANSWERS.map((_, i) => `?${i + 4}`).join(", ");
/** ONE statement: the payments in range, each with when he answered it (booking_claims, uid = the order reference). */
const PAYMENTS_SQL = `SELECT ${PAYMENT_COLUMNS},
    (SELECT MAX(c.at) FROM booking_claims c WHERE c.uid = p.order_ref AND c.kind IN (${answerMarks})) AS answered_at
  FROM payments p
  WHERE p.status = ?1 AND p.paid_at >= ?2 AND p.amount >= ?3
  ORDER BY p.paid_at DESC LIMIT 50`;
/** The same without the answers, for a database that has no booking_claims table yet. */
const PAYMENTS_ONLY_SQL = `SELECT ${PAYMENT_COLUMNS}
  FROM payments p
  WHERE p.status = ?1 AND p.paid_at >= ?2 AND p.amount >= ?3
  ORDER BY p.paid_at DESC LIMIT 50`;

/**
 * The payments that wait for "Confirm this sale", newest first. One D1 read.
 * Null when there is no database or it did not answer: unknown, which is not
 * the same as none. Never throws.
 */
export async function paymentsToConfirm(db: D1Database | null, leads: LeadsInput, now: number): Promise<ConfirmSale[] | null> {
  if (!db) return null;
  const since = now - CONFIRM_SALE_DAYS * DAY;
  const read = (sql: string, extra: readonly string[]) =>
    within(D1_TIMEOUT_MS, db.prepare(sql).bind(PAID_STATUS, since, PROGRAMME_MIN_AMOUNT, ...extra).all<PaymentRow>());
  try {
    let rows: PaymentRow[];
    try {
      rows = (await read(PAYMENTS_SQL, CONFIRM_SALE_ANSWERS)).results ?? [];
    } catch (err) {
      if (!/no such table/i.test(err instanceof Error ? err.message : String(err))) throw err;
      rows = (await read(PAYMENTS_ONLY_SQL, [])).results ?? [];
    }
    return salesToConfirm({ payments: rows, leads, now });
  } catch (err) {
    console.error("[pay-asks] payments read failed (no cards shown):", err instanceof Error ? err.message : String(err));
    return null;
  }
}
