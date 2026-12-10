import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLetter, emptyLetterInput, type LetterInput } from "./onboarding-letter.ts";
import { onboardingLetterHtml } from "./onboarding-letter-html.ts";
import { COACH_PHOTO_DATA_URI } from "./onboarding-letter-photo.ts";

const OVER_PROMISE = /\bunlimited\b|\blifetime\b|\bforever\b/i;

function input(over: Partial<LetterInput> = {}): LetterInput {
  const base = emptyLetterInput("2026-12-07");
  return {
    ...base,
    client: { name: "Asha Testkumar", phone: "9000000001", email: "asha.test@example.com", location: "Pune" },
    programme: { ...base.programme, fee: 40000, startDate: "2026-12-08" },
    payments: [
      { ref: "CFPay_TEST_1", date: "2026-11-23", amount: 15000, source: "cashfree", checked: true },
      { ref: "CFPay_TEST_2", date: "2026-12-01", amount: 5000, source: "cashfree", checked: true },
    ],
    balanceDueDate: "2027-01-03",
    startingPoint: { show: true, goal: "Lose 10 to 15 kg", stuck: "1 to 3 years", tried: "", pattern: "A little comes off, then it stops" },
    ...over,
  };
}

const html = (over: Partial<LetterInput> = {}) => onboardingLetterHtml(buildLetter(input(over)).model);

test("two A4 pages with the fit script the renderer waits for", () => {
  const h = html();
  assert.match(h, /^<!doctype html>/);
  assert.equal(h.match(/<section class="page /g)?.length, 2);
  assert.match(h, /@page\{size:A4;margin:0\}/);
  assert.match(h, /width:210mm;height:297mm/);
  assert.match(h, /setAttribute\("data-fit", "1"\)/);
  assert.match(h, /01 \/ 02/);
  assert.match(h, /02 \/ 02/);
});

test("it loads nothing but Google Fonts; the photo and monogram are inline", () => {
  const h = html();
  const urls = [...h.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  for (const u of urls) {
    const ok = u.startsWith("https://fonts.googleapis.com/") || u.startsWith("data:image/") || u.startsWith("https://www.swapnilumbarkarfitness.in/");
    assert.ok(ok, u.slice(0, 60));
  }
  assert.ok(h.includes(COACH_PHOTO_DATA_URI));
  assert.match(h, /<svg viewBox="0 0 48 48"/);
  assert.ok(!/url\(/.test(h.replace(/https:\/\/fonts\.googleapis\.com[^"]+/g, "")), "no CSS url() loads");
});

test("the photo is a small JPEG", () => {
  assert.match(COACH_PHOTO_DATA_URI, /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/);
  assert.ok(COACH_PHOTO_DATA_URI.length < 16_000, String(COACH_PHOTO_DATA_URI.length));
});

test("everything typed is escaped", () => {
  const h = html({
    client: { name: "Asha <script>alert(1)</script>", phone: "9000000001", email: "a@example.com", location: "Pune \"&\" <b>" },
    note: "<img src=x onerror=alert(1)>",
    payments: [{ ref: "<script>x</script>", date: "2026-11-23", amount: 15000, source: "cashfree", checked: true }],
    startingPoint: { show: true, goal: "<i>big</i>", stuck: "", tried: "", pattern: "" },
  });
  assert.equal(h.match(/<script>/g)?.length, 1, "only the fit script");
  assert.ok(!h.includes("<img src=x"));
  assert.ok(!h.includes("<i>big</i>"));
  assert.ok(h.includes("Asha &lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(h.includes("Pune &quot;&amp;&quot; &lt;b&gt;"));
});

test("the letter's fixed words and her details are printed", () => {
  const h = html({ note: "See you on Tuesday." });
  for (const s of [
    "Welcome aboard, Asha",
    "Dear Asha,",
    "Thank you for choosing to work with me.",
    "See you on Tuesday.",
    "Tuesday, 8 December 2026",
    "8 Dec 2026 – 7 Mar 2027",
    "Your payment summary",
    "Payment 1 received",
    "Total received",
    "By 3 Jan 2027",
    "Third instalment",
    "SUN · 13 DEC",
    "Warm regards,",
    "Swapnil Umbarkar",
    "WhatsApp 91043 93630",
  ]) {
    assert.ok(h.includes(s), s);
  }
});

test("the three policy links are there, clickable and spelled out", () => {
  const h = html();
  for (const [label, url] of [
    ["Terms of Service", "https://www.swapnilumbarkarfitness.in/terms-of-service"],
    ["Privacy Policy", "https://www.swapnilumbarkarfitness.in/privacy"],
    ["No-Refund Policy", "https://www.swapnilumbarkarfitness.in/refund-policy"],
  ]) {
    assert.ok(h.includes(`<a href="${url}" target="_blank" rel="noopener">${label}</a>`), label);
    assert.ok(h.includes(url.replace("https://", "")), url);
  }
});

test("deliverable 5 is WhatsApp Support with the Terms' hours", () => {
  const h = html();
  assert.match(h, /<b>WhatsApp Support<\/b><p>Message me any time on WhatsApp\. I reply Monday to Saturday, 10 am to 7 pm IST, within one working day\.<\/p>/);
});

test("nothing over-promises anywhere in the printed letter", () => {
  assert.doesNotMatch(html({ note: "Welcome!" }), OVER_PROMISE);
});

test("the starting-point box is left out when it is empty or hidden", () => {
  assert.match(html(), /Your starting point/);
  assert.doesNotMatch(html({ startingPoint: { show: true, goal: "", stuck: " ", tried: "", pattern: "" } }), /Your starting point/);
  assert.doesNotMatch(html({ startingPoint: { show: false, goal: "Lose 5 to 10 kg", stuck: "", tried: "", pattern: "" } }), /Your starting point/);
});

test("the balance box and the red step are left out when she has paid in full", () => {
  const due = html();
  assert.match(due, /class="sec due"/);
  assert.match(due, /class="st alert"/);
  assert.match(due, /<tr class="bal">/);
  const paid = html({
    payments: [{ ref: "CFPay_TEST_1", date: "2026-11-23", amount: 40000, source: "site", checked: true }],
    balanceDueDate: "",
  });
  assert.doesNotMatch(paid, /class="sec due"/);
  assert.doesNotMatch(paid, /class="st alert"/);
  assert.doesNotMatch(paid, /<tr class="bal">/);
  assert.match(paid, /Paid in full/);
});

test("an empty note and empty details leave no empty markup", () => {
  const h = html({ client: { name: "Asha Testkumar", phone: "", email: "", location: "" } });
  assert.doesNotMatch(h, /class="note"/);
  assert.doesNotMatch(h, />Location</);
  assert.doesNotMatch(h, />Email</);
  assert.doesNotMatch(h, /<div class="vl"><\/div>/);
});
