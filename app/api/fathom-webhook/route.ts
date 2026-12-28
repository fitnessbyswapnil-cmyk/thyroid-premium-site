/**
 * app/api/fathom-webhook/route.ts — Fathom "new-meeting-content-ready" → Calls.
 *
 * SETUP IN FATHOM:
 *  1. Fathom → Settings → API Access → generate an API key  → FATHOM_API_KEY
 *  2. Add Webhook → destination:
 *       https://www.swapnilumbarkarfitness.in/api/fathom-webhook
 *     trigger: new meeting content ready
 *  3. Copy the signing secret, "whsec_" prefix and all, → FATHOM_WEBHOOK_SECRET
 *     (a worker secret). lib/fathom.ts strips the prefix and base64-decodes
 *     the rest to get the HMAC key, as Standard Webhooks requires.
 *  4. OPTIONAL: ANTHROPIC_API_KEY, for the full AI call analysis (price
 *     pitched, objection vs excuse, scorecard, summary). Without it the call is
 *     still recorded and CallHeld still fires — attendance, duration and talk
 *     share come from the transcript itself (lib/call-attendance). Owner's
 *     choice, 13-Sep-2026: run free; add the key only if the scorecards will be
 *     read.
 *
 * DELIVERY CONTRACT — same shape as /api/cal-webhook, for the same reason:
 * the ONLY non-2xx this route returns are 401 on a genuine signature mismatch
 * and 503 while FATHOM_WEBHOOK_SECRET is not set on the worker (lib/webhook-gate).
 * Once a request is accepted we always 200, even if Fathom's payload is
 * unrecognisable, the booking cannot be matched, or Claude fails. A provider
 * that sees a 5xx retries forever and eventually disables the webhook, and an
 * extraction problem must never cost us the delivery.
 *
 * WHY after(): a 75-minute transcript through the extractor takes far longer
 * than a webhook sender will wait. We verify, acknowledge in milliseconds, and
 * do the real work in after(). A bare un-awaited promise would be killed when
 * the serverless invocation freezes — silently, with nothing in the logs.
 *
 * THE THANK-YOU HOOK (additive). On the CallHeld path, once CallHeld has gone,
 * lib/thank-you's autoThankYou runs in the same after(). It does nothing at
 * all unless he has turned on thank_you_auto (default off), and it never
 * throws, so the delivery contract above and CallHeld are unchanged.
 *
 * THE HEARTBEAT. Once a recording's Calls row is written, the time is stored
 * in D1 as last_fathom_ingest_at (lib/fathom-health recordFathomIngest).
 * fathomHealthy reads it before anything tells a woman she missed her call.
 * A delivery that is refused, unmatched or fails before its row is written
 * does not count.
 */
import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import {
  verifyFathomSignature,
  normaliseMeeting,
  fetchTranscript,
  matchBooking,
  transcriptCallRecord,
  type BookingCandidate,
} from "@/lib/fathom";
import { fetchBookings } from "@/lib/cal-bookings";
import { sendCallHeld } from "@/lib/call-held";
import { storedSignals } from "@/lib/call-signals";
import { extractCall, failedCount, EXTRACT_MODEL } from "@/lib/call-extract";
import { writeCall, type CallFields } from "@/lib/crm-calls";
import { recordFathomIngest } from "@/lib/fathom-health";
import { getLedgerDb } from "@/lib/ledger";
import { callRecordingConsent, factsFromExtraction, phoneKeyOf, saveRoadmapFacts } from "@/lib/roadmap";
import { autoThankYou } from "@/lib/thank-you";
import { refusalStatus } from "@/lib/webhook-gate";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const yn = (b: boolean) => (b ? "Y" : "N");

