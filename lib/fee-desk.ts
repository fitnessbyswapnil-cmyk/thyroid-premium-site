/**
 * lib/fee-desk.ts: the call fee on his desk. The words and buttons of each
 * card, the fee line on a call, and what a tap does. The rules are
 * lib/call-fee.ts, the rows lib/call-fee-store.ts.
 *
 * Read by GET /api/admin/today (the Aaj and Today screens) and by
 * /api/admin/call-fee (the same list for the desk connection, and every tap).
 * A screen imports only the types from here.
 *
 * He makes every refund himself in Cashfree. "I refunded it" writes down that
 * he did, and no money moves from here.
 */
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { FEE_CARD_KINDS, feeCards, type BookingKind, type FeeBookingRow, type FeeCard, type FeeCardKind, type FeeRow } from "./call-fee.ts";
import { unsurePicks, type UnsurePick } from "./call-pick.ts";
import { ackCard, actOnFee, feePhoneKey, readFees, readLive, waiveFee, type FeeAction } from "./call-fee-store.ts";
import type { Stage } from "./crm-stage.ts";
import type { D1Database } from "./ledger.ts";
import { isLeadIdShape } from "./lead-lookup.ts";
import { callEndOf, dayWord } from "./next-action.ts";

/** One tap: the body of POST /api/admin/call-fee. */
export type FeeTap =
  | { action: "waive"; leadId: string }
  | { action: FeeAction; orderId: string }
  | { action: "ack"; table: FeeCard["table"]; id: string; kind: FeeCardKind };

/** `main`: the red one. */
export type FeeButton = { label: string; body: FeeTap; main?: true };

export type FeeDeskCard = {
  key: string;
  kind: FeeCardKind;
  /** "" when no Leads row is hers. */
  name: string;
  phone: string;
  leadId: string;
  /** The order he looks up in Cashfree. "" on a booking with no fee. */
  orderId: string;
  title: string;
  /** One line: what happened. */
  why: string;
  /** How the refund is made, or "". */
  note: string;
  /** Her chat, on the cards that need a message from him, or "". */
  wa: string;
  buttons: FeeButton[];
  /** When it began to need him, ISO. */
  at: string;
};

/** The fee behind one call. */
export type CallFee = {
  bookingUid: string;
  leadId: string;
  startAt: string;
  kind: BookingKind;
  text: string;
  /** "I missed this call" is sent with this order. Present once the call is over and has used its fee. */
  missedOrderId?: string;
  /** He has said that he missed this call: nobody is asked whether she joined. */
  missed?: true;
};

/** The part of it her card carries. */
export type CardFee = Pick<CallFee, "kind" | "text" | "missedOrderId" | "missed">;

export type FeeDesk = { cards: FeeDeskCard[]; calls: CallFee[] };

/** What a Leads row says about who she is. */
export type FeePerson = { leadId: string; name: string; phone: string };

/** The one line shown when the fees cannot be read. */
export const FEES_NOT_READ = `The ${CALL_FEE_TEXT} call fees could not be read. Everything else on the desk is right.`;

// ── Who she is ──────────────────────────────────────────────────────────────

