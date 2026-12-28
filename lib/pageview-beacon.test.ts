/**
 * PageView's server leg, browser half (lib/pageview-beacon.ts).
 *
 * Runs the <head> snippet exactly as it ships, against a fake page, and GTM
 * variable 167 ("JS - Persistent PageView ID", tag 75's Event ID) verbatim
 * from the container export, to pin:
 *  - a full page load posts ONE PageView whose event_id is the id the browser
 *    pixel then uses, so Meta can fold the two;
 *  - nothing is posted, and no id minted, off the production host or on an
 *    operator page;
 *  - a client-side route change posts a fresh pv_ id and leaves the pixel's
 *    id alone;
 *  - the body is exactly { event_name, event_id, source_url, owner_device? },
 *    which /api/events (lib/pageview-relay) accepts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ADMIN_KEY_STORE,
  OWNER_DEVICE_MARKER,
  PAGEVIEW_BEACON_PATH,
  isOwnerDevice,
  markOwnerDevice,
  mintPageViewId,
  pageViewServerLegSnippet,
  postPageView,
  sendRouteChangePageView,
  serverLegForRoute,
  type BeaconWindow,
} from "./pageview-beacon.ts";
import { checkPageViewRelay, PAGEVIEW_EVENT_ID } from "./pageview-relay.ts";
import { PRODUCTION_HOST } from "./tracking-host.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
/** Source with comments removed, so a comment naming a call is not code. */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const ORIGIN = `https://${PRODUCTION_HOST}`;

type Sent = { via: "beacon" | "fetch"; url: string; body: Record<string, unknown>; init?: Record<string, unknown> };

type FakePage = {
  window: Record<string, unknown>;
  sent: Sent[];
  activate: () => void;
};

/** A page the snippet can run in. Every option models one real browser case. */
function fakePage(opts: {
  pathname?: string;
  hostname?: string;
  search?: string;
  beacon?: "ok" | "refuses" | "throws" | "missing";
  storage?: Record<string, string>;
  session?: Record<string, string>;
  storageThrows?: boolean;
  prerendering?: boolean;
} = {}): FakePage {
  const hostname = opts.hostname ?? PRODUCTION_HOST;
  const pathname = opts.pathname ?? "/decode";
  const location = { hostname, pathname, href: `https://${hostname}${pathname}${opts.search ?? ""}` };
  const sent: Sent[] = [];
  const store = (data: Record<string, string> | undefined) => ({ getItem: (k: string) => data?.[k] ?? null });
  const win: Record<string, unknown> = {};
  if (opts.storageThrows) {
    Object.defineProperty(win, "localStorage", { get() { throw new Error("SecurityError"); } });
    Object.defineProperty(win, "sessionStorage", { get() { throw new Error("SecurityError"); } });
  } else {
    win.localStorage = store(opts.storage);
    win.sessionStorage = store(opts.session);
  }
  const beacon = opts.beacon ?? "ok";
  const navigator: Record<string, unknown> = {};
  if (beacon !== "missing") {
    navigator.sendBeacon = (url: string, data: string) => {
      if (beacon === "throws") throw new TypeError("refused");
      if (beacon === "refuses") return false;
      sent.push({ via: "beacon", url, body: JSON.parse(data) });
      return true;
    };
  }
  const fetchFn = (url: string, init: Record<string, unknown>) => {
    sent.push({ via: "fetch", url, body: JSON.parse(String(init.body)), init });
    return Promise.resolve({});
  };
  const listeners: Array<() => void> = [];
  const document = {
    prerendering: !!opts.prerendering,
    addEventListener: (type: string, fn: () => void) => {
      if (type === "prerenderingchange") listeners.push(fn);
    },
  };
  win.location = location;
  win.navigator = navigator;
  win.fetch = fetchFn;
  win.document = document;
  return {
    window: win,
    sent,
    activate: () => {
      document.prerendering = false;
      for (const fn of listeners.splice(0)) fn();
    },
  };
}

