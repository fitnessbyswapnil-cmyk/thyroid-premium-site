/**
 * Aaj's Joined, No-show and "Did she pay?" send what the old desk sends.
 *
 * Joined / No-show: Aaj and JourneyCard's "Did she join?" both build the body
 * with app/admin/desk-post callOutcomeBody and send it with deskPost to
 * /api/admin/call-outcome, the route that sends CallHeld for a joined call.
 * The body is checked against the one JourneyCard built inline before the
 * helper existed, key order included, so the refactor changed no request.
 *
 * Paid: Aaj does not build a sale request at all. It renders JourneyCard's own
 * PaidControl, whose POST to /api/admin/mark (and the Purchase behind it) is
 * pinned in lib/mark-identity.test.ts and lib/record-only-sale.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { callOutcomeBody, deskPost, type OutcomeCall } from "../app/admin/desk-post.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const CALL: OutcomeCall = {
  bookingUid: "bk_test_0001",
  callAt: "2026-12-10T10:30:00.000Z",
  name: "Test Lead",
  email: "test.lead@example.com",
  phone: "9999900001",
};

/** The body JourneyCard's MarkCallControl built inline before desk-post, verbatim. */
function before(card: OutcomeCall, attended: boolean, checks: Record<string, boolean>, priced: number) {
  return {
    bookingUid: card.bookingUid, attended, occurredAt: card.callAt,
    name: card.name, email: card.email, phone: card.phone,
    ...(attended ? { checks } : {}),
    ...(attended && priced > 0 ? { pricePitched: priced } : {}),
  };
}

test("callOutcomeBody is the old card's body, key for key and in the same order", () => {
  const checkSets: Record<string, boolean>[] = [{}, { range_tested: true }, { range_tested: true, total_held: false }];
  for (const attended of [true, false]) {
    for (const checks of checkSets) {
      for (const priced of [-1, 0, 15000, 30000]) {
        const now = callOutcomeBody(CALL, attended, { checks, pricePitched: priced });
        assert.equal(JSON.stringify(now), JSON.stringify(before(CALL, attended, checks, priced)), `attended=${attended} priced=${priced}`);
      }
    }
  }
});

test("Joined on Aaj is the old card's Yes then Save call with nothing ticked and no price", () => {
  const joined = callOutcomeBody(CALL, true);
  assert.equal(JSON.stringify(joined), JSON.stringify(before(CALL, true, {}, -1)));
  assert.equal(JSON.stringify(joined), JSON.stringify(before(CALL, true, {}, 0)));
  assert.deepEqual(joined, {
    bookingUid: "bk_test_0001", attended: true, occurredAt: "2026-12-10T10:30:00.000Z",
    name: "Test Lead", email: "test.lead@example.com", phone: "9999900001", checks: {},
  });
});

test("No-show on Aaj is the old card's No, no-show: no checks, no price", () => {
  const noShow = callOutcomeBody(CALL, false);
  assert.equal(JSON.stringify(noShow), JSON.stringify(before(CALL, false, {}, -1)));
  assert.deepEqual(Object.keys(noShow), ["bookingUid", "attended", "occurredAt", "name", "email", "phone"]);
  assert.equal(noShow.attended, false);
});

test("deskPost is a POST with a JSON body and the key in a header, never in the address", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    await deskPost("test-key", "/api/admin/call-outcome", callOutcomeBody(CALL, true));
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "/api/admin/call-outcome");
  assert.equal(seen[0].init.method, "POST");
  assert.deepEqual(seen[0].init.headers, { "content-type": "application/json", "x-admin-key": "test-key" });
  assert.equal(seen[0].init.body, JSON.stringify(callOutcomeBody(CALL, true)));
  assert.ok(!seen[0].url.includes("test-key"));
});

test("both screens send the call outcome through the one helper, to the one route", () => {
  const card = read("app/admin/JourneyCard.tsx");
  const aaj = read("app/admin/Aaj.tsx");
  assert.match(card, /import \{ callOutcomeBody, deskPost as post \} from "\.\/desk-post";/);
  assert.ok(!/function post\(/.test(card), "JourneyCard posts only through desk-post");
  assert.match(card, /post\(hooks\.adminKey, "\/api\/admin\/call-outcome", callOutcomeBody\(card, attended, \{ checks, pricePitched: priced \}\)\)/);

  assert.match(aaj, /import \{ callOutcomeBody, deskPost \} from "\.\/desk-post";/);
  assert.match(aaj, /deskPost\(hooks\.adminKey, "\/api\/admin\/call-outcome", callOutcomeBody\(card, attended\)\)/);
  // Joined is attended, No-show is not.
  assert.match(aaj, /onClick=\{\(\) => void save\(true\)\}>Joined</);
  assert.match(aaj, /onClick=\{\(\) => void save\(false\)\}>No-show</);
});

test("Aaj records a sale only through JourneyCard's PaidControl", () => {
  const aaj = read("app/admin/Aaj.tsx");
  assert.match(aaj, /import \{ PaidControl, type CardHooks \} from "\.\/JourneyCard";/);
  assert.match(aaj, /<PaidControl t=\{t\} ask=\{card\.paidAsk\} hooks=\{hooks\} nowMs=\{nowMs\} callFacts=\{!card\.paidAsk\.unmarked\} \/>/);
  // A quoted address, not the header comment that names the route.
  assert.ok(!/["'`]\/api\/admin\/mark\b/.test(aaj), "a second copy of the sale request would drift from the first");
  assert.ok(!/markRequestBody/.test(aaj));
  // The sale cards are the existing ones too.
  assert.match(aaj, /import \{ ConfirmSales, SalesNotInMeta \} from "\.\/ConfirmSaleCard";/);
});
