/**
 * The call went free on 23-Sep. Nothing charges on the cold /decode path any
 * more, so nothing on that path may report revenue to Meta either: no
 * Purchase, no MicroPurchase, no InitiateCheckout.
 *
 * These are source-shape assertions, not behaviour tests. That is deliberate:
 * the failure they guard against is a future edit quietly reconnecting the
 * paid branch, and the only evidence of that in a real event is a Purchase
 * arriving for a booking nobody paid for — which is exactly the number that
 * must not be wrong.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const exists = (p: string) => existsSync(new URL(`../${p}`, import.meta.url));

const SCHEDULE = read("app/schedule/ScheduleClient.tsx");
const SESSION_BOOKED = read("app/session-booked/page.tsx");
const QUIZ = read("app/decode/DecodeQuiz.tsx");

test("the /decode quiz books through the scheduler on both eligible result screens, with nothing to pay", () => {
  // Two screens: with a report, and without one. "Not now" was a third from
  // D7 until 24-Dec-2026; it offers no booking since (lib/decode-not-now.test.ts).
  const uses = QUIZ.match(/<ScheduleClient\b/g) ?? [];
  assert.equal(uses.length, 2, `expected the two eligible result screens to book (found ${uses.length})`);
  assert.ok(!/Pay ₹?299|Pay Rs ?299/i.test(QUIZ), "no pay-first CTA survives on the quiz");
  // Until 30-Nov each use passed a `free` flag that skipped a paid leg. The
  // paid leg is gone, so the flag is too: a stray one would no longer
  // type-check, and its return would mean the paid leg came back with it.
  assert.doesNotMatch(QUIZ, /\n\s+free\n/, "no `free` prop: there is no paid leg left to skip");
});

test("the scheduler has no paid leg: no checkout event, no order, no payment SDK, no hosted form", () => {
  // Since #216 the order route is not routed, so this leg could only fail and
  // fall through to the hosted Rs 299 form. None of it may come back.
  assert.doesNotMatch(SCHEDULE, /trackInitiateCheckout/, "no InitiateCheckout");
  assert.doesNotMatch(SCHEDULE, /create-cashfree-order/, "no Cashfree order");
  assert.doesNotMatch(SCHEDULE, /cashfree-js/, "no Cashfree JS SDK");
  assert.doesNotMatch(SCHEDULE, /CONSULTATION_FORM_URL|payments\.cashfree\.com/, "no hosted payment form");
  assert.doesNotMatch(SCHEDULE, /checkoutRedirectTarget|SESSION_PRICE/, "no checkout target, no session price");
  assert.doesNotMatch(SCHEDULE, /₹/, "no rupee amount anywhere in the booking card, defaults included");
  assert.doesNotMatch(SCHEDULE, /\bfree\?: boolean|free = false/, "no `free` prop");
  // And the only way out of submit is the calendar, with her leadId: kept for
  // this tab, or in the address where storage is refused (lib/lead-link.ts).
  assert.match(
    SCHEDULE,
    /const kept = keepBookingLead\(handoffStore\(\), leadId\);\n\s+pushDL\(\{ event: "schedule_free_booking_started" \}\);\n\s+window\.location\.href = `\/session-booked\$\{kept \? "" : `\?leadId=\$\{encodeURIComponent\(leadId\)\}`\}`;\n\s+\}, \[f, busy, recordingOk, slot\]\);/,
    "submit ends by opening /session-booked with her leadId",
  );
});

test("a booking cannot inherit an order id from an earlier paid attempt", () => {
  // /session-booked reads the order id from her link, then from this key. A
  // stale one would mint a Purchase for a booking that was never charged.
  // Every booking is free, so the clean-up is unconditional.
  assert.match(
    SCHEDULE,
    /\n\s+delete \(prev as \{ orderId\?: string \}\)\.orderId; delete \(prev as \{ amount\?: number \}\)\.amount;\n/,
    "orderId and amount are always cleared before the booking key is written",
  );
  assert.doesNotMatch(SCHEDULE, /if \(free\) \{ delete/, "and not behind a switch");
});

test("/session-booked never mints a Purchase without an order id", () => {
  assert.ok(
    /\/\/ No order id → never mint a fake Purchase\.\s*\n\s*if \(!oid\) return;/.test(SESSION_BOOKED),
    "the no-order-id bail is still the line before trackPurchase can run",
  );
  assert.ok(
    SESSION_BOOKED.indexOf("if (!oid) return;") < SESSION_BOOKED.indexOf("trackPurchase("),
    "and it comes first",
  );
});

test("the ₹299 order route is retired: the site cannot create a Cashfree order", () => {
  // The consultation is free (D1), and the pages that charged for it are
  // retired. The route is set aside, not deleted, so `git revert` brings it
  // back; it just is not routed any more, so nothing can charge ₹299 or ₹1.
  assert.ok(!exists("app/api/create-cashfree-order/route.ts"), "the order route is no longer routed");
  assert.ok(exists("retired/2026-11/app/api/create-cashfree-order/route.ts"), "and its code is kept in retired/");
});