/** Runs the shipped snippet, as the browser would, with these globals. */
function runSnippet(page: FakePage) {
  const w = page.window;
  new Function("window", "document", "navigator", "location", "fetch", pageViewServerLegSnippet())(
    w,
    w.document,
    w.navigator,
    w.location,
    w.fetch,
  );
}

/** GTM variable 167, verbatim from the container export (audit/gtm-web.json). */
function gtmPersistentPageViewId(window: Record<string, unknown>): string {
  if (!window._pageViewId) {
    window._pageViewId = "pv_" + Date.now() + "_" + Math.random().toString(36).substr(2, 9);
  }
  return window._pageViewId as string;
}

/** What /api/events would answer for this body, sent from the live page. */
const relay = (body: Record<string, unknown>) =>
  checkPageViewRelay({
    eventName: body.event_name,
    eventId: body.event_id,
    sourceUrl: body.source_url,
    ownerDevice: body.owner_device,
    host: PRODUCTION_HOST,
    origin: ORIGIN,
    secFetchSite: "same-origin",
  });

// ── A full page load ─────────────────────────────────────────────────────────

test("a full page load posts ONE PageView, and the browser pixel's id is the same one", () => {
  const page = fakePage({ pathname: "/decode" });
  runSnippet(page);
  assert.equal(page.sent.length, 1);
  const [beacon] = page.sent;
  assert.equal(beacon.via, "beacon");
  assert.equal(beacon.url, PAGEVIEW_BEACON_PATH);
  assert.deepEqual(Object.keys(beacon.body).sort(), ["event_id", "event_name", "source_url"]);
  assert.equal(beacon.body.event_name, "PageView");
  assert.equal(beacon.body.source_url, `${ORIGIN}/decode`);
  assert.match(String(beacon.body.event_id), PAGEVIEW_EVENT_ID);

  // GTM loads afterwards (next/script afterInteractive) and tag 75 reads var 167.
  assert.equal(gtmPersistentPageViewId(page.window), beacon.body.event_id, "browser and server legs share one event_id");

  const verdict = relay(beacon.body);
  assert.ok(verdict.ok, "/api/events accepts it");
  assert.equal(verdict.eventId, beacon.body.event_id);
  assert.equal(verdict.ownerDevice, false);
});

test("an id GTM already set is reused, never replaced", () => {
  const page = fakePage();
  page.window._pageViewId = "pv_1764512345678_k3j9x2abc";
  runSnippet(page);
  assert.equal(page.sent[0].body.event_id, "pv_1764512345678_k3j9x2abc");
  assert.equal(page.window._pageViewId, "pv_1764512345678_k3j9x2abc");
});

test("the snippet mints ids in GTM's own format", () => {
  for (let i = 0; i < 200; i++) {
    const page = fakePage();
    runSnippet(page);
    assert.match(String(page.window._pageViewId), /^pv_\d{13}_[0-9a-z]{1,9}$/);
    assert.match(String(page.window._pageViewId), PAGEVIEW_EVENT_ID);
  }
});

test("the snippet running twice in one document still posts once", () => {
  const page = fakePage();
  runSnippet(page);
  runSnippet(page);
  assert.equal(page.sent.length, 1);
  assert.equal(page.window.__pvServerLeg, page.window._pageViewId);
});

test("nothing is posted, and no id minted, on an operator page or off the production host", () => {
  for (const pathname of ["/admin", "/admin/today", "/crm", "/crm/x", "/inbox", "/inbox/thread"]) {
    const page = fakePage({ pathname });
    runSnippet(page);
    assert.equal(page.sent.length, 0, pathname);
    assert.equal(page.window._pageViewId, undefined, pathname);
  }
  for (const hostname of ["localhost", "thyroid-funnel.workers.dev", "thyroid-premium-site.vercel.app", "swapnilumbarkarfitness.in"]) {
    const page = fakePage({ hostname });
    runSnippet(page);
    assert.equal(page.sent.length, 0, hostname);
    assert.equal(page.window._pageViewId, undefined, hostname);
  }
  for (const pathname of ["/", "/decode/quiz", "/booking-confirmed", "/administrator", "/webinar"]) {
    const page = fakePage({ pathname });
    runSnippet(page);
    assert.equal(page.sent.length, 1, pathname);
  }
});