export async function POST(req: NextRequest) {
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch (err) {
    console.error("[fathom-webhook] 200 — unreadable body", err);
    return NextResponse.json({ ok: true, skipped: "unreadable body" });
  }

  const headers = {
    id: req.headers.get("webhook-id") ?? "",
    timestamp: req.headers.get("webhook-timestamp") ?? "",
    signature: req.headers.get("webhook-signature") ?? "",
  };

  const sig = verifyFathomSignature(rawBody, headers);
  if (sig === "mismatch") {
    console.warn("[fathom-webhook] 401 — signature mismatch (check FATHOM_WEBHOOK_SECRET)");
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }
  if (sig === "unconfigured") {
    // Set it as a secret on the Cloudflare worker. Nothing is written and no CallHeld is sent.
    console.warn("[fathom-webhook] refused: FATHOM_WEBHOOK_SECRET is not set");
    return NextResponse.json({ error: "not configured" }, { status: refusalStatus(sig) });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    console.warn("[fathom-webhook] 200 — body was not JSON");
    return NextResponse.json({ ok: true, skipped: "invalid json" });
  }

  // Fathom does not publish the payload field names, so record the shape we
  // actually receive. One real delivery replaces guesswork with fact.
  const topKeys = payload && typeof payload === "object" ? Object.keys(payload as object) : [];
  const meeting = normaliseMeeting(payload);
  console.log(
    `[fathom-webhook] accepted keys=[${topKeys.join(",")}] recordingId=${meeting.recordingId || "(none)"} ` +
      `title="${meeting.title}" startedAt=${meeting.startedAt || "(none)"} emails=${meeting.emails.length} ` +
      `inlineTranscriptChars=${meeting.transcript.length}`,
  );

  after(async () => {
    try {
      await processMeeting(meeting);
    } catch (err) {
      console.error(`[fathom-webhook] processing failed recordingId=${meeting.recordingId}`, err);
    }
  });

  return NextResponse.json({ received: true, recordingId: meeting.recordingId });
}


