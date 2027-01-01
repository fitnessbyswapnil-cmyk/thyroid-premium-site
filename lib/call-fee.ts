/**
 * lib/call-fee.ts: PURE. The rules of the call fee (app/lib/pricing.ts
 * CALL_FEE). The rows live in D1 (lib/call-fee-store.ts); nothing here reads a
 * database, a clock or the network.
 *
 * One fee covers one call. A row is:
 *   created    an order made at Cashfree, not paid as far as we know
 *   paid       counts as her fee
 *   waived     the owner lets her book without paying
 *   used       a late cancel spent it
 *   refunded   the owner gave the money back
 *   extra      she paid while another fee of hers still counted
 *
 * "Used" is also worked out from the time: once the call tied to the fee has
 * started, the fee opens nothing more. If the owner missed that call, his tap
 * on the desk frees it again.
 *
 * The fee is never coaching money: nothing here touches Paid, Paid Amount,
 * Paid At, Payment Ref or Status on the Leads sheet.
 */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** How long an unused fee opens the calendar. */
export const FEE_VALID_MS = 30 * DAY_MS;
/** She may cancel up to this long before the call and keep the fee. */
export const FREE_CHANGE_MS = 12 * HOUR_MS;
/** An unpaid order younger than this is used again instead of a new one. */
export const ORDER_REUSE_MS = 15 * MINUTE_MS;
/** Bookings one fee may make: the first, and one more after an early cancel. */
export const BOOKINGS_PER_FEE = 2;

const IST_OFFSET_MS = 330 * MINUTE_MS;

export type FeeStatus = "created" | "paid" | "waived" | "used" | "refunded" | "extra";
export type RefundWhy = "he_cancelled" | "he_missed";
/** Which of her cancels used the fee: one inside the 12 hours, or a second one on the same fee. */
export type UsedWhy = "late_cancel" | "cancelled_again";

/** One row of call_fees, column for column. Times are epoch milliseconds. */
export type FeeRow = {
  order_id: string;
  lead_id: string;
  phone_key: string;
  status: FeeStatus;
  amount: number;
  created_at: number;
  /** Cashfree's payment page for this order, so an unpaid order can be opened again. */
  session_id: string | null;
  /** When Cashfree was last asked about this unpaid order. */
  checked_at: number | null;
  paid_at: number | null;
  valid_until: number | null;
  /** The booking this fee covers now. null while no time is picked. */
  booking_uid: string | null;
  booking_at: number | null;
  /** Bookings made on this fee. One he cancelled or missed is not counted. */
  bookings: number;
  /** Times the present booking was moved. */
  moves: number;
  used_why: UsedWhy | null;
  /** The booking whose Schedule this fee stands for. Set once, never changed. */
  schedule_uid: string | null;
  nudge1_at: number | null;
  nudge2_at: number | null;
  /** When she said that no open time suits her. */
  no_time_at: number | null;
  refund_why: string | null;
  /** Card kinds he has answered since her last booking, comma separated. */
  acked: string;
  updated_at: number;
};

/** What stands behind one booking. "before": made before the fee existed. */
export type BookingKind = "paid" | "waived" | "none" | "before";

/** One row of call_fee_bookings, column for column. */
export type FeeBookingRow = {
  uid: string;
  lead_id: string;
  phone_key: string;
  order_id: string | null;
  kind: BookingKind;
  /** Whether this booking's Schedule event goes to Meta. */
  schedule: "send" | "no";
  start_ms: number;
  /** "missed": he missed or could not hold this call, and said so. */
  status: "booked" | "moved" | "cancelled" | "missed";
  acked: string;
  at: number;
  updated_at: number;
};

// ── Order ids ────────────────────────────────────────────────────────────────

/** Cashfree's limit on an order id. */
const ORDER_ID_MAX = 45;
const FEE_ORDER = /^fee_([A-Za-z0-9_-]{6,64})_(\d{13})$/;

/** `fee_<leadId>_<ms>`, or null when her lead id does not fit in an order id. */
export function feeOrderId(leadId: string, now: number): string | null {
  const id = `fee_${leadId}_${now}`;
  return id.length <= ORDER_ID_MAX && FEE_ORDER.test(id) ? id : null;
}

