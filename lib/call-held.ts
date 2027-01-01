/**
 * CallHeld → Meta. The ONE sender of this event (TRK-06).
 *
 * WHAT IT IS. CallHeld tells Meta which bookings turned into a real
 * conversation. Three callers reach it, and all go through sendCallHeld
 * below, so one set of rules decides every send:
 *  - the owner's "she attended" tap on the desk (/api/admin/call-outcome);
 *  - a Fathom recording in which she spoke (/api/fathom-webhook);
 *  - the Fathom history pull, run by hand (/api/admin/fathom-catchup, through
 *    lib/fathom-backfill). It is a dry run unless the body says live: true.
 *
 * ONE EVENT PER CALL. The event id is `call_<Cal.com booking uid>` for every
 * caller, as it always was, so a call that is both recorded and marked reaches
 * Meta once (the D1 ledger skips an id already sent, and Meta deduplicates on
 * the id). The user data is hashed email, phone and first name, country "in",
 * action_source "phone_call", with the call time as event_time.
 *
 * HER STORED CLICK IDS (`signals`). When the caller hands them over, the fbc
 * and fbp her browser held on the day of her quiz and her visitor id (as
 * external_id) ride along, so Meta can tie the call to the ad she clicked.
 * They come from her Leads row (lib/click-ids). No signals, an empty row or a
 * failed lookup: the event goes exactly as it did before they existed.
 *
 * NOTHING ABOUT HER HEALTH. No custom_data at all: no quiz answers, score,
 * city, call notes, and no word on who else was on the call. The dataset is
 * health-flagged and Meta's rules forbid it.
 *
 * NEVER IN THE WAY OF THE MARK. The callers record the outcome first;
 * sendCallHeld never throws. A Meta outage, a missing identity or an old call
 * costs the event, never the outcome.
 *
 * WHAT IS NOT SENT (the same for every caller):
 *  - she did not attend (no-show, or "not attended" chosen);
 *  - no booking uid (there would be no id to deduplicate on);
 *  - no email and no phone (Meta could not match it to anyone);
 *  - the owner's own test identity with no Test Events code saved on the desk
 *    (lib/meta-test-code; with a code it goes as a test event);
 *  - a call older than Meta accepts. event_time may be at most 7 days old, and
 *    one stale event fails Meta's whole request, so a call marked more than
 *    ~7 days late is skipped rather than sent to fail and be retried until dead.
 */
import { buildUserData, sendCAPIEvent, type CAPIResult } from './server-tracking.ts'
import { testCodeFor, type ReadTestCode } from './meta-test-code.ts'
import { metaRoutingFor } from './owner-filter.ts'
import { isTooOldForMeta } from './ledger.ts'
import { cleanFbc, cleanFbp } from './booking-hints.ts'

/** The one id every caller's CallHeld carries: `call_<booking uid>`. */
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
  /**
   * Her stored click ids (lib/click-ids). Either the values, or a lookup that
   * is run only once the plan says the event goes out, so a no-show, an old
   * call or the owner's own test never costs a sheet read. Optional: without
   * it the event is exactly what it was before.
   */
  signals?: CallHeldSignals | (() => Promise<CallHeldSignals | null | undefined>)
}

/** fbc and fbp as her browser held them, and her visitor id (sent hashed, as external_id). */
export type CallHeldSignals = { fbc?: string | null; fbp?: string | null; externalId?: string | null }

export type CallHeldSkip = 'not_attended' | 'no_booking_uid' | 'no_identity' | 'owner_test' | 'too_old'

export type CallHeldPlan =
  | { send: true; eventId: string; eventTime: number; testCode?: string }
  | { send: false; reason: CallHeldSkip }

/** A call time in the future (a clock or a typo) is sent as "now". */
const FUTURE_SLACK_MS = 60 * 60 * 1000

/**
 * PURE. Whether this outcome becomes a CallHeld, and with which id, time and
 * routing. `testCode` is the Test Events code saved on the desk, or undefined
 * when there is none. It is used only when the person is the owner.
 */
