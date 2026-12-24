/**
 * lib/show-up.ts — SERVER ONLY. Three timed WhatsApp messages around a booked
 * free call, and two rules for the reminders that already exist (WA-02,
 * BK-03, WA-09). The five-minute poll (app/api/cron/payment-reminder) plans
 * and sends them; this file holds every rule so they can be tested with
 * fakes. The fourth message, his "She has not joined" tap, is
 * lib/waiting-nudge: his tap only, never sent by the poll.
 *
 *   morning-of     08:30 to 10:00 IST on the day of her call, when the call is
 *                  two hours or more away and she did not book in the last six
 *                  hours: her slot time and a "Confirm my call" button.
 *   10 minutes     more than 4 and at most 15 minutes before her call: the
 *                  Google Meet link of that booking. No link, no message.
 *   no-show        2 to 24 hours after the slot, 09:00 to 21:00 IST only: a
 *                  button to pick a new time. Two ways in:
 *                   - he marked the call as not joined
 *                     (app/api/admin/call-outcome). Marking it as joined
 *                     before the message goes cancels it.
 *                   - he did not mark it, nothing in the Calls tab says she
 *                     attended (no Fathom recording where she spoke, no
 *                     "joined" from him), and lib/fathom-health says the
 *                     Fathom pipeline is healthy. While it is not, nothing
 *                     goes this way and noShowCasesForOwner lists the call
 *                     for his "Needs you".
 *
 * NOTHING BEFORE META APPROVES. All three wait for the flag
 * show_up_templates_approved (lib/automation-flags), which he turns on once
 * WhatsApp Manager shows the three templates approved. Off, or unreadable: a
 * live run plans none of them (a dry run plans them and counts each as
 * notApproved), and no 1-hour reminder is dropped for a 10-minute message
 * that cannot go.
 *
 *   24-hour rule   a booking under six hours old gets no 24-hour reminder yet
 *                  (she has just had the confirmation).
 *   1-hour rule    with fewer than 20 minutes left, "in 1 hour" would be
 *                  false: when the 10-minute message can carry the link, the
 *                  1-hour reminder is not sent.
 *
 * WHO GETS ONE. Each message has its own switch in lib/send-modes
 * (morning_of, starting_10m, noshow_rebook), and each starts at "owner": only
 * his own test identities. Off, or a switch that cannot be read: nobody. A
 * number that replied STOP gets none of them (lib/wa-optout, the same rule
 * the call reminders follow). His own alert number is never messaged as a
 * lead.
 *
 * ONCE PER BOOKING. Before a send, one row is claimed in D1 booking_claims
 * (uid = the Cal.com booking uid, kind = the stage). Only the claim that
 * added the row sends, so two polls, or two isolates, cannot both send. No
 * ledger: no send. A send Meta refuses frees the claim; a send whose outcome
 * is unknown keeps it, so it can never go twice.
 *
 * A TEMPLATE META HAS NOT APPROVED cannot be sent: Meta refuses it, the claim
 * is freed, the stage stops for that run and one line is logged.
 *
 * Message text carries a first name, a clock time and a link. Nothing about
 * her health, her answers or her report. Logs carry the last four digits.
 */
import type { D1Database } from "./ledger.ts";
import { defaultFlags, readFlags, type Flags } from "./automation-flags.ts";
import type { CallRow } from "./crm-calls.ts";
import { fathomHealthy } from "./fathom-health.ts";
import { istDayKey } from "./ist-day.ts";
import { isOwnerTestIdentity } from "./owner-filter.ts";
import {
  claimKind,
  isLiveFreeCall,
  normaliseUpcoming,
  PRECALL_CLAIMS_DDL,
  releaseKind,
  type RawCalBooking,
  type UpcomingBooking,
} from "./precall-story.ts";
import {
  CAL_SAME_SLOT_TOLERANCE_MS,
  firstNameOf,
  formatSessionTimeIST,
  isGoogleMeetUrl,
  isWithinSendingHoursIST,
  phoneKey,
  planCallReminders,
  type CallReminderCalGate,
  type CallReminderCandidate,
  type CallReminderColumns,
  type SendOutcome,
} from "./reminder-plan.ts";
import { modeCovers, type Modes, type SendMode } from "./send-modes.ts";
import { splitByCap } from "./wa-cap.ts";
import { applyOptOut, isMarketingTemplate, type SendKind } from "./wa-optout.ts";

// ── Names the owner submits to Meta (English, Utility) ───────────────────────

/** TWO body parameters: first name, slot time. One quick-reply button, "Confirm my call". */
export const MORNING_OF_TEMPLATE = "call_morning_of_v1";
/** TWO body parameters: first name, Google Meet link. No button. */
export const STARTING_10M_TEMPLATE = "call_starting_10m_v1";
/** ONE body parameter: first name. One URL button ending in her lead id. */
export const NOSHOW_REBOOK_TEMPLATE = "noshow_rebook_v1";

/** booking_claims kinds (uid = the Cal.com booking uid). */
export const MORNING_OF_KIND = "morning_of";
export const STARTING_10M_KIND = "starting_10m";
export const NOSHOW_REBOOK_KIND = "noshow_rebook";
/**
 * He marked this booking as not joined. In this row `at` is the SLOT START,
 * not the time of his tap: the rebook message is timed from the call.
 */
export const NOSHOW_MARKED_KIND = "noshow_marked";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const IST_OFFSET_MS = 330 * MIN;

/** A booking younger than this has just had its confirmation. */
export const FRESH_BOOKING_MS = 6 * HOUR;
/** Morning-of goes between these minutes of the Indian day, both included (08:30 and 10:00). */
export const MORNING_OF_FROM_MINUTE = 8 * 60 + 30;
export const MORNING_OF_TO_MINUTE = 10 * 60;
/** ... for a call this far away or further. */
export const MORNING_OF_MIN_LEAD_MS = 2 * HOUR;
/** The sheet pass behind both call-anchored stages looks this far ahead. */
export const SHOW_UP_BASE_HOURS = 16;
/** "10 minutes before": more than the first, at most the second. */
export const STARTING_AFTER_MINUTES = 4;
export const STARTING_WITHIN_MINUTES = 15;
/** With fewer minutes than this left, "in 1 hour" is no longer true. */
export const LATE_1H_MINUTES = 20;
/** The no-show message goes this long after the slot, and never after the second. */
export const NOSHOW_AFTER_MS = 2 * HOUR;
export const NOSHOW_UNTIL_MS = 24 * HOUR;
/** Marks read per run (oldest first). */
export const NOSHOW_READ_LIMIT = 20;

