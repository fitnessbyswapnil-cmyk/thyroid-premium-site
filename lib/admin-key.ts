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

/**
 * The second desk key: DUET_DESK_KEY, for Claude Duet working the desk in its
 * own browser. It opens only the routes in DUET_ROUTES; every other desk route
 * and every cron route refuses it exactly as it refuses a wrong key.
 *
 * A Duet key shorter than DUET_KEY_MIN_LENGTH, or equal to ADMIN_DASH_KEY,
 * opens nothing: the owner key is always checked first and keeps every power.
 */
export const DUET_KEY_MIN_LENGTH = 24;

/** "METHOD /path" for each desk route the Duet key may call. */
export const DUET_ROUTES: ReadonlySet<string> = new Set([
  "GET /api/admin/today",
  "GET /api/admin/messages",
  "POST /api/admin/messages",
  "POST /api/admin/send-template",
  "POST /api/admin/waiting-nudge",
  "POST /api/admin/thank-you",
  "POST /api/admin/journey-mark",
]);

/** Journey marks the Duet key may record: Done, Skip, and the steps its own sends stand for. */
export const DUET_MARK_KINDS: ReadonlySet<string> = new Set([
  "desk_done",
  "desk_skip",
  "followup_1",
  "followup_2",
  "followup_3",
  "thank_you_sent",
]);

export type DeskKeyRole = "owner" | "duet" | null;

/** Which key a request carried: the owner's, Duet's, or neither. */
export function deskKeyRole(
  given: string | null | undefined,
  ownerKey: string | null | undefined,
  duetKey: string | null | undefined,
): DeskKeyRole {
  if (adminKeyMatches(given, ownerKey)) return "owner";
  const duet = String(duetKey ?? "");
  if (duet.length < DUET_KEY_MIN_LENGTH || duet === String(ownerKey ?? "")) return null;
  return adminKeyMatches(given, duet) ? "duet" : null;
}

/** True when the Duet key may call this method on this path. */
export function duetMayUse(method: string, pathname: string): boolean {
  const path = String(pathname ?? "").replace(/\/+$/, "");
  return DUET_ROUTES.has(`${String(method ?? "").toUpperCase()} ${path}`);
}
