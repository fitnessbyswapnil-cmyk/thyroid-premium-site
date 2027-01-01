/**
 * app/api/cal-webhook/route.ts
 *
 * Cal.com booking webhook → Meta CAPI "Schedule" (the ad optimization event),
 * and the single owner of booking state on her Leads row (intended-flow §6).
 * Sole booking webhook (the legacy predecessor route was removed).
 *
 *  BOOKING_CREATED      her call fee is tied to the booking, and Schedule goes
 *                       to Meta when this booking is the one that fee stands
 *                       for (lib/fee-schedule). And in after():
 *                       Booking Status = Booked, Session Date/time on HER row,
 *                       and the WhatsApp confirmation once per booking uid;
 *                       for an ideal client (lib/ideal-client), the badge on
 *                       her row and the owner's own alert.
 *  BOOKING_RESCHEDULED  after(): the new slot on her row, call-reminder stamps
 *                       reset, and (WA_TEMPLATES_V3) booking_rescheduled_v1
 *                       once per new booking uid. Her fee goes along to the
 *                       new booking (lib/fee-schedule followFee). A moved call
 *                       has no Schedule of its own.
 *  BOOKING_CANCELLED    after(): Booking Status = Cancelled, and
 *                       (WA_TEMPLATES_V3) booking_cancelled_v2 or _v3 once per
 *                       cancelled uid, skipped when the cancel is part of a
 *                       reschedule (requestReschedule), the slot has started,
 *                       or she still has another live booking. Her fee is
 *                       freed or spent (followFee). No Meta event: a cancel
 *                       never sends Schedule or anything else to CAPI.
 * Nothing here runs without a valid signature (lib/cal-signature): a post
 * that is not signed with CAL_WEBHOOK_SECRET is answered 401, and while the
 * secret is not set on the Cloudflare worker every post is answered 503
 * (lib/webhook-gate, WA-07), before any Meta event, sheet write or WhatsApp.
 *
 * SETUP IN CAL.COM:
 *  1. Cal.com → Settings → Developer → Webhooks → New
 *  2. Subscriber URL: https://www.swapnilumbarkarfitness.in/api/cal-webhook
 *  3. Event triggers: "Booking created", "Booking cancelled", "Booking rescheduled"
 *  4. Secret → CAL_WEBHOOK_SECRET worker secret. Cal.com signs the raw body
 *     with HMAC-SHA256 and sends it as the `x-cal-signature-256` header. The
 *     worker value MUST equal the secret entered on the Cal.com webhook.
 *
 * DEDUP: the event_id is `schedule_<payload.uid>` — the SAME id the browser
 * Pixel pushes from the Cal.com embed bookingSuccessful callback — so Meta
 * collapses the browser + server Schedule into one.
 *
 * DELIVERY CONTRACT (why Cal.com was logging "failed" before):
 *  - The ONLY non-2xx this route returns are 401, on a genuine signature
 *    mismatch, and 503, while CAL_WEBHOOK_SECRET is not set on the worker.
 *    Cal.com retries non-2xx and shows them as failed, so
 *    once a request is accepted (signature valid) we ALWAYS return
 *    200 — even for unknown triggers, missing uid, malformed JSON, or a failed
 *    Meta CAPI call. A Meta outage must never make Cal.com mark delivery failed.
 */
import { NextRequest, NextResponse, after } from 'next/server'
import { getCookieFromReq, type CAPIResult } from '@/lib/server-tracking'
import { feeForBooking, followFee, sendSchedule } from '@/lib/fee-schedule'
import { routeMetaSend } from '@/lib/meta-test-code'
import { lookupSheetAnswers } from '@/lib/booking-lead-score-sheet'
import { idealClientVerdict } from '@/lib/ideal-client'
import { stampIdealClientOnSheet } from '@/lib/ideal-client-stamp-sheet'
import { applyBookingState } from '@/lib/booking-state-sheet'
import { bookerFrom, type CalBookingPayload } from '@/lib/booking-state'
import { bookingAlertKey, sendOwnerAlert } from '@/lib/owner-alert'
import { verifyCalSignature } from '@/lib/cal-signature'
import { refusalStatus } from '@/lib/webhook-gate'

// Best-effort in-memory idempotency. Serverless instances are ephemeral, so the
// real dedup guarantee is Meta's event_id matching — this just avoids obvious
// same-instance double-sends (e.g. Cal.com webhook retries).
const processedUids = new Set<string>()

type CalWebhook = { triggerEvent?: string; payload?: CalBookingPayload }