test("nothing is posted, and no id minted, on the plans page and its questions; a look-alike address posts", () => {
  for (const [pathname, posts] of [["/premium-plans", 0], ["/premium-plans/start/pro", 0], ["/premium-plans-old", 1]] as const) {
    const page = fakePage({ pathname });
    runSnippet(page);
    assert.equal(page.sent.length, posts, pathname);
    assert.equal(page.window._pageViewId === undefined, posts === 0, pathname);
  }
});

test("when sendBeacon is missing, refuses or throws, a keepalive fetch posts the same body", () => {
  for (const beacon of ["missing", "refuses", "throws"] as const) {
    const page = fakePage({ beacon });
    runSnippet(page);
    assert.equal(page.sent.length, 1, beacon);
    const [sent] = page.sent;
    assert.equal(sent.via, "fetch", beacon);
    assert.equal(sent.url, PAGEVIEW_BEACON_PATH);
    assert.equal(sent.init?.method, "POST");
    assert.equal(sent.init?.keepalive, true);
    assert.equal(sent.init?.credentials, "same-origin", "the _fbp/_fbc/_visitor_id cookies travel with it");
    assert.equal(sent.body.event_id, page.window._pageViewId);
  }
});

test("a prerendered page sets the id at once but posts only when it is shown", () => {
  const page = fakePage({ prerendering: true });
  runSnippet(page);
  assert.equal(page.sent.length, 0);
  assert.match(String(page.window._pageViewId), PAGEVIEW_EVENT_ID);
  page.activate();
  assert.equal(page.sent.length, 1);
  assert.equal(page.sent[0].body.event_id, page.window._pageViewId);
});

test("the query string goes to our server, and /api/events strips it before Meta", () => {
  const page = fakePage({ pathname: "/booking-confirmed", search: "?uid=u1&name=Asha%20Example&fbclid=IwAR1" });
  runSnippet(page);
  const verdict = relay(page.sent[0].body);
  assert.ok(verdict.ok);
  assert.equal(verdict.sourceUrl, `${ORIGIN}/booking-confirmed?fbclid=IwAR1`);
});

// ── The owner's own devices ──────────────────────────────────────────────────

test("a browser holding the dashboard key says owner_device, and never sends the key", () => {
  const SECRET = "not-a-real-key-0000";
  for (const where of ["storage", "session"] as const) {
    const page = fakePage({ [where]: { [ADMIN_KEY_STORE]: SECRET } });
    runSnippet(page);
    assert.equal(page.sent[0].body.owner_device, true, where);
    assert.ok(!JSON.stringify(page.sent[0].body).includes(SECRET), "the key's value never leaves the device");
    const verdict = relay(page.sent[0].body);
    assert.ok(verdict.ok && verdict.ownerDevice === true);
  }
  const blocked = fakePage({ storageThrows: true });
  runSnippet(blocked);
  assert.equal(blocked.sent.length, 1, "blocked storage still posts");
  assert.ok(!("owner_device" in blocked.sent[0].body));
});

test("ADMIN_KEY_STORE is the dashboard's own storage name", () => {
  assert.match(read("app/admin/adminKey.ts"), new RegExp(`export const ADMIN_KEY_STORE = "${ADMIN_KEY_STORE}";`));
  assert.ok(pageViewServerLegSnippet().includes(JSON.stringify(ADMIN_KEY_STORE)));
});

// ── The owner-device marker (not the key) ────────────────────────────────────