const ten = (phone: string) => {
  const d = phone.replace(/\.0$/, "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};

type Whose = { leadId: string; phoneKey: string };

/** Each card's woman: her newest name and phone by lead id, else the newest row with her phone. */
async function peopleOf(cards: readonly Whose[], rows: readonly FeePerson[], keyOf: (phone: string) => Promise<string>) {
  const byLead = new Map<string, FeePerson>();
  const ids = new Set(cards.map((c) => c.leadId).filter(Boolean));
  for (const r of rows) {
    if (!ids.has(r.leadId)) continue;
    const had = byLead.get(r.leadId);
    byLead.set(r.leadId, { leadId: r.leadId, name: r.name || had?.name || "", phone: ten(r.phone) || had?.phone || "" });
  }
  const byKey = new Map<string, FeePerson>();
  const keys = new Set(cards.filter((c) => c.phoneKey && !byLead.has(c.leadId)).map((c) => c.phoneKey));
  const seen = new Set<string>();
  for (let i = rows.length - 1; i >= 0 && keys.size; i--) {
    const phone = ten(rows[i].phone);
    if (!phone || seen.has(phone)) continue;
    seen.add(phone);
    const key = await keyOf(phone);
    if (keys.delete(key)) byKey.set(key, { ...rows[i], phone });
  }
  return (c: Whose): FeePerson | null => byLead.get(c.leadId) ?? byKey.get(c.phoneKey) ?? null;
}

/** Her newest phone on the rows with this lead id: "" when none of them has one, null when there is no such row. */
export function phoneOfLead(rows: readonly FeePerson[], leadId: string): string | null {
  const hers = rows.filter((r) => r.leadId === leadId);
  return hers.length ? (hers.findLast((r) => r.phone)?.phone ?? "") : null;
}

// ── The words ───────────────────────────────────────────────────────────────

const rupees = (n: number) => "₹" + n.toLocaleString("en-IN");

let clock: Intl.DateTimeFormat | null = null;
/** "today at 4:10 pm", "on Thu, 31 Dec at 4:10 pm": India time. */
function when(t: number, now: number): string {
  const day = dayWord(t, now);
  const time = (clock ??= new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true })).format(t).toLowerCase();
  return `${/\d/.test(day) ? "on " : ""}${day} at ${time}`;
}

const LET_HER_BOOK = "Let her book without the fee";

type Words = Pick<FeeDeskCard, "title" | "why" | "buttons"> & { refund?: true; chat?: true };

function wordsOf(c: FeeCard, fee: FeeRow | undefined, booking: FeeBookingRow | undefined, pick: UnsurePick | undefined, leadId: string, now: number): Words {
  const done = (label = "Done"): FeeButton => ({ label, body: { action: "ack", table: c.table, id: c.id, kind: c.kind } });
  const act = (label: string, action: FeeAction): FeeButton => ({ label, body: { action, orderId: c.id } });
  const refunded = act("I refunded it", "refunded");
  /** Only a woman with a lead id can be let in: her page opens by it. */
  const waive: FeeButton[] = isLeadIdShape(leadId) ? [{ label: LET_HER_BOOK, body: { action: "waive", leadId } }] : [];
  /** What she paid. "" on a fee he waived: nothing to refund. */
  const sum = fee && fee.amount > 0 ? rupees(fee.amount) : "";
  const paidWhen = fee?.paid_at ? when(fee.paid_at, now) : "";

  switch (c.kind) {
    case "booking_unsure": {
      const time = pick ? when(Date.parse(pick.slot), now) : "";
      return {
        title: sum ? "Paid, booking not confirmed" : "Booking not confirmed",
        why: pick?.open === false
          ? `${sum ? `She paid ${sum}. ` : ""}Her time, ${time}, is not in Cal.com. Her page shows the calendar again. Ask her to pick a time.`
          : `${sum ? `She paid ${sum}. ` : ""}Cal.com has not confirmed her time, ${time}. She expects it on WhatsApp. Look in Cal.com, then message her.`,
        buttons: [done()],
        chat: true,
      };
    }
    case "paid_twice":
      return { title: `Paid twice, refund ${sum}`, why: `She paid the call fee a second time ${paidWhen}. Only one fee is needed.`, buttons: [refunded], refund: true };
    case "no_time_suits":
      return sum
        ? { title: "No open time suits her", why: `She paid ${sum} and says none of the open times suit her. Add a time, or refund her.`, buttons: [refunded, done("Done (I added a time)")], refund: true, chat: true }
        : { title: "No open time suits her", why: "You let her book without the fee, and none of the open times suit her. Add a time.", buttons: [done("Done (I added a time)")], chat: true };
    case "refund_offer":
      return {
        title: `Refund ${sum}`,
        why: fee?.refund_why === "he_missed"
          ? "You missed or cancelled her call. Her fee is still good for a new time."
          : "You cancelled her call. Her fee is still good for a new time.",
        buttons: [refunded, done("Keep it for a new time")],
        refund: true,
      };
    case "expired": {
      const more = act("Give 30 more days", "extend");
      return sum
        ? { title: "30 days without a call", why: `She paid ${sum} ${paidWhen} and has had no call. Give her more time, or refund her.`, buttons: [more, refunded], refund: true }
        : { title: "30 days without a call", why: `You let her book without the fee ${paidWhen}, and she has had no call.`, buttons: [more, done()] };
    }
    case "paid_no_time":
      return { title: "Paid, no time picked", why: `She paid ${sum} ${paidWhen} and has not picked a time yet.`, buttons: [done()], chat: true };
    case "late_cancel": {
      const again = fee?.used_why === "cancelled_again";
      return {
        title: again ? "Cancelled again, fee used" : "Cancelled late, fee used",
        why: again
          ? "She cancelled a second time on one fee, so it is used. A new call needs a new fee."
          : "She cancelled less than 12 hours before the call, so her fee is used. A new call needs a new fee.",
        buttons: [act("It was me", "he_missed"), ...waive, done()],
      };
    }
    case "moved_twice":
      return {
        title: "Moved her call a second time",
        why: `She moved her call ${fee?.moves ?? 2} times. It is now ${fee?.booking_at ? when(fee.booking_at, now) : "on a new time"}, and it stands.`,
        buttons: [done()],
      };
    case "fee_not_paid":
      return {
        title: "Fee not paid",
        why: `She booked straight on Cal.com, with no fee. Her call is ${booking ? when(booking.start_ms, now) : "still booked"}, and it stands.`,
        buttons: [...waive, done()],
      };
  }
}

