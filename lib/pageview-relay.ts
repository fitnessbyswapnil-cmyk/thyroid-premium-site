/**
 * lib/pageview-relay.ts: what POST /api/events will relay to Meta, and from whom.
 *
 * /api/events is a public browser-to-CAPI relay. Until 30-Nov-2026 it accepted
 * eleven event names (Lead and InitiateCheckout among them) and took
 * event_id, custom_data and user_data (email, phone, name, city, external_id)
 * straight from the request body, hashed them and sent them to the live
 * dataset as website events. Its host and Origin checks were headers a script
 * can set, and Origin was skipped when absent. Two harms followed:
 *
 *  1. Anyone could put a Lead carrying any phone number into the dataset.
 *  2. The D1 ledger dedups by event_id alone. A caller could send a PageView
 *     under the id of a real server event (schedule_<calUid>,
 *     Purchase_<orderId>) and the real send would then be skipped as a
 *     "duplicate".
 *
 * Nothing live called it (the last caller, ScheduleClient's no-lead-id Lead
 * leg, could not run on /decode). The one use intended-flow D2 names is the
 * server leg of the browser PageView, sharing the pixel's pv_<ms>_<rand> id.
 * So it now relays exactly that:
 *
 *  - PageView only.
 *  - event_id must be a pv_ id, which no server sender uses, so no other
 *    sender's ledger row can be claimed.
 *  - Match keys come only from the request itself (cookies, IP, user agent);
 *    the route never reads user_data or custom_data from the body.
 *  - Origin must be present and be the production site, and Sec-Fetch-Site,
 *    when the browser sends it, must be same-origin. (Not required, so an
 *    older Safari that omits it still counts.)
 *
 * Since 3-Dec-2026 the site calls it (lib/pageview-beacon.ts): once per full
 * page load with the pixel's own id, and once per client-side route change
 * with a fresh pv_ id. Two things follow from that:
 *
 *  - The URL Meta receives keeps only fbclid and utm_* (redactSourceUrl, the
 *    same rule the ledger applies). The landing beacon fires while the HTML is
 *    still parsing, before /booking-confirmed scrubs her name out of its query
 *    string, and /decode/quiz carries ?leadId=.
 *  - owner_device: the one field read from the body besides the event itself,
 *    and only as the literal `true`. It says the browser holds the dashboard
 *    key, so the route can send the owner's own PageView the way every server
 *    sender sends his (lib/meta-test-code: Test Events, or not at all). It is
 *    not verified and need not be: it can only move that one request out of
 *    the real counts, never put anything into them.
 *
 * QuizStart is relayed too, as the server copy of GTM tag 210's browser event.
 * It goes through every check above, and its id must be a qs_ id, as
 * PageView's must be a pv_ id. Neither prefix is used by another server
 * sender. Whether a QuizStart is then sent is the switch quiz_start_server
 * (lib/automation-flags), read by the route.
 *
 * Imports tracking-host.ts, ledger.ts (type-only imports) and quiz-start.ts,
 * with explicit .ts extensions, so `node --test` can load it.
 */
import { redactSourceUrl } from "./ledger.ts";
import { QUIZ_START_EVENT_ID } from "./quiz-start.ts";
import { isTrackingHost, isTrackingUrl, isUntrackedPath, PRODUCTION_HOST } from "./tracking-host.ts";

/** GTM's PageView id: "pv_" + Date.now() + "_" + a short base-36 random. */
export const PAGEVIEW_EVENT_ID = /^pv_\d{10,13}_[a-z0-9]{4,12}$/;

export type RelayedEvent = "PageView" | "QuizStart";

/** Each event the relay takes, with the only id form it takes for it. */
const RELAYED_EVENTS: Readonly<Record<RelayedEvent, RegExp>> = {
  PageView: PAGEVIEW_EVENT_ID,
  QuizStart: QUIZ_START_EVENT_ID,
};
const isRelayed = (name: string): name is RelayedEvent => Object.hasOwn(RELAYED_EVENTS, name);

export type RelayRequest = {
  eventName: unknown;
  eventId: unknown;
  sourceUrl: unknown;
  /** The body's owner_device. Only the literal `true` counts. */
  ownerDevice?: unknown;
  host: string | null;
  origin: string | null;
  secFetchSite: string | null;
};

export type RelayVerdict =
  | { ok: true; eventName: RelayedEvent; eventId: string; sourceUrl: string; ownerDevice: boolean }
  | { ok: false; status: 400 | 403 | 409; error: string; reason: string };

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function checkPageViewRelay(req: RelayRequest): RelayVerdict {
  const eventName = text(req.eventName);
  if (eventName === "Schedule") {
    // Kept as its own loggable answer: /api/cal-webhook is the only server
    // Schedule sender (schedule_<uid>), and a legacy caller relaying Schedule
    // here should show up in the logs rather than blend into "Invalid event".
    return {
      ok: false,
      status: 409,
      error: "Schedule is sent server-side only by /api/cal-webhook (event_id schedule_<uid>)",
      reason: "Schedule relay rejected",
    };
  }
  if (!isRelayed(eventName)) {
    return { ok: false, status: 400, error: "Invalid event", reason: `event ${eventName || "(none)"} is not relayed` };
  }

  const eventId = text(req.eventId);
  if (!RELAYED_EVENTS[eventName].test(eventId)) {
    return { ok: false, status: 400, error: "Invalid event_id", reason: `event_id is not a ${eventName} id` };
  }
  const sourceUrl = text(req.sourceUrl);
  if (!sourceUrl) {
    return { ok: false, status: 400, error: "Missing source_url", reason: "no source_url" };
  }

  if (!isTrackingHost(req.host)) {
    return { ok: false, status: 403, error: "Forbidden host", reason: `request host ${req.host ?? "(none)"} is not ${PRODUCTION_HOST}` };
  }
  if (!req.origin || !isTrackingUrl(req.origin)) {
    return { ok: false, status: 403, error: "Forbidden host", reason: `origin ${req.origin ?? "(none)"} is not ${PRODUCTION_HOST}` };
  }
  const site = text(req.secFetchSite).toLowerCase();
  if (site && site !== "same-origin") {
    return { ok: false, status: 403, error: "Forbidden host", reason: `sec-fetch-site ${site} is not same-origin` };
  }
  if (!isTrackingUrl(sourceUrl)) {
    return { ok: false, status: 403, error: "Forbidden host", reason: `source_url is not on ${PRODUCTION_HOST}` };
  }
  // An operator page (/admin, /crm, /inbox) is never a site visit, and nothing
  // measures the plans page (/premium-plans). The browser
  // snippets already skip them (lib/tracking-host inlineHostGuard); this keeps
  // the public relay from being the one way such a PageView could still reach
  // Meta. isTrackingUrl above guarantees the URL parses.
  const { pathname } = new URL(sourceUrl);
  if (isUntrackedPath(pathname)) {
    return { ok: false, status: 403, error: "Forbidden page", reason: "source_url is a page nothing measures" };
  }

  return { ok: true, eventName, eventId, sourceUrl: redactSourceUrl(sourceUrl), ownerDevice: req.ownerDevice === true };
}
