/**
 * POST /api/leads: retired 30-Nov-2026. Answers 410 Gone and touches nothing.
 *
 * This was the Rs 299 BookingFlow's partial-lead appender. Its only caller was
 * retired in #216 (retired/2026-11/app/book/components/BookingFlow.tsx), yet
 * the route stayed public with no auth and no bot check. Anyone could append a
 * row to the Leads sheet, and because columns A-D (timestamp, lead id, name,
 * phone) line up with what the free-booking nudge reads, that junk row earned
 * a WhatsApp from the business account 20 hours later. It wrote with
 * USER_ENTERED (a value starting "=" became a live formula), put Thyroid
 * Duration under the live "Payment Date" header in column R, and logged the
 * name it was sent to the worker logs.
 *
 * The original handler is kept in retired/2026-11/app/api/leads/route.ts.
 * GET /api/leads/[leadId] is a different, live route and is not affected.
 */
export function POST() {
  return new Response(null, { status: 410 });
}
