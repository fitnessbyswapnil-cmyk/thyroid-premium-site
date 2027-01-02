/**
 * The 60-minute call costs a small fee since 29-Dec-2026, and Meta is told
 * nothing about it: no Purchase, no MicroPurchase, no InitiateCheckout, no
 * amount. The booking events and their names are the ones of the free call.
 *
 * These are source-shape assertions. What the pay step and the card do when she
 * taps is run in lib/pay-step.test.ts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const exists = (p: string) => existsSync(new URL(`../${p}`, import.meta.url));

const SCHEDULE = read("app/schedule/ScheduleClient.tsx");
/** The pay step and what it calls. */
const PAY = ["app/schedule/PayStep.tsx", "lib/pay-step.ts", "lib/in-app-browser.ts"].map(read).join("\n");
/** What stands around the pay step: her score, the books and their offer. */
const AROUND = ["app/decode/ScoreReport.tsx", "lib/score-card.ts", "app/components/CallOffer.tsx", "app/components/BookSlides.tsx", "app/components/BookCover.tsx"].map(read).join("\n");
const SESSION_BOOKED = read("app/session-booked/page.tsx");
const QUIZ = read("app/decode/DecodeQuiz.tsx");

test("the /decode quiz books through one scheduler, drawn only for a woman who can book", () => {
  const uses = QUIZ.match(/<ScheduleClient\b/g) ?? [];
  assert.equal(uses.length, 1, `expected one booking card (found ${uses.length})`);
  assert.match(QUIZ, /const payPlace = booking && [^?]*\? \(\s*<BookingPlace\b[\s\S]*?<ScheduleClient\b/);
  assert.ok(!/Pay ₹?299|Pay Rs ?299/i.test(QUIZ), "the old price is not on the quiz");
});

test("the card's two events, once each and in this order, carry nothing about her", () => {
  assert.deepEqual(SCHEDULE.match(/pushDL\([^;]*;/g), [
    'pushDL({ event: "schedule_lead_captured" });',
    'pushDL({ event: "schedule_free_booking_started" });',
  ]);
});

test("the card's one way to pay is the pay step: no checkout event, no old order route, no hosted form", () => {
  assert.equal((SCHEDULE.match(/<PayStep\b/g) ?? []).length, 1);
  for (const [name, src] of [["ScheduleClient", SCHEDULE], ["the pay step", PAY]] as const) {
    assert.doesNotMatch(src, /trackInitiateCheckout|InitiateCheckout/, `${name}: no InitiateCheckout`);
    assert.doesNotMatch(src, /trackPurchase|Purchase/, `${name}: no Purchase`);
    assert.doesNotMatch(src, /create-cashfree-order/, `${name}: not the retired order route`);
    assert.doesNotMatch(src, /CONSULTATION_FORM_URL|payments\.cashfree\.com/, `${name}: no hosted payment form`);
    assert.doesNotMatch(src, /SESSION_PRICE|₹/, `${name}: no amount typed here`);
  }
  assert.doesNotMatch(PAY, /pushDL|dataLayer|fbq\(|\/api\/events|sendBeacon/, "the pay step sends no event");
  assert.doesNotMatch(AROUND, /pushDL|dataLayer|fbq\(|clarityTag|track[A-Z]|fetch\(|sendBeacon/, "her score, her signs and the books send none either");
  assert.match(PAY, /"\/api\/call-fee\/order"/);
  // Her details are kept before she pays; the calendar page opens on the server's answer.
  assert.match(
    SCHEDULE,
    /keepBookingLead\(handoffStore\(\), leadId\);\n\s+pushDL\(\{ event: "schedule_free_booking_started" \}\);\n\s+return row \? row\.then\(\(\) => true\) : true;/,
  );
  assert.match(
    SCHEDULE,
    /const kept = keepBookingLead\(handoffStore\(\), leadId\);\n\s+window\.location\.href = `\/session-booked\$\{kept \? "" : `\?leadId=\$\{encodeURIComponent\(leadId\)\}`\}`;/,
    "opens /session-booked with her leadId: kept for this tab, or in the address (lib/lead-link.ts)",
  );
});

test("a booking cannot inherit an order id from an earlier paid attempt", () => {
  // /session-booked asks the server about the order id in her link, then the
  // one in this key. An old one belongs to another payment.
  assert.match(
    SCHEDULE,
    /\n\s+delete \(prev as \{ orderId\?: string \}\)\.orderId; delete \(prev as \{ amount\?: number \}\)\.amount;\n/,
    "orderId and amount are always cleared before the booking key is written",
  );
});

test("/session-booked sends no Purchase, with an order id or without one", () => {
  // The call fee is never a Purchase (lib/session-booked-view.test.ts runs the page).
  assert.doesNotMatch(SESSION_BOOKED, /trackPurchase|Purchase_|SESSION_PRICE/);
});

test("the ₹299 order route is retired", () => {
  // The call's order is made by app/api/call-fee/order. The old route is set
  // aside, not deleted, and is not routed.
  assert.ok(!exists("app/api/create-cashfree-order/route.ts"), "the order route is no longer routed");
  assert.ok(exists("retired/2026-11/app/api/create-cashfree-order/route.ts"), "and its code is kept in retired/");
});
