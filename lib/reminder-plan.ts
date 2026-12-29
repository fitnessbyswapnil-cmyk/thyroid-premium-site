/**
 * lib/reminder-plan.ts — PURE decision logic for the payment_reminder nudge.
 *
 * The funnel's largest leak is not failed payments, it is women who finish the
 * quiz, see their Thyroid Score, tap through to Cashfree and then close the
 * tab. Roughly two thirds of leads end there and, until now, heard nothing.
 * payment_reminder was approved by Meta months ago and had no caller.
 *
 * Everything here is pure so the rules can be tested without touching Google
 * Sheets or spending a WhatsApp conversation. The route does IO; this decides.
 *
 * The rules, and why each one exists:
 *
 *   MIN AGE   She must be given a genuine chance to pay. Nudging someone who is
 *             mid-checkout is worse than not nudging at all — it reads as
 *             pushy and can make her abandon a payment she was completing.
 *             5 minutes comfortably clears a normal UPI/card completion
 *             (typically 1-2 minutes) while still reaching her within minutes
 *             of actually abandoning, not hours.
 *   MAX AGE   A reminder about a decision from last week is spam, and Meta
 *             prices every template send. The window closes.
 *   ONCE      A "Reminder Sent" stamp in her row, scoped to THAT row — Sheets
 *             is the memory; the cron is stateless and may run twice on a
 *             retry. A stamp on one row no longer blocks a different row for
 *             the same phone (owner decision, 2026-08-18): a genuine retake
 *             is a fresh signal and earns its own reminder. Rows from the
 *             same batch still collapse to one send (see claimedPhones).
 *   PAID      Still permanent and cross-row, unlike ONCE above — a phone that
 *             paid on any row is settled everywhere, forever. Never a timing
 *             question.
 *   CAP       A bounded number per run. If a rule is ever wrong, the blast
 *             radius is one batch, not the whole list.
 */
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { isMoneyGated, offersBooking } from "./decode-gate.ts";
import { RESUME_BASE } from "./draft-message.ts";
import type { FlowClaim, FlowState } from "./wa-flow-state.ts";
import { istDayKey } from "./ist-day.ts";

export type ReminderCandidate = {
  /** 1-based sheet row, ready for an A1 range. */
  rowNumber: number;
  name: string;
  phone: string;
  ageMinutes: number;
  /** Quiz leadId, so the message can link her straight back to her own page
   *  (/complete-payment?leadId=... for planReminders, her result page for
   *  planFreeBookingNudges) instead of the quiz intro. planBroadcast and
   *  planBookingNudges leave it "". */
  leadId?: string;
};

export type ReminderSkips = {
  paid: number;
  /** She is on the calendar. See the booking gate in planReminders. */
  booked: number;
  alreadyReminded: number;
  tooNew: number;
  tooOld: number;
  noPhone: number;
  unparseableTime: number;
  /** Another row carries the same phone number and was paid, already reminded,
   *  or already picked in this batch. One woman, one message. */
  duplicatePhone: number;
  overCap: number;
};

export type ReminderPlan = {
  candidates: ReminderCandidate[];
  skipped: ReminderSkips;
  scanned: number;
};

export type ReminderColumns = {
  timestamp: number;
  name: number;
  phone: number;
  paid: number;
  reminderSent: number;
  /** Column B — "Lead ID", written by the quiz on create. -1 reads as "". */
  leadId: number;
  /** "Paid At" — when a payment landed. Optional; -1/absent falls back to the
   *  paid row's own created time, and an unreadable stamp settles forever,
   *  which is exactly the behaviour this column replaced. */
  paidAt?: number;
  /** Column E — "Email". Only used to match Cal.com's booking state, which is
   *  keyed by email and has no phone in it. -1/absent disables that match and
   *  leaves the sheet columns below as the only evidence. */
  email?: number;
  /** Column S — "Booking Status", and column T — "Session Date". Both written
   *  by /api/cal-webhook (lib/booking-state.ts), and EITHER counts: older
   *  rows have booked women with only one of the two stamped (see
   *  BookingNudgeColumns, which reads them the same way for the same reason). */
  bookingStatus?: number;
  sessionDate?: number;
};

// One minute. Five put the nudge inside the window where Meta caps a second
// marketing template to the same person, so it never arrived at all — the
// welcome message lands two seconds after the quiz. checkout_pending_v2 is
// UTILITY and uncapped, so it can go out immediately.
export const DEFAULT_MIN_AGE_MINUTES = 1;
export const DEFAULT_MAX_AGE_HOURS = 24;
export const DEFAULT_LIMIT = 25;

const cell = (row: string[], i: number): string =>
  i < 0 ? "" : String(row?.[i] ?? "").trim();

/**
 * Identity key for a person. The same woman appears as 9876543210,
 * 919876543210, +91 98765 43210 and "9876543210.0" depending on which part of
 * the funnel wrote the row, so compare the last ten digits and nothing else.
 * Returns "" when there aren't ten digits to compare.
 */
