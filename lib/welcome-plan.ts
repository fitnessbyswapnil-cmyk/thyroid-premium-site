/**
 * The first WhatsApp after the quiz (her result), sent a few minutes AFTER the
 * quiz instead of the instant she submits her details, and only if she has not
 * booked in the meantime.
 *
 * Which template (2-Dec-2026): assessment_result_v1, UTILITY, approved that
 * day. It used to be welcome_lead_score_v2, MARKETING, and Meta's per-person
 * marketing cap (#131049) withheld 62 of the 89 sent to real leads between
 * 8-Sep and 2-Nov. Utility templates are outside that cap. The marketing one
 * is kept only as a fallback for a template config error (sendQuizResult in
 * lib/whatsapp.ts). docs/templates/approved/assessment_result_v1.md has the wording
 * rules; never add a booking line to it, or Meta re-labels it marketing. Since
 * 7-Dec-2026 assessment_result_v2 (premium copy, same params) is sent.
 *
 * Why it moved (1-Dec-2026). The welcome reads "your score is 43/100 … Book
 * your 1-1 thyroid consultation". It used to go out from /api/quiz-lead the
 * moment the gate was submitted. A woman who books straight away, which is
 * what the page asks her to do, picks a slot within a minute or two, so the
 * welcome and booking_confirmed_free_v2 reach her together: "book your call"
 * next to "your call is confirmed". On the owner's E2E test both landed in the
 * same second. The welcome is MARKETING and the confirmation is UTILITY, so
 * Meta may even deliver the welcome second.
 *
 * Now quiz-lead stamps her row "due" in the Welcome column and the five-minute
 * poll (/api/cron/payment-reminder, called by cron-job.org) sends it once the
 * row is WELCOME_DELAY_MINUTES old. If she booked first, the row is stamped
 * "booked" and nothing is sent: booking_confirmed_free_v2 is the message she
 * needs. A woman who has not booked still hears from us within ~15 minutes,
 * which keeps the reason the welcome exists (leads used to wait 2-9 hours for
 * a manual message, by which time the pain had faded).
 *
 * A HELD WELCOME IS SENT LATE, NOT DROPPED (12-Dec-2026). A welcome can be held
 * past its first hours: Cal.com unreadable (the gate fails closed), the STOP
 * list unreadable, the run's send budget, a poll that did not run. It used to
 * be stamped "expired" after six hours on the idea that the next-morning nudge
 * takes over. That nudge never reaches a "not now" woman (FREE_NUDGE_STAGE1
 * leaves her out; her first nudge is day 3) or a money-gated one (no nudge at
 * all), so she heard nothing for 72 hours or more. Now a held welcome stays
 * due: inside WELCOME_ANY_HOUR_HOURS it goes at any hour, after that only in
 * sending hours (09:00 to 21:00 IST), and it expires WELCOME_NUDGE_GAP_HOURS
 * before the first booking nudge that can reach her, so the two never land
 * together (welcomeMaxAgeHours).
 *
 * Pure: no I/O, so the tests run it on plain arrays.
 */
import {
  phoneKey,
  parseSheetTime,
  isWithinSendingHoursIST,
  FREE_NUDGE_RECENT_BOOKING_DAYS,
  FREE_NUDGE_STAGE1_MIN_HOURS,
  FREE_NUDGE_STAGE2_MIN_HOURS,
  type FreeNudgeCalGate,
} from "./reminder-plan.ts";
import { isMoneyGated, isNurtureGated } from "./decode-gate.ts";

export const WELCOME_HEADER = "Welcome";
export const WELCOME_AT_HEADER = "Welcome At";

/** What quiz-lead writes. The only value this planner acts on. */
export const WELCOME_DUE = "due";
/** Outcomes written back by the cron. Anything but "due" settles the row. */
export const WELCOME_SENT = "Y";
export const WELCOME_BOOKED = "booked";
export const WELCOME_DUPLICATE = "dup";
export const WELCOME_EXPIRED = "expired";
export const WELCOME_OPTED_OUT = "optout";
/** A due row the poll can never send to. Settled so it does not sit "due". */
export const WELCOME_NO_PHONE = "skipped: no phone";
export const WELCOME_NO_TIME = "skipped: no time";

/**
 * Minutes after the quiz before the welcome may go. The poll runs every five
 * minutes, so she hears from us 10 to 15 minutes after the quiz. Both E2E
 * bookings on 1-Dec were made under a minute after the quiz; a slower woman
 * who is still choosing a slot at minute 10 gets the welcome as a nudge, which
 * is what it is for.
 */
