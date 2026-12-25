/**
 * lib/pay-asks.ts — SERVER-ONLY. Two lists on Today (DATA-01, OPS-02), and
 * the plan behind recording a sale without his tap:
 *
 *   1. payAsks: whose card asks "Did she pay?".
 *   2. paymentsToConfirm: which Cashfree payments wait for "Confirm this sale".
 *   3. planAutoSales: which of those payments lib/jobs/sale-auto records
 *      without his tap, and why each other one stays a card.
 *
 * None of them writes the sheet or sends anything. A sale reaches Meta through
 * lib/record-sale-core sendWinToMeta only: from the payment itself on the day
 * (lib/payment-purchase), from /api/admin/mark when the owner presses the
 * button, or from the sale job for a payment planAutoSales marks "record".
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
 * SALE_PAYMENT_MIN or more, paid in the last 14 days, that he has not
 * answered. The lead row is found by the payment's lead id and nothing else
 * (the webhook stored it when the payment matched one woman, lib/payment-owner).
 * A payment with no lead id, or one the sheet does not hold on a row with a
 * quiz behind it, is listed as unmatched, with its amount and date only. A
 * lead whose row already holds a sale gets no card. A card says when Meta
 * already has the sale; salesNotInMeta lists the recorded sales Meta has not
 * received two days on.
 *
 * 3. RECORDED WITHOUT HIS TAP
 * A payment is recorded by the sale job only when nothing about it needs a
 * judgement: her lead id is on the payment and on exactly one Leads row, that
 * row has a quiz behind it and no sale yet, no other payment of hers is in the
 * window, the amount is exactly one of the programme prices
 * (lib/payment-links PRICE_TIERS), it is inside Meta's 7 days, and the switch
 * sale_auto_record covers her. Everything else stays a card, with the reason.
 *
 * Nothing here is logged with a name, a phone or an amount.
 */
import { MARK_WINDOW_DAYS, PLACEHOLDER_EMAIL, isTestIdentity } from "./metrics.ts";
import { rowIdentity } from "./mark-identity.ts";
import { isQuizRow } from "./sale-place.ts";
import { CALL_MINUTES } from "./next-action.ts";
import { CONFIRM_SALE_ANSWERS, META_LATE_DAYS, type ConfirmSale, type SaleNotInMeta } from "./confirm-sale.ts";
import { headerIndex } from "./leads-columns.ts";
import { CLOSED_HEADER, IDENTITY_TITLES, META_SENT_HEADER, saleStatusColumn } from "./leads-mark.ts";
import { isOwnerTestIdentity } from "./owner-filter.ts";
import { isStaleForMeta } from "./payment-date.ts";
import { SALE_PAYMENT_MIN } from "./payment-owner.ts";
import { isPriceTier } from "./payment-links.ts";
import { modeCovers, type SendMode } from "./send-modes.ts";
import type { D1Database, PaymentRecord } from "./ledger.ts";

const DAY = 86_400_000;
const CALL_MS = CALL_MINUTES * 60_000;
/** A sale's Meta event id is this and her lead id (lib/meta-conversion programEventId; pay-asks.test holds the two together). */
export const PURCHASE_ID_PREFIX = "program_";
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
  /** "Meta Sent" and "Programme Closed At": whether Meta has her sale, and the day she paid. */
  metaSent: number;
  closedAt: number;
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
  /** The recorded sale's amount (0 when none), the day she paid, and the "Meta Sent" cell. */
  saleAmount: number;
  closedAt: string;
  metaSent: string;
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
  const saleAmount = amountOf(cell(r, c.closed)) || amountOf(cell(r, c.programmeValue));
  return {
    row: index + FIRST_DATA_ROW,
    ...rowIdentity(cell(r, c.identity.leadId), cell(r, c.identity.phone)),
    name: cell(r, c.name),
    phone: cell(r, c.phone),
    email: cell(r, c.email),
    settled: saleAmount > 0,
    saleAmount,
    closedAt: cell(r, c.closedAt),
    metaSent: cell(r, c.metaSent),
    dmPresent: cell(r, c.dmPresent),
    quizRow: isQuizRow({ leadId: cell(r, c.identity.leadId), status: cell(r, c.status) }),
  };
}