export function phoneKey(raw: string): string {
  const d = String(raw ?? "").replace(/\.0$/, "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
}

/**
 * Sheets is not disciplined about time. The funnel writes an ISO string, but a
 * USER_ENTERED write can be coerced into a date serial, and a human editing the
 * sheet leaves a locale string behind. Parse all three rather than silently
 * treating a whole column as unreadable — an unparsed timestamp means a lead
 * never gets nudged, which is the exact failure this job exists to fix.
 */
export function parseSheetTime(raw: string): number | null {
  const v = String(raw ?? "").trim();
  if (!v) return null;

  // Google Sheets date serial: days since 1899-12-30. Bare integers below that
  // range are far more likely to be junk than a date, so require a plausible
  // window (roughly 1990 → 2100).
  if (/^\d+(\.\d+)?$/.test(v)) {
    const serial = Number(v);
    if (serial > 32000 && serial < 74000) {
      return Date.UTC(1899, 11, 30) + serial * 86400000;
    }
    return null;
  }

  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

/** "Priya Sharma" → "Priya". Templates take one variable and a full name in a
 *  greeting reads like a mail merge, which is what we are trying not to be. */
export function firstNameOf(fullName: string): string {
  return String(fullName ?? "").trim().split(/\s+/)[0] || "there";
}

/**
 * Does this row show she is already on the calendar?
 *
 * TWO SOURCES, DELIBERATELY, and Cal.com is the one that matters.
 * `whatsapp-automation-session-2026-08.md` §4 records that bookings are NOT
 * reliably reaching the Leads sheet — Cal.com produces 3-4 bookings a day and
 * the sheet showed one, because the Make scenario drops most write-backs. §2
 * says it plainly: trust Cal.com for booking counts, not the sheet. A gate that
 * read only the sheet would therefore miss most real bookings, which for this
 * particular job means asking a woman who is already booked to pay for a
 * checkout she never abandoned.
 *
 * `bookedEmails` is Cal.com's set of people with a booking that is still ahead
 * of them (CalState.active — the "upcoming" page, and collect() drops anything
 * already in the past). Scoping it to upcoming bookings is what keeps this from
 * re-introducing the bug the paid-settle logic was rewritten to fix: a woman who
 * had a call in July and abandons a fresh checkout in September is reachable
 * again, because that July booking is no longer upcoming.
 *
 * The sheet columns are the fallback for when Cal.com is unreachable or the key
 * is unset, and they are read PER ROW rather than across her rows, for the same
 * reason — a stale booking on an old row must not silence a genuine new
 * checkout forever.
 */
function hasBookingEvidence(
  row: string[],
  cols: ReminderColumns,
  bookedEmails?: Set<string>,
): boolean {
  if (bookedEmails?.size) {
    const email = cell(row, cols.email ?? -1).toLowerCase();
    if (email && bookedEmails.has(email)) return true;
  }
  return (
    !!cell(row, cols.bookingStatus ?? -1) || !!cell(row, cols.sessionDate ?? -1)
  );
}

/**
 * Decide who gets a payment_reminder right now.
 *
 * @param rows data rows only, header excluded. rows[0] is sheet row 2.
 */
export function planReminders(opts: {
  rows: string[][];
  cols: ReminderColumns;
  now: number;
  minAgeMinutes?: number;
  maxAgeHours?: number;
  limit?: number;
  /** Lowercased emails with a booking still ahead of them, from Cal.com. The
   *  route fetches it; this stays pure. Omitted or empty falls back to the
   *  sheet columns alone. See hasBookingEvidence. */
  bookedEmails?: Set<string>;
}): ReminderPlan {
  const {
    rows,
    cols,
    now,
    minAgeMinutes = DEFAULT_MIN_AGE_MINUTES,
    maxAgeHours = DEFAULT_MAX_AGE_HOURS,
    limit = DEFAULT_LIMIT,
    bookedEmails,
  } = opts;

  const skipped: ReminderSkips = {
    paid: 0,
    booked: 0,
    alreadyReminded: 0,
    tooNew: 0,
    tooOld: 0,
    noPhone: 0,
    unparseableTime: 0,
    duplicatePhone: 0,
    overCap: 0,
  };

  // One woman can occupy several rows — she retook the quiz, or the funnel
  // wrote a partial row first. PAID is a permanent, cross-row fact: if any
  // row shows she paid, every row for that phone is settled forever — asking
  // a payer to pay again is simply wrong, whenever it happens.
  //
  // REMINDED is deliberately NOT cross-row anymore (owner decision,
  // 2026-08-18): a genuine retake — she submits the quiz again, even minutes
  // after the first attempt — is a fresh signal of real intent and earns its
  // own reminder cycle, not a permanent "already handled" block just because
  // an older, unrelated row for the same phone was reminded once before.
  // Rows from the SAME batch still collapse to one send via claimedPhones
  // below, so a literal double-submit in one sitting still isn't double
  // messaged — only reminders from genuinely separate cron runs are exempt
  // from blocking each other now.
  // A payment settles the attempts she had made UP TO THAT MOMENT — not every
  // attempt she will ever make. Keyed as a Set this was time-blind, so one
  // payment disqualified that phone forever: the owner could not receive a test
  // reminder on a number he had once paid with, and a woman who bought a session
  // in July and abandoned a fresh checkout in September was unreachable for good.
  // Keep the latest settle per phone, so a second payment re-settles her.
  const settledAt = new Map<string, number>();
  for (const r of rows) {
    const p = phoneKey(cell(r ?? [], cols.phone));
    if (!p) continue;
    if (cell(r ?? [], cols.paid).toUpperCase() !== "Y") continue;
    const when =
      parseSheetTime(cell(r ?? [], cols.paidAt ?? -1)) ??
      parseSheetTime(cell(r ?? [], cols.timestamp)) ??
      Number.POSITIVE_INFINITY;
    settledAt.set(p, Math.max(settledAt.get(p) ?? Number.NEGATIVE_INFINITY, when));
  }

  // Phones picked so far in this run, so three rows for one woman yield one
  // message rather than three.
  const claimedPhones = new Set<string>();

  const eligible: ReminderCandidate[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const rowNumber = i + 2; // +1 for 0-index, +1 for the header row

    // Paid wins over everything. Checked first so a paying customer can never
    // be nudged for money she has already sent, whatever else the row says.
    if (cell(row, cols.paid).toUpperCase() === "Y") {
      skipped.paid++;
      continue;
    }
    // Booked wins for the same reason paid does, and it is checked here rather
    // than later so it cannot be reached by any other rule. Today this is a
    // no-op safety net, because paying is the only way to reach the calendar,
    // so anyone booked is already paid. It stops being a no-op the moment the
    // consultation is free: every free booking is then a row with Paid != Y and
    // a fresh timestamp, which matches every remaining rule, and the message
    // this job sends asks her for money she does not owe.
    if (hasBookingEvidence(row, cols, bookedEmails)) {
      skipped.booked++;
      continue;
    }
    if (cell(row, cols.reminderSent)) {
      skipped.alreadyReminded++;
      continue;
    }

    const phone = cell(row, cols.phone).replace(/\.0$/, "").replace(/\D/g, "");
    if (phone.length < 10) {
      skipped.noPhone++;
      continue;
    }

    const created = parseSheetTime(cell(row, cols.timestamp));
    if (created === null) {
      skipped.unparseableTime++;
      continue;
    }

    // She may be settled on a different row than this one — but a payment only
    // settles what came before it. A checkout abandoned AFTER she paid for an
    // earlier session is new, unpaid intent and earns its nudge. Equal stamps
    // still count as settled, so a payment recorded in the same minute as the
    // row it belongs to can never nudge her.
    const settled = settledAt.get(phoneKey(phone));
    if (settled !== undefined && settled >= created) {
      skipped.duplicatePhone++;
      continue;
    }

    const ageMinutes = (now - created) / 60000;
    if (ageMinutes < minAgeMinutes) {
      skipped.tooNew++;
      continue;
    }
    if (ageMinutes > maxAgeHours * 60) {
      skipped.tooOld++;
      continue;
    }

    eligible.push({
      rowNumber,
      name: cell(row, cols.name),
      phone,
      ageMinutes: Math.round(ageMinutes),
      leadId: cell(row, cols.leadId),
    });
  }

  // Oldest first: her window is closing soonest, so if the cap bites she is the
  // one who still gets reached.
  eligible.sort((a, b) => b.ageMinutes - a.ageMinutes);

  // Collapse her remaining rows AFTER the sort, so the row we keep is her
  // oldest one — the closest to falling out of the window.
  const unique: ReminderCandidate[] = [];
  for (const c of eligible) {
    const key = phoneKey(c.phone);
    if (claimedPhones.has(key)) {
      skipped.duplicatePhone++;
      continue;
    }
    claimedPhones.add(key);
    unique.push(c);
  }

  const candidates = unique.slice(0, limit);
  skipped.overCap = unique.length - candidates.length;

  return { candidates, skipped, scanned: rows.length };
}

// ── One-off template broadcast: unpaid, unbooked, recent ─────────────────────
//
// For campaign-style sends (e.g. the Rashmi blocker-video message): every lead
// who has NOT paid and has NO booking, created within the window, once per
// template ever. The stamp column is per-template, so a new template name is a
// new campaign with its own once-only guarantee.

export type BroadcastColumns = {
  timestamp: number;
  name: number;
  phone: number;
  paid: number;
  bookingStatus: number;
  sessionDate: number;
  /** Per-template stamp column; -1 when it doesn't exist yet. */
  stamp: number;
};

export type BroadcastSkips = {
  paid: number;
  booked: number;
  alreadySent: number;
  /** Younger than minAgeHours — used to hold back leads messaged very recently. */
  tooNew: number;
  tooOld: number;
  noPhone: number;
  unparseableTime: number;
  duplicatePhone: number;
  overCap: number;
};

export type BroadcastPlan = {
  candidates: ReminderCandidate[];
  skipped: BroadcastSkips;
  scanned: number;
};

export const BROADCAST_MAX_AGE_DAYS = 7;
export const BROADCAST_LIMIT = 50;

export function planBroadcast(opts: {
  rows: string[][];
  cols: BroadcastColumns;
  now: number;
  /** Hold back leads younger than this — e.g. 24 to skip anyone messaged today
   *  by the daily cron, so one woman never gets two templates in one day. */
  minAgeHours?: number;
  maxAgeDays?: number;
  limit?: number;
}): BroadcastPlan {
  const {
    rows,
    cols,
    now,
    minAgeHours = 0,
    maxAgeDays = BROADCAST_MAX_AGE_DAYS,
    limit = BROADCAST_LIMIT,
  } = opts;

  const skipped: BroadcastSkips = {
    paid: 0,
    booked: 0,
    alreadySent: 0,
    tooNew: 0,
    tooOld: 0,
    noPhone: 0,
    unparseableTime: 0,
    duplicatePhone: 0,
    overCap: 0,
  };

  const bookedEvidence = (r: string[]): boolean =>
    !!cell(r, cols.bookingStatus) || !!cell(r, cols.sessionDate);

  // A phone settled on ANY row — paid, booked, or already sent this template —
  // disqualifies all of that woman's rows.
  const settledPhones = new Set<string>();
  for (const r of rows) {
    const p = phoneKey(cell(r ?? [], cols.phone));
    if (!p) continue;
    const isPaid = cell(r ?? [], cols.paid).toUpperCase() === "Y";
    if (isPaid || bookedEvidence(r ?? []) || !!cell(r ?? [], cols.stamp)) settledPhones.add(p);
  }

  const claimedPhones = new Set<string>();
  const eligible: ReminderCandidate[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const rowNumber = i + 2;

    if (cell(row, cols.paid).toUpperCase() === "Y") {
      skipped.paid++;
      continue;
    }
    if (bookedEvidence(row)) {
      skipped.booked++;
      continue;
    }
    if (cell(row, cols.stamp)) {
      skipped.alreadySent++;
      continue;
    }

    const phone = cell(row, cols.phone).replace(/\.0$/, "").replace(/\D/g, "");
    if (phone.length < 10) {
      skipped.noPhone++;
      continue;
    }
    if (settledPhones.has(phoneKey(phone))) {
      skipped.duplicatePhone++;
      continue;
    }

    const created = parseSheetTime(cell(row, cols.timestamp));
    if (created === null) {
      skipped.unparseableTime++;
      continue;
    }
    const ageMinutes = (now - created) / 60000;
    if (ageMinutes < minAgeHours * 60) {
      skipped.tooNew++;
      continue;
    }
    if (ageMinutes > maxAgeDays * 24 * 60) {
      skipped.tooOld++;
      continue;
    }

    eligible.push({ rowNumber, name: cell(row, cols.name), phone, ageMinutes: Math.round(ageMinutes) });
  }

  // Newest first — the freshest lead is the most likely to convert.
  eligible.sort((a, b) => a.ageMinutes - b.ageMinutes);

  const unique: ReminderCandidate[] = [];
  for (const c of eligible) {
    const key = phoneKey(c.phone);
    if (claimedPhones.has(key)) {
      skipped.duplicatePhone++;
      continue;
    }
    claimedPhones.add(key);
    unique.push(c);
  }

  const candidates = unique.slice(0, limit);
  skipped.overCap = unique.length - candidates.length;

  return { candidates, skipped, scanned: rows.length };
}

// ── Booking nudge: paid but never picked a slot ──────────────────────────────
//
// The funnel's SECOND leak, downstream of the first: she paid ₹299 and never
// booked her call. booking_confirmation fires once at the moment of payment —
// if she misses that single message, nothing ever speaks to her again, and the
// money is spent with no consultation behind it. Two of every three payers were
// ending here. This planner gives each paid-unbooked woman exactly one more
// booking_confirmation (UTILITY template, booking button included), the day
// after she paid.
//
// Rules mirror planReminders where the reasons carry over; where they differ:
//
//   MIN AGE  measured from Paid At, not lead creation — she got the instant
//            confirmation at payment; the nudge waits ~20h so it reads as a
//            courteous follow-up, not a duplicate.
//   MAX AGE  7 days. Beyond that a template nudge is stale — she belongs to
//            personal outreach, not automation.
//   BOOKED   any row of hers with a Booking Status disqualifies all her rows —
//            /api/cal-webhook writes that column on booking.

export type BookingNudgeColumns = {
  name: number;
  phone: number;
  paid: number;
  /** "Paid At" ISO stamp written by the payment webhook. */
  paidAt: number;
  /** Column S — "Booked"/"Cancelled", written by /api/cal-webhook. */
  bookingStatus: number;
  /** Column T — "Session Date". Older rows (Make, then /api/booking) carry only
   *  one of the two booking columns, and live data shows booked women with an
   *  empty Booking Status. EITHER column counts as "she booked" — nudging a
   *  woman who already sat her consultation is the worst message this job can
   *  send. */
  sessionDate: number;
  nudgeSent: number;
};

export type BookingNudgeSkips = {
  notPaid: number;
  alreadyBooked: number;
  alreadyNudged: number;
  tooNew: number;
  tooOld: number;
  noPhone: number;
  unparseableTime: number;
  duplicatePhone: number;
  overCap: number;
};

export type BookingNudgePlan = {
  candidates: ReminderCandidate[];
  skipped: BookingNudgeSkips;
  scanned: number;
};

// Stage 1 fires ONE HOUR after payment, not 20. She paid because she was
// ready in that moment; by the next morning that moment has passed. 15 of the
// funnel's payers booked only 4 calls, and a nudge that arrives a day late is
// the single most expensive thing in the funnel — the money is already
// collected and the ₹20k conversation never happens without the call.
export const BOOKING_NUDGE_MIN_AGE_HOURS = 1;
export const BOOKING_NUDGE_STAGE1_MAX_DAYS = 1;

// Stage 2, three days later, for anyone stage 1 did not move. Separate stamp
// column, so it can never re-send stage 1's message.
export const BOOKING_NUDGE_STAGE2_MIN_HOURS = 72;
export const BOOKING_NUDGE_MAX_AGE_DAYS = 7;
export const BOOKING_NUDGE_LIMIT = 15;

// Second payment reminder, a day after the first. Different angle, not a
// repeat: touch one says the slot is open, touch two answers the actual
// objection with the refund guarantee.
export const REMINDER2_MIN_AGE_MINUTES = 24 * 60;
export const REMINDER2_MAX_AGE_HOURS = 72;

export function planBookingNudges(opts: {
  rows: string[][];
  cols: BookingNudgeColumns;
  now: number;
  minAgeHours?: number;
  maxAgeDays?: number;
  limit?: number;
}): BookingNudgePlan {
  const {
    rows,
    cols,
    now,
    minAgeHours = BOOKING_NUDGE_MIN_AGE_HOURS,
    maxAgeDays = BOOKING_NUDGE_MAX_AGE_DAYS,
    limit = BOOKING_NUDGE_LIMIT,
  } = opts;

  const skipped: BookingNudgeSkips = {
    notPaid: 0,
    alreadyBooked: 0,
    alreadyNudged: 0,
    tooNew: 0,
    tooOld: 0,
    noPhone: 0,
    unparseableTime: 0,
    duplicatePhone: 0,
    overCap: 0,
  };

  // Same one-woman-many-rows reality as planReminders: her booking or an
  // earlier nudge may live on a different row than her payment. A phone that
  // is booked or nudged ANYWHERE settles every row it appears on.
  const bookedEvidence = (r: string[]): boolean =>
    !!cell(r, cols.bookingStatus) || !!cell(r, cols.sessionDate);

  const settledPhones = new Set<string>();
  for (const r of rows) {
    const p = phoneKey(cell(r ?? [], cols.phone));
    if (!p) continue;
    const nudged = !!cell(r ?? [], cols.nudgeSent);
    if (bookedEvidence(r ?? []) || nudged) settledPhones.add(p);
  }

  const claimedPhones = new Set<string>();
  const eligible: ReminderCandidate[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const rowNumber = i + 2;

    if (cell(row, cols.paid).toUpperCase() !== "Y") {
      skipped.notPaid++;
      continue;
    }
    // Any booking state — Booked, Cancelled, a session date, rescheduled
    // prose — means the booking pipeline already owns her; a "pick your slot"
    // nudge would be wrong for every one of those states.
    if (bookedEvidence(row)) {
      skipped.alreadyBooked++;
      continue;
    }
    if (cell(row, cols.nudgeSent)) {
      skipped.alreadyNudged++;
      continue;
    }

    const phone = cell(row, cols.phone).replace(/\.0$/, "").replace(/\D/g, "");
    if (phone.length < 10) {
      skipped.noPhone++;
      continue;
    }
    if (settledPhones.has(phoneKey(phone))) {
      skipped.duplicatePhone++;
      continue;
    }

    const paidAt = parseSheetTime(cell(row, cols.paidAt));
    if (paidAt === null) {
      skipped.unparseableTime++;
      continue;
    }

    const ageMinutes = (now - paidAt) / 60000;
    if (ageMinutes < minAgeHours * 60) {
      skipped.tooNew++;
      continue;
    }
    if (ageMinutes > maxAgeDays * 24 * 60) {
      skipped.tooOld++;
      continue;
    }

    eligible.push({ rowNumber, name: cell(row, cols.name), phone, ageMinutes: Math.round(ageMinutes) });
  }

  // Newest payment first — the opposite of planReminders. A booking nudge
  // converts best while the payment is still fresh in her mind; the 7-day
  // max-age already protects the tail.
  eligible.sort((a, b) => a.ageMinutes - b.ageMinutes);

  const unique: ReminderCandidate[] = [];
  for (const c of eligible) {
    const key = phoneKey(c.phone);
    if (claimedPhones.has(key)) {
      skipped.duplicatePhone++;
      continue;
    }
    claimedPhones.add(key);
    unique.push(c);
  }

  const candidates = unique.slice(0, limit);
  skipped.overCap = unique.length - candidates.length;

  return { candidates, skipped, scanned: rows.length };
}

// ── Booking nudges: quiz done, slot never picked ────────────────────────────
//
// For the funnel's LARGEST group — she answered the quiz, saw her score, and
// never picked a slot — who otherwise hear from us exactly once, in the
// welcome message. Two messages at most, and both name the price of the call.
//
// It is deliberately a different shape from planBookingNudges: the anchor is
// her quiz Timestamp, not a payment.
//
// One thing it does NOT do: nudge a woman who has paid. Paid = Y on the sheet
// is skipped here and surfaced in the dry run instead. A woman with a call fee
// (lib/call-fee-store) is taken out by withoutFeePayers below: the fee is not
// on the sheet.

export type FreeBookingNudgeColumns = {
  name: number;
  phone: number;
  /** "Timestamp" — when she finished the quiz. Her age anchor. */
  createdAt: number;
  /** Paid women are handled by hand; see the note above. */
  paid: number;
  /** Column S — "Booked"/"Cancelled", written by /api/cal-webhook. */
  bookingStatus: number;
  /** Column T — "Session Date". Live data shows booked women with an empty
   *  Booking Status, so EITHER column counts as "she booked". Nudging a woman
   *  who already has a call in the diary is the worst message this job can
   *  send, so the test for it is deliberately generous. */
  sessionDate: number;
  /** "Email". Blank for most free-funnel leads — the /decode gate asks only
   *  for name and phone — but present the moment she books, which is exactly
   *  when it is needed to match her against Cal.com. */
  email: number;
  /** Per-stage stamp, so stage 1 and stage 2 can never suppress each other. */
  nudgeSent: number;
  /** "Gate Outcome", written by the /decode quiz. -1 or absent means no row
   *  is treated as gated, which is also how a row from before the column
   *  existed reads. See the gate in planFreeBookingNudges, which no stage can
   *  turn off. */
  gateOutcome?: number;
  /** "Lead ID". Both nudges open her own result page, which needs it. */
  leadId?: number;
  /** Stage 2 only: when the stage 1 nudge went ("Free Booking Nudge At"). */
  priorNudgeAt?: number;
};

export type FreeBookingNudgeSkips = {
  /** Includes a phone match against Cal.com (FreeNudgeCalGate.bookedPhones). */
  alreadyBooked: number;
  alreadyNudged: number;
  paid: number;
  /** Stamped nurture_timing ("not now"), on this row or on her latest quiz.
   *  Never nudged, by any stage. */
  nurtureTiming: number;
  /** Stamped nurture_money ("Not right now" to the budget question), on this
   *  row or on her latest quiz. Never nudged, by any stage. */
  nurtureMoney: number;
  tooNew: number;
  tooOld: number;
  noPhone: number;
  unparseableTime: number;
  duplicatePhone: number;
  overCap: number;
  /** Due, but her row has no usable lead id (`isLeadId`), so there is no page
   *  to send her to. */
  noLeadId: number;
  /** Due, but the first nudge went to her under FREE_NUDGE_GAP_HOURS ago. She
   *  is due again once that has passed. */
  tooSoonAfterFirst: number;
  /** Would have been nudged, but Cal.com could not be read in full this run,
   *  so nobody was. See FreeNudgeCalGate. */
  calUnavailable: number;
};

export type FreeBookingNudgePlan = {
  candidates: ReminderCandidate[];
  skipped: FreeBookingNudgeSkips;
  scanned: number;
};

// Stage 1 waits until the next day, NOT an hour. She has just been sent
// welcome_lead_score with a booking button on it; a second message an hour
// later is nagging, not helping. Twenty hours puts it in the next morning for
// a woman who took the quiz in the evening, which is when most of them do.
export const FREE_NUDGE_STAGE1_MIN_HOURS = 20;
export const FREE_NUDGE_STAGE1_MAX_DAYS = 3;

// Stage 2 answers the objection rather than repeating the offer, so it is
// worth sending to someone stage 1 did not move. Its window starts where
// stage 1's ends, and it waits FREE_NUDGE_GAP_HOURS after a stage 1 that went
// late, so the two never reach her on the same day.
export const FREE_NUDGE_STAGE2_MIN_HOURS = FREE_NUDGE_STAGE1_MAX_DAYS * 24;
export const FREE_NUDGE_MAX_AGE_DAYS = 10;
export const FREE_NUDGE_GAP_HOURS = 24;
export const FREE_NUDGE_LIMIT = 25;

// Who the stages are for: women the page offered the booking to
// (offersBooking, lib/decode-gate.ts). A woman who answered "Not right now" to
// the budget question or "Just exploring for now" to the timing one saw no
// booking, so she gets neither stage. "In a month or two" sees the booking
// and gets both; a row whose Gate Outcome cell says nurture_timing from
// before that change stays shut.
// That is not a stage rule: the planner skips her whatever the window, so no
// stage, present or future, can reach her by setting a flag.
//
// The cron spreads these into planFreeBookingNudges, and the tests run the
// same objects, so the windows cannot drift apart.
export type FreeNudgeStageRules = {
  minAgeHours: number;
  maxAgeDays: number;
};

/** call_nudge_day1_v1, the next morning. */
export const FREE_NUDGE_STAGE1: FreeNudgeStageRules = {
  minAgeHours: FREE_NUDGE_STAGE1_MIN_HOURS,
  maxAgeDays: FREE_NUDGE_STAGE1_MAX_DAYS,
};

/** call_nudge_day3_v1, day 3 to day 10. */
export const FREE_NUDGE_STAGE2: FreeNudgeStageRules = {
  minAgeHours: FREE_NUDGE_STAGE2_MIN_HOURS,
  maxAgeDays: FREE_NUDGE_MAX_AGE_DAYS,
};

/**
 * How far back a Cal.com booking still counts as "she booked" for the free
 * nudges. Every nudge targets a quiz at most FREE_NUDGE_MAX_AGE_DAYS old, and a
 * booking she made after that quiz has a slot that starts after it, so any
 * booking she made in answer to THIS quiz has a slot inside the window — live,
 * already held, no-show or cancelled. One extra day absorbs time-zone and
 * clock slack. A booking older than the window is a previous round of the
 * funnel and must not silence a fresh quiz forever.
 */
export const FREE_NUDGE_RECENT_BOOKING_DAYS = FREE_NUDGE_MAX_AGE_DAYS + 1;

/**
 * What the free nudges need from Cal.com (B7, 30-Nov-2026 cleanup).
 *
 * The sheet only learns of a booking when she lands on /session-booked and
 * /api/booking writes her row, and /decode quiz rows carry no email for the
 * Cal.com email match. A woman who books from a direct cal.com link, or whose
 * redirect POST fails, therefore looked "never booked" and could be told she
 * did not pick a call time. `bookedPhones` is the phone key of everyone with a
 * Cal.com booking whose slot is within FREE_NUDGE_RECENT_BOOKING_DAYS or later,
 * whatever its status. It can only take women OUT of the nudge, never add one.
 *
 * Null means Cal.com could not be read in full (no key, a page failed, or an
 * error): then no free nudge goes out that run. The nudge is a marketing
 * message with a window of days, so waiting five minutes for the next poll
 * costs nothing, and guessing costs the exact message this gate exists to stop.
 */
export type FreeNudgeCalGate = { bookedPhones: Set<string> };

/** The fetchCalBookingState() field the free-nudge gate reads. */
export type CalStateForFreeNudges = { state: { recentPhones: Set<string> | null } };

/** Open exactly when the window read produced a complete phone set. */
export function freeNudgeCalGateFrom(cal: CalStateForFreeNudges | null | undefined): FreeNudgeCalGate | null {
  return cal?.state.recentPhones ? { bookedPhones: cal.state.recentPhones } : null;
}

/** A Cal.com booking as far as the recent-phone scan needs it. */
export type CalBookingForRecentScan = CalBookingPhoneFields & {
  start?: string;
  startTime?: string;
  eventType?: { slug?: string };
};

/** The free consult's Cal.com event (cal.com/swapnilumbarkarfitness/60min).
 *  Its form asks for her WhatsApp number; legacy or owner-booked events may
 *  not, so only this event's bookings say anything about phone extraction. */
export const CAL_FREE_CALL_EVENT_SLUG = "60min";

/**
 * Is a booking of this Cal.com event the free 60-minute call? Cal.com names the
 * event by its slug (`payload.type` in a webhook). A booking that names none
 * counts as the free call.
 */
export function isFreeCallEvent(slug: unknown): boolean {
  const s = typeof slug === "string" ? slug.trim() : "";
  return s === "" || s === CAL_FREE_CALL_EVENT_SLUG;
}

/**
 * What the cron's one date-bounded Cal.com read returned: every booking whose
 * slot starts after `now - FREE_NUDGE_RECENT_BOOKING_DAYS`, all statuses
 * (GET /v2/bookings?afterStart=…, no status filter; checked live on 30-Nov:
 * it returns upcoming, past and cancelled together). `complete: false` means
 * there were more pages than the reader fetches.
 */
export type RecentWindowRead =
  | { bookings: CalBookingForRecentScan[]; complete: boolean }
  | { error: string };

/**
 * Turn the window read into the free nudges' phone set, or null with the
 * reason. Null (no nudge this run) when the read failed, was cut short, or
 * found bookings but no phone on any of them: Cal.com always asks for her
 * WhatsApp number, so that last case means its fields changed and an empty set
 * would wrongly read as "nobody booked".
 */
export function recentPhonesFromWindow(
  read: RecentWindowRead | null | undefined,
  now: number,
): { phones: Set<string> | null; note: string } {
  if (!read) return { phones: null, note: "recent bookings not read" };
  if ("error" in read) return { phones: null, note: read.error };
  if (!read.complete) {
    return { phones: null, note: `read ${read.bookings.length} bookings; Cal.com has more in the window, not all read` };
  }
  const phones = collectRecentBookingPhones(read.bookings, now);
  const noPhone = read.bookings.filter((b) => calBookingPhoneKeys(b).length === 0).length;
  // Only the free-call event promises a phone. A window holding just a legacy
  // or owner-booked event with no phone field is normal, not a field change.
  const expectPhone = read.bookings.filter(
    (b) => !b.eventType?.slug || b.eventType.slug === CAL_FREE_CALL_EVENT_SLUG,
  );
  if (expectPhone.length > 0 && expectPhone.every((b) => calBookingPhoneKeys(b).length === 0)) {
    return {
      phones: null,
      note: `${expectPhone.length} ${CAL_FREE_CALL_EVENT_SLUG} bookings in the window but no phone on any (Cal.com field change?)`,
    };
  }
  return {
    phones,
    note: `ok: ${read.bookings.length} bookings in the window (${noPhone} without a phone), ${phones.size} phones`,
  };
}

/**
 * Phone keys of every booking whose slot starts within
 * FREE_NUDGE_RECENT_BOOKING_DAYS of `now` or later, any status. A booking with
 * no readable start is kept: Cal.com's own date filter already placed it in
 * the window, and when in doubt this set errs towards NOT messaging her.
 */
export function collectRecentBookingPhones(
  bookings: CalBookingForRecentScan[],
  now: number,
  into: Set<string> = new Set(),
): Set<string> {
  const from = now - FREE_NUDGE_RECENT_BOOKING_DAYS * 24 * 3600_000;
  for (const b of bookings) {
    const phones = calBookingPhoneKeys(b);
    if (!phones.length) continue;
    const start = new Date(b.startTime ?? b.start ?? "").getTime();
    if (Number.isFinite(start) && start < from) continue;
    for (const p of phones) into.add(p);
  }
  return into;
}

/**
 * Is it a civil hour to send a marketing nudge in India?
 *
 * Every other job in this cron is anchored to something SHE chose — her
 * payment, or her session time. The free nudge is anchored to "twenty hours
 * after her quiz", which lands wherever her quiz landed, and this route is
 * polled every five minutes. Without this guard a woman who took the quiz at
 * 7 a.m. is messaged at 3 a.m. the next morning.
 *
 * 09:00 to 21:00 IST. Deliberately not applied to the call reminders: a
 * "starts in one hour" message at 8 a.m. is wanted, because she booked 9 a.m.
 */
export const SENDING_HOURS_IST = { from: 9, to: 21 } as const;

export function isWithinSendingHoursIST(now: Date | number = Date.now()): boolean {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      hour12: false,
    }).format(new Date(now)),
  );
  return hour >= SENDING_HOURS_IST.from && hour < SENDING_HOURS_IST.to;
}

