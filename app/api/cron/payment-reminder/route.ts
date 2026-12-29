/**
 * GET /api/cron/payment-reminder
 *
 * WhatsApp jobs on the Leads sheet, polled every five minutes: the delayed
 * welcome (quiz done ~10 minutes ago and not booked yet, lib/welcome-plan.ts),
 * the two booking nudges (quiz done, slot never picked, no call fee paid; held
 * until the flag call_nudge_templates_approved is on), the two call
 * reminders (24h and 1h before her call) and the one free-form report reminder
 * (6 h after she said she has a thyroid report). The route keeps its old name because
 * the crons call it by this path.
 *
 * The four Rs 299 jobs that used to run here (checkout_pending_v2,
 * payment_reminder_day2_v2, booking_nudge_1h_v2, booking_nudge_day3_v2) were
 * removed on 30-Nov-2026. The call fee has its own message and its own job
 * (lib/jobs/call-fee.ts), one of the automatic jobs this run ends with.
 *
 * THE SHOW-UP MESSAGES (lib/show-up, 9-Dec-2026): the morning-of message, the
 * one ten minutes before her call, and the rebook message two hours after a
 * call he marked as not joined. Each has its own switch in lib/send-modes
 * (morning_of, starting_10m, noshow_rebook), starting at only-me. They are
 * remembered in D1 (booking_claims), not in sheet columns, and go through the
 * same per-run send budget as everything else.
 *
 * AUTHORIZATION — one of:
 *   Authorization: Bearer <CRON_SECRET>     (the worker's own cron trigger,
 *                                            every 5 minutes)
 *   x-admin-key: <admin key>                (you, from the dashboard or curl)
 *
 * ONE RUN AT A TIME (lib/poll-health.ts). A live run first claims the poll in
 * D1 (settings, key lock:poll). A second live caller inside four minutes gets
 * 200 { ok: true, skipped: "locked" } and reads, sends and writes nothing. No
 * D1, or D1 not answering: the run goes ahead as it did before the lock. A
 * dry run never takes the lock.
 *
 * HEARTBEAT. A live run that reaches its end writes one settings row
 * (heartbeat:poll): how many messages it sent and three yes/no flags. GET
 * /api/health and the Today screen read it. A run that throws writes none.
 *
 * TESTING WITHOUT SPENDING ANYTHING
 *   ?dryRun=1   Runs every rule, returns exactly who WOULD be messaged and why
 *               everyone else was skipped, then sends nothing and writes
 *               nothing. No WhatsApp conversation is opened, no Meta event is
 *               involved at any point — this job never touches the Pixel or the
 *               Conversions API, so it cannot affect the running ad's learning.
 *   ?at=<ISO>   With ?dryRun=1 only: plan the call reminders and the show-up
 *               messages as if it were that moment, e.g. 08:35 IST on the day
 *               of a test booking. A live run ignores it.
 *   ?limit=1    Cap a live run to a single send while you watch one arrive.
 *               It is a live run, so it takes the run lock like any other:
 *               inside four minutes of the last run it answers "locked".
 *
 * IDEMPOTENCY: each job writes its own "... Sent" stamp into her row. The cron
 * is stateless and may be retried; the sheet is what remembers.
 */
import { NextRequest, NextResponse } from "next/server";
import { google } from "@/lib/google";
import { googleClientOptions } from "@/lib/google-fetch";
import { checkAdminKey, fetchCalBookingState } from "../../admin/_lib";
import { colLetter, RESERVED_INDEXES, ensureGridColumns, MATCH_COLUMNS } from "@/lib/lead-sheet";
import { GATE_OUTCOME_HEADER } from "@/lib/decode-gate";
import {
  sendWhatsAppTemplate,
  sendTryingLanguages,
  isTemplateMissing,
  isTemplateConfigError,
  isWhatsAppConfigured,
  sendQuizResult,
  ASSESSMENT_RESULT_TEMPLATE,
  waTemplatesV3Mode,
  waTemplatesV3For,
  sendWhatsAppText,
  toWhatsAppNumber,
  isTokenError,
  type WhatsAppResult,
} from "@/lib/whatsapp";
import {
  planFreeBookingNudges,
  planCallReminders,
  callReminderGateFrom,
  freeNudgeCalGateFrom,
  formatSessionTimeIST,
  firstNameOf,
  DEFAULT_LIMIT,
  type CallReminderColumns,
  type FreeBookingNudgeColumns,
  type ReminderCandidate,
  isWithinSendingHoursIST,
  gateFreeNudges,
  withoutFeePayers,
  sendFreeNudge,
  FREE_NUDGE_STAGE1,
  FREE_NUDGE_STAGE2,
  planCallReminder1h,
  CALL_REMINDER_1H_TEMPLATE,
  CALL_REMINDER_1H_V2_TEMPLATE,
  planCallReminder24h,
  sendTemplateAttempts,
  CALL_REMINDER_24H_TEMPLATE,
  CALL_REMINDER_24H_V2_TEMPLATE,
  planReportNudgeBase,
  planReportNudges,
  sendReportNudge,
  parseSheetTime,
  type CallReminderCandidate,
  type ReportFlowStates,
} from "@/lib/reminder-plan";
import { meetUrlFor, readUpcomingCalBookings } from "@/lib/precall-story";
import { optedOutSet, applyOptOut } from "@/lib/wa-optout";
import { messagesOffSet, withoutMessagesOff, WELCOME_MESSAGES_OFF } from "@/lib/messages-off";
import { runAllJobs, type JobResult } from "@/lib/jobs";
import {
  CAP_HOLD_ERROR,
  openWindowPhones,
  readCapHold,
  splitByCap,
  splitMarketingByWindow,
  windowMessagesFrom,
} from "@/lib/wa-cap";
import { getLedgerDb, type D1Database } from "@/lib/ledger";
import { readFlowStates, claimReportNudge } from "@/lib/wa-flow-state";
import { appendMessage } from "@/lib/wa-messages";
import {
  planDelayedWelcomes,
  WELCOME_HEADER,
  WELCOME_AT_HEADER,
  WELCOME_DUE,
  WELCOME_SENT,
  WELCOME_OPTED_OUT,
  WELCOME_LIMIT,
  WELCOME_MAX_AGE_HOURS,
  WELCOME_NURTURE_MAX_AGE_HOURS,
  type WelcomeCandidate,
} from "@/lib/welcome-plan";
import { THYROID_SCORE_HEADER, BLOCKERS_HEADER } from "@/lib/leads-header";
import { isLeadIdShape } from "@/lib/lead-lookup";
import { sameIstDay } from "@/lib/next-action";
import { joinChecksDue, ownerAlertPhone, runJoinAlerts } from "@/lib/owner-alert";
import { modeCovers, readModes } from "@/lib/send-modes";
import { hasRoom, readSent } from "@/lib/message-limit";
import { readFlags } from "@/lib/automation-flags";
import { feePhoneKey, readPayers } from "@/lib/call-fee-store";
import { CALLS_SHEET, parseCallRows } from "@/lib/crm-calls";
import {
  bookingForSlot,
  callOutcomesFrom,
  prepareShowUp,
  runShowUpStage,
  settleShowUpCap,
  settleShowUpOptOut,
  showUpBookings,
  showUpDryRun,
  showUpMarketingPhones,
  showUpSends,
  type ShowUpSend,
} from "@/lib/show-up";
import {
  claimPollLock,
  lockAllowsRun,
  pollSheetOk,
  welcomePendingStale,
  writePollHeartbeat,
} from "@/lib/poll-health";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The most messages one run sends (THE SEND BUDGET, in GET below). */
const MAX_SENDS_PER_RUN = 8;

const LEADS_SHEET = "Leads";