/** A storage that can be read and written, as a real browser's can. */
function box(data: Record<string, string> = {}) {
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => void (data[k] = String(v)),
  };
}

test("isOwnerDevice: the marker alone is enough, the key alone is enough, neither is a visitor", () => {
  for (const where of ["localStorage", "sessionStorage"] as const) {
    const other = where === "localStorage" ? "sessionStorage" : "localStorage";
    assert.equal(isOwnerDevice({ [where]: box({ [OWNER_DEVICE_MARKER]: "1" }), [other]: box() }), true, `marker alone, ${where}`);
    assert.equal(isOwnerDevice({ [where]: box({ [ADMIN_KEY_STORE]: "not-a-real-key-0000" }), [other]: box() }), true, `key alone, ${where}`);
  }
  assert.equal(isOwnerDevice({ localStorage: box(), sessionStorage: box() }), false, "neither");
  assert.equal(isOwnerDevice({}), false, "no storage at all");
  // Other things a visitor's browser holds are not a signal.
  assert.equal(
    isOwnerDevice({ localStorage: box({ meta_user_identity: "{}", schedule_fired_uid_test_1: "1" }), sessionStorage: box({ _fbc_cache: "fb.1.1.x" }) }),
    false,
  );
});

test("the marker is a plain flag: its name is owner_device, its value is 1, and it is not the key", () => {
  assert.equal(OWNER_DEVICE_MARKER, "owner_device");
  assert.notEqual(OWNER_DEVICE_MARKER, ADMIN_KEY_STORE);
  const local = box();
  const session = box();
  markOwnerDevice({ localStorage: local, sessionStorage: session });
  assert.deepEqual(local.data, { [OWNER_DEVICE_MARKER]: "1" });
  assert.deepEqual(session.data, { [OWNER_DEVICE_MARKER]: "1" });
  assert.equal(isOwnerDevice({ localStorage: local, sessionStorage: box() }), true);
});

test("markOwnerDevice never throws and never removes anything", () => {
  const blocked = {};
  Object.defineProperty(blocked, "localStorage", { get() { throw new Error("SecurityError"); } });
  Object.defineProperty(blocked, "sessionStorage", { get() { throw new Error("SecurityError"); } });
  assert.doesNotThrow(() => markOwnerDevice(blocked));
  assert.doesNotThrow(() => markOwnerDevice({}));
  // localStorage refuses the write (quota, private mode): sessionStorage still takes it.
  const session = box();
  markOwnerDevice({ localStorage: { setItem() { throw new Error("QuotaExceededError"); } }, sessionStorage: session });
  assert.equal(session.data[OWNER_DEVICE_MARKER], "1");
  // What was already there stays.
  const local = box({ [ADMIN_KEY_STORE]: "not-a-real-key-0000", meta_user_identity: "{}" });
  markOwnerDevice({ localStorage: local });
  assert.equal(local.data[ADMIN_KEY_STORE], "not-a-real-key-0000");
  assert.equal(local.data.meta_user_identity, "{}");
});

test("the head snippet reads the marker exactly as isOwnerDevice does", () => {
  for (const where of ["storage", "session"] as const) {
    const page = fakePage({ [where]: { [OWNER_DEVICE_MARKER]: "1" } });
    runSnippet(page);
    assert.equal(page.sent[0].body.owner_device, true, `marker alone, ${where}`);
    assert.equal(isOwnerDevice(page.window as unknown as BeaconWindow), true, where);
    assert.deepEqual(Object.keys(page.sent[0].body).sort(), ["event_id", "event_name", "owner_device", "source_url"]);
  }
  // A visitor: no marker, no key, and the body has no owner_device at all.
  const visitor = fakePage({ storage: { meta_user_identity: "{}" }, session: { _fbc_cache: "fb.1.1.x" } });
  runSnippet(visitor);
  assert.ok(!("owner_device" in visitor.sent[0].body));
  assert.equal(isOwnerDevice(visitor.window as unknown as BeaconWindow), false);
  assert.ok(pageViewServerLegSnippet().includes(JSON.stringify(OWNER_DEVICE_MARKER)));
});