export type ShowUpStage = "starting_10m" | "morning_of" | "noshow_rebook";

export const SHOW_UP_STAGES: Readonly<
  Record<ShowUpStage, { mode: "starting_10m" | "morning_of" | "noshow_rebook"; template: string; claimKind: string }>
> = {
  starting_10m: { mode: "starting_10m", template: STARTING_10M_TEMPLATE, claimKind: STARTING_10M_KIND },
  morning_of: { mode: "morning_of", template: MORNING_OF_TEMPLATE, claimKind: MORNING_OF_KIND },
  noshow_rebook: { mode: "noshow_rebook", template: NOSHOW_REBOOK_TEMPLATE, claimKind: NOSHOW_REBOOK_KIND },
};

/**
 * How the opt-out list treats a template (lib/wa-optout): "booking" only once
 * its name is in UTILITY_TEMPLATES, which happens after WhatsApp Manager shows
 * it approved as Utility. Until then it is "marketing", the stricter of the
 * two: an unreadable list holds it.
 */
export function showUpSendKind(template: string): SendKind {
  return isMarketingTemplate(template) ? "marketing" : "booking";
}

// ── Small pure pieces ────────────────────────────────────────────────────────

/** True when the booking was made less than six hours ago. No time known: false. */
export function isFreshBooking(createdMs: number | null | undefined, now: number): boolean {
  return typeof createdMs === "number" && Number.isFinite(createdMs) && now - createdMs < FRESH_BOOKING_MS;
}

/** Minutes since midnight in India. */
export function istMinuteOfDay(now: number): number {
  return Math.floor((((now + IST_OFFSET_MS) % DAY) + DAY) % DAY / MIN);
}

export function inMorningOfWindow(now: number): boolean {
  const m = istMinuteOfDay(now);
  return m >= MORNING_OF_FROM_MINUTE && m <= MORNING_OF_TO_MINUTE;
}

const sameIstDay = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && istDayKey(a) === istDayKey(b);

/** Does any live Cal.com booking start within the next `minutes`? A cheap look before a pass over the sheet. */
export function callStartsWithin(gate: CallReminderCalGate | null, now: number, minutes: number): boolean {
  if (!gate) return false;
  for (const starts of gate.activeStarts.values()) {
    for (const s of starts) if (s > now && s - now <= minutes * MIN) return true;
  }
  return false;
}

/**
 * The poll's raw Cal.com bookings as UpcomingBooking, one per uid. Null in,
 * null out: Cal.com could not be read, so no booking is known.
 */
export function showUpBookings(raw: readonly unknown[] | null | undefined): UpcomingBooking[] | null {
  if (!Array.isArray(raw)) return null;
  const byUid = new Map<string, UpcomingBooking>();
  for (const item of raw) {
    const b = normaliseUpcoming(item as RawCalBooking);
    if (b && !byUid.has(b.uid)) byUid.set(b.uid, b);
  }
  return [...byUid.values()];
}

/**
 * HER live free-call booking at THIS slot: matched by her phone and the slot
 * instant, exactly as lib/precall-story meetUrlFor matches, without asking
 * for a Meet link. A match that has a link is preferred. Null when Cal.com
 * could not be read or nothing matches.
 */
export function bookingForSlot(
  bookings: readonly UpcomingBooking[] | null | undefined,
  phone: string,
  sessionAt: number,
): UpcomingBooking | null {
  const key = phoneKey(phone);
  if (!bookings || !key || !Number.isFinite(sessionAt)) return null;
  const matches = bookings.filter(
    (b) => b.phones.includes(key) && isLiveFreeCall(b) && Math.abs(b.startMs - sessionAt) <= CAL_SAME_SLOT_TOLERANCE_MS,
  );
  return matches.find((b) => !!b.meetUrl) ?? matches[0] ?? null;
}

// ── The two rules for today's reminders (pure) ───────────────────────────────

/**
 * BK-03. The 24-hour reminders without the women whose booking is under six
 * hours old. No matching booking, or no creation time: kept, because a
 * reminder matters more than avoiding a repeat. A dropped one is planned again
 * by the next poll, so it goes once the booking is six hours old if it is
 * still due then.
 */
export function dropFreshBookings<T extends CallReminderCandidate>(
  candidates: readonly T[],
  bookings: readonly UpcomingBooking[] | null,
  now: number,
): { keep: T[]; dropped: number } {
  const keep = candidates.filter((c) => !isFreshBooking(bookingForSlot(bookings, c.phone, c.sessionAt)?.createdMs, now));
  return { keep, dropped: candidates.length - keep.length };
}

/**
 * WA-09. The 1-hour reminders without the calls that start in under 20
 * minutes, for the women `covers` says the 10-minute message reaches and whose
 * booking has a Meet link for it to carry. Everyone else is kept, as today.
 * Nothing is stamped for a dropped one.
 */
export function dropLateOneHour<T extends CallReminderCandidate>(
  candidates: readonly T[],
  opts: {
    bookings: readonly UpcomingBooking[] | null;
    now: number;
    covers: (c: T, booking: UpcomingBooking) => boolean;
  },
): { keep: T[]; dropped: number } {
  const keep = candidates.filter((c) => {
    if (c.sessionAt - opts.now >= LATE_1H_MINUTES * MIN) return true;
    const b = bookingForSlot(opts.bookings, c.phone, c.sessionAt);
    return !(b && isGoogleMeetUrl(b.meetUrl) && opts.covers(c, b));
  });
  return { keep, dropped: candidates.length - keep.length };
}

// ── The two call-anchored planners (pure) ────────────────────────────────────

export type Matched = { candidate: CallReminderCandidate; booking: UpcomingBooking };

export type MorningOfSkips = { outsideWindow: number; notToday: number; tooSoon: number; noUid: number; freshBooking: number };

/**
 * Who gets the morning-of message now. `candidates` are sheet rows whose slot
 * Cal.com confirms (planCallReminders); `bookings` gives each one its booking
 * uid and age.
 */
