/**
 * lib/fee-schedule.ts: SERVER ONLY. One call fee, one Meta "Schedule".
 *
 * A booking of the 60-minute call takes her fee, and the first booking on a
 * paid fee is the one whose Schedule goes to Meta (lib/call-fee-store.ts
 * bookFee). A second booking on that fee, a booking with no fee and one he let
 * in without it send none. The answer is stored with the booking, and the
 * booked page reads the same one (/api/call-fee/schedule), so her browser and
 * the server always agree.
 *
 * Who calls what:
 *   /api/cal-webhook        BOOKING_CREATED      feeForBooking, then sendSchedule
 *                           BOOKING_RESCHEDULED  followFee, in after()
 *                           BOOKING_CANCELLED    followFee, in after()
 *   the five-minute job     reconcileBookings, for a booking the webhook could
 *                           not decide because the database did not answer
 *
 * sendSchedule is the only place that sends Schedule. Its id is
 * `schedule_<uid>`, the id the booked page uses, and lib/ledger sends one id
 * once, so asking twice is safe.
 */
import { DAY_MS, feePosition, type CancelledBy } from './call-fee.ts'
import {
  bookFee,
  cancelFee,
  feeLiveSince,
  feePhoneKey,
  moveFee,
  readFees,
  unseenBookings,
} from './call-fee-store.ts'
import { bookerFrom, cancelIsReschedule, fieldText, type CalBookingPayload } from './booking-state.ts'
import { describeHint, firstSignal, readBookingHint } from './booking-hints.ts'
import { getLedgerDb, type D1Database } from './ledger.ts'
import { scheduleCustomData } from './meta-custom-data.ts'
import { routeMetaSend } from './meta-test-code.ts'
import type { RawCalBooking } from './precall-story.ts'
import { isFreeCallEvent } from './reminder-plan.ts'
import { buildUserData, sendCAPIEvent, type CAPIResult } from './server-tracking.ts'

// ── The event ────────────────────────────────────────────────────────────────

// The real confirmation surface (the Cal.com embed is inline on /session-booked;
// there is no /call-booked/ redirect).
const SOURCE_URL = 'https://www.swapnilumbarkarfitness.in/session-booked'

function metaValue(metadata: Record<string, unknown> | undefined, key: string): string {
  const v = metadata?.[key]
  return typeof v === 'string' ? v : ''
}

/**
 * Sends the server's Schedule for one booking. `cookie` reads a cookie of the
 * request it came with. `eventTimeMs` is when she booked, for a Schedule that
 * goes out later than the booking.
 */
