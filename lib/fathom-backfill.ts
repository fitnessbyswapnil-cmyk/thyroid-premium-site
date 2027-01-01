/**
 * lib/fathom-backfill.ts — pull the Fathom recordings the webhook never
 * delivered into the Calls tab, through the same pieces the webhook uses:
 * matchBooking and transcriptCallRecord (lib/fathom) for the row, and the one
 * CallHeld sender (lib/call-held) for Meta. Served by the desk route
 * /api/admin/fathom-catchup.
 *
 * DRY RUN BY DEFAULT. Without `live`, it reads Fathom, Cal.com and the Calls
 * tab, fetches the transcripts of the batch, and says per recording what it
 * would write and whether CallHeld would go (or the sender's reason why not).
 * Nothing is written and nothing is sent.
 *
 * LIVE. Each recording in the batch gets its Calls row, then sendCallHeld,
 * exactly as the webhook does. The sender's own rules decide what reaches
 * Meta: a call more than seven days old, a call she did not attend, the
 * owner's own test and a booking with no email or phone are written to Calls
 * as attendance only and not sent. The event id is call_<booking uid>, so the
 * ledger skips a call the webhook or the desk tap already sent, and a re-run
 * cannot send twice. Her stored fbc, fbp and visitor id ride along, as they do
 * from the desk; the sender looks them up only for an event that is going out.
 *
 * WHAT IT DOES NOT DO. It never runs the paid AI call analysis (the row is
 * attendance, duration and talk share, from the transcript), and it never
 * touches the Fathom heartbeat: a pulled recording proves Fathom recorded,
 * not that deliveries arrive.
 *
 * Rows already in Calls are skipped unless `force`, and a row he has marked
 * Reviewed is never overwritten (lib/crm-calls).
 */
import { matchBooking, transcriptCallRecord, type BookingCandidate, type FathomMeeting } from "./fathom.ts";
import type { CallHeldInput, CallHeldOutcome, CallHeldPlan, CallHeldSignals, CallHeldSkip } from "./call-held.ts";
import type { CallFields } from "./crm-calls.ts";

/**
 * Recordings per live run. Workers on the free plan allow 50 outside calls
 * per invocation (D1 has its own, larger allowance): up to 18 go on listing
 * meetings, bookings and existing calls; each live recording costs up to 11
 * (its transcript 1, the Calls row 6, her stored signals 3, the Meta send 1),
 * Google sign-ins included. 18 + 2 × 11 = 40.
 */
export const LIVE_BATCH = 2;
/** Recordings per dry run: each costs only its transcript. 18 + 20 = 38. */
export const DRY_BATCH = 20;

export type BackfillBooking = BookingCandidate & { phone?: string };

export type BackfillDeps = {
  /** Every Fathom meeting, newest first (lib/fathom listAllMeetings). */
  listMeetings: () => Promise<FathomMeeting[]>;
  /** Every Cal.com booking (lib/cal-bookings fetchAllBookings). */
  listBookings: () => Promise<{ bookings: BackfillBooking[]; error: string }>;
  /** The booking uids that already have a Calls row. */
  recordedUids: () => Promise<string[]>;
  fetchTranscript: (recordingId: string) => Promise<string>;
  writeCall: (fields: CallFields, opts: { force: boolean }) => Promise<{ action: "append" | "update" | "skip"; skipReason?: string }>;
  sendCallHeld: (input: CallHeldInput) => Promise<CallHeldOutcome>;
  /** What sendCallHeld would decide now, with nothing sent. */
  previewCallHeld: (input: CallHeldInput) => Promise<CallHeldPlan>;
  /** Her stored fbc, fbp and visitor id (lib/call-signals storedSignals). */
  readSignals: (who: { phone?: string; email?: string }) => Promise<CallHeldSignals | null>;
  now: () => number;
};

export type BackfillItem = {
  recordingId: string;
  title: string;
  status: "written" | "would_write" | "skipped" | "no_match" | "no_transcript" | "remaining" | "error";
  uid?: string;
  occurredAt?: string;
  attended?: boolean;
  /** "sent" / "would_send", or the reason lib/call-held gave for not sending. */
  callHeld?: "sent" | "would_send" | CallHeldSkip;
  detail?: string;
};

