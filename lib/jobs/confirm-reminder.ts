/**
 * lib/jobs/confirm-reminder.ts — confirm_reminder_v1 without his tap.
 *
 * WHO GETS IT. A live free-call booking (Cal.com, event 60min) that was made
 * at least two hours ago, whose slot is more than six hours away, and that she
 * has not confirmed. Once per booking.
 *
 * "CONFIRMED" is the desk's rule (lib/next-action confirmed): a line FROM her
 * in the Messages tab after the booking was made. A "Confirm my call" tap, the
 * booked page's typed sentence and any reply all land there as inbound lines.
 *
 * NEVER BOTH HIS TAP AND THIS. His "Send reminder" tap (POST
 * /api/admin/send-template) mirrors "[confirm_reminder_v1] ..." into the
 * Messages tab, and the desk hides the step once that line, or any message
 * he typed, is newer than the booking. This job skips a booking on the same
 * two facts, and claims the booking in D1 booking_claims (kind
 * CONFIRM_REMINDER_KIND) before it sends; the send-template route claims the
 * same kind, so the two can never both go.
 *
 * GATES, in order: sending hours (09:00 to 21:00 IST); the flag
 * confirm_reminder_template_approved; the mode confirm_reminder_auto (default
 * "owner": his own test identities only); Cal.com and the Messages tab both
 * readable (either unreadable: nothing is sent); STOP; then per send the run's
 * budget (ctx.takeSend) and the D1 claim. A template refusal frees the claim
 * and stops the job for this run; an unknown outcome keeps it.
 *
 * The planner (planConfirmReminders) is pure. The job reads Cal.com once and
 * `Messages!A2:D` once, and only after the cheap gates pass.
 */
import { emptyResult, maskPhone, type JobCtx, type JobResult } from "./types.ts";
import type { D1Database } from "../ledger.ts";
import { readFlags, type Flags } from "../automation-flags.ts";
import { modeCovers, readModes, type Modes } from "../send-modes.ts";
import { claimKind, isLiveFreeCall, readUpcomingCalBookings, releaseKind, type UpcomingBooking } from "../precall-story.ts";
import { firstNameOf, isWithinSendingHoursIST, phoneKey, type SendOutcome } from "../reminder-plan.ts";
import { confirmationWhen } from "../booking-state.ts";
import { sendDidNotGo } from "../show-up.ts";
import { isTemplateConfigError, sendTryingLanguages, sendWhatsAppTemplate } from "../whatsapp.ts";
import { google } from "../google.ts";
import { googleClientOptions } from "../google-fetch.ts";

export const CONFIRM_REMINDER_TEMPLATE = "confirm_reminder_v1";
/** booking_claims kind, uid = the Cal.com booking uid. The manual send claims it too. */
export const CONFIRM_REMINDER_KIND = "confirm_reminder";

const HOUR = 3_600_000;
/** The booking must be at least this old: her confirmation and the booking messages come first. */
export const CONFIRM_REMINDER_AFTER_BOOKING_MS = 2 * HOUR;
/** The slot must be more than this far away: closer, the morning-of and 1-hour reminders cover it. */
export const CONFIRM_REMINDER_MIN_LEAD_MS = 6 * HOUR;

/** One Messages tab line: A time, B phone, C direction, D text. */
export type MessageLine = { ts: string; phone: string; direction: "in" | "out"; text: string };

export type ConfirmReminderCandidate = {
  uid: string;
  /** Her number, last 10 digits. */
  phone: string;
  name: string;
  email: string;
  startMs: number;
  /** {{1}} first name, {{2}} the slot as confirmationWhen writes it. */
  params: [string, string];
};

export type ConfirmReminderPlan = { candidates: ConfirmReminderCandidate[]; skipped: Record<string, number> };

const ms = (ts: string) => {
  const t = Date.parse(ts);
  return Number.isFinite(t) ? t : NaN;
};

/**
 * PURE. Which bookings get the reminder now. `covers` is the send mode's
 * answer for the booking. One per woman per run, her earliest call first.
 */
