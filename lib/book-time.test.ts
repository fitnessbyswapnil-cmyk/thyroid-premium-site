/**
 * lib/pay-step.ts for the time picker of /session-booked: openCallTimes() and
 * bookTime(). The server is a stand-in. Fake women only.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { bookTime, noOpenTime, openCallTimes, type PickToBook } from "./pay-step.ts";

const LEAD = "dq_1766900000000_aaaaaa";
const SLOT = "2027-01-04T13:30:00.000Z";
const PICK: PickToBook = {
  slot: SLOT, email: "test@example.test", name: "", phone: "", recordingOk: false,
  signals: { fbc: "fb.1.1.c", utm_source: "ig", owner_device: "1" },
};

const g = globalThis as Record<string, unknown>;
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; delete g.document; delete g.window; });

/** A server that gives this answer, and a page that writes down every script put into it. */
function server(answer: () => Response | Promise<Response>) {
  const asked: { url: string; init?: RequestInit }[] = [];
  const scripts: unknown[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => { asked.push({ url, init }); return answer(); }) as typeof fetch;
  g.document = { createElement: () => ({ remove() {} }), head: { appendChild: (s: unknown) => scripts.push(s) } };
  g.window = { location: { origin: "https://site.invalid", pathname: "/session-booked" } };
  return { asked, scripts };
}
const json = (body: unknown, status = 200) => () => Response.json(body, { status });
const dropped = () => Promise.reject(new TypeError("Failed to fetch"));

test("one tap is one request: bookOnly, her lead id and the pick, and no yes to the Terms", async () => {
  const s = server(json({ state: "booking", paid: true }));
  assert.deepEqual(await bookTime(LEAD, PICK), { state: "booking", paid: true });
  assert.equal(s.asked.length, 1);
  const { url, init } = s.asked[0];
  assert.deepEqual([url, init?.method], ["/api/call-fee/order", "POST"]);
  assert.deepEqual(JSON.parse(String(init?.body)), { leadId: LEAD, bookOnly: true, pick: PICK });
  assert.deepEqual(s.scripts, []);
});

test("she was not asked about a recording: the field is left out", async () => {
  const s = server(json({ state: "booking" }));
  await bookTime(LEAD, { ...PICK, recordingOk: undefined });
  assert.equal("recordingOk" in JSON.parse(String(s.asked[0].init?.body)).pick, false);
});

test("every state of the server is handed on as it came", async () => {
  for (const state of ["open", "booked", "pay", "not_paid", "checking", "expired", "not_now", "no_quiz", "try_again"]) {
    const s = server(json({ state }));
    assert.deepEqual(await bookTime(LEAD, PICK), { state });
    assert.deepEqual(s.scripts, [], state);
  }
});

test("an order, an error, no JSON or a dropped connection is 'failed', and Cashfree is never loaded", async () => {
  for (const answer of [
    json({ state: "ready", orderId: "fee_x", sessionId: "session_test" }), json({ state: "time_taken" }),
    json({ error: "terms_not_accepted" }, 400), json({}, 500), json({}), json(null), () => new Response("<html>"), dropped,
  ]) {
    const s = server(answer);
    assert.equal(await bookTime(LEAD, PICK), "failed");
    assert.deepEqual([s.asked.length, s.scripts], [1, []]);
  }
});

test("the open times: the list, an empty list, and null when it could not be read", async () => {
  for (const [answer, times] of [
    [json({ times: [SLOT] }), [SLOT]],
    [json({ times: [SLOT, "soon", 7] }), [SLOT]],
    [json({ times: [] }), []],
    [json({ times: [], failed: true }), null],
    [json({ times: [SLOT], failed: true }), null],
    [json({ times: ["soon"] }), null],
    [json({}), null], [json(null), null], [json({ times: [] }, 503), null], [() => new Response("<html>"), null], [dropped, null],
  ] as const) {
    const s = server(answer as () => Response);
    assert.deepEqual(await openCallTimes(), times);
    assert.equal(s.asked[0].url, "/api/free-times");
    assert.equal(await noOpenTime(), times?.length === 0, "only a list that was read and is empty");
  }
});
