/**
 * lib/booking-routing.ts: PURE. Which Cal.com event a lead books, from her band
 * (lib/lead-score-100) and the band_routing switch (lib/automation-flags).
 *
 * Switch off: everyone books the 60-minute call. On: Hot books the 60-minute
 * call, Warm and Cool the 15-minute one. A lead with no band books 60 minutes.
 *
 * Imports only TYPES: lib/automation-flags reaches the D1 binding, which must
 * never be bundled for the browser.
 */
import type { Flags } from "./automation-flags.ts";
import type { LeadBand } from "./lead-score-100.ts";

export type BookingEvent = "60min" | "15min";

export function bookingEventFor(band: LeadBand | null, flags: Pick<Flags, "band_routing">): BookingEvent {
  if (!flags.band_routing) return "60min";
  return band === "Warm" || band === "Cool" ? "15min" : "60min";
}
