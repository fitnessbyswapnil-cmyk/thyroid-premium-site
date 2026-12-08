import test from "node:test";
import assert from "node:assert/strict";
import {
  DESK_SIGN_IN_PATHS, SIGN_IN_ENDED_ERROR, SIGN_IN_ENDED_MESSAGE, SIGN_IN_ENDED_STATUS, SIGN_IN_PROBE_PATH,
  behindDeskSignIn, isDeskApiUrl, signInEnded, watchDeskFetch,
} from "./desk-session.ts";

// The desk's sign-in as the browser sees it (SEC-04). Every host, address and
// answer below is made up, and the only fetch is a fake defined in this file.

const ORIGIN = "https://desk.example.test";
const SIGN_IN_PAGE = "https://team.example.test/sign-in?next=%2Fapi%2Fadmin%2Ftoday";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const page = (status = 200) =>
  new Response("<!doctype html><title>Sign in</title>", { status, headers: { "content-type": "text/html; charset=UTF-8" } });
/** A fetch answer with the fields a browser fills in itself and a test cannot set on a real Response. */
const shaped = (res: Response, over: { type?: string; redirected?: boolean; url?: string; ok?: boolean; status?: number }) =>
  ({ type: res.type, redirected: res.redirected, url: res.url, ok: res.ok, status: res.status, headers: res.headers, ...over }) as unknown as Response;
/** What fetch hands back for a redirect when it was asked not to follow one. */
const unfollowed = () => shaped(new Response(null), { type: "opaqueredirect", status: 0, ok: false });

// ── Which addresses the sign-in covers ───────────────────────────────────────

test("the sign-in covers exactly the four desk addresses, and everything under them", () => {
  assert.deepEqual([...DESK_SIGN_IN_PATHS], ["/admin", "/crm", "/inbox", "/api/admin"]);
  for (const p of ["/admin", "/admin/", "/crm", "/inbox", "/api/admin", "/api/admin/today", "/api/admin/crm/timeline"]) {
    assert.equal(behindDeskSignIn(p), true, p);
  }
});

test("an address that only starts with the same letters is not covered", () => {
  for (const p of ["/administrator", "/admins", "/crm-export", "/inbox.webmanifest", "/api/administer", "/api/admin-tools", "/", "/decode", "/api"]) {
    assert.equal(behindDeskSignIn(p), false, p);
  }
});

test("a desk API call is same-origin and under /api/admin; a desk page, another host or a public API is not", () => {
  assert.equal(isDeskApiUrl("/api/admin/today?days=7", ORIGIN), true);
  assert.equal(isDeskApiUrl(`${ORIGIN}/api/admin/messages`, ORIGIN), true);
  assert.equal(isDeskApiUrl("/admin", ORIGIN), false, "a page, not an API call");
  assert.equal(isDeskApiUrl("/api/quiz-lead", ORIGIN), false);
  assert.equal(isDeskApiUrl("/api/cron/payment-reminder", ORIGIN), false);
  assert.equal(isDeskApiUrl("https://elsewhere.example.test/api/admin/today", ORIGIN), false, "another host");
  assert.equal(isDeskApiUrl("http://[", ORIGIN), false, "junk never throws");
});

// ── What an ended sign-in looks like ─────────────────────────────────────────

test("JSON 200 is ok", () => {
  assert.equal(signInEnded(json({ ok: true }), ORIGIN), false);
});

test("a redirected response is ended", () => {
  assert.equal(signInEnded(shaped(page(), { redirected: true, url: SIGN_IN_PAGE }), ORIGIN), true, "followed to the sign-in page");
  assert.equal(signInEnded(shaped(json({}), { redirected: true, url: `${ORIGIN}/` }), ORIGIN), true, "followed to a page of the site itself");
  assert.equal(signInEnded(unfollowed(), ORIGIN), true, "a redirect the browser was told not to follow");
});

