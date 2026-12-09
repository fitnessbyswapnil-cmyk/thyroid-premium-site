/**
 * lib/meta-conversion.ts — SERVER-ONLY. The programme sale → Meta CAPI.
 *
 * WHY THIS EXISTS
 * The funnel already tells Meta about the ₹299 consultation (Purchase, fired by
 * the Cashfree webhook). It has never told Meta about the sale that actually
 * pays for the business: the ₹20,000 three-month programme, which closes on a
 * call hours or days later and touches no web page at all. Meta has therefore
 * been optimising for people who buy a ₹299 call — not for people who become
 * clients. Those are different audiences.
 *
 * WHICH EVENT NAME, AND WHY IT CHANGED (12-Sep-2026)
 * This programme sale IS the revenue, so it is the one Meta knows as
 * 'Purchase'. The ₹299 consultation fee — same customer, 50× more often, 1/60th
 * the value — now sends as the custom event 'MicroPurchase' from the Cashfree
 * webhook. Before the swap the ₹299 owned the Purchase name, which made ROAS
 * meaningless and would have pointed value optimisation and value-based
 * lookalikes at the cheap event. The two must never share a name: that would
 * double the purchase COUNT per customer and wreck cost-per-purchase, the
 * number the ad account is judged on.
 *
 * ATTRIBUTION
 * The close happens offline, so there is no cookie to read. Match quality comes
 * entirely from what the sheet stored when she first clicked the ad: fbclid,
 * visitor id, phone, email, name, city. deriveFbc() reconstitutes the _fbc
 * cookie Meta needs to tie the sale back to the exact ad click.
 *
 * Since TRK-06 the sheet can also hold the cookies themselves, in the "FBC"
 * and "FBP" columns (lib/click-ids). A stored FBC is sent as it is and takes
 * the place of the rebuilt one; a stored FBP rides along.
 *
 * Since TRK-07 the rebuilt one is made by lib/fbc fbcForSend, like every other
 * fbc on the site: from the bare click id and the time her lead was created,
 * and never from the clock at the moment of sending. A row with a bare click
 * id and no usable lead time carries no fbc at all. The sale itself is sent
 * either way, once, under the same id.
 */
import {
  buildUserData,
  sendCAPIEvent,
  PLACEHOLDER_EMAIL,
  type CAPIResult,
  // Explicit .ts extension: `node --experimental-strip-types` (the test runner)
  // resolves ESM paths literally and cannot infer it. tsconfig has
  // allowImportingTsExtensions, and the bundler resolves the exact file.
} from './server-tracking.ts'
import { programCustomData } from './meta-custom-data.ts'
import { isStaleForMeta } from './payment-date.ts'
import { cleanFbc, cleanFbp } from './booking-hints.ts'
import { fbcForSend } from './fbc.ts'

/** The programme sale is the account's real Purchase. See header. */
export const PROGRAM_EVENT_NAME = 'Purchase'

/** Meta rejects events whose event_time is more than 7 days old. */
export const MAX_EVENT_AGE_SECONDS = 7 * 24 * 60 * 60

// ── Pure helpers (unit-tested in meta-conversion.test.ts) ────────────────────

/**
 * Google Sheets returns a numeric-looking phone as "9078165199.0". Feeding that
 * straight to hashPhone() strips only the dot and hashes "90781651990" — an
 * 11-digit number that matches nobody, silently destroying the match. Normalise
 * to the last 10 digits first.
 */
export function normalizeSheetPhone(raw: string): string {
  const digits = String(raw ?? '').replace(/\.0+$/, '').replace(/\D/g, '')
  return digits.length >= 10 ? digits.slice(-10) : ''
}

/**
 * Meta matches an ad click on the _fbc cookie, formatted
 * `fb.1.<clickUnixMs>.<fbclid>`. The sheet's "FBclid" cell sometimes holds a
 * full fbc (the quiz captured the cookie) and sometimes a bare fbclid
 * (captured from the URL). Accept either, through lib/fbc fbcForSend: a real
 * cookie value comes back as it is; a bare id is built with `clickTimeMs`,
 * the time her lead was created. With no usable time, or an id that does not
 * make a real value, the answer is '' (no fbc). It never reads the clock.
 */
export function deriveFbc(stored: string, clickTimeMs: number): string {
  return fbcForSend({ storedFbc: stored, fbclid: stored, firstSeenMs: clickTimeMs }) ?? ''
}

export function splitName(full: string): { firstName: string; lastName: string } {
  const parts = String(full ?? '').trim().split(/\s+/).filter(Boolean)
  return {
    firstName: parts[0] ?? '',
    lastName: parts.slice(1).join(' '),
  }
}

/**
 * Resolve the sale's event_time, and say when it is too old for Meta.
 *
 * The time returned is always the TRUE time of the sale (or now, when no time
 * was given or it is in the future). It is never moved: a sale older than 7
 * days comes back with its real time and `tooOld: true`, and
 * sendProgramConversion then does not send it (DATA-01). `tooOld` is
 * lib/payment-date isStaleForMeta, the same comparison the sale route and the
 * date field use.
 */