// ── The booking nudges: quiz done, slot never picked ────────────────────────
// They speak to a woman who has not booked and has not paid the call fee, and
// both name the price of the call. Neither
// goes, as a template or as text, until the flag call_nudge_templates_approved
// (lib/automation-flags) is on: the owner turns it on once Meta has approved
// both. Until then they are planned and counted, and nothing is stamped. Each
// one's button opens her own result page, so each send carries her lead id.
// The stamp titles are the ones the earlier nudges used, so a woman who got
// one of those does not get the same stage again.
//
// The titles below are deliberately NOT the ones this job first used. Reading
// the sheet as A1:BZ hid every column past 78, so its first run appended its
// four stamp columns straight over Quiz Tier, Source Path, Webinar Date and
// Amount Agreed — the first two of which the webinar reminder cron runs on.
// Renaming them makes findCol miss, so fresh columns are claimed at the true
// end of the now-untruncated header. See retired/2026-11/app/api/admin/repair-leads-header.
const FREE_NUDGE_TEMPLATE = "call_nudge_day1_v1";
const FREE_NUDGE_SENT_TITLE = "Free Booking Nudge Sent";
const FREE_NUDGE_AT_TITLE = "Free Booking Nudge At";
const FREE_NUDGE_TEMPLATE2 = "call_nudge_day3_v1";
const FREE_NUDGE2_SENT_TITLE = "Free Booking Nudge 2 Sent";
const FREE_NUDGE2_AT_TITLE = "Free Booking Nudge 2 At";