export async function sendSchedule(
  payload: CalBookingPayload,
  opts: { cookie?: (name: string) => string; eventTimeMs?: number } = {},
): Promise<CAPIResult> {
  const { uid, name, email, phone } = bookerFrom(payload)
  const firstName = name.split(' ')[0] || ''
  const lastName = name.split(' ').slice(1).join(' ') || ''

  const eventId = `schedule_${uid}`
  // The test code saved on the desk applies ONLY to the owner's own test
  // bookings: a client's Schedule never carries it. While none is active, his
  // booking is not sent at all. Who counts as him is lib/owner-filter's
  // isOwnerTestIdentity: his email or domain (never the shared placeholder),
  // his test phone, or a name whose first word is his. A booking made on one of
  // his own devices is his too, under any details: /session-booked puts
  // owner_device "1" in its metadata, which BOOKING_CREATED and Cal.com's list
  // (asPayload) carry. BOOKING_RESCHEDULED carries the move's own metadata.
  const ownerDevice = metaValue(payload.metadata, 'owner_device') === '1'
  const routing = await routeMetaSend({ name, email, phone, ownerDevice })
  if (!routing.send) {
    console.log(`[schedule] owner test, not sent uid=${uid} event_id=${eventId}`)
    return { success: true, events_received: 0 }
  }
  const testCode = routing.testCode

  // Cal.com talks to this server machine-to-machine, so there are no browser
  // cookies on its request. The calendar page forwards the visitor's
  // first-party signals in booking metadata; we read them here (for fbc and
  // fbp, falling back to any cookie that happens to ride along).
  const metadata = payload.metadata
  // The live Cal form's city question uses the slug "which-city"; the plain
  // "city" key belongs to the old /book flow's metadata. Read both.
  const city =
    fieldText(payload.responses?.city) ||
    fieldText(payload.responses?.['which-city']) ||
    metaValue(metadata, 'city')
  // SAME external_id the browser Schedule sends (visitor_id) so they match.
  // With no visitor id in the booking, Schedule carries no external_id. The
  // event_id (schedule_<uid>) is the same either way.
  const externalId = metaValue(metadata, 'visitor_id')
  // Device and click signals saved from HER request at the quiz
  // (lib/booking-hints.ts), found by the lead id /session-booked passes to
  // Cal.com. Fail-open: no hint, no binding, an error or a 2 s timeout → null,
  // and Schedule goes without them.
  const hint = await readBookingHint(await getLedgerDb(), metaValue(metadata, 'leadId'), Date.now())
  // Booking metadata first, then a cookie riding on this request, and the
  // hint ONLY when both are empty: it fills a gap, it never replaces what the
  // booking carried.
  const fbcPick = firstSignal(['metadata', metaValue(metadata, 'fbc')], ['cookie', opts.cookie?.('_fbc')], ['hint', hint?.fbc])
  const fbpPick = firstSignal(['metadata', metaValue(metadata, 'fbp')], ['cookie', opts.cookie?.('_fbp')], ['hint', hint?.fbp])
  const fbc = fbcPick.value
  const fbp = fbpPick.value
  console.log(`[schedule] device hint uid=${uid}: ${describeHint(hint)} fbc_from=${fbcPick.source} fbp_from=${fbpPick.source}`)

  // The request's own IP and user agent are NEVER used: it is Cal.com's server
  // calling ours, so they would report Cal's datacenter as if it were the woman
  // who booked. Her real ones come from the hint /api/quiz-lead saved from HER
  // request when she submitted the quiz. Logged as presence only (above), never
  // the values.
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

  // Names only, never values — confirms which match signals actually arrived
  // (esp. whether ct/fbc/fbp/external_id rode in via Cal booking metadata).
  const matchKeys = Object.keys(userData).filter((k) => userData[k as keyof typeof userData])
  console.log(
    `[schedule] Schedule match keys present: [${matchKeys.join(',')}] metadataPresent=${!!metadata} external_id_source=${externalId ? 'visitor_id' : 'none'}`,
  )
  console.log(`[schedule] sending Schedule CAPI: uid=${uid} event_id=${eventId} test=${testCode ? 'yes' : 'no'}`)

  const result = await sendCAPIEvent('Schedule', {
    eventId, // SAME id as the browser Pixel → Meta dedup
    sourceUrl: SOURCE_URL,
    userData,
    // value/currency are sent so Meta does not flag "Schedule events have
    // formatting issues or missing values". Mirrors the browser leg's
    // PRODUCT.value exactly, so both legs of the dedup pair agree.
    customData: scheduleCustomData(),
    testCode,
    eventTime: opts.eventTimeMs === undefined ? undefined : Math.floor(opts.eventTimeMs / 1000),
  })
  // Full Meta CAPI response, so the logs show whether Meta accepted it.
  console.log(
    `[schedule] Schedule CAPI result uid=${uid} event_id=${eventId} success=${result.success} events_received=${result.events_received ?? 0}` +
      (result.error ? ` error=${result.error}` : '') +
      ` response=${JSON.stringify(result.raw ?? null)}`,
  )
  return result
}

// ── Her fee and this booking ─────────────────────────────────────────────────

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * Ties her fee to this booking and says whether its Schedule is due. Rejects
 * when the database fails.
 *
 * A moved call keeps its fee and sends nothing. When her fee is free at that
 * moment (he asked her for a new time, or the first booking was never stored),
 * the booking she has now takes it, as a new booking does.
 */
async function tieFee(db: D1Database, payload: CalBookingPayload, now: number): Promise<'send' | 'no'> {
  const { uid, leadId, phone, startMs } = bookerFrom(payload)
  if (startMs === null) throw new Error('the booking has no start time')
  const her = { leadId: leadId || `cal_${uid}`, phoneKey: await feePhoneKey(phone) }
  const fromUid = String(payload.rescheduleUid ?? '').trim()
  if (fromUid && feePosition(await readFees(db, her), now).kind !== 'open') {
    await moveFee(db, { ...her, fromUid, uid, startMs, now })
    return 'no'
  }
  return (await bookFee(db, { ...her, uid, startMs, now })).schedule
}

/**
 * BOOKING_CREATED: whether this booking's Schedule is due. "later" when the
 * database did not answer: nothing is sent now, and reconcileBookings decides.
 * Never throws.
 */
export async function feeForBooking(payload: CalBookingPayload, now = Date.now()): Promise<'send' | 'no' | 'later'> {
  if (!isFreeCallEvent(payload.type)) return 'no'
  try {
    const db = await getLedgerDb()
    if (!db) throw new Error('no database')
    return await tieFee(db, payload, now)
  } catch (err) {
    console.error(`[call-fee] BOOKING_CREATED not decided uid=${payload.uid}: ${errorText(err)}`)
    return 'later'
  }
}

const sameEmail = (a: unknown, b: unknown) => {
  const x = String(a ?? '').trim().toLowerCase()
  return x !== '' && x === String(b ?? '').trim().toLowerCase()
}