export function planMorningOf(opts: {
  candidates: readonly CallReminderCandidate[];
  bookings: readonly UpcomingBooking[] | null;
  now: number;
}): { sends: Matched[]; skipped: MorningOfSkips } {
  const { candidates, bookings, now } = opts;
  const skipped: MorningOfSkips = { outsideWindow: 0, notToday: 0, tooSoon: 0, noUid: 0, freshBooking: 0 };
  const sends: Matched[] = [];
  if (!inMorningOfWindow(now)) {
    skipped.outsideWindow = candidates.length;
    return { sends, skipped };
  }
  for (const candidate of candidates) {
    if (!sameIstDay(candidate.sessionAt, now)) {
      skipped.notToday++;
      continue;
    }
    if (candidate.sessionAt - now < MORNING_OF_MIN_LEAD_MS) {
      skipped.tooSoon++;
      continue;
    }
    const booking = bookingForSlot(bookings, candidate.phone, candidate.sessionAt);
    if (!booking) {
      skipped.noUid++;
      continue;
    }
    if (isFreshBooking(booking.createdMs, now)) {
      skipped.freshBooking++;
      continue;
    }
    sends.push({ candidate, booking });
  }
  return { sends, skipped };
}

export type Starting10mSkips = { notInWindow: number; noUid: number; noMeetLink: number };

/** Who gets the 10-minute message now: the call starts in more than 4 and at most 15 minutes, and has a Meet link. */
export function planStarting10m(opts: {
  candidates: readonly CallReminderCandidate[];
  bookings: readonly UpcomingBooking[] | null;
  now: number;
}): { sends: Matched[]; skipped: Starting10mSkips } {
  const { candidates, bookings, now } = opts;
  const skipped: Starting10mSkips = { notInWindow: 0, noUid: 0, noMeetLink: 0 };
  const sends: Matched[] = [];
  for (const candidate of candidates) {
    const until = candidate.sessionAt - now;
    if (!(until > STARTING_AFTER_MINUTES * MIN && until <= STARTING_WITHIN_MINUTES * MIN)) {
      skipped.notInWindow++;
      continue;
    }
    const booking = bookingForSlot(bookings, candidate.phone, candidate.sessionAt);
    if (!booking) {
      skipped.noUid++;
      continue;
    }
    if (!isGoogleMeetUrl(booking.meetUrl)) {
      skipped.noMeetLink++;
      continue;
    }
    sends.push({ candidate, booking });
  }
  return { sends, skipped };
}

// ── The no-show rebook (pure) ────────────────────────────────────────────────

export type NoShowMark = { uid: string; slotMs: number };

export type NoShowSkips = {
  /** Under 2 hours or over 24 hours since the slot. */
  notDue: number;
  /** Outside 09:00 to 21:00 IST: tried again by the next run. */
  outsideHours: number;
  /** Cal.com could not be read, or does not list this booking. */
  noBooking: number;
  /** Cancelled, moved away, another event, or not in the past. */
  notLive: number;
  /** She already has a live call coming. */
  rebooked: number;
  /** No Leads row with her number and a lead id: the button needs one. */
  noLeadId: number;
};

export type NoShowPick = { mark: NoShowMark; booking: UpcomingBooking; leadId: string; rowNumber: number; name: string; phone: string };

const cellOf = (row: string[] | undefined, i: number) => (i >= 0 ? String(row?.[i] ?? "").trim() : "");

/**
 * Who gets the no-show message now. `marks` are the calls he marked as not
 * joined; `bookings` are the poll's Cal.com bookings (the booking is found by
 * its uid); `rows` are the Leads rows already in memory (her newest row that
 * carries a lead id gives the button its link).
 */
export function planNoShowRebooks(opts: {
  marks: readonly NoShowMark[];
  bookings: readonly UpcomingBooking[] | null;
  rows: string[][];
  cols: { leadId: number; name: number; phone: number };
  activePhones: ReadonlySet<string> | null;
  now: number;
  civilHour: boolean;
}): { sends: NoShowPick[]; skipped: NoShowSkips } {
  const { marks, bookings, rows, cols, activePhones, now, civilHour } = opts;
  const skipped: NoShowSkips = { notDue: 0, outsideHours: 0, noBooking: 0, notLive: 0, rebooked: 0, noLeadId: 0 };
  const sends: NoShowPick[] = [];
  const seen = new Set<string>();
  for (const mark of marks) {
    if (!mark.uid || seen.has(mark.uid)) continue;
    seen.add(mark.uid);
    const since = now - mark.slotMs;
    if (!Number.isFinite(since) || since < NOSHOW_AFTER_MS || since > NOSHOW_UNTIL_MS) {
      skipped.notDue++;
      continue;
    }
    if (!civilHour) {
      skipped.outsideHours++;
      continue;
    }
    const booking = bookings?.find((b) => b.uid === mark.uid) ?? null;
    if (!booking || !activePhones) {
      skipped.noBooking++;
      continue;
    }
    if (!isLiveFreeCall(booking) || booking.startMs > now || !booking.phones.length) {
      skipped.notLive++;
      continue;
    }
    if (booking.phones.some((p) => activePhones.has(p))) {
      skipped.rebooked++;
      continue;
    }
    let pick: NoShowPick | null = null;
    for (let i = rows.length - 1; i >= 0 && !pick; i--) {
      const key = phoneKey(cellOf(rows[i], cols.phone));
      if (!key || !booking.phones.includes(key)) continue;
      const leadId = cellOf(rows[i], cols.leadId);
      if (!leadId) continue;
      pick = {
        mark,
        booking,
        leadId,
        rowNumber: i + 2,
        name: booking.name || cellOf(rows[i], cols.name),
        phone: cellOf(rows[i], cols.phone).replace(/\.0$/, "").replace(/\D/g, ""),
      };
    }
    if (!pick) {
      skipped.noLeadId++;
      continue;
    }
    sends.push(pick);
  }
  return { sends, skipped };
}

