/**
 * lib/server-tracking.ts  — SERVER-SIDE Meta CAPI utilities
 *
 * Used by:
 *  - app/api/events/route.ts           (PageView, QuizStart)
 *  - app/api/quiz-lead/route.ts        (Lead, QuizComplete)
 *  - app/api/cal-webhook/route.ts      (Schedule)
 *  - lib/call-held.ts                  (CallHeld)
 *  - lib/meta-conversion.ts            (Purchase, the programme sale)
 *  - app/api/cron/meta-retry/route.ts  (resends a failed event from the ledger)
 *
 * NEVER import this in client components — it has no 'use client'
 * directive and reads server-only environment variables.
 */

import crypto from 'crypto'
// Explicit .ts extension: `node --experimental-strip-types` (the test runner)
// resolves ESM paths literally. ledger.ts loads nothing Cloudflare-specific at
// import time, so this stays safe to import from unit tests.
import {
  claimMetaSend,
  getLedgerDb,
  getMetaEventState,
  isDuplicateSend,
  isLedgerable,
  recordMetaSend,
  markMetaEventSent,
  recordMetaSendPending,
  releaseMetaSendClaim,
  type D1Database,
} from './ledger.ts'
// Same explicit-extension rule as ledger.ts above: tracking-host.ts imports
// nothing, so it loads cleanly under the --experimental-strip-types test runner.
import { isTrackingUrl, PRODUCTION_HOST } from './tracking-host.ts'
// Same rule again: meta-custom-data.ts imports only app/lib/pricing.ts.
import { withoutHealthWords } from './meta-custom-data.ts'
// And again: meta-city.ts imports nothing.
import { metaCity } from './meta-city.ts'

// Placeholder email Cashfree requires when the customer gave none. It must
// NEVER be sent to Meta CAPI — a uniform fake email hash across all buyers
// poisons match quality. The payment, booking and conversion code all compare
// with this constant.
export const PLACEHOLDER_EMAIL = 'noreply@swapnilumbarkarfitness.in'

// ── Config ──────────────────────────────────────────────────────
const PIXEL_ID   = process.env.META_PIXEL_ID!         // e.g. 123456789
const ACCESS_TOKEN = process.env.META_CAPI_TOKEN!     // Meta System User token
const CAPI_VERSION = 'v19.0'
const CAPI_URL = `https://graph.facebook.com/${CAPI_VERSION}/${PIXEL_ID}/events`

// ── Types ────────────────────────────────────────────────────────

export type UserData = {
  em?: string          // hashed email
  ph?: string          // hashed phone
  fn?: string          // hashed first name
  ln?: string          // hashed last name
  ct?: string          // hashed city
  st?: string          // hashed state/region
  zp?: string          // hashed zip
  country?: string     // hashed country code (2-letter)
  external_id?: string // hashed visitor_id / custom ID
  client_ip_address?: string
  client_user_agent?: string
  fbc?: string         // _fbc cookie value (NOT hashed)
  fbp?: string         // _fbp cookie value (NOT hashed)
  lead_id?: string     // Meta Lead ID (if using Lead Ads)
}

export type EventData = {
  currency?: string
  value?: number
  content_name?: string
  content_category?: string
  content_ids?: string[]
  num_items?: number
  predicted_ltv?: number
  order_id?: string
  [key: string]: unknown
}

// Where the conversion actually happened. Meta requires this to be truthful:
// a sale closed on a consultation call is 'phone_call', not 'website'. Sending
// 'website' for an offline close misreports the channel and can suppress the
// event's usefulness for optimisation.
export type ActionSource =
  | 'website'
  | 'phone_call'
  | 'chat'
  | 'email'
  | 'physical_store'
  | 'system_generated'
  | 'business_messaging'
  | 'other'

export type MessagingChannel = 'whatsapp' | 'messenger' | 'instagram'

export type CAPIEvent = {
  event_name: string
  event_id: string
  event_time: number      // Unix timestamp
  // Required for action_source 'website'; omitted for offline sources.
  event_source_url?: string
  action_source: ActionSource
  // Required by Meta when action_source is 'business_messaging': which app the
  // conversion happened in. Omitted for every other source.
  messaging_channel?: MessagingChannel
  user_data: UserData
  custom_data?: EventData
  opt_out?: boolean
  data_processing_options?: string[]
  data_processing_options_country?: number
  data_processing_options_state?: number
}

// ── SHA-256 Hashing ──────────────────────────────────────────────

export function hashValue(value: string): string {
  if (!value) return ''
  return crypto
    .createHash('sha256')
    .update(value.trim().toLowerCase())
    .digest('hex')
}

