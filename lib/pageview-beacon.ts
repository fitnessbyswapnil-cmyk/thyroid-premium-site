/**
 * lib/pageview-beacon.ts: the browser half of PageView's server leg.
 *
 * WHY
 * The browser pixel PageView is web GTM tag 75 "Meta Ads PageView" (trigger
 * Initialization, once per full page load). Its Event ID is GTM variable 167
 * "JS - Persistent PageView ID", verbatim:
 *
 *   function() {
 *     if (!window._pageViewId) {
 *       window._pageViewId = 'pv_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
 *     }
 *     return window._pageViewId;
 *   }
 *
 * Since Stape was cancelled (28-Nov-2026) nothing in the site or GTM sent a
 * server PageView: /api/events relayed one, and nothing called it. A visitor
 * whose browser drops the pixel (ad blocker, ITP, a locked-down in-app webview)
 * was not seen by Meta at all, and PageView's match quality had only what the
 * pixel carries.
 *
 * TWO LEGS, ONE ID (a full page load)
 * The variable REUSES window._pageViewId when it is already set. So the head
 * snippet below sets it, in exactly that format, and posts the same value to
 * /api/events. It is a plain inline <script> in the root layout's <head>, which
 * runs while the HTML is still being parsed; GTM is next/script
 * `afterInteractive`, which only runs after hydration. The order is structural,
 * not a race. Browser pixel and server event share event_name + event_id, so
 * Meta keeps one. (Meta's own "Conversions API with Meta" mirror copies the
 * pixel event with that same id, as it already does for Lead, where browser,
 * mirror and the worker's server Lead were counted once on 2-Dec-2026.)
 *
 * A CLIENT-SIDE ROUTE CHANGE: SERVER ONLY, FRESH ID
 * Tag 75 fires once per document and the pixel has disablePushState on, so a
 * route change sends no browser PageView, and Meta's mirror (which copies pixel
 * events) has nothing to copy. RouteTracker therefore sends one server PageView
 * per route change with a FRESH pv_ id. There is nothing for it to pair with,
 * so a fresh id cannot double count. It must never overwrite
 * window._pageViewId: if GTM is slow and initialises after a quick route
 * change, tag 75 would otherwise pick up the route change's id and the landing
 * PageView's two legs would stop pairing.
 *
 * GUARDS
 *  - inlineHostGuard() (head) and RouteTracker's own checks: nothing off the
 *    production host or on an untracked page (/admin, /crm, /inbox,
 *    /premium-plans). The head snippet then mints no id either. /api/events
 *    refuses those pages again on the server.
 *  - window.__pvServerLeg: one landing beacon per document, even if the
 *    snippet were included twice.
 *  - document.prerendering: a speculatively rendered page waits for
 *    activation before it counts as a view. The id is set at once anyway.
 *  - NEXT_PUBLIC_DIRECT_PIXEL: when on, the direct pixel's PageView uses
 *    page_view_ ids and GTM tag 75 is paused (docs/tracking-cutover-plan §4-B),
 *    so a pv_ server leg could pair with nothing and would double count. Both
 *    halves stand down under the flag (PageViewServerLeg.tsx, RouteTracker).
 *  - The owner's own devices: a browser that holds the owner-device marker
 *    (OWNER_DEVICE_MARKER) or the dashboard key (ADMIN_KEY_STORE) says
 *    owner_device: true, and /api/events routes it the way every server sender
 *    routes the owner (lib/meta-test-code): Test Events under the code saved
 *    on the desk, or not sent. Only PRESENCE is read; neither value leaves the
 *    device.
 *
 * WHAT IS SENT
 * { event_name: "PageView", event_id, source_url, owner_device? }. Nothing
 * else: PageView is anonymous (app/lib/analytics.ts sends her email and phone
 * on the four conversion pushes only). fbp, fbc and the visitor id are the
 * request's own first-party cookies (_fbp, _fbc, _visitor_id, set by
 * middleware.ts), which travel with a same-origin beacon; the server adds IP
 * and user agent. /api/events strips the query string to fbclid and utm_*
 * before Meta sees the URL (/booking-confirmed carries her name until its first
 * render scrubs it, and the head beacon fires before that).
 *
 * TRANSPORT
 * navigator.sendBeacon survives the tab closing at once, which is the point for
 * a visitor who bounces. A string body goes as text/plain, which needs no
 * preflight; /api/events parses JSON whatever the content type. If sendBeacon
 * is missing or refuses, a keepalive fetch does the same job.
 *
 * The head snippet is a plain ES5 string, not a serialised function, so what
 * lib/pageview-beacon.test.ts runs is byte for byte what ships in the HTML, and
 * no compiler transform can slip a helper reference into it.
 *
 * Imports only tracking-host.ts (which imports nothing), with an explicit .ts
 * extension, so `node --test` can load it.
 */