export function planFreeBookingNudges(opts: {
  rows: string[][];
  cols: FreeBookingNudgeColumns;
  now: number;
  minAgeHours?: number;
  maxAgeDays?: number;
  limit?: number;
  /** Cal.com's upcoming-booking emails (CalState.active). The Make Cal.com →
   *  Sheets scenario drops most booking write-backs, so the sheet's own two
   *  columns miss real bookings; without this, the worst message this job can
   *  send is also its most likely one. */
  bookedEmails?: Set<string>;
  /** Required so the Cal.com phone check cannot be skipped by accident. Null
   *  holds every nudge this run. See FreeNudgeCalGate. */
  cal: FreeNudgeCalGate | null;
  /** The shape every lead id has (isLeadIdShape, lib/lead-lookup, which reads
   *  this file and so is passed in). Given, a due row whose lead id is blank or
   *  fails it is skipped and counted. */
  isLeadId?: (id: string) => boolean;
}): FreeBookingNudgePlan {
  const {
    rows,
    cols,
    now,
    minAgeHours = FREE_NUDGE_STAGE1_MIN_HOURS,
    maxAgeDays = FREE_NUDGE_STAGE1_MAX_DAYS,
    limit = FREE_NUDGE_LIMIT,
    bookedEmails,
    cal,
    isLeadId,
  } = opts;

  const skipped: FreeBookingNudgeSkips = {
    alreadyBooked: 0,
    alreadyNudged: 0,
    paid: 0,
    nurtureTiming: 0,
    nurtureMoney: 0,
    tooNew: 0,
    tooOld: 0,
    noPhone: 0,
    unparseableTime: 0,
    duplicatePhone: 0,
    overCap: 0,
    noLeadId: 0,
    tooSoonAfterFirst: 0,
    calUnavailable: 0,
  };

  // One woman, many rows: she can retake the quiz, and her booking or an
  // earlier nudge may land on a different row than the one being scanned. A
  // phone that is booked, paid or nudged ANYWHERE settles every row it
  // appears on — the same rule planBookingNudges uses, and the reason a
  // re-taken quiz cannot produce a second nudge.
  const bookedEvidence = (r: string[]): boolean => {
    if (bookedEmails?.size) {
      const email = cell(r, cols.email).toLowerCase();
      if (email && bookedEmails.has(email)) return true;
    }
    if (cal?.bookedPhones.size) {
      const key = phoneKey(cell(r, cols.phone));
      if (key && cal.bookedPhones.has(key)) return true;
    }
    return !!cell(r, cols.bookingStatus) || !!cell(r, cols.sessionDate);
  };

  const settledPhones = new Set<string>();
  const justNudged = new Set<string>();
  for (const r of rows) {
    const row = r ?? [];
    const p = phoneKey(cell(row, cols.phone));
    if (!p) continue;
    const priorAt = parseSheetTime(cell(row, cols.priorNudgeAt ?? -1));
    if (priorAt !== null && now - priorAt < FREE_NUDGE_GAP_HOURS * 3600_000) justNudged.add(p);
    if (bookedEvidence(row) || !!cell(row, cols.nudgeSent) || cell(row, cols.paid).toUpperCase() === "Y") {
      settledPhones.add(p);
    }
  }

  // The gate (offersBooking, lib/decode-gate.ts) follows her LATEST quiz, not
  // just the row being scanned. She can retake the quiz: a woman who was
  // offered the booking on Monday and answered "Not right now" or "Just
  // exploring for now" on Tuesday has told us the second thing last, and her
  // Monday row must not earn "you did not pick a call time". The reverse also
  // holds: a later eligible quiz releases the earlier gated row's phone, and
  // her new row is nudged as any eligible row is. Rows with no parseable time
  // cannot be ordered and say nothing here; their own stamp still counts below.
  const latest = new Map<string, { at: number; gate: string }>();
  for (const r of rows) {
    const row = r ?? [];
    const p = phoneKey(cell(row, cols.phone));
    if (!p) continue;
    const at = parseSheetTime(cell(row, cols.createdAt));
    if (at === null) continue;
    const prev = latest.get(p);
    if (!prev || at >= prev.at) latest.set(p, { at, gate: cell(row, cols.gateOutcome ?? -1) });
  }

  const claimedPhones = new Set<string>();
  const eligible: ReminderCandidate[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const rowNumber = i + 2;

    // Any booking state at all — Booked, Cancelled, a session date,
    // rescheduled prose — means the booking pipeline owns her already.
    if (bookedEvidence(row)) {
      skipped.alreadyBooked++;
      continue;
    }
    if (cell(row, cols.nudgeSent)) {
      skipped.alreadyNudged++;
      continue;
    }
    if (cell(row, cols.paid).toUpperCase() === "Y") {
      skipped.paid++;
      continue;
    }
    // Gated on this row or on her latest quiz: no booking nudge, ever. Not a
    // stage rule on purpose, so nothing may open any nudge to her. Skipped
    // here rather than by blanking her phone before planning: a blanked phone
    // also dropped out of settledPhones above, so a gated row that had BOOKED
    // stopped protecting her other rows from a nudge.
    const gates = [cell(row, cols.gateOutcome ?? -1), latest.get(phoneKey(cell(row, cols.phone)))?.gate ?? ""];
    if (!gates.every(offersBooking)) {
      if (gates.some(isMoneyGated)) skipped.nurtureMoney++;
      else skipped.nurtureTiming++;
      continue;
    }

    const phone = cell(row, cols.phone).replace(/\.0$/, "").replace(/\D/g, "");
    if (phone.length < 10) {
      skipped.noPhone++;
      continue;
    }
    if (settledPhones.has(phoneKey(phone))) {
      skipped.duplicatePhone++;
      continue;
    }

    const createdAt = parseSheetTime(cell(row, cols.createdAt));
    if (createdAt === null) {
      skipped.unparseableTime++;
      continue;
    }

    const ageMinutes = (now - createdAt) / 60000;
    if (ageMinutes < minAgeHours * 60) {
      skipped.tooNew++;
      continue;
    }
    if (ageMinutes > maxAgeDays * 24 * 60) {
      skipped.tooOld++;
      continue;
    }

    if (justNudged.has(phoneKey(phone))) {
      skipped.tooSoonAfterFirst++;
      continue;
    }

    const leadId = cell(row, cols.leadId ?? -1);
    if (isLeadId && !isLeadId(leadId)) {
      skipped.noLeadId++;
      continue;
    }

    eligible.push({ rowNumber, name: cell(row, cols.name), phone, ageMinutes: Math.round(ageMinutes), leadId });
  }

  // Freshest quiz first. Interest decays fast, and the max-age window already
  // protects the tail from being forgotten.
  eligible.sort((a, b) => a.ageMinutes - b.ageMinutes);

  const unique: ReminderCandidate[] = [];
  for (const c of eligible) {
    const key = phoneKey(c.phone);
    if (claimedPhones.has(key)) {
      skipped.duplicatePhone++;
      continue;
    }
    claimedPhones.add(key);
    unique.push(c);
  }

  if (!cal) {
    skipped.calUnavailable = unique.length;
    return { candidates: [], skipped, scanned: rows.length };
  }

  const candidates = unique.slice(0, limit);
  skipped.overCap = unique.length - candidates.length;

  return { candidates, skipped, scanned: rows.length };
}