export const WELCOME_DELAY_MINUTES = 10;

/**
 * Inside this many hours of her quiz a held welcome goes at any hour, as the
 * welcome always has: it answers what she has just done. Older, it waits for
 * sending hours.
 */
export const WELCOME_ANY_HOUR_HOURS = 6;

/** A late welcome stops this many hours before the first booking nudge that can reach her. */
export const WELCOME_NUDGE_GAP_HOURS = 6;

/**
 * After this the welcome is not sent at all and the row is settled
 * "expired", for a woman the next-morning nudge reaches (FREE_NUDGE_STAGE1,
 * 20 h): 14 hours. A "not now" or money-gated woman keeps hers longer
 * (WELCOME_NURTURE_MAX_AGE_HOURS).
 */
export const WELCOME_MAX_AGE_HOURS = FREE_NUDGE_STAGE1_MIN_HOURS - WELCOME_NUDGE_GAP_HOURS;

/**
 * The same for a woman stage 1 never reaches: "not now" (her first nudge is
 * the day-3 one, FREE_NUDGE_STAGE2) and money-gated (no nudge at all, her
 * result is her only message): 66 hours.
 */
export const WELCOME_NURTURE_MAX_AGE_HOURS = FREE_NUDGE_STAGE2_MIN_HOURS - WELCOME_NUDGE_GAP_HOURS;

/** How old a due welcome may be before it is settled "expired", from her Gate Outcome cell. */
export function welcomeMaxAgeHours(gateOutcome: string, eligibleMaxAgeHours: number = WELCOME_MAX_AGE_HOURS): number {
  return isNurtureGated(gateOutcome) || isMoneyGated(gateOutcome) ? WELCOME_NURTURE_MAX_AGE_HOURS : eligibleMaxAgeHours;
}

/** One welcome per woman per day, however many times she retakes the quiz. */
export const WELCOME_REPEAT_HOURS = 24;

/**
 * Workers free plan: 50 subrequests per run. A welcome costs about five (the
 * Graph send plus the Messages-tab mirror the coach reads in /inbox), and the
 * same run may also carry call reminders and nudges. Three per run is 36 an
 * hour at the five-minute poll, far above the quiz rate.
 */
export const WELCOME_LIMIT = 3;

export type WelcomeColumns = {
  leadId: number;
  name: number;
  phone: number;
  /** Column A, "Timestamp", written by quiz-lead when it creates the row. */
  createdAt: number;
  bookingStatus: number;
  sessionDate: number;
  email: number;
  welcome: number;
  /** "Thyroid Score": the number she saw on screen. -1 when absent. */
  score: number;
  /** "Blockers": how many of the seven her answers flagged. -1 when absent. */
  markers: number;
  /** "Gate Outcome" (lib/decode-gate.ts). -1 or absent: nobody is result-only. */
  gateOutcome?: number;
};

export type WelcomeCandidate = {
  rowNumber: number;
  name: string;
  phone: string;
  leadId: string;
  score: string;
  markers: string;
  ageMinutes: number;
  /** When she took the quiz (epoch ms): the date her result message names. */
  createdAt: number;
  /**
   * She answered "Not right now" to the budget question (nurture_money). She
   * still gets her result, because assessment_result_v2 is her result and
   * nothing else: no booking line, and its "View my result" button opens a
   * page that shows her no booking. What she must not get is either marketing
   * fallback, which asks for the call (sendQuizResult's resultOnly).
   */
  resultOnly: boolean;
};

export type WelcomeSettle = {
  rowNumber: number;
  outcome:
    | typeof WELCOME_BOOKED
    | typeof WELCOME_DUPLICATE
    | typeof WELCOME_EXPIRED
    | typeof WELCOME_NO_PHONE
    | typeof WELCOME_NO_TIME;
};

export type WelcomeSkips = {
  /** Due, but she already has a booking: stamped "booked", nothing sent. */
  booked: number;
  /** Due, but another row of hers is fresher or was welcomed today. */
  duplicate: number;
  /** Due, but older than welcomeMaxAgeHours. Stamped "expired". */
  expired: number;
  /** Due, still inside the delay. Picked up by a later poll. */
  tooNew: number;
  /** Due, past WELCOME_ANY_HOUR_HOURS and outside sending hours. Left due for the morning. */
  waitsForDay: number;
  noPhone: number;
  unparseableTime: number;
  /** Would be sent, but Cal.com could not be read in full, so she is held for
   *  the next poll rather than risk "book your call" after she booked. */
  calUnavailable: number;
  overCap: number;
};