export function planCallHeld(input: CallHeldInput, nowMs: number, testCode?: string): CallHeldPlan {
  if (!input.attended) return { send: false, reason: 'not_attended' }
  const uid = String(input.bookingUid ?? '').trim()
  if (!uid) return { send: false, reason: 'no_booking_uid' }
  const email = String(input.email ?? '').trim()
  const phone = String(input.phone ?? '').trim()
  if (!email && !phone) return { send: false, reason: 'no_identity' }

  const routing = metaRoutingFor({ name: input.name, email, phone }, testCode)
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

/**
 * The plan sendCallHeld would make at this moment, with nothing sent: what a
 * dry run reports. The saved test code is read only when the person is the
 * owner (lib/meta-test-code testCodeFor).
 */
export async function previewCallHeld(
  input: CallHeldInput,
  nowMs: number = Date.now(),
  readTestCode?: ReadTestCode,
): Promise<CallHeldPlan> {
  const who = { name: input.name, email: input.email, phone: input.phone }
  return planCallHeld(input, nowMs, await testCodeFor(who, readTestCode))
}

/**
 * The signals as they may go to Meta: fbc and fbp only in Meta's own cookie
 * format, the visitor id only when it is there. A lookup that throws, answers
 * nothing, or takes longer than `timeoutMs` gives {} and the event goes as it
 * did before. Never throws.
 */
async function usableSignals(
  given: CallHeldInput['signals'],
  timeoutMs: number,
): Promise<{ fbc?: string; fbp?: string; externalId?: string }> {
  let raw: CallHeldSignals | null | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    if (typeof given === 'function') {
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${timeoutMs} ms`)), timeoutMs)
      })
      raw = await Promise.race([given(), late])
    } else raw = given
  } catch (e) {
    console.error('[call-held] signal lookup failed, sending without (swallowed):', e instanceof Error ? e.message : String(e))
    return {}
  } finally {
    clearTimeout(timer)
  }
  const out: { fbc?: string; fbp?: string; externalId?: string } = {}
  const fbc = cleanFbc(raw?.fbc)
  if (fbc) out.fbc = fbc
  const fbp = cleanFbp(raw?.fbp)
  if (fbp) out.fbp = fbp
  const externalId = String(raw?.externalId ?? '').trim()
  if (externalId) out.externalId = externalId
  return out
}

/** How long the lookup of her signals may take before the event goes without them. */
const SIGNALS_TIMEOUT_MS = 5000

type Deps = {
  send?: typeof sendCAPIEvent
  signalsTimeoutMs?: number
  now?: () => number
  /** Defaults to the code saved on the desk. Called only when the person is the owner. */
  readTestCode?: ReadTestCode
}

/**
 * Plan, then send through sendCAPIEvent (the ledgered path). Never throws, and
 * logs only the event id and outcome, never her details.
 */
export async function sendCallHeld(input: CallHeldInput, deps: Deps = {}): Promise<CallHeldOutcome> {
  const send = deps.send ?? sendCAPIEvent
  const now = (deps.now ?? Date.now)()
  let plan: CallHeldPlan
  try {
    plan = await previewCallHeld(input, now, deps.readTestCode)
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
    const signals = await usableSignals(input.signals, deps.signalsTimeoutMs ?? SIGNALS_TIMEOUT_MS)
    const result = await send('CallHeld', {
      eventId: plan.eventId,
      userData: buildUserData({
        email: String(input.email ?? '').trim(),
        phone: String(input.phone ?? '').trim(),
        firstName: name.split(/\s+/)[0] || '',
        country: 'in',
        ...signals,
      }),
      actionSource: 'phone_call',
      eventTime: plan.eventTime,
      ...(plan.testCode ? { testCode: plan.testCode } : {}),
    })
    // Which signals rode along, by name. Never their values.
    const carried = [signals.fbc ? 'fbc' : '', signals.fbp ? 'fbp' : '', signals.externalId ? 'external_id' : ''].filter(Boolean).join('+') || 'none'
    console.log(
      `[call-held] CallHeld ${plan.eventId}${plan.testCode ? ' [test]' : ''} signals=${carried} result=${JSON.stringify(result).slice(0, 160)}`,
    )
    return { plan, result }
  } catch (e) {
    console.error('[call-held] CallHeld failed (swallowed):', e instanceof Error ? e.message : String(e))
    return { plan, result: { success: false, error: e instanceof Error ? e.message : String(e) } }
  }
}
