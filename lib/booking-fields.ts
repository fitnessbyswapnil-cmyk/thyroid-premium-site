/**
 * lib/booking-fields.ts: which details the booking card still has to ask for
 * (QZ-06).
 *
 * The card (app/schedule/ScheduleClient.tsx) opens straight after the quiz
 * gate, where she has just typed her name and WhatsApp number. Asking for
 * them a second time, thirty seconds later, reads as "you were not
 * listening". So the card asks only for what is still missing.
 *
 * The rule:
 *   - name:  asked only when this device does not hold it.
 *   - phone: asked only when this device does not hold it AND she has no lead
 *            yet. A woman who comes back on her link has a lead, and her row
 *            already holds her number; the link is never allowed to fetch it
 *            (/api/leads/[leadId] gives her first name and nothing else), and
 *            she is not made to type it again.
 *   - email: always. The gate does not ask for it, and Cal.com needs it for
 *            the calendar invite.
 *
 * Pure, and imports nothing, so the card can read it without pulling server
 * code into the browser bundle.
 */

export type BookingField = "name" | "phone" | "email";

/** Every field the card can ask for, in the order they are listed. */
export const BOOKING_FIELDS: readonly BookingField[] = ["name", "phone", "email"];

export function bookingFieldsToAsk(known: {
  /** Her name is already on this device (the gate, or her link's first name). */
  hasName: boolean;
  /** A usable WhatsApp number is already on this device (typed at the gate). */
  hasPhone: boolean;
  /** She already has a lead: the gate minted one, or her link carries one. */
  hasLeadId: boolean;
}): BookingField[] {
  const skip = new Set<BookingField>();
  if (known.hasName) skip.add("name");
  if (known.hasPhone || known.hasLeadId) skip.add("phone");
  return BOOKING_FIELDS.filter((field) => !skip.has(field));
}
