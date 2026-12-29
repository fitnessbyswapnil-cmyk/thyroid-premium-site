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
const REF = /\bref:\s*([A-Za-z0-9_-]{6,64})\b/i;

export const payLink = (leadId: string): string => `${SITE}/session-booked?leadId=${encodeURIComponent(leadId)}`;

/** What the button writes in the chat for her. */
export const payLinkAsk = (leadId: string): string =>
  `Please send me my payment link for the 60-minute call (${CALL_FEE_TEXT}). Ref: ${leadId}`;

/** Her message asks for the payment link. */
export function isPayLinkAsk(text: string | null | undefined): boolean {
  const t = String(text ?? "");
  return /\bpayment link\b/i.test(t) || payLinkAskRef(t) !== "";
}

/** The lead id in that message, or "". */
export const payLinkAskRef = (text: string | null | undefined): string => REF.exec(String(text ?? ""))?.[1] ?? "";