/**
 * PURE. Where the two lists' columns are, by header title: the titles
 * /api/admin/mark uses for the sale, the identity and the status, and the
 * quiz's own titles for the rest. -1 where the sheet has no such title.
 */
export function payColumnsOf(header: readonly unknown[]): PayColumns {
  return {
    name: headerIndex(header, "Name"),
    phone: headerIndex(header, "Phone"),
    email: headerIndex(header, "Email"),
    closed: headerIndex(header, CLOSED_HEADER),
    programmeValue: headerIndex(header, "Programme Value"),
    dmPresent: headerIndex(header, "DM Present"),
    identity: { leadId: headerIndex(header, IDENTITY_TITLES.leadId), phone: headerIndex(header, IDENTITY_TITLES.phone) },
    status: saleStatusColumn(header),
    metaSent: headerIndex(header, META_SENT_HEADER),
    closedAt: headerIndex(header, "Programme Closed At"),
  };
}

/** Every Leads row as a SaleLead. `rows` are the data rows, sheet row 2 first. */
export function saleLeads(rows: readonly Row[], columns: PayColumns): SaleLead[] {
  return rows.map((_, i) => leadAt(rows, columns, i));
}

/** Only the rows a sale is recorded on, for a caller that needs no other. */
export function soldLeads(rows: readonly Row[], columns: PayColumns): SaleLead[] {
  return rows.flatMap((r, i) => (cell(r, columns.closed) || cell(r, columns.programmeValue) ? [leadAt(rows, columns, i)] : []));
}

/**
 * saleLeads, from lib/metrics' lead records (for a caller that holds those and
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
    saleAmount: l.closedAmt || l.programmeValue || 0,
    closedAt: "",
    metaSent: "",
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
  /** When Meta accepted the Purchase of this payment's lead id (null = it has not). */
  meta_sent_at?: number | null;
};

export type LeadsInput = readonly SaleLead[] | (() => readonly SaleLead[]);

/** A recorded payment of SALE_PAYMENT_MIN or more, inside the window, that he has not answered. */
function isDue(p: PaymentRow, now: number): boolean {
  if (p.status !== PAID_STATUS || p.answered_at) return false;
  const amount = Number(p.amount);
  const paid = Number(p.paid_at);
  if (!Number.isFinite(amount) || amount < SALE_PAYMENT_MIN) return false;
  return Number.isFinite(paid) && paid > 0 && now - paid <= CONFIRM_SALE_DAYS * DAY;
}

const idOf = (p: PaymentRow) => String(p.lead_id ?? "").trim();

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";

/** The Leads rows holding each of these payments' lead ids. `leads` is only walked when one has a lead id. */
function rowsByLeadId(payments: readonly PaymentRow[], leads: LeadsInput): Map<string, SaleLead[]> {
  const wanted = new Set(payments.map(idOf).filter(Boolean));
  const byLeadId = new Map<string, SaleLead[]>();
  if (wanted.size > 0) {
    for (const lead of typeof leads === "function" ? leads() : leads) {
      if (!lead.leadId || !wanted.has(lead.leadId)) continue;
      const list = byLeadId.get(lead.leadId) ?? [];
      list.push(lead);
      byLeadId.set(lead.leadId, list);
    }
  }
  return byLeadId;
}

/**
 * PURE. Which payments get a card. `leads` may be a function: it is only
 * called when at least one payment is in range, which on most days is none.
 */
export function salesToConfirm(o: { payments: readonly PaymentRow[]; leads: LeadsInput; now: number }): ConfirmSale[] {
  const { now } = o;
  const due = o.payments.filter((p) => isDue(p, now));
  if (due.length === 0) return [];
  const byLeadId = rowsByLeadId(due, o.leads);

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
      first: firstName(lead.name),
      ...(p.meta_sent_at || hers.some((l) => l.metaSent) ? { inMeta: true as const } : {}),
    });
  }
  return out;
}

/**
 * PURE. The recorded sales Meta should have and does not: paid 2 to 7 days
 * ago, on a row with a quiz behind it, with an empty "Meta Sent" cell. After 7
 * days Meta takes no more, and a record-only sale carries its own stamp, so
 * neither is listed.
 */