// ── The flag both nudges wait for (29-Dec-2026) ─────────────────────────────

/**
 * Which due women the two nudges may go to this run. `approved` is the flag
 * call_nudge_templates_approved (lib/automation-flags), which the owner turns
 * on once Meta has approved call_nudge_day1_v1 and
 * call_nudge_day3_v1. Only `true` lets them go. Off, unreadable or not
 * read: both lists are empty, so neither nudge goes as a template or as text,
 * and `held` says how many were due. A woman on both lists gets the first only.
 */
export function gateFreeNudges(
  due: { stage1: ReminderCandidate[]; stage2: ReminderCandidate[] },
  approved: boolean | null | undefined,
): { stage1: ReminderCandidate[]; stage2: ReminderCandidate[]; held: { stage1: number; stage2: number } } {
  if (approved === true) {
    const first = new Set(due.stage1.map((c) => phoneKey(c.phone)));
    return { stage1: due.stage1, stage2: due.stage2.filter((c) => !first.has(phoneKey(c.phone))), held: { stage1: 0, stage2: 0 } };
  }
  return { stage1: [], stage2: [], held: { stage1: due.stage1.length, stage2: due.stage2.length } };
}

// ── A woman with a call fee gets neither nudge ──────────────────────────────

/**
 * The two lists without the women who paid the call fee or were let in without
 * it (lib/call-fee-store readPayers), known by lead id or by phone. The payers
 * are read only when somebody is due. Not readable (an error, or null off
 * Cloudflare): both lists are empty this run and `held` counts them. Nothing
 * is stamped, so a later run finds them again.
 */