/** Her lead id and the time from a call-fee order id. null for every other id. */
export function parseFeeOrderId(orderId: string | null | undefined): { leadId: string; at: number } | null {
  const m = FEE_ORDER.exec(String(orderId ?? ""));
  return m ? { leadId: m[1], at: Number(m[2]) } : null;
}

export const isFeeOrderId = (orderId: string | null | undefined): boolean => parseFeeOrderId(orderId) !== null;

// ── Where she stands ─────────────────────────────────────────────────────────

export type NoFeeWhy = "call_time" | UsedWhy | null;

export type FeePosition =
  /** The fee opens the calendar. */
  | { kind: "open"; fee: FeeRow }
  /** She has a call ahead on this fee. */
  | { kind: "booked"; fee: FeeRow }
  /** Paid, never used, older than 30 days: he extends or refunds it. */
  | { kind: "expired"; fee: FeeRow }
  /** Nothing opens the calendar. `why` says how her last fee ended, if she had one. */
  | { kind: "none"; why: NoFeeWhy };

const counts = (f: FeeRow) => f.status === "paid" || f.status === "waived";

/** What her fees say now, out of every row found for her. */
export function feePosition(fees: readonly FeeRow[], now: number): FeePosition {
  const live = fees.filter(counts);
  const booked = live.find((f) => f.booking_uid && f.booking_at !== null && f.booking_at > now);
  if (booked) return { kind: "booked", fee: booked };
  const unbooked = live.filter((f) => !f.booking_uid);
  const open = unbooked.find((f) => (f.valid_until ?? 0) > now);
  if (open) return { kind: "open", fee: open };
  if (unbooked.length) return { kind: "expired", fee: unbooked[0] };
  const last = [...fees]
    .filter((f) => counts(f) || f.status === "used")
    .sort((a, b) => b.updated_at - a.updated_at)[0];
  if (!last) return { kind: "none", why: null };
  return { kind: "none", why: last.status === "used" ? (last.used_why ?? "late_cancel") : "call_time" };
}

/** Who cancelled, as Cal.com or his desk told us. */
export type CancelledBy = "her" | "him" | "unknown";
export type CancelEffect = "keep" | "keep_and_offer_refund" | "used";

/** What a cancelled call does to its fee. An unknown canceller is read as her. */
export function cancelEffect(fee: FeeRow, by: CancelledBy, now: number): CancelEffect {
  if (by === "him") return fee.status === "paid" ? "keep_and_offer_refund" : "keep";
  return usedWhy(fee, now) === "cancelled_again" && fee.bookings < BOOKINGS_PER_FEE ? "keep" : "used";
}

/** Why a cancel at `now` uses the fee, when it does. */
export function usedWhy(fee: Pick<FeeRow, "booking_at">, now: number): UsedWhy {
  return fee.booking_at !== null && fee.booking_at - now >= FREE_CHANGE_MS ? "cancelled_again" : "late_cancel";
}

// ── Messages ─────────────────────────────────────────────────────────────────

/** 10 in the morning in India on the day after `t`. */
export function nextMorningAt10(t: number): number {
  const day = Math.floor((t + IST_OFFSET_MS) / DAY_MS);
  return (day + 1) * DAY_MS + 10 * HOUR_MS - IST_OFFSET_MS;
}

