/**
 * When a new ideal-client booking still belongs in Today's "reach her now"
 * band. No imports: the admin screen (a client component) reads it, and
 * lib/ideal-client-stamp, which pulls in the Sheets helpers, must stay out of
 * the browser bundle.
 */

/** How long a new ideal booking stays in the "reach her now" band on Today. */
export const IDEAL_FRESH_HOURS = 48;

/** Marked within `hours` of `now` (a minute of clock skew tolerated). */
export function isFreshIdeal(atIso: string | null | undefined, now: number, hours = IDEAL_FRESH_HOURS): boolean {
  const t = Date.parse(String(atIso ?? ""));
  return Number.isFinite(t) && t <= now + 60_000 && now - t <= hours * 3_600_000;
}
