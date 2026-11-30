/**
 * lib/business-whatsapp.ts — PURE, safe in client components. The business
 * WhatsApp number and the one-tap "Send My Reports" link to it.
 *
 * WHY
 * /booking-confirmed built its link from NEXT_PUBLIC_WHATSAPP_NUMBER alone,
 * and that build variable is not set in Workers Builds (read 28-Nov-2026). So
 * the button opened wa.me with no number: WhatsApp's contact picker, at the
 * one step where she is meant to send her blood report to us. She had to find
 * the right chat herself, or sent it to the wrong person, or gave up.
 *
 * The build variable still wins when it holds a plausible number (so the
 * number can move without a code change); otherwise the link goes to the
 * business number every automated message comes from.
 */

/** +91 79784 60386, WABA 976081968452524 (lib/whatsapp, phone number id 1238533092683765). */
export const WHATSAPP_BUSINESS_NUMBER = "917978460386";

/** Digits of the configured number when it is a plausible international one, else the business number. */
export function businessWhatsAppNumber(configured?: string | null): string {
  const d = String(configured ?? "").replace(/\D/g, "");
  if (d.length === 10) return `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : WHATSAPP_BUSINESS_NUMBER;
}

/**
 * The "Send My Reports on WhatsApp" link. Plain ASCII text: non-ASCII
 * corrupts in wa.me prefills.
 */
export function reportsWhatsAppHref(name: string, date: string, configured?: string | null): string {
  const text = `Hi Swapnil! Sharing my thyroid reports before our call${date ? ` on ${date}` : ""}.${name ? ` - ${name}` : ""}`;
  return `https://wa.me/${businessWhatsAppNumber(configured)}?text=${encodeURIComponent(text)}`;
}