export async function withoutFeePayers(
  due: { stage1: ReminderCandidate[]; stage2: ReminderCandidate[] },
  readPayers: () => Promise<{ leadIds: ReadonlySet<string>; phoneKeys: ReadonlySet<string> } | null>,
  keyOf: (phone: string) => Promise<string>,
): Promise<{
  stage1: ReminderCandidate[];
  stage2: ReminderCandidate[];
  paid: { stage1: number; stage2: number };
  held: { stage1: number; stage2: number };
}> {
  const none = { stage1: 0, stage2: 0 };
  if (!due.stage1.length && !due.stage2.length) return { ...due, paid: none, held: none };
  try {
    const payers = await readPayers();
    if (payers) {
      const notPaid = async (list: ReminderCandidate[]) => {
        const keep: ReminderCandidate[] = [];
        for (const c of list) {
          if (!payers.leadIds.has(c.leadId ?? "") && !payers.phoneKeys.has(await keyOf(c.phone))) keep.push(c);
        }
        return keep;
      };
      const stage1 = await notPaid(due.stage1);
      const stage2 = await notPaid(due.stage2);
      return { stage1, stage2, paid: { stage1: due.stage1.length - stage1.length, stage2: due.stage2.length - stage2.length }, held: none };
    }
  } catch (err) {
    console.error("[call-nudges] call fees unreadable:", err instanceof Error ? err.message : String(err));
  }
  return { stage1: [], stage2: [], paid: none, held: { stage1: due.stage1.length, stage2: due.stage2.length } };
}

// ── The nudges inside her open window (12-Dec-2026) ─────────────────────────
//
// Both nudges are MARKETING templates, so Meta's per-person marketing
// limit (#131049) drops many of them after accepting them. A woman who wrote
// to us in the last 24 hours has an open window: a free-form text reaches her
// with no template, no cap and no charge. So the poll splits each nudge list
// by her window (lib/wa-cap splitMarketingByWindow): open, these exact words
// as text; shut or unknown, the template as before, held for 24 hours after a
// #131049 (lib/wa-cap).

/**
 * The bodies of the two templates, the owner's words, the same as in
 * docs/templates, {{1}} her first name. A body changed in WhatsApp Manager is
 * changed here too, in the same commit, or the text and the template say
 * different things. The price is CALL_FEE_TEXT: a new price needs new
 * templates, and the tests on the documents fail until they are written.
 */
export const FREE_NUDGE_TEXT: Readonly<Record<string, string>> = {
  call_nudge_day1_v1:
    `Hi {{1}}, you finished the thyroid quiz but did not pick a call time. It is 60 minutes, one to one with me, and we go through your latest blood report. The call is ${CALL_FEE_TEXT}. Book only if you can join on time.`,
  call_nudge_day3_v1:
    `Hi {{1}}, many women ask me: my reports are normal, so why is my weight not moving? On the call we look at your report, food and routine together, and I say honestly if I can help. The call is ${CALL_FEE_TEXT}.`,
};

/**
 * The free-form text for a nudge template, or "" when it has none (then only
 * the template can go). Its last line is the page the template's button opens:
 * her own result page, with her score and the way to book.
 */
export function freeNudgeText(template: string, name: string, leadId: string): string {
  const body = FREE_NUDGE_TEXT[template];
  if (!body) return "";
  const first = firstNameOf(name);
  return `${body.replace("{{1}}", () => first)}\n\n${RESUME_BASE}${encodeURIComponent(leadId)}`;
}

/**
 * How a nudge sent as text is mirrored into her inbox thread. The bracket keeps
 * it out of "typed by a person" (lib/metrics-source `manual`), as the report
 * reminder's "[report reminder]" does.
 */
export const FREE_NUDGE_MIRROR_PREFIX = "[call nudge] ";

/** Meta's answer to a free-form text outside her window: the same rule as lib/thank-you isWindowClosedError. */
const WINDOW_CLOSED = /131047|reply window has closed/i;

/**
 * Sends one nudge by the channel the poll chose. Never throws.
 *
 *   text      her window was open: the words of freeNudgeText, then the inbox
 *             mirror under FREE_NUDGE_MIRROR_PREFIX (a template mirrors
 *             itself; a text does not). Meta
 *             refusing it as outside the window falls through to the
 *             template, unless she is held for the cap.
 *   template  the template as before (`sendTemplate` walks the languages).
 *
 * `via` says which went, for the run's results; `held` means the text could
 * not go and the template is held for 24 hours, so nothing went and the row
 * stays unstamped. A fallback asks the run's send budget again (`takeSend`).
 */
export async function sendFreeNudge(
  input: { phone: string; name: string; leadId: string; template: string; channel: "text" | "template"; capped: boolean },
  deps: {
    sendText: (phone: string, text: string) => Promise<SendOutcome>;
    sendTemplate: (phone: string, template: string, params: string[]) => Promise<SendOutcome>;
    mirror: (phone: string, text: string, messageId: string) => Promise<void>;
    takeSend: () => boolean;
  },
): Promise<{ result: SendOutcome; via: "text" | "template" | "none"; held: boolean; mirrored?: boolean }> {
  const attempt = async (work: () => Promise<SendOutcome>): Promise<SendOutcome> => {
    try {
      return await work();
    } catch (err) {
      return { sent: false, error: err instanceof Error ? err.message : String(err) };
    }
  };
  const viaTemplate = () =>
    attempt(() => deps.sendTemplate(input.phone, input.template, [firstNameOf(input.name)]));

  const text = input.channel === "text" ? freeNudgeText(input.template, input.name, input.leadId) : "";
  if (!text) return { result: await viaTemplate(), via: "template", held: false };

  const r = await attempt(() => deps.sendText(input.phone, text));
  if (r.sent) {
    let mirrored = true;
    try {
      await deps.mirror(input.phone, FREE_NUDGE_MIRROR_PREFIX + text, r.messageId ?? "");
    } catch {
      mirrored = false;
    }
    return { result: r, via: "text", held: false, mirrored };
  }
  if (!WINDOW_CLOSED.test(r.error ?? "")) return { result: r, via: "text", held: false };
  if (input.capped) return { result: r, via: "none", held: true };
  if (!deps.takeSend()) return { result: r, via: "none", held: false };
  return { result: await viaTemplate(), via: "template", held: false };
}

// ── Call reminders: fire relative to her SESSION time, not elapsed time ──────
//
// Every other planner here answers "how long since X happened". These answer
// "how long until the call starts", which is a different shape: the anchor is
// in the FUTURE and moves past us, so a job that misses its window must never
// fire late — a "starts in one hour" message arriving after the call is worse
// than no message at all.
//
// Session Date is written by /api/cal-webhook as "15 Sep 2026 9:00 PM" with the
// slot as "21:00" in the next column (lib/booking-state.ts), but older rows
// carry the formats of the writers before it (Make, then /api/booking), and
// those are not controlled by this codebase. parseSheetTime already tolerates ISO
// strings, Sheets date serials and locale strings; anything it cannot read is
// COUNTED and skipped rather than guessed at, so a format drift shows up as a
// number in the dry run instead of as silently missing reminders.

export type CallReminderColumns = {
  name: number;
  phone: number;
  sessionDate: number;
  /** The column immediately right of Session Date: the slot as 24h IST
   *  wall-clock, e.g. "21:00". It has no header on the live sheet, so the
   *  cron resolves it positionally. */
  sessionTime: number;
  /** Cancelled bookings must never be reminded. */
  bookingStatus: number;
  /** Per-stage stamp column, so 24h and 1h can never suppress each other. */
  reminderSent: number;
  /** Her email, a second way to find her booking in Cal.com besides her
   *  phone. -1 or absent when the sheet has no Email column. */
  email?: number;
};

export type CallReminderSkips = {
  noSession: number;
  unparseableTime: number;
  /** A date with no readable slot time. Never guessed at: a reminder sent at
   *  the wrong hour is worse than one not sent. */
  noTime: number;
  cancelled: number;
  alreadySent: number;
  /** The call is further away than this stage's window. */
  notYetDue: number;
  /** The call is already too close, or has started. Never remind late. */
  tooLate: number;
  noPhone: number;
  duplicatePhone: number;
  overCap: number;
  // The four below are rows that were otherwise due. See CallReminderCalGate.
  /** Cal.com could not be read this run, so nothing was sent. */
  calUnavailable: number;
  /** Cal.com shows her booking cancelled and no live one. */
  calCancelled: number;
  /** She has a live booking in Cal.com, but not at the time the sheet shows. */
  calRescheduled: number;
  /** Cal.com has no live booking under her phone or email. */
  calNoBooking: number;
};

