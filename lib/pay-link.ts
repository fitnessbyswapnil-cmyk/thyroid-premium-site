/**
 * lib/pay-link.ts: PURE. Her own payment link, and the ready WhatsApp sentence
 * that asks for it. The button that opens WhatsApp and the reply that answers
 * both read the sentence from here.
 *
 * The link opens /session-booked, which asks the server where she stands
 * (lib/fee-state.ts): the pay button, or the calendar when she has paid. It
 * carries her lead id and needs nothing saved on the phone.
 */
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";

const SITE = "https://www.swapnilumbarkarfitness.in";
/** A lead id as this site makes them: dq_<ms>_<random>, sched_<ms>_<random>. A bank's own "Ref:" is not one. */
const REF = /\bref:\s*([a-z]{2,8}_\d{13}_[a-z0-9]{4,12})\b/i;

export const payLink = (leadId: string): string => `${SITE}/session-booked?leadId=${encodeURIComponent(leadId)}`;

/** What the button writes in the chat for her. */
export const payLinkAsk = (leadId: string): string =>
  `Please send me my payment link for the 60-minute call (${CALL_FEE_TEXT}). Ref: ${leadId}`;

/** Her message asks for the link of the 60-minute call. Words about any other payment are not this ask. */
export function isPayLinkAsk(text: string | null | undefined): boolean {
  const t = String(text ?? "");
  return (/\bpayment link\b/i.test(t) && /\b60[- ]min(ute)?s? call\b/i.test(t)) || payLinkAskRef(t) !== "";
}

/** The lead id in that message, or "". */
export const payLinkAskRef = (text: string | null | undefined): string => REF.exec(String(text ?? ""))?.[1] ?? "";
