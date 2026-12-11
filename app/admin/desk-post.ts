/**
 * app/admin/desk-post.ts — PURE (no React), safe to import from a client
 * component and from a test.
 *
 * The desk's one POST, and the body of a call outcome. JourneyCard's "Did she
 * join?" and Aaj's Joined / No-show both send through these two, so the two
 * screens cannot tell /api/admin/call-outcome different things. A joined call
 * is what sends CallHeld to Meta from that route (lib/call-held).
 */
import type { ScorecardKey } from "../../lib/scorecard.ts";

/** POST a JSON body with the admin key in its header (never in the address). */
export function deskPost(adminKey: string, url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-admin-key": adminKey },
    body: JSON.stringify(body),
  });
}

/** What a call outcome needs from her card. */
export type OutcomeCall = { bookingUid: string; callAt: string; name: string; email: string; phone: string };

/**
 * The body /api/admin/call-outcome takes. Only a call she joined carries the
 * checks he ticked (none ticked is `{}`) and, when one was named, the price.
 */
export function callOutcomeBody(
  call: OutcomeCall,
  attended: boolean,
  o: { checks?: Partial<Record<ScorecardKey, boolean>>; pricePitched?: number } = {},
) {
  return {
    bookingUid: call.bookingUid, attended, occurredAt: call.callAt,
    name: call.name, email: call.email, phone: call.phone,
    ...(attended ? { checks: o.checks ?? {} } : {}),
    ...(attended && (o.pricePitched ?? 0) > 0 ? { pricePitched: o.pricePitched } : {}),
  };
}
