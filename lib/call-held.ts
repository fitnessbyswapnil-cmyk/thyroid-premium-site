/**
 * CallHeld → Meta, from the owner's own "she attended" tap in the CRM.
 *
 * WHY THIS EXISTS (2-Dec-2026). CallHeld tells Meta which bookings turned into
 * a real conversation. Until now it fired only from Fathom: the webhook and
 * the backfill read the call transcript and sent CallHeld when she spoke.
 * Fathom recording has been off since 1-Oct-2026 by the owner's choice, so no
 * attended call has reached Meta since then. The owner already records every
 * outcome in the CRM card (JourneyCard → /api/admin/call-outcome); that tap is
 * now the second source of the same event.
 *
 * SAME EVENT AS FATHOM. The event id is `call_<Cal.com booking uid>`, exactly
 * what app/api/fathom-webhook and app/api/admin/fathom-backfill send, so a call
 * that is both recorded and marked reaches Meta once (the D1 ledger skips an id
 * already sent, and Meta deduplicates on the id). The user data is the same
 * set Fathom sends: hashed email, phone and first name, country "in", and
 * action_source "phone_call", with the call time as event_time.
 *
 * NOTHING ABOUT HER HEALTH. No quiz answers, score, city or call notes go in
 * custom_data. The dataset is health-flagged and Meta's rules forbid it.
 *
 * NEVER IN THE WAY OF THE MARK. The route records the outcome first and calls
 * sendCallHeld from after(); sendCallHeld never throws. A Meta outage, a
 * missing identity or an old call costs the event, never the outcome.
 *
 * WHAT IS NOT SENT:
 *  - she did not attend (no-show, or "not attended" chosen);
 *  - no booking uid (the event id would not match Fathom's);
 *  - no email and no phone (Meta could not match it to anyone);
 *  - the owner's own test identity with no Test Events code
 *    (lib/owner-filter metaRoutingFor; with a code it goes as a test event);
 *  - a call older than Meta accepts. event_time may be at most 7 days old, and
 *    one stale event fails Meta's whole request, so a call marked more than
 *    ~7 days late is skipped rather than sent to fail and be retried until dead.
 */
import { buildUserData, sendCAPIEvent, type CAPIResult } from './server-tracking.ts'
import { metaRoutingFor } from './owner-filter.ts'
import { isTooOldForMeta } from './ledger.ts'

/** Shared with the Fathom routes: `call_<booking uid>`. */
export function callHeldEventId(bookingUid: string): string {
  return `call_${String(bookingUid ?? '').trim()}`
}

export type CallHeldInput = {
  attended: boolean
  bookingUid: string
  name?: string
  email?: string
  phone?: string
  /** When the call was (the CRM card's callAt). ISO; blank means "now". */
  occurredAt?: string
}

export type CallHeldSkip = 'not_attended' | 'no_booking_uid' | 'no_identity' | 'owner_test' | 'too_old'

export type CallHeldPlan =
  | { send: true; eventId: string; eventTime: number; testCode?: string }
  | { send: false; reason: CallHeldSkip }

/** A call time in the future (a clock or a typo) is sent as "now". */
const FUTURE_SLACK_MS = 60 * 60 * 1000

/**
 * PURE. Whether this outcome becomes a CallHeld, and with which id, time and
 * routing. `testCodeEnv` is the worker's META_TEST_EVENT_CODE (passed in so
 * tests do not depend on the environment).
 */
export function planCallHeld(input: CallHeldInput, nowMs: number, testCodeEnv?: string): CallHeldPlan {
  if (!input.attended) return { send: false, reason: 'not_attended' }
  const uid = String(input.bookingUid ?? '').trim()
  if (!uid) return { send: false, reason: 'no_booking_uid' }
  const email = String(input.email ?? '').trim()
  const phone = String(input.phone ?? '').trim()
  if (!email && !phone) return { send: false, reason: 'no_identity' }

  const routing = metaRoutingFor({ name: input.name, email, phone }, testCodeEnv)
  if (!routing.send) return { send: false, reason: 'owner_test' }

  const at = Date.parse(String(input.occurredAt ?? ''))
  let eventTime = Math.floor(nowMs / 1000)
  if (Number.isFinite(at)) {
    if (at > nowMs + FUTURE_SLACK_MS) eventTime = Math.floor(nowMs / 1000)
    else eventTime = Math.floor(Math.min(at, nowMs) / 1000)
  }
  if (isTooOldForMeta(eventTime, nowMs)) return { send: false, reason: 'too_old' }

  return { send: true, eventId: callHeldEventId(uid), eventTime, ...(routing.testCode ? { testCode: routing.testCode } : {}) }
}

export type CallHeldOutcome = { plan: CallHeldPlan; result?: CAPIResult }

type Deps = {
  send?: typeof sendCAPIEvent
  now?: () => number
  /** Defaults to the worker's META_TEST_EVENT_CODE. */
  testCodeEnv?: string
}

/**
 * Plan, then send through sendCAPIEvent (the ledgered path). Never throws, and
 * logs only the event id and outcome, never her details.
 */
export async function sendCallHeld(input: CallHeldInput, deps: Deps = {}): Promise<CallHeldOutcome> {
  const send = deps.send ?? sendCAPIEvent
  const now = (deps.now ?? Date.now)()
  const testCodeEnv = 'testCodeEnv' in deps ? deps.testCodeEnv : process.env.META_TEST_EVENT_CODE
  let plan: CallHeldPlan
  try {
    plan = planCallHeld(input, now, testCodeEnv)
  } catch (e) {
    console.error('[call-held] plan failed (swallowed):', e instanceof Error ? e.message : String(e))
    return { plan: { send: false, reason: 'no_identity' } }
  }
  if (!plan.send) {
    if (plan.reason !== 'not_attended') console.log(`[call-held] not sent: ${plan.reason}`)
    return { plan }
  }
  try {
    const name = String(input.name ?? '').trim()
    const result = await send('CallHeld', {
      eventId: plan.eventId,
      userData: buildUserData({
        email: String(input.email ?? '').trim(),
        phone: String(input.phone ?? '').trim(),
        firstName: name.split(/\s+/)[0] || '',
        country: 'in',
      }),
      actionSource: 'phone_call',
      eventTime: plan.eventTime,
      ...(plan.testCode ? { testCode: plan.testCode } : {}),
    })
    console.log(
      `[call-held] CallHeld ${plan.eventId}${plan.testCode ? ' [test]' : ''} result=${JSON.stringify(result).slice(0, 160)}`,
    )
    return { plan, result }
  } catch (e) {
    console.error('[call-held] CallHeld failed (swallowed):', e instanceof Error ? e.message : String(e))
    return { plan, result: { success: false, error: e instanceof Error ? e.message : String(e) } }
  }
}