export function salesWithoutStamp(leads: readonly SaleLead[], now: number): SaleNotInMeta[] {
  return leads.flatMap((l) => {
    const paid = Date.parse(l.closedAt);
    if (!l.settled || l.metaSent || !l.quizRow || !Number.isFinite(paid)) return [];
    if (now - paid < META_LATE_DAYS * DAY || isStaleForMeta(paid, now)) return [];
    if (isTestIdentity({ name: l.name, email: l.email, phone: l.phone })) return [];
    return [{ row: l.row, leadId: l.leadId, first: firstName(l.name), amount: l.saleAmount, paidAt: new Date(paid).toISOString() }];
  });
}

/**
 * The same, less those the ledger says Meta accepted: a retry that worked
 * leaves no stamp on the row. D1 is read only when there is one to ask about.
 * A read that fails leaves the list as it is. Never throws.
 */
export async function salesNotInMeta(db: D1Database | null, leads: readonly SaleLead[], now: number): Promise<SaleNotInMeta[]> {
  const open = salesWithoutStamp(leads, now).slice(0, 20);
  if (!db || open.length === 0) return open;
  try {
    const ids = open.map((s) => PURCHASE_ID_PREFIX + s.leadId);
    const sql = `SELECT event_id FROM meta_events WHERE status = 'sent' AND test_code IS NULL AND event_id IN (${ids.map((_, i) => `?${i + 1}`).join(", ")})`;
    const sent = new Set(((await within(D1_TIMEOUT_MS, db.prepare(sql).bind(...ids).all<{ event_id: string }>())).results ?? []).map((r) => r.event_id));
    return open.filter((_, i) => !sent.has(ids[i]));
  } catch (err) {
    console.error("[pay-asks] ledger read failed (sales listed as the sheet has them):", err instanceof Error ? err.message : String(err));
    return open;
  }
}

// ── 3. Recorded without his tap ─────────────────────────────────────────────

/**
 * A payment younger than this waits for the next poll. A fee paid in parts
 * arrives minutes apart (23-Nov: two parts, four minutes apart), and the
 * second part makes the first one ambiguous before it is recorded.
 */
export const AUTO_SALE_SETTLE_MS = 30 * 60_000;

/** Why a payment stays a card. */
export type AutoSaleHold =
  /** No lead id on it, or one no Leads row holds. */
  | "no_lead"
  /** Her lead id is on more than one Leads row. */
  | "several_rows"
  /** Her one row has no quiz behind it (lib/sale-place): marked in the CRM. */
  | "no_quiz_row"
  /** Another payment with her lead id is in the window too: parts, or a copy. */
  | "several_payments"
  /** The amount is not exactly one of the programme prices. */
  | "not_a_tier"
  /** Older than Meta's 7 days: saving it without sending is his decision. */
  | "too_old"
  /** sale_auto_record does not cover her (off, or owner and she is not his test identity). */
  | "mode"
  /** The sale job already took this payment (lib/jobs/sale-auto). */
  | "claimed";

/** Why a payment gets neither a card nor a sale: the two cases salesToConfirm leaves out. */
export type AutoSaleSkip = "settled" | "test_data";

export type AutoSaleDecision =
  /** Record it now. */
  | { action: "record"; orderRef: string; payment: PaymentRow; lead: SaleLead }
  /** Record it once it is AUTO_SALE_SETTLE_MS old, if nothing changes. */
  | { action: "wait"; orderRef: string; payment: PaymentRow; lead: SaleLead }
  | { action: "hold"; orderRef: string; reason: AutoSaleHold }
  | { action: "skip"; orderRef: string; reason: AutoSaleSkip };

/**
 * PURE. One decision for each payment salesToConfirm would consider, newest
 * first. `payments` may hold payments of any amount: every one with her lead
 * id counts towards "several_payments", and only programme amounts are
 * decided. `claimed`: the order references the sale job already holds.
 */