/**
 * What Cal.com says about the calls still coming, for the call reminders.
 *
 * WHY THE SHEET IS NOT ENOUGH. The reminders read Session Date and Booking
 * Status from the Leads sheet. /api/cal-webhook now writes cancels and
 * reschedules there (lib/booking-state.ts), but a webhook delivery can be
 * missed, and rows booked before it did still hold their old slot. A woman
 * whose cancel never reached the sheet would be told her call starts in one
 * hour.
 *
 * So a reminder goes out only when Cal.com itself has a live booking for her
 * (matched by phone or email) that starts at the time the sheet shows. Anything
 * else is held, and the reason is counted:
 *
 *   gate is null      Cal.com could not be read. Nothing is sent this run.
 *   live, other time  She rescheduled. The sheet still has the old slot, and
 *                     the per-row stamps belong to that old slot, so a send
 *                     now would name the wrong time. Held until the sheet
 *                     shows the new slot.
 *   cancelled only    She cancelled.
 *   nothing at all    Cal.com does not know this call. Held too: Cal.com is
 *                     the only booking path, and a cancellation that missed
 *                     the one page of cancelled bookings looks exactly like
 *                     this.
 *
 * Holding is the safe failure. Cal.com's own 24-hour and 1-hour emails stay on
 * until the WhatsApp reminders are proven (intended-flow §8), so a held
 * reminder still reaches her by email, and Cal.com's emails already follow
 * cancels and reschedules.
 */
export type CallReminderCalGate = {
  /** Start instant (epoch ms) of every live Cal.com booking, keyed by her
   *  lower-case email AND by phoneKey() of her phone. An email always has an
   *  "@" and a phone key is ten digits, so one map holds both safely. */
  activeStarts: ReadonlyMap<string, readonly number[]>;
  /** Emails and phone keys whose Cal.com booking was cancelled. Used only to
   *  name the skip: a live booking always outranks it. */
  cancelled: ReadonlySet<string>;
};

/** Two instants this close are the same slot. The live event's slots are an
 *  hour apart (slot interval = event length), and the sheet keeps the slot to
 *  the minute, so 5 minutes can only absorb drift, never a real move. */
export const CAL_SAME_SLOT_TOLERANCE_MS = 5 * 60000;

/** The fetchCalBookingState() fields the gate reads. */
export type CalStateForCallReminders = {
  state: {
    activeStarts: ReadonlyMap<string, readonly number[]>;
    cancelled: ReadonlySet<string>;
    cancelledPhones: ReadonlySet<string>;
  };
  status: { source: string; error: string };
};

/**
 * The gate for this run, or null when Cal.com's answer cannot be trusted:
 * the fetch threw, no API answered (source "none", which includes an unset
 * CAL_API_KEY), or the read came back with an error. Null means no call
 * reminder goes out at all this run.
 */
export function callReminderGateFrom(cal: CalStateForCallReminders | null | undefined): CallReminderCalGate | null {
  if (!cal || cal.status.source === "none" || cal.status.error) return null;
  return {
    activeStarts: cal.state.activeStarts,
    cancelled: new Set([...cal.state.cancelled, ...cal.state.cancelledPhones]),
  };
}

/** The Cal.com booking fields her phone can sit in. */
export type CalBookingPhoneFields = {
  attendees?: { phoneNumber?: string }[];
  responses?: Record<string, unknown>;
  bookingFieldsResponses?: Record<string, unknown>;
};

/** A booking-field value, which Cal.com sends either bare or as {value}. */
function calFieldText(v: unknown): string {
  if (typeof v === "string") return v.trim();
  if (v && typeof v === "object" && "value" in (v as Record<string, unknown>)) {
    const inner = (v as { value?: unknown }).value;
    return typeof inner === "string" ? inner.trim() : "";
  }
  return "";
}

/**
 * phoneKey() of every phone the booker gave Cal.com: attendees[0].phoneNumber
 * and the attendeePhoneNumber / phone booking fields. The booking page fills
 * attendeePhoneNumber from her quiz number, so this is what matches her row.
 * Guests (later attendees) are left out: a guest's number must never confirm
 * or cancel somebody else's call.
 */
export function calBookingPhoneKeys(b: CalBookingPhoneFields): string[] {
  const fields = { ...(b.responses ?? {}), ...(b.bookingFieldsResponses ?? {}) };
  const raw = [
    String(b.attendees?.[0]?.phoneNumber ?? ""),
    calFieldText(fields.attendeePhoneNumber),
    calFieldText(fields.phone),
  ];
  return [...new Set(raw.map(phoneKey).filter(Boolean))];
}

type CalVerdict = "confirmed" | "calUnavailable" | "calCancelled" | "calRescheduled" | "calNoBooking";

function calVerdict(
  cal: CallReminderCalGate | null,
  row: string[],
  cols: CallReminderColumns,
  sessionAt: number,
): CalVerdict {
  if (!cal) return "calUnavailable";
  const email = cell(row, cols.email ?? -1).toLowerCase();
  const keys = [email.includes("@") ? email : "", phoneKey(cell(row, cols.phone))].filter(Boolean);
  const starts = keys.flatMap((k) => cal.activeStarts.get(k) ?? []);
  // A live booking at the sheet's slot wins, even if an older booking of hers
  // was cancelled: that is a woman who cancelled and booked again.
  if (starts.some((s) => Math.abs(s - sessionAt) <= CAL_SAME_SLOT_TOLERANCE_MS)) return "confirmed";
  if (starts.length) return "calRescheduled";
  if (keys.some((k) => cal.cancelled.has(k))) return "calCancelled";
  return "calNoBooking";
}

export type CallReminderCandidate = {
  rowNumber: number;
  name: string;
  phone: string;
  /** Epoch ms of her session, for formatting the time into the template. */
  sessionAt: number;
  hoursUntil: number;
};

export type CallReminderPlan = {
  candidates: CallReminderCandidate[];
  skipped: CallReminderSkips;
  scanned: number;
};

export const CALL_REMINDER_LIMIT = 25;

/**
 * The instant a consultation actually starts, in UTC milliseconds.
 *
 * WHY THIS EXISTS. The Leads sheet stores a booking in TWO cells, and neither
 * one alone can be trusted:
 *
 *   "Session Date"  "Saturday, 26 September 2026"   <- no time at all
 *                   "30 Sep 2026 9:00 PM"           <- time, but no zone
 *   next column     "21:00"                          <- the slot, 24h IST
 *
 * Both of those writers exist on the live sheet today. Handing either string
 * straight to Date.parse on a UTC runtime is what sent "your call starts in
 * one hour" at 04:30 in the morning:
 *
 *   "Saturday, 26 September 2026"  -> midnight UTC   -> 05:30 IST
 *   "30 Sep 2026 9:00 PM"          -> 21:00 UTC      -> 02:30 IST, next day
 *
 * The first is 5h30 early, the second 5h30 late, and rows booked on the day of
 * the call fell outside the window entirely and were silently skipped — two
 * women booked and were never reminded at all.
 *
 * So the calendar date is read as a date, never as an instant, and the time
 * comes from the dedicated column. Both are IST wall-clock, which is what the
 * woman picked and what the template promises her.
 *
 * A value that genuinely carries its own instant — an ISO string with a zone,
 * or a Sheets serial with a fractional day — is already unambiguous and is
 * passed through untouched.
 */
const IST_OFFSET_MS = (5 * 60 + 30) * 60000;

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

/** Y/M/D of an IST wall-clock date string, ignoring any time it also carries. */
export function istCalendarDate(raw: string): { y: number; m: number; d: number } | null {
  const v = String(raw ?? "").trim();
  if (!v) return null;
  // 2026-09-26, with or without a trailing time
  const iso = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return { y: +iso[1], m: +iso[2] - 1, d: +iso[3] };
  // 26 September 2026 / 30 Sep 2026 / Saturday, 26 September 2026
  const dmy = v.match(/(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})/);
  if (dmy) {
    const m = MONTHS[dmy[2].slice(0, 3).toLowerCase()];
    if (m !== undefined) return { y: +dmy[3], m, d: +dmy[1] };
  }
  // September 26, 2026
  const mdy = v.match(/([A-Za-z]{3,})\s+(\d{1,2}),?\s+(\d{4})/);
  if (mdy) {
    const m = MONTHS[mdy[1].slice(0, 3).toLowerCase()];
    if (m !== undefined) return { y: +mdy[3], m, d: +mdy[2] };
  }
  return null;
}

/** Minutes past IST midnight from "21:00", "9:00 PM", "09:00". */
export function istMinutesOfDay(raw: string): number | null {
  const v = String(raw ?? "").trim();
  if (!v) return null;
  const m = v.match(/^(\d{1,2})[:.](\d{2})\s*(am|pm)?/i);
  if (!m) return null;
  let h = +m[1];
  const min = +m[2];
  if (h > 23 || min > 59) return null;
  const mer = (m[3] || "").toLowerCase();
  if (mer === "pm" && h < 12) h += 12;
  if (mer === "am" && h === 12) h = 0;
  return h * 60 + min;
}

export function sessionInstant(dateCell: string, timeCell: string): number | null {
  const rawDate = String(dateCell ?? "").trim();
  if (!rawDate) return null;

  // Already an unambiguous instant: an explicit zone, or a Sheets serial
  // carrying a fraction of a day. parseSheetTime is correct for both.
  const hasZone = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(rawDate);
  const fractionalSerial = /^\d+\.\d+$/.test(rawDate);
  if (hasZone || fractionalSerial) return parseSheetTime(rawDate);

  const date = istCalendarDate(rawDate);
  if (date === null) return null;

  // The time column wins. A time embedded in the date string is the fallback,
  // because only one of the two writers includes one.
  const minutes = istMinutesOfDay(timeCell) ?? istMinutesOfDay(rawDate.replace(/^.*?\d{4}\s*/, ""));
  if (minutes === null) return null;

  return Date.UTC(date.y, date.m, date.d, 0, 0, 0, 0) + minutes * 60000 - IST_OFFSET_MS;
}