import { inlineHostGuard } from "./tracking-host.ts";

/** Where both halves post. The route enforces the production host on both ends. */
export const PAGEVIEW_BEACON_PATH = "/api/events";

/**
 * The dashboard key's storage name. Must equal ADMIN_KEY_STORE in
 * app/admin/adminKey.ts (lib/pageview-beacon.test.ts keeps them equal); not
 * imported, so this module stays loadable by the test runner and the admin
 * module stays out of the public bundle.
 */
export const ADMIN_KEY_STORE = "admin_dash_key";

/**
 * "This browser is one of the owner's own." Not a secret and not a key: the
 * value is always "1", and all it can do is take this browser's own test
 * clicks OUT of the real counts (isOwnerDevice below, ownerDevice() in
 * app/lib/analytics.ts). It is set when the dashboard key is saved, when a
 * desk screen loads its data, and when /api/quiz-lead answers that the
 * submission was the owner's own test (lib/quiz-lead-answer.ts). Log out does
 * not clear it: the device is still his.
 */
export const OWNER_DEVICE_MARKER = "owner_device";

/** The GTM variable's own expression, kept as one literal so it is visibly the same. */
const GTM_PAGEVIEW_ID_EXPRESSION = "'pv_'+Date.now()+'_'+Math.random().toString(36).substr(2,9)";

/** The body both halves post. */
export type PageViewBody = {
  event_name: "PageView";
  event_id: string;
  source_url: string;
  owner_device?: true;
};

export function pageViewBody(eventId: string, sourceUrl: string, ownerDevice: boolean): PageViewBody {
  const body: PageViewBody = { event_name: "PageView", event_id: eventId, source_url: sourceUrl };
  if (ownerDevice) body.owner_device = true;
  return body;
}

/**
 * A pv_ id in the GTM variable's format: "pv_" + Date.now() + "_" + up to nine
 * base-36 characters. slice(2, 11) is substr(2, 9) without the deprecated call.
 */
export function mintPageViewId(now: number = Date.now(), random: () => number = Math.random): string {
  return "pv_" + now + "_" + random().toString(36).slice(2, 11);
}

/** What the route-change half needs from the page. `window` satisfies it. */
export type BeaconWindow = {
  location: { href: string };
  navigator?: { sendBeacon?: (url: string, data: string) => boolean };
  fetch?: (
    url: string,
    init: {
      method: "POST";
      body: string;
      keepalive: true;
      credentials: "same-origin";
      headers: Record<string, string>;
    },
  ) => Promise<unknown>;
  localStorage?: Pick<Storage, "getItem">;
  sessionStorage?: Pick<Storage, "getItem">;
};

/**
 * True when this browser holds the owner-device marker or the dashboard key,
 * i.e. it is one of the owner's own devices. Presence only. Each store is read
 * inside its own try: merely touching localStorage throws when site data is
 * blocked.
 */
export function isOwnerDevice(w: Pick<BeaconWindow, "localStorage" | "sessionStorage">): boolean {
  for (const store of ["localStorage", "sessionStorage"] as const) {
    try {
      const s = w[store];
      if (s?.getItem(OWNER_DEVICE_MARKER) || s?.getItem(ADMIN_KEY_STORE)) return true;
    } catch {
      /* blocked storage: not a signal either way */
    }
  }
  return false;
}

/**
 * Writes the owner-device marker. localStorage is the one that lasts;
 * sessionStorage is written too, for a browser where localStorage throws.
 * Never throws, and never removes anything.
 */
export function markOwnerDevice(w: {
  localStorage?: Pick<Storage, "setItem">;
  sessionStorage?: Pick<Storage, "setItem">;
}): void {
  for (const store of ["localStorage", "sessionStorage"] as const) {
    try {
      w[store]?.setItem(OWNER_DEVICE_MARKER, "1");
    } catch {
      /* blocked storage: nothing to remember it in */
    }
  }
}

