/**
 * app/api/cal-webhook/route.ts
 *
 * Cal.com booking webhook → Meta CAPI "Schedule" (the ad optimization event),
 * and the single owner of booking state on her Leads row (intended-flow §6).
 * Sole booking webhook (the legacy predecessor route was removed).
 *
 *  BOOKING_CREATED      Schedule + QualifiedSchedule (below), and in after():
 *                       Booking Status = Booked, Session Date/time on HER row,
 *                       and the WhatsApp confirmation once per booking uid.
 *  BOOKING_RESCHEDULED  after(): the new slot on her row, call-reminder stamps
 *                       reset, and (WA_TEMPLATES_V3) booking_rescheduled_v1
 *                       once per new booking uid. No Schedule: a reschedule
 *                       is not a new booking.
 *  BOOKING_CANCELLED    after(): Booking Status = Cancelled, and
 *                       (WA_TEMPLATES_V3) booking_cancelled_v1 once per
 *                       cancelled uid, skipped when the cancel is part of a
 *                       reschedule (requestReschedule), the slot has started,
 *                       or she still has another live booking. No Meta event:
 *                       a cancel never sends Schedule or anything else to CAPI.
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
import {
  sendCAPIEvent,
  buildUserData,
  getCookieFromReq,
} from '@/lib/server-tracking'
import { qualifiedScheduleCustomData, scheduleCustomData } from '@/lib/meta-custom-data'
import { metaRoutingFor } from '@/lib/owner-filter'
import { lookupSheetAnswers } from '@/lib/booking-lead-score-sheet'
import { idealClientVerdict } from '@/lib/ideal-client'
import { stampIdealClientOnSheet } from '@/lib/ideal-client-stamp-sheet'
import { applyBookingState } from '@/lib/booking-state-sheet'
import { bookingAlertKey, sendOwnerAlert } from '@/lib/owner-alert'
import { readBookingHint, describeHint, firstSignal } from '@/lib/booking-hints'
import { getLedgerDb } from '@/lib/ledger'
import { verifyCalSignature } from '@/lib/cal-signature'
import { refusalStatus } from '@/lib/webhook-gate'

// The real confirmation surface (the Cal.com embed is inline on /session-booked;
// there is no /call-booked/ redirect).
const SOURCE_URL = 'https://www.swapnilumbarkarfitness.in/session-booked'

// Best-effort in-memory idempotency. Serverless instances are ephemeral, so the
// real dedup guarantee is Meta's event_id matching — this just avoids obvious
// same-instance double-sends (e.g. Cal.com webhook retries).
const processedUids = new Set<string>()

type CalWebhook = {
  triggerEvent?: string
  payload?: {
    uid?: string
    title?: string
    startTime?: string
    attendees?: Array<{ name?: string; email?: string; phoneNumber?: string }>
    responses?: Record<string, { value?: unknown } | undefined>
    // Set by the /book Cal embed (CalendarStep) — carries first-party signals the
    // server leg can't read from cookies (Cal.com → here is machine-to-machine):
    // visitor_id (external_id), city, _fbc, _fbp.
    metadata?: Record<string, unknown>
  }
}

function responseValue(
  responses: Record<string, { value?: unknown } | undefined> | undefined,
  key: string,
): string {
  const v = responses?.[key]?.value
  return typeof v === 'string' ? v : ''
}

function metaValue(metadata: Record<string, unknown> | undefined, key: string): string {
  const v = metadata?.[key]
  return typeof v === 'string' ? v : ''
}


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
    const attendee = payload.attendees?.[0] || {}
    const name = attendee.name || responseValue(payload.responses, 'name') || ''
    const email = attendee.email || responseValue(payload.responses, 'email') || ''
    const phone =
      attendee.phoneNumber ||
      responseValue(payload.responses, 'phone') ||
      responseValue(payload.responses, 'attendeePhoneNumber') ||
      responseValue(payload.responses, 'smsReminderNumber') ||
      ''
    const firstName = name.split(' ')[0] || ''
    const lastName = name.split(' ').slice(1).join(' ') || ''

    // Cal.com → here is machine-to-machine, so there are no browser cookies on
    // this request. The /book Cal embed forwards the visitor's first-party
    // signals in booking metadata; we read them here (falling back to any cookie
    // that happens to ride along, then to the booking uid for external_id).
    const metadata = payload.metadata
    // The live Cal form's city question uses the slug "which-city"; the plain
    // "city" key belongs to the old /book flow's metadata. Read both, so the
    // ct match key stops silently dropping off every live booking.
    const city =
      responseValue(payload.responses, 'city') ||
      responseValue(payload.responses, 'which-city') ||
      metaValue(metadata, 'city')
    // SAME external_id the browser Schedule sends (visitor_id) so they match;
    // uid only as a last resort. event_id (schedule_<uid>) is unchanged either way.
    const externalId = metaValue(metadata, 'visitor_id') || uid
    // Device and click signals saved from HER request at the quiz
    // (lib/booking-hints.ts), found by the lead id /session-booked passes to
    // Cal.com. See the user-data comment below for why. Fail-open: no hint, no
    // binding, an error or a 2 s timeout → null, and everything below is
    // exactly as before.
    const hint = await readBookingHint(await getLedgerDb(), metaValue(metadata, 'leadId'), Date.now())
    // Booking metadata first, then a cookie riding on this request, and the
    // hint ONLY when both are empty: it fills a gap, it never replaces what the
    // booking carried. 2-Dec-2026 ledger: the server Schedule had fbc on 77% of
    // real bookings (Lead 92%) and fbp on 95%.
    const fbcPick = firstSignal(['metadata', metaValue(metadata, 'fbc')], ['cookie', getCookieFromReq(req, '_fbc')], ['hint', hint?.fbc])
    const fbpPick = firstSignal(['metadata', metaValue(metadata, 'fbp')], ['cookie', getCookieFromReq(req, '_fbp')], ['hint', hint?.fbp])
    const fbc = fbcPick.value
    const fbp = fbpPick.value
    console.log(`[cal-webhook] device hint uid=${uid}: ${describeHint(hint)} fbc_from=${fbcPick.source} fbp_from=${fbpPick.source}`)

    // This request's own IP and user agent are NEVER used: it is Cal.com's
    // server calling ours, so getClientIp/getUserAgent would report Cal's
    // datacenter egress IP and Cal's HTTP client as if they were the woman who
    // booked — actively wrong signals that pollute matching. Her real browser
    // identifiers arrive via metadata (fbc/fbp/visitor_id) when she booked
    // through the site embed, and via the browser Schedule leg's own request.
    //
    // Her real IP and user agent come from the hint /api/quiz-lead saved from
    // HER request when she submitted the quiz (lib/booking-hints.ts), found by
    // the lead id /session-booked passes to Cal.com. Until 2-Dec-2026 the
    // server Schedule carried no device signals at all (client_user_agent on 0%
    // of real Schedules in the ledger, 100% of Leads), though Meta requires the
    // user agent for website events and Schedule is what the ads optimise for.
    // Fail-open: no hint → sent without them, exactly as before. Logged as
    // presence only (above), never the values.
    const userData = buildUserData({
      email,
      phone,
      firstName,
      lastName,
      city,
      externalId,
      fbc,
      fbp,
      clientIp: hint?.ip || undefined,
      userAgent: hint?.ua || undefined,
      country: 'in',
    })

    const eventId = `schedule_${uid}`
    // META_TEST_EVENT_CODE applies ONLY to the owner's own test bookings.
    //
    // On 28 Aug a real client booked at 22:03 while a deployment built with
    // TEST9290 was still live (deleting the env var does not touch the running
    // deployment — only the next build picks it up). Her Schedule was routed to
    // Test Events and permanently excluded from ads reporting: Events Manager
    // showed it received at ~22:10 while the counted total never moved. This
    // fence makes that class of accident impossible — a forgotten test code can
    // only ever swallow the coach's own bookings, never a client's.
    //
    // Since 30-Nov the owner's booking is also held back when there is NO code:
    // before, it simply counted as a real Schedule (and QualifiedSchedule),
    // which is what happened at 11:20 on 28-Nov. Who counts as him is
    // lib/owner-filter's metaRoutingFor: his email or domain (never the shared
    // placeholder), his test phone, or a name whose first word is his. It used
    // to be /swapnil/ anywhere in the name or email, which would also have
    // caught a woman whose husband's name is her middle name.
    const routing = metaRoutingFor({ name, email, phone })
    const testCode = routing.send ? routing.testCode : undefined
    if (!routing.send) {
      console.log(`[cal-webhook] 200 — owner test, not sent: Schedule + QualifiedSchedule uid=${uid} event_id=${eventId}`)
      return NextResponse.json({ received: true, capi: { success: true, events_received: 0, skipped: 'owner_test' } })
    }
    // (A real booking never carries a test code, whether or not the env var is
    // set, so the old "the code is set but this is a real booking" warning has
    // nothing left to warn about. Leaving the code set is now how his own test
    // bookings reach Test Events.)

    // Names only, never values — confirms which match signals actually arrived
    // (esp. whether ct/fbc/fbp/external_id rode in via Cal booking metadata).
    const matchKeys = Object.keys(userData).filter((k) => userData[k as keyof typeof userData])
    console.log(
      `[cal-webhook] Schedule match keys present: [${matchKeys.join(',')}] metadataPresent=${!!metadata} external_id_source=${metaValue(metadata, 'visitor_id') ? 'visitor_id' : 'uid'}`,
    )
    console.log(
      `[cal-webhook] BOOKING_CREATED — sending Schedule CAPI: trigger=${trigger} uid=${uid} event_id=${eventId} test_event_code=${testCode || '(unset)'}`,
    )

    const result = await sendCAPIEvent('Schedule', {
      eventId, // SAME id as the browser Pixel → Meta dedup
      sourceUrl: SOURCE_URL,
      userData,
      // value/currency are still sent so Meta does not flag "Schedule events
      // have formatting issues or missing values". But the call is FREE, so the
      // honest figure is zero. Reporting SESSION_PRICE here told Meta every
      // booking earned Rs 299 that never existed — on the one event the ads
      // optimise for. Mirrors the browser leg's PRODUCT.value exactly, so both
      // legs of the dedup pair agree.
      customData: scheduleCustomData(),
      testCode,
    })

    // ── QualifiedSchedule (additive; never affects the Schedule send above) ──
    //
    // Fires only for the owner's IDEAL client (lib/ideal-client, 2-Dec-2026):
    // she can pay for the coaching (or will after discussing it at home, and
    // starts this week), starts this week or this month, lives in a metro, and
    // decides alone or brings her partner to the call. It used to fire at a lead score of 45, which 43 of
    // the 49 real bookings since September cleared, so it told Meta nothing.
    //
    // Her answers come from her Leads row, found by the lead id Cal carries,
    // else the phone or email she booked with (lib/booking-lead-score). The
    // browser is not a link in the chain. No row, no answers, or a sheet that
    // cannot be read: no QualifiedSchedule. That is the conservative side, and
    // Schedule has already gone either way. The old fallbacks (Cal metadata
    // `qscore`, and a scan of Cal's booking-form answers, empty since 08-Sep)
    // carried a score, not answers, so they are gone.
    //
    // It runs in after(): the sheet lookup is a network round trip, and Cal.com
    // must get its 200 without waiting on it. A bare promise would die when the
    // invocation freezes; after() keeps it alive. Event id qsched_<uid> goes
    // through the ledger, so a Cal retry cannot double-send it.
    const qualifyBooking = async () => {
      try {
        let found: Awaited<ReturnType<typeof lookupSheetAnswers>> = null
        try {
          found = await lookupSheetAnswers({ leadId: metaValue(metadata, 'leadId'), phone, email })
        } catch (lookupErr) {
          console.error('[cal-webhook] QualifiedSchedule not sent: answers could not be read:', lookupErr instanceof Error ? lookupErr.message : String(lookupErr))
          return
        }
        const source = found ? `sheet:${found.matchedBy}` : 'none'
        const verdict = idealClientVerdict(found?.answers)

        if (verdict.ideal) {
          const q = await sendCAPIEvent('QualifiedSchedule', {
            eventId: `qsched_${uid}`,
            sourceUrl: SOURCE_URL,
            userData,
            // value/currency match the Schedule sent moments earlier. They are
            // FREE_CALL_VALUE (0), not SESSION_PRICE: a qualified booking is
            // still the same free call, and reporting Rs 299 here would teach
            // Meta that every booking earned money that never moved — the exact
            // mistake the comment on the Schedule send above records. They are
            // present at all because Meta's data-quality check flags an event
            // that omits them, and QualifiedSchedule was the last one still
            // sending custom_data without a currency.
            //
            // Her answers, score and city are NOT sent. They are her own
            // answers, this dataset is flagged under Meta's health-data terms,
            // and Meta never needs them: they only decide whether this event
            // fires (idealClientVerdict above). See lib/meta-custom-data.ts.
            customData: qualifiedScheduleCustomData(),
            ...(testCode ? { testCode } : {}),
          })
          console.log(`[cal-webhook] QualifiedSchedule uid=${uid} ideal: yes source=${source} result=${JSON.stringify(q).slice(0, 160)}`)
          // Speed to lead: the same verdict on HER Leads row ("Ideal Client" =
          // Y, "Ideal Client At"), so Today puts her at the top with an
          // "Ideal client" badge and the coach reaches her within minutes
          // (lib/ideal-client-stamp). After the Meta send on purpose: a sheet
          // problem costs only the badge. Never throws.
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
          console.log(`[cal-webhook] Schedule not qualified uid=${uid} ideal: no (${verdict.reasons.join(',')}) source=${source}`)
        }
      } catch (qErr) {
        console.error('[cal-webhook] QualifiedSchedule failed (swallowed):', qErr instanceof Error ? qErr.message : String(qErr))
      }
    }
    after(qualifyBooking)

    // Full Meta CAPI response (status implied by success + the raw body), so the
    // Vercel logs show whether the Schedule was accepted by Meta.
    console.log(
      `[cal-webhook] 200 — Schedule CAPI result uid=${uid} event_id=${eventId} success=${result.success} events_received=${result.events_received ?? 0}` +
        (result.error ? ` error=${result.error}` : '') +
        ` response=${JSON.stringify(result.raw ?? null)}`,
    )
    return NextResponse.json({ received: true, capi: result })
  } catch (err) {
    // Schedule send failed unexpectedly — log, but still 200 so Cal.com is happy.
    console.error(`[cal-webhook] 200 — Schedule send threw (swallowed) uid=${uid}`, err)
    return NextResponse.json({ received: true, capi: { success: false, error: String(err) } })
  }
}