/** The fee line on a call: "Call fee: paid ₹199". */
function feeLine(kind: BookingKind, fee: FeeRow | undefined): string {
  if (kind === "paid") return `Call fee: paid ${fee && fee.amount > 0 ? rupees(fee.amount) : CALL_FEE_TEXT}`;
  if (kind === "waived") return "Call fee: waived by you";
  if (kind === "none") return "Call fee: not paid";
  return "Call fee: none, she booked before it started";
}

// ── The desk ────────────────────────────────────────────────────────────────

/** The day lib/call-fee-store feeLiveSince stored. Read here, never written: 0 when it is not there. */
async function readSince(db: D1Database): Promise<number> {
  try {
    const row = await db.prepare("SELECT value FROM settings WHERE key = 'call_fee_since'").first<{ value: string }>();
    return Number(row?.value) || 0;
  } catch {
    return 0;
  }
}

/** `since`: when the fee went live, 0 while that is not on record. `unsure`: times she paid for whose booking is not known, by order id. */
export type DeskFees = { fees: FeeRow[]; bookings: FeeBookingRow[]; since: number; unsure: ReadonlyMap<string, UnsurePick> };

/** The fees as the desk reads them, or null when they cannot be read. Never throws. */
export async function readDeskFees(db: D1Database | null, now: number): Promise<DeskFees | null> {
  try {
    if (!db) throw new Error("no database");
    const [live, since, unsure] = await Promise.all([readLive(db, now), readSince(db), unsurePicks(db, now)]);
    return { ...live, since, unsure };
  } catch (err) {
    console.error("[call-fee] fees not read:", err instanceof Error ? err.message : String(err));
    return null;
  }
}

