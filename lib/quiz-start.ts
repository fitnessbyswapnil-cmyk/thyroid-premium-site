/**
 * lib/quiz-start.ts: the browser half of QuizStart's server copy.
 *
 * QuizStart is web GTM tag 210, fired by the `decode_quiz_start` push in
 * app/decode/DecodeQuiz.tsx. Each start mints one id here. The push carries it
 * as quiz_start_event_id, for the tag's Event ID, and the same id is posted to
 * /api/events, so Meta keeps one of the two.
 *
 * The server sends nothing to Meta while the switch quiz_start_server is off.
 * Turn it on only after tag 210 sends the id: without the id, the browser event
 * and the server event have nothing in common and count as two.
 *
 * NEXT_PUBLIC_DIRECT_PIXEL does not matter here. PageView's server leg stands
 * down under it because the two legs then use different ids. QuizStart's browser
 * leg stays tag 210 either way, and both legs carry the id minted here.
 *
 * WHAT IS SENT: { event_name, event_id, source_url, owner_device? }. No answer,
 * no score, nothing about her. The address keeps only fbclid and utm_*, because
 * /decode/quiz can be opened with her first answer in it (?stuck=).
 *
 * Same transport and same owner check as lib/pageview-beacon.ts. Explicit .ts
 * extensions, so `node --test` can load it.
 */
import { isOwnerDevice, postPageView, type BeaconWindow } from "./pageview-beacon.ts";
import { isTrackingHost, isUntrackedPath } from "./tracking-host.ts";

/** "qs_" + Date.now() + "_" + a short base-36 random. */
export const QUIZ_START_EVENT_ID = /^qs_\d{10,13}_[a-z0-9]{4,12}$/;

/**
 * A new id for one quiz start. Always matches QUIZ_START_EVENT_ID: the random
 * part is filled up to nine characters (0.5 is only "i" in base 36), and a
 * device clock far off still gives 10 to 13 digits.
 */
export function mintQuizStartId(now: number = Date.now(), random: () => number = Math.random): string {
  const ms = Math.min(Math.max(Math.trunc(now) || 0, 0), 9_999_999_999_999);
  return `qs_${String(ms).padStart(10, "0")}_${random().toString(36).slice(2, 11).padEnd(9, "0")}`;
}

/** The body /api/events takes for a quiz start. */
export type QuizStartBody = {
  event_name: "QuizStart";
  event_id: string;
  source_url: string;
  owner_device?: true;
};

/** The address with only fbclid and utm_* left: redactSourceUrl's rule (lib/ledger.ts). */
function adParamsOnly(url: string): string {
  try {
    const u = new URL(url);
    const kept = new URLSearchParams();
    for (const [key, value] of u.searchParams) if (/^(fbclid|utm_[a-z_]+)$/i.test(key)) kept.append(key, value);
    u.search = kept.toString();
    u.hash = "";
    return u.toString();
  } catch {
    return url.split(/[?#]/)[0];
  }
}

export function quizStartBody(eventId: string, sourceUrl: string, ownerDevice: boolean): QuizStartBody {
  const body: QuizStartBody = { event_name: "QuizStart", event_id: eventId, source_url: adParamsOnly(sourceUrl) };
  if (ownerDevice) body.owner_device = true;
  return body;
}

/** What sendQuizStart needs from the page. `window` satisfies it. */
export type QuizStartWindow = Omit<BeaconWindow, "location"> & {
  location: { href: string; hostname: string; pathname: string };
};

/**
 * Posts one quiz start, on the production host and on a tracked page only.
 * Returns what was posted, or null. Never throws and never waits.
 */
export function sendQuizStart(eventId: string, w: QuizStartWindow): QuizStartBody | null {
  try {
    if (!isTrackingHost(w.location.hostname) || isUntrackedPath(w.location.pathname)) return null;
    const body = quizStartBody(eventId, w.location.href, isOwnerDevice(w));
    return postPageView(body, w) === "none" ? null : body;
  } catch {
    return null;
  }
}