test("the desk sets the marker on key save and on each screen's load, and Log out leaves it", () => {
  const keyFile = code("app/admin/adminKey.ts");
  const save = keyFile.slice(keyFile.indexOf("export function saveAdminKey"), keyFile.indexOf("export function markOwnerDevice"));
  assert.match(save, /markOwnerDevice\(\);/, "saving the key marks the device");
  const clear = keyFile.slice(keyFile.indexOf("export function clearAdminKey"));
  assert.ok(clear.length > 0);
  assert.doesNotMatch(clear, /OWNER_DEVICE_MARKER|owner_device|markOwnerDevice|writeOwnerDeviceMarker/, "Log out never touches the marker");
  assert.doesNotMatch(keyFile, /removeItem\((?!ADMIN_KEY_STORE\))/, "the only thing this file ever removes is the key");

  // /admin (Today, Pipeline and Analytics) and /inbox: each marks the device
  // once its own data has loaded. /crm is a redirect to /admin (OPS-03).
  const today = code("app/admin/Today.tsx");
  assert.match(today, /if \(!r\.ok\) throw new Error\(`HTTP \$\{r\.status\}`\);\s*markOwnerDevice\(\);/);
  const pipeline = code("app/admin/Pipeline.tsx");
  assert.match(pipeline, /if \(res\.ok\) markOwnerDevice\(\);/);
  assert.match(code("app/admin/page.tsx"), /<Pipeline dark=\{dark\} \/>/, "the Pipeline tab renders the one Pipeline");
  assert.match(read("next.config.ts"), /\{ source: "\/crm", destination: "\/admin#pipeline", permanent: false \}/, "/crm lands on that tab");
  const analytics = code("app/admin/AnalyticsDashboard.tsx");
  assert.match(analytics, /const json = await res\.json\(\);\s*markOwnerDevice\(\);/);
  const inbox = code("app/inbox/InboxClient.tsx");
  assert.match(inbox, /if \(mRes\.ok\) markOwnerDevice\(\);/);
  // A rejected key never reaches those lines: each screen returns on 401 first.
  for (const [name, src, mark] of [
    ["Pipeline", pipeline, "if (res.ok) markOwnerDevice();"],
    ["AnalyticsDashboard", analytics, "markOwnerDevice();"],
    ["InboxClient", inbox, "if (mRes.ok) markOwnerDevice();"],
  ] as const) {
    const rejected = src.indexOf("=== 401");
    assert.ok(rejected > 0 && rejected < src.indexOf(mark, rejected), `${name}: the 401 return comes before the mark`);
  }
});

// ── Client-side route changes ────────────────────────────────────────────────

test("the first RouteTracker run of a document is the landing; every later one is a route change", () => {
  const state = {};
  assert.equal(serverLegForRoute(state), "landing");
  assert.equal(serverLegForRoute(state), "route_change");
  assert.equal(serverLegForRoute(state), "route_change");
});

test("a route change posts a fresh pv_ id and leaves the pixel's id alone", () => {
  const page = fakePage({ pathname: "/decode" });
  runSnippet(page);
  const landingId = page.window._pageViewId;
  (page.window.location as { href: string }).href = `${ORIGIN}/decode/quiz`;

  const body = sendRouteChangePageView(page.window as unknown as BeaconWindow);
  assert.ok(body);
  assert.equal(page.sent.length, 2);
  const routeChange = page.sent[1];
  assert.equal(routeChange.url, PAGEVIEW_BEACON_PATH);
  assert.deepEqual(routeChange.body, body);
  assert.notEqual(routeChange.body.event_id, landingId, "nothing to pair with, so never the landing's id");
  assert.equal(page.window._pageViewId, landingId, "window._pageViewId is untouched");
  assert.equal(routeChange.body.source_url, `${ORIGIN}/decode/quiz`);

  // Same shape as the landing beacon, and /api/events accepts it.
  assert.deepEqual(Object.keys(routeChange.body).sort(), Object.keys(page.sent[0].body).sort());
  const verdict = relay(routeChange.body);
  assert.ok(verdict.ok);
  assert.equal(verdict.eventId, routeChange.body.event_id);
});