export function planCallReminders(opts: {
  rows: string[][];
  cols: CallReminderColumns;
  now: number;
  /** Fire once the call is this many hours away or nearer. */
  withinHours: number;
  /** Never fire once it is THIS near (or past). Stops the 24h stage firing
   *  minutes before the call if its stamp somehow never landed. */
  notWithinHours: number;
  limit?: number;
  /** Cal.com's live and cancelled bookings, from callReminderGateFrom().
   *  Required, and null means Cal.com could not be read: then nothing is
   *  sent. There is no way to call this without the gate. */
  cal: CallReminderCalGate | null;
}): CallReminderPlan {
  const { rows, cols, now, withinHours, notWithinHours, limit = CALL_REMINDER_LIMIT, cal } = opts;

  const skipped: CallReminderSkips = {
    noSession: 0,
    unparseableTime: 0,
    noTime: 0,
    cancelled: 0,
    alreadySent: 0,
    notYetDue: 0,
    tooLate: 0,
    noPhone: 0,
    duplicatePhone: 0,
    overCap: 0,
    calUnavailable: 0,
    calCancelled: 0,
    calRescheduled: 0,
    calNoBooking: 0,
  };

  const claimedPhones = new Set<string>();
  const eligible: CallReminderCandidate[] = [];

  // One booking can sit on TWO rows: two BOOKING_CREATED deliveries for the
  // same booking can each append a row (lib/booking-state.ts). The reminder
  // goes out from one and stamps only that one, so without this the twin is
  // reminded again on the next run. A phone + slot already stamped on ANY
  // row counts as sent for every row that carries it.
  const slotKey = (phone: string, sessionAt: number) => `${phoneKey(phone)}|${sessionAt}`;
  const sentSlots = new Set<string>();
  for (const r of rows) {
    const row = r ?? [];
    if (!cell(row, cols.reminderSent)) continue;
    const at = sessionInstant(cell(row, cols.sessionDate), cell(row, cols.sessionTime));
    const phone = cell(row, cols.phone).replace(/\.0$/, "").replace(/\D/g, "");
    if (at !== null && phone.length >= 10) sentSlots.add(slotKey(phone, at));
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const rowNumber = i + 2;

    if (cell(row, cols.reminderSent)) {
      skipped.alreadySent++;
      continue;
    }

    // Any cancellation wording disqualifies her. Reminding someone about a
    // call she cancelled reads as though nobody is paying attention.
    if (/cancel/i.test(cell(row, cols.bookingStatus))) {
      skipped.cancelled++;
      continue;
    }

    const raw = cell(row, cols.sessionDate);
    if (!raw) {
      skipped.noSession++;
      continue;
    }
    const sessionAt = sessionInstant(raw, cell(row, cols.sessionTime));
    if (sessionAt === null) {
      // Tell the two apart in the dry run: a date we cannot read at all is a
      // format drift to chase, a readable date with no time is a missing cell.
      if (istCalendarDate(raw) === null) skipped.unparseableTime++;
      else skipped.noTime++;
      continue;
    }

    const phone = cell(row, cols.phone).replace(/\.0$/, "").replace(/\D/g, "");
    if (phone.length < 10) {
      skipped.noPhone++;
      continue;
    }

    // The same call already reminded from its twin row (see sentSlots).
    if (sentSlots.has(slotKey(phone, sessionAt))) {
      skipped.alreadySent++;
      continue;
    }

    const hoursUntil = (sessionAt - now) / 3600000;
    if (hoursUntil > withinHours) {
      skipped.notYetDue++;
      continue;
    }
    if (hoursUntil <= notWithinHours) {
      skipped.tooLate++;
      continue;
    }

    // Last, so these counts are exactly the reminders Cal.com held back.
    const verdict = calVerdict(cal, row, cols, sessionAt);
    if (verdict !== "confirmed") {
      skipped[verdict]++;
      continue;
    }

    eligible.push({ rowNumber, name: cell(row, cols.name), phone, sessionAt, hoursUntil });
  }

  // Soonest call first: if the cap bites, the most urgent reminder still goes.
  eligible.sort((a, b) => a.hoursUntil - b.hoursUntil);

  const unique: CallReminderCandidate[] = [];
  for (const c of eligible) {
    const key = phoneKey(c.phone);
    if (claimedPhones.has(key)) {
      skipped.duplicatePhone++;
      continue;
    }
    claimedPhones.add(key);
    unique.push(c);
  }

  const candidates = unique.slice(0, limit);
  skipped.overCap = unique.length - candidates.length;

  return { candidates, skipped, scanned: rows.length };
}

/** Her session time as she would read it, in IST. Templates take a display
 *  string, not a timestamp. */
export function formatSessionTimeIST(sessionAt: number): string {
  return new Date(sessionAt).toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
}

// ── The 1-hour reminder's template (WA_TEMPLATES_V3) ────────────────────────
//
// call_reminder_1h takes ONE body param (her first name) and carries no link,
// so the Meet link stayed in her email. call_reminder_1h_v2 (UTILITY, drafted
// 7-Dec-2026, docs/whatsapp-templates-draft-2026-12-07.md) takes THREE:
// first name, the slot time in IST, and the Google Meet link of THIS booking.
// Since 7-Dec-2026 call_reminder_1h_v3 (premium copy, same three) is sent.
//
// Which one a reminder uses is decided here, purely, from three facts the cron
// already has: does the switch cover her (lib/whatsapp waTemplatesV3For), the
// slot instant, and the Meet link Cal.com gave for that slot (lib/precall-story
// meetUrlFor). The attempts come back in order; the LAST one is always today's
// call_reminder_1h, so a v2 that Meta refuses (not approved yet, wrong param
// count) still leaves her reminded in the same run.

export const CALL_REMINDER_1H_TEMPLATE = "call_reminder_1h";
export const CALL_REMINDER_1H_V2_TEMPLATE = "call_reminder_1h_v3";

/** A Google Meet join link, and nothing else: https, meet.google.com, no
 *  whitespace (Meta refuses a body param with a newline or a tab). Any other
 *  host means today's template, never a guess. */
export function isGoogleMeetUrl(raw: unknown): boolean {
  const v = typeof raw === "string" ? raw.trim() : "";
  return v.length <= 200 && /^https:\/\/meet\.google\.com\/[A-Za-z0-9-]+(\?[^\s]*)?$/.test(v);
}

export type TemplateAttempt = { template: string; params: string[] };

export type CallReminder1hPlan = {
  /** In order; the last is always today's call_reminder_1h. */
  attempts: TemplateAttempt[];
  /** Why the first attempt is what it is (logged and shown in the dry run). */
  reason: "v3_off" | "no_meet_link" | "v3";
};

/** PURE. Which template(s) her 1-hour reminder tries, and with what params. */
export function planCallReminder1h(input: {
  name: string;
  sessionAt: number;
  /** waTemplatesV3For(mode, her) — false whenever WA_TEMPLATES_V3 is unset. */
  v3: boolean;
  /** Cal.com's Meet link for this slot, or "" / null when none was found. */
  meetUrl?: string | null;
}): CallReminder1hPlan {
  const first = firstNameOf(input.name);
  const today: TemplateAttempt = { template: CALL_REMINDER_1H_TEMPLATE, params: [first] };
  if (!input.v3) return { attempts: [today], reason: "v3_off" };
  const link = String(input.meetUrl ?? "").trim();
  if (!isGoogleMeetUrl(link) || !Number.isFinite(input.sessionAt)) return { attempts: [today], reason: "no_meet_link" };
  return {
    attempts: [
      { template: CALL_REMINDER_1H_V2_TEMPLATE, params: [first, `${formatSessionTimeIST(input.sessionAt)} IST`, link] },
      today,
    ],
    reason: "v3",
  };
}

// ── The 24-hour reminder's template (WA_TEMPLATES_V3) ───────────────────────
//
// call_reminder_24h takes TWO body params (first name, slot time in IST) and
// says nothing about her blood report. call_reminder_24h_v2 (UTILITY, approved
// 7-Dec-2026) takes the SAME two params and adds one line
// asking for a recent thyroid report (TSH, T3, T4) before the call, with two
// quick-reply buttons ("Confirm my call", "I need to reschedule") that take no
// send-time parameter. Since 7-Dec-2026 call_reminder_24h_v3 (premium copy,
// same params and buttons) is sent.
//
// v2 is only for a woman the report line still makes sense for. Her answer to
// the report question and the report-received stamp live in D1
// (lib/wa-flow-state), read ONCE per cron run for every candidate
// (readFlowStates). The attempts come back in order and the LAST one is always
// today's call_reminder_24h, so a v2 Meta refuses (not approved yet) still
// leaves her reminded in the same run.

export const CALL_REMINDER_24H_TEMPLATE = "call_reminder_24h";
export const CALL_REMINDER_24H_V2_TEMPLATE = "call_reminder_24h_v3";

/** What the report reminders read of her stored state (lib/wa-flow-state FlowState). */
export type ReportFlowState = Pick<
  FlowState,
  "reportAnswer" | "reportAskedAt" | "reportAnsweredAt" | "reportReceivedAt" | "reportNudgedAt"
>;

/** readFlowStates' answer for the run: her state by her 10 digits, or null
 *  when the ledger could not answer. */
export type ReportFlowStates = ReadonlyMap<string, ReportFlowState> | null;

export type CallReminder24hPlan = {
  /** In order; the last is always today's call_reminder_24h. */
  attempts: TemplateAttempt[];
  /** Why the first attempt is what it is (logged and shown in the dry run). */
  reason: "v3_off" | "ledger_down" | "report_in" | "answered_no" | "v2";
};

/**
 * PURE. Which template(s) her 24-hour reminder tries. v2 only when ALL hold:
 * the switch covers her, the ledger answered this run, no report has arrived,
 * and she did not answer "no". Answered "yes", "old", or not at all (including
 * no stored row): v2. Both templates take the same two params.
 */
export function planCallReminder24h(input: {
  name: string;
  phone: string;
  sessionAt: number;
  /** waTemplatesV3For(mode, her): false whenever WA_TEMPLATES_V3 is unset. */
  v3: boolean;
  /** The run's one readFlowStates() answer; null = ledger down. */
  flows: ReportFlowStates;
}): CallReminder24hPlan {
  const params = [firstNameOf(input.name), formatSessionTimeIST(input.sessionAt)];
  const today: TemplateAttempt = { template: CALL_REMINDER_24H_TEMPLATE, params };
  if (!input.v3) return { attempts: [today], reason: "v3_off" };
  if (!input.flows) return { attempts: [today], reason: "ledger_down" };
  const state = input.flows.get(phoneKey(input.phone));
  if (state?.reportReceivedAt != null) return { attempts: [today], reason: "report_in" };
  if (state?.reportAnswer === "no") return { attempts: [today], reason: "answered_no" };
  return {
    attempts: [{ template: CALL_REMINDER_24H_V2_TEMPLATE, params: [...params] }, today],
    reason: "v2",
  };
}

/** The fields of a send result the attempt loop reads (lib/whatsapp WhatsAppResult). */
export type SendOutcome = { sent: boolean; error?: string; skipped?: string; messageId?: string };

/**
 * Sends the planned attempts in order. The next attempt is tried only when the
 * NEW template (`newTemplate`) was refused as a configuration error (not
 * approved yet, wrong param count); any other failure of any attempt ends the
 * loop, so a transient error never costs a second message. Each attempt after
 * the first asks the run's send budget first (`takeSend`).
 *
 * `newRefused` tells the caller to stop planning the new template for the rest
 * of the run. IO-free itself: the caller passes the sender.
 */
export async function sendTemplateAttempts<R extends SendOutcome>(opts: {
  attempts: TemplateAttempt[];
  newTemplate: string;
  send: (attempt: TemplateAttempt) => Promise<R>;
  isConfigError: (error: string | undefined) => boolean;
  takeSend: () => boolean;
}): Promise<{ result: R | SendOutcome; template: string; newRefused: boolean }> {
  let result: R | SendOutcome = { sent: false, skipped: "no template planned" };
  let template = opts.attempts[0]?.template ?? "";
  let newRefused = false;
  for (const [n, attempt] of opts.attempts.entries()) {
    if (n > 0 && !opts.takeSend()) break; // a fallback is a second send
    template = attempt.template;
    result = await opts.send(attempt);
    if (result.sent || attempt.template !== opts.newTemplate || !opts.isConfigError(result.error)) break;
    newRefused = true;
  }
  return { result, template, newRefused };
}

