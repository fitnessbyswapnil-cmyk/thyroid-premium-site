/**
 * The first line of the booking calendar page (/session-booked).
 *
 * Two ways in. The booking card opens it with a bare address, just after she
 * asked for the call. A WhatsApp link ("Pick a new time" on the cancel message)
 * opens it with her lead id: she holds no place then, so the line must not say
 * that she does. The page itself is read as text, so the call cannot drift.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bookingHeading, openedFromLink } from "./lead-link.ts";

const PAGE = readFileSync("app/session-booked/page.tsx", "utf8");
const w = (search: string, state: unknown = null) => ({ location: { search }, history: { state } });

test("a link with her lead id counts as a link, also after the id left the address", () => {
  assert.equal(openedFromLink(w("?leadId=dq_1796186964189_abcdef")), true);
  assert.equal(openedFromLink(w("?fbclid=x", { leadLink: "leadId=dq_1796186964189_abcdef" })), true);
  assert.equal(openedFromLink(w("")), false);
  assert.equal(openedFromLink(w("?leadId=")), false);
});

test("from a link, with no time picked, the line does not say her place is held", () => {
  assert.equal(bookingHeading("Asha Sample", { fromLink: true, slot: "" }), "Hi Asha, your calendar is open.");
  assert.equal(bookingHeading("", { fromLink: true, slot: "" }), "Your calendar is open.");
});

test("from the booking card, or with a time picked, the line stays as it was", () => {
  assert.equal(bookingHeading("Asha Sample", { fromLink: false, slot: "" }), "Your place is held, Asha.");
  assert.equal(bookingHeading(undefined, { fromLink: false, slot: "" }), "Your place is held.");
  assert.equal(bookingHeading("Asha Sample", { fromLink: true, slot: "2026-12-30T05:30:00.000Z" }), "Your place is held, Asha.");
});

test("the page asks for its first line here, with the link it was opened by", () => {
  assert.match(PAGE, /setFromLink\(openedFromLink\(\)\)/);
  assert.match(PAGE, /\{bookingHeading\(step1Data\?\.name, \{ fromLink, slot: offered \?\? "" \}\)\}/);
  assert.doesNotMatch(PAGE, /Your place is held/);
});