/** Who cancelled, as Cal.com's payload says it. */
function whoCancelled(payload: CalBookingPayload): CancelledBy {
  if (payload.requestReschedule === true || sameEmail(payload.cancelledBy, payload.organizer?.email)) return 'him'
  return sameEmail(payload.cancelledBy, bookerFrom(payload).email) ? 'her' : 'unknown'
}

/** Marks of a cancel that Cal.com sends with a move she has already made. */
const MOVED = new Set(['rescheduled', 'rescheduleUid', 'rescheduledToUid'])

/**
 * BOOKING_RESCHEDULED: her fee goes along to the new booking.
 * BOOKING_CANCELLED: her fee is freed or spent, unless the cancel belongs to a
 * move. Run it in after(). Never throws.
 */
export async function followFee(
  trigger: 'BOOKING_RESCHEDULED' | 'BOOKING_CANCELLED',
  payload: CalBookingPayload | undefined,
  now = Date.now(),
): Promise<void> {
  const uid = payload?.uid
  if (!payload || !uid || !isFreeCallEvent(payload.type)) return
  try {
    if (trigger === 'BOOKING_CANCELLED' && MOVED.has(cancelIsReschedule(payload) ?? '')) return
    const db = await getLedgerDb()
    if (!db) throw new Error('no database')
    if (trigger === 'BOOKING_CANCELLED') {
      const effect = await cancelFee(db, { uid, by: whoCancelled(payload), now })
      console.log(`[call-fee] BOOKING_CANCELLED uid=${uid}: ${effect}`)
      return
    }
    // Without the booking she had before, the job reads it from Cal.com.
    if (!payload.rescheduleUid) throw new Error('no earlier booking in the payload')
    if ((await tieFee(db, payload, now)) === 'send') await sendSchedule(payload)
  } catch (err) {
    console.error(`[call-fee] ${trigger} not stored uid=${uid}: ${errorText(err)}`)
  }
}

// ── The five-minute job ──────────────────────────────────────────────────────

/** Bookings decided in one run. */
const PER_RUN = 3
/** Meta takes an event up to 7 days after it happened. */
const MAX_AGE_MS = 6 * DAY_MS
const GONE: ReadonlySet<string> = new Set(['cancelled', 'canceled', 'rejected'])

/** One booking of Cal.com's list, as its webhook would describe it. */
function asPayload(b: RawCalBooking): CalBookingPayload {
  return {
    uid: String(b.uid ?? '').trim(),
    type: b.eventType?.slug,
    startTime: b.start ?? b.startTime,
    attendees: b.attendees,
    responses: { ...(b.responses ?? {}), ...(b.bookingFieldsResponses ?? {}) },
    metadata: (b.metadata ?? undefined) as Record<string, unknown> | undefined,
    rescheduleUid: b.rescheduledFromUid ?? b.fromReschedule,
  }
}

/**
 * Decides the bookings the webhook could not, and sends the Schedule that is
 * due, dated when she booked. `bookings` is Cal.com's own list as the job read
 * it (state.pollBookings), or null when it could not be read. Never throws.
 *
 * Call it on every run, with an empty or missing list too: the first run stores
 * the date the fee went live, and bookings made before it are left alone.
 */
export async function reconcileBookings(o: {
  db: D1Database
  now: number
  bookings: readonly RawCalBooking[] | null | undefined
  sendSchedule: typeof sendSchedule
}): Promise<{ decided: number; sent: number; failed: number }> {
  const out = { decided: 0, sent: 0, failed: 0 }
  try {
    const since = Math.max(await feeLiveSince(o.db, o.now), o.now - MAX_AGE_MS)
    const madeAt = new Map<string, { booking: RawCalBooking; at: number }>()
    for (const b of o.bookings ?? []) {
      const uid = String(b.uid ?? '').trim()
      const at = Date.parse(b.createdAt ?? b.created_at ?? '')
      if (!uid || !(at >= since) || !Number.isFinite(Date.parse(b.start ?? b.startTime ?? ''))) continue
      if (GONE.has(String(b.status ?? '').toLowerCase()) || !isFreeCallEvent(b.eventType?.slug)) continue
      madeAt.set(uid, { booking: b, at })
    }
    const due = (await unseenBookings(o.db, [...madeAt.keys()]))
      .map((uid) => madeAt.get(uid)!)
      .sort((a, b) => a.at - b.at)
      .slice(0, PER_RUN)
    for (const { booking, at } of due) {
      const payload = asPayload(booking)
      try {
        const schedule = await tieFee(o.db, payload, o.now)
        out.decided++
        if (schedule !== 'send') continue
        await o.sendSchedule(payload, { eventTimeMs: at })
        out.sent++
      } catch (err) {
        out.failed++
        console.error(`[call-fee] booking not decided uid=${payload.uid}: ${errorText(err)}`)
      }
    }
  } catch (err) {
    out.failed++
    console.error(`[call-fee] bookings not checked: ${errorText(err)}`)
  }
  return out
}