export type BackfillSummary = {
  live: boolean;
  meetingsSeen: number;
  processed: number;
  /** Matched recordings with no Calls row, left for the next run. */
  remaining: number;
  written: number;
  attended: number;
  notAttended: number;
  callHeldSent: number;
  /** Attended, but older than Meta accepts: attendance only. */
  callHeldTooOld: number;
  noMatch: number;
  errors: number;
  /** Cal.com's error when the booking list came back short; "" when it did not. */
  bookingsError: string;
};

export async function runFathomBackfill(
  opts: { limit: number; force: boolean; live: boolean },
  deps: BackfillDeps,
): Promise<{ summary: BackfillSummary; results: BackfillItem[] }> {
  const { force, live } = opts;
  const cap = live ? LIVE_BATCH : DRY_BATCH;
  const limit = Math.max(1, Math.min(cap, Math.floor(Number(opts.limit)) || cap));

  const [meetings, bookingsRes, recorded] = await Promise.all([deps.listMeetings(), deps.listBookings(), deps.recordedUids()]);
  const bookings = bookingsRes.bookings;
  const done = new Set(recorded);
  const candidates: BookingCandidate[] = bookings.map((b) => ({ uid: b.uid, email: b.email, name: b.name, startIso: b.startIso }));

  const results: BackfillItem[] = [];
  let processed = 0;

  for (const m of meetings) {
    const base = { recordingId: m.recordingId, title: m.title };
    const match = matchBooking(m, candidates);
    if (!match) {
      results.push({ ...base, status: "no_match" });
      continue;
    }
    const booking = bookings.find((b) => b.uid === match.uid);
    const occurredAt = m.startedAt || booking?.startIso || "";
    if (done.has(match.uid) && !force) {
      results.push({ ...base, status: "skipped", uid: match.uid, occurredAt, detail: "already in Calls" });
      continue;
    }
    if (processed >= limit) {
      results.push({ ...base, status: "remaining", uid: match.uid, occurredAt });
      continue;
    }

    processed++;
    try {
      const transcript = m.transcript || (await deps.fetchTranscript(m.recordingId));
      if (!transcript) {
        results.push({ ...base, status: "no_transcript", uid: match.uid, occurredAt });
        continue;
      }
      const { attended, heard, fields } = transcriptCallRecord({
        match,
        booking,
        transcript,
        occurredAt,
        fathomUrl: m.url,
        writtenAt: new Date(deps.now()).toISOString(),
      });
      const held: CallHeldInput = {
        attended,
        bookingUid: match.uid,
        occurredAt,
        name: fields.name ?? "",
        email: fields.email ?? "",
        phone: fields.phone ?? "",
        signals: () => deps.readSignals({ phone: fields.phone, email: fields.email }),
      };
      const detail = `attendance from transcript (${heard.basis})`;

      if (!live) {
        const plan = await deps.previewCallHeld(held);
        results.push({ ...base, status: "would_write", uid: match.uid, occurredAt, attended, callHeld: plan.send ? "would_send" : plan.reason, detail });
        done.add(match.uid);
        continue;
      }

      const plan = await deps.writeCall(fields, { force });
      let callHeld: BackfillItem["callHeld"];
      if (plan.action !== "skip") {
        const out = await deps.sendCallHeld(held);
        callHeld = out.plan.send ? "sent" : out.plan.reason;
      }
      results.push({
        ...base,
        status: plan.action === "skip" ? "skipped" : "written",
        uid: match.uid,
        occurredAt,
        attended,
        callHeld,
        detail: plan.skipReason ?? detail,
      });
      done.add(match.uid);
    } catch (err) {
      results.push({ ...base, status: "error", uid: match.uid, occurredAt, detail: (err instanceof Error ? err.message : String(err)).slice(0, 200) });
    }
  }

  const count = (f: (r: BackfillItem) => boolean) => results.filter(f).length;
  const summary: BackfillSummary = {
    live,
    meetingsSeen: meetings.length,
    processed,
    remaining: count((r) => r.status === "remaining"),
    written: count((r) => r.status === "written" || r.status === "would_write"),
    attended: count((r) => r.attended === true),
    notAttended: count((r) => r.attended === false),
    callHeldSent: count((r) => r.callHeld === "sent" || r.callHeld === "would_send"),
    callHeldTooOld: count((r) => r.callHeld === "too_old"),
    noMatch: count((r) => r.status === "no_match"),
    errors: count((r) => r.status === "error"),
    bookingsError: bookingsRes.error ?? "",
  };
  return { summary, results };
}