/** 9 in the evening to 9 in the morning, India time. */
function isNight(t: number): boolean {
  const hour = Math.floor((((t + IST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS / HOUR_MS);
  return hour < 9 || hour >= 21;
}

const FIRST_MESSAGE_MS = 10 * MINUTE_MS;
/** A message older than this is not sent any more. */
const MESSAGE_WINDOW_MS = DAY_MS;
/** A payment that took longer than this is one she is no longer waiting for. */
const STUCK_MS = 30 * MINUTE_MS;

/** Paid, no time picked yet, and she has not told him that no time suits. */
const waitingForTime = (f: FeeRow, now: number): f is FeeRow & { paid_at: number } =>
  f.status === "paid" && f.paid_at !== null && !f.booking_uid && f.bookings === 0 && f.no_time_at === null &&
  f.refund_why === null && (f.valid_until ?? 0) > now;

export type FeeMessage = { stage: 1 | 2; fee: FeeRow };

/** The "you have not picked a time" messages that are due now. */
export function feeMessagesDue(fees: readonly FeeRow[], now: number): FeeMessage[] {
  const out: FeeMessage[] = [];
  for (const fee of fees) {
    if (!waitingForTime(fee, now)) continue;
    if (fee.nudge1_at === null) {
      const due = fee.paid_at + FIRST_MESSAGE_MS;
      const stuckAtNight = fee.paid_at - fee.created_at > STUCK_MS && isNight(now);
      if (now >= due && now < due + MESSAGE_WINDOW_MS && !stuckAtNight) out.push({ stage: 1, fee });
    } else if (fee.nudge2_at === null) {
      const due = nextMorningAt10(fee.paid_at);
      if (now >= due && now < due + MESSAGE_WINDOW_MS) out.push({ stage: 2, fee });
    }
  }
  return out;
}

// ── Desk cards ───────────────────────────────────────────────────────────────

export const FEE_CARD_KINDS = [
  "booking_unsure", "paid_twice", "no_time_suits", "refund_offer", "expired", "paid_no_time", "late_cancel", "moved_twice", "fee_not_paid",
] as const;
export type FeeCardKind = (typeof FEE_CARD_KINDS)[number];

export type FeeCard = {
  kind: FeeCardKind;
  /** Which table `id` is a key of. */
  table: "fee" | "booking";
  id: string;
  leadId: string;
  phoneKey: string;
  /** When this began to need him. */
  at: number;
};

/** A late cancel stays on the desk this long, in case he wants to waive the fee. */
const LATE_CANCEL_CARD_MS = 7 * DAY_MS;

const answered = (acked: string, kind: FeeCardKind) => acked.split(",").includes(kind);

/** `unsureSince`: when Cal.com was asked for the time she paid for, while nobody knows that it was booked. */
function feeCardKind(f: FeeRow, now: number, unsureSince?: number): { kind: FeeCardKind; at: number } | null {
  if (f.status === "extra") return { kind: "paid_twice", at: f.paid_at ?? f.updated_at };
  if (f.status === "used") {
    return now - f.updated_at < LATE_CANCEL_CARD_MS
      ? { kind: "late_cancel", at: f.updated_at }
      : null;
  }
  if (!counts(f)) return null;
  if (!f.booking_uid && unsureSince !== undefined && !answered(f.acked, "booking_unsure")) return { kind: "booking_unsure", at: unsureSince };
  if (f.booking_uid) {
    return f.moves >= 2 && f.booking_at !== null && f.booking_at > now ? { kind: "moved_twice", at: f.updated_at } : null;
  }
  // Answered with "keep it" or "I added a time", these two give way to the 30-day card.
  if (f.refund_why && f.status === "paid" && !answered(f.acked, "refund_offer")) return { kind: "refund_offer", at: f.updated_at };
  if (f.no_time_at !== null && !answered(f.acked, "no_time_suits")) return { kind: "no_time_suits", at: f.no_time_at };
  if ((f.valid_until ?? 0) <= now) return { kind: "expired", at: f.valid_until ?? f.updated_at };
  if (waitingForTime(f, now)) {
    const told = f.nudge2_at !== null;
    const notTold = f.nudge1_at === null && now >= f.paid_at + 30 * MINUTE_MS;
    const nextDay = now >= nextMorningAt10(f.paid_at) + HOUR_MS;
    if (told || notTold || nextDay) return { kind: "paid_no_time", at: f.paid_at };
  }
  return null;
}

/** What needs him, oldest first: at most one card for each fee and each booking. */
export function feeCards(
  fees: readonly FeeRow[],
  bookings: readonly FeeBookingRow[],
  now: number,
  /** By order id: the times she paid for whose booking is not known (lib/call-pick.ts unsurePicks). */
  unsure: ReadonlyMap<string, { askedAt: number }> = new Map(),
): FeeCard[] {
  const out: FeeCard[] = [];
  for (const f of fees) {
    const c = feeCardKind(f, now, unsure.get(f.order_id)?.askedAt);
    if (c && !answered(f.acked, c.kind)) {
      out.push({ ...c, table: "fee", id: f.order_id, leadId: f.lead_id, phoneKey: f.phone_key });
    }
  }
  for (const b of bookings) {
    if (b.kind !== "none" || b.status !== "booked" || b.start_ms <= now || answered(b.acked, "fee_not_paid")) continue;
    out.push({ kind: "fee_not_paid", at: b.at, table: "booking", id: b.uid, leadId: b.lead_id, phoneKey: b.phone_key });
  }
  return out.sort((a, b) => a.at - b.at);
}
