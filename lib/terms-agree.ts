/**
 * lib/terms-agree.ts — PURE. Her "I AGREE" to the Terms on WhatsApp, the step
 * just before her payment link (LEG-04). No IO, no clock, no server import:
 * lib/next-action reads this file and is part of the admin screens' bundle.
 *
 * THE STEP, IN TWO
 *  1. The owner sends the ask from her journey card (termsAskText): the Terms
 *     page and the two words to reply.
 *  2. She replies I AGREE on the business number. lib/wa-webhook records one
 *     row in D1 terms_acceptances (lib/terms-agree-store) with the source
 *     PRE_PAYMENT_SOURCE, the Terms version in force and the time. Only then
 *     does her card offer the payment link.
 * Nothing here sends anything. Both messages go out on his click, as before.
 *
 * THE MATCH IS ON THE WHOLE MESSAGE, like STOP (lib/wa-optout isStopMessage):
 * "I agree to pay later" and "I don't agree" are a woman talking, not an
 * acceptance. A question mark anywhere rules it out.
 */
import { LEGAL_VERSION } from "./legal/details.ts";
import { PRODUCTION_HOST } from "./tracking-host.ts";

// ── Her reply ───────────────────────────────────────────────────────────────

/**
 * Whole-message phrases, after normaliseAgree(). "to the terms" is in because
 * the ask reads "Reply I AGREE to the Terms ...", and a woman may send back
 * those five words.
 */
export const AGREE_PHRASES: ReadonlySet<string> = new Set([
  "i agree",
  "yes i agree",
  "i agree to the terms",
  "yes i agree to the terms",
]);

/** Lower-cased, punctuation and emoji stripped, spaces collapsed. "I AGREE." -> "i agree". */
export function normaliseAgree(text: string): string {
  return String(text ?? "")
    .toLowerCase()
    .replace(/['‘’`]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Is this message, as a whole, her acceptance? Never a question. */
export function isAgreeMessage(text: string | null | undefined): boolean {
  const raw = String(text ?? "");
  if (raw.includes("?")) return false;
  const n = normaliseAgree(raw);
  return n.length > 0 && AGREE_PHRASES.has(n);
}

/**
 * Her TYPED text only. A button label, a list reply or a caption on a file is
 * never an acceptance: nothing we send carries an "I agree" button.
 */
export function isAgreeInbound(m: { text?: { body?: string } }): boolean {
  return isAgreeMessage(m?.text?.body);
}

// ── The record ──────────────────────────────────────────────────────────────

/** terms_acceptances.source for an acceptance given on WhatsApp before paying. */
export const PRE_PAYMENT_SOURCE = "pre_payment";

/** The columns of a terms_acceptances row that the question below reads. */
export type AcceptanceLookupRow = {
  lead_id?: string | null;
  phone_key?: string | null;
  terms_version?: string | null;
  terms_accepted?: number | null;
  source?: string | null;
};

/** Who is asked about: her lead id, her phone key (lib/journey-store hashKey), or both. */
export type AcceptanceWho = { leadId?: string | null; phoneKey?: string | null };

/**
 * Has she accepted THIS version of the Terms on WhatsApp? True only for a row
 * that is hers (lead id or phone key), is marked accepted, came from
 * PRE_PAYMENT_SOURCE and names `version`. An acceptance of an earlier version,
 * or a row from any other form, does not count.
 */
export function hasPrePaymentAcceptance(
  rows: readonly AcceptanceLookupRow[],
  who: AcceptanceWho,
  version: string = LEGAL_VERSION,
): boolean {
  const leadId = String(who?.leadId ?? "").trim();
  const phoneKey = String(who?.phoneKey ?? "").trim();
  if (!leadId && !phoneKey) return false;
  return rows.some(
    (r) =>
      r.source === PRE_PAYMENT_SOURCE &&
      Number(r.terms_accepted) === 1 &&
      r.terms_version === version &&
      ((!!leadId && r.lead_id === leadId) || (!!phoneKey && r.phone_key === phoneKey)),
  );
}

// ── The ask ─────────────────────────────────────────────────────────────────

/** The page that shows the Terms in force (app/terms-of-service/page.tsx). */
export const TERMS_PAGE_PATH = "/terms-of-service";
export const TERMS_PAGE_URL = `https://${PRODUCTION_HOST}${TERMS_PAGE_PATH}`;

/** The message she is sent first. The owner's approved words, with the Terms page in them. */
export function termsAskText(url: string = TERMS_PAGE_URL): string {
  return `Reply I AGREE to the Terms ${url} and I will send your payment link`;
}

/** The button on her card while there is no acceptance on record. */
export const TERMS_ASK_LABEL = "Ask her to accept the Terms";

const TERMS_ASK_NOTE = "Her payment link shows here after she replies I AGREE.";
const TERMS_ASKED_NOTE = "You have asked her. Her payment link shows here after she replies I AGREE.";
const TERMS_ASK_PHONE_NOTE =
  "Her 24-hour window is shut, so this opens WhatsApp on your phone. Her I AGREE is recorded only when it reaches the business number.";

/** The line under the button: what happens next, and what a shut window means for her reply. */
export function termsAskNote(o: { asked: boolean; windowOpen: boolean }): string {
  return [o.asked ? TERMS_ASKED_NOTE : TERMS_ASK_NOTE, o.windowOpen ? "" : TERMS_ASK_PHONE_NOTE].filter(Boolean).join(" ");
}
