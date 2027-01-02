/**
 * lib/business-whatsapp.ts — safe in client components. The business
 * WhatsApp number and the one-tap links to it from /booking-confirmed:
 * "Send My Reports" and "Confirm on WhatsApp". Also the two messages she sends
 * from her own phone to someone at home: partnerInviteHref() on
 * /booking-confirmed and homeTalkHref() on the score screen.
 *
 * The page's own hrefs are businessChatHref() and WHATSAPP_HREF, which carry no
 * words. The links with the words in them are opened by openOnTap().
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

import { BUDGET_RANGES } from "./budget-answers.ts";

/** +91 79784 60386, WABA 976081968452524 (lib/whatsapp, phone number id 1238533092683765). */
export const WHATSAPP_BUSINESS_NUMBER = "917978460386";

/** Digits of the configured number when it is a plausible international one, else the business number. */
export function businessWhatsAppNumber(configured?: string | null): string {
  const d = String(configured ?? "").replace(/\D/g, "");
  if (d.length === 10) return `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : WHATSAPP_BUSINESS_NUMBER;
}

/** The business chat with nothing typed in it. */
export function businessChatHref(configured?: string | null): string {
  return `https://wa.me/${businessWhatsAppNumber(configured)}`;
}

/** WhatsApp itself, with no number and nothing typed. */
export const WHATSAPP_HREF = "https://wa.me/";

/**
 * Opens `href` from a tap on a link in the page. The full address goes on a
 * second link that is never added to the page, so it is in no element the page
 * holds and its click reaches no listener on the page. Clicked inside her tap,
 * it opens the way the page's own link does: a link with target="_blank".
 *
 * If that throws, the tap is left alone and the page's own link opens.
 */
export function openOnTap(tap: { preventDefault(): void }, href: string): void {
  try {
    const link = document.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.click();
    tap.preventDefault();
  } catch { /* the page's own link opens */ }
}

/**
 * The "Send My Reports on WhatsApp" link. Its own words are plain ASCII; her
 * name and the date go in as they are handed over.
 */
export function reportsWhatsAppHref(name: string, date: string, configured?: string | null): string {
  const text = `Hi Swapnil! Sharing my thyroid reports before our call${date ? ` on ${date}` : ""}.${name ? ` - ${name}` : ""}`;
  return `https://wa.me/${businessWhatsAppNumber(configured)}?text=${encodeURIComponent(text)}`;
}

/**
 * Plain printable ASCII, for a name, a date or a time that goes into a wa.me
 * prefill. Any Unicode space (a browser may format "10:00 am" with a narrow
 * no-break space) becomes a plain one, accents are dropped from their letters,
 * and whatever is still not ASCII is removed. A name written wholly in another
 * script comes out empty, and the caller leaves it off.
 */
function asciiPrefill(value: string): string {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/\s+/gu, " ")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/ {2,}/g, " ")
    .trim();
}

/**
 * The two fixed parts of the pre-typed "Confirm on WhatsApp" message. The link
 * builder below writes them and isConfirmSentence reads the second one, so
 * the words she sends and the words the webhook looks for cannot drift apart.
 */
export const CONFIRM_TEXT_OPENING = "Hi Swapnil, I booked my call";
export const CONFIRM_TEXT_MARKER = "Confirming I will be there.";

const sentenceKey = (value: unknown) => String(value ?? "").toLowerCase().replace(/\s+/gu, " ").trim();

/**
 * Is this typed message the booked page's confirm sentence? Lower case, runs
 * of spaces collapsed, true when it contains CONFIRM_TEXT_MARKER. She may
 * change everything around it (her name, the slot, a line of her own); the
 * marker alone decides.
 */
export function isConfirmSentence(text: string | null | undefined): boolean {
  const t = sentenceKey(text);
  return t.length > 0 && t.includes(sentenceKey(CONFIRM_TEXT_MARKER));
}

/**
 * The "Confirm on WhatsApp" link on /booking-confirmed (7-Dec-2026). She
 * tells the business number she will be there; her message also opens
 * WhatsApp's 24-hour reply window, so the prep can be sent to her as a plain
 * message. Plain ASCII, like the reports link. `booksPage`: her own page where
 * her other books open after the call, so that its link stands in the chat.
 */
export function confirmCallWhatsAppHref(
  name: string,
  date: string,
  time: string,
  configured?: string | null,
  booksPage = "",
): string {
  const n = asciiPrefill(name);
  const d = asciiPrefill(date);
  const t = asciiPrefill(time);
  const when = `${d ? ` for ${d}` : ""}${t ? ` at ${t}` : ""}`;
  const text = `${CONFIRM_TEXT_OPENING}${when}. ${CONFIRM_TEXT_MARKER}${n ? ` - ${n}` : ""}${booksPage ? `\nMy books after the call: ${booksPage}` : ""}`;
  return `https://wa.me/${businessWhatsAppNumber(configured)}?text=${encodeURIComponent(text)}`;
}

/**
 * "Send them the invite" on /booking-confirmed: a message SHE sends to whoever
 * decides with her. No number in the link, so WhatsApp opens her own contact
 * list; nobody's number is asked for or stored. The words carry the date and
 * the time only: no price, and nothing about her health or what the call is
 * about, because someone else reads them. Plain ASCII, like the links above.
 */
export function partnerInviteHref(date: string, time: string): string {
  const text =
    `I have a video call on ${asciiPrefill(date)} at ${asciiPrefill(time)} IST, on Google Meet. ` +
    "Can you join me? 15 minutes at the end is enough. I will send you the link.";
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/**
 * "Send it on WhatsApp" on the score screen: a message SHE sends to whoever
 * decides with her at home. No number in the link, so WhatsApp opens her own
 * contact list. The words say the coaching and, since 28-Dec-2026 (owner), the
 * amount she chose in the quiz; nothing about her health, because someone else
 * reads them. `range` is her budget answer: one of BUDGET_RANGES is said word
 * for word, and with anything else (none, an older answer, "Not right now")
 * that sentence is left out. The range holds the one character outside ASCII,
 * ₹, which goes into the link as %E2%82%B9; wa.me passes it on unchanged.
 */
export function homeTalkHref(range?: string | null): string {
  const amount = range && BUDGET_RANGES.includes(range) ? `I can invest ${range}. ` : "";
  const text =
    `I am thinking of 3 months of coaching with Swapnil. ${amount}` +
    "It can be paid in 2 parts. Can we talk about it today?";
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
