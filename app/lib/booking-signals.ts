/**
 * The first-party ad signals that go with a booking, so the booking webhook's
 * Schedule can carry them: the click id, the browser id, the visitor id and the
 * five UTM values she landed with. Read in the browser, by the calendar page
 * and by the booking card. A browser that refuses storage gives empty values.
 *
 * fbc: the cookie is the real _fbc; the cached value is rebuilt from the fbclid
 * she landed with, for the phone that blocks it. utm is read in its own try, so
 * a refused UTM read still hands over the other three. No Meta event reads utm:
 * the webhook writes it to her Leads row, into cells that are still empty.
 */
import { getFbc as getFbcCookie, getFbp, getVisitorId, getUtmParams } from "@/lib/tracking";
import { calUtmEntries, type CalUtmKey } from "@/lib/cal-metadata";
import { getFbc as getFbcCached } from "./analytics";

export type BookingSignals = { fbc: string; fbp: string; visitor_id: string; utm: Record<CalUtmKey, string> };

export function readBookingSignals(): BookingSignals {
  let utm = calUtmEntries({});
  if (typeof window === "undefined") return { fbc: "", fbp: "", visitor_id: "", utm };
  try {
    utm = calUtmEntries(getUtmParams());
  } catch { /* blocked storage: no UTM on this booking */ }
  try {
    return { fbc: getFbcCookie() || getFbcCached(), fbp: getFbp(), visitor_id: getVisitorId(), utm };
  } catch {
    return { fbc: "", fbp: "", visitor_id: "", utm };
  }
}
