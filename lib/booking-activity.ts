/**
 * lib/booking-activity.ts — PURE. The count behind the homepage's "booked this
 * week" line (app/api/booking-activity).
 *
 * A booking counts when it is still going to happen AND it belongs to a real
 * woman. The coach's own test bookings and placeholder data are left out by
 * the one test rule every desk number uses (lib/metrics isTestIdentity), so
 * the public number can never be made of tests (BK-02).
 *
 * Each row is read with the parser the WhatsApp reply flows use for Cal.com v2
 * rows (lib/precall-story normaliseUpcoming): attendee first, booking fields
 * second, every phone the booker gave.
 *
 * Fails closed, like the route: anything that is not a list of bookings we can
 * read, or a live booking with nobody on it to judge, answers null, and the
 * route turns null into 0. A wrong number here is worse than none.
 */
import { normaliseUpcoming, type RawCalBooking } from "./precall-story.ts";
import { isTestIdentity } from "./metrics.ts";

/** Cancelled and rejected bookings are not social proof. */
const NOT_HAPPENING = new Set(["cancelled", "rejected"]);

export function countRealBookings(rows: unknown): number | null {
  if (!Array.isArray(rows)) return null;
  let count = 0;
  for (const raw of rows) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const b = normaliseUpcoming(raw as RawCalBooking);
    if (!b) return null;
    if (NOT_HAPPENING.has(b.status)) continue;
    // Nobody to judge: we cannot say this is a real woman.
    if (!b.name && !b.email && b.phones.length === 0) return null;
    const who = { name: b.name, email: b.email };
    const isTest = b.phones.length > 0 ? b.phones.some((phone) => isTestIdentity({ ...who, phone })) : isTestIdentity(who);
    if (!isTest) count++;
  }
  return count;
}
