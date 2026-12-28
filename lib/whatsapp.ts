/**
 * lib/whatsapp.ts
 *
 * Thin wrapper over the WhatsApp Cloud API for sending pre-approved
 * template messages.
 *
 * DORMANT UNTIL CONFIGURED. Every entry point returns a skipped result when
 * WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID are absent, so this ships safely
 * before billing is sorted and starts working the moment the env vars land —
 * no code change, no redeploy of anything but the vars themselves.
 *
 * ENV VARS (Vercel):
 *   WHATSAPP_TOKEN            — permanent System User token, scopes
 *                               whatsapp_business_messaging + _management.
 *   WHATSAPP_PHONE_NUMBER_ID  — 1238533092683765 (+91 79784 60386), on WABA
 *     976081968452524. The id CHANGED when the one-off wa-migrate route
 *     (now retired/2026-11/app/api/admin/wa-migrate) moved the
 *     number off WABA 864737596644382 (17-Sep-2026): a migration issues a new
 *     phone number id. The old one, 1187443147793855, is dead.
 *   WHATSAPP_TEMPLATE_LANG    — optional, defaults to "en". Meta stores some
 *                               templates as "en_US"; if sends fail with
 *                               (#132001) template does not exist, set this
 *                               rather than editing code.
 *
 * NEVER THROWS. Messaging is an enhancement to the funnel, never a
 * precondition for it — a WhatsApp outage must not fail a quiz submission or
 * lose a lead. Callers get a result object and can ignore it.
 */

import { appendMessage } from './wa-messages.ts'
import { optOutSkip } from './wa-optout.ts'
import { isMessagesOff, MESSAGES_OFF } from './messages-off.ts'
import { CAP_HOLD_ERROR, isCappedNow } from './wa-cap.ts'
import { formatQuizDate, resultButtonOf, resultButtonReply, resultTemplateFor } from './welcome-plan.ts'
import { modeCovers, type Modes, type SendMode } from './send-modes.ts'
import type { WaWebhook } from './wa-webhook.ts'
import { isOwnerTestIdentity } from './owner-filter.ts'
import { isLeadIdShape } from './lead-lookup.ts'

const GRAPH_VERSION = 'v21.0'

/**
 * Mirror an outbound template into the Messages tab.
 *
 * Without this the admin inbox only ever recorded free-form replies, so a
 * thread showed her answer with nothing above it — you could see "yes please
 * book me" and have no idea which message prompted it. Templates are what the
 * funnel actually sends, so they are most of the conversation.
 *
 * Fully swallowed and never awaited by the caller's critical path: logging a
 * message we already delivered must never turn a successful send into a
 * failure, and a Sheets outage must not slow the funnel.
 */
async function logTemplateToInbox(
  recipient: string,
  templateName: string,
  bodyParams: string[],
  messageId: string | undefined,
): Promise<void> {
  try {
    const label = bodyParams.length ? `[${templateName}] ${bodyParams.join(' · ')}` : `[${templateName}]`
    await appendMessage({
      ts: new Date().toISOString(),
      phone: recipient,
      direction: 'out',
      text: label,
      messageId: messageId ?? '',
      name: '',
      read: true,
    })
  } catch (err) {
    console.error('[whatsapp] template sent but inbox logging failed (ignored):', err instanceof Error ? err.message : String(err))
  }
}

function readToken(): string | undefined {
  return process.env.WHATSAPP_TOKEN
}

export type WhatsAppResult = {
  sent: boolean
  skipped?: string // why nothing was attempted (config absent, no phone, …)
  messageId?: string
  error?: string
}

/** Meta reports 132001 for BOTH "no such template" and "exists, but not in the
 *  language you sent" — it does not distinguish them. */
export function isTemplateMissing(error: string | undefined): boolean {
  return /does not exist|132001/i.test(error ?? '')
}

/**
 * Template failures that are CONFIGURATION problems, not transient ones: the
 * template is absent (132001) or the caller sent the wrong number of body
 * parameters (132000). Both keep failing identically until a human changes
 * something, so the right response is to fall back to a template that works
 * — never to retry the same call.
 *
 * Kept separate from isTemplateMissing because the language-retry loop must
 * NOT re-attempt on a parameter mismatch: the count is wrong in every
 * language, so retrying just burns three API calls to fail three times.
 */
export function isTemplateConfigError(error: string | undefined): boolean {
  return isTemplateMissing(error) || /132000|number of parameters/i.test(error ?? '')
}

/**
 * Meta refused the template itself, whatever the reason: every 132xxx code
 * (missing, wrong parameters, paused, disabled, policy) and 131008, a required
 * parameter missing. Nothing was sent, so another template may go in its place.
 */
export function isTemplateRefused(error: string | undefined): boolean {
  return isTemplateConfigError(error) || /^\s*(132\d{3}|131008):/.test(error ?? '')
}

/**
 * A send refused over the access token: Graph error code 190, or HTTP 401
 * when Meta gave no code. Every sender here reports a refusal as
 * "<code or HTTP status>: <message>", so the number is read from the start of
 * the text only; a 190 or 401 further in is part of a message, not a code.
 * Read by the five-minute poll for its heartbeat (lib/poll-health.ts).
 */
export function isTokenError(error: string | undefined): boolean {
  return /^\s*(190|401):/.test(error ?? '')
}

/**
 * Run a send, retrying under Meta's other English variants if it comes back
 * "template missing".
 *
 * WhatsApp Manager shows a language LABEL, not its code, so a template created
 * as "English" may be stored as en, en_US or en_GB. Since 132001 cannot tell
 * "wrong language" apart from "no such template", trying each variant is the
 * only way to distinguish them from here — and it costs nothing when the first
 * attempt succeeds, which is the normal case.
 */
export async function sendTryingLanguages(
  send: (language?: string) => Promise<WhatsAppResult>,
): Promise<WhatsAppResult> {
  // undefined = whatever WHATSAPP_TEMPLATE_LANG resolves to, tried first so a
  // correctly-configured account costs exactly one call.
  //
  // 'en' is listed EXPLICITLY rather than assumed: if WHATSAPP_TEMPLATE_LANG
  // is set to a variant (the module docstring above suggests setting it to
  // en_US as a fix for 132001), then plain 'en' would otherwise never be
  // tried — and every template on this WABA is stored as plain "English".
  // That would silently fall through to the older template on every send.
  const attempts: (string | undefined)[] = [undefined, 'en', 'en_US', 'en_GB']
  const tried = new Set<string>()

  let r: WhatsAppResult | null = null
  for (const language of attempts) {
    const key = language ?? (process.env.WHATSAPP_TEMPLATE_LANG || 'en')
    if (tried.has(key)) continue
    tried.add(key)

    r = await send(language)
    if (r.sent || !isTemplateMissing(r.error)) return r
  }
  return r ?? { sent: false, error: 'no_language_attempted' }
}

/**
 * Cloud API wants a bare E.164 number: country code + subscriber, no '+',
 * no spaces or dashes. Indian 10-digit input is the common case; anything
 * already carrying 91 is passed through so we never double-prefix.
 */
export function toWhatsAppNumber(raw: string): string {
  const d = (raw || '').replace(/\D/g, '')
  if (!d) return ''
  if (d.length === 10) return `91${d}`
  if (d.length === 12 && d.startsWith('91')) return d
  // 11 digits starting 0 is the common "0XXXXXXXXXX" local form.
  if (d.length === 11 && d.startsWith('0')) return `91${d.slice(1)}`
  return d // already international, or something we shouldn't mangle
}

export function isWhatsAppConfigured(): boolean {
  return !!(readToken() && process.env.WHATSAPP_PHONE_NUMBER_ID)
}

/**
 * His do-not-message list (lib/messages-off), asked by every function below
 * that sends, before its first call to Meta. A number on the list gets nothing:
 * { sent: false, skipped: 'messages_off' }. A list that cannot be read lets a
 * single send go; the bulk jobs hold their marketing themselves. `recipient`
 * is the number as toWhatsAppNumber gives it. His own alert number is not
 * looked up.
 */
async function messagesOff(recipient: string): Promise<boolean> {
  if (recipient === toWhatsAppNumber(process.env.OWNER_ALERT_PHONE ?? '')) return false
  const off = await isMessagesOff(recipient)
  if (off === null) console.warn('[whatsapp] do-not-message list unreadable: this message was sent anyway')
  return off === true
}