export function resolveEventTime(
  closedAtMs: number | undefined,
  nowMs: number,
): { eventTime: number; tooOld: boolean } {
  const nowS = Math.floor(nowMs / 1000)
  if (!closedAtMs || !Number.isFinite(closedAtMs) || closedAtMs <= 0) {
    return { eventTime: nowS, tooOld: false }
  }
  const closedS = Math.floor(closedAtMs / 1000)
  if (closedS > nowS) return { eventTime: nowS, tooOld: false } // clock skew / future date
  return { eventTime: closedS, tooOld: isStaleForMeta(closedAtMs, nowMs) }
}

/** Deterministic id → a re-send for the same lead dedupes inside Meta. */
export function programEventId(seed: string): string {
  return `program_${String(seed ?? '').trim() || 'unknown'}`
}

// ── Send ─────────────────────────────────────────────────────────────────────

export type ProgramConversionInput = {
  /** Stable per-lead identifier; falls back to the sheet row number. */
  seed: string
  amount: number
  currency?: string
  name?: string
  phone?: string
  email?: string
  city?: string
  /** Raw fbclid OR a full fb.1.* cookie value, as stored in the sheet. */
  fbclid?: string
  /**
   * Her `_fbc` cookie as her browser held it at quiz time (the "FBC" column,
   * lib/click-ids). When it is a real Meta cookie value it is sent AS IS and
   * `fbclid` is not used; otherwise fbc is built from `fbclid` as before.
   */
  fbc?: string
  /** Her `_fbp` cookie from the same moment (the "FBP" column). Sent only in Meta's cookie format. */
  fbp?: string
  visitorId?: string
  /**
   * When her click was first seen: the lead's own timestamp. Used to build fbc
   * from a bare `fbclid`. Without it a bare click id gives no fbc.
   */
  leadCreatedAtMs?: number
  /** When the sale actually closed. Defaults to now. */
  closedAtMs?: number
  /**
   * Meta Test Events code, from the caller. Only the owner's own test row ever
   * has one (admin/mark asks lib/owner-filter metaRoutingFor). This used to
   * read META_TEST_EVENT_CODE itself for every sale, so a code left set for a
   * test would have moved a real ₹20,000 Purchase into Test Events.
   */
  testCode?: string
}

export type ProgramConversionResult = CAPIResult & {
  eventId: string
  eventName: string
  eventTime: number
  /** Always false since DATA-01: the time of a sale is never moved. Kept so the result's shape is unchanged. */
  timestampAdjusted: boolean
  /** Which strong identifiers we managed to attach — visible in the dashboard. */
  matchKeys: string[]
}

/**
 * What sendProgramConversion answers INSTEAD of sending, when the sale is
 * older than 7 days. Nothing reached Meta. lib/leads-mark sendWinOnce reads
 * `skipped` and leaves the row unstamped.
 */
export type ProgramConversionSkipped = { skipped: 'too_old' }

export async function sendProgramConversion(
  input: ProgramConversionInput,
  nowMs: number = Date.now(),
): Promise<ProgramConversionResult | ProgramConversionSkipped> {
  // First, before anything is built: a sale older than 7 days is not sent,
  // whoever the caller is. The sale route refuses or records such a sale
  // itself; this is the second fence behind it.
  const { eventTime, tooOld } = resolveEventTime(input.closedAtMs, nowMs)
  if (tooOld) return { skipped: 'too_old' }

  const { firstName, lastName } = splitName(input.name ?? '')
  const phone = normalizeSheetPhone(input.phone ?? '')
  // A shared placeholder address hashes identically for every lead and poisons
  // match quality — the same rule the Cashfree webhook follows.
  const email =
    input.email && input.email.trim().toLowerCase() !== PLACEHOLDER_EMAIL ? input.email.trim() : undefined
  // The click id: the cookie stored with her row when there is one, exactly as
  // stored. Only without it is one built from the bare click id and the time
  // her lead was created. No lead time: no fbc (deriveFbc, lib/fbc).
  const fbc = cleanFbc(input.fbc) ?? deriveFbc(input.fbclid ?? '', input.leadCreatedAtMs ?? 0)

  const userData = buildUserData({
    email,
    phone: phone || undefined,
    firstName: firstName || undefined,
    lastName: lastName || undefined,
    city: input.city || undefined,
    externalId: input.visitorId || undefined,
    fbc: fbc || undefined,
    fbp: cleanFbp(input.fbp) ?? undefined,
    country: 'in',
  })

  const matchKeys = (['em', 'ph', 'fn', 'ln', 'ct', 'external_id', 'fbc', 'fbp'] as const).filter(
    (k) => !!userData[k],
  )

  const eventId = programEventId(input.seed)
  const currency = input.currency || 'INR'

  const result = await sendCAPIEvent(PROGRAM_EVENT_NAME, {
    eventId,
    userData,
    // The sale closes on the consultation call, not on a web page.
    actionSource: 'phone_call',
    eventTime,
    // Built in lib/meta-custom-data.ts: value, currency, the content label,
    // predicted_ltv and num_items. For a fixed-term programme the paid amount
    // IS the realised value, so predicted_ltv is the same figure.
    customData: programCustomData({ value: input.amount, currency, predictedLtv: input.amount }),
    ...(input.testCode ? { testCode: input.testCode } : {}),
  })

  return {
    ...result,
    eventId,
    eventName: PROGRAM_EVENT_NAME,
    eventTime,
    timestampAdjusted: false,
    matchKeys,
  }
}