/** Live free calls whose slot started 2 to 24 hours ago: the calls a rebook message could follow. */
export function pastFreeCalls(bookings: readonly UpcomingBooking[] | null | undefined, now: number): UpcomingBooking[] {
  return (bookings ?? []).filter((b) => {
    const since = now - b.startMs;
    return isLiveFreeCall(b) && b.phones.length > 0 && since >= NOSHOW_AFTER_MS && since <= NOSHOW_UNTIL_MS;
  });
}

/**
 * Booking uid → did she attend, from the Calls tab rows (lib/crm-calls
 * parseCallRows): Fathom's recording or his Joined / No-show tap. A cell that
 * is not Y or N is left out. Two rows for one booking: Y wins.
 */
export function callOutcomesFrom(rows: readonly Pick<CallRow, "bookingUid" | "attended">[]): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const r of rows) {
    const uid = String(r.bookingUid ?? "").trim();
    const attended = String(r.attended ?? "").trim().toUpperCase();
    if (!uid || (attended !== "Y" && attended !== "N")) continue;
    if (attended === "Y" || !out.has(uid)) out.set(uid, attended === "Y");
  }
  return out;
}

export type NoShowCase = { uid: string; slotMs: number; name: string; /** The last ten digits. */ phone: string };

/**
 * PURE. For the dashboard's "Needs you": the calls no rebook message follows
 * on its own because lib/fathom-health says Fathom is not healthy. Each is a
 * live free call whose slot started 2 to 24 hours ago and that has no row in
 * the Calls tab (no recording, no tap from him). His Joined / No-show tap
 * (app/api/admin/call-outcome) settles it: No-show stores a mark, and the
 * rebook then goes the marked way. Empty while Fathom is healthy.
 */
export function noShowCasesForOwner(opts: {
  bookings: readonly UpcomingBooking[] | null | undefined;
  outcomes: ReadonlyMap<string, boolean>;
  healthy: boolean;
  now: number;
}): NoShowCase[] {
  if (opts.healthy) return [];
  return pastFreeCalls(opts.bookings, opts.now)
    .filter((b) => !opts.outcomes.has(b.uid))
    .map((b) => ({ uid: b.uid, slotMs: b.startMs, name: b.name, phone: b.phones[0] }));
}

// ── What one run will send ───────────────────────────────────────────────────

export type ShowUpSend = {
  stage: ShowUpStage;
  /** The Cal.com booking uid: the once-only key. */
  uid: string;
  phone: string;
  name: string;
  /** Her Leads row. */
  rowNumber: number;
  sessionAt: number;
  template: string;
  params: string[];
  /** The URL button's suffix (the no-show message: her lead id). */
  buttonParam?: string;
};

type StageCounts = {
  toSend: number;
  /** show_up_templates_approved is off (a dry run only: a live run does not plan the stage). */
  notApproved: number;
  /** The stage's switch does not cover her. */
  modeOff: number;
  /** His own alert number, not as one of his test identities. */
  ownerNumber: number;
  /** This booking already had this message. */
  alreadySent: number;
  /** She replied STOP. */
  optedOut: number;
  /** The STOP list or his do-not-message list could not be read, and the template is not on the Utility list yet. */
  held: number;
  /** A #131049 block in the last 24 hours (lib/wa-cap), marketing templates only. */
  capHeld: number;
};

export type ShowUpSummary = {
  /** The three switches as read this run. Null: not read (nothing could be due, or no need). */
  modes: { starting_10m: SendMode; morning_of: SendMode; noshow_rebook: SendMode } | null;
  /** show_up_templates_approved as read this run. Null: not read. */
  approved: boolean | null;
  /** 24-hour reminders not sent this run: the booking is under six hours old. */
  freshBooking: number;
  /** 1-hour reminders not sent: under 20 minutes left, the 10-minute message carries the link. */
  late1h: number;
  starting10m: StageCounts & { noUid: number; noMeetLink: number };
  morningOf: StageCounts & { noUid: number; freshBooking: number };
  noShow: StageCounts &
    NoShowSkips & {
      /** Calls he marked as not joined. Null: not read. */
      marks: number | null;
      /** Calls he did not mark, 2 to 24 hours after the slot (the Fathom way in). Null: not looked at. */
      auto: number | null;
      testIdentity: number;
      /** The Fathom way in, held: lib/fathom-health says Fathom is not healthy. */
      fathomUnhealthy: number;
      /** The Fathom way in, held: the Calls tab could not be read. */
      outcomeUnknown: number;
      /** The Fathom way in, not sent: the Calls tab says she attended. */
      attended: number;
    };
};

export type ShowUpRun = {
  /** The 24-hour and 1-hour lists the poll goes on with. */
  call24: CallReminderCandidate[];
  call1: CallReminderCandidate[];
  starting10m: ShowUpSend[];
  morningOf: ShowUpSend[];
  noShow: ShowUpSend[];
  summary: ShowUpSummary;
};

const stageCounts = (): StageCounts => ({ toSend: 0, notApproved: 0, modeOff: 0, ownerNumber: 0, alreadySent: 0, optedOut: 0, held: 0, capHeld: 0 });

function emptyRun(call24: CallReminderCandidate[], call1: CallReminderCandidate[]): ShowUpRun {
  return {
    call24,
    call1,
    starting10m: [],
    morningOf: [],
    noShow: [],
    summary: {
      modes: null,
      approved: null,
      freshBooking: 0,
      late1h: 0,
      starting10m: { ...stageCounts(), noUid: 0, noMeetLink: 0 },
      morningOf: { ...stageCounts(), noUid: 0, freshBooking: 0 },
      noShow: {
        ...stageCounts(),
        marks: null,
        auto: null,
        notDue: 0,
        outsideHours: 0,
        noBooking: 0,
        notLive: 0,
        rebooked: 0,
        noLeadId: 0,
        testIdentity: 0,
        fathomUnhealthy: 0,
        outcomeUnknown: 0,
        attended: 0,
      },
    },
  };
}

/** Every planned send of the run (each has `phone`), for the poll's one opt-out read. */
export function showUpSends(run: ShowUpRun): ShowUpSend[] {
  return [...run.starting10m, ...run.morningOf, ...run.noShow];
}