test("an HTML body is ended, when the call succeeded or was refused", () => {
  assert.equal(signInEnded(page(200), ORIGIN), true);
  assert.equal(signInEnded(page(401), ORIGIN), true, "a refusal that is a web page is not the desk's own 401");
  assert.equal(signInEnded(page(403), ORIGIN), true);
});

test("the desk's own answers are never an ended sign-in, whatever their status", () => {
  assert.equal(signInEnded(json({ error: "unauthorized" }, 401), ORIGIN), false, "the key lock: the screen handles it");
  assert.equal(signInEnded(json({ error: "window_closed" }, 409), ORIGIN), false);
  assert.equal(signInEnded(json({ error: "db_unavailable" }, 503), ORIGIN), false);
  assert.equal(signInEnded(new Response("x", { status: 200, headers: { "content-type": "image/jpeg" } }), ORIGIN), false, "a file from /api/admin/media");
  assert.equal(signInEnded(new Response("x", { status: 200 }), ORIGIN), false, "no content type at all");
  assert.equal(signInEnded(shaped(json({}), { redirected: true, url: `${ORIGIN}/api/admin/today` }), ORIGIN), false, "a redirect that stayed on a desk API route");
});

test("an error page from the host is a failed call, not an ended sign-in", () => {
  assert.equal(signInEnded(page(503), ORIGIN), false, "the worker ran out of time");
  assert.equal(signInEnded(page(502), ORIGIN), false);
  assert.equal(signInEnded(page(500), ORIGIN), false);
  assert.equal(signInEnded(page(404), ORIGIN), false, "the site's own not-found page");
});

// ── The watcher ──────────────────────────────────────────────────────────────

type Call = { url: string; init?: RequestInit };
function harness(answer: (call: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  let ended = 0;
  let clock = 1_000_000;
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url, init };
    calls.push(call);
    return answer(call, calls.length);
  }) as typeof fetch;
  const watched = watchDeskFetch({ fetch: fake, origin: ORIGIN, onEnded: () => { ended++; }, now: () => clock });
  return { watched, calls, ended: () => ended, tick: (ms: number) => { clock += ms; } };
}
const offline = () => { throw new TypeError("Failed to fetch"); };

test("a working desk: every call goes out as made and its answer comes back untouched", async () => {
  const answer = json({ rows: 3 });
  const h = harness(() => answer);
  const init = { headers: { "x-admin-key": "test-only-desk-key-7f3a" }, cache: "no-store" as const };
  const res = await h.watched("/api/admin/today?days=7", init);
  assert.equal(res, answer, "the very same Response");
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url, "/api/admin/today?days=7");
  assert.equal(h.calls[0].init, init, "nothing added to or taken from the request");
  assert.equal(h.ended(), 0);
});

test("the desk's own 401 passes through: a wrong key is the screen's business, not an ended sign-in", async () => {
  const h = harness(() => json({ error: "unauthorized" }, 401));
  const res = await h.watched("/api/admin/dashboard");
  assert.equal(res.status, 401);
  assert.equal(h.ended(), 0);
});

test("calls to anything but the desk's API are never looked at, even after the sign-in has ended", async () => {
  const h = harness(() => page(200));
  assert.equal((await h.watched("/api/quiz-lead", { method: "POST" })).headers.get("content-type"), "text/html; charset=UTF-8");
  assert.equal(h.ended(), 0, "a web page from a public address means nothing here");
  await h.watched("/api/admin/today");
  assert.equal(h.ended(), 1);
  const after = await h.watched("https://elsewhere.example.test/api/admin/today");
  assert.equal(after.status, 200, "another host still goes out");
  assert.equal(h.calls.length, 3);
});

test("a sign-in page where data was expected: said once, answered as 503 JSON, and no desk call goes out again", async () => {
  const h = harness(() => page(200));
  const first = await h.watched("/api/admin/today");
  assert.equal(first.status, SIGN_IN_ENDED_STATUS);
  assert.deepEqual(await first.json(), { error: SIGN_IN_ENDED_ERROR });
  assert.equal(h.ended(), 1);
  assert.equal(h.calls.length, 1);

  for (const url of ["/api/admin/messages", "/api/admin/today", "/api/admin/metrics?from=2026-12-01"]) {
    const res = await h.watched(url, { headers: { "x-admin-key": "test-only-desk-key-7f3a" } });
    assert.equal(res.status, SIGN_IN_ENDED_STATUS);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
  }
  assert.equal(h.calls.length, 1, "a screen on a timer is not left asking over and over");
  assert.equal(h.ended(), 1, "said once");
});