export function planAutoSales(o: {
  payments: readonly PaymentRow[];
  leads: LeadsInput;
  now: number;
  mode: SendMode;
  claimed?: ReadonlySet<string>;
  ownerEmails?: string[];
}): AutoSaleDecision[] {
  const { now } = o;
  const due = o.payments.filter((p) => isDue(p, now));
  if (due.length === 0) return [];
  const byLeadId = rowsByLeadId(due, o.leads);
  // Every recorded payment with her lead id inside the window, whatever its amount or answer.
  const paymentsOf = new Map<string, number>();
  for (const p of o.payments) {
    const id = idOf(p);
    if (!id || p.status !== PAID_STATUS || !(now - Number(p.paid_at) <= CONFIRM_SALE_DAYS * DAY)) continue;
    paymentsOf.set(id, (paymentsOf.get(id) ?? 0) + 1);
  }

  const out: AutoSaleDecision[] = [];
  for (const p of [...due].sort((x, y) => y.paid_at - x.paid_at)) {
    const orderRef = p.order_ref;
    const hold = (reason: AutoSaleHold) => out.push({ action: "hold", orderRef, reason });
    if (o.claimed?.has(orderRef)) {
      hold("claimed");
      continue;
    }
    const hers = byLeadId.get(idOf(p)) ?? [];
    if (hers.length === 0) {
      hold("no_lead");
      continue;
    }
    if (hers.some((l) => l.settled)) {
      out.push({ action: "skip", orderRef, reason: "settled" });
      continue;
    }
    const lead = hers[0];
    const who = { name: lead.name, email: lead.email, phone: lead.phone };
    if (isTestIdentity(who) && !isOwnerTestIdentity(who, o.ownerEmails)) {
      out.push({ action: "skip", orderRef, reason: "test_data" });
      continue;
    }
    if (hers.length > 1) hold("several_rows");
    else if (!lead.quizRow) hold("no_quiz_row");
    else if ((paymentsOf.get(idOf(p)) ?? 0) > 1) hold("several_payments");
    else if (!isPriceTier(Number(p.amount))) hold("not_a_tier");
    else if (isStaleForMeta(Math.min(Number(p.paid_at), now), now)) hold("too_old");
    else if (!modeCovers(o.mode, who, o.ownerEmails)) hold("mode");
    else out.push({ action: now - Number(p.paid_at) < AUTO_SALE_SETTLE_MS ? "wait" : "record", orderRef, payment: p, lead });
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

/** The live Purchase of this payment's lead id (lib/meta-conversion programEventId), once Meta accepted it. */
const PAYMENT_COLUMNS = `p.order_ref, p.lead_id, p.amount, p.paid_at, p.status,
    (SELECT e.sent_at FROM meta_events e WHERE e.event_id = '${PURCHASE_ID_PREFIX}' || p.lead_id AND e.status = 'sent' AND e.test_code IS NULL) AS meta_sent_at`;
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
 * The recorded payments of the last CONFIRM_SALE_DAYS of at least `minAmount`
 * (default SALE_PAYMENT_MIN), newest first, each with when he answered it and
 * when Meta received its sale. One D1 read. Null when there is no database or it did not answer:
 * unknown, which is not the same as none. Never throws.
 */
export async function readDuePayments(db: D1Database | null, now: number, minAmount: number = SALE_PAYMENT_MIN): Promise<PaymentRow[] | null> {
  if (!db) return null;
  const since = now - CONFIRM_SALE_DAYS * DAY;
  const read = (sql: string, extra: readonly string[]) =>
    within(D1_TIMEOUT_MS, db.prepare(sql).bind(PAID_STATUS, since, minAmount, ...extra).all<PaymentRow>());
  try {
    try {
      return (await read(PAYMENTS_SQL, CONFIRM_SALE_ANSWERS)).results ?? [];
    } catch (err) {
      if (!/no such table/i.test(err instanceof Error ? err.message : String(err))) throw err;
      return (await read(PAYMENTS_ONLY_SQL, [])).results ?? [];
    }
  } catch (err) {
    console.error("[pay-asks] payments read failed (no cards shown):", err instanceof Error ? err.message : String(err));
    return null;
  }
}

/**
 * The payments that wait for "Confirm this sale", newest first. One D1 read.
 * Null when there is no database or it did not answer: unknown, which is not
 * the same as none. Never throws.
 */
export async function paymentsToConfirm(db: D1Database | null, leads: LeadsInput, now: number): Promise<ConfirmSale[] | null> {
  const rows = await readDuePayments(db, now);
  return rows ? salesToConfirm({ payments: rows, leads, now }) : null;
}