// ── The one free report reminder ────────────────────────────────────────────
//
// After her first "Confirm my call" tap the webhook asks whether she has a
// recent thyroid blood report. If nothing has arrived, she gets ONE free-form
// text, whichever of these comes due first:
//
//   answered     she tapped "yes" or "only an old one": REPORT_NUDGE_TEXT,
//                2 h after her answer.
//   unanswered   she tapped no report button at all: REPORT_NUDGE_UNANSWERED_TEXT,
//                3 h after the question was asked.
//   same day     her call is on the same IST date as the answer (or the
//                question), or less than 6 h after it: 1 h after, either kind.
//
// Her call must still be more than 2 h away (1 h for a same-day call), so
// there is time to read the report. Free-form means no template and no charge,
// and it only works inside the 24-hour window her tap opened, so the nudge
// stops at 23 h. "No report yet" gets nothing. With the 24-hour reminder (v2
// above) that is at most two report reminders per booking.
//
// Her call is read exactly as the call reminders read it (the booked row, its
// slot, Cal.com's live booking at that slot), so a cancelled or moved call
// gets nothing. The send itself is gated by claimReportNudge
// (lib/wa-flow-state): one atomic UPDATE whose WHERE repeats "not nudged, no
// report" plus the kind's own answer condition, so a report or an answer that
// lands between this run's read and its send still stops it. Both kinds share
// one stamp, so she is never sent both.

export const REPORT_NUDGE_TEXT =
  "Hi 🙂 Just a gentle reminder to send your thyroid report here when you get a minute.\n\n📄 No report? That is fine, come to the call anyway.";
/** The reminder for a woman who did not tap any report button. */
export const REPORT_NUDGE_UNANSWERED_TEXT =
  "Hi 🙂 Did you see my question above about your thyroid blood report (TSH, T3, T4)?\n\n📄 If you have one, send a photo or the PDF right here. No report? That is fine, come to the call anyway.";
/** She said yes or old: not before 2 h after her answer. */
export const REPORT_NUDGE_AFTER_MS = 2 * 60 * 60 * 1000;
/** She did not answer: not before 3 h after the question. */
export const REPORT_NUDGE_UNANSWERED_AFTER_MS = 3 * 60 * 60 * 1000;
/** A same-day call: 1 h after, either kind. */
export const REPORT_NUDGE_SAME_DAY_AFTER_MS = 60 * 60 * 1000;
/** A call less than this far after the answer (or question) counts as same day. */
export const REPORT_NUDGE_SOON_CALL_MS = 6 * 60 * 60 * 1000;
/** Not after 23 h: her 24-hour window, opened by her tap, is closing. */
export const REPORT_NUDGE_UNTIL_MS = 23 * 60 * 60 * 1000;
/** Her call must be MORE than this far away (a next-day or later call). */
export const REPORT_NUDGE_CALL_MIN_HOURS = 2;
/** Her call must be MORE than this far away (a same-day call). Also the base's floor. */
export const REPORT_NUDGE_SAME_DAY_CALL_MIN_HOURS = 1;

export type ReportNudgeKind = "answered" | "unanswered";

/**
 * PURE. When her reminder is due and how close her call may come. `refAt` is
 * her answer (answered) or the question (unanswered).
 */
export function reportNudgeTiming(kind: ReportNudgeKind, refAt: number, sessionAt: number): {
  sameDay: boolean;
  afterMs: number;
  callMinHours: number;
} {
  const sameDay = istDayKey(refAt) === istDayKey(sessionAt) || sessionAt - refAt < REPORT_NUDGE_SOON_CALL_MS;
  if (sameDay) return { sameDay, afterMs: REPORT_NUDGE_SAME_DAY_AFTER_MS, callMinHours: REPORT_NUDGE_SAME_DAY_CALL_MIN_HOURS };
  return {
    sameDay,
    afterMs: kind === "answered" ? REPORT_NUDGE_AFTER_MS : REPORT_NUDGE_UNANSWERED_AFTER_MS,
    callMinHours: REPORT_NUDGE_CALL_MIN_HOURS,
  };
}

/** The text each kind sends. */
export function reportNudgeText(kind: ReportNudgeKind): string {
  return kind === "answered" ? REPORT_NUDGE_TEXT : REPORT_NUDGE_UNANSWERED_TEXT;
}

/**
 * Her upcoming call, for the nudge: planCallReminders with no stamp column,
 * every slot from more than an hour away to any distance ahead (the planner
 * applies the 2 h floor for a call that is not same day), and the same
 * Cal.com gate (null gate = nothing). One row per phone, soonest call.
 */
export function planReportNudgeBase(opts: {
  rows: string[][];
  cols: Omit<CallReminderColumns, "reminderSent">;
  now: number;
  cal: CallReminderCalGate | null;
}): CallReminderPlan {
  return planCallReminders({
    rows: opts.rows,
    cols: { ...opts.cols, reminderSent: -1 },
    now: opts.now,
    withinHours: Number.POSITIVE_INFINITY,
    notWithinHours: REPORT_NUDGE_SAME_DAY_CALL_MIN_HOURS,
    limit: opts.rows.length,
    cal: opts.cal,
  });
}

export type ReportNudgeSkips = {
  /** WA_TEMPLATES_V3 does not cover her. */
  v3Off: number;
  /** The ledger could not be read this run: held. */
  ledgerDown: number;
  /** Nothing stored, or no answer to the report question yet. */
  /** Nothing stored, or the report question was never asked. */
  notAsked: number;
  answeredNo: number;
  reportIn: number;
  alreadyNudged: number;
  /** Not due yet (reportNudgeTiming). */
  tooSoon: number;
  /** Answered (or asked) more than 23 h ago: her window is closing or closed. */
  windowClosed: number;
  /** Her call is 2 h away or nearer (1 h for a same-day call). */
  callTooClose: number;
  optedOut: number;
  /** The opt-out list could not be read: held, like the marketing nudges. */
  optOutUnknown: number;
  /** Outside 09:00-21:00 IST: held for the next civil-hour poll. */
  outsideHours: number;
};

export type ReportNudgeCandidate = CallReminderCandidate & {
  kind: ReportNudgeKind;
  /** Her answer, or null when she did not tap one. */
  answer: "yes" | "old" | null;
  /** Her answer (answered) or the question (unanswered). */
  refAt: number;
  sameDay: boolean;
};

export type ReportNudgePlan = { candidates: ReportNudgeCandidate[]; skipped: ReportNudgeSkips };

/** PURE. Who gets the report reminder this run. */
export function planReportNudges(opts: {
  /** planReportNudgeBase(...).candidates */
  base: CallReminderCandidate[];
  now: number;
  /** waTemplatesV3For(mode, her). */
  v3For: (c: CallReminderCandidate) => boolean;
  flows: ReportFlowStates;
  /** optedOutSet() for the run (10-digit keys); null = could not be read. */
  optedOut: ReadonlySet<string> | null;
  /** isWithinSendingHoursIST(now) */
  civilHour: boolean;
}): ReportNudgePlan {
  const skipped: ReportNudgeSkips = {
    v3Off: 0, ledgerDown: 0, notAsked: 0, answeredNo: 0, reportIn: 0, alreadyNudged: 0,
    tooSoon: 0, windowClosed: 0, callTooClose: 0, optedOut: 0, optOutUnknown: 0, outsideHours: 0,
  };
  const candidates: ReportNudgeCandidate[] = [];
  for (const c of opts.base) {
    if (!opts.v3For(c)) { skipped.v3Off++; continue; }
    if (!opts.flows) { skipped.ledgerDown++; continue; }
    const key = phoneKey(c.phone);
    const s = opts.flows.get(key);
    if (!s) { skipped.notAsked++; continue; }
    if (s.reportAnswer === "no") { skipped.answeredNo++; continue; }
    const answered = (s.reportAnswer === "yes" || s.reportAnswer === "old") && s.reportAnsweredAt != null;
    const refAt = answered ? s.reportAnsweredAt : s.reportAnswer == null ? s.reportAskedAt : null;
    if (refAt == null) { skipped.notAsked++; continue; }
    if (s.reportReceivedAt != null) { skipped.reportIn++; continue; }
    if (s.reportNudgedAt != null) { skipped.alreadyNudged++; continue; }
    const kind: ReportNudgeKind = answered ? "answered" : "unanswered";
    const timing = reportNudgeTiming(kind, refAt, c.sessionAt);
    const age = opts.now - refAt;
    if (age < timing.afterMs) { skipped.tooSoon++; continue; }
    if (age > REPORT_NUDGE_UNTIL_MS) { skipped.windowClosed++; continue; }
    if ((c.sessionAt - opts.now) / 3600000 <= timing.callMinHours) { skipped.callTooClose++; continue; }
    if (opts.optedOut === null) { skipped.optOutUnknown++; continue; }
    if (opts.optedOut.has(key)) { skipped.optedOut++; continue; }
    if (!opts.civilHour) { skipped.outsideHours++; continue; }
    candidates.push({
      ...c,
      kind,
      answer: answered ? (s.reportAnswer as "yes" | "old") : null,
      refAt,
      sameDay: timing.sameDay,
    });
  }
  return { candidates, skipped };
}

/**
 * Sends one report reminder of `kind`: the atomic claim FIRST, then its text, then the
 * inbox mirror. Only a "won" claim sends ("taken": another run or a report got
 * there first; "unclaimed": no ledger answer, so stay quiet). A failed send
 * keeps the claim: a missing reminder costs less than two. Never throws.
 */
export async function sendReportNudge(
  phone: string,
  kind: ReportNudgeKind,
  deps: {
    now: number;
    claim: (phone: string, at: number, kind: ReportNudgeKind) => Promise<FlowClaim>;
    send: (phone: string, text: string) => Promise<SendOutcome>;
    /** Mirror into her inbox thread. A failure is reported, never thrown. */
    mirror: (phone: string, text: string, messageId: string) => Promise<void>;
  },
): Promise<{ claim: FlowClaim; sent: boolean; mirrored: boolean; detail?: string }> {
  let claim: FlowClaim;
  try {
    claim = await deps.claim(phone, deps.now, kind);
  } catch {
    claim = "unclaimed";
  }
  if (claim !== "won") return { claim, sent: false, mirrored: false, detail: `claim ${claim}` };
  const text = reportNudgeText(kind);
  let r: SendOutcome;
  try {
    r = await deps.send(phone, text);
  } catch (err) {
    r = { sent: false, error: err instanceof Error ? err.message : String(err) };
  }
  if (!r.sent) return { claim, sent: false, mirrored: false, detail: r.error || r.skipped };
  let mirrored = true;
  try {
    await deps.mirror(phone, text, r.messageId ?? "");
  } catch {
    mirrored = false;
  }
  return { claim, sent: true, mirrored };
}