/**
 * For a message he typed or pressed himself for this one woman: it goes to a
 * number on his do-not-message list too. Only the routes named in
 * lib/messages-off.test.ts pass it.
 */
export type ByHand = { byHand?: boolean }

/**
 * Send one pre-approved template.
 *
 * @param to          recipient, any Indian format — normalized here
 * @param templateName exact template name as approved in WhatsApp Manager
 * @param bodyParams  ordered values for the template's {{1}}, {{2}}, … slots.
 *                    The count MUST match the template or Meta rejects the
 *                    whole send, so callers pass exactly what the template
 *                    declares — welcome_lead/payment_reminder each take one
 *                    (first name).
 */
export async function sendWhatsAppTemplate(
  to: string,
  templateName: string,
  bodyParams: string[] = [],
  /**
   * Language code to send with. Meta matches a template by name AND language,
   * and rejects a mismatch with (#132001) "Template name does not exist in the
   * translation" — the same error as a missing template, which makes the real
   * cause hard to spot. WhatsApp Manager shows a language LABEL, not its code,
   * so "English" may be stored as en, en_US or en_GB. This override exists to
   * find the right one against the live API without a redeploy per guess.
   */
  languageOverride?: string,
  /**
   * Value for a dynamic URL button's {{1}} suffix (button index 0), for
   * templates approved with a "Visit Website" button whose URL ends in a
   * variable. Omit entirely for templates with a static button URL or no
   * button — passing this for a template that doesn't declare a dynamic
   * button parameter makes Meta reject the whole send.
   */
  buttonUrlParam?: string,
  /**
   * Mirror the send into the Messages tab (the admin inbox). True for every
   * one-off send: the coach must see what the system said to a woman before
   * she replies.
   *
   * A BULK sender passes false. The mirror costs three more subrequests per
   * message (a fresh Sheets client, ensureTab, append) and a Cloudflare Worker
   * invocation on the free plan allows 50 in total — so with the mirror on, a
   * reminder run dies about eleven women in, and the survivors get the message
   * again on the next run. See docs/webinar-funnel.md.
   */
  logToInbox = true,
): Promise<WhatsAppResult> {
  const token = readToken()
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID
  if (!token || !phoneNumberId) {
    return { sent: false, skipped: 'whatsapp_not_configured' }
  }

  const recipient = toWhatsAppNumber(to)
  // 12 digits == 91 + 10. Anything shorter is a truncated/garbage number and
  // would just burn a paid conversation attempt.
  if (recipient.length < 12) {
    return { sent: false, skipped: 'invalid_phone' }
  }
  if (await messagesOff(recipient)) return { sent: false, skipped: MESSAGES_OFF }

  const language = languageOverride || process.env.WHATSAPP_TEMPLATE_LANG || 'en'

  const components = [
    ...(bodyParams.length
      ? [
          {
            type: 'body',
            parameters: bodyParams.map((text) => ({ type: 'text', text })),
          },
        ]
      : []),
    ...(buttonUrlParam
      ? [
          {
            type: 'button',
            sub_type: 'url',
            index: '0',
            parameters: [{ type: 'text', text: buttonUrlParam }],
          },
        ]
      : []),
  ]

  const body = {
    messaging_product: 'whatsapp',
    to: recipient,
    type: 'template',
    template: {
      name: templateName,
      language: { code: language },
      ...(components.length ? { components } : {}),
    },
  }

  try {
    // Timeout guard: this runs inline on a visitor-facing request path, so a
    // hanging Meta call must never hold the response open.
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 8000)
    let res: Response
    try {
      res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timeout)
    }

    const json = (await res.json()) as {
      messages?: { id?: string }[]
      error?: { message?: string; code?: number }
    }

    if (!res.ok || json.error) {
      const err = `${json.error?.code ?? res.status}: ${json.error?.message ?? 'unknown'}`
      console.error(`[whatsapp] send failed template=${templateName} to=***${recipient.slice(-4)} ${err}`)
      return { sent: false, error: err }
    }

    const messageId = json.messages?.[0]?.id
    console.log(`[whatsapp] sent template=${templateName} to=***${recipient.slice(-4)} id=${messageId ?? '(none)'}`)
    if (logToInbox) await logTemplateToInbox(recipient, templateName, bodyParams, messageId)
    return { sent: true, messageId }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[whatsapp] send threw template=${templateName}`, message)
    return { sent: false, error: message }
  }
}

/**
 * First touch, fired the moment the Thyroid Score quiz is completed.
 *
 * Speed is the entire point: leads were waiting 2-9 hours for a manual
 * WhatsApp, and reply rates collapse over that window. welcome_lead takes a
 * single {{1}} — the first name only, since "Hi Priya Sharma," reads like a
 * mail merge and defeats the purpose.
 */
export async function sendWelcomeLead(phone: string, fullName: string): Promise<WhatsAppResult> {
  // She replied STOP once (lib/wa-optout): the welcome is marketing, so it never goes.
  const skip = await optOutSkip(phone, 'marketing')
  if (skip) return { sent: false, skipped: skip }
  const firstName = (fullName || '').trim().split(/\s+/)[0] || 'there'
  return sendWhatsAppTemplate(phone, 'welcome_lead_v2', [firstName])
}

/**
 * welcome_lead whose button deep-links to /complete-payment?leadId=... instead
 * of /assessment.
 *
 * The live welcome_lead template's button is a STATIC link to
 * https://swapnilumbarkarfitness.in/assessment — the quiz. It fires the instant
 * she FINISHES the quiz, so its own call-to-action sends her back to the thing
 * she just completed, with her score and the pay button left behind. Confirmed
 * by reading the approved template in WhatsApp Manager on 2026-08-18.
 *
 * Approved separately as welcome_lead_link so the original keeps sending,
 * untouched, while this one clears review — same approach used for
 * payment_reminder_link.
 */
export async function sendWelcomeLeadWithLink(
  phone: string,
  fullName: string,
  leadId: string,
  /**
   * Her own quiz answers, read back to her. This is the difference between a
   * mail-merge and a message that proves a human looked at what she wrote:
   * she answered six questions moments ago, and naming her score and the
   * symptom she picked is the cheapest trust you will ever buy.
   *
   * welcome_lead_link declares THREE body params, so both values are
   * REQUIRED. Callers that cannot supply them must send plain welcome_lead
   * instead — sending the wrong count fails the whole message (132000).
   */
  personal: { score: string; markers: string },
  languageOverride?: string,
): Promise<WhatsAppResult> {
  const skip = await optOutSkip(phone, 'marketing')
  if (skip) return { sent: false, skipped: skip }
  const firstName = (fullName || '').trim().split(/\s+/)[0] || 'there'
  return sendWhatsAppTemplate(
    phone,
    'welcome_lead_score_v2',
    [firstName, personal.score, personal.markers],
    languageOverride,
    leadId,
  )
}

/**
 * Her quiz result, as the UTILITY template assessment_result_v2 (premium copy,
 * submitted 7-Dec-2026; replaces assessment_result_v1, approved 2-Dec-2026). Same facts as welcome_lead_score_v2 (her score and how many of
 * the 7 markers she has), same button to her result page, but no sales line.
 *
 * Why it replaced the marketing welcome: Meta caps how many MARKETING messages
 * one person may receive, across every business, and withholds the rest with
 * #131049. That cap took 62 of the 89 welcome_lead_score_v2 sent to real leads
 * (8-Sep to 2-Nov-2026), while the utility booking confirmation and call
 * reminders lost 0 of 114. She asked for this result ("Where should I send
 * it?"), which is what makes it utility.
 *
 * Body params, in order: first name, the day she took the quiz (formatQuizDate),
 * score out of 100, markers out of 7. The button's {{1}} is her lead id.
 * Wording rules: docs/templates/approved/assessment_result_v2.md (and v1.md).
 *
 * `template` is assessment_result_v3 when resultTemplateFor (lib/welcome-plan)
 * picks it: the same body, params and URL button, plus two quick replies
 * (docs/templates/assessment_result_v3.md).
 *
 * A woman who replied STOP does not get it: she asked for her result once, but
 * STOP means no automated message she did not book a call for, so it is asked
 * as 'marketing' here even though Meta bills it as utility.
 */
export const ASSESSMENT_RESULT_TEMPLATE = 'assessment_result_v2'

export async function sendAssessmentResult(
  phone: string,
  fullName: string,
  leadId: string,
  result: { score: string; markers: string; completedOn: string },
  languageOverride?: string,
  template: string = ASSESSMENT_RESULT_TEMPLATE,
): Promise<WhatsAppResult> {
  const skip = await optOutSkip(phone, 'marketing')
  if (skip) return { sent: false, skipped: skip }
  const firstName = (fullName || '').trim().split(/\s+/)[0] || 'there'
  return sendWhatsAppTemplate(
    phone,
    template,
    [firstName, result.completedOn, result.score, result.markers],
    languageOverride,
    leadId,
  )
}

/**
 * The first message after the quiz, whichever template can carry it. Shared
 * by the five-minute poll (the normal path) and quiz-lead (its instant
 * fallback), so both always choose the same way:
 *
 *   1. assessment_result_v2 (utility) when her lead id, score and markers are
 *      all known, or assessment_result_v3 (v2 plus two quick replies) when
 *      `buttonsApproved` (the flag result_buttons_template_approved) is on and
 *      she is not result-only (resultTemplateFor, lib/welcome-plan). A v3
 *      refused on a template CONFIG error goes again as v2, never silence;
 *   2. welcome_lead_score_v2 (marketing) only if (1) fails on a template
 *      CONFIG error (missing template, wrong parameter count), which keeps
 *      failing until a human fixes it;
 *   3. welcome_lead_v2 (marketing, no score) if that fails the same way, or
 *      when there is no score to report.
 *
 * A transient failure, or a send skipped for an opt-out, is returned as it is:
 * falling through would send a second template for a problem that may be gone
 * by the next attempt.
 *
 * `resultOnly` (7-Dec-2026): she answered "Not right now" to the budget
 * question (nurture_money, lib/decode-gate.ts), so nothing may ask her to book.
 * Only (1) may go: its body is her result and its button opens her result page,
 * which shows her no booking. (2) and (3) are marketing and ask for the call,
 * so where they would have been the fallback she gets nothing, returned as
 * `skipped` so the poll settles her row instead of retrying it.
 *
 * THE 24-HOUR HOLD (WA-10, lib/wa-cap.ts): (2) and (3) are marketing, so
 * neither goes to a number Meta's per-user limit (#131049) blocked in the last
 * 24 hours. It is asked once, at the moment a marketing template would
 * otherwise be sent, and never for (1): her utility result is not held. A
 * held send comes back as `error: 'capped_24h'`, not `skipped`, so the poll
 * leaves her row due and tries again on a later run. `cap.capped` is for the
 * tests; the default reads D1 (one read, on this path only).
 */
export async function sendQuizResult(
  phone: string,
  fullName: string,
  leadId: string,
  personal: { score: string; markers: string },
  completedAtMs: number,
  opts: { resultOnly?: boolean; buttonsApproved?: boolean } = {},
  cap: { capped?: (phone: string) => Promise<boolean> } = {},
): Promise<{ result: WhatsAppResult; template: string }> {
  const resultOnly = opts.resultOnly === true
  const heldForCap = (): Promise<boolean> => (cap.capped ?? isCappedNow)(phone).catch(() => false)
  if (!(leadId && personal.score && personal.markers)) {
    if (resultOnly) return { result: { sent: false, skipped: 'result only: no score to send' }, template: 'none (result only)' }
    if (await heldForCap()) return { result: { sent: false, error: CAP_HOLD_ERROR }, template: 'welcome_lead_v2 (held)' }
    return { result: await sendWelcomeLead(phone, fullName), template: 'welcome_lead_v2' }
  }
  const completedOn = formatQuizDate(completedAtMs)
  const chosen = resultTemplateFor({ buttonsApproved: opts.buttonsApproved === true, resultOnly })
  let used = chosen
  let r = await sendTryingLanguages((language) =>
    sendAssessmentResult(phone, fullName, leadId, { ...personal, completedOn }, language, chosen),
  )
  // v3 not sendable (not approved, wrong button order): v2, never silence.
  if (!r.sent && chosen !== ASSESSMENT_RESULT_TEMPLATE && isTemplateConfigError(r.error)) {
    used = `${ASSESSMENT_RESULT_TEMPLATE} (v3 fallback)`
    r = await sendTryingLanguages((language) =>
      sendAssessmentResult(phone, fullName, leadId, { ...personal, completedOn }, language),
    )
  }
  if (r.sent || !isTemplateConfigError(r.error)) return { result: r, template: used }
  if (resultOnly) {
    return {
      result: { sent: false, skipped: `result only: ${r.error ?? 'utility template not sendable'}`.slice(0, 120) },
      template: `${ASSESSMENT_RESULT_TEMPLATE} (result only, no fallback)`,
    }
  }

  // Marketing from here on: not inside 24 hours of a per-user block.
  if (await heldForCap()) {
    return { result: { sent: false, error: CAP_HOLD_ERROR }, template: 'welcome_lead_score_v2 (fallback, held)' }
  }

  r = await sendTryingLanguages((language) => sendWelcomeLeadWithLink(phone, fullName, leadId, personal, language))
  if (r.sent || !isTemplateConfigError(r.error)) return { result: r, template: 'welcome_lead_score_v2 (fallback)' }

  return { result: await sendWelcomeLead(phone, fullName), template: 'welcome_lead_v2 (fallback)' }
}

// ── Her tap on a quick reply of assessment_result_v3 ────────────────────────
//
// "Book my call" and "I have a question" come back to the webhook as `button`
// messages. Each gets one free-form line (resultButtonReply, lib/welcome-plan):
// her tap opened her 24-hour window. It goes only for a delivery whose
// signature was verified, while the switch result_reply (lib/send-modes)
// covers her, to a number that has not replied STOP (an unreadable STOP list
// sends nothing), and once per tapped message: the D1 claim (booking_claims,
// uid = her message id, kind "result_reply") is won before the send.

/** booking_claims kind: her tap on a v3 quick reply was answered (uid = her message id). */
export const RESULT_REPLY_KIND = 'result_reply'

export type ResultButtonTap = {
  /** Digits as Meta sent them (91XXXXXXXXXX), used to reply. */
  phone: string
  button: 'book' | 'question'
  /** Her WhatsApp profile name ("" when none). Never logged. */
  name: string
  /** Her message id, the once-only key. */
  messageId: string
}

/** Every v3 quick-reply tap in one delivery, once per message id, in order. Never throws. */
export function resultButtonTapsOf(body: WaWebhook | null | undefined): ResultButtonTap[] {
  const out: ResultButtonTap[] = []
  const seen = new Set<string>()
  const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '')
  for (const e of Array.isArray(body?.entry) ? body!.entry : []) {
    for (const c of Array.isArray(e?.changes) ? e.changes : []) {
      const contacts = Array.isArray(c?.value?.contacts) ? c.value!.contacts : []
      for (const m of Array.isArray(c?.value?.messages) ? c.value!.messages : []) {
        const button = m && typeof m === 'object' ? resultButtonOf(m.button?.text) : null
        const phone = digits(m?.from)
        const messageId = String(m?.id ?? '').trim()
        if (!button || !phone || seen.has(messageId)) continue
        if (messageId) seen.add(messageId)
        const name = String(contacts.find((x) => digits(x?.wa_id) === phone)?.profile?.name ?? '')
        out.push({ phone, button, name, messageId })
      }
    }
  }
  return out
}

export type ResultReplyResult =
  | 'sent'
  | 'send_failed'
  | 'untrusted'
  /** The switch is off, or could not be read. */
  | 'switch_off'
  /** The switch is "owner" and she is not one of his test identities. */
  | 'not_covered'
  | 'opted_out'
  /** She is on his do-not-message list (lib/messages-off). */
  | 'messages_off'
  /** The STOP list could not be read. */
  | 'optout_unknown'
  | 'already_handled'
  /** No D1, or the claim could not be written. */
  | 'no_ledger'

export type ResultReplyDeps = {
  /** lib/send-modes readModes: never throws, unreadable reads as off. */
  readModes: () => Promise<Modes>
  /** lib/wa-optout isOptedOut: null when the STOP list cannot be read. */
  isOptedOut: (phone: string) => Promise<boolean | null>
  /** lib/messages-off isMessagesOff: null when the list cannot be read (the reply goes). */
  isMessagesOff: (phone: string) => Promise<boolean | null>
  /** lib/precall-story claimKind on the ledger. */
  claim: (uid: string, kind: string, at: number) => Promise<'claimed' | 'duplicate' | 'unclaimed'>
  /** Where "Book my call" sends her. May throw: DECODE_PAGE_URL then. */
  bookLink: (phone: string) => Promise<string>
  sendText: (to: string, text: string) => Promise<WhatsAppResult>
  /** Mirror of what we sent, for the Messages tab. */
  appendMessage: (m: { ts: string; phone: string; direction: 'out'; text: string; messageId: string; name: string; read: boolean }) => Promise<unknown>
  ownerEmails?: string[]
  now?: () => number
}

export type ResultReplyOutcome = { phone4: string; button: ResultButtonTap['button']; result: ResultReplyResult }

/** Each tap: check, claim once for her message, send the one line, mirror it. Never throws. */
export async function runResultButtonReplies(
  taps: ResultButtonTap[],
  ctx: { trusted: boolean },
  deps: ResultReplyDeps,
): Promise<ResultReplyOutcome[]> {
  const out: ResultReplyOutcome[] = []
  const note = (tap: ResultButtonTap, result: ResultReplyResult) => {
    out.push({ phone4: tap.phone.slice(-4), button: tap.button, result })
    console.log(`[result-reply] ***${tap.phone.slice(-4)} ${tap.button} ${result}`)
  }
  if (!taps.length) return out
  if (!ctx.trusted) {
    for (const tap of taps) note(tap, 'untrusted')
    return out
  }
  const mode: SendMode = await deps.readModes().then((m) => m.result_reply, () => 'off' as const)
  if (mode !== 'on' && mode !== 'owner') {
    for (const tap of taps) note(tap, 'switch_off')
    return out
  }
  const now = (deps.now ?? Date.now)()
  for (const tap of taps) {
    try {
      if (!modeCovers(mode, { name: tap.name, phone: tap.phone }, deps.ownerEmails)) {
        note(tap, 'not_covered')
        continue
      }
      const optedOut = await deps.isOptedOut(tap.phone).catch(() => null)
      if (optedOut !== false) {
        note(tap, optedOut === true ? 'opted_out' : 'optout_unknown')
        continue
      }
      if ((await deps.isMessagesOff(tap.phone).catch(() => null)) === true) {
        note(tap, 'messages_off')
        continue
      }
      const claim = await deps.claim(tap.messageId, RESULT_REPLY_KIND, now).catch(() => 'unclaimed' as const)
      if (claim !== 'claimed') {
        note(tap, claim === 'duplicate' ? 'already_handled' : 'no_ledger')
        continue
      }
      const link = tap.button === 'book' ? await deps.bookLink(tap.phone).catch(() => DECODE_PAGE_URL) : ''
      const text = resultButtonReply(tap.button, link)
      const r = await deps
        .sendText(tap.phone, text)
        .catch((e): WhatsAppResult => ({ sent: false, error: e instanceof Error ? e.message : String(e) }))
      // A refused send keeps the claim: the route answers Meta 200, so there is no retry to wait for.
      if (!r.sent) {
        note(tap, 'send_failed')
        continue
      }
      note(tap, 'sent')
      await deps
        .appendMessage({
          ts: new Date(now).toISOString(),
          phone: tap.phone,
          direction: 'out',
          text: `[result reply] ${text}`,
          messageId: r.messageId ?? '',
          name: '',
          read: true,
        })
        .catch((e) =>
          console.error(`[result-reply] ***${tap.phone.slice(-4)} sent, but the Messages tab mirror failed:`, e instanceof Error ? e.message : String(e)),
        )
    } catch (err) {
      console.error(`[result-reply] ***${tap.phone.slice(-4)} threw (swallowed):`, err instanceof Error ? err.message : String(err))
    }
  }
  return out
}

/**
 * Sent the moment Cashfree confirms payment.
 *
 * This is the recovery path for the funnel's most expensive leak: half of the
 * women who pay Rs299 never pick a call slot, so the money is spent and no
 * consultation happens. booking_confirmation is UTILITY category — far cheaper
 * than marketing and higher deliverability, because it follows an action she
 * just took. Its button links straight to the Cal.com picker.
 */
/**
 * The free-consultation replacement for booking_confirmation.
 *
 * booking_confirmation says "your payment is confirmed" and carries a button
 * back to the Cal.com picker — wrong on both counts now: nobody pays, and she
 * has already chosen her slot. Meta also reclassified it from UTILITY to
 * MARKETING on 17 Aug 2026, which is what payment language plus a booking
 * button reads as.
 *
 * booking_confirmed_free_v2 is UTILITY, takes the same single {{1}} first-name
 * parameter, and has no button. It asks for her thyroid report instead, which
 * is the filter that replaced the Rs299.
 *
 * v2 over v1: the em dashes are gone (they read as machine-written), the ask is
 * a bold line with a document marker so it survives a phone skim, and the
 * closing line is about her hour rather than mine. Two emoji, used as
 * structure. More than that reads as spam on a utility message, which is the
 * category Meta already reclassified once in this account.
 */
/** Shared by both confirmation templates: a full name reads like a mail merge,
 *  so only the first name is ever passed. */
function firstNameOf(fullName: string | null | undefined): string {
  return (fullName || '').trim().split(/\s+/)[0] || 'there'
}

export const BOOKING_CONFIRMED_TEMPLATE = 'booking_confirmed_free_v2'

// ── WA_TEMPLATES_V3: the two templates submitted 7-Dec-2026 ─────────────────
//
// booking_confirmed_free_v3 (replaces v2) and call_reminder_1h_v2 (replaces
// call_reminder_1h). Both UTILITY, wording in
// docs/whatsapp-templates-draft-2026-12-07.md ("FINAL FOR SUBMISSION").
// Since 7-Dec-2026 the premium copy versions go in their place, same params
// and buttons: booking_confirmed_free_v4 and call_reminder_1h_v3.
// Sending a template Meta has not approved fails the whole message, so they
// stay off until the owner says both are approved.
//
// THE SWITCH: WA_TEMPLATES_V3 (a Worker secret, read on every send), the same
// shape as PRECALL_STORY_AUTOSEND (lib/precall-story):
//   unset / anything else  OFF, the default: today's templates, today's params,
//                          byte for byte. Nothing new is read or sent.
//   "owner"                only his own test identities (lib/owner-filter
//                          isOwnerTestIdentity: his test phone, his emails, a
//                          name whose first word is his) get the new ones.
//   "on"                   everyone.
//   Turn on:  npx wrangler secret put WA_TEMPLATES_V3   (then type: owner, later on)
//   Turn off: npx wrangler secret delete WA_TEMPLATES_V3
//
// What it changes when it covers her:
//   - the booking confirmation is booking_confirmed_free_v4: {{1}} first name,
//     {{2}} her slot ("Tuesday, 9 December 2026 at 07:00 pm IST"), and two
//     quick-reply buttons. Without a readable slot, or if Meta refuses v3 as
//     a config error, she gets v2 exactly as today.
//   - the 1-hour reminder is call_reminder_1h_v3 with her Meet link
//     (lib/reminder-plan planCallReminder1h); no Meet link means today's.
//   - a tap of BOOKING_V3_RESCHEDULE_BUTTON gets one free-form reply with her
//     Cal.com reschedule link (lib/precall-story runRescheduleReplies). A tap of
//     BOOKING_V3_CONFIRM_BUTTON is simply her message: it opens her 24-hour
//     window and reaches the pre-call story (PRECALL_STORY_AUTOSEND) like any
//     other reply.

export const WA_TEMPLATES_V3_ENV = 'WA_TEMPLATES_V3'
export type WaTemplatesV3Mode = 'off' | 'on' | 'owner'

/** Exactly "on" or "owner"; everything else, including unset, is off. Omit
 *  `raw` (undefined) to read the environment. */
export function waTemplatesV3Mode(raw?: string | null): WaTemplatesV3Mode {
  const value = raw === undefined ? process.env[WA_TEMPLATES_V3_ENV] : raw
  if (value === 'on') return 'on'
  if (value === 'owner') return 'owner'
  return 'off'
}

/** Does the switch cover this woman? "on" everyone, "owner" his test identities only. */
export function waTemplatesV3For(
  mode: WaTemplatesV3Mode,
  who: { name?: string | null; email?: string | null; phone?: string | null },
  /** For the tests; the live check reads OWNER_TEST_EMAILS. */
  ownerEmails?: string[],
): boolean {
  if (mode === 'on') return true
  if (mode !== 'owner') return false
  return isOwnerTestIdentity(
    { name: who.name ?? '', email: who.email ?? '', phone: who.phone ?? '' },
    ownerEmails,
  )
}

export const BOOKING_CONFIRMED_V3_TEMPLATE = 'booking_confirmed_free_v4'
/** Its two quick-reply buttons, word for word as submitted. A tap arrives on
 *  the webhook as type "button" with this text (and, since no payload is set
 *  at send time, the same text as its payload). */
export const BOOKING_V3_CONFIRM_BUTTON = 'Confirm my call'
export const BOOKING_V3_RESCHEDULE_BUTTON = 'I need to reschedule'

/** {{2}} of booking_confirmed_free_v4: the slot, one line, with its zone. */
export function v3SessionWhen(sessionWhen: string | null | undefined): string {
  const when = String(sessionWhen ?? '').replace(/\s+/g, ' ').trim()
  if (!when) return ''
  return /\bIST\b/.test(when) ? when : `${when} IST`
}

// ── After a reschedule: booking_rescheduled_v2 (WA_TEMPLATES_V3) ─────────────
//
// Cal.com tells /api/cal-webhook BOOKING_RESCHEDULED with the NEW booking (a
// new uid; the old one stays behind as "rescheduled from"). Until 7-Dec-2026
// that only moved her row: Cal.com emailed her, and WhatsApp, where she had
// just tapped "I need to reschedule", said nothing. Now lib/booking-state
// sends this once per new booking uid, to the women WA_TEMPLATES_V3 covers.
//
// It carries the SAME two quick replies as booking_confirmed_free_v3, so the
// webhook's existing handlers answer them with no new code: Confirm my call
// opens her window and reaches the pre-call story (once per booking, the
// rescheduled-from uid included, lib/precall-story), and I need to reschedule
// gets the reschedule link of her NEW booking (pickBooking reads Cal.com).
//
// Until Meta approves the template the send is refused as a config error;
// she then gets the same words as a free-form text, which arrives because her
// 24-hour window is open (she has just tapped the button), and fails visibly
// in the log when it is not. Never both.
export const BOOKING_RESCHEDULED_TEMPLATE = 'booking_rescheduled_v2'
/** The free-form fallback, as logged (not a template). */
export const BOOKING_RESCHEDULED_TEXT = 'booking_rescheduled_text'
/** {{3}} when Cal.com gave no Google Meet link. */
export const RESCHEDULED_NO_MEET_LINK = 'in your Cal.com email'

export type RescheduledMessagePlan = { template: string; params: string[]; text: string }

/**
 * PURE. What she is sent after a reschedule: the template's three params
 * (first name, the new slot with IST, the Meet link) and the same words as a
 * free-form text. Null when the slot is unreadable: never "moved to .".
 * `meetUrl` must already be a Google Meet link (lib/precall-story meetUrlOf).
 */
export function planRescheduledMessage(input: {
  fullName?: string | null
  sessionWhen?: string | null
  meetUrl?: string | null
}): RescheduledMessagePlan | null {
  const when = v3SessionWhen(input.sessionWhen)
  if (!when) return null
  const first = firstNameOf(input.fullName)
  const link = String(input.meetUrl ?? '').trim() || RESCHEDULED_NO_MEET_LINK
  const meetLine =
    link === RESCHEDULED_NO_MEET_LINK ? '🔗 Your Google Meet link is in your Cal.com email.' : `🔗 Google Meet: ${link}`
  return {
    template: BOOKING_RESCHEDULED_TEMPLATE,
    params: [first, when, link],
    text:
      `Hi ${first}, our call has moved 🔄\n\n` +
      `📅 New time: ${when}\n` +
      `${meetLine}\n\n` +
      'I will send you a reminder before the call.\n' +
      'If this new time does not suit you, just reply here.',
  }
}

/** One message per call, template first, then the free-form text on a config error. */
export async function sendBookingRescheduled(
  phone: string,
  fullName: string,
  opts: { sessionWhen?: string | null; meetUrl?: string | null } = {},
): Promise<WhatsAppResult & { template: string; reason: string }> {
  const plan = planRescheduledMessage({ fullName, ...opts })
  if (!plan) return { sent: false, skipped: 'no_session_time', template: BOOKING_RESCHEDULED_TEMPLATE, reason: 'no_session_time' }
  // A booking message (lib/wa-optout), like the confirmation it follows.
  const skip = await optOutSkip(phone, 'booking')
  if (skip) return { sent: false, skipped: skip, template: plan.template, reason: skip }

  const r = await sendTryingLanguages((language) => sendWhatsAppTemplate(phone, plan.template, plan.params, language))
  if (r.sent || !isTemplateConfigError(r.error)) return { ...r, template: plan.template, reason: 'template' }
  const text = await sendWhatsAppText(phone, plan.text)
  return { ...text, template: BOOKING_RESCHEDULED_TEXT, reason: 'template_unavailable' }
}

// ── After she cancels: booking_cancelled_v3 / _v2 (WA_TEMPLATES_V3) ──────────
//
// Cal.com tells /api/cal-webhook BOOKING_CANCELLED. Until then that only marked
// her row Cancelled: Cal.com emailed her and WhatsApp said nothing, so a woman
// who cancelled had no easy way back to a new slot. Now lib/booking-state sends
// this once per cancelled booking uid, to the women WA_TEMPLATES_V3 covers, and
// never for a cancel that is part of a reschedule, a slot already started, or
// a woman who still has another live booking.
//
// v2: UTILITY, two body params (first name, the cancelled slot with IST) and one
// STATIC URL button, "Pick a new time" → the free call's Cal.com page. A static
// button takes no parameter at send time, so the send carries the body only.
//
// v3: the same params, one line worded differently, and the button DYNAMIC →
// our own booking page, so the send also carries her lead id. It goes only when the flag
// cancel_page_template_approved (lib/automation-flags) is on and her lead id is
// known (isLeadIdShape, lib/lead-lookup); when Meta refuses that template, paused
// ones too, v2 goes instead.
//
// When v2 is refused as a config error too, she gets the same words as a
// free-form text, with a link in the body: her own booking page when her lead id
// is known, else /decode. That arrives only inside her 24-hour window and fails
// visibly in the log outside it. Never both.
export const BOOKING_CANCELLED_TEMPLATE = 'booking_cancelled_v2'
/** The free-form fallback, as logged (not a template). */
export const BOOKING_CANCELLED_TEXT = 'booking_cancelled_text'
/** The URL button's label in v2 and v3, word for word as submitted. */
export const BOOKING_CANCELLED_BUTTON = 'Pick a new time'
/** Where v2's button sends her, as registered at Meta: the free call's Cal.com page. No text we write uses it. */
export const FREE_CALL_BOOKING_URL = 'https://cal.com/swapnilumbarkarfitness/60min'
/** v2's two params (words in docs/templates/booking_cancelled_v3.md); its URL button is DYNAMIC and opens our own booking page. */
export const BOOKING_CANCELLED_V3_TEMPLATE = 'booking_cancelled_v3'
/** v3's button address, as registered at Meta ({{1}} = her lead id): lib/waiting-nudge SESSION_BOOKED_BASE. */
export const BOOKING_CANCELLED_V3_BUTTON_URL = 'https://www.swapnilumbarkarfitness.in/session-booked?leadId={{1}}'
/** The booking link in our own texts when her lead id is not known (else lib/waiting-nudge newTimeLink). */
export const DECODE_PAGE_URL = 'https://www.swapnilumbarkarfitness.in/decode'

export type CancelledMessagePlan = {
  template: string
  params: string[]
  /** v3 only: her lead id, for the URL button's {{1}}. */
  buttonParam?: string
  text: string
}

/**
 * PURE. What she is sent after a cancel: the template's two params (first
 * name, the cancelled slot with IST) and the same words as a free-form text
 * with `bookLink` (DECODE_PAGE_URL when omitted) in place of the button. The
 * template is v3 when `pageApproved` and her `leadId` is known, else v2. Null
 * when the slot is unreadable: never "your call on  is cancelled".
 */
export function planCancelledMessage(input: {
  fullName?: string | null
  sessionWhen?: string | null
  bookLink?: string
  leadId?: string | null
  pageApproved?: boolean
}): CancelledMessagePlan | null {
  const when = v3SessionWhen(input.sessionWhen)
  if (!when) return null
  const first = firstNameOf(input.fullName)
  const leadId = String(input.leadId ?? '').trim()
  return {
    ...(input.pageApproved === true && isLeadIdShape(leadId)
      ? { template: BOOKING_CANCELLED_V3_TEMPLATE, buttonParam: leadId }
      : { template: BOOKING_CANCELLED_TEMPLATE }),
    params: [first, when],
    text:
      `Hi ${first}, our call on ${when} is cancelled.\n\n` +
      `📅 Still want to talk? Pick a new time here:\n${input.bookLink || DECODE_PAGE_URL}\n\n` +
      'If you did not cancel this call, just reply here and I will fix it.',
  }
}

/**
 * One message per call: the planned template, v2 when Meta refuses the v3
 * template itself (isTemplateRefused), then the free-form text when v2 is
 * refused on a config error.
 * `template` in the result is the one that went (or was last tried).
 */
export async function sendBookingCancelled(
  phone: string,
  fullName: string,
  opts: { sessionWhen?: string | null; bookLink?: string; leadId?: string | null; pageApproved?: boolean } = {},
): Promise<WhatsAppResult & { template: string; reason: string }> {
  const plan = planCancelledMessage({ fullName, ...opts })
  if (!plan) return { sent: false, skipped: 'no_session_time', template: BOOKING_CANCELLED_TEMPLATE, reason: 'no_session_time' }
  // A booking message (lib/wa-optout), like the confirmation it follows.
  const skip = await optOutSkip(phone, 'booking')
  if (skip) return { sent: false, skipped: skip, template: plan.template, reason: skip }

  if (plan.buttonParam) {
    const v3 = await sendTryingLanguages((language) =>
      sendWhatsAppTemplate(phone, plan.template, plan.params, language, plan.buttonParam),
    )
    if (v3.sent || !isTemplateRefused(v3.error)) return { ...v3, template: plan.template, reason: 'template' }
  }
  // v2's static URL button: no button component (sendWhatsAppTemplate adds one
  // only for a buttonUrlParam, which a static button must not get).
  const r = await sendTryingLanguages((language) =>
    sendWhatsAppTemplate(phone, BOOKING_CANCELLED_TEMPLATE, plan.params, language),
  )
  if (r.sent || !isTemplateConfigError(r.error)) {
    return { ...r, template: BOOKING_CANCELLED_TEMPLATE, reason: plan.buttonParam ? 'v3_unavailable' : 'template' }
  }
  const text = await sendWhatsAppText(phone, plan.text)
  return { ...text, template: BOOKING_CANCELLED_TEXT, reason: 'template_unavailable' }
}

/**
 * The forwardable confirmation, for a woman who does not decide alone.
 *
 * Same moment as booking_confirmed_free_v2 and never alongside it — one
 * confirmation per booking, this one or that one. It asks her to forward the
 * message to whoever she makes health decisions with and have them join for
 * fifteen minutes, which is the only way that person hears the reasoning
 * first-hand: we never collect their number, so we can never message them.
 *
 * UTILITY, and it must stay that way. This WABA's marketing templates hit
 * Meta's per-recipient cap (#131049) and fail AFTER returning a message id, so
 * the send looks successful and nothing arrives. Buttons and links are what get
 * a template reclassified, which is why this one carries neither.
 *
 * Its {{1}} is NOT the first name — it is the session date and time as she
 * would read it. Sending the wrong value here is invisible: the message still
 * delivers, it just greets her with a timestamp.
 */
export const BOOKING_CONFIRMED_PARTNER_TEMPLATE = 'booking_confirmed_partner_v1'

/**
 * The "Partner On Call" answers that mean she is NOT the sole decider.
 *
 * All three qualify. "no" is not a rejection of the consultation — it means
 * the person she decides with is not planning to join, which is exactly who
 * the forwardable message is for. A sole decider answers something outside
 * this set, and a legacy row answers nothing at all; both keep the existing
 * confirmation.
 */
const NOT_SOLE_DECIDER = new Set(['yes', 'unsure', 'no'])

/**
 * Kill switch for the partner confirmation, OFF unless explicitly 'on'.
 *
 * booking_confirmed_partner_v1 is PENDING review at the time of writing, and
 * sending a template Meta has not approved fails the whole message. Nothing
 * about the partner path runs — not even the extra Sheets read that finds her
 * answer — until WHATSAPP_PARTNER_TEMPLATE=on.
 */
export function partnerTemplateEnabled(raw?: string | null): boolean {
  const value = raw === undefined ? process.env.WHATSAPP_PARTNER_TEMPLATE : raw
  return String(value ?? '').trim().toLowerCase() === 'on'
}

/**
 * Her slot as one readable string for the template's {{1}}.
 *
 * Both halves arrive already formatted from the Cal.com handler
 * ("Friday, 19 September 2026" and "06:00 pm"). Whitespace is collapsed
 * because Meta rejects a body parameter containing a newline or a tab, which
 * would fail the entire send.
 */
export function formatBookingWhen(date?: string | null, time?: string | null): string {
  const clean = (v: string | null | undefined) => String(v ?? '').replace(/\s+/g, ' ').trim()
  const d = clean(date)
  const t = clean(time)
  if (d && t) return `${d} at ${t}`
  return d || t
}

export type BookingConfirmationPlan = {
  template: string
  params: string[]
  /** Why this template and not the other — logged, so a surprise is diagnosable. */
  reason: 'flag_off' | 'sole_decider' | 'no_session_time' | 'partner' | 'v3'
}

/**
 * PURE. Decide which confirmation a booking earns: v3, partner or v2.
 *
 * Exactly one template comes back every time, so a caller can never send both.
 * Order (since 7-Dec-2026): booking_confirmed_free_v4 when WA_TEMPLATES_V3
 * covers her AND her slot is readable, because its Confirm my call / I need to
 * reschedule buttons are what open her window and reach the reschedule reply;
 * the partner template (no buttons) only when v3 does not cover her; v2
 * otherwise. Every route out of the partner path lands on v2 rather than on
 * silence: an unknown answer, a missing column, a legacy row and a booking
 * whose time could not be formatted all still get confirmed.
 */
export function planBookingConfirmation(input: {
  fullName?: string | null
  /** Raw cell from the Leads sheet's "Partner On Call" column, or undefined
   *  when the column does not exist yet. */
  partnerOnCall?: string | null
  /** Output of formatBookingWhen. */
  sessionWhen?: string | null
  /** Raw WHATSAPP_PARTNER_TEMPLATE; omit to read the environment. */
  flag?: string | null
  /** Raw WA_TEMPLATES_V3; omit to read the environment. */
  v3Flag?: string | null
  /** Her number, for WA_TEMPLATES_V3=owner (his test phone). */
  phone?: string | null
  /** For the tests; the live check reads OWNER_TEST_EMAILS. */
  ownerEmails?: string[]
}): BookingConfirmationPlan {
  const firstName = firstNameOf(input.fullName)
  // WA_TEMPLATES_V3 first: when it covers her and her slot is readable, v3
  // wins over the partner template too (the partner template has no buttons,
  // so it would lose her the Confirm / reschedule taps). v3's {{2}} is the
  // slot, so no slot means no v3, never "booked for .".
  const v3 = waTemplatesV3For(
    waTemplatesV3Mode('v3Flag' in input ? input.v3Flag : undefined),
    { name: input.fullName, phone: input.phone },
    input.ownerEmails,
  )
  const v3When = v3SessionWhen(input.sessionWhen)
  if (v3 && v3When) return { template: BOOKING_CONFIRMED_V3_TEMPLATE, params: [firstName, v3When], reason: 'v3' }

  // v3 does not cover her: the partner template, when it applies, else v2.
  const keepExisting = (reason: BookingConfirmationPlan['reason']): BookingConfirmationPlan =>
    ({ template: BOOKING_CONFIRMED_TEMPLATE, params: [firstName], reason })

  if (!partnerTemplateEnabled('flag' in input ? input.flag : undefined)) return keepExisting('flag_off')

  const answer = String(input.partnerOnCall ?? '').trim().toLowerCase()
  if (!NOT_SOLE_DECIDER.has(answer)) return keepExisting('sole_decider')

  // {{1}} is the slot itself, so no slot means no message worth sending under
  // this template. Better the existing confirmation than "confirmed for .".
  const when = String(input.sessionWhen ?? '').replace(/\s+/g, ' ').trim()
  if (!when) return keepExisting('no_session_time')

  return { template: BOOKING_CONFIRMED_PARTNER_TEMPLATE, params: [when], reason: 'partner' }
}

export async function sendBookingConfirmedFree(phone: string, fullName: string): Promise<WhatsAppResult> {
  // A booking message: withheld from a woman who replied STOP while
  // OPTED_OUT_GETS_BOOKING_MESSAGES is false (lib/wa-optout). Every
  // confirmation path, today's and the cal-webhook one to come, runs through
  // this function or sendBookingConfirmedSlot below.
  const skip = await optOutSkip(phone, 'booking')
  if (skip) return { sent: false, skipped: skip }
  return sendWhatsAppTemplate(phone, BOOKING_CONFIRMED_TEMPLATE, [firstNameOf(fullName)])
}

/**
 * The single confirmation for a booked slot — partner-forwardable or not.
 *
 * If the partner template is picked but Meta will not take it (not approved
 * yet, wrong parameter count), she falls back to the existing confirmation
 * rather than receiving nothing: the first attempt delivered no message, so
 * the fallback keeps it at exactly one confirmation per number.
 */
export async function sendBookingConfirmedSlot(
  phone: string,
  fullName: string,
  opts: { partnerOnCall?: string | null; sessionWhen?: string | null; flag?: string | null; v3Flag?: string | null } = {},
): Promise<WhatsAppResult & { template: string; reason: string }> {
  // booking_confirmed_free_v4 (WA_TEMPLATES_V3) takes the same path as the
  // partner template: tried in every English variant, and on a config error
  // (not approved yet, wrong param count) she gets v2 instead of nothing.
  const plan = planBookingConfirmation({ fullName, phone, ...opts })
  const skip = await optOutSkip(phone, 'booking')
  if (skip) return { sent: false, skipped: skip, template: plan.template, reason: skip }

  if (plan.template === BOOKING_CONFIRMED_TEMPLATE) {
    const r = await sendWhatsAppTemplate(phone, plan.template, plan.params)
    return { ...r, template: plan.template, reason: plan.reason }
  }

  const r = await sendTryingLanguages((language) =>
    sendWhatsAppTemplate(phone, plan.template, plan.params, language),
  )
  if (r.sent || !isTemplateConfigError(r.error)) {
    return { ...r, template: plan.template, reason: plan.reason }
  }
  const fallback = await sendBookingConfirmedFree(phone, fullName)
  return {
    ...fallback,
    template: BOOKING_CONFIRMED_TEMPLATE,
    reason: plan.template === BOOKING_CONFIRMED_V3_TEMPLATE ? 'v3_unavailable' : 'partner_unavailable',
  }
}

/**
 * The receipt after Cashfree confirms payment — the one message she must
 * receive, because it carries the slot picker and about half of payers used to
 * stop here.
 *
 * It goes out as payment_receipt_v2, which Meta approved as UTILITY. That
 * matters more than the wording: MARKETING templates are subject to a
 * per-recipient frequency cap, and a capped send fails as #131049 with a
 * message id still returned — the API looks successful and nothing arrives.
 * Meta reclassified two earlier attempts at this template to MARKETING because
 * they carried a call-to-action button; payment_receipt_v2 keeps the Cal.com
 * link in the body instead, and cleared review as utility.
 *
 * It declares an order reference as {{2}}, so callers must pass one. Without it
 * the send would fail on parameter count, so fall back to the marketing
 * template rather than send nothing.
 */
export async function sendBookingConfirmation(
  phone: string,
  fullName: string,
  orderRef?: string,
): Promise<WhatsAppResult> {
  const firstName = (fullName || '').trim().split(/\s+/)[0] || 'there'
  const ref = (orderRef || '').trim()
  if (!ref) return sendWhatsAppTemplate(phone, 'payment_confirmed_v2', [firstName])
  return sendWhatsAppTemplate(phone, 'payment_receipt_v2', [firstName, ref])
}

/**
 * Free-form reply, only valid inside the 24-hour service window a customer
 * opens by messaging first.
 *
 * This is the cheap half of WhatsApp and the reason the inbox matters: once she
 * writes to you, replies cost NOTHING and need no template or approval. Outside
 * that window Meta rejects with (#131047) and a template is required instead —
 * the dashboard surfaces that error rather than silently swallowing it, because
 * "my reply never arrived" is worse than a visible failure.
 */
export async function sendWhatsAppText(to: string, text: string, opts: ByHand = {}): Promise<WhatsAppResult> {
  const token = readToken()
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID
  if (!token || !phoneNumberId) return { sent: false, skipped: 'whatsapp_not_configured' }

  const recipient = toWhatsAppNumber(to)
  if (recipient.length < 12) return { sent: false, skipped: 'invalid_phone' }
  const body = (text || '').trim()
  if (!body) return { sent: false, skipped: 'empty_message' }
  if (!opts.byHand && (await messagesOff(recipient))) return { sent: false, skipped: MESSAGES_OFF }

  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 8000)
    let res: Response
    try {
      res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: recipient,
          type: 'text',
          text: { preview_url: true, body },
        }),
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timeout)
    }
    const json = (await res.json()) as { messages?: { id?: string }[]; error?: { message?: string; code?: number } }
    if (!res.ok || json.error) {
      const code = json.error?.code
      const err =
        code === 131047
          ? 'Her 24-hour reply window has closed — send an approved template instead.'
          : `${code ?? res.status}: ${json.error?.message ?? 'unknown'}`
      console.error(`[whatsapp] text send failed to=***${recipient.slice(-4)} ${err}`)
      return { sent: false, error: err }
    }
    return { sent: true, messageId: json.messages?.[0]?.id }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[whatsapp] text send threw', message)
    return { sent: false, error: message }
  }
}

/**
 * A video, sent free-form by its public https link (added 7-Dec-2026 for the
 * pre-call client story, lib/precall-story.ts).
 *
 * Meta fetches the link itself, so nothing is uploaded from here and the call
 * costs one request. The file must be MP4 (H.264 video, AAC audio) and at most
 * 16 MB. Meta answers with a message id as soon as it ACCEPTS the send; a link
 * it later cannot fetch or play arrives as a failed status on the webhook
 * (lib/wa-webhook mirrors it into her thread), never here.
 *
 * Free-form like sendWhatsAppText: only inside her 24-hour window, else
 * (#131047), reported as windowClosed. `rejected` is true only when Meta
 * itself answered with an error, so the caller knows nothing was delivered;
 * a timeout or a network error may or may not have reached her. Never throws.
 */
export async function sendWhatsAppVideo(
  to: string,
  link: string,
  caption = '',
): Promise<WhatsAppResult & { windowClosed?: boolean; rejected?: boolean }> {
  const token = readToken()
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID
  if (!token || !phoneNumberId) return { sent: false, skipped: 'whatsapp_not_configured' }

  const recipient = toWhatsAppNumber(to)
  if (recipient.length < 12) return { sent: false, skipped: 'invalid_phone' }
  const url = String(link ?? '').trim()
  if (!/^https:\/\/\S+$/.test(url)) return { sent: false, skipped: 'invalid_link' }
  const text = (caption || '').trim().slice(0, 1024)
  if (await messagesOff(recipient)) return { sent: false, skipped: MESSAGES_OFF }

  try {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'video',
        video: { link: url, ...(text ? { caption: text } : {}) },
      }),
      signal: AbortSignal.timeout(8000),
    })
    const json = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[]; error?: { message?: string; code?: number } }
    if (!res.ok || json.error) {
      const code = json.error?.code
      const windowClosed = code === 131047
      const err = windowClosed
        ? 'Her 24-hour reply window has closed, so only an approved template can reach her.'
        : `${code ?? res.status}: ${json.error?.message ?? 'unknown'}`
      console.error(`[whatsapp] video send failed to=***${recipient.slice(-4)} ${err}`)
      return { sent: false, error: err, rejected: true, ...(windowClosed ? { windowClosed } : {}) }
    }
    const messageId = json.messages?.[0]?.id
    console.log(`[whatsapp] sent video to=***${recipient.slice(-4)} id=${messageId ?? '(none)'}`)
    return { sent: true, messageId }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[whatsapp] video send threw', message)
    return { sent: false, error: message }
  }
}

/**
 * A file, sent as a WhatsApp document: her consultation summary PDF.
 *
 * Two calls. The bytes go up to /<phone number id>/media first, which answers
 * with a media id, and the message then points at that id. Uploading means the
 * file never needs a public URL, which matters for a document about her health.
 *
 * Like sendWhatsAppText it is free-form, so it only goes through inside her
 * 24-hour window. Outside it Meta answers (#131047), reported as windowClosed
 * so the caller can offer the wa.me fallback instead of a bare error.
 *
 * Never throws, like everything else here. The media id comes back even when
 * the send fails, so a retry or the inbox can point at the same upload.
 */
export async function sendWhatsAppDocument(
  to: string,
  bytes: Uint8Array,
  filename: string,
  caption = '',
  opts: ByHand = {},
): Promise<WhatsAppResult & { mediaId?: string; windowClosed?: boolean }> {
  const token = readToken()
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID
  if (!token || !phoneNumberId) return { sent: false, skipped: 'whatsapp_not_configured' }

  const recipient = toWhatsAppNumber(to)
  if (recipient.length < 12) return { sent: false, skipped: 'invalid_phone' }
  if (!bytes || !bytes.length) return { sent: false, skipped: 'empty_file' }
  if (!opts.byHand && (await messagesOff(recipient))) return { sent: false, skipped: MESSAGES_OFF }

  const name = (filename || 'document.pdf').replace(/[\\/\r\n]+/g, ' ').trim().slice(0, 240)
  const mime = /\.pdf$/i.test(name) ? 'application/pdf' : 'application/octet-stream'
  const base = `https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}`

  try {
    const form = new FormData()
    form.append('messaging_product', 'whatsapp')
    form.append('type', mime)
    form.append('file', new Blob([bytes as BlobPart], { type: mime }), name)
    // The upload carries the whole file, so it gets longer than a text send.
    const up = await fetch(`${base}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      signal: AbortSignal.timeout(20000),
    })
    const upJson = (await up.json().catch(() => ({}))) as { id?: string; error?: { message?: string; code?: number } }
    if (!up.ok || upJson.error || !upJson.id) {
      const err = `upload ${upJson.error?.code ?? up.status}: ${upJson.error?.message ?? 'no media id returned'}`
      console.error(`[whatsapp] document upload failed to=***${recipient.slice(-4)} ${err}`)
      return { sent: false, error: err }
    }
    const mediaId = upJson.id

    const text = (caption || '').trim().slice(0, 1024)
    const res = await fetch(`${base}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'document',
        document: { id: mediaId, filename: name, ...(text ? { caption: text } : {}) },
      }),
      signal: AbortSignal.timeout(8000),
    })
    const json = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[]; error?: { message?: string; code?: number } }
    if (!res.ok || json.error) {
      const code = json.error?.code
      const windowClosed = code === 131047
      const err = windowClosed
        ? 'Her 24-hour reply window has closed — send an approved template instead.'
        : `${code ?? res.status}: ${json.error?.message ?? 'unknown'}`
      console.error(`[whatsapp] document send failed to=***${recipient.slice(-4)} ${err}`)
      return { sent: false, error: err, mediaId, ...(windowClosed ? { windowClosed } : {}) }
    }
    const messageId = json.messages?.[0]?.id
    console.log(`[whatsapp] sent document to=***${recipient.slice(-4)} id=${messageId ?? '(none)'}`)
    return { sent: true, messageId, mediaId }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[whatsapp] document send threw', message)
    return { sent: false, error: message }
  }
}

// ── Free-form reply buttons (lib/confirm-reply, WA_TEMPLATES_V3) ─────────────
//
// An interactive "button" message: body text and up to three reply buttons.
// Free-form like sendWhatsAppText, so only inside the 24-hour window she opens
// by writing to us (a "Confirm my call" tap opens it). A tap on one of these
// buttons comes back on the webhook as type "interactive" with
// interactive.button_reply.id (the id below) and .title, NOT as type "button"
// like a template quick reply.

/** Cloud API limits for an interactive button message. */
export const WHATSAPP_MAX_REPLY_BUTTONS = 3
export const WHATSAPP_BUTTON_TITLE_MAX = 20
export const WHATSAPP_BUTTON_ID_MAX = 256
export const WHATSAPP_INTERACTIVE_BODY_MAX = 1024

export type ReplyButton = { id: string; title: string }

/**
 * Send body text with up to three reply buttons. Same auth, timeout and error
 * handling as sendWhatsAppText; `rejected` is true only when Meta itself
 * answered with an error (nothing was delivered), and `windowClosed` when that
 * error was (#131047). A booking message for the opt-out list
 * (lib/wa-optout): withheld from a woman who replied STOP while
 * OPTED_OUT_GETS_BOOKING_MESSAGES is false. Never throws.
 */
export async function sendWhatsAppButtons(
  to: string,
  body: string,
  buttons: ReplyButton[],
): Promise<WhatsAppResult & { windowClosed?: boolean; rejected?: boolean }> {
  const token = readToken()
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID
  if (!token || !phoneNumberId) return { sent: false, skipped: 'whatsapp_not_configured' }

  const recipient = toWhatsAppNumber(to)
  if (recipient.length < 12) return { sent: false, skipped: 'invalid_phone' }
  const text = (body || '').trim()
  if (!text) return { sent: false, skipped: 'empty_message' }
  if (text.length > WHATSAPP_INTERACTIVE_BODY_MAX) return { sent: false, skipped: 'body_too_long' }

  const list = Array.isArray(buttons) ? buttons : []
  const ids = list.map((b) => String(b?.id ?? '').trim())
  const titles = list.map((b) => String(b?.title ?? '').trim())
  const valid =
    list.length >= 1 &&
    list.length <= WHATSAPP_MAX_REPLY_BUTTONS &&
    ids.every((id) => id.length > 0 && id.length <= WHATSAPP_BUTTON_ID_MAX) &&
    titles.every((t) => t.length > 0 && t.length <= WHATSAPP_BUTTON_TITLE_MAX) &&
    new Set(ids).size === ids.length &&
    new Set(titles).size === titles.length
  if (!valid) return { sent: false, skipped: 'invalid_buttons' }

  if (await messagesOff(recipient)) return { sent: false, skipped: MESSAGES_OFF }
  const skip = await optOutSkip(to, 'booking')
  if (skip) return { sent: false, skipped: skip }

  try {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text },
          action: { buttons: ids.map((id, i) => ({ type: 'reply', reply: { id, title: titles[i] } })) },
        },
      }),
      signal: AbortSignal.timeout(8000),
    })
    const json = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[]; error?: { message?: string; code?: number } }
    if (!res.ok || json.error) {
      const code = json.error?.code
      const windowClosed = code === 131047
      const err = windowClosed
        ? 'Her 24-hour reply window has closed, so only an approved template can reach her.'
        : `${code ?? res.status}: ${json.error?.message ?? 'unknown'}`
      console.error(`[whatsapp] buttons send failed to=***${recipient.slice(-4)} ${err}`)
      return { sent: false, error: err, rejected: true, ...(windowClosed ? { windowClosed } : {}) }
    }
    const messageId = json.messages?.[0]?.id
    console.log(`[whatsapp] sent buttons to=***${recipient.slice(-4)} id=${messageId ?? '(none)'}`)
    return { sent: true, messageId }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[whatsapp] buttons send threw', message)
    return { sent: false, error: message }
  }
}

/** The first-name rule every confirmation uses, for the free-form replies in lib/confirm-reply. */
export { firstNameOf }