/**
 * Who this job may never speak to, regardless of booking state.
 *
 * Same index-preserving shape as the retired paid-funnel filter — the phone is
 * blanked in a mapped COPY so per-row stamping still lands on the right row — but it does
 * NOT filter by leadId prefix. The prefix answered "which funnel did she come
 * from", and the free funnel mints the same `dq_` and `sched_` ids, so a
 * prefix test here would exclude nobody and pretend to be a guard.
 *
 * Bot check: a lead saved without a Turnstile token is stamped "unverified".
 * quiz-lead already withholds her welcome message and her Meta events; a bot
 * must not cost a nudge either.
 *
 * The gate is NOT handled here. A gated lead, by timing (nurture_timing) or by
 * budget (nurture_money), gets no nudge from either stage: the planner skips
 * her, from the Gate Outcome column passed in freeNudgeColsBase.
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

// ── Call reminders ──────────────────────────────────────────────────────────
// Anchored to her session time rather than elapsed time. call_reminder_24h
// takes TWO body params (name, session time); call_reminder_1h takes one.
// With WA_TEMPLATES_V3 covering her and a Meet link in Cal.com, the 1h stage
// sends call_reminder_1h_v2 instead (THREE params: name, time, Meet link),
// planned by lib/reminder-plan planCallReminder1h. Likewise the 24h stage sends
// call_reminder_24h_v2 (same two params, plus a line asking for her thyroid
// report) when the switch covers her, no report has arrived and she did not
// answer "no" (planCallReminder24h). The report reminder, a free-form
// text, is planned beside them (planReportNudges).
const CALL_TEMPLATE_24H = CALL_REMINDER_24H_TEMPLATE;
const CALL24_SENT_TITLE = "Call Reminder 24h Sent";
const CALL24_AT_TITLE = "Call Reminder 24h At";
const CALL_TEMPLATE_1H = CALL_REMINDER_1H_TEMPLATE;
const CALL1_SENT_TITLE = "Call Reminder 1h Sent";
const CALL1_AT_TITLE = "Call Reminder 1h At";
// Columns S (18) / T (19) — Booking Status and Session Date, written by
// /api/cal-webhook (lib/booking-state.ts). Resolved by header name first in
// case the live sheet has drifted; the live positions are the fallback.
const BOOKING_STATUS_FALLBACK = 18;
const SESSION_DATE_FALLBACK = 19;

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
  // ?at=<ISO time> stands in for "now" when the call reminders and the
  // show-up messages are planned, so the whole plan for a sample booking can
  // be printed. Honoured ONLY together with dryRun=1; a live run ignores it.
  const atMs = dryRun ? Date.parse(q.get("at") ?? "") : NaN;
  const planNow = () => (Number.isFinite(atMs) ? atMs : Date.now());

  // One live run at a time (lib/poll-health.ts): claimed before anything is
  // read, so a caller that loses reads, sends and writes nothing. No D1, or
  // D1 not answering, lets the run through as before. A dry run sends
  // nothing, so it takes no lock. This claim and the heartbeat at the end are
  // the run's only new outside calls (two D1 statements).
  const pollDb = dryRun ? null : await getLedgerDb();
  if (!dryRun && !lockAllowsRun(await claimPollLock(pollDb, Date.now()))) {
    console.log("[payment-reminder] skipped: another run claimed the poll inside the last four minutes");
    return NextResponse.json({ ok: true, skipped: "locked" });
  }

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
    // His do-not-message list (lib/messages-off), read once for the whole run.
    // Every planner below gets rows where a listed woman has no phone, so she
    // takes no place in a limit, a claim or the send budget. Unreadable: the
    // marketing lists are held further down, the call reminders go. The
    // automatic jobs get the rows as they are, and the list itself.
    const messagesOff = await messagesOffSet({ fresh: true });
    const sheetRows = all.slice(1);
    const { rows, off: offRows } = withoutMessagesOff(sheetRows, MATCH_COLUMNS.phone, messagesOff);
    // For the heartbeat: the header came back with the columns the run needs.
    const sheetOk = pollSheetOk(header);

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
    // a cancel the sheet never heard of (a missed webhook delivery, or a row
    // from before /api/cal-webhook wrote cancels) is invisible, so a failed
    // read sends no call reminder this run.
    // Cal.com's own reminder emails still go out. See CallReminderCalGate.
    const cal = await fetchCalBookingState({ recentPast: true }).catch(() => null);
    const callGate = callReminderGateFrom(cal);
    const freeGate = freeNudgeCalGateFrom(cal);

    const bookedEmails = cal?.state.active;
    // Calls that started in the last JOIN_CHECK_MAX_MINUTES, from the reads
    // above (no extra Cal.com call): the owner's "Did she join?" alert,
    // lib/owner-alert.ts.
    const startedCalls = cal?.state.startedCalls ?? null;

    // Free funnel, quiz done and never booked. Cal.com's active set is passed
    // in because the sheet's booking columns miss most real bookings; a woman
    // who booked yesterday and whose row was never stamped is exactly who must
    // not receive "you did not pick a call time".
    const freeNudgeColsBase = {
      name: 2,
      phone: 3,
      createdAt: 0, // pinned column A, "Timestamp", written on create
      paid: findCol(header, "Paid"),
      bookingStatus: byNameOr("Booking Status", BOOKING_STATUS_FALLBACK),
      sessionDate: byNameOr("Session Date", SESSION_DATE_FALLBACK),
      email: findCol(header, "Email"),
      // Gated leads, by timing or by budget, are left out of both stages.
      // -1 until the quiz has written the column once.
      gateOutcome: findCol(header, GATE_OUTCOME_HEADER),
      leadId: MATCH_COLUMNS.leadId,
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
      // 20 h to 3 days.
      ...FREE_NUDGE_STAGE1,
      isLeadId: isLeadIdShape,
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
      priorNudgeAt: findCol(header, FREE_NUDGE_AT_TITLE),
    };
    const freeNudge2Plan = planFreeBookingNudges({
      rows: nudgeableRows,
      cols: freeNudge2Cols,
      now: Date.now(),
      // 3 to 10 days.
      ...FREE_NUDGE_STAGE2,
      isLeadId: isLeadIdShape,
      limit,
      bookedEmails,
      cal: freeGate,
    });
    // The flag for the two nudge templates (lib/automation-flags), read only
    // when a nudge is due. Off or unreadable: both lists empty here, before the
    // reads and the send budget below, so neither goes in any form and no row
    // is stamped. The first run after it is on finds the women still in window.
    const nudgeTemplatesApproved = freeNudgePlan.candidates.length || freeNudge2Plan.candidates.length
      ? (await readFlags()).call_nudge_templates_approved
      : null;
    const nudgeGate = gateFreeNudges({ stage1: freeNudgePlan.candidates, stage2: freeNudge2Plan.candidates }, nudgeTemplatesApproved);
    // A woman with a call fee gets neither (lib/reminder-plan withoutFeePayers):
    // one D1 read, only when a nudge may go. Not readable: both wait.
    const nudgePayers = await withoutFeePayers(
      nudgeGate,
      async () => {
        const db = await getLedgerDb();
        return db ? readPayers(db) : null;
      },
      feePhoneKey,
    );
    freeNudgePlan.candidates = nudgePayers.stage1;
    freeNudge2Plan.candidates = nudgePayers.stage2;
    const nudgesHeld = nudgeGate.held.stage1 + nudgeGate.held.stage2 > 0;
    if (nudgesHeld) {
      console.log(`[payment-reminder] free nudges held: their templates are not approved (stage1=${nudgeGate.held.stage1} stage2=${nudgeGate.held.stage2})`);
    }

    // The welcome WhatsApp, queued by quiz-lead ("due" in the Welcome column)
    // and sent here once the row is WELCOME_DELAY_MINUTES old, unless she has
    // booked by then (lib/welcome-plan.ts). Same Cal.com evidence as the free
    // nudges, so a woman who booked straight away is never told to book.
    const welcomeCol = findCol(header, WELCOME_HEADER);
    const welcomePlan = planDelayedWelcomes({
      rows: nudgeableRows,
      cols: {
        leadId: 1,
        name: 2,
        phone: 3,
        createdAt: 0,
        bookingStatus: freeNudgeColsBase.bookingStatus,
        sessionDate: freeNudgeColsBase.sessionDate,
        email: freeNudgeColsBase.email,
        welcome: welcomeCol,
        score: findCol(header, THYROID_SCORE_HEADER),
        markers: findCol(header, BLOCKERS_HEADER),
        // Gated, by budget or timing: her result only, never a fallback
        // that asks her to book (WelcomeCandidate.resultOnly).
        gateOutcome: freeNudgeColsBase.gateOutcome,
      },
      now: Date.now(),
      bookedEmails,
      cal: freeGate,
      limit: Math.min(limit, WELCOME_LIMIT),
    });
    // A due welcome of a listed woman is settled with its own stamp, so it
    // does not sit "due" and is not called a row without a phone.
    const welcomeOff = welcomePlan.settle.filter((s) => offRows.has(s.rowNumber)).map((s) => s.rowNumber);
    welcomePlan.settle = welcomePlan.settle.filter((s) => !offRows.has(s.rowNumber));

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
      rows, cols: call24Cols, now: planNow(), withinHours: 24, notWithinHours: 2, cal: callGate,
    });
    const call1Cols: CallReminderColumns = { ...callColsBase, reminderSent: findCol(header, CALL1_SENT_TITLE) };
    const call1Plan = planCallReminders({
      rows, cols: call1Cols, now: planNow(), withinHours: 1, notWithinHours: 0, cal: callGate,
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

    // call_reminder_24h says "tomorrow at {{2}}". A slot later TODAY (booked
    // this morning for this evening) would read as the wrong day, so the 24h
    // stage skips it; the 1h reminder still reaches her before the call.
    const runAt = planNow();
    const sameDay24 = call24Plan.candidates.filter((c) => sameIstDay(c.sessionAt, runAt)).length;
    call24Plan.candidates = call24Plan.candidates.filter((c) => !sameIstDay(c.sessionAt, runAt));

    // The show-up messages (lib/show-up): morning-of, 10 minutes before and
    // the no-show rebook, each behind its own switch in lib/send-modes, which
    // starts at only-me. Planned from the Cal.com bookings read above (no
    // extra Cal.com call) and the rows already in memory. The same step holds
    // a 24h reminder back while her booking is under six hours old, and drops
    // a 1h reminder with under 20 minutes left when the 10-minute message
    // carries the link. It sends nothing and claims nothing, and never throws.
    const showUp = await prepareShowUp(
      {
        rows, cols: callColsBase, leadIdCol: MATCH_COLUMNS.leadId, now: runAt, dryRun,
        gate: callGate, raw: cal?.state.pollBookings ?? null, activePhones: cal?.state.activePhones ?? null,
        call24: call24Plan.candidates, call1: call1Plan.candidates,
      },
      {
        readModes: () => readModes(),
        db: getLedgerDb,
        ownerAlertPhone: ownerAlertPhone(),
        // The Calls tab, read at most once a run and only when a rebook for an
        // unmarked call is otherwise ready: did Fathom record her as attended.
        readCallOutcomes: async () => {
          const r = await sheets.spreadsheets.values.get({ spreadsheetId, range: `${CALLS_SHEET}!A1:BZ` });
          return callOutcomesFrom(parseCallRows((r.data.values as string[][]) ?? []));
        },
      },
    );
    call24Plan.candidates = showUp.call24;
    call1Plan.candidates = showUp.call1;

    // At most five automatic messages before a call (lib/message-limit). The
    // 1-hour and 10-minute messages are never asked. Her booking comes from the
    // Cal.com read above; each question is one D1 read, only for a message that
    // would otherwise go.
    let limitBookings: ReturnType<typeof showUpBookings> | undefined;
    const limitHeld = { morning: 0, h24: 0, extra: 0 };
    const roomFor = async (
      what: "morning" | "h24" | "extra",
      c: { phone: string; name: string; email: string; startMs: number },
      h24Sent = false,
    ): Promise<boolean> => {
      const morningOn = showUp.summary.approved === true && !!showUp.summary.modes && modeCovers(showUp.summary.modes.morning_of, c);
      // With no morning message for her, the extras alone never take the 24-hour reminder's place.
      if (what === "h24" && !morningOn) return true;
      if (limitBookings === undefined) limitBookings = showUpBookings(cal?.state.pollBookings ?? null);
      const b = bookingForSlot(limitBookings, c.phone, c.startMs);
      const call = { uid: b?.uid, phone: c.phone, startMs: c.startMs, createdMs: b?.createdMs };
      const ok = hasRoom(what, call, await readSent(await getLedgerDb().catch(() => null), call), { morningOn, h24Sent });
      if (!ok) limitHeld[what]++;
      return ok;
    };
    const rowCell = (rowNumber: number, col: number) => (col >= 0 ? String(rows[rowNumber - 2]?.[col] ?? "").trim() : "");
    const limitWho = (c: { phone: string; name: string; rowNumber: number; sessionAt: number }) => ({
      phone: c.phone, name: c.name, email: rowCell(c.rowNumber, callColsBase.email), startMs: c.sessionAt,
    });
    const h24SentTo = (rowNumber: number) => rowCell(rowNumber, call24Cols.reminderSent) !== "";
    const withRoom = async <T,>(list: T[], ask: (c: T) => Promise<boolean>): Promise<T[]> => {
      const keep: T[] = [];
      for (const c of list) if (await ask(c)) keep.push(c);
      return keep;
    };
    call24Plan.candidates = await withRoom(call24Plan.candidates, (c) => roomFor("h24", limitWho(c)));
    showUp.morningOf = await withRoom(showUp.morningOf, (c) => roomFor("morning", limitWho(c), h24SentTo(c.rowNumber)));
    showUp.summary.morningOf.toSend = showUp.morningOf.length;

    // WA_TEMPLATES_V3 (lib/whatsapp): who the new templates and the report
    // reminder may reach. Unset: nobody, and nothing below reads D1 for them.
    const v3Mode = waTemplatesV3Mode(process.env.WA_TEMPLATES_V3);
    const callEmailCol = callColsBase.email;
    const v3Covers = (c: CallReminderCandidate): boolean =>
      waTemplatesV3For(v3Mode, {
        name: c.name,
        email: callEmailCol >= 0 ? String(rows[c.rowNumber - 2]?.[callEmailCol] ?? "").trim() : "",
        phone: c.phone,
      });

    // The report reminder starts from her call, read exactly as the
    // call reminders read it: a booked row whose slot Cal.com confirms, still
    // more than an hour away (planReportNudgeBase; no Cal.com, nobody). Only
    // the women the switch covers go on to the opt-out and flow-state reads.
    // Switch unset: not even planned (CPU is 10 ms a request on the free plan).
    const nudgeBase: CallReminderCandidate[] =
      v3Mode === "off" ? [] : planReportNudgeBase({ rows, cols: callColsBase, now: runAt, cal: callGate }).candidates;
    const nudgeBaseCovered = nudgeBase.filter(v3Covers);

    // "Reply STOP any time" (lib/wa-optout): ONE D1 read for every candidate
    // of this run, then each list drops the women who opted out. Unreadable:
    // the nudges wait for the next run; the call reminders go.
    const everyone = [
      ...welcomePlan.candidates, ...freeNudgePlan.candidates, ...freeNudge2Plan.candidates,
      ...call24Plan.candidates, ...call1Plan.candidates, ...nudgeBaseCovered, ...showUpSends(showUp),
    ].map((c) => c.phone);
    const optedOut = everyone.length ? await optedOutSet(everyone) : new Set<string>();
    // The show-up lists lose the women who replied STOP (counted in showUp.summary).
    settleShowUpOptOut(showUp, optedOut, messagesOff === null);
    // The welcome is marketing. A woman who replied STOP is settled as
    // "optout" rather than left "due", so she is not re-checked every poll.
    const welcomeOpt = applyOptOut(welcomePlan.candidates, optedOut, "marketing");
    const welcomeOptedOut: WelcomeCandidate[] = optedOut
      ? welcomePlan.candidates.filter((c) => !welcomeOpt.keep.includes(c))
      : [];
    welcomePlan.candidates = welcomeOpt.keep;
    const nudge1Opt = applyOptOut(freeNudgePlan.candidates, optedOut, "marketing");
    const nudge2Opt = applyOptOut(freeNudge2Plan.candidates, optedOut, "marketing");
    const call24Opt = applyOptOut(call24Plan.candidates, optedOut, "booking");
    const call1Opt = applyOptOut(call1Plan.candidates, optedOut, "booking");
    freeNudgePlan.candidates = nudge1Opt.keep;
    freeNudge2Plan.candidates = nudge2Opt.keep;
    call24Plan.candidates = call24Opt.keep;
    call1Plan.candidates = call1Opt.keep;
    const optOut = {
      listReadable: optedOut !== null,
      skipped: { welcome: welcomeOpt.optedOut, stage1: nudge1Opt.optedOut, stage2: nudge2Opt.optedOut, h24: call24Opt.optedOut, h1: call1Opt.optedOut },
      held: { welcome: welcomeOpt.held, stage1: nudge1Opt.held, stage2: nudge2Opt.held },
    };
    // His do-not-message list unreadable: the same rule as for STOP.
    const heldForMessagesOff = messagesOff === null
      ? { welcome: welcomePlan.candidates.length, stage1: freeNudgePlan.candidates.length, stage2: freeNudge2Plan.candidates.length }
      : { welcome: 0, stage1: 0, stage2: 0 };
    if (messagesOff === null) {
      welcomePlan.candidates = [];
      freeNudgePlan.candidates = [];
      freeNudge2Plan.candidates = [];
      console.warn("[payment-reminder] do-not-message list unreadable: welcomes, free nudges and jobs held this run, call reminders sent");
    }
    if (optedOut === null) {
      console.warn(`[payment-reminder] opt-out list unreadable: free nudges held this run (stage1=${nudge1Opt.held} stage2=${nudge2Opt.held}), call reminders sent`);
    }

    // The 24-hour hold after Meta's per-user limit on marketing templates
    // (#131049, lib/wa-cap.ts, WA-10). ONE D1 read, and only on a run where a
    // marketing template could go: both free nudges, and a welcome with no
    // score to send (its only template is the marketing one). A held woman
    // leaves the list here, so she is not sent, not stamped and takes nothing
    // from the send budget; a later run picks her up once the 24 hours have
    // passed and her own window still allows. The call reminders and her
    // utility result are never held. Unreadable: nobody is held.
    const welcomeNeedsMarketing = (c: WelcomeCandidate) => !c.resultOnly && !(c.leadId && c.score && c.markers);
    const capHold = await readCapHold(
      [...welcomePlan.candidates.filter(welcomeNeedsMarketing), ...freeNudgePlan.candidates, ...freeNudge2Plan.candidates].map((c) => c.phone)
        // The show-up messages count as marketing until their names are on the Utility list.
        .concat(showUpMarketingPhones(showUp)),
      { now: () => runAt },
    );
    settleShowUpCap(showUp, capHold);
    const welcomeCap = splitByCap(welcomePlan.candidates.filter(welcomeNeedsMarketing), capHold);
    // The free nudges look at her 24-hour window first (lib/wa-cap
    // splitMarketingByWindow): open, the same words go as free-form text, which
    // no cap holds and Meta does not charge; shut, the template as before,
    // unless the cap holds her. ONE Sheets read of the Messages tab, only on a
    // civil-hour run with a nudge to send. Unreadable: every nudge takes the
    // template path, as before.
    const nudgePhones = [...freeNudgePlan.candidates, ...freeNudge2Plan.candidates].map((c) => c.phone);
    const windowOpen = nudgePhones.length && isWithinSendingHoursIST(runAt)
      ? openWindowPhones(
          await sheets.spreadsheets.values
            .get({ spreadsheetId, range: "Messages!A2:C" })
            .then((r) => windowMessagesFrom(r.data.values as unknown[][]))
            .catch(() => null),
          nudgePhones,
          runAt,
        )
      : null;
    const nudge1Split = splitMarketingByWindow(freeNudgePlan.candidates, windowOpen, capHold);
    const nudge2Split = splitMarketingByWindow(freeNudge2Plan.candidates, windowOpen, capHold);
    const textNudge = new Set([...nudge1Split.text, ...nudge2Split.text]);
    welcomePlan.candidates = welcomePlan.candidates.filter((c) => !welcomeCap.held.includes(c));
    freeNudgePlan.candidates = freeNudgePlan.candidates.filter((c) => !nudge1Split.held.includes(c));
    freeNudge2Plan.candidates = freeNudge2Plan.candidates.filter((c) => !nudge2Split.held.includes(c));
    // Counts only. `welcome` also counts a marketing fallback held at send time.
    const heldForCap = { welcome: welcomeCap.held.length, stage1: nudge1Split.held.length, stage2: nudge2Split.held.length };

    // WA_TEMPLATES_V3 (lib/whatsapp): which template each 1h reminder tries.
    // Unset: today's call_reminder_1h for everyone and NO extra read. Set and
    // covering at least one candidate: ONE more Cal.com read (the upcoming
    // page, about 1 outside call) for the Meet link of her slot. No link
    // found, or Cal.com unreadable: today's template for that woman.
    const call1Covered = call1Plan.candidates.filter((c) => waTemplatesV3For(v3Mode, { name: c.name, phone: c.phone }));
    const meetBookings = call1Covered.length
      ? await readUpcomingCalBookings({ apiKey: process.env.CAL_API_KEY })
      : null;
    const call1Sends = new Map(
      call1Plan.candidates.map((c) => [
        c,
        planCallReminder1h({
          name: c.name,
          sessionAt: c.sessionAt,
          v3: call1Covered.includes(c),
          meetUrl: meetUrlFor(meetBookings, c.phone, c.sessionAt),
        }),
      ] as const),
    );
    // Her report answer and report-received stamp (lib/wa-flow-state), for the
    // 24h template choice and the report reminder: ONE D1 read for the whole
    // run, and none when the switch covers nobody here. null means the ledger
    // did not answer: every 24h reminder is today's call_reminder_24h and no
    // report reminder goes this run.
    const call24Covered = call24Plan.candidates.filter(v3Covers);
    const flowPhones = [...new Set([...call24Covered, ...nudgeBaseCovered].map((c) => c.phone))];
    const ledgerDb: D1Database | null = flowPhones.length ? await getLedgerDb() : null;
    const flows: ReportFlowStates = flowPhones.length ? await readFlowStates(ledgerDb, flowPhones) : new Map();
    if (!flows) {
      console.warn(
        `[payment-reminder] flow state unreadable: ${call24Covered.length} 24h reminder(s) use ${CALL_TEMPLATE_24H}, report reminders held this run`,
      );
    }
    const call24Sends = new Map(
      call24Plan.candidates.map((c) => [
        c,
        planCallReminder24h({
          name: c.name, phone: c.phone, sessionAt: c.sessionAt, v3: call24Covered.includes(c), flows,
        }),
      ] as const),
    );
    // The one free report reminder (lib/reminder-plan reportNudgeTiming): 2 h
    // after she said yes or old, 3 h after an unanswered question, 1 h for a
    // same-day call, never after 23 h. Opted out: never; list unreadable:
    // held, like the marketing nudges. Civil hours only: it is a text from
    // the coach.
    const reportNudgePlan = planReportNudges({
      base: nudgeBase,
      now: runAt,
      v3For: v3Covers,
      flows,
      optedOut: messagesOff === null ? null : optedOut,
      civilHour: isWithinSendingHoursIST(runAt),
    });
    // At most one report request per run: a woman whose 24 h reminder this run
    // is v2 (it carries the report line) gets no nudge now. If the nudge is
    // still due it goes on a later run.
    const v2ThisRun = new Set(
      [...call24Sends.entries()].filter(([, p]) => p.reason === "v2").map(([c]) => String(c.phone).replace(/\D/g, "").slice(-10)),
    );
    reportNudgePlan.candidates = reportNudgePlan.candidates.filter(
      (c) => !v2ThisRun.has(String(c.phone).replace(/\D/g, "").slice(-10)),
    );
    reportNudgePlan.candidates = await withRoom(reportNudgePlan.candidates, (c) =>
      roomFor("extra", limitWho(c), h24SentTo(c.rowNumber)));

    const templatesV3 = {
      mode: v3Mode,
      call1Covered: call1Covered.length,
      meetLookup: !call1Covered.length ? "not_needed" : meetBookings ? "ok" : "cal_unavailable",
      call24Covered: call24Covered.length,
      call24V2Planned: [...call24Sends.values()].filter((p) => p.reason === "v2").length,
      flowRead: !flowPhones.length ? "not_needed" : flows ? "ok" : "ledger_down",
    };

    if (!freeGate && welcomePlan.skipped.calUnavailable) {
      console.warn(
        `[payment-reminder] welcomes held: Cal.com recent bookings unavailable ` +
          `(${cal?.status.recent || cal?.status.error || "fetchCalBookingState threw"}) — ` +
          `${welcomePlan.skipped.calUnavailable} not sent this run; they expire after ${WELCOME_MAX_AGE_HOURS} h (${WELCOME_NURTURE_MAX_AGE_HOURS} h for "not now")`,
      );
    }
    if (optedOut === null && welcomeOpt.held) {
      console.warn(`[payment-reminder] opt-out list unreadable: ${welcomeOpt.held} welcome(s) held this run`);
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
      freeNudgeTemplate: FREE_NUDGE_TEMPLATE,
      freeNudgeTemplate2: FREE_NUDGE_TEMPLATE2,
      window: { limit },
      scanned: rows.length,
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
      // Women skipped because they replied STOP, per job, and nudges held
      // because the list could not be read. Counts only.
      optOut,
      // His do-not-message list (lib/messages-off), counts only: sheet rows
      // left out of every plan, and marketing held because the list could not
      // be read.
      messagesOff: { listReadable: messagesOff !== null, rows: offRows.size, welcomesSettled: welcomeOff.length, held: heldForMessagesOff },
      // Marketing templates held because Meta blocked one to that number in
      // the last 24 hours (#131049). Not sent, not stamped. Counts only.
      heldForCap,
      // The show-up messages and the two reminder rules (lib/show-up), counts
      // only: the three switches as read, what each stage will send, and why
      // the rest were left out (freshBooking, noUid, noMeetLink, modeOff ...).
      showUp: showUp.summary,
      call24SameDaySkipped: sameDay24,
      // Left out because five automatic messages before the call is the most (lib/message-limit). Counts only.
      messageLimitHeld: limitHeld,
      // WA_TEMPLATES_V3: "off" means today's templates. Counts only.
      templatesV3,
      // The report reminder (free-form text), counts only. `base` is
      // every booked call more than an hour away that Cal.com confirms (0
      // while WA_TEMPLATES_V3 is unset: not planned at all).
      reportNudge: {
        base: nudgeBase.length,
        toSend: reportNudgePlan.candidates.length,
        skipped: reportNudgePlan.skipped,
      },
      // The owner's "Did she join?" alert, a count only: calls inside the
      // join window (JOIN_CHECK_MIN_MINUTES to JOIN_CHECK_MAX_MINUTES after
      // the start). Whether one is sent depends on its switch.
      joinCheck: { due: joinChecksDue(startedCalls, Date.now()).length },
      // The delayed welcome (lib/welcome-plan.ts), counts only. `due` is how
      // many rows still wait for it; `settled` is how many get a final stamp
      // this run without a message (booked first, a duplicate, or too old).
      welcome: {
        due: welcomePlan.due,
        toSend: welcomePlan.candidates.length,
        settled: welcomePlan.settle.length + welcomeOptedOut.length + welcomeOff.length,
        skipped: welcomePlan.skipped,
      },
      // The nudges' flag, call_nudge_templates_approved, in every response.
      // `approved` is null when no nudge was due, so it was not read. `held` is
      // how many were due and did not go because it is off; `noLeadId` how many
      // were left out because their row has no usable lead id; `paidFee` how
      // many have a call fee; `heldForPayers` how many wait because the fees
      // could not be read. Counts only.
      freeNudgeApproval: {
        approved: nudgeTemplatesApproved,
        reason: nudgesHeld ? "held: the nudge templates are not approved" : "",
        held: nudgeGate.held,
        noLeadId: { stage1: freeNudgePlan.skipped.noLeadId, stage2: freeNudge2Plan.skipped.noLeadId },
        paidFee: nudgePayers.paid,
        heldForPayers: nudgePayers.held,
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

    /** Jobs that always send one known template, whatever the row holds. */
    const describeFixed = (template: string) => (c: ReminderCandidate) => ({
      ...describe(c),
      wouldUseTemplate: template,
    });

    // THE AUTOMATIC JOBS (lib/jobs): the Fathom heartbeat, call fee, sale record,
    // roadmap, confirm reminder, report reading, Blocker Map, follow-ups and the health
    // dot. A live run runs them last, after the owner's alert and the
    // heartbeat, so their outside calls can never starve either, and only on
    // a run that sent nothing else: a run with messages leaves them for the
    // next poll. Each one is behind its own switch, and a live run runs all of
    // them only when the worker variable AUTOMATION_JOBS is "on": without it,
    // the call fee's job alone (lib/jobs/index). A dry run always
    // plans them and sends nothing. Each job reads the STOP list for its own
    // candidates only (unreadable: that job sends nothing). Cal.com's live
    // bookings come from this run's read above (null when it failed).
    const runJobs = async (takeSend: () => boolean): Promise<JobResult[]> => {
      const jobs = await runAllJobs({
        now: runAt, dryRun, takeSend, db: getLedgerDb, sheet: { header, rows: sheetRows }, optedOut: (phones) => optedOutSet([...phones]),
        messagesOff,
        calBookings: callGate?.activeStarts ?? null,
        pollBookings: cal?.state.pollBookings ?? null,
        hasRoom: (who) => roomFor("extra", who),
      }, { all: dryRun || process.env.AUTOMATION_JOBS === "on" });
      for (const j of jobs) {
        if (j.error || j.sent || j.failed) {
          console.log(`[payment-reminder] job ${j.job} sent=${j.sent} failed=${j.failed}${j.error ? ` error=${j.error}` : ""}`);
        }
      }
      return jobs;
    };

    if (dryRun) {
      // Full detail, because the whole point of a dry run is to let you check
      // the list against the sheet by eye before any money is spent.
      return NextResponse.json({
        ...summary,
        jobs: await runJobs(() => false),
        wouldWelcome: welcomePlan.candidates.map((c) => ({
          row: c.rowNumber, firstName: firstNameOf(c.name), phone: `***${c.phone.slice(-4)}`,
          ageMinutes: c.ageMinutes,
          wouldUseTemplate: c.leadId && c.score && c.markers
            ? ASSESSMENT_RESULT_TEMPLATE
            : c.resultOnly ? "none (result only)" : "welcome_lead_v2",
          resultOnly: c.resultOnly,
        })),
        wouldSettleWelcome: [
          ...welcomePlan.settle,
          ...welcomeOptedOut.map((c) => ({ rowNumber: c.rowNumber, outcome: WELCOME_OPTED_OUT })),
          ...welcomeOff.map((rowNumber) => ({ rowNumber, outcome: WELCOME_MESSAGES_OFF })),
        ],
        wouldNudgeFreeBooking: freeNudgePlan.candidates.map(describeFixed(FREE_NUDGE_TEMPLATE)),
        wouldNudgeFreeBookingDay3: freeNudge2Plan.candidates.map(describeFixed(FREE_NUDGE_TEMPLATE2)),
        freeNudgeSkipped: { stage1: freeNudgePlan.skipped, stage2: freeNudge2Plan.skipped },
        freeNudgeWithinSendingHoursIST: isWithinSendingHoursIST(),
        // -1 anywhere here means the stamp cannot be read back, so the job
        // would repeat itself forever. It is the first thing to check when a
        // nudge goes out twice.
        sheetColumns: {
          headerWidth: header.length,
          welcome: welcomeCol,
          welcomeAt: findCol(header, WELCOME_AT_HEADER),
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
          wouldUseTemplate: call24Sends.get(c)?.attempts[0]?.template ?? CALL_TEMPLATE_24H,
          templateReason: call24Sends.get(c)?.reason ?? "v3_off",
        })),
        wouldNudgeReport: reportNudgePlan.candidates.map((c) => ({
          row: c.rowNumber, phone: `***${c.phone.slice(-4)}`,
          kind: c.kind,
          answer: c.answer,
          sameDay: c.sameDay,
          hoursSinceAnswer: Math.round(((runAt - c.refAt) / 3600000) * 10) / 10,
          hoursUntilCall: Math.round(c.hoursUntil * 10) / 10,
        })),
        wouldRemindCall1h: call1Plan.candidates.map((c) => ({
          row: c.rowNumber, name: c.name, phone: `***${c.phone.slice(-4)}`,
          sessionTimeIST: formatSessionTimeIST(c.sessionAt),
          hoursUntil: Math.round(c.hoursUntil * 10) / 10,
          wouldUseTemplate: call1Sends.get(c)?.attempts[0]?.template ?? CALL_TEMPLATE_1H,
          templateReason: call1Sends.get(c)?.reason ?? "v3_off",
        })),
        callReminderSkipped: { h24: call24Plan.skipped, h1: call1Plan.skipped },
        // wouldSendStarting10m, wouldSendMorningOf, wouldRebookNoShow and the
        // four skip counts, planned for `planAt` when ?at= was given.
        ...showUpDryRun(showUp, runAt),
        ...(Number.isFinite(atMs) ? { planAt: new Date(atMs).toISOString() } : {}),
      });
    }

    // The run's heartbeat (lib/poll-health.ts), written by every live run that
    // reaches its end: a count and three yes/no flags, nothing about anyone.
    // `settled` are the sheet rows whose Welcome cell this run stamped; the
    // quiz time is read from the same column the welcome planner reads.
    const beat = (sent: number, waTokenError: boolean, settled: ReadonlySet<number>) =>
      writePollHeartbeat(
        pollDb,
        {
          sent,
          sheetOk,
          pendingStale: welcomePendingStale({
            rows,
            welcomeCol,
            createdAtCol: freeNudgeColsBase.createdAt,
            dueValue: WELCOME_DUE,
            parseTime: parseSheetTime,
            settledRows: settled,
            now: Date.now(),
          }),
          waTokenError,
        },
        Date.now(),
      );

    const nothingToDo =
      !welcomePlan.candidates.length &&
      !welcomePlan.settle.length &&
      !welcomeOptedOut.length &&
      !welcomeOff.length &&
      !call24Plan.candidates.length &&
      !call1Plan.candidates.length &&
      !freeNudgePlan.candidates.length &&
      !freeNudge2Plan.candidates.length &&
      !reportNudgePlan.candidates.length &&
      !showUpSends(showUp).length;
    if (nothingToDo) {
      console.log(
        `[payment-reminder] nothing to send — ` +
          `welcome=${JSON.stringify({ due: welcomePlan.due, ...welcomePlan.skipped })} ` +
          `freeNudges=${JSON.stringify(freeNudgePlan.skipped)} ` +
          `freeNudges2=${JSON.stringify(freeNudge2Plan.skipped)} ` +
          `calls24=${JSON.stringify(call24Plan.skipped)} calls1=${JSON.stringify(call1Plan.skipped)} ` +
          `reportNudge=${JSON.stringify(reportNudgePlan.skipped)}`,
      );
      // Nothing for a lead this run: the owner's alert (at most two a run; it
      // never throws) and the heartbeat, then the automatic jobs with the whole
      // send budget, unless an alert went (then they wait for the next poll).
      const ownerAlerts = await runJoinAlerts(startedCalls);
      await beat(0, false, new Set());
      let jobSends = MAX_SENDS_PER_RUN;
      const jobs = ownerAlerts.sent ? null : await runJobs(() => (jobSends > 0 ? (jobSends--, true) : false));
      return NextResponse.json({ ...summary, sent: 0, failed: 0, ownerAlerts, jobs, results: [] });
    }

    // Create every bookkeeping column before any send, so a send can never
    // happen with nowhere to record that it happened — that would re-nudge her
    // on every future run.
    let call24SentCol = call24Cols.reminderSent;
    let call24AtCol = findCol(header, CALL24_AT_TITLE);
    let call1SentCol = call1Cols.reminderSent;
    let call1AtCol = findCol(header, CALL1_AT_TITLE);
    let freeNudgeSentCol = freeNudgeCols.nudgeSent;
    let freeNudgeAtCol = findCol(header, FREE_NUDGE_AT_TITLE);
    let freeNudge2SentCol = freeNudge2Cols.nudgeSent;
    let freeNudge2AtCol = findCol(header, FREE_NUDGE2_AT_TITLE);
    let welcomeSentCol = welcomeCol;
    let welcomeAtCol = findCol(header, WELCOME_AT_HEADER);
    {
      const next = [...header];
      const claim = (idx: number, title: string): number => {
        if (idx >= 0 && !RESERVED_INDEXES.has(idx)) return idx;
        const at = next.length;
        next.push(title);
        return at;
      };
      call24SentCol = claim(call24SentCol, CALL24_SENT_TITLE);
      call24AtCol = claim(call24AtCol, CALL24_AT_TITLE);
      call1SentCol = claim(call1SentCol, CALL1_SENT_TITLE);
      call1AtCol = claim(call1AtCol, CALL1_AT_TITLE);
      freeNudgeSentCol = claim(freeNudgeSentCol, FREE_NUDGE_SENT_TITLE);
      freeNudgeAtCol = claim(freeNudgeAtCol, FREE_NUDGE_AT_TITLE);
      freeNudge2SentCol = claim(freeNudge2SentCol, FREE_NUDGE2_SENT_TITLE);
      freeNudge2AtCol = claim(freeNudge2AtCol, FREE_NUDGE2_AT_TITLE);
      // The Welcome column itself is placed by quiz-lead when it queues the
      // first welcome, so a due row always has it; only "Welcome At" may be new.
      if (welcomePlan.candidates.length || welcomePlan.settle.length || welcomeOptedOut.length || welcomeOff.length) {
        welcomeSentCol = claim(welcomeSentCol, WELCOME_HEADER);
        welcomeAtCol = claim(welcomeAtCol, WELCOME_AT_HEADER);
      }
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

    // THE SEND BUDGET. A free-plan Worker invocation may make 50 outside calls
    // in all. Each send here costs about four (the Graph call, plus the Messages
    // tab mirror: a Sheets client, ensureTab, append), and the run itself
    // spends about six before the first send (token, sheet read, Cal.com,
    // header). Past roughly eleven sends the next call throws, the stamps
    // below are never written, and the next poll, five minutes later, sends
    // the same messages again. So one run sends at most MAX_SENDS_PER_RUN, in
    // order of urgency, and leaves the rest unstamped for the next poll:
    // 8 x 4 + 6 + up to 5 stamp writes = 43, under 50. A deferred message is
    // five minutes late, never lost and never doubled. The automatic jobs
    // (lib/jobs) get this budget only when nothing in the run has asked it.
    let sendsLeft = MAX_SENDS_PER_RUN;
    let deferredForBudget = 0;
    const takeSend = (): boolean => {
      if (sendsLeft <= 0) {
        deferredForBudget++;
        return false;
      }
      sendsLeft--;
      return true;
    };
    // Each job's stamps are written straight after that job, in its own
    // batch, so a failure later in the run can never un-record a message that
    // already went out (the same rule the welcome follows below).
    type Stamp = { range: string; values: string[][] };
    const writeStamps = async (stamps: Stamp[]) => {
      if (!stamps.length) return;
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId,
        requestBody: { valueInputOption: "USER_ENTERED", data: stamps },
      });
    };

    // The show-up stages (lib/show-up runShowUpStage). Each send asks the same
    // budget (takeSend), claims its booking in D1 before it sends, and stamps
    // nothing in the sheet. A template Meta has not approved halts its stage.
    const sendShowUp = async (sends: ShowUpSend[]) => {
      const stage = await runShowUpStage(sends, {
        takeSend,
        db: getLedgerDb,
        send: (s) => sendTryingLanguages((language) => sendWhatsAppTemplate(s.phone, s.template, s.params, language, s.buttonParam)),
        isConfigError: isTemplateConfigError,
      });
      results.push(...stage);
    };

    // Sequential, not parallel. Meta rate-limits template sends per number, and
    // a batch arriving all at once is also a worse experience than a trickle.
    //
    // Ten minutes before her call, FIRST: it is the one message that is
    // worthless five minutes late.
    await sendShowUp(showUp.starting10m);

    // Call reminder, 1h out, NEXT: "starts in one hour" is worthless late, so
    // it gets the budget before anything else. One body param, or three with
    // call_reminder_1h_v2 (WA_TEMPLATES_V3, planned above). If Meta refuses v2
    // as a config error (not approved, wrong param count), the same woman gets
    // today's template at once, which asks the budget as a second send, and no
    // one else in this run tries v2 again.
    const call1Stamps: Stamp[] = [];
    let call1V2Refused = false;
    for (const c of call1Plan.candidates) {
      if (!takeSend()) continue;
      const plan = call1Sends.get(c) ?? planCallReminder1h({ name: c.name, sessionAt: c.sessionAt, v3: false });
      const attempts = call1V2Refused
        ? plan.attempts.filter((a) => a.template !== CALL_REMINDER_1H_V2_TEMPLATE)
        : plan.attempts;
      let r: WhatsAppResult = { sent: false, skipped: "no template planned" };
      let usedTemplate = CALL_TEMPLATE_1H;
      for (const [n, attempt] of attempts.entries()) {
        if (n > 0 && !takeSend()) break; // a fallback is a second send
        usedTemplate = attempt.template;
        r = await sendTryingLanguages((language) =>
          sendWhatsAppTemplate(c.phone, attempt.template, attempt.params, language),
        );
        if (r.sent || attempt.template !== CALL_REMINDER_1H_V2_TEMPLATE || !isTemplateConfigError(r.error)) break;
        call1V2Refused = true;
        console.warn(`[payment-reminder] ${CALL_REMINDER_1H_V2_TEMPLATE} not sendable (${r.error}): falling back to ${CALL_TEMPLATE_1H} for this run`);
      }
      results.push({
        job: "call_reminder_1h", row: c.rowNumber, phone: `***${c.phone.slice(-4)}`,
        sent: r.sent, template: usedTemplate, detail: r.error || r.skipped,
      });
      if (r.sent) {
        call1Stamps.push({ range: `${LEADS_SHEET}!${colLetter(call1SentCol)}${c.rowNumber}`, values: [["Y"]] });
        call1Stamps.push({ range: `${LEADS_SHEET}!${colLetter(call1AtCol)}${c.rowNumber}`, values: [[stampedAt]] });
      }
    }
    await writeStamps(call1Stamps);

    // The morning-of message, for a call later today.
    await sendShowUp(showUp.morningOf);

    // Call reminder, 24h out. TWO body params: her name and her session time,
    // rendered in IST because that is how she will read it. Both templates take
    // the same two; call_reminder_24h_v2 (planned above) adds the report line.
    // If Meta refuses v2 as a config error (not approved yet, wrong params),
    // the same woman gets today's template at once, which asks the budget as a
    // second send, and no one else in this run tries v2 again.
    const call24Stamps: Stamp[] = [];
    let call24V2Refused = false;
    for (const c of call24Plan.candidates) {
      if (!takeSend()) continue;
      const plan = call24Sends.get(c) ?? planCallReminder24h({
        name: c.name, phone: c.phone, sessionAt: c.sessionAt, v3: false, flows: null,
      });
      const { result: r, template: usedTemplate, newRefused } = await sendTemplateAttempts({
        attempts: call24V2Refused
          ? plan.attempts.filter((a) => a.template !== CALL_REMINDER_24H_V2_TEMPLATE)
          : plan.attempts,
        newTemplate: CALL_REMINDER_24H_V2_TEMPLATE,
        send: (attempt) =>
          sendTryingLanguages((language) => sendWhatsAppTemplate(c.phone, attempt.template, attempt.params, language)),
        isConfigError: isTemplateConfigError,
        takeSend,
      });
      if (newRefused && !call24V2Refused) {
        call24V2Refused = true;
        console.warn(`[payment-reminder] ${CALL_REMINDER_24H_V2_TEMPLATE} not sendable: falling back to ${CALL_TEMPLATE_24H} for this run`);
      }
      if (plan.reason !== "v3_off") {
        console.log(`[payment-reminder] 24h reminder ***${c.phone.slice(-4)}: ${usedTemplate} (${plan.reason}) sent=${r.sent}`);
      }
      results.push({
        job: "call_reminder_24h", row: c.rowNumber, phone: `***${c.phone.slice(-4)}`,
        sent: r.sent, template: usedTemplate, detail: r.error || r.skipped,
      });
      if (r.sent) {
        call24Stamps.push({ range: `${LEADS_SHEET}!${colLetter(call24SentCol)}${c.rowNumber}`, values: [["Y"]] });
        call24Stamps.push({ range: `${LEADS_SHEET}!${colLetter(call24AtCol)}${c.rowNumber}`, values: [[stampedAt]] });
      }
    }
    await writeStamps(call24Stamps);

    // The delayed welcome, after the call reminders and before the nudges: it
    // answers a quiz she finished minutes ago, so it is the next most
    // time-sensitive. No civil-hours gate, deliberately: it used to go out the
    // instant she submitted, at whatever hour that was, and it still answers
    // her own action. Rows that settle without a message are stamped first.
    //
    // Its stamps are written in their OWN batch straight after this loop, not
    // with the rest at the end. If a later send in this run exhausted the
    // Workers subrequest budget, the final batch would throw, nothing would be
    // stamped, and every welcome here would go out again five minutes later.
    const welcomeUpdates: { range: string; values: string[][] }[] = [];
    // The rows stamped here, kept only for the heartbeat's "still due" check.
    const welcomeStamped = new Set<number>();
    const stampWelcome = (rowNumber: number, value: string) => {
      welcomeStamped.add(rowNumber);
      welcomeUpdates.push({ range: `${LEADS_SHEET}!${colLetter(welcomeSentCol)}${rowNumber}`, values: [[value]] });
      welcomeUpdates.push({ range: `${LEADS_SHEET}!${colLetter(welcomeAtCol)}${rowNumber}`, values: [[stampedAt]] });
    };
    for (const s of welcomePlan.settle) stampWelcome(s.rowNumber, s.outcome);
    for (const c of welcomeOptedOut) stampWelcome(c.rowNumber, WELCOME_OPTED_OUT);
    for (const rowNumber of welcomeOff) stampWelcome(rowNumber, WELCOME_MESSAGES_OFF);
    // The flag for assessment_result_v3, her result with two quick replies
    // (lib/automation-flags): read once per run, and only when a welcome may
    // go. Unreadable reads as off, so she gets v2.
    const resultButtonsApproved = welcomePlan.candidates.length
      ? (await readFlags()).result_buttons_template_approved
      : false;
    for (const c of welcomePlan.candidates) {
      // Out of budget: the row stays "due" and the next poll sends it.
      if (!takeSend()) continue;
      // Her result as the UTILITY template assessment_result_v1, with the
      // marketing welcomes only as config-error fallbacks (sendQuizResult in
      // lib/whatsapp.ts, the same chain quiz-lead uses). A transient failure
      // is not fallen through: the row stays due and the next poll retries.
      // A gated lead (resultOnly) gets the utility result or
      // nothing: both fallbacks ask her to book.
      const { result: r, template } = await sendQuizResult(
        c.phone, c.name, c.leadId, { score: c.score, markers: c.markers }, c.createdAt,
        { resultOnly: c.resultOnly, buttonsApproved: resultButtonsApproved },
      );
      // Her utility result could not go and the marketing fallback is held
      // for 24 hours (lib/wa-cap.ts): the row stays due, as after any failure.
      if (r.error === CAP_HOLD_ERROR) {
        heldForCap.welcome++;
        continue;
      }
      results.push({
        job: "welcome", row: c.rowNumber, phone: `***${c.phone.slice(-4)}`,
        sent: r.sent, template, detail: r.error || r.skipped,
      });
      if (r.sent) stampWelcome(c.rowNumber, WELCOME_SENT);
      else if (r.skipped) stampWelcome(c.rowNumber, `skipped: ${r.skipped}`.slice(0, 60));
      // A failed send stays "due" and is retried by the next poll, until
      // WELCOME_MAX_AGE_HOURS settles it as expired.
    }
    if (welcomeUpdates.length) {
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId,
        requestBody: { valueInputOption: "USER_ENTERED", data: welcomeUpdates },
      });
    }

    // The no-show rebook, two hours or more after a call he marked as not
    // joined (planned only between 09:00 and 21:00 IST).
    await sendShowUp(showUp.noShow);

    // The report reminder, a free-form text inside the 24-hour window her
    // tap opened (planned above). Nothing is stamped in the sheet:
    // D1 remembers. claimReportNudge is the only per-woman D1 call, made right
    // before the send, and only "won" sends, so a report that arrived since
    // this run's read, or a second isolate, stops it. Mirrored into her inbox
    // thread like the template sends (sendWhatsAppTemplate does that for them).
    let reportNudgeNotClaimed = 0;
    for (const c of reportNudgePlan.candidates) {
      // Out of budget: not claimed, so the next poll picks her up.
      if (!takeSend()) continue;
      const out = await sendReportNudge(c.phone, c.kind, {
        now: Date.now(),
        claim: (phone, at, kind) => claimReportNudge(ledgerDb, phone, at, kind),
        send: (phone, text) => sendWhatsAppText(phone, text),
        mirror: (phone, text, messageId) =>
          appendMessage({
            ts: new Date().toISOString(),
            phone: toWhatsAppNumber(phone),
            direction: "out",
            text: `[report reminder] ${text}`,
            messageId,
            name: "",
            read: true,
          }),
      });
      if (out.claim !== "won") {
        reportNudgeNotClaimed++;
        console.log(`[payment-reminder] report reminder ***${c.phone.slice(-4)} not sent: claim ${out.claim}`);
        continue;
      }
      if (out.sent && !out.mirrored) {
        console.warn(`[payment-reminder] report reminder ***${c.phone.slice(-4)} sent, but the Messages tab mirror failed`);
      }
      results.push({
        job: c.kind === "answered" ? "report_nudge" : "report_nudge_unanswered", row: c.rowNumber, phone: `***${c.phone.slice(-4)}`,
        sent: out.sent, template: "free-form text", detail: out.detail,
      });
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
      const stageStamps: Stamp[] = [];
      for (const c of stage.candidates) {
        // Out of budget: left unstamped, so the next poll picks her up.
        if (!takeSend()) continue;
        // Her window open: the same words as free-form text; a window that
        // shut in between falls back to the template (lib/reminder-plan
        // sendFreeNudge), unless the cap holds her.
        const out = await sendFreeNudge(
          {
            phone: c.phone, name: c.name, leadId: c.leadId ?? "", template: stage.template,
            channel: textNudge.has(c) ? "text" : "template",
            capped: capHold.has(c.phone.replace(/\D/g, "").slice(-10)),
          },
          {
            sendText: (to, text) => sendWhatsAppText(to, text),
            sendTemplate: (to, name, params) =>
              sendTryingLanguages((language) => sendWhatsAppTemplate(to, name, params, language, c.leadId || undefined)),
            mirror: (to, text, messageId) =>
              appendMessage({ ts: new Date().toISOString(), phone: toWhatsAppNumber(to), direction: "out", text, messageId, name: "", read: true }),
            takeSend,
          },
        );
        const r = out.result;
        results.push({
          job: stage.job, row: c.rowNumber, phone: `***${c.phone.slice(-4)}`,
          sent: r.sent, template: out.via === "text" ? `${stage.template} (text)` : stage.template, detail: r.error || r.skipped,
        });
        if (r.sent) {
          stageStamps.push({ range: `${LEADS_SHEET}!${colLetter(stage.sentCol)}${c.rowNumber}`, values: [["Y"]] });
          stageStamps.push({ range: `${LEADS_SHEET}!${colLetter(stage.atCol)}${c.rowNumber}`, values: [[stampedAt]] });
        } else if (out.held) {
          heldForCap[stage.job === "free_booking_nudge" ? "stage1" : "stage2"]++;
        } else if (out.via === "template" && (isTemplateMissing(r.error) || isTemplateConfigError(r.error))) {
          // The flag is on but Meta does not have the template as sent. Nothing
          // was stamped, so every woman in this stage is picked up again by the
          // next run.
          console.warn(`[payment-reminder] ${stage.template} not sendable yet (${r.error}) — stage halted, rows left unstamped`);
          break;
        }
      }
      await writeStamps(stageStamps);
    }

    // The owner's "Did she join?" alert, after every message to a lead: they
    // have had the budget first, and this asks the same budget (takeSend) for
    // what is left. Not counted in `sent`: it is not a message to a lead.
    // Never throws.
    const ownerAlerts = await runJoinAlerts(startedCalls, { takeSend });

    const sent = results.filter((r) => r.sent).length;
    console.log(
      `[payment-reminder] sent=${sent} failed=${results.length - sent} scanned=${rows.length}` +
        (deferredForBudget ? ` deferredForBudget=${deferredForBudget} (next poll sends them)` : ""),
    );
    // A send refused over the access token is the one failure the heartbeat names.
    await beat(sent, results.some((r) => !r.sent && isTokenError(r.detail)), welcomeStamped);

    // The automatic jobs, after the heartbeat, and only when nothing above
    // asked the send budget (no message to a lead, no alert): then they have
    // the whole budget. Otherwise they wait for the next poll.
    const jobs = sendsLeft === MAX_SENDS_PER_RUN ? await runJobs(takeSend) : null;

    return NextResponse.json({ ...summary, sent, failed: results.length - sent, reportNudgeNotClaimed, ownerAlerts, deferredForBudget, jobs, results });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[payment-reminder] failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