/** Every card and every call's fee. `rows` is only asked for when there is a card. */
export async function feeDesk(
  live: Pick<DeskFees, "fees" | "bookings"> & Partial<Pick<DeskFees, "unsure">>,
  o: { rows: () => readonly FeePerson[]; keyOf: (phone: string) => Promise<string>; now: number },
): Promise<FeeDesk> {
  const { now } = o;
  const fees = new Map(live.fees.map((f) => [f.order_id, f]));
  const bookings = new Map(live.bookings.map((b) => [b.uid, b]));
  const open = feeCards(live.fees, live.bookings, now, live.unsure);
  const personOf = open.length ? await peopleOf(open, o.rows(), o.keyOf) : () => null;

  const cards = open.map((c): FeeDeskCard => {
    const her = personOf(c);
    const leadId = c.leadId || her?.leadId || "";
    const { refund, chat, ...words } = wordsOf(c, fees.get(c.id), bookings.get(c.id), live.unsure?.get(c.id), leadId, now);
    const [first, ...rest] = words.buttons;
    return {
      key: `fee:${c.id}:${c.kind}`,
      kind: c.kind,
      name: her?.name ?? "",
      phone: her?.phone ?? "",
      leadId,
      orderId: c.table === "fee" ? c.id : "",
      title: words.title,
      why: words.why,
      note: refund ? `Make the refund in Cashfree, order ${c.id}. The button only writes down that you did it.` : "",
      wa: chat && her?.phone ? `https://wa.me/91${her.phone}` : "",
      // A plain "Done" is never the red button.
      buttons: first.body.action === "ack" ? words.buttons : [{ ...first, main: true }, ...rest],
      at: new Date(c.at).toISOString(),
    };
  });

  const calls = live.bookings.map((b): CallFee => {
    const fee = b.order_id ? fees.get(b.order_id) : undefined;
    // readLive leaves out a fee whose call has started: one that is still there was given back, or covers a later call.
    const missed = b.status === "missed";
    const spent = !!b.order_id && !fee && !missed && callEndOf(b.start_ms) <= now;
    return {
      bookingUid: b.uid, leadId: b.lead_id, startAt: new Date(b.start_ms).toISOString(), kind: b.kind,
      text: `${feeLine(b.kind, fee)}${missed ? ". You missed this call." : ""}`,
      ...(spent && b.order_id ? { missedOrderId: b.order_id } : {}),
      ...(missed ? { missed } : {}),
    };
  });
  return { cards, calls };
}

/** The stages of a woman who joined her call. */
const JOINED: readonly string[] = ["attended", "pitched", "won", "lost"] satisfies Stage[];

/** What a card asks of him, as far as "Did she join?" goes. */
type Asks = {
  primary?: { kind: string } | null;
  secondary?: { kind: string }[];
  status?: { tone: string; label: string };
  reason?: string;
  itemKey?: string;
  dueSince?: string | null;
};

/** The card without "Did she join?". */
function withoutOutcome<T extends Asks>(card: T): T {
  const secondary = card.secondary?.filter((a) => a.kind !== "mark_call");
  const rest = { ...card, ...(secondary ? { secondary } : {}) };
  if (card.primary?.kind !== "mark_call") return rest;
  return { ...rest, primary: null, status: { tone: "neutral", label: "You missed this call" }, reason: "", itemKey: "", dueSince: null };
}

/**
 * Her card with the fee behind its call. A booking no fee row is about, made
 * (`bookedAt`) before the fee went live, says so. A call he says he missed asks
 * nothing about her joining. Any other card is unchanged.
 */
export function withCallFee<T extends { bookingUid: string; stage: string } & Asks>(
  card: T,
  o: { calls: ReadonlyMap<string, CallFee>; since: number; bookedAt: string },
): T & { fee?: CardFee } {
  const call = card.bookingUid ? o.calls.get(card.bookingUid) : undefined;
  if (call) {
    const missedOrderId = JOINED.includes(card.stage) ? undefined : call.missedOrderId;
    const fee: CardFee = { kind: call.kind, text: call.text, ...(missedOrderId ? { missedOrderId } : {}), ...(call.missed ? { missed: true } : {}) };
    return { ...(call.missed ? withoutOutcome(card) : card), fee };
  }
  const before = card.stage === "booked" && !!card.bookingUid && Date.parse(o.bookedAt) < o.since;
  return before ? { ...card, fee: { kind: "before", text: feeLine("before", undefined) } } : card;
}