/** What /api/events takes: a PageViewBody, or a quiz start (lib/quiz-start.ts). */
type EventBody = Omit<PageViewBody, "event_name"> & { event_name: "PageView" | "QuizStart" };

/**
 * Posts one body: sendBeacon, else a keepalive fetch. Never throws.
 * Called as methods of `w` (w.navigator.sendBeacon, w.fetch), so passing
 * `window` keeps the `this` both need.
 */
export function postPageView(body: EventBody, w: Pick<BeaconWindow, "navigator" | "fetch">): "beacon" | "fetch" | "none" {
  const json = JSON.stringify(body);
  try {
    if (w.navigator?.sendBeacon?.(PAGEVIEW_BEACON_PATH, json)) return "beacon";
  } catch {
    /* refused or missing: fall through to fetch */
  }
  try {
    if (typeof w.fetch === "function") {
      w
        .fetch(PAGEVIEW_BEACON_PATH, {
          method: "POST",
          body: json,
          keepalive: true,
          credentials: "same-origin",
          headers: { "Content-Type": "text/plain;charset=UTF-8" },
        })
        .catch(() => {});
      return "fetch";
    }
  } catch {
    /* tracking must never break the page */
  }
  return "none";
}

/**
 * Which PageView one RouteTracker run is. The first run of a document is the
 * landing, whose server leg the head snippet already sent with the pixel's id;
 * every later run is a client-side route change. Counted before RouteTracker's
 * host and operator-page checks, so a document that lands on /admin and then
 * moves to a public page still treats that move as a route change.
 */
export function serverLegForRoute(state: { landingSeen?: boolean }): "landing" | "route_change" {
  if (!state.landingSeen) {
    state.landingSeen = true;
    return "landing";
  }
  return "route_change";
}

/**
 * The server-only PageView for a client-side route change: a fresh pv_ id,
 * never written to window._pageViewId. Returns what was posted, or null.
 */
export function sendRouteChangePageView(
  w: BeaconWindow,
  now: number = Date.now(),
  random: () => number = Math.random,
): PageViewBody | null {
  try {
    const body = pageViewBody(mintPageViewId(now, random), w.location.href, isOwnerDevice(w));
    postPageView(body, w);
    return body;
  } catch {
    return null;
  }
}

// The head snippet. ES5 on purpose: it runs before any polyfill, in whatever
// webview the ad opened. Same body, same transport and same owner check as the
// TypeScript above; lib/pageview-beacon.test.ts runs both and compares.
const PATH = JSON.stringify(PAGEVIEW_BEACON_PATH);
const KEY = JSON.stringify(ADMIN_KEY_STORE);
const MARK = JSON.stringify(OWNER_DEVICE_MARKER);
const HEAD_BODY =
  "var w=window,d=document,n=navigator;" +
  "if(w.__pvServerLeg)return;" +
  "var id=w._pageViewId;" +
  `if(typeof id!=='string'||!id){id=${GTM_PAGEVIEW_ID_EXPRESSION};w._pageViewId=id;}` +
  "w.__pvServerLeg=id;" +
  "var od=false;" +
  `try{var ls=w.localStorage;od=!!(ls&&(ls.getItem(${MARK})||ls.getItem(${KEY})));}catch(e){}` +
  `if(!od){try{var ss=w.sessionStorage;od=!!(ss&&(ss.getItem(${MARK})||ss.getItem(${KEY})));}catch(e){}}` +
  "var send=function(){" +
  "var b={event_name:'PageView',event_id:id,source_url:location.href};" +
  "if(od)b.owner_device=true;" +
  "var body=JSON.stringify(b),ok=false;" +
  `try{ok=!!(n.sendBeacon&&n.sendBeacon(${PATH},body));}catch(e){}` +
  "if(!ok&&typeof fetch==='function'){" +
  `try{fetch(${PATH},{method:'POST',body:body,keepalive:true,credentials:'same-origin',headers:{'Content-Type':'text/plain;charset=UTF-8'}})['catch'](function(){});}catch(e){}` +
  "}" +
  "};" +
  "if(d.prerendering&&d.addEventListener){d.addEventListener('prerenderingchange',send,{once:true});}else{send();}";

/**
 * The inline <head> script: host and untracked-page guard, then the landing id
 * (shared with GTM tag 75) and its one server beacon.
 */
export function pageViewServerLegSnippet(): string {
  return `(function(){${inlineHostGuard()}try{${HEAD_BODY}}catch(e){}})();`;
}
