/**
 * /api/booking — a no-op that answers 200.
 *
 * It used to do two things, and both were wrong:
 *
 *  - It APPENDED a second Leads row per booking, built as a 28-cell positional
 *    array whose tail no longer matched the header: the quiz answers landed in
 *    L..R, step2_5.sessionGoal in S "Booking Status", the booking status,
 *    lead id and UTMs in V..AB. Only B..E and, by coincidence, T/U lined up.
 *  - It sent booking_confirmed_free_v2 (or the partner template) from after()
 *    to whatever phone the POST body named. The route had no auth and no Cal
 *    uid, so anyone could make the business number message any phone, and a
 *    double submit confirmed twice.
 *
 * Both jobs now belong to /api/cal-webhook (lib/booking-state.ts): it writes
 * Booking Status and Session Date on HER existing row, and sends the
 * confirmation once per Cal.com booking uid, behind the webhook's signature.
 *
 * The route stays, answering 200, so the keepalive POST that /session-booked
 * still fires on bookingSuccessful is harmless rather than a 404 in the logs.
 * Rows it appended in the past stay in the Leads tab untouched.
 */
import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json({ ok: true });
}