export type ShowUpInput = {
  rows: string[][];
  cols: Omit<CallReminderColumns, "reminderSent">;
  /** The Leads column that holds her lead id. */
  leadIdCol: number;
  now: number;
  /** A dry run plans a stage even when its switch is off, so the counts show why nobody is listed. */
  dryRun: boolean;
  gate: CallReminderCalGate | null;
  /** The raw Cal.com bookings the poll already read. Null: Cal.com was not readable. */
  raw: readonly unknown[] | null;
  /** Phone keys with a live call coming (the poll's Cal.com state). */
  activePhones: ReadonlySet<string> | null;
  /** The 24-hour and 1-hour reminders the poll planned. */
  call24: CallReminderCandidate[];
  call1: CallReminderCandidate[];
};

export type ShowUpDeps = {
  /** lib/send-modes readModes: never throws, unreadable reads as off. */
  readModes: () => Promise<Modes>;
  db: () => Promise<D1Database | null>;
  /** For the tests. Default: lib/automation-flags readFlags on `db`, where unreadable reads as off. */
  readFlags?: () => Promise<Flags>;
  /** For the tests. Default: lib/fathom-health fathomHealthy. */
  fathomHealthy?: (now: number) => Promise<boolean>;
  /**
   * Booking uid → did she attend, from the Calls tab (callOutcomesFrom). Null:
   * it could not be read. Not given: no rebook goes the Fathom way, only for
   * the calls he marked. Asked only when such a rebook is otherwise ready to go.
   */
  readCallOutcomes?: () => Promise<ReadonlyMap<string, boolean> | null>;
  /** lib/owner-alert ownerAlertPhone(): "" when unset. */
  ownerAlertPhone?: string;
  /** For the tests; the live check reads OWNER_TEST_EMAILS. */
  ownerEmails?: string[];
  warn?: (line: string) => void;
};

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Plan the run: apply the two reminder rules and list who gets each of the
 * three messages. Reads the switches and the approval flag once, and D1 at
 * most three times more (calls he marked as not joined; which planned
 * bookings already had their message, for the call-anchored stages and for
 * the Fathom way in), and only when something could be due. Fathom's health
 * and the Calls tab are asked only for a rebook that is otherwise ready to go.
 * Makes no Cal.com call: it works from the bookings the poll already read.
 * Sends nothing, claims nothing. NEVER THROWS: on any failure the reminders
 * come back as they went in and no show-up message is planned.
 */