test("route changes from the owner's device say so too; storage that throws is not a signal", () => {
  const owner = fakePage({ storage: { [ADMIN_KEY_STORE]: "x" } });
  assert.equal(sendRouteChangePageView(owner.window as unknown as BeaconWindow)?.owner_device, true);
  const blocked = fakePage({ storageThrows: true });
  assert.equal(isOwnerDevice(blocked.window as unknown as BeaconWindow), false);
  assert.ok(!("owner_device" in (sendRouteChangePageView(blocked.window as unknown as BeaconWindow) ?? {})));
});

test("the route-change id is the GTM expression's twin", () => {
  const now = 1764512345678;
  const random = () => 0.123456789;
  const gtm = "pv_" + now + "_" + random().toString(36).substr(2, 9);
  assert.equal(mintPageViewId(now, random), gtm);
  assert.match(mintPageViewId(), PAGEVIEW_EVENT_ID);
});

test("the route-change transport falls back to keepalive fetch, and reports when it has neither", () => {
  const page = fakePage({ beacon: "refuses" });
  const body = { event_name: "PageView" as const, event_id: "pv_1764512345678_abcd", source_url: `${ORIGIN}/` };
  assert.equal(postPageView(body, page.window as unknown as BeaconWindow), "fetch");
  assert.equal(page.sent[0].init?.keepalive, true);
  assert.equal(postPageView(body, {}), "none");
});

// ── Wiring ───────────────────────────────────────────────────────────────────

test("the root layout puts the server-leg snippet in <head> before GTM", () => {
  const layout = code("app/layout.tsx");
  const head = layout.slice(layout.indexOf("<head>"), layout.indexOf("</head>"));
  const leg = head.indexOf("<PageViewServerLeg />");
  assert.ok(leg > 0, "PageViewServerLeg is in <head>");
  assert.ok(leg < head.indexOf("<GTMScript />"), "before GTM, which reads window._pageViewId");

  const component = code("app/components/tracking/PageViewServerLeg.tsx");
  assert.match(component, /if \(DIRECT_PIXEL\) return null;/, "stands down under NEXT_PUBLIC_DIRECT_PIXEL");
  assert.match(component, /<script id="meta-pageview-server-leg" dangerouslySetInnerHTML=\{\{ __html: pageViewServerLegSnippet\(\) \}\} \/>/);
  assert.doesNotMatch(component, /next\/script/, "a plain <script>, so it runs during HTML parsing");
});

test("RouteTracker sends the route-change leg only after its host and operator-page checks, never on the landing", () => {
  const src = code("app/components/tracking/RouteTracker.tsx");
  const leg = src.indexOf("const leg = serverLegForRoute(routeLeg);");
  const host = src.indexOf("if (!isTrackingHost(window.location.hostname)) return;");
  const internal = src.indexOf("if (isInternalPath(pathname)) return;");
  const send = src.indexOf("sendRouteChangePageView(window);");
  assert.ok(leg > 0 && leg < host, "the landing is counted before any check");
  assert.ok(host < internal && internal < send, "never off-host or on an operator page");
  assert.match(src, /if \(SERVER_LEG && leg === "route_change" && !isNoMetaPath\(pathname\)\) \{\s*sendRouteChangePageView\(window\);/);
  assert.match(src, /const SERVER_LEG = !isFlagOn\(process\.env\.NEXT_PUBLIC_DIRECT_PIXEL\);/);
});
