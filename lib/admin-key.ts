/**
 * lib/admin-key.ts — PURE. The one comparison behind checkAdminKey
 * (app/api/admin/_lib.ts), SEC-04.
 *
 * It answers whether the key a request carried is the worker's ADMIN_DASH_KEY,
 * and it does the same amount of work whatever the two strings hold: every
 * byte position up to the longer of the two is visited, and the two lengths
 * are folded into the same result, so a key of the wrong length is refused by
 * the same path as a key with one wrong character.
 *
 * Synchronous on purpose. checkAdminKey is called at the top of every desk
 * route and by the four cron routes (for a run started by hand), and none of
 * those call sites awaits it. The work is a few dozen XORs: nothing on the
 * 10 ms request budget.
 *
 * An empty or missing ADMIN_DASH_KEY always refuses, as before: there is no
 * fallback key, and a host without the secret opens nothing.
 */
const encoder = new TextEncoder();

export function adminKeyMatches(
  given: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  if (!expected || !given) return false;
  const a = encoder.encode(given);
  const b = encoder.encode(expected);
  const longer = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  // Past the end of the shorter one, its byte counts as 0 and the loop goes on.
  for (let i = 0; i < longer; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