export function planConfirmReminders(input: {
  bookings: readonly UpcomingBooking[];
  messages: readonly MessageLine[];
  now: number;
  optedOut: ReadonlySet<string>;
  /** His do-not-message list (lib/messages-off). */
  messagesOff: ReadonlySet<string>;
  covers: (b: UpcomingBooking) => boolean;
}): ConfirmReminderPlan {
  const { bookings, messages, now, optedOut, messagesOff, covers } = input;
  const skipped: Record<string, number> = {};
  const skip = (why: string) => {
    skipped[why] = (skipped[why] ?? 0) + 1;
  };

  // Newest line from her, and newest reminder or typed message to her, by number.
  const lastIn = new Map<string, number>();
  const lastByHand = new Map<string, number>();
  for (const m of messages) {
    const p = phoneKey(m.phone);
    const t = ms(m.ts);
    if (!p || !Number.isFinite(t)) continue;
    if (m.direction === "in") {
      lastIn.set(p, Math.max(lastIn.get(p) ?? 0, t));
    } else if (!m.text.startsWith("[") || m.text.startsWith(`[${CONFIRM_REMINDER_TEMPLATE}]`)) {
      lastByHand.set(p, Math.max(lastByHand.get(p) ?? 0, t));
    }
  }

  const due: ConfirmReminderCandidate[] = [];
  for (const b of [...bookings].sort((x, y) => x.startMs - y.startMs)) {
    if (!isLiveFreeCall(b)) { skip("notLive"); continue; }
    const phone = b.phones[0] ?? "";
    if (!phone) { skip("noPhone"); continue; }
    if (b.createdMs === undefined) { skip("noBookingTime"); continue; }
    if (now - b.createdMs < CONFIRM_REMINDER_AFTER_BOOKING_MS) { skip("tooNew"); continue; }
    if (b.startMs - now <= CONFIRM_REMINDER_MIN_LEAD_MS) { skip("callTooSoon"); continue; }
    const made = b.createdMs;
    if (b.phones.some((p) => (lastIn.get(p) ?? 0) > made)) { skip("confirmed"); continue; }
    if (b.phones.some((p) => (lastByHand.get(p) ?? 0) > made)) { skip("alreadyReminded"); continue; }
    if (b.phones.some((p) => optedOut.has(p))) { skip("optedOut"); continue; }
    if (b.phones.some((p) => messagesOff.has(p))) { skip("messagesOff"); continue; }
    if (!covers(b)) { skip("modeOff"); continue; }
    if (due.some((c) => c.phone === phone)) { skip("laterCall"); continue; }
    due.push({
      uid: b.uid,
      phone,
      name: b.name,
      email: b.email,
      startMs: b.startMs,
      params: [firstNameOf(b.name), confirmationWhen(new Date(b.startMs).toISOString())],
    });
  }
  return { candidates: due, skipped };
}

export type ConfirmReminderDeps = {
  readFlags: (db: D1Database | null) => Promise<Flags>;
  readModes: (db: D1Database | null) => Promise<Modes>;
  /** Cal.com upcoming bookings; null when unreadable. */
  readBookings: () => Promise<UpcomingBooking[] | null>;
  /** The Messages tab's lines; null when unreadable. */
  readMessages: () => Promise<MessageLine[] | null>;
  claim: (db: D1Database | null, uid: string, kind: string, at: number) => Promise<"claimed" | "duplicate" | "unclaimed">;
  release: (db: D1Database | null, uid: string, kind: string) => Promise<boolean>;
  /** Sends the template (mirrored into the Messages tab). */
  send: (phone: string, params: string[]) => Promise<SendOutcome>;
  isConfigError: (error: string | undefined) => boolean;
  ownerEmails?: string[];
};

