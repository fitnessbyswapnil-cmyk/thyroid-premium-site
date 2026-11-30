/**
 * The free nudges' Cal.com window read, against a stub fetch. Anything short
 * of a full, well-formed read must come back as an error or complete: false,
 * because either keeps the nudge gate closed; an "ok" on a partial read would
 * look like "nobody booked" and let a booked woman be nudged.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readRecentCalWindow, RECENT_PAGE_SIZE, RECENT_MAX_PAGES } from "./cal-recent-window.ts";

type Init = { signal: AbortSignal; cache: "no-store"; headers: Record<string, string> };
type Reply = { status?: number; body?: unknown; stallBody?: boolean; throws?: boolean };

function stub(replies: Reply[]) {
  const urls: string[] = [];
  const inits: Init[] = [];
  const fetchImpl = async (url: string, init: Init) => {
    urls.push(url);
    inits.push(init);
    const r = replies[Math.min(urls.length - 1, replies.length - 1)];
    if (r.throws) throw new Error("network down");
    return {
      ok: (r.status ?? 200) < 400,
      status: r.status ?? 200,
      json: () =>
        r.stallBody
          ? new Promise<unknown>((_, reject) =>
              init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))),
            )
          : Promise.resolve(r.body),
    };
  };
  return { fetchImpl, urls, inits };
}
const booking = (i: number) => ({ start: "2026-11-25T10:00:00Z", attendees: [{ phoneNumber: `90000${String(i).padStart(5, "0")}` }] });
const page = (n: number, from = 0) => Array.from({ length: n }, (_, i) => booking(from + i));
const read = (s: ReturnType<typeof stub>, timeoutMs?: number) =>
  readRecentCalWindow({ apiKey: "k", afterStart: "2026-11-19T00:00:00.000Z", fetchImpl: s.fetchImpl, timeoutMs });

test("one page, all statuses, no status filter, the API version pinned", async () => {
  const s = stub([{ body: { status: "success", data: page(2), pagination: { hasNextPage: false, totalItems: 2 } } }]);
  const r = await read(s);
  assert.ok("bookings" in r && r.complete && r.bookings.length === 2);
  assert.equal(s.urls.length, 1);
  assert.match(s.urls[0], /\/v2\/bookings\?afterStart=2026-11-19T00%3A00%3A00\.000Z&take=100&skip=0$/);
  assert.doesNotMatch(s.urls[0], /status=/);
  assert.equal(s.inits[0].headers["cal-api-version"], "2024-08-13");
  assert.equal(s.inits[0].headers.Authorization, "Bearer k");
});

test("hasNextPage is followed with skip, and the pages are joined", async () => {
  const s = stub([
    { body: { data: page(RECENT_PAGE_SIZE), pagination: { hasNextPage: true } } },
    { body: { data: page(5, 100), pagination: { hasNextPage: false } } },
  ]);
  const r = await read(s);
  assert.ok("bookings" in r && r.complete);
  assert.equal(r.bookings.length, RECENT_PAGE_SIZE + 5);
  assert.match(s.urls[1], /&skip=100$/);
});

test("more pages than it reads is incomplete, never ok", async () => {
  const always = stub([{ body: { data: page(RECENT_PAGE_SIZE), pagination: { hasNextPage: true } } }]);
  const r1 = await read(always);
  assert.ok("bookings" in r1 && !r1.complete);
  assert.equal(always.urls.length, RECENT_MAX_PAGES);
  const noPagination = stub([{ body: { data: page(RECENT_PAGE_SIZE) } }]);
  const r2 = await read(noPagination);
  assert.ok("bookings" in r2 && !r2.complete, "a full page with no pagination info means there may be more");
});

test("totalItems above what was read is incomplete even when hasNextPage says no", async () => {
  const s = stub([{ body: { data: page(3), pagination: { hasNextPage: false, totalItems: 9 } } }]);
  const r = await read(s);
  assert.ok("bookings" in r && !r.complete);
});

test("an HTTP error names the page", async () => {
  const r1 = await read(stub([{ status: 400, body: {} }]));
  assert.deepEqual(r1, { error: "recent bookings page 1: HTTP 400" });
  const r2 = await read(stub([{ body: { data: page(RECENT_PAGE_SIZE), pagination: { hasNextPage: true } } }, { status: 500 }]));
  assert.deepEqual(r2, { error: "recent bookings page 2: HTTP 500" });
});

test("a 200 in a shape it does not know is an error, not 'nobody booked'", async () => {
  for (const body of [{ data: { items: [] } }, { data: null }, {}, null]) {
    const r = await read(stub([{ body }]));
    assert.deepEqual(r, { error: "recent bookings page 1: unexpected response shape" }, JSON.stringify(body));
  }
  const nested = await read(stub([{ body: { data: { bookings: page(1) }, pagination: { hasNextPage: false } } }]));
  assert.ok("bookings" in nested && nested.complete && nested.bookings.length === 1, "the older {data:{bookings}} shape is still read");
});

test("a network failure and a stalled body both come back as errors, never a throw", async () => {
  assert.deepEqual(await read(stub([{ throws: true }])), { error: "recent bookings page 1: failed" });
  assert.deepEqual(await read(stub([{ stallBody: true }]), 20), { error: "recent bookings page 1: timed out" });
});
