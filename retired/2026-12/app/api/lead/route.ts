/**
 * POST /api/lead: retired 30-Nov-2026. Answers 410 Gone and touches nothing.
 *
 * This was the lead writer for the old /book QualifyingFlow. Its only caller
 * was retired in #216 (the code now sits in retired/2026-11/app/book/), yet the
 * route stayed public with no auth and no bot check. Anyone could POST any
 * name and number and it would upsert a Leads row with Status lead_captured and
 * a blank Bot Check cell. The free-booking nudge treats a blank Bot Check as
 * verified, so 20 hours later a stranger's number got a WhatsApp from the
 * business account. It also wrote with USER_ENTERED, so a value starting "="
 * landed in the sheet as a formula, and it upserted by email, so a stranger
 * could overwrite a real woman's row by sending her email.
 *
 * The original handler is kept in retired/2026-11/app/api/lead/route.ts.
 * lib/lead-sheet.ts stays: lib/leads-header.test.ts still covers it.
 * The live lead writer is /api/quiz-lead, which has the Turnstile check.
 */
export function POST() {
  return new Response(null, { status: 410 });
}