/** `Messages!A2:D`, or null when it cannot be read. Never throws. */
async function readMessageLines(): Promise<MessageLine[] | null> {
  try {
    const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
    const key = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");
    const spreadsheetId = process.env.GOOGLE_SHEETS_ID;
    if (!email || !key || !spreadsheetId) return null;
    const auth = new google.auth.GoogleAuth({
      clientOptions: googleClientOptions,
      credentials: { client_email: email, private_key: key },
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    const res = await google.sheets({ version: "v4", auth }).spreadsheets.values.get({ spreadsheetId, range: "Messages!A2:D" });
    const rows = (res.data.values as unknown[][] | undefined) ?? [];
    return rows.map((r) => ({
      ts: String(r[0] ?? ""),
      phone: String(r[1] ?? ""),
      direction: String(r[2] ?? "in") === "out" ? "out" : "in",
      text: String(r[3] ?? "").replace(/^'/, ""),
    }));
  } catch (err) {
    console.warn("[confirm-reminder] Messages read failed:", err instanceof Error ? err.message : String(err));
    return null;
  }
}

const liveDeps: ConfirmReminderDeps = {
  readFlags: (db) => readFlags(db),
  readModes: (db) => readModes(db),
  readBookings: () => readUpcomingCalBookings({ apiKey: process.env.CAL_API_KEY }),
  readMessages: readMessageLines,
  claim: claimKind,
  release: releaseKind,
  send: (phone, params) => sendTryingLanguages((lang) => sendWhatsAppTemplate(phone, CONFIRM_REMINDER_TEMPLATE, params, lang)),
  isConfigError: isTemplateConfigError,
};

export async function runConfirmReminderJobs(ctx: JobCtx, deps: ConfirmReminderDeps = liveDeps): Promise<JobResult> {
  const result = emptyResult("confirm-reminder");
  const note = (action: string) => {
    result.items.push({ who: "-", action });
    return result;
  };
  const count = (why: string) => {
    result.skipped[why] = (result.skipped[why] ?? 0) + 1;
  };
  try {
    if (!isWithinSendingHoursIST(ctx.now)) return note("outside sending hours");
    const db = await ctx.db().catch(() => null);
    const flags = await deps.readFlags(db);
    if (!flags.confirm_reminder_template_approved) return note("template switch off");
    const mode = (await deps.readModes(db)).confirm_reminder_auto;
    if (mode === "off") return note("mode off");

    const bookings = await deps.readBookings();
    if (!bookings) return note("Cal.com unreadable: nothing sent");
    const soon = bookings.filter(
      (b) => b.createdMs !== undefined && ctx.now - b.createdMs >= CONFIRM_REMINDER_AFTER_BOOKING_MS && b.startMs - ctx.now > CONFIRM_REMINDER_MIN_LEAD_MS,
    );
    if (!soon.length) return note("no booking due");
    const messages = await deps.readMessages();
    if (!messages) return note("Messages tab unreadable: nothing sent");

    const optedOut = await ctx.optedOut(soon.flatMap((b) => b.phones));
    if (!optedOut) return note("STOP list unreadable: nothing sent");
    if (!ctx.messagesOff) return note("do-not-message list unreadable: nothing sent");

    const plan = planConfirmReminders({
      bookings: soon,
      messages,
      now: ctx.now,
      optedOut,
      messagesOff: ctx.messagesOff,
      covers: (b) => modeCovers(mode, { name: b.name, email: b.email, phone: b.phones[0] }, deps.ownerEmails),
    });
    result.skipped = plan.skipped;

    for (const c of plan.candidates) {
      const who = maskPhone(c.phone);
      const when = c.params[1];
      if (ctx.dryRun) {
        result.items.push({ who, action: `would send ${CONFIRM_REMINDER_TEMPLATE}`, detail: when });
        continue;
      }
      if (ctx.hasRoom && !(await ctx.hasRoom(c))) {
        count("messageLimit");
        continue;
      }
      if (!ctx.takeSend()) {
        note("send budget used up: the rest wait for the next poll");
        break;
      }
      const claim = await deps.claim(db, c.uid, CONFIRM_REMINDER_KIND, ctx.now);
      if (claim !== "claimed") {
        count(claim === "duplicate" ? "alreadyClaimed" : "noLedger");
        result.items.push({ who, action: claim === "duplicate" ? "already sent for this booking" : "not sent: no ledger to claim it in" });
        continue;
      }
      const r = await deps.send(c.phone, c.params).catch((e): SendOutcome => ({ sent: false, error: e instanceof Error ? e.message : String(e) }));
      if (r.sent) {
        result.sent++;
        result.items.push({ who, action: `sent ${CONFIRM_REMINDER_TEMPLATE}`, detail: when });
        continue;
      }
      result.failed++;
      result.items.push({ who, action: "send failed", detail: (r.error || r.skipped || "").slice(0, 120) });
      if (sendDidNotGo(r)) await deps.release(db, c.uid, CONFIRM_REMINDER_KIND);
      if (deps.isConfigError(r.error)) {
        note("template not sendable: stopped for this run");
        break;
      }
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }
  return result;
}
