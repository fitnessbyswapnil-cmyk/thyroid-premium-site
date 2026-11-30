/**
 * "Send My Reports on WhatsApp" on /booking-confirmed must open the business
 * chat, not WhatsApp's contact picker, whether or not the build variable
 * NEXT_PUBLIC_WHATSAPP_NUMBER is set (it is not set in Workers Builds).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { reportsWhatsAppHref, businessWhatsAppNumber, WHATSAPP_BUSINESS_NUMBER } from "./business-whatsapp.ts";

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