export type WelcomePlan = {
  candidates: WelcomeCandidate[];
  /** Rows to stamp with a final outcome this run, nothing sent to them. */
  settle: WelcomeSettle[];
  skipped: WelcomeSkips;
  /** Rows whose Welcome cell is "due". */
  due: number;
};

const cell = (row: string[], i: number): string => (i < 0 ? "" : String(row?.[i] ?? "").trim());

export function planDelayedWelcomes(opts: {
  rows: string[][];
  cols: WelcomeColumns;
  now: number;
  /** Cal.com: emails with an upcoming booking (CalState.active). */
  bookedEmails?: Set<string>;
  /** Same gate as the free nudges. Null: Cal.com unreadable, hold every send. */
  cal: FreeNudgeCalGate | null;
  delayMinutes?: number;
  /** The expiry for a woman the next-morning nudge reaches (welcomeMaxAgeHours). */
  maxAgeHours?: number;
  limit?: number;
}): WelcomePlan {
  const {
    rows,
    cols,
    now,
    bookedEmails,
    cal,
    delayMinutes = WELCOME_DELAY_MINUTES,
    maxAgeHours = WELCOME_MAX_AGE_HOURS,
    limit = WELCOME_LIMIT,
  } = opts;

  const skipped: WelcomeSkips = {
    booked: 0, duplicate: 0, expired: 0, tooNew: 0, waitsForDay: 0, noPhone: 0, unparseableTime: 0, calUnavailable: 0, overCap: 0,
  };
  const civilHour = isWithinSendingHoursIST(now);
  const settle: WelcomeSettle[] = [];

  const sheetBooked = (r: string[]): boolean => !!(cell(r, cols.bookingStatus) || cell(r, cols.sessionDate));
  const calBooked = (r: string[]): boolean => {
    const email = cell(r, cols.email).toLowerCase();
    if (email && bookedEmails?.has(email)) return true;
    const key = phoneKey(cell(r, cols.phone));
    return !!key && !!cal?.bookedPhones.has(key);
  };

  // One woman, many rows: a retaken quiz is a new row, and her booking may be
  // written to a different row from the one that is due. A booking on another
  // of her rows settles this one too, but only from a row of this round of the
  // funnel (the same window Cal.com's recent-booking read uses): a booking
  // status from months ago must not silence a woman who has come back. A
  // welcome sent on any of her rows in the last day means no second one.
  const recentFrom = now - FREE_NUDGE_RECENT_BOOKING_DAYS * 24 * 3600_000;
  const bookedPhones = new Set<string>();
  const welcomedPhones = new Set<string>();
  for (const r of rows) {
    const row = r ?? [];
    const key = phoneKey(cell(row, cols.phone));
    if (!key) continue;
    const created = parseSheetTime(cell(row, cols.createdAt));
    if (calBooked(row) || (sheetBooked(row) && created !== null && created >= recentFrom)) bookedPhones.add(key);
    if (cell(row, cols.welcome).toUpperCase() === WELCOME_SENT) {
      const at = parseSheetTime(cell(row, cols.createdAt));
      if (at !== null && now - at <= WELCOME_REPEAT_HOURS * 3600_000) welcomedPhones.add(key);
    }
  }

  let due = 0;
  const eligible: WelcomeCandidate[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? [];
    if (cell(row, cols.welcome).toLowerCase() !== WELCOME_DUE) continue;
    due++;
    const rowNumber = i + 2;

    const phone = cell(row, cols.phone).replace(/\.0$/, "").replace(/\D/g, "");
    const key = phoneKey(phone);
    if (!key) {
      // Includes a row the bot check marked unverified after it was queued
      // (the cron blanks those phones). Settled, so it never sits "due".
      skipped.noPhone++;
      settle.push({ rowNumber, outcome: WELCOME_NO_PHONE });
      continue;
    }

    // Booked first: the confirmation is the message she needs. Settled even
    // inside the delay, so a row never sits "due" after she has booked. Her
    // OWN row's booking state counts whatever its age.
    if (bookedPhones.has(key) || sheetBooked(row)) {
      skipped.booked++;
      settle.push({ rowNumber, outcome: WELCOME_BOOKED });
      continue;
    }

    const createdAt = parseSheetTime(cell(row, cols.createdAt));
    if (createdAt === null) {
      skipped.unparseableTime++;
      settle.push({ rowNumber, outcome: WELCOME_NO_TIME });
      continue;
    }
    const ageMinutes = (now - createdAt) / 60000;
    const gateOutcome = cell(row, cols.gateOutcome ?? -1);
    if (ageMinutes > welcomeMaxAgeHours(gateOutcome, maxAgeHours) * 60) {
      skipped.expired++;
      settle.push({ rowNumber, outcome: WELCOME_EXPIRED });
      continue;
    }
    if (welcomedPhones.has(key)) {
      skipped.duplicate++;
      settle.push({ rowNumber, outcome: WELCOME_DUPLICATE });
      continue;
    }
    if (ageMinutes < delayMinutes) {
      skipped.tooNew++;
      continue;
    }
    // Held past its first hours: it is late, so it waits for a civil hour.
    if (ageMinutes > WELCOME_ANY_HOUR_HOURS * 60 && !civilHour) {
      skipped.waitsForDay++;
      continue;
    }

    eligible.push({
      rowNumber,
      name: cell(row, cols.name),
      phone,
      leadId: cell(row, cols.leadId),
      score: cell(row, cols.score),
      markers: cell(row, cols.markers),
      ageMinutes: Math.round(ageMinutes),
      createdAt,
      resultOnly: isMoneyGated(gateOutcome),
    });
  }

  // Several due rows for one phone (she retook the quiz): the freshest carries
  // the score she saw last, so it is the one sent; the rest are settled.
  eligible.sort((a, b) => a.ageMinutes - b.ageMinutes);
  const claimed = new Set<string>();
  const unique: WelcomeCandidate[] = [];
  for (const c of eligible) {
    const key = phoneKey(c.phone);
    if (claimed.has(key)) {
      skipped.duplicate++;
      settle.push({ rowNumber: c.rowNumber, outcome: WELCOME_DUPLICATE });
      continue;
    }
    claimed.add(key);
    unique.push(c);
  }

  // Cal.com unreadable: a booking the sheet has not heard of yet would be
  // invisible, which is the exact case this delay exists for. Hold; the next
  // poll is five minutes away and the window is hours wide.
  if (!cal) {
    skipped.calUnavailable = unique.length;
    return { candidates: [], settle, skipped, due };
  }

  const candidates = unique.slice(0, limit);
  skipped.overCap = unique.length - candidates.length;
  return { candidates, settle, skipped, due };
}