export async function prepareShowUp(input: ShowUpInput, deps: ShowUpDeps): Promise<ShowUpRun> {
  const warn = deps.warn ?? ((l: string) => console.warn(l));
  const run = emptyRun(input.call24, input.call1);
  try {
    const { now } = input;
    let read: UpcomingBooking[] | null | undefined;
    const bookings = () => (read === undefined ? (read = showUpBookings(input.raw)) : read);

    if (input.call24.length) {
      const r = dropFreshBookings(input.call24, bookings(), now);
      run.call24 = r.keep;
      run.summary.freshBooking = r.dropped;
    }

    const morning = inMorningOfWindow(now);
    const soon = callStartsWithin(input.gate, now, STARTING_WITHIN_MINUTES);
    const late = input.call1.some((c) => c.sessionAt - now < LATE_1H_MINUTES * MIN);
    const civilHour = isWithinSendingHoursIST(now);
    // Nothing can be due: no D1 read, no pass over the sheet. A planned 24-hour
    // reminder needs the switches too, for the message limit (lib/message-limit).
    if (!morning && !soon && !late && !civilHour && !run.call24.length && !input.dryRun) return run;

    let db: D1Database | null | undefined;
    const ledger = async () => (db === undefined ? (db = await deps.db().catch(() => null)) : db);

    const [modes, flags] = await Promise.all([
      deps.readModes(),
      (deps.readFlags ? deps.readFlags() : ledger().then((d) => readFlags(d))).catch(() => defaultFlags()),
    ]);
    run.summary.modes = { starting_10m: modes.starting_10m, morning_of: modes.morning_of, noshow_rebook: modes.noshow_rebook };
    const approved = flags.show_up_templates_approved === true;
    run.summary.approved = approved;
    const planned = (stage: ShowUpStage) => (approved && modes[SHOW_UP_STAGES[stage].mode] !== "off") || input.dryRun;

    const ownerKey = phoneKey(deps.ownerAlertPhone ?? "");
    const emailOfRow = (rowNumber: number) => cellOf(input.rows[rowNumber - 2], input.cols.email ?? -1);
    /** May this stage's message go to her? Counts why not. */
    const reaches = (stage: ShowUpStage, counts: StageCounts, who: { name: string; email: string; phone: string }): boolean => {
      if (!approved) {
        counts.notApproved++;
        return false;
      }
      if (!modeCovers(modes[SHOW_UP_STAGES[stage].mode], who, deps.ownerEmails)) {
        counts.modeOff++;
        return false;
      }
      if (ownerKey && phoneKey(who.phone) === ownerKey && !isOwnerTestIdentity(who, deps.ownerEmails)) {
        counts.ownerNumber++;
        return false;
      }
      return true;
    };
    const whoOf = (m: Matched) => ({
      name: m.candidate.name || m.booking.name,
      email: m.booking.email || emailOfRow(m.candidate.rowNumber),
      phone: m.candidate.phone,
    });

    if (late && approved && modes.starting_10m !== "off") {
      const r = dropLateOneHour(input.call1, {
        bookings: bookings(),
        now,
        covers: (c, b) =>
          modeCovers(modes.starting_10m, { name: c.name || b.name, email: b.email || emailOfRow(c.rowNumber), phone: c.phone }, deps.ownerEmails),
      });
      run.call1 = r.keep;
      run.summary.late1h = r.dropped;
    }

    const wantMorning = morning && planned("morning_of");
    const wantSoon = soon && planned("starting_10m");
    if ((wantMorning || wantSoon) && input.gate) {
      // One more pass over rows already in memory: every confirmed call in the
      // next 16 hours, with no stamp column (D1 remembers these messages).
      const base = planCallReminders({
        rows: input.rows,
        cols: { ...input.cols, reminderSent: -1 },
        now,
        withinHours: SHOW_UP_BASE_HOURS,
        notWithinHours: 0,
        limit: input.rows.length,
        cal: input.gate,
      }).candidates;
      if (wantSoon) {
        const p = planStarting10m({ candidates: base, bookings: bookings(), now });
        const counts = run.summary.starting10m;
        counts.noUid = p.skipped.noUid;
        counts.noMeetLink = p.skipped.noMeetLink;
        for (const m of p.sends) {
          if (!reaches("starting_10m", counts, whoOf(m))) continue;
          run.starting10m.push({
            stage: "starting_10m",
            uid: m.booking.uid,
            phone: m.candidate.phone,
            name: m.candidate.name,
            rowNumber: m.candidate.rowNumber,
            sessionAt: m.candidate.sessionAt,
            template: STARTING_10M_TEMPLATE,
            params: [firstNameOf(m.candidate.name || m.booking.name), String(m.booking.meetUrl ?? "").trim()],
          });
        }
      }
      if (wantMorning) {
        const p = planMorningOf({ candidates: base, bookings: bookings(), now });
        const counts = run.summary.morningOf;
        counts.noUid = p.skipped.noUid;
        counts.freshBooking = p.skipped.freshBooking;
        for (const m of p.sends) {
          if (!reaches("morning_of", counts, whoOf(m))) continue;
          run.morningOf.push({
            stage: "morning_of",
            uid: m.booking.uid,
            phone: m.candidate.phone,
            name: m.candidate.name,
            rowNumber: m.candidate.rowNumber,
            sessionAt: m.candidate.sessionAt,
            template: MORNING_OF_TEMPLATE,
            // The template's own words say "IST": the time goes in without it.
            params: [firstNameOf(m.candidate.name || m.booking.name), formatSessionTimeIST(m.candidate.sessionAt)],
          });
        }
      }
    }

    // Bookings that already had their message leave the plan here, so they do
    // not take a place in the run's send budget on every poll of the window.
    const callAnchored = [...run.starting10m, ...run.morningOf];
    if (callAnchored.length) {
      const had = await readShowUpClaims(
        await ledger(),
        callAnchored.map((s) => s.uid),
        [STARTING_10M_KIND, MORNING_OF_KIND],
      );
      if (had) {
        const fresh = (s: ShowUpSend) => !had.has(claimKey(SHOW_UP_STAGES[s.stage].claimKind, s.uid));
        run.summary.starting10m.alreadySent = run.starting10m.filter((s) => !fresh(s)).length;
        run.summary.morningOf.alreadySent = run.morningOf.filter((s) => !fresh(s)).length;
        run.starting10m = run.starting10m.filter(fresh);
        run.morningOf = run.morningOf.filter(fresh);
      }
      // Unreadable: the lists stand, and the claim before each send still decides.
    }

    if ((civilHour || input.dryRun) && planned("noshow_rebook")) {
      const marks = await readNoShowMarks(await ledger(), now);
      const counts = run.summary.noShow;
      counts.marks = marks ? marks.length : null;
      // The calls he did not mark. Without the ledger nothing could be claimed, so they wait too.
      const marked = new Set((marks ?? []).map((m) => m.uid));
      const auto: NoShowMark[] = marks
        ? pastFreeCalls(bookings(), now)
            .filter((b) => !marked.has(b.uid))
            .map((b) => ({ uid: b.uid, slotMs: b.startMs }))
        : [];
      counts.auto = marks && bookings() ? auto.length : null;
      const autoUids = new Set(auto.map((m) => m.uid));
      const pending: ShowUpSend[] = [];
      if (marks?.length || auto.length) {
        const p = planNoShowRebooks({
          marks: [...(marks ?? []), ...auto],
          bookings: bookings(),
          rows: input.rows,
          cols: { leadId: input.leadIdCol, name: input.cols.name, phone: input.cols.phone },
          activePhones: input.activePhones,
          now,
          civilHour,
        });
        Object.assign(counts, p.skipped);
        for (const pick of p.sends) {
          const who = { name: pick.name, email: pick.booking.email || emailOfRow(pick.rowNumber), phone: pick.phone };
          if (!reaches("noshow_rebook", counts, who)) continue;
          // With the switch on for everyone, his own test bookings are left out.
          if (modes.noshow_rebook === "on" && isOwnerTestIdentity(who, deps.ownerEmails)) {
            counts.testIdentity++;
            continue;
          }
          (autoUids.has(pick.mark.uid) ? pending : run.noShow).push({
            stage: "noshow_rebook",
            uid: pick.mark.uid,
            phone: pick.phone,
            name: pick.name,
            rowNumber: pick.rowNumber,
            sessionAt: pick.mark.slotMs,
            template: NOSHOW_REBOOK_TEMPLATE,
            params: [firstNameOf(pick.name)],
            buttonParam: pick.leadId,
          });
        }
      }
      // The Fathom way in: once per booking, then only with Fathom healthy and
      // nothing in the Calls tab saying she attended.
      const fathomWay = async (): Promise<ShowUpSend[]> => {
        const had = await readShowUpClaims(await ledger(), pending.map((s) => s.uid), [NOSHOW_REBOOK_KIND]);
        const ready = had ? pending.filter((s) => !had.has(claimKey(NOSHOW_REBOOK_KIND, s.uid))) : pending;
        counts.alreadySent += pending.length - ready.length;
        if (!ready.length) return [];
        if (!(await (deps.fathomHealthy ?? fathomHealthy)(now).catch(() => false))) {
          counts.fathomUnhealthy = ready.length;
          return [];
        }
        const outcomes = deps.readCallOutcomes ? await deps.readCallOutcomes().catch(() => null) : null;
        if (!outcomes) {
          counts.outcomeUnknown = ready.length;
          return [];
        }
        const notAttended = ready.filter((s) => outcomes.get(s.uid) !== true);
        counts.attended = ready.length - notAttended.length;
        return notAttended;
      };
      if (pending.length) run.noShow.push(...(await fathomWay()));
    }

    countToSend(run);
    return run;
  } catch (err) {
    warn(`[show-up] planning failed, no show-up message this run: ${errText(err)}`);
    return emptyRun(input.call24, input.call1);
  }
}

function countToSend(run: ShowUpRun): void {
  run.summary.starting10m.toSend = run.starting10m.length;
  run.summary.morningOf.toSend = run.morningOf.length;
  run.summary.noShow.toSend = run.noShow.length;
}

