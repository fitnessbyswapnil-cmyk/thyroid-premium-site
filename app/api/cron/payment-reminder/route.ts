/**
 * GET /api/cron/payment-reminder
 *
 * Sends the approved `payment_reminder` template to women who completed the
 * quiz, saw their Thyroid Score, and never finished the Rs299 payment.
 *
 * This template has been approved and idle since the WhatsApp number was set
 * up — welcome_lead and booking_confirmation both had callers, this one had
 * none. Meanwhile the abandoning path is roughly twice the size of the paying
 * path, so the single largest recoverable group in the funnel was the one group
 * nothing ever spoke to.
 *
 * AUTHORIZATION — one of:
 *   Authorization: Bearer <CRON_SECRET>     (Vercel Cron, and any external
 *                                            scheduler such as Make.com)
 *   x-admin-key: <admin key>                (you, from the dashboard or curl)
 *
 * TESTING WITHOUT SPENDING ANYTHING
 *   ?dryRun=1   Runs every rule, returns exactly who WOULD be messaged and why
 *               everyone else was skipped, then sends nothing and writes
 *               nothing. No WhatsApp conversation is opened, no Meta event is
 *               involved at any point — this job never touches the Pixel or the
 *               Conversions API, so it cannot affect the running ad's learning.
 *   ?limit=1    Cap a live run to a single send while you watch one arrive.
 *   ?minAge=0   Ignore the "give her a chance to pay" delay so a lead you just
 *               created is immediately eligible.
 *
 * IDEMPOTENCY: a "Reminder Sent" stamp is written into her row. The cron is
 * stateless and Vercel may retry it; the sheet is what remembers.
 */
import { NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import { googleClientOptions } from "@/lib/google-fetch";
import { checkAdminKey, fetchCalBookingState } from "../../admin/_lib";
import { colLetter, RESERVED_INDEXES, ensureGridColumns } from "@/lib/lead-sheet";
import { GATE_OUTCOME_HEADER, isNurtureGated } from "@/lib/decode-gate";
import {
  sendWhatsAppTemplate,
  sendCheckoutPending,
  sendPaymentReminderWithLink,
  sendTryingLanguages,
  isTemplateMissing,
  isTemplateConfigError,
  isWhatsAppConfigured,
} from "@/lib/whatsapp";
import {
  planReminders,
  planBookingNudges,
  planFreeBookingNudges,
  planCallReminders,
  callReminderGateFrom,
  freeNudgeCalGateFrom,
  formatSessionTimeIST,
  firstNameOf,
  BOOKING_NUDGE_STAGE1_MAX_DAYS,
  BOOKING_NUDGE_STAGE2_MIN_HOURS,
  REMINDER2_MIN_AGE_MINUTES,
  REMINDER2_MAX_AGE_HOURS,
  DEFAULT_LIMIT,
  DEFAULT_MAX_AGE_HOURS,
  DEFAULT_MIN_AGE_MINUTES,
  type ReminderColumns,
  type BookingNudgeColumns,
  type CallReminderColumns,
  type FreeBookingNudgeColumns,
  type ReminderCandidate,
  isWithinSendingHoursIST,
  FREE_NUDGE_STAGE1,
  FREE_NUDGE_STAGE2,
} from "@/lib/reminder-plan";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const LEADS_SHEET = "Leads";
// payment_reminder_link: same copy as the original payment_reminder, but its
// button deep-links to /complete-payment?leadId=... instead of the quiz
// intro (Meta 2026-08-18 approval). Submitted as a SEPARATE template so the
// original keeps sending, untouched, while this one clears review.
const TEMPLATE = "checkout_pending_v2";
// Kept as the fallback until checkout_pending_v2 clears review: a config-level
// failure must not mean she hears nothing at all.
const TEMPLATE_FALLBACK = "payment_reminder_link_v2";

const SENT_TITLE = "Reminder Sent";
const AT_TITLE = "Reminder At";
// Touch two of the payment sequence. Its own stamp columns, so touch one's
// "Reminder Sent" can never suppress it and vice versa.
const TEMPLATE2 = "payment_reminder_day2_v2";
const SENT2_TITLE = "Reminder 2 Sent";
const AT2_TITLE = "Reminder 2 At";

// ── Second job in the same daily run: paid but never booked ──────────────────
// She paid ₹299, got ONE booking_confirmation at payment time, and if she
// missed it nothing ever followed up — the money was spent with no call behind
// it (two of three payers ended there). The day after payment she gets the
// same UTILITY template once more, with its booking button.
// Stage 1 now uses a purpose-written template rather than re-sending the
// payment receipt. booking_confirmation stays as the fallback so this is safe
// to deploy before Meta approves booking_nudge_1h.
const BOOKING_TEMPLATE = "booking_nudge_1h_v2";
const BOOKING_TEMPLATE_FALLBACK = "booking_confirmation";

// ── Paid-funnel reminders: retired ──────────────────────────────────────────
// The consultation is free. Four of the six jobs in this cron exist only for a
// funnel that charged Rs299:
//
//   payment_reminder / payment_reminder_day2  — chase a payment nobody owes
//   booking_nudge_1h / booking_nudge_day3     — chase "paid but never booked",
//                                               a state that can no longer exist
//                                               because booking IS the first act
//
// Sending any of them now would be worse than useless: it would ask a woman for
// money she was told she does not owe, which is the fastest way to lose the
// trust the whole funnel is built on.
//
// Gated rather than deleted. The plans still compute, so the logs still show
// what WOULD have matched, and turning payment back on is one boolean.
// 2026-09-07: back ON — but only for leads that entered through a paid path.
// Free-consultation leads must never be asked for money they do not owe, so
// rows from any other source have their phone blanked in a mapped COPY before
// planning (index-preserving, so per-row stamping still lands on the right row).
// 2026-09-23: OFF again. The /decode consultation is free, so nobody arriving
// through the cold funnel owes anything, and all four payment jobs would be
// asking for money that is not due.
//
// The leadId-prefix filter below does NOT cover this, which is the trap.
// paidFunnelRowsOnly only lets `sched_` and `dq_` rows through, and those are
// exactly the prefixes the free path still mints (ScheduleClient and
// DecodeQuiz). The prefix answers "which funnel did she come from", which
// stopped being a proxy for "does she owe money" the moment the main funnel
// went free. So the switch, not the filter, is what protects her.
//
// Still gated rather than deleted: the plans compute either way, so a dry run
// keeps showing what WOULD have matched, and /schedule and /complete-payment
// still charge anyone who genuinely owes.
const PAID_FUNNEL_ACTIVE = false;
const PAID_LEAD_ID_PREFIXES = ["sched_", "dq_"];
// Turnstile: a quiz lead saved without a bot-check token is stamped
// "unverified" in the "Bot Check" column. quiz-lead already skips its WhatsApp
// welcome and Meta events; this keeps the paid reminders off it too, so a bot
// never costs a message. botCheckCol is -1 when the column does not exist yet.
//
// Timing gate: a lead stamped "nurture_timing" in the "Gate Outcome" column was
// never shown the Rs 299 checkout at all. She was sent to the free masterclass,
// so there is no payment to remind her about, and "your consultation is still
// open" would be about something she was never offered. Same shape as the bot
// check above: blank the phone in the mapped COPY, keeping the row index, so
// per-row stamping still lands on the right row. gateCol is -1 until the column
// exists, and a BLANK cell is a lead from before the gate did — she keeps
// behaving exactly as she always has.
function paidFunnelRowsOnly(
  rows: string[][],
  cols: { leadId: number; phone: number },
  botCheckCol = -1,
  gateCol = -1,
): string[][] {
  return rows.map((r) => {
    const id = String(r?.[cols.leadId] ?? "");
    const unverified =
      botCheckCol >= 0 && String(r?.[botCheckCol] ?? "").trim().toLowerCase() === "unverified";
    const nurtured = gateCol >= 0 && isNurtureGated(r?.[gateCol]);
    if (!unverified && !nurtured && PAID_LEAD_ID_PREFIXES.some((p) => id.startsWith(p))) return r;
    const copy = [...(r ?? [])]; copy[cols.phone] = ""; return copy;
  });
}

// ── Free funnel: quiz done, slot never picked ───────────────────────────────
// The replacement for the four jobs PAID_FUNNEL_ACTIVE switched off. It is the
// only thing in this cron that speaks to a woman who has not booked, and the
// only one whose copy is written for a call that costs nothing.
//
// These two run whatever PAID_FUNNEL_ACTIVE says, because neither asks for
// money. Until Meta approves them every send fails with a template error, the
// row is left UNSTAMPED, and the next run tries again — so approval is the
// only switch that has to be flipped.
// The titles below are deliberately NOT the ones this job first used. Reading
// the sheet as A1:BZ hid every column past 78, so its first run appended its
// four stamp columns straight over Quiz Tier, Source Path, Webinar Date and
// Amount Agreed — the first two of which the webinar reminder cron runs on.
// Renaming them makes findCol miss, so fresh columns are claimed at the true
// end of the now-untruncated header. See retired/2026-11/app/api/admin/repair-leads-header.
const FREE_NUDGE_TEMPLATE = "free_booking_nudge_v1";
const FREE_NUDGE_SENT_TITLE = "Free Booking Nudge Sent";
const FREE_NUDGE_AT_TITLE = "Free Booking Nudge At";
const FREE_NUDGE_TEMPLATE2 = "free_booking_nudge_day3_v1";
const FREE_NUDGE2_SENT_TITLE = "Free Booking Nudge 2 Sent";
const FREE_NUDGE2_AT_TITLE = "Free Booking Nudge 2 At";

/**
 * Who this job may never speak to, regardless of booking state.
 *
 * Same index-preserving shape as paidFunnelRowsOnly — the phone is blanked in
 * a mapped COPY so per-row stamping still lands on the right row — but it does
 * NOT filter by leadId prefix. The prefix answered "which funnel did she come
 * from", and the free funnel mints the same `dq_` and `sched_` ids, so a
 * prefix test here would exclude nobody and pretend to be a guard.
 *
 * Bot check: a lead saved without a Turnstile token is stamped "unverified".
 * quiz-lead already withholds her welcome message and her Meta events; a bot
 * must not cost a nudge either.
 *
 * The timing gate is NOT handled here any more. A "not now" lead
 * (nurture_timing) gets the day-3 nudge and only that one (D7), so which stage
 * may reach her is decided per stage by the planner, from the Gate Outcome
 * column passed in freeNudgeColsBase. See FREE_NUDGE_STAGE1 / _STAGE2.
 */
function nudgeableRowsOnly(
  rows: string[][],
  phoneCol: number,
  botCheckCol = -1,
): string[][] {
  return rows.map((r) => {
    const unverified =
      botCheckCol >= 0 && String(r?.[botCheckCol] ?? "").trim().toLowerCase() === "unverified";
    if (!unverified) return r;
    const copy = [...(r ?? [])]; copy[phoneCol] = ""; return copy;
  });
}

const NUDGE_SENT_TITLE = "Booking Nudge Sent";
const NUDGE_AT_TITLE = "Booking Nudge At";

// Stage 2, three days after payment, for anyone stage 1 did not move.
const BOOKING_TEMPLATE2 = "booking_nudge_day3_v2";
const NUDGE2_SENT_TITLE = "Booking Nudge 2 Sent";
const NUDGE2_AT_TITLE = "Booking Nudge 2 At";

// ── Call reminders ──────────────────────────────────────────────────────────
// Anchored to her session time rather than elapsed time. call_reminder_24h
// takes TWO body params (name, session time); call_reminder_1h takes one.
const CALL_TEMPLATE_24H = "call_reminder_24h";
const CALL24_SENT_TITLE = "Call Reminder 24h Sent";
const CALL24_AT_TITLE = "Call Reminder 24h At";
const CALL_TEMPLATE_1H = "call_reminder_1h";
const CALL1_SENT_TITLE = "Call Reminder 1h Sent";
const CALL1_AT_TITLE = "Call Reminder 1h At";
// Columns R (17) / S (18) — Booking Status and Session Date, written by the
// Cal.com → Sheets scenario. Resolved by header name first in case the live
// sheet has drifted; the positional contract is the fallback.
const BOOKING_STATUS_FALLBACK = 17;
const SESSION_DATE_FALLBACK = 18;

/** Case/space-insensitive header lookup. Returns -1 when the column does not
 *  exist yet, which every caller treats as "empty for every row". */
function findCol(header: string[], title: string): number {
  const want = title.trim().toLowerCase();
  return header.findIndex((h) => String(h ?? "").trim().toLowerCase() === want);
}

function getSheets() {
  const client_email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const private_key = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  const spreadsheetId = process.env.GOOGLE_SHEETS_ID;
  if (!client_email || !private_key || !spreadsheetId) {
    throw new Error("Missing Google Sheets env vars");
  }
  const auth = new google.auth.GoogleAuth({
    clientOptions: googleClientOptions,
    credentials: { client_email, private_key },
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  return { sheets: google.sheets({ version: "v4", auth }), spreadsheetId };
}

function num(v: string | null, fallback: number): number {
  if (v == null || v.trim() === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") || "";
  const isCron = !!cronSecret && auth === `Bearer ${cronSecret}`;
  if (!isCron && !checkAdminKey(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const q = new URL(req.url).searchParams;
  const dryRun = q.get("dryRun") === "1" || q.get("dryRun") === "true";
  const limit = num(q.get("limit"), DEFAULT_LIMIT);
  const minAgeMinutes = num(q.get("minAge"), DEFAULT_MIN_AGE_MINUTES);
  const maxAgeHours = num(q.get("maxAge"), DEFAULT_MAX_AGE_HOURS);

  try {
    const { sheets, spreadsheetId } = getSheets();
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      // A1:DZ, not A1:BZ. This job APPENDS bookkeeping columns, and it decides
      // where to append from the header it just read. Capped at BZ it cannot
      // see a column past 78, so it re-appends one every run and can never
      // read back the stamp it wrote — which means the same woman is messaged
      // again the next day. DZ leaves room for every stamp column plus the
      // per-campaign "Tpl <name>" columns the broadcast tool adds.
      range: `${LEADS_SHEET}!A1:DZ`,
    });
    const all: string[][] = (res.data.values as string[][]) ?? [];
    const header = (all[0] ?? []).map((h) => String(h ?? ""));
    const rows = all.slice(1);

    const byNameOr = (title: string, fallback: number): number => {
      const i = findCol(header, title);
      return i >= 0 ? i : fallback;
    };

    // Cal.com is the booking source of truth, not the sheet: the Make
    // Cal.com → Sheets scenario drops most write-backs
    // (whatsapp-automation-session-2026-08.md §2 and §4), so the sheet's
    // booking columns alone would miss most real bookings. A failure here is
    // not fatal — planReminders falls back to those columns — but it is
    // reported in the summary so a dry run shows the gate running degraded
    // rather than silently weakened.
    //
    // The call reminders are the exception: they FAIL CLOSED. Without Cal.com
    // nobody knows who cancelled (Make is retired and the webhook does not
    // record cancels yet), so a failed read sends no call reminder this run.
    // Cal.com's own reminder emails still go out. See CallReminderCalGate.
    const cal = await fetchCalBookingState({ recentPast: true }).catch(() => null);
    const callGate = callReminderGateFrom(cal);
    const freeGate = freeNudgeCalGateFrom(cal);

    const cols: ReminderColumns = {
      timestamp: 0, // pinned column A, written by the quiz on create
      leadId: 1, // pinned column B, written by the quiz on create
      name: 2,
      phone: 3,
      email: findCol(header, "Email"),
      paid: findCol(header, "Paid"),
      paidAt: findCol(header, "Paid At"),
      reminderSent: findCol(header, SENT_TITLE),
      bookingStatus: byNameOr("Booking Status", BOOKING_STATUS_FALLBACK),
      sessionDate: byNameOr("Session Date", SESSION_DATE_FALLBACK),
    };

    const paidRows = paidFunnelRowsOnly(
      rows,
      cols,
      findCol(header, "Bot Check"),
      findCol(header, GATE_OUTCOME_HEADER),
    );
    const bookedEmails = cal?.state.active;
    const plan = planReminders({ rows: paidRows, cols, now: Date.now(), minAgeMinutes, maxAgeHours, limit, bookedEmails });

    // Second payment touch, a day later, stamped in its OWN column so it can
    // never be confused with touch one. Everything else — phone dedup, paid
    // exclusion, per-row stamping — is the same tested planner.
    const plan2 = planReminders({
      rows: paidRows,
      cols: { ...cols, reminderSent: findCol(header, SENT2_TITLE) },
      now: Date.now(),
      minAgeMinutes: REMINDER2_MIN_AGE_MINUTES,
      maxAgeHours: REMINDER2_MAX_AGE_HOURS,
      limit,
      bookedEmails,
    });

    const nudgeColsBase = {
      name: 2,
      phone: 3,
      paid: findCol(header, "Paid"),
      paidAt: findCol(header, "Paid At"),
      bookingStatus: byNameOr("Booking Status", BOOKING_STATUS_FALLBACK),
      sessionDate: byNameOr("Session Date", SESSION_DATE_FALLBACK),
    };
    const nudgeCols: BookingNudgeColumns = {
      ...nudgeColsBase,
      nudgeSent: findCol(header, NUDGE_SENT_TITLE),
    };
    // Stage 1: one hour after payment, capped at 24h so it can never overlap
    // stage 2's window.
    const nudgePlan = planBookingNudges({
      rows,
      cols: nudgeCols,
      now: Date.now(),
      maxAgeDays: BOOKING_NUDGE_STAGE1_MAX_DAYS,
    });

    // Stage 2: three days later, separate stamp column. A woman who booked
    // after stage 1 is excluded here by bookedEvidence, exactly as before.
    const nudge2Cols: BookingNudgeColumns = {
      ...nudgeColsBase,
      nudgeSent: findCol(header, NUDGE2_SENT_TITLE),
    };
    const nudge2Plan = planBookingNudges({
      rows,
      cols: nudge2Cols,
      now: Date.now(),
      minAgeHours: BOOKING_NUDGE_STAGE2_MIN_HOURS,
    });

    // Free funnel, quiz done and never booked. Cal.com's active set is passed
    // in because the sheet's booking columns miss most real bookings; a woman
    // who booked yesterday and whose row was never stamped is exactly who must
    // not receive "your slot is still open".
    const freeNudgeColsBase = {
      name: 2,
      phone: 3,
      createdAt: 0, // pinned column A, "Timestamp", written on create
      paid: findCol(header, "Paid"),
      bookingStatus: byNameOr("Booking Status", BOOKING_STATUS_FALLBACK),
      sessionDate: byNameOr("Session Date", SESSION_DATE_FALLBACK),
      email: findCol(header, "Email"),
      // "Not now" leads (nurture_timing) are left out of stage 1 and kept in
      // stage 2. -1 until the quiz has written the column once.
      gateOutcome: findCol(header, GATE_OUTCOME_HEADER),
    };
    const nudgeableRows = nudgeableRowsOnly(rows, 3, findCol(header, "Bot Check"));
    const freeNudgeCols: FreeBookingNudgeColumns = {
      ...freeNudgeColsBase,
      nudgeSent: findCol(header, FREE_NUDGE_SENT_TITLE),
    };
    const freeNudgePlan = planFreeBookingNudges({
      rows: nudgeableRows,
      cols: freeNudgeCols,
      now: Date.now(),
      // 20 h to 3 days, eligible leads only.
      ...FREE_NUDGE_STAGE1,
      // ?limit=1 is the documented way to watch a single send land before
      // trusting a job. It has to reach these stages too, or the valve is a
      // lie for the only jobs in here whose copy has never been sent before.
      limit,
      bookedEmails,
      cal: freeGate,
    });
    const freeNudge2Cols: FreeBookingNudgeColumns = {
      ...freeNudgeColsBase,
      nudgeSent: findCol(header, FREE_NUDGE2_SENT_TITLE),
    };
    const freeNudge2Plan = planFreeBookingNudges({
      rows: nudgeableRows,
      cols: freeNudge2Cols,
      now: Date.now(),
      // 3 to 10 days, eligible AND "not now": the only nudge she gets (D7).
      ...FREE_NUDGE_STAGE2,
      limit,
      bookedEmails,
      cal: freeGate,
    });

    // Call reminders. Windows are deliberately disjoint: the 24h stage stops
    // at 2h out, the 1h stage runs from 1h to 0. Neither can ever fire after
    // the call has started.
    // The slot time lives in the column immediately right of Session Date and
    // has no header, so it can only be resolved positionally. Session Date is
    // itself resolved by name with a positional fallback, so this rides on
    // whatever that lands on and stays correct if the sheet shifts.
    //
    // The sheet's slot is only a proposal. Each one is checked against
    // Cal.com's live bookings (callGate), so a cancelled or moved call is held
    // even though the sheet still shows it.
    const sessionDateCol = byNameOr("Session Date", SESSION_DATE_FALLBACK);
    const callColsBase = {
      name: 2,
      phone: 3,
      sessionDate: sessionDateCol,
      sessionTime: sessionDateCol + 1,
      bookingStatus: byNameOr("Booking Status", BOOKING_STATUS_FALLBACK),
      email: findCol(header, "Email"),
    };
    const call24Cols: CallReminderColumns = { ...callColsBase, reminderSent: findCol(header, CALL24_SENT_TITLE) };
    const call24Plan = planCallReminders({
      rows, cols: call24Cols, now: Date.now(), withinHours: 24, notWithinHours: 2, cal: callGate,
    });
    const call1Cols: CallReminderColumns = { ...callColsBase, reminderSent: findCol(header, CALL1_SENT_TITLE) };
    const call1Plan = planCallReminders({
      rows, cols: call1Cols, now: Date.now(), withinHours: 1, notWithinHours: 0, cal: callGate,
    });
    const heldForCal = (s: typeof call24Plan.skipped) => ({
      calUnavailable: s.calUnavailable,
      calCancelled: s.calCancelled,
      calRescheduled: s.calRescheduled,
      calNoBooking: s.calNoBooking,
    });
    if (!callGate && (call24Plan.skipped.calUnavailable || call1Plan.skipped.calUnavailable)) {
      console.warn(
        `[payment-reminder] call reminders held: Cal.com booking state unavailable ` +
          `(${cal?.status.source ?? "threw"}: ${cal?.status.error || "no error text"}) — ` +
          `24h=${call24Plan.skipped.calUnavailable} 1h=${call1Plan.skipped.calUnavailable} not sent this run`,
      );
    }

    if (!freeGate && (freeNudgePlan.skipped.calUnavailable || freeNudge2Plan.skipped.calUnavailable)) {
      console.warn(
        `[payment-reminder] free nudges held: Cal.com recent bookings unavailable ` +
          `(${cal?.status.recent || cal?.status.error || "fetchCalBookingState threw"}) — ` +
          `stage1=${freeNudgePlan.skipped.calUnavailable} stage2=${freeNudge2Plan.skipped.calUnavailable} not sent this run`,
      );
    }

    const summary = {
      dryRun,
      template: TEMPLATE,
      freeNudgeTemplate: FREE_NUDGE_TEMPLATE,
      freeNudgeTemplate2: FREE_NUDGE_TEMPLATE2,
      bookingTemplate: BOOKING_TEMPLATE,
      window: { minAgeMinutes, maxAgeHours, limit },
      scanned: plan.scanned,
      eligible: plan.candidates.length,
      bookingNudgeEligible: nudgePlan.candidates.length,
      skipped: plan.skipped,
      bookingNudgeSkipped: nudgePlan.skipped,
      whatsappConfigured: isWhatsAppConfigured(),
      // The booking gate's health. `source: "none"` or a non-empty error means
      // Cal.com did not answer and the gate is running on the sheet's booking
      // columns alone, which §4 of the automation record says miss most real
      // bookings. Worth seeing before a free-funnel cutover, not after.
      bookingGate: {
        calSource: cal?.status.source ?? "unreachable",
        calKeySet: cal?.status.keySet ?? false,
        calUpcoming: cal?.state.active.size ?? 0,
        calError: cal?.status.error ?? "fetchCalBookingState threw",
      },
      // The call reminders' gate, in every response, live runs included.
      // `open: false` means Cal.com could not be read and NO call reminder went
      // out this run (Cal.com's own emails still did). The counts are reminders
      // that were otherwise due and were held by what Cal.com says.
      callReminderGate: {
        open: callGate !== null,
        held: { h24: heldForCal(call24Plan.skipped), h1: heldForCal(call1Plan.skipped) },
      },
      // The free nudges' Cal.com check (B7), in every response. `open: false`
      // means no free nudge went out this run. `recentBookedPhones` is how many
      // women Cal.com knows booked within the window (a count, nothing else).
      freeNudgeGate: {
        open: freeGate !== null,
        reason: cal?.status.recent || cal?.status.error || "fetchCalBookingState threw",
        recentBookedPhones: freeGate?.bookedPhones.size ?? 0,
        held: {
          stage1: freeNudgePlan.skipped.calUnavailable,
          stage2: freeNudge2Plan.skipped.calUnavailable,
        },
      },
      // ?debug=1 with ?dryRun=1 shows why rows fell out. The counts alone
      // cannot distinguish "correctly gated free-funnel lead" from "paid-funnel
      // lead whose phone the reader looked for in the wrong column", and those
      // need opposite fixes. Phones are masked; nothing identifying leaves.
      ...(dryRun && q.get("debug") === "1"
        ? {
            debug: {
              header,
              pinned: { timestamp: 0, leadId: 1, name: 2, phone: 3 },
              resolved: {
                Paid: findCol(header, "Paid"),
                [SENT_TITLE]: findCol(header, SENT_TITLE),
                Phone: findCol(header, "Phone"),
                "Lead ID": findCol(header, "Lead ID"),
              },
              lastRows: rows.slice(-6).map((r, i) => ({
                row: rows.length - 6 + i + 2,
                leadId: String(r?.[1] ?? ""),
                name: String(r?.[2] ?? ""),
                phoneAtPinned3: String(r?.[3] ?? "").replace(/\d(?=\d{4})/g, "*"),
                phoneAtHeaderCol: String(r?.[findCol(header, "Phone")] ?? "").replace(/\d(?=\d{4})/g, "*"),
                paid: String(r?.[findCol(header, "Paid")] ?? ""),
                reminderSent: String(r?.[findCol(header, SENT_TITLE)] ?? ""),
                ts: String(r?.[0] ?? ""),
              })),
            },
          }
        : {}),
    };

    const describe = (c: ReminderCandidate) => ({
      row: c.rowNumber,
      name: c.name,
      firstName: firstNameOf(c.name),
      phone: `***${c.phone.slice(-4)}`,
      ageMinutes: c.ageMinutes,
    });

    // Payment-reminder-specific. A row with no leadId can only ever get the
    // OLD template, whose button points back at the quiz, so a dry run
    // answers "why did she get a quiz link?" without spending a send.
    //
    // Deliberately NOT shared with the nudge jobs: they do not choose their
    // template by leadId, and annotating their candidates with payment-
    // reminder reasoning reported the wrong template for them entirely.
    const describePayment = (c: ReminderCandidate) => ({
      ...describe(c),
      leadId: c.leadId || "(none — would send old quiz-linked template)",
      wouldUseTemplate: c.leadId ? TEMPLATE : "payment_reminder_v2",
    });

    /** Jobs that always send one known template, whatever the row holds. */
    const describeFixed = (template: string) => (c: ReminderCandidate) => ({
      ...describe(c),
      wouldUseTemplate: template,
    });

    if (dryRun) {
      // Full detail, because the whole point of a dry run is to let you check
      // the list against the sheet by eye before any money is spent.
      return NextResponse.json({
        ...summary,
        wouldSend: plan.candidates.map(describePayment),
        wouldSendDay2: plan2.candidates.map(describeFixed(TEMPLATE2)),
        wouldNudgeBooking: nudgePlan.candidates.map(describeFixed(BOOKING_TEMPLATE)),
        wouldNudgeBookingDay3: nudge2Plan.candidates.map(describeFixed(BOOKING_TEMPLATE2)),
        wouldNudgeFreeBooking: freeNudgePlan.candidates.map(describeFixed(FREE_NUDGE_TEMPLATE)),
        wouldNudgeFreeBookingDay3: freeNudge2Plan.candidates.map(describeFixed(FREE_NUDGE_TEMPLATE2)),
        freeNudgeSkipped: { stage1: freeNudgePlan.skipped, stage2: freeNudge2Plan.skipped },
        freeNudgeWithinSendingHoursIST: isWithinSendingHoursIST(),
        // -1 anywhere here means the stamp cannot be read back, so the job
        // would repeat itself forever. It is the first thing to check when a
        // nudge goes out twice.
        sheetColumns: {
          headerWidth: header.length,
          freeNudgeSent: findCol(header, FREE_NUDGE_SENT_TITLE),
          freeNudgeAt: findCol(header, FREE_NUDGE_AT_TITLE),
          freeNudge2Sent: findCol(header, FREE_NUDGE2_SENT_TITLE),
          freeNudge2At: findCol(header, FREE_NUDGE2_AT_TITLE),
          sessionDate: sessionDateCol,
          sessionTime: sessionDateCol + 1,
          call24Sent: findCol(header, CALL24_SENT_TITLE),
          call1Sent: findCol(header, CALL1_SENT_TITLE),
        },
        wouldRemindCall24h: call24Plan.candidates.map((c) => ({
          row: c.rowNumber, name: c.name, phone: `***${c.phone.slice(-4)}`,
          sessionAt: new Date(c.sessionAt).toISOString(),
          sessionTimeIST: formatSessionTimeIST(c.sessionAt),
          hoursUntil: Math.round(c.hoursUntil * 10) / 10,
        })),
        wouldRemindCall1h: call1Plan.candidates.map((c) => ({
          row: c.rowNumber, name: c.name, phone: `***${c.phone.slice(-4)}`,
          sessionTimeIST: formatSessionTimeIST(c.sessionAt),
          hoursUntil: Math.round(c.hoursUntil * 10) / 10,
        })),
        callReminderSkipped: { h24: call24Plan.skipped, h1: call1Plan.skipped },
      });
    }

    const nothingToDo =
      !plan.candidates.length &&
      !plan2.candidates.length &&
      !nudgePlan.candidates.length &&
      !nudge2Plan.candidates.length &&
      !call24Plan.candidates.length &&
      !call1Plan.candidates.length &&
      !freeNudgePlan.candidates.length &&
      !freeNudge2Plan.candidates.length;
    if (nothingToDo) {
      console.log(
        `[payment-reminder] nothing to send — reminders=${JSON.stringify(plan.skipped)} ` +
          `reminders2=${JSON.stringify(plan2.skipped)} nudges=${JSON.stringify(nudgePlan.skipped)} ` +
          `nudges2=${JSON.stringify(nudge2Plan.skipped)} ` +
          `freeNudges=${JSON.stringify(freeNudgePlan.skipped)} ` +
          `freeNudges2=${JSON.stringify(freeNudge2Plan.skipped)} ` +
          `calls24=${JSON.stringify(call24Plan.skipped)} calls1=${JSON.stringify(call1Plan.skipped)}`,
      );
      return NextResponse.json({ ...summary, sent: 0, failed: 0, results: [] });
    }

    // Create every bookkeeping column before any send, so a send can never
    // happen with nowhere to record that it happened — that would re-nudge her
    // on every future run.
    let sentCol = cols.reminderSent;
    let atCol = findCol(header, AT_TITLE);
    let sent2Col = findCol(header, SENT2_TITLE);
    let at2Col = findCol(header, AT2_TITLE);
    let nudgeSentCol = nudgeCols.nudgeSent;
    let nudgeAtCol = findCol(header, NUDGE_AT_TITLE);
    let nudge2SentCol = nudge2Cols.nudgeSent;
    let nudge2AtCol = findCol(header, NUDGE2_AT_TITLE);
    let call24SentCol = call24Cols.reminderSent;
    let call24AtCol = findCol(header, CALL24_AT_TITLE);
    let call1SentCol = call1Cols.reminderSent;
    let call1AtCol = findCol(header, CALL1_AT_TITLE);
    let freeNudgeSentCol = freeNudgeCols.nudgeSent;
    let freeNudgeAtCol = findCol(header, FREE_NUDGE_AT_TITLE);
    let freeNudge2SentCol = freeNudge2Cols.nudgeSent;
    let freeNudge2AtCol = findCol(header, FREE_NUDGE2_AT_TITLE);
    {
      const next = [...header];
      const claim = (idx: number, title: string): number => {
        if (idx >= 0 && !RESERVED_INDEXES.has(idx)) return idx;
        const at = next.length;
        next.push(title);
        return at;
      };
      sentCol = claim(sentCol, SENT_TITLE);
      atCol = claim(atCol, AT_TITLE);
      sent2Col = claim(sent2Col, SENT2_TITLE);
      at2Col = claim(at2Col, AT2_TITLE);
      nudgeSentCol = claim(nudgeSentCol, NUDGE_SENT_TITLE);
      nudgeAtCol = claim(nudgeAtCol, NUDGE_AT_TITLE);
      nudge2SentCol = claim(nudge2SentCol, NUDGE2_SENT_TITLE);
      nudge2AtCol = claim(nudge2AtCol, NUDGE2_AT_TITLE);
      call24SentCol = claim(call24SentCol, CALL24_SENT_TITLE);
      call24AtCol = claim(call24AtCol, CALL24_AT_TITLE);
      call1SentCol = claim(call1SentCol, CALL1_SENT_TITLE);
      call1AtCol = claim(call1AtCol, CALL1_AT_TITLE);
      freeNudgeSentCol = claim(freeNudgeSentCol, FREE_NUDGE_SENT_TITLE);
      freeNudgeAtCol = claim(freeNudgeAtCol, FREE_NUDGE_AT_TITLE);
      freeNudge2SentCol = claim(freeNudge2SentCol, FREE_NUDGE2_SENT_TITLE);
      freeNudge2AtCol = claim(freeNudge2AtCol, FREE_NUDGE2_AT_TITLE);
      if (next.length > header.length) {
        // Widen the fixed-width grid before writing past its last column.
        await ensureGridColumns(sheets, spreadsheetId, LEADS_SHEET, next.length - 1);
        // ONLY the appended span, never the whole of row 1.
        //
        // Rewriting `1:1` wholesale writes back every header cell this job can
        // see — and on 24-Sep it could see only 78 of 89, because the read was
        // capped at BZ. The four columns it appended landed on Quiz Tier,
        // Source Path, Webinar Date and Amount Agreed, and the wholesale write
        // is what made that a silent overwrite rather than a failure. The read
        // is A1:DZ now, but an append-only write is the part that cannot go
        // wrong again if the sheet ever outgrows that too.
        const firstNew = header.length;
        await sheets.spreadsheets.values.update({
          spreadsheetId,
          range: `${LEADS_SHEET}!${colLetter(firstNew)}1:${colLetter(next.length - 1)}1`,
          valueInputOption: "RAW",
          requestBody: { values: [next.slice(firstNew)] },
        });
        console.log(`[payment-reminder] appended ${next.length - header.length} bookkeeping column(s) at ${colLetter(firstNew)}`);
      }
    }

    const stampedAt = new Date().toISOString();
    // `template` records which one ACTUALLY went out. Without it, a run that
    // silently fell back to the old quiz-linked template looks identical to a
    // healthy one in the response — the exact ambiguity that made "she got a
    // link back to the quiz" impossible to diagnose from the outside.
    const results: { job: string; row: number; phone: string; sent: boolean; template?: string; detail?: string }[] = [];
    const updates: { range: string; values: string[][] }[] = [];

    // Sequential, not parallel. Meta rate-limits template sends per number, and
    // a batch arriving all at once is also a worse experience than a trickle.
    for (const c of PAID_FUNNEL_ACTIVE ? plan.candidates : []) {
      let usedTemplate = c.leadId ? TEMPLATE : "payment_reminder_v2";
      let r = c.leadId
        ? await sendTryingLanguages((language) => sendCheckoutPending(c.phone, c.name, c.leadId!, language))
        // No leadId on this row (older data predating the column) — fall back
        // to the original template rather than sending a dead/empty button.
        : await sendWhatsAppTemplate(c.phone, "payment_reminder_v2", [firstNameOf(c.name)]);

      // Self-healing: payment_reminder_link may still not be Meta-approved, or
      // approved under some language variant sendTryingLanguages didn't cover.
      // Rather than let every send fail silently until someone notices and
      // redeploys, fall back to the original payment_reminder — no dynamic
      // link, but she still gets reminded today. Once the new template
      // resolves, this stops firing on its own.
      //
      // NOTE: this fallback is what sends a button pointing back at the QUIZ,
      // since the original payment_reminder's button is a static /assessment
      // link. It is the lesser evil versus sending nothing, but every time it
      // fires it is a signal that payment_reminder_link is not resolving —
      // which is why `template` is reported per row below.
      if (!r.sent && c.leadId && isTemplateMissing(r.error)) {
        // checkout_pending_v2 has not cleared review yet — use the marketing
        // link template, which at least carries the same resume URL.
        usedTemplate = `${TEMPLATE_FALLBACK} (fallback)`;
        r = await sendTryingLanguages((language) => sendPaymentReminderWithLink(c.phone, c.name, c.leadId!, language));
      }
      if (!r.sent && isTemplateMissing(r.error)) {
        usedTemplate = "payment_reminder_v2 (fallback)";
        r = await sendWhatsAppTemplate(c.phone, "payment_reminder_v2", [firstNameOf(c.name)]);
      }
      results.push({
        job: "payment_reminder",
        row: c.rowNumber,
        phone: `***${c.phone.slice(-4)}`,
        sent: r.sent,
        template: usedTemplate,
        detail: r.error || r.skipped,
      });

      // Only a delivered send is stamped. A failure must stay eligible so the
      // next run retries it rather than writing her off permanently.
      if (r.sent) {
        updates.push({ range: `${LEADS_SHEET}!${colLetter(sentCol)}${c.rowNumber}`, values: [["Y"]] });
        updates.push({ range: `${LEADS_SHEET}!${colLetter(atCol)}${c.rowNumber}`, values: [[stampedAt]] });
      }
    }

    // Payment touch two, a day later. Unlike touch one there is NO fallback:
    // if payment_reminder_day2 is not approved yet, she simply does not get a
    // second message. Falling back to payment_reminder here would re-send her
    // the identical text she already ignored, and stamp it as a new touch.
    for (const c of PAID_FUNNEL_ACTIVE ? plan2.candidates : []) {
      const r = await sendTryingLanguages((language) =>
        c.leadId
          ? sendWhatsAppTemplate(c.phone, TEMPLATE2, [firstNameOf(c.name)], language, c.leadId)
          : sendWhatsAppTemplate(c.phone, TEMPLATE2, [firstNameOf(c.name)], language),
      );
      results.push({
        job: "payment_reminder_day2",
        row: c.rowNumber,
        phone: `***${c.phone.slice(-4)}`,
        sent: r.sent,
        template: TEMPLATE2,
        detail: r.error || r.skipped,
      });
      if (r.sent) {
        updates.push({ range: `${LEADS_SHEET}!${colLetter(sent2Col)}${c.rowNumber}`, values: [["Y"]] });
        updates.push({ range: `${LEADS_SHEET}!${colLetter(at2Col)}${c.rowNumber}`, values: [[stampedAt]] });
      }
    }

    // Paid-but-unbooked, stage 1: ONE HOUR after payment, while the decision
    // is still warm. Falls back to booking_confirmation so this is safe to
    // deploy before booking_nudge_1h clears Meta review — she still gets the
    // Cal.com button either way.
    for (const c of PAID_FUNNEL_ACTIVE ? nudgePlan.candidates : []) {
      let usedTemplate: string = BOOKING_TEMPLATE;
      let r = await sendTryingLanguages((language) =>
        c.leadId
          ? sendWhatsAppTemplate(c.phone, BOOKING_TEMPLATE, [firstNameOf(c.name)], language, c.leadId)
          : sendWhatsAppTemplate(c.phone, BOOKING_TEMPLATE, [firstNameOf(c.name)], language),
      );
      if (!r.sent && isTemplateConfigError(r.error)) {
        usedTemplate = `${BOOKING_TEMPLATE_FALLBACK} (fallback)`;
        r = await sendWhatsAppTemplate(c.phone, BOOKING_TEMPLATE_FALLBACK, [firstNameOf(c.name)]);
      }
      results.push({
        job: "booking_nudge_1h",
        row: c.rowNumber,
        phone: `***${c.phone.slice(-4)}`,
        sent: r.sent,
        template: usedTemplate,
        detail: r.error || r.skipped,
      });
      if (r.sent) {
        updates.push({ range: `${LEADS_SHEET}!${colLetter(nudgeSentCol)}${c.rowNumber}`, values: [["Y"]] });
        updates.push({ range: `${LEADS_SHEET}!${colLetter(nudgeAtCol)}${c.rowNumber}`, values: [[stampedAt]] });
      }
    }

    // Stage 2, three days after payment. No fallback: re-sending stage 1's
    // text as a "second" nudge would just repeat herself back at her, and
    // stamp it as new contact.
    for (const c of PAID_FUNNEL_ACTIVE ? nudge2Plan.candidates : []) {
      const r = await sendTryingLanguages((language) =>
        c.leadId
          ? sendWhatsAppTemplate(c.phone, BOOKING_TEMPLATE2, [firstNameOf(c.name)], language, c.leadId)
          : sendWhatsAppTemplate(c.phone, BOOKING_TEMPLATE2, [firstNameOf(c.name)], language),
      );
      results.push({
        job: "booking_nudge_day3",
        row: c.rowNumber,
        phone: `***${c.phone.slice(-4)}`,
        sent: r.sent,
        template: BOOKING_TEMPLATE2,
        detail: r.error || r.skipped,
      });
      if (r.sent) {
        updates.push({ range: `${LEADS_SHEET}!${colLetter(nudge2SentCol)}${c.rowNumber}`, values: [["Y"]] });
        updates.push({ range: `${LEADS_SHEET}!${colLetter(nudge2AtCol)}${c.rowNumber}`, values: [[stampedAt]] });
      }
    }

    // Call reminder, 24h out. TWO body params: her name and her session time,
    // rendered in IST because that is how she will read it.
    for (const c of call24Plan.candidates) {
      const r = await sendTryingLanguages((language) =>
        sendWhatsAppTemplate(c.phone, CALL_TEMPLATE_24H, [firstNameOf(c.name), formatSessionTimeIST(c.sessionAt)], language),
      );
      results.push({
        job: "call_reminder_24h", row: c.rowNumber, phone: `***${c.phone.slice(-4)}`,
        sent: r.sent, template: CALL_TEMPLATE_24H, detail: r.error || r.skipped,
      });
      if (r.sent) {
        updates.push({ range: `${LEADS_SHEET}!${colLetter(call24SentCol)}${c.rowNumber}`, values: [["Y"]] });
        updates.push({ range: `${LEADS_SHEET}!${colLetter(call24AtCol)}${c.rowNumber}`, values: [[stampedAt]] });
      }
    }

    // Call reminder, 1h out. One body param.
    for (const c of call1Plan.candidates) {
      const r = await sendTryingLanguages((language) =>
        sendWhatsAppTemplate(c.phone, CALL_TEMPLATE_1H, [firstNameOf(c.name)], language),
      );
      results.push({
        job: "call_reminder_1h", row: c.rowNumber, phone: `***${c.phone.slice(-4)}`,
        sent: r.sent, template: CALL_TEMPLATE_1H, detail: r.error || r.skipped,
      });
      if (r.sent) {
        updates.push({ range: `${LEADS_SHEET}!${colLetter(call1SentCol)}${c.rowNumber}`, values: [["Y"]] });
        updates.push({ range: `${LEADS_SHEET}!${colLetter(call1AtCol)}${c.rowNumber}`, values: [[stampedAt]] });
      }
    }

    // Free funnel last, deliberately. The call reminders above are the only
    // time-critical sends in this cron — "starts in one hour" is worthless an
    // hour late — so they get the subrequest budget first. A nudge that slips
    // to tomorrow's run costs nothing; its window is days wide.
    //
    // A missing template halts its own stage after ONE attempt. Before this,
    // an unapproved name meant 25 candidates x every language sendTryingLanguages
    // walks, which is enough failed Graph calls to exhaust the Workers
    // subrequest budget and take the call reminders down with it.
    const freeStages: {
      job: string; template: string; candidates: ReminderCandidate[]; sentCol: number; atCol: number;
    }[] = [
      { job: "free_booking_nudge", template: FREE_NUDGE_TEMPLATE, candidates: freeNudgePlan.candidates, sentCol: freeNudgeSentCol, atCol: freeNudgeAtCol },
      { job: "free_booking_nudge_day3", template: FREE_NUDGE_TEMPLATE2, candidates: freeNudge2Plan.candidates, sentCol: freeNudge2SentCol, atCol: freeNudge2AtCol },
    ];
    // Outside 09:00-21:00 IST the stages are planned and reported, but nothing
    // is sent and nothing is stamped, so the same women are picked up by the
    // first civil-hour run.
    const civilHour = isWithinSendingHoursIST();
    if (!civilHour && (freeNudgePlan.candidates.length || freeNudge2Plan.candidates.length)) {
      console.log(`[payment-reminder] free nudges held: outside 09:00-21:00 IST`);
    }
    for (const stage of civilHour ? freeStages : []) {
      for (const c of stage.candidates) {
        const r = await sendTryingLanguages((language) =>
          sendWhatsAppTemplate(c.phone, stage.template, [firstNameOf(c.name)], language, c.leadId || undefined),
        );
        results.push({
          job: stage.job, row: c.rowNumber, phone: `***${c.phone.slice(-4)}`,
          sent: r.sent, template: stage.template, detail: r.error || r.skipped,
        });
        if (r.sent) {
          updates.push({ range: `${LEADS_SHEET}!${colLetter(stage.sentCol)}${c.rowNumber}`, values: [["Y"]] });
          updates.push({ range: `${LEADS_SHEET}!${colLetter(stage.atCol)}${c.rowNumber}`, values: [[stampedAt]] });
        } else if (isTemplateMissing(r.error) || isTemplateConfigError(r.error)) {
          // Not yet approved by Meta. Nothing was stamped, so every woman in
          // this stage is picked up again by the next run.
          console.warn(`[payment-reminder] ${stage.template} not sendable yet (${r.error}) — stage halted, rows left unstamped`);
          break;
        }
      }
    }

    if (updates.length) {
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId,
        requestBody: { valueInputOption: "USER_ENTERED", data: updates },
      });
    }

    const sent = results.filter((r) => r.sent).length;
    console.log(
      `[payment-reminder] sent=${sent} failed=${results.length - sent} scanned=${plan.scanned} ` +
        `reminders=${plan.candidates.length} bookingNudges=${nudgePlan.candidates.length} ` +
        `skipped=${JSON.stringify(plan.skipped)} nudgeSkipped=${JSON.stringify(nudgePlan.skipped)}`,
    );

    return NextResponse.json({ ...summary, sent, failed: results.length - sent, results });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[payment-reminder] failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