test("a refusal that is a web page never reaches the screen as a 401, so the saved key is not cleared", async () => {
  const h = harness(() => page(401));
  const res = await h.watched("/api/admin/dashboard");
  assert.notEqual(res.status, 401);
  assert.equal(res.status, SIGN_IN_ENDED_STATUS);
  assert.equal(h.ended(), 1);
});

test("a call that fails outright is checked once, keyless and without following redirects", async () => {
  const h = harness((c) => {
    if (c.url === SIGN_IN_PROBE_PATH) return unfollowed();
    return offline();
  });
  const res = await h.watched("/api/admin/today", { headers: { "x-admin-key": "test-only-desk-key-7f3a" } });
  assert.equal(res.status, SIGN_IN_ENDED_STATUS, "the check saw a redirect: the sign-in has ended");
  assert.equal(h.ended(), 1);
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].url, SIGN_IN_PROBE_PATH);
  assert.deepEqual(h.calls[1].init, { redirect: "manual", cache: "no-store" }, "no key travels with the check");
});

test("offline is not an ended sign-in: the screen gets its own error back, and the check is not repeated for 30 seconds", async () => {
  const h = harness(offline);
  await assert.rejects(h.watched("/api/admin/today"), /Failed to fetch/);
  assert.equal(h.calls.length, 2, "the call, then one check");
  await assert.rejects(h.watched("/api/admin/messages"), /Failed to fetch/);
  await assert.rejects(h.watched("/api/admin/today"), /Failed to fetch/);
  assert.equal(h.calls.length, 4, "two more calls, no more checks");
  h.tick(30_000);
  await assert.rejects(h.watched("/api/admin/today"), /Failed to fetch/);
  assert.equal(h.calls.length, 6, "one more check once 30 seconds have passed");
  assert.equal(h.ended(), 0);
});

test("a failed call with the sign-in still in place: the check is refused by the key lock, and nothing is said", async () => {
  const h = harness((c) => (c.url === SIGN_IN_PROBE_PATH ? json({ error: "unauthorized" }, 401) : offline()));
  await assert.rejects(h.watched("/api/admin/today"), /Failed to fetch/);
  assert.equal(h.ended(), 0);
});

test("calls that fail together share one check", async () => {
  let release: (r: Response) => void = () => {};
  const held = new Promise<Response>((r) => { release = r; });
  const h = harness((c) => (c.url === SIGN_IN_PROBE_PATH ? held : offline()));
  const all = Promise.all(["/api/admin/today", "/api/admin/messages", "/api/admin/drive-setup"].map((u) => h.watched(u)));
  await new Promise((r) => setImmediate(r));
  release(unfollowed());
  const out = await all;
  assert.deepEqual(out.map((r) => r.status), [SIGN_IN_ENDED_STATUS, SIGN_IN_ENDED_STATUS, SIGN_IN_ENDED_STATUS]);
  assert.equal(h.calls.filter((c) => c.url === SIGN_IN_PROBE_PATH).length, 1);
  assert.equal(h.ended(), 1);
});

test("a call the screen cancelled itself is handed back as it is, with no check", async () => {
  const h = harness(() => { throw new DOMException("The operation was aborted.", "AbortError"); });
  await assert.rejects(h.watched("/api/admin/today"), { name: "AbortError" });
  assert.equal(h.calls.length, 1);
  assert.equal(h.ended(), 0);
});

test("the message is the agreed sentence, word for word", () => {
  assert.equal(SIGN_IN_ENDED_MESSAGE, "Your sign-in has ended. Reload the page to sign in again.");
});
