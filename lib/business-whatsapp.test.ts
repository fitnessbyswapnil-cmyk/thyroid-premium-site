/**
 * "Send My Reports on WhatsApp" on /booking-confirmed must open the business
 * chat, not WhatsApp's contact picker, whether or not the build variable
 * NEXT_PUBLIC_WHATSAPP_NUMBER is set (it is not set in Workers Builds).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CONFIRM_TEXT_MARKER,
  CONFIRM_TEXT_OPENING,
  WHATSAPP_BUSINESS_NUMBER,
  businessWhatsAppNumber,
  confirmCallWhatsAppHref,
  isConfirmSentence,
  reportsWhatsAppHref,
  partnerInviteHref,
} from "./business-whatsapp.ts";

test("with the build variable unset the link still names the business number", () => {
  for (const unset of [undefined, null, "", "   "]) {
    const href = reportsWhatsAppHref("Meera", "Tuesday, 1 December 2026", unset);
    assert.ok(href.startsWith(`https://wa.me/${WHATSAPP_BUSINESS_NUMBER}?text=`), href);
    assert.doesNotMatch(href, /^https:\/\/wa\.me\/\?/, "never the contact picker");
  }
});

test("a set build variable wins; a 10-digit one gets 91; a broken one falls back", () => {
  assert.equal(businessWhatsAppNumber("+91 79784 60386"), "917978460386");
  assert.equal(businessWhatsAppNumber("7978460386"), "917978460386");
  assert.equal(businessWhatsAppNumber("447700900123"), "447700900123");
  assert.equal(businessWhatsAppNumber("12345"), WHATSAPP_BUSINESS_NUMBER);
  assert.equal(businessWhatsAppNumber("not a number"), WHATSAPP_BUSINESS_NUMBER);
});

test("the prefilled words are plain ASCII and carry her name and date", () => {
  const href = reportsWhatsAppHref("Meera", "1 Dec", "");
  const text = decodeURIComponent(href.split("?text=")[1]);
  assert.equal(text, "Hi Swapnil! Sharing my thyroid reports before our call on 1 Dec. - Meera");
  assert.match(text, /^[\x20-\x7e]*$/);
  assert.equal(decodeURIComponent(reportsWhatsAppHref("", "", "").split("?text=")[1]), "Hi Swapnil! Sharing my thyroid reports before our call.");
});

test("the booking-confirmed page builds its link through the fallback, not the bare variable", () => {
  const page = readFileSync(join(import.meta.dirname, "..", "app/booking-confirmed/page.tsx"), "utf8");
  assert.match(page, /reportsWhatsAppHref\(name, date, process\.env\.NEXT_PUBLIC_WHATSAPP_NUMBER\)/);
  assert.doesNotMatch(page, /"https:\/\/wa\.me\/"/, "the numberless wa.me fallback is gone");
});

// ── "Confirm on WhatsApp" (7-Dec-2026) ──────────────────────────────────────

test("the confirm link names the business number when the build variable is unset, and honours a set one", () => {
  for (const unset of [undefined, null, "", "   "]) {
    const href = confirmCallWhatsAppHref("Meera", "Saturday, 12 December 2026", "10:00 am", unset);
    assert.ok(href.startsWith(`https://wa.me/${WHATSAPP_BUSINESS_NUMBER}?text=`), href);
  }
  assert.ok(confirmCallWhatsAppHref("Meera", "", "", "447700900123").startsWith("https://wa.me/447700900123?text="));
});

test("the confirm words carry her slot and name, and drop whatever is missing", () => {
  const words = (name: string, date: string, time: string) =>
    decodeURIComponent(confirmCallWhatsAppHref(name, date, time, "").split("?text=")[1]);
  assert.equal(
    words("Meera Sharma", "Saturday, 12 December 2026", "10:00 am"),
    "Hi Swapnil, I booked my call for Saturday, 12 December 2026 at 10:00 am. Confirming I will be there. - Meera Sharma",
  );
  assert.equal(words("", "", ""), "Hi Swapnil, I booked my call. Confirming I will be there.");
  assert.equal(words("Meera", "", "4:30 pm"), "Hi Swapnil, I booked my call at 4:30 pm. Confirming I will be there. - Meera");
});

test("the confirm words are plain ASCII whatever the browser or her name hands in", () => {
  const words = (name: string, date: string, time: string) =>
    decodeURIComponent(confirmCallWhatsAppHref(name, date, time, "").split("?text=")[1]);
  // A narrow no-break space before "am" (some ICU builds), an accented name,
  // and a name in Devanagari, which is left off rather than sent half-broken.
  const t = words("Renée", "1 Dec", "10:00 am");
  assert.equal(t, "Hi Swapnil, I booked my call for 1 Dec at 10:00 am. Confirming I will be there. - Renee");
  assert.match(t, /^[\x20-\x7e]*$/);
  assert.equal(words("मीरा", "", ""), "Hi Swapnil, I booked my call. Confirming I will be there.");
});

test("the booking-confirmed page builds the confirm link through the same number fallback", () => {
  const page = readFileSync(join(import.meta.dirname, "..", "app/booking-confirmed/page.tsx"), "utf8");
  assert.match(page, /confirmCallWhatsAppHref\(name, date, time, process\.env\.NEXT_PUBLIC_WHATSAPP_NUMBER\)/);
  assert.match(page, /href=\{confirmHref\(dispName, dispDate, dispTime\)\}/);
});

// ── The webhook recognises that sentence (BK-01) ─────────────────────────────

test("isConfirmSentence: the page's own words, with and without her name, date and time", () => {
  const words = (name: string, date: string, time: string) =>
    decodeURIComponent(confirmCallWhatsAppHref(name, date, time, "").split("?text=")[1]);
  for (const [name, date, time] of [
    ["Test Lead", "Saturday, 12 December 2026", "10:00 am"],
    ["", "", ""],
    ["Test Lead", "", ""],
    ["", "Saturday, 12 December 2026", ""],
    ["", "", "4:30 pm"],
    ["", "Saturday, 12 December 2026", "10:00 am"],
  ] as const) {
    const t = words(name, date, time);
    assert.ok(t.startsWith(CONFIRM_TEXT_OPENING), t);
    assert.ok(t.includes(CONFIRM_TEXT_MARKER), t);
    assert.equal(isConfirmSentence(t), true, t);
  }
});

test("isConfirmSentence: she may change the rest; the marker alone decides", () => {
  const base = decodeURIComponent(confirmCallWhatsAppHref("Test Lead", "1 Dec", "10:00 am", "").split("?text=")[1]);
  assert.equal(isConfirmSentence(`${base} Looking forward to it.`), true, "a sentence added after");
  assert.equal(isConfirmSentence(`Hello! ${base}`), true, "a word added before");
  assert.equal(isConfirmSentence("confirming   i will\nbe there."), true, "case and spacing do not matter");
  assert.equal(isConfirmSentence(`  ${CONFIRM_TEXT_MARKER}  `), true);
});

test("isConfirmSentence: anything without the marker is not it", () => {
  for (const not of ["hi", "I booked my call", CONFIRM_TEXT_OPENING, "Hi Swapnil, I booked my call for 1 Dec at 10:00 am.", "Confirm my call", "I will be there", "", "   "]) {
    assert.equal(isConfirmSentence(not), false, JSON.stringify(not));
  }
  assert.equal(isConfirmSentence(null), false);
  assert.equal(isConfirmSentence(undefined), false);
});

// 19-Dec-2026, changed on purpose with the page (owner: very little text): one
// short line says where the link comes; the "tell me the one thing" line went.
test("the booked page says where the Meet link comes, and the calendar entry says the same", () => {
  const page = readFileSync(join(import.meta.dirname, "..", "app/booking-confirmed/page.tsx"), "utf8");
  const flat = page.replace(/\s+/g, " ");
  const button = flat.indexOf("href={confirmHref(dispName, dispDate, dispTime)}");
  const line = "Your Meet link reaches you on WhatsApp 1 hour before. It is also in your email.";
  assert.ok(button > 0 && flat.indexOf(line) > button, "the line sits under the Confirm on WhatsApp button");
  assert.ok(
    flat.includes('"Your Google Meet link is in your confirmation email, and it reaches you on WhatsApp 1 hour before the call. Keep your reports handy."'),
    "the calendar details",
  );
});

test("the invite she forwards: the slot and 15 minutes, no number, no price, no health word", () => {
  const href = partnerInviteHref("Saturday, 27 December 2026", "6:00\u202fpm");
  assert.ok(href.startsWith("https://wa.me/?text="), "she picks the contact: no number in the link");
  const text = decodeURIComponent(href.split("?text=")[1]);
  assert.equal(
    text,
    "I have a video call on Saturday, 27 December 2026 at 6:00 pm IST, on Google Meet. Can you join me? 15 minutes at the end is enough. I will send you the link.",
  );
  assert.match(text, /^[\x20-\x7e]*$/);
  assert.doesNotMatch(text, /₹|\brs\b|price|fee|pay|cost|free|thyroid|weight|\bfat\b|health|report|blood|medicine|doctor|coach|consult|swapnil|\b(he|him|husband)\b/i);
});