// ── His taps ────────────────────────────────────────────────────────────────

const FEE_ACTIONS: readonly string[] = ["he_missed", "extend", "refunded"] satisfies FeeAction[];
/** Longer than any order id or booking uid here. */
const ID_MAX = 120;
const idOf = (v: unknown): string => (typeof v === "string" && v.trim() && v.length <= ID_MAX ? v.trim() : "");

/** The body of a tap, or null when it is not one of the agreed ones. */
export function parseFeeTap(body: unknown): FeeTap | null {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (b.action === "waive") return isLeadIdShape(b.leadId) ? { action: "waive", leadId: b.leadId } : null;
  if (b.action === "ack") {
    const id = idOf(b.id);
    const kind = FEE_CARD_KINDS.find((k) => k === b.kind);
    return id && kind && (b.table === "fee" || b.table === "booking") ? { action: "ack", table: b.table, id, kind } : null;
  }
  const orderId = idOf(b.orderId);
  return orderId && FEE_ACTIONS.includes(String(b.action)) ? { action: b.action as FeeAction, orderId } : null;
}

export type FeeTapError = "not_applied" | "has_fee" | "lead_not_found" | "sheet_not_read" | "fee_not_saved";

/** Each refusal: its status, and what he reads. */
export const FEE_TAP_REFUSALS: Readonly<Record<FeeTapError, { status: number; hint: string }>> = {
  not_applied: { status: 409, hint: "This was already answered, or it changed since the desk loaded. Nothing was saved. Refresh the desk." },
  has_fee: { status: 409, hint: "She already has a fee that counts, so she can book now. Nothing was changed." },
  lead_not_found: { status: 404, hint: "No row in the Leads sheet has this lead id. Nothing was saved." },
  sheet_not_read: { status: 503, hint: "The Leads sheet did not answer. Nothing was saved. Try again in a minute." },
  fee_not_saved: { status: 503, hint: "The records did not answer, so this may not be saved. Refresh the desk and look before you press again." },
};

/** One tap, done. `phoneOf`: her phone from the Leads sheet, "" when she gave none, null when no row has this lead id. */
export async function doFeeTap(
  db: D1Database,
  tap: FeeTap,
  o: { phoneOf: (leadId: string) => Promise<string | null>; now: number },
): Promise<{ ok: true } | { ok: false; error: FeeTapError }> {
  const { now } = o;
  const no = (error: FeeTapError) => ({ ok: false as const, error });
  let phoneKey = "";
  if (tap.action === "waive") {
    try {
      const phone = await o.phoneOf(tap.leadId);
      if (phone === null) return no("lead_not_found");
      phoneKey = await feePhoneKey(phone);
    } catch (err) {
      console.error("[call-fee] Leads not read:", err instanceof Error ? err.message : String(err));
      return no("sheet_not_read");
    }
  }
  try {
    if (tap.action === "ack") return (await ackCard(db, { ...tap, now })) ? { ok: true } : no("not_applied");
    if (tap.action === "waive") {
      const her = { leadId: tap.leadId, phoneKey };
      if (!(await waiveFee(db, { ...her, now }))) return no("has_fee");
      // The late cancel that led to this is answered too.
      for (const c of feeCards(await readFees(db, her), [], now)) if (c.kind === "late_cancel") await ackCard(db, { ...c, now });
      return { ok: true };
    }
    if (!(await actOnFee(db, { orderId: tap.orderId, action: tap.action, now }))) return no("not_applied");
    // He has just given her more time, so "no time picked" is not asked at once.
    if (tap.action === "extend") await ackCard(db, { table: "fee", id: tap.orderId, kind: "paid_no_time", now });
    return { ok: true };
  } catch (err) {
    console.error("[call-fee] tap not saved:", err instanceof Error ? err.message : String(err));
    return no("fee_not_saved");
  }
}