async function processMeeting(meeting: ReturnType<typeof normaliseMeeting>) {
  // 1. Transcript — inline when Fathom was configured to send it, else fetched.
  let transcript = meeting.transcript;
  if (!transcript && meeting.recordingId) {
    transcript = await fetchTranscript(meeting.recordingId);
  }
  if (!transcript) {
    console.warn(`[fathom-webhook] no transcript for recordingId=${meeting.recordingId} — nothing to extract`);
    return;
  }

  // 2. Which booking is this? Email first, time second.
  const { bookings } = await fetchBookings(50);
  const candidates: BookingCandidate[] = bookings.map((b) => ({
    uid: b.uid,
    email: b.email,
    name: b.name,
    startIso: b.startIso,
  }));
  const match = matchBooking(meeting, candidates);

  if (!match) {
    console.warn(
      `[fathom-webhook] no booking matched recordingId=${meeting.recordingId} ` +
        `emails=[${meeting.emails.join(",")}] startedAt=${meeting.startedAt} — skipping write`,
    );
    return;
  }

  const booking = bookings.find((b) => b.uid === match.uid);

  // 3. Attendance from the transcript itself — free, and always run. This is
  //    what CallHeld needs, so a missing or failing AI key can no longer
  //    silence it. The row is built in lib/fathom (transcriptCallRecord), the
  //    same builder the desk's catch-up pull uses.
  const record = transcriptCallRecord({
    match,
    booking,
    transcript,
    occurredAt: meeting.startedAt || "",
    fathomUrl: meeting.url,
    writtenAt: new Date().toISOString(),
  });
  const heard = record.heard;
  console.log(
    `[fathom-webhook] attendance uid=${match.uid} attended=${heard.attended} basis=${heard.basis} ` +
      `clientWords=${heard.clientWords} speakers=${heard.otherSpeakers.length} durationMin=${heard.durationMin ?? "-"}`,
  );

  let attended = record.attended;
  let fields: CallFields = record.fields;

  // 4. The full AI call analysis — ONLY when a key is configured AND her
  //    answer to the recording question on the booking card is yes
  //    (lib/roadmap callRecordingConsent; no answer or no is no). It is the
  //    slow, paid part and the reason for after(). If it fails, the
  //    transcript-based record above stands and CallHeld still goes. The
  //    price and extras it reads are kept for her roadmap (lib/roadmap).
  const hasKey = !!(process.env.ANTHROPIC_API_KEY ?? "").trim();
  const ledger = hasKey ? await getLedgerDb() : null;
  const consent = hasKey ? await callRecordingConsent(ledger, { phoneKey: await phoneKeyOf(fields.phone ?? "") }) : "unknown";
  if (hasKey && consent === "granted") {
    try {
      const started = Date.now();
      const x = await extractCall({
        transcript,
        meetingTitle: meeting.title,
        occurredAt: meeting.startedAt,
      });
      const failed = failedCount(x.scorecard);
      console.log(
        `[fathom-webhook] extracted uid=${match.uid} in ${Date.now() - started}ms ` +
          `attended=${x.attended} price=${x.price_pitched ?? "-"} lowest=${x.lowest_price_said ?? "-"} ` +
          `discount=${x.discount_offered} objection=${x.objection_category} scorecardFailed=${failed}/10`,
      );
      attended = x.attended;
      fields = {
        ...fields,
        attended: yn(x.attended),
        coachTalkPct: String(Math.round(x.coach_talk_pct)),
        pricePitched: x.price_pitched == null ? "" : String(x.price_pitched),
        lowestPriceSaid: x.lowest_price_said == null ? "" : String(x.lowest_price_said),
        discountOffered: yn(x.discount_offered),
        discountAt: x.discount_at,
        moneyMovedOnCall: yn(x.money_moved_on_call),
        amountAgreed: x.amount_agreed == null ? "" : String(x.amount_agreed),
        objection: `${x.objection_category}: ${x.objection_real}`.trim(),
        excuse: x.excuse_stated,
        agreedCallbackAt: x.agreed_callback_at,
        summary: x.summary,
        scorecardFailed: String(failed),
        scorecard: JSON.stringify(x.scorecard),
        extractedBy: EXTRACT_MODEL,
      };
      if (ledger) {
        await saveRoadmapFacts(ledger, {
          bookingUid: match.uid,
          phone: fields.phone ?? "",
          callAt: Date.parse(meeting.startedAt || "") || null,
          facts: factsFromExtraction(x),
          now: Date.now(),
        }).catch((err) => console.error(`[fathom-webhook] roadmap facts not saved uid=${match.uid}:`, err instanceof Error ? err.message : String(err)));
      }
    } catch (err) {
      console.error(
        `[fathom-webhook] AI analysis failed uid=${match.uid} — keeping the transcript-based record:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  } else if (hasKey) {
    console.log(`[fathom-webhook] recording consent ${consent}: attendance from the transcript only uid=${match.uid}`);
  } else {
    console.log(`[fathom-webhook] no ANTHROPIC_API_KEY — recorded attendance from the transcript only uid=${match.uid}`);
  }

  const plan = await writeCall(fields);
  console.log(`[fathom-webhook] Calls row ${plan.action}${plan.skipReason ? ` (${plan.skipReason})` : ""} uid=${match.uid}`);
  // The Fathom heartbeat (lib/fathom-health): a recording reached its Calls
  // row. Written only here, after the row, so a delivery whose processing
  // failed never counts as a working pipeline. Never throws.
  await recordFathomIngest(Date.now());
  // CallHeld → Meta through the one sender (lib/call-held), under the same id
  // as ever (call_<booking uid>). Its rules decide what goes: not attended,
  // the owner's own test, no identity or a call more than 7 days old is not
  // sent. It never throws, and it carries nothing about who was on the call.
  // `signals` is her stored fbc, fbp and visitor id (lib/call-signals), as the
  // desk tap sends them. The sender runs the lookup only when the event is
  // going out; no row or a failed read, and the event goes without them.
  await sendCallHeld({
    attended,
    bookingUid: match.uid,
    occurredAt: fields.occurredAt ?? "",
    name: fields.name ?? "",
    email: fields.email ?? "",
    phone: fields.phone ?? "",
    signals: () => storedSignals({ phone: fields.phone, email: fields.email }),
  });
  if (attended) {
    await autoThankYou({
      trigger: "fathom",
      bookingUid: match.uid,
      name: fields.name ?? "",
      email: fields.email ?? "",
      phone: fields.phone ?? "",
      callStart: meeting.startedAt || booking?.startIso || "",
    });
  }
}