/**
 * The day she took the quiz, as she reads it, in India time: "2 December 2026".
 * assessment_result_v2 names it ("Completed on {{2}}"): Meta keeps a template
 * utility only when it names what she did and carries a concrete date. India time, not UTC: a quiz at 00:30 IST is "today"
 * to her, though it is still yesterday in UTC.
 */
export function formatQuizDate(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(ms));
}

// ── assessment_result_v3: the result with two quick replies ────────────────
//
// v3 (docs/templates/assessment_result_v3.md) is v2's body, params and "View
// my result" button, plus two quick replies. A tap opens her 24-hour window,
// so the webhook answers it with free-form text (resultButtonReply). It goes
// only while the flag result_buttons_template_approved is on, and never to a
// money-gated woman: "Book my call" asks her to book, which result-only rules
// out.

export const ASSESSMENT_RESULT_V2 = "assessment_result_v2";
export const ASSESSMENT_RESULT_V3 = "assessment_result_v3";

/** v3's quick replies, word for word as submitted. */
export const RESULT_BOOK_BUTTON = "Book my call";
export const RESULT_QUESTION_BUTTON = "I have a question";

/** Which result template she gets. */
export function resultTemplateFor(input: { buttonsApproved: boolean; resultOnly: boolean }): string {
  return input.buttonsApproved && !input.resultOnly ? ASSESSMENT_RESULT_V3 : ASSESSMENT_RESULT_V2;
}

const labelKey = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** Which v3 button a tap's text is, or null for any other text. */
export function resultButtonOf(tapText: unknown): "book" | "question" | null {
  const k = labelKey(tapText);
  if (k === labelKey(RESULT_BOOK_BUTTON)) return "book";
  if (k === labelKey(RESULT_QUESTION_BUTTON)) return "question";
  return null;
}

/**
 * The one free-form line each button gets back. `link` is where she picks a
 * time (lib/waiting-nudge newTimeLink: her filled-in booking page when her
 * lead id is known, else lib/whatsapp FREE_CALL_BOOKING_URL).
 */
export function resultButtonReply(button: "book" | "question", link: string): string {
  if (button === "book") {
    return `Here is where you pick your time: ${link}\n\n📄 If you have a recent thyroid blood report, keep it ready for the call.`;
  }
  return "Of course. Type your question here and I will reply to you myself.";
}