export function hashPhone(phone: string): string {
  if (!phone) return ''
  // Normalize: digits only, include country code
  const digits = phone.replace(/\D/g, '')
  // Add 91 prefix for India if 10 digits
  const normalized = digits.length === 10 ? `91${digits}` : digits
  return hashValue(normalized)
}

// ── User Data Builder ────────────────────────────────────────────
// Takes RAW (unhashed) values and hashes them.
// fbc/fbp are NOT hashed per Meta spec.

export function buildUserData(raw: {
  email?: string
  phone?: string
  firstName?: string
  lastName?: string
  city?: string
  state?: string
  zip?: string
  country?: string
  externalId?: string
  clientIp?: string
  userAgent?: string
  fbc?: string
  fbp?: string
}): UserData {
  const ud: UserData = {}

  if (raw.email)      ud.em = hashValue(raw.email)
  if (raw.phone)      ud.ph = hashPhone(raw.phone)
  if (raw.firstName)  ud.fn = hashValue(raw.firstName)
  if (raw.lastName)   ud.ln = hashValue(raw.lastName)
  // lib/meta-city: "New Delhi" → "newdelhi"; '' when the answer is not a city, and then no ct.
  const city = metaCity(raw.city)
  if (city)           ud.ct = hashValue(city)
  if (raw.state)      ud.st = hashValue(raw.state)
  if (raw.zip)        ud.zp = hashValue(raw.zip)
  if (raw.country)    ud.country = hashValue(raw.country || 'in')
  if (raw.externalId) ud.external_id = hashValue(raw.externalId)
  if (raw.clientIp)   ud.client_ip_address = raw.clientIp  // NOT hashed
  if (raw.userAgent)  ud.client_user_agent = raw.userAgent  // NOT hashed
  if (raw.fbc)        ud.fbc = raw.fbc   // NOT hashed
  if (raw.fbp)        ud.fbp = raw.fbp   // NOT hashed

  return ud
}

// ── Send to Meta CAPI ────────────────────────────────────────────

export type CAPIResult = {
  success: boolean
  events_received?: number
  error?: string
  raw?: unknown
  /**
   * True when the D1 ledger showed this event_id had already reached Meta, so
   * no request was made (success is true, events_received 0). Absent otherwise.
   */
  duplicate?: boolean
  /**
   * True when another invocation was sending this same event_id at that
   * moment (it holds the send claim), so nothing was sent here. success is
   * FALSE on purpose: nobody has confirmed Meta accepted the event yet, and
   * a caller that stamps "sent" on success (lib/leads-mark sendWinOnce) must
   * not stamp on this. Callers that only log or answer a webhook are
   * unaffected. Not an error either: the other invocation is sending it, and
   * if it dies the retry cron sends it (lib/ledger recordMetaSendPending).
   */
  inFlight?: boolean
}

/** What a send held back by another invocation's claim returns. */
export const IN_FLIGHT_RESULT: CAPIResult = {
  success: false,
  events_received: 0,
  inFlight: true,
  error: 'in_flight: another request is sending this event right now; nothing was sent here',
}

/**
 * The health-word guard, run on every event at the one place all of them pass
 * on their way out (live sends and the retry cron alike). A custom_data text
 * value holding a word from HEALTH_WORDS (lib/meta-custom-data.ts) is left
 * out and the KEY name is logged. Nothing else about the event changes: same
 * name, same event_id, same event_time, same user_data, and it is still sent.
 * A clean event is returned as the very object it came in as.
 */
export function withCleanCustomData(event: CAPIEvent): CAPIEvent {
  if (!event.custom_data) return event
  const { customData, dropped } = withoutHealthWords(event.custom_data)
  if (dropped.length === 0) return event
  // Key names only: never the value, never whose event it is.
  console.warn(`[CAPI] ${event.event_name}: custom_data field(s) left out by the health-word guard: ${dropped.join(', ')}`)
  return { ...event, custom_data: customData }
}

/**
 * How long one request to Meta may take, the answer's body included, before
 * it is given up (TRK-08). A send cut here comes back as `error: 'timeout'`,
 * the same shape as any other failed send, so the ledger records it 'failed'
 * and /api/cron/meta-retry resends it with its original event_id and
 * event_time. Nothing in the request is sent a second time.
 */
export const CAPI_SEND_TIMEOUT_MS = 10_000

/** What a send cut by the timeout returns. */
export const CAPI_TIMEOUT_ERROR = 'timeout'