/**
 * Drop the women who replied STOP, with the poll's ONE opt-out read (a set of
 * last-ten-digit numbers, or null when it could not be read). Each stage is
 * treated as its template's kind (showUpSendKind). With `messagesOffUnread`
 * his do-not-message list could not be read: the marketing stages are held,
 * as for an unreadable STOP list. Changes `run` in place.
 */
export function settleShowUpOptOut(run: ShowUpRun, optedOut: ReadonlySet<string> | null, messagesOffUnread = false): ShowUpRun {
  const settle = (list: ShowUpSend[], stage: ShowUpStage, counts: StageCounts): ShowUpSend[] => {
    const kind = showUpSendKind(SHOW_UP_STAGES[stage].template);
    const r = applyOptOut(list, optedOut, kind);
    const hold = messagesOffUnread ? applyOptOut(r.keep, null, kind) : { keep: r.keep, held: 0 };
    counts.optedOut = r.optedOut;
    counts.held = r.held + hold.held;
    return hold.keep;
  };
  run.starting10m = settle(run.starting10m, "starting_10m", run.summary.starting10m);
  run.morningOf = settle(run.morningOf, "morning_of", run.summary.morningOf);
  run.noShow = settle(run.noShow, "noshow_rebook", run.summary.noShow);
  countToSend(run);
  return run;
}

/** Last-ten-digit numbers of the planned sends whose template is marketing: who the poll's one hold read must cover. */
export function showUpMarketingPhones(run: ShowUpRun): string[] {
  return (["starting_10m", "morning_of", "noshow_rebook"] as const).flatMap((stage) => {
    if (showUpSendKind(SHOW_UP_STAGES[stage].template) !== "marketing") return [];
    const list = stage === "starting_10m" ? run.starting10m : stage === "morning_of" ? run.morningOf : run.noShow;
    return list.map((s) => s.phone);
  });
}

/**
 * The 24-hour hold after a #131049 block (lib/wa-cap, WA-10). `held` is the
 * set from the poll's one readCapHold. A stage whose template is on the
 * Utility list is never held; a held send is dropped (not claimed, not sent,
 * no budget) and counted, and comes back on a later run. Changes `run` in place.
 */
export function settleShowUpCap(run: ShowUpRun, held: ReadonlySet<string>): ShowUpRun {
  const settle = (list: ShowUpSend[], stage: ShowUpStage, counts: StageCounts): ShowUpSend[] => {
    if (showUpSendKind(SHOW_UP_STAGES[stage].template) !== "marketing") return list;
    const r = splitByCap(list, held);
    counts.capHeld = r.held.length;
    return r.keep;
  };
  run.starting10m = settle(run.starting10m, "starting_10m", run.summary.starting10m);
  run.morningOf = settle(run.morningOf, "morning_of", run.summary.morningOf);
  run.noShow = settle(run.noShow, "noshow_rebook", run.summary.noShow);
  countToSend(run);
  return run;
}

/** The dry run's lists, in the shape of the poll's wouldRemindCall1h, and the skip counts. */
export function showUpDryRun(run: ShowUpRun, now: number) {
  const describe = (s: ShowUpSend) => ({
    row: s.rowNumber,
    name: s.name,
    phone: `***${s.phone.slice(-4)}`,
    sessionTimeIST: formatSessionTimeIST(s.sessionAt),
    hoursUntil: Math.round(((s.sessionAt - now) / HOUR) * 10) / 10,
    wouldUseTemplate: s.template,
  });
  const s = run.summary;
  return {
    wouldSendStarting10m: run.starting10m.map(describe),
    wouldSendMorningOf: run.morningOf.map(describe),
    wouldRebookNoShow: run.noShow.map(describe),
    showUpSkipped: {
      freshBooking: s.freshBooking + s.morningOf.freshBooking,
      noUid: s.starting10m.noUid + s.morningOf.noUid + s.noShow.noBooking,
      noMeetLink: s.starting10m.noMeetLink,
      notApproved: s.starting10m.notApproved + s.morningOf.notApproved + s.noShow.notApproved,
      modeOff: s.starting10m.modeOff + s.morningOf.modeOff + s.noShow.modeOff,
      fathomUnhealthy: s.noShow.fathomUnhealthy,
    },
  };
}

// ── D1 ───────────────────────────────────────────────────────────────────────

/** Same statement as migrations/0029_booking_claims_kind_at.sql (a test holds the two together). */
export const BOOKING_CLAIMS_KIND_AT_INDEX_SQL =
  "CREATE INDEX IF NOT EXISTS idx_booking_claims_kind_at ON booking_claims (kind, at)";

const D1_TIMEOUT_MS = 2000;
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const claimKey = (kind: string, uid: string) => `${kind}|${uid}`;

/**
 * Which of these bookings already hold a claim of one of these kinds, as
 * "kind|uid". Null when the ledger is missing or did not answer. A read only:
 * it creates nothing. Never throws.
 */
export async function readShowUpClaims(db: D1Database | null, uids: string[], kinds: string[]): Promise<Set<string> | null> {
  if (!db) return null;
  const list = [...new Set(uids.map((u) => String(u ?? "").trim()).filter(Boolean))].slice(0, 80);
  if (!list.length || !kinds.length) return new Set();
  try {
    const kindMarks = kinds.map((_, i) => `?${i + 1}`).join(", ");
    const uidMarks = list.map((_, i) => `?${i + 1 + kinds.length}`).join(", ");
    const r = await within(
      D1_TIMEOUT_MS,
      db
        .prepare(`SELECT uid, kind FROM booking_claims WHERE kind IN (${kindMarks}) AND uid IN (${uidMarks})`)
        .bind(...kinds, ...list)
        .all<{ uid: string; kind: string }>(),
    );
    return new Set((r?.results ?? []).map((row) => claimKey(String(row.kind), String(row.uid))));
  } catch (err) {
    console.warn("[show-up] claims read failed (the claim before each send still decides):", errText(err));
    return null;
  }
}

/**
 * The calls he marked as not joined whose slot was 2 to 24 hours ago and that
 * have not had the rebook message, oldest first. Null when the ledger is
 * missing or did not answer: nothing is sent this run. A read only. Never
 * throws.
 */