export async function POST(req: NextRequest) {
  // ── 1. Read the raw body ONCE — required to HMAC the exact signed bytes ──
  let rawBody: string
  try {
    rawBody = await req.text()
  } catch (err) {
    // Can't read the body → can't verify or process. Don't 500 (Cal.com would
    // retry forever); acknowledge so it stops.
    console.error('[cal-webhook] 200 — could not read request body', err)
    return NextResponse.json({ ok: true, skipped: 'unreadable body' })
  }

  const signature = req.headers.get('x-cal-signature-256') || ''

  // Invocation log — proves whether Cal.com is hitting this endpoint at all,
  // independent of signature/trigger outcome below.
  console.log(`[cal-webhook] invoked — bytes=${rawBody.length} signaturePresent=${!!signature}`)

  // ── 2. Signature — the ONLY path allowed to return a non-2xx ──
  // The secret is read here, per request, and checked in lib/cal-signature.
  const sig = verifyCalSignature(rawBody, signature, process.env.CAL_WEBHOOK_SECRET)
  if (sig === 'unconfigured') {
    // Set CAL_WEBHOOK_SECRET on the Cloudflare worker. Cal.com retries a 503,
    // so the booking lands once it is set. Nothing is sent or written here.
    console.warn('[cal-webhook] refused: CAL_WEBHOOK_SECRET is not set')
    return NextResponse.json({ error: 'Not configured' }, { status: refusalStatus(sig) })
  }
  if (sig === 'mismatch') {
    console.warn('[cal-webhook] 401 — signature mismatch (check CAL_WEBHOOK_SECRET matches the Cal.com webhook secret)')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  // ── 3. From here we ALWAYS return 200 so Cal.com never marks it failed ──
  let body: CalWebhook
  try {
    body = JSON.parse(rawBody) as CalWebhook
  } catch {
    console.warn('[cal-webhook] 200 — accepted but body was not valid JSON; nothing to do')
    return NextResponse.json({ ok: true, skipped: 'invalid json' })
  }

  const trigger = body.triggerEvent || ''
  if (trigger === 'BOOKING_CANCELLED' || trigger === 'BOOKING_RESCHEDULED') {
    // Booking state only: no Meta event (CAPI cannot retract a Schedule, and a
    // reschedule is the same booking moved). Never processedUids: a CANCELLED
    // for a uid this isolate saw as CREATED must not be swallowed.
    if (sig !== 'valid') {
      console.warn(`[cal-webhook] 200 — ${trigger} not signed; booking state not written`)
      return NextResponse.json({ ok: true, skipped: `${trigger} unsigned` })
    }
    const statePayload = body.payload
    after(() => applyBookingState(trigger, statePayload))
    after(() => followFee(trigger, statePayload))
    console.log(`[cal-webhook] 200 — ${trigger} uid=${body.payload?.uid || 'none'} queued for the sheet`)
    return NextResponse.json({ ok: true, queued: trigger })
  }
  if (trigger !== 'BOOKING_CREATED') {
    // PING (webhook test), MEETING_ENDED, etc. — acknowledge, don't process.
    console.log(`[cal-webhook] 200 — ignored trigger=${trigger || 'none'}`)
    return NextResponse.json({ ok: true, skipped: trigger || 'no trigger' })
  }

  const payload = body.payload || {}
  const uid = payload.uid || ''
  if (!uid) {
    console.warn('[cal-webhook] 200 — BOOKING_CREATED with no uid; cannot key Schedule for dedup')
    return NextResponse.json({ ok: true, skipped: 'no uid' })
  }

  if (processedUids.has(uid)) {
    console.log(`[cal-webhook] 200 — deduped (same instance) uid=${uid}`)
    return NextResponse.json({ ok: true, deduped: true })
  }
  processedUids.add(uid)

  // ── Booking state + the WhatsApp confirmation (lib/booking-state.ts) ──
  // Registered BEFORE the Meta path so a throw there (caught below) can never
  // also cost her the sheet row and the confirmation. Signed posts only.
  if (sig === 'valid') {
    after(() => applyBookingState('BOOKING_CREATED', payload))
  } else {
    console.warn(`[cal-webhook] BOOKING_CREATED not signed — booking state and confirmation skipped uid=${uid}`)
  }

  // ── 4. Send the Schedule CAPI event — isolated so a Meta failure can NEVER
  //        bubble a 500 back to Cal.com (sendCAPIEvent already returns instead
  //        of throwing, but the try/catch guarantees it for any future change) ──
  try {
    const { name, email, phone, leadId } = bookerFrom(payload)

    // Her fee is tied to this booking first, so the booked page, which asks for
    // the same answer, finds it as soon as it can. Without a fee behind it the
    // booking is handled like any other, and no Schedule goes to Meta.
    const schedule = await feeForBooking(payload)

    // The owner's own test booking: with a Test Events code everything below
    // runs, without one it ends here (lib/meta-test-code). Known here by name,
    // email or phone only: sendSchedule also reads the word of his own device.
    const routing = await routeMetaSend({ name, email, phone })
    const testCode = routing.send ? routing.testCode : undefined
    if (!routing.send) {
      console.log(`[cal-webhook] 200 — owner test, not sent: Schedule uid=${uid}`)
      return NextResponse.json({ received: true, capi: { success: true, events_received: 0, skipped: 'owner_test' } })
    }

    if (schedule !== 'send') console.log(`[cal-webhook] Schedule not sent uid=${uid} event=${payload.type || '(none)'} answer=${schedule}`)
    const result: CAPIResult = schedule === 'send'
      ? await sendSchedule(payload, { cookie: (cookieName) => getCookieFromReq(req, cookieName) })
      : { success: true, events_received: 0 }

    // ── Is she the owner's ideal client? (never affects the Schedule above) ──
    //
    // lib/ideal-client decides from her own answers: she can pay for the
    // coaching (or will after discussing it at home, and that person joins the
    // call), starts this week or this month, and decides alone or brings her
    // partner to the call. A yes puts the "Ideal client" badge on her desk
    // card and sends the owner his WhatsApp alert. Nothing about it is sent to
    // Meta: Schedule above is the only event of a booking.
    //
    // Her answers come from her Leads row, found by the lead id Cal carries,
    // else the phone or email she booked with (lib/booking-lead-score). The
    // browser is not a link in the chain. No row, no answers, or a sheet that
    // cannot be read: no badge and no alert.
    //
    // It runs in after(): the sheet lookup is a network round trip, and Cal.com
    // must get its 200 without waiting on it. A bare promise would die when the
    // invocation freezes; after() keeps it alive.
    const qualifyBooking = async () => {
      try {
        let found: Awaited<ReturnType<typeof lookupSheetAnswers>> = null
        try {
          found = await lookupSheetAnswers({ leadId, phone, email })
        } catch (lookupErr) {
          console.error('[cal-webhook] Ideal client not checked: answers could not be read:', lookupErr instanceof Error ? lookupErr.message : String(lookupErr))
          return
        }
        const source = found ? `sheet:${found.matchedBy}` : 'none'
        const verdict = idealClientVerdict(found?.answers)

        if (verdict.ideal) {
          console.log(`[cal-webhook] Ideal client uid=${uid} ideal: yes source=${source}`)
          // Speed to lead: the verdict on HER Leads row ("Ideal Client" = Y,
          // "Ideal Client At"), so Today puts her at the top with an
          // "Ideal client" badge and the coach reaches her within minutes
          // (lib/ideal-client-stamp). A sheet problem costs only the badge.
          // Never throws.
          // Not for the owner's own test bookings (routed with a Test Events
          // code): they would show on Today as an ideal client for 48 h.
          if (testCode) {
            console.log(`[cal-webhook] Ideal Client stamp uid=${uid}: skipped (owner test)`)
          } else {
            const stamped = await stampIdealClientOnSheet(found?.rows, new Date().toISOString())
            console.log(`[cal-webhook] Ideal Client stamp uid=${uid}: ${stamped}`)
            // Tell the owner on his own number, behind its switch
            // (lib/owner-alert): once per booking uid, signed posts only, and
            // only when the badge really landed. The text carries the slot
            // time and nothing about her answers. Never throws.
            if (stamped === 'stamped' && sig === 'valid') {
              await sendOwnerAlert(
                'ideal_booked',
                { name, email, phone },
                { dedupeKey: bookingAlertKey(uid, 'ideal_booked'), startMs: Date.parse(payload.startTime ?? '') },
              )
            }
          }
        } else {
          console.log(`[cal-webhook] Ideal client uid=${uid} ideal: no (${verdict.reasons.join(',')}) source=${source}`)
        }
      } catch (qErr) {
        console.error('[cal-webhook] Ideal client check failed (swallowed):', qErr instanceof Error ? qErr.message : String(qErr))
      }
    }
    after(qualifyBooking)

    return NextResponse.json({ received: true, capi: result })
  } catch (err) {
    // Schedule send failed unexpectedly — log, but still 200 so Cal.com is happy.
    console.error(`[cal-webhook] 200 — Schedule send threw (swallowed) uid=${uid}`, err)
    return NextResponse.json({ received: true, capi: { success: false, error: String(err) } })
  }
}