export async function sendToCAPI(
  events: CAPIEvent[],
  testEventCode?: string,
  // Tests only (a short wait instead of ten seconds). No sender passes it.
  opts: { timeoutMs?: number } = {},
): Promise<CAPIResult> {
  const timeoutMs = opts.timeoutMs ?? CAPI_SEND_TIMEOUT_MS
  // One signal for the whole exchange: it also cuts a body that stalls after
  // the status line has arrived.
  const signal = AbortSignal.timeout(timeoutMs)
  try {
    const body: Record<string, unknown> = {
      data: events.map(withCleanCustomData),
    }
    if (testEventCode) {
      body.test_event_code = testEventCode
    }

    const res = await fetch(CAPI_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ACCESS_TOKEN}`,
      },
      body: JSON.stringify(body),
      signal,
    })

    const json = await res.json() as { events_received?: number; error?: { message: string } }

    if (!res.ok) {
      console.error('[CAPI] Error:', json)
      return { success: false, error: json?.error?.message || 'Unknown', raw: json }
    }

    return { success: true, events_received: json.events_received, raw: json }
  } catch (err) {
    // Asked of the signal, not of the error's name: runtimes word the error
    // differently, and the signal is aborted by nothing but its own timer.
    if (signal.aborted) {
      console.error(`[CAPI] No answer within ${timeoutMs} ms; send given up`)
      return { success: false, error: CAPI_TIMEOUT_ERROR }
    }
    console.error('[CAPI] Fetch error:', err)
    return { success: false, error: String(err) }
  }
}

// ── Convenience: send single event ──────────────────────────────

export async function sendCAPIEvent(
  eventName: string,
  opts: {
    eventId: string
    sourceUrl?: string
    userData: UserData
    customData?: EventData
    testCode?: string
    // Defaults preserve the original website behaviour for every existing caller.
    actionSource?: ActionSource
    // Unix SECONDS. Offline conversions must report when the sale actually
    // happened, not when this code ran.
    eventTime?: number
    // Only with actionSource 'business_messaging', where Meta requires it.
    // Ignored for every other source. No event uses it today.
    messagingChannel?: MessagingChannel
    // false: straight to Meta, without the D1 ledger (no meta_events row, no
    // send claim, no retry). For PageView and QuizStart (/api/events): at real traffic
    // the ledger would be a row and three D1 writes per page view, for an
    // event whose duplicates Meta folds by event_id anyway and whose loss is
    // one uncounted view. Every other sender leaves it unset.
    ledger?: false
  }
): Promise<CAPIResult> {
  // Last-resort backstop. /api/events rejects off-host callers at the door, but
  // this function is reachable from every webhook and admin route too, and
  // before 19-Sep-2026 nothing here asked where the event came from. On Vercel
  // there is also no D1 binding, so sendWithLedger skips its dedup check and
  // sends unconditionally — which made a preview deployment the most permissive
  // sender in the system rather than the least.
  //
  // Only sourceUrl is checked. Events with no source URL are the offline ones
  // (CallHeld, the programme Purchase) and are action_source 'phone_call';
  // they have no host to verify and must keep working.
  if (opts.sourceUrl && !isTrackingUrl(opts.sourceUrl)) {
    console.warn(
      `[CAPI] refused ${eventName} (${opts.eventId}) — source_url ${opts.sourceUrl} is not on ${PRODUCTION_HOST}`,
    )
    return { success: false, error: 'off-host source_url refused' }
  }

  const actionSource = opts.actionSource ?? 'website'
  const event: CAPIEvent = {
    event_name: eventName,
    event_id: opts.eventId,
    event_time: opts.eventTime ?? Math.floor(Date.now() / 1000),
    action_source: actionSource,
    ...(actionSource === 'business_messaging' && opts.messagingChannel
      ? { messaging_channel: opts.messagingChannel }
      : {}),
    user_data: opts.userData,
    ...(opts.sourceUrl ? { event_source_url: opts.sourceUrl } : {}),
    ...(opts.customData ? { custom_data: opts.customData } : {}),
  }

  if (opts.ledger === false) return sendToCAPI([event], opts.testCode)
  return sendWithLedger(event, opts.testCode)
}

/**
 * sendToCAPI wrapped in the D1 ledger (lib/ledger.ts). Every existing caller
 * gets the same result shape it always did, plus three behaviours:
 *
 *  - EXACTLY ONCE: an event_id the ledger already shows as having reached Meta
 *    is not sent again. The caller gets a success-shaped result with
 *    `duplicate: true` and events_received 0, since nothing went out this time.
 *  - ONE SENDER AT A TIME: before sending, the id is claimed in
 *    meta_send_claims with one atomic statement. A second invocation carrying
 *    the same id while the first is still sending gets IN_FLIGHT_RESULT
 *    (success false, inFlight true) instead of a second send. Before this
 *    (until 2-Dec-2026) two racing invocations both read "not sent" and both
 *    sent: Cal.com delivered one booking twice and Meta received its server
 *    Schedule twice.
 *  - NOT LOST: a failed send is recorded 'failed' with a retry time, and
 *    /api/cron/meta-retry resends it with its original event_id and event_time.
 *    A failed send also releases its claim at once, so a quick resend really
 *    resends. A live send with no row yet writes its row first, due for
 *    retry after the lease, so a holder that dies mid-send is recovered by
 *    the cron. A claim is a 60-second lease, so it cannot block the id for good.
 *
 * Off Cloudflare (Vercel, `next dev`, tests), or for an id that must not be
 * stored (one embedding a phone number), this is the plain send it always was.
 * The ledger calls never throw and give up after 2s, so they cannot fail or
 * stall a send. A failed ledger READ, or a claim that could not be made, means
 * "not known to be sent", so the event goes out.
 *
 * Batch sends through sendToCAPI directly are not ledgered; no caller makes one.
 */
async function sendWithLedger(event: CAPIEvent, testCode?: string): Promise<CAPIResult> {
  const db = isLedgerable(event.event_id) ? await getLedgerDb() : null
  return sendThroughLedger(event, testCode, { db, send: sendToCAPI })
}

/**
 * The ledgered send itself, with the database and the network call passed in
 * so meta-send-claims.test.ts can run it against real SQLite. sendWithLedger
 * above is the only production caller.
 */
export async function sendThroughLedger(
  event: CAPIEvent,
  testCode: string | undefined,
  deps: {
    db: D1Database | null
    send: (events: CAPIEvent[], testCode?: string) => Promise<CAPIResult>
    now?: () => number
  },
): Promise<CAPIResult> {
  const { db, send } = deps
  if (!db) return send([event], testCode)

  const previous = await getMetaEventState(db, event.event_id)
  if (isDuplicateSend(previous, testCode)) {
    console.log(
      `[CAPI] ${event.event_name} ${event.event_id} already reached Meta (ledger) — duplicate, not sent again` +
        (testCode ? ' [test]' : ''),
    )
    return { success: true, events_received: 0, duplicate: true }
  }

  const kind = testCode ? 'test' : 'live'
  const claimedAt = (deps.now ?? Date.now)()
  const claim = await claimMetaSend(db, event.event_id, kind, claimedAt)
  if (claim === 'held') {
    console.log(
      `[CAPI] ${event.event_name} ${event.event_id} is being sent by another invocation (claim held) — in flight, not sent here` +
        (testCode ? ' [test]' : ''),
    )
    return { ...IN_FLIGHT_RESULT }
  }

  // A live event with no row yet, only a Test Events row, or a real 'dead'
  // row: write the row first ('failed', due after the lease), so the retry
  // cron can recover it if this invocation dies before recordMetaSend. A test
  // send is never retried, so it needs no row first; a real 'sent' row was
  // answered above as a duplicate, and a real 'failed' row is already due.
  if (!testCode && (!previous || previous.test_code || previous.status === 'dead')) {
    await recordMetaSendPending(db, event, claimedAt)
  }

  const result = await send([event], testCode)
  const recordedAt = (deps.now ?? Date.now)()
  const recorded = await recordMetaSend(db, { event, testCode, result, previous, nowMs: recordedAt })
  // Meta ACCEPTED it but the outcome did not land: the row may still say
  // 'failed' and due (written first, above), and the cron would send an
  // accepted event again. One minimal "mark sent" write. If that is lost too,
  // the resend carries the same event_id, and Meta's own event_id
  // deduplication is the last line; logged loudly so it can be checked.
  if (result.success && !recorded && !testCode) {
    if (!(await markMetaEventSent(db, event.event_id, recordedAt))) {
      console.error(
        `[CAPI] ${event.event_name} ${event.event_id} reached Meta but the ledger write was lost twice; ` +
          'the retry cron may resend it (same event_id, Meta should dedupe)',
      )
    }
  }
  // Failed: give the claim back now, so a resend seconds later is not told
  // "in flight" by a claim nobody is using. Only our own claim time is deleted.
  if (!result.success && claim === 'claimed') {
    await releaseMetaSendClaim(db, event.event_id, kind, claimedAt)
  }
  return result
}

// ── IP extraction from Request ───────────────────────────────────

export function getClientIp(req: Request): string {
  return (
    req.headers.get('cf-connecting-ip') ||  // Cloudflare
    req.headers.get('x-real-ip') ||          // Nginx
    req.headers.get('x-forwarded-for')?.split(',')[0] ||
    ''
  )
}

export function getUserAgent(req: Request): string {
  return req.headers.get('user-agent') || ''
}

// ── Cookie extraction from Request ──────────────────────────────

export function getCookieFromReq(req: Request, name: string): string {
  const cookieHeader = req.headers.get('cookie') || ''
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`))
  return match ? decodeURIComponent(match[1]) : ''
}