export async function readNoShowMarks(db: D1Database | null, now: number): Promise<NoShowMark[] | null> {
  if (!db) return null;
  try {
    const r = await within(
      D1_TIMEOUT_MS,
      db
        .prepare(
          `SELECT m.uid AS uid, m.at AS at FROM booking_claims m
           WHERE m.kind = ?1 AND m.at >= ?2 AND m.at <= ?3
             AND NOT EXISTS (SELECT 1 FROM booking_claims r WHERE r.uid = m.uid AND r.kind = ?4)
           ORDER BY m.at LIMIT ?5`,
        )
        .bind(NOSHOW_MARKED_KIND, now - NOSHOW_UNTIL_MS, now - NOSHOW_AFTER_MS, NOSHOW_REBOOK_KIND, NOSHOW_READ_LIMIT)
        .all<{ uid: string; at: number }>(),
    );
    return (r?.results ?? []).map((row) => ({ uid: String(row.uid), slotMs: Number(row.at) }));
  } catch (err) {
    console.warn("[show-up] no-show marks read failed (none sent this run):", errText(err));
    return null;
  }
}

const indexedDbs = new WeakSet<D1Database>();

export type NoShowMarkResult = "marked" | "already" | "cleared" | "no_slot" | "no_ledger";

/**
 * Remember (attended false) or forget (attended true) that he marked this
 * booking as not joined. Called by /api/admin/call-outcome after its response.
 * The row's `at` is the SLOT START from `occurredAt`, not the time of the tap.
 * A slot that cannot be read stores nothing, so no message can follow. Never
 * throws.
 */
export async function recordNoShowMark(
  input: { uid: string; attended: boolean; occurredAt: string | null | undefined },
  deps: { db: () => Promise<D1Database | null> },
): Promise<NoShowMarkResult> {
  try {
    const uid = String(input.uid ?? "").trim();
    const db = uid ? await deps.db().catch(() => null) : null;
    if (!db) return "no_ledger";
    if (input.attended) {
      // A corrected mark: she did join, so the rebook message must not go.
      return (await releaseKind(db, uid, NOSHOW_MARKED_KIND)) ? "cleared" : "no_ledger";
    }
    const slotMs = Date.parse(String(input.occurredAt ?? ""));
    if (!Number.isFinite(slotMs)) {
      console.warn("[show-up] no-show not stored: the call time could not be read");
      return "no_slot";
    }
    if (!indexedDbs.has(db)) {
      // The poll reads marks by kind and time; the index keeps that read small.
      await within(D1_TIMEOUT_MS, db.batch([...PRECALL_CLAIMS_DDL, BOOKING_CLAIMS_KIND_AT_INDEX_SQL].map((sql) => db.prepare(sql))))
        .then(() => indexedDbs.add(db))
        .catch((err) => console.warn("[show-up] index not created (the read still works):", errText(err)));
    }
    const claim = await claimKind(db, uid, NOSHOW_MARKED_KIND, slotMs);
    return claim === "claimed" ? "marked" : claim === "duplicate" ? "already" : "no_ledger";
  } catch (err) {
    console.error("[show-up] no-show mark failed (swallowed):", errText(err));
    return "no_ledger";
  }
}

// ── Sending one stage (I/O injected) ─────────────────────────────────────────

export type ShowUpResult = { job: string; row: number; phone: string; sent: boolean; template?: string; detail?: string };

export type ShowUpStageDeps = {
  /** The poll's send budget: false means this run has none left. */
  takeSend: () => boolean;
  db: () => Promise<D1Database | null>;
  send: (s: ShowUpSend) => Promise<SendOutcome>;
  /** lib/whatsapp isTemplateConfigError: the template is not approved, or its parameters do not fit. */
  isConfigError: (error: string | undefined) => boolean;
  now?: () => number;
  log?: (line: string) => void;
  warn?: (line: string) => void;
};

/**
 * Meta answered and said no ("<code>: <message>", lib/whatsapp), or nothing
 * was attempted: the message did not go, so the claim can be freed. Anything
 * else (a timeout, a throw after Meta accepted, a 5xx answer with no code of
 * Meta's own) is unknown and keeps the
 * claim: it must never go twice.
 */
export function sendDidNotGo(r: SendOutcome): boolean {
  return !r.sent && (!!r.skipped || /^\s*(?!5\d\d:)\d+:/.test(r.error ?? ""));
}

/**
 * Send one stage's list, in order: ask the budget, claim the booking, send.
 * Out of budget: left unclaimed for the next poll. Claim not won: no send.
 * Template not sendable: claim freed, the rest of the stage waits for the
 * next run. Never throws.
 */
export async function runShowUpStage(sends: readonly ShowUpSend[], deps: ShowUpStageDeps): Promise<ShowUpResult[]> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const warn = deps.warn ?? ((l: string) => console.warn(l));
  const results: ShowUpResult[] = [];
  if (!sends.length) return results;
  let db: D1Database | null = null;
  try {
    db = await deps.db().catch(() => null);
  } catch {
    db = null;
  }
  for (const s of sends) {
    const phone = `***${s.phone.slice(-4)}`;
    const kind = SHOW_UP_STAGES[s.stage].claimKind;
    try {
      if (!deps.takeSend()) continue;
      const claim = await claimKind(db, s.uid, kind, (deps.now ?? Date.now)());
      if (claim === "duplicate") {
        log(`[show-up] ${s.stage} ${phone} already sent for this booking`);
        continue;
      }
      if (claim !== "claimed") {
        warn(`[show-up] ${s.stage} ${phone} not sent: no ledger to claim it in`);
        results.push({ job: s.stage, row: s.rowNumber, phone, sent: false, template: s.template, detail: "not claimed: no ledger" });
        continue;
      }
      const r = await deps.send(s).catch((e): SendOutcome => ({ sent: false, error: errText(e) }));
      results.push({ job: s.stage, row: s.rowNumber, phone, sent: r.sent, template: s.template, detail: r.error || r.skipped });
      if (r.sent) continue;
      if (sendDidNotGo(r)) await releaseKind(db, s.uid, kind);
      if (deps.isConfigError(r.error)) {
        warn(`[show-up] ${s.template} not sendable yet (${r.error}): stage halted for this run`);
        break;
      }
    } catch (err) {
      warn(`[show-up] ${s.stage} ${phone} threw (swallowed): ${errText(err)}`);
    }
  }
  return results;
}
