/**
 * The browser's fbc, end to end (TRK-07): app/lib/analytics.ts getFbc run
 * against a fake browser, the way lib/datalayer-identity.test.ts does it, and
 * what the dataLayer pushes then carry.
 *
 * Both ways: with a cookie the page never builds a value; without one it
 * builds exactly one per click id and keeps giving that same string.
 *
 * In a file of its own because the fake browser is installed on globalThis
 * before analytics.ts is loaded. Made-up values only; nothing leaves the
 * process.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const local = new Map<string, string>();
const session = new Map<string, string>();
let sessionRefuses = false;
const storage = (m: Map<string, string>, refuses: () => boolean) => ({
  getItem: (k: string) => {
    if (refuses()) throw new Error("storage refused");
    return m.has(k) ? m.get(k)! : null;
  },
  setItem: (k: string, v: string) => {
    if (refuses()) throw new Error("storage refused");
    m.set(k, String(v));
  },
  removeItem: (k: string) => void m.delete(k),
});
type DL = Record<string, unknown>;
const localStore = storage(local, () => false);
const sessionStore = storage(session, () => sessionRefuses);
const win = {
  dataLayer: [] as DL[],
  location: { search: "", hostname: "www.swapnilumbarkarfitness.in" },
  localStorage: localStore,
  sessionStorage: sessionStore,
};
const doc = { cookie: "" };
const define = (k: string, v: unknown) =>
  Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
define("window", win);
define("localStorage", localStore);
define("sessionStorage", sessionStore);
define("document", doc);

const A = await import("../app/lib/analytics.ts");

const CLICK = "TESTclickAbC_dEf-0001";
const OTHER_CLICK = "TESTclickXyZ_0002";
const SEEN = 1765000000000;
const COOKIE_FBC = `fb.1.${SEEN}.${CLICK}`;
const BASE_COOKIES = "_visitor_id=v_test_1; _fbp=fb.1.1700000000000.123";

beforeEach(() => {
  win.dataLayer = [];
  win.location.search = "";
  doc.cookie = BASE_COOKIES;
  local.clear();
  session.clear();
  sessionRefuses = false;
});

const md = (p: DL) => (p.metaUserData ?? {}) as Record<string, string>;

test("getFbc returns the _fbc cookie first, whatever the address or the cache say", (t) => {
  t.mock.method(Date, "now", () => {
    throw new Error("with a cookie the browser must not stamp anything");
  });
  doc.cookie = `${BASE_COOKIES}; _fbc=${COOKIE_FBC}`;
  win.location.search = `?fbclid=${OTHER_CLICK}`;
  session.set("_fbc_cache", `fb.1.1765600000000.${OTHER_CLICK}`);
  assert.equal(A.getFbc(), COOKIE_FBC);
  assert.equal(session.get("_fbc_cache"), `fb.1.1765600000000.${OTHER_CLICK}`, "the cache is left alone");
  // First in the cookie string, too.
  doc.cookie = `_fbc=${COOKIE_FBC}; ${BASE_COOKIES}`;
  assert.equal(A.getFbc(), COOKIE_FBC);
});

test("getFbc without a cookie builds one value for the click, once, and every later call returns it", (t) => {
  let now = SEEN;
  let reads = 0;
  t.mock.method(Date, "now", () => {
    reads++;
    return now;
  });
  win.location.search = `?utm_source=test&fbclid=${CLICK}`;
  const first = A.getFbc();
  assert.equal(first, `fb.1.${SEEN}.${CLICK}`);
  assert.equal(session.get("_fbc_cache"), first, "cached whole, with its time");
  // The same page, later: it used to be stamped again on every call.
  now = SEEN + 45_000;
  assert.equal(A.getFbc(), first);
  now = SEEN + 600_000;
  assert.equal(A.getFbc(), first);
  assert.equal(reads, 1, "the clock was read once");
  // The next page in the tab has no click id on its address.
  win.location.search = "";
  assert.equal(A.getFbc(), first);
});

test("getFbc: a new click id gets a new value; a click id that does not fit gives none", (t) => {
  let now = SEEN;
  t.mock.method(Date, "now", () => now);
  win.location.search = `?fbclid=${CLICK}`;
  const first = A.getFbc();
  now = SEEN + 86_400_000;
  win.location.search = `?fbclid=${OTHER_CLICK}`;
  assert.equal(A.getFbc(), `fb.1.${now}.${OTHER_CLICK}`);
  assert.notEqual(A.getFbc(), first);

  session.clear();
  win.location.search = "?fbclid=not%20a%20click%20id";
  assert.equal(A.getFbc(), "");
  win.location.search = `?fbclid=${"T".repeat(400)}`;
  assert.equal(A.getFbc(), "", "too long: nothing, never a shortened value");
  assert.equal(session.has("_fbc_cache"), false);
});

test("getFbc gives nothing rather than a value it cannot keep", () => {
  // No cookie and a storage that refuses: a value built now could not be
  // cached, so the next call would stamp a different time. Nothing is given.
  sessionRefuses = true;
  win.location.search = `?fbclid=${CLICK}`;
  assert.equal(A.getFbc(), "");
  // With a cookie the storage is never needed.
  doc.cookie = `${BASE_COOKIES}; _fbc=${COOKIE_FBC}`;
  assert.equal(A.getFbc(), COOKIE_FBC);
});

test("every push on one page carries the same fbc: page_view, lead and schedule", (t) => {
  let now = SEEN;
  t.mock.method(Date, "now", () => now);
  win.location.search = `?fbclid=${CLICK}`;
  const seen: string[] = [];
  A.trackPageView("/decode");
  seen.push(String(win.dataLayer.at(-1)!.fbc));
  now += 30_000;
  A.trackLead({ first_name: "Test", phone: "9999900001", email: "" }, "lead_1765000030_test");
  seen.push(String(win.dataLayer.at(-1)!.fbc), md(win.dataLayer.at(-1)!).fbc);
  now += 120_000;
  A.trackSchedule({ name: "Test" }, "schedule_uid_test_1", { first_name: "Test" });
  seen.push(String(win.dataLayer.at(-1)!.fbc), md(win.dataLayer.at(-1)!).fbc);
  assert.deepEqual([...new Set(seen)], [`fb.1.${SEEN}.${CLICK}`], "one click, one string, in every push");
  // The ids of those pushes are untouched by this.
  assert.equal(win.dataLayer.find((p) => p.event === "lead")!.event_id, "lead_1765000030_test");
  assert.equal(win.dataLayer.find((p) => p.event === "schedule")!.event_id, "schedule_uid_test_1");
});

test("with the cookie, the pushes carry the cookie: the same value the server reads from her request", () => {
  doc.cookie = `${BASE_COOKIES}; _fbc=${COOKIE_FBC}`;
  win.location.search = `?fbclid=${CLICK}`;
  A.trackPageView("/decode");
  A.trackLead({ first_name: "Test", phone: "9999900001", email: "" }, "lead_1765000030_test");
  for (const p of win.dataLayer) {
    assert.equal(p.fbc, COOKIE_FBC);
    assert.equal(md(p).fbc, COOKIE_FBC);
  }
  assert.equal(session.has("_fbc_cache"), false, "nothing was built");
});
