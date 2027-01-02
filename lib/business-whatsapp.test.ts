/**
 * "Send My Reports on WhatsApp" on /booking-confirmed must open the business
 * chat, not WhatsApp's contact picker, whether or not the build variable
 * NEXT_PUBLIC_WHATSAPP_NUMBER is set (it is not set in Workers Builds).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BUDGET_DISCUSS, BUDGET_NOT_NOW, BUDGET_ONE_PAYMENT, BUDGET_RANGES, BUDGET_TWO_PARTS } from "./budget-answers.ts";
import {
  CONFIRM_TEXT_MARKER,
  CONFIRM_TEXT_OPENING,
  WHATSAPP_BUSINESS_NUMBER,
  WHATSAPP_HREF,
  businessChatHref,
  businessWhatsAppNumber,
  confirmCallWhatsAppHref,
  homeTalkHref,
  isConfirmSentence,
  openOnTap,
  reportsWhatsAppHref,
  partnerInviteHref,
} from "./business-whatsapp.ts";
import { isPayLinkAsk, payLink } from "./pay-link.ts";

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
  assert.match(page, /confirmCallWhatsAppHref\(name, date, time, process\.env\.NEXT_PUBLIC_WHATSAPP_NUMBER, booksPage\)/);
  assert.match(page, /onClick=\{\(e\) => openOnTap\(e, confirmHref\(dispName, dispDate, dispTime, booksPage\)\)\}/);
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
  const button = flat.indexOf("openOnTap(e, confirmHref(dispName, dispDate, dispTime, booksPage))");
  const line = "Your Meet link comes on WhatsApp 1 hour before. It is also in your email.";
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

// 28-Dec-2026, changed on purpose (owner): the amount is the range she chose in
// the quiz, where every message used to say ₹20,000.
const HOME_HEALTH = /thyroid|weight|\bfat\b|\bkg\b|kilo|pcos|hormon|health|report|blood|\btsh\b|tablet|medicine|doctor|diagnos|disease|diet|\blose\b|\b(he|him|husband)\b|[\u2013\u2014]/i;

test("the message she sends home from the score screen: her range, word for word, no number, no health word", () => {
  const said = {
    "₹20,000 to ₹30,000": "I am thinking of 3 months of coaching with Swapnil. I can invest ₹20,000 to ₹30,000. It can be paid in 2 parts. Can we talk about it today?",
    "₹30,000 to ₹50,000": "I am thinking of 3 months of coaching with Swapnil. I can invest ₹30,000 to ₹50,000. It can be paid in 2 parts. Can we talk about it today?",
    "₹50,000 or more": "I am thinking of 3 months of coaching with Swapnil. I can invest ₹50,000 or more. It can be paid in 2 parts. Can we talk about it today?",
  };
  assert.deepEqual(Object.keys(said), [...BUDGET_RANGES], "every range the quiz offers is read here");
  for (const [range, message] of Object.entries(said)) {
    const href = homeTalkHref(range);
    assert.ok(href.startsWith("https://wa.me/?text="), "she picks the contact: no number in the link");
    const text = decodeURIComponent(href.split("?text=")[1]);
    assert.equal(text, message);
    assert.equal(href.split("%E2%82%B9").length, range.split("₹").length, "each rupee sign as wa.me takes it");
    assert.match(href, /^[\x21-\x7e]+$/, "nothing in the link is left unencoded");
    assert.doesNotMatch(text, HOME_HEALTH);
    assert.doesNotMatch(text, /\d{10}/, "no phone number");
  }
  assert.ok(homeTalkHref("₹20,000 to ₹30,000").includes("%E2%82%B920%2C000%20to%20%E2%82%B930%2C000"));
});

test("the message she sends home names no amount unless her answer is one of the ranges", () => {
  const older = ["I can invest ₹50,000", "I can invest ₹30,000", "I can invest ₹15,000", "I'll decide on the call"];
  const near = ["₹20,000", "₹20,000 to ₹30,000 ", "₹50,000 or more, Meera, 9876543210"];
  for (const other of [undefined, null, "", BUDGET_NOT_NOW, BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS, BUDGET_DISCUSS, ...older, ...near]) {
    const href = homeTalkHref(other);
    assert.ok(href.startsWith("https://wa.me/?text="));
    const text = decodeURIComponent(href.split("?text=")[1]);
    assert.equal(
      text,
      "I am thinking of 3 months of coaching with Swapnil. It can be paid in 2 parts. Can we talk about it today?",
      String(other),
    );
    assert.doesNotMatch(text, HOME_HEALTH);
  }
});

// ── The hrefs in the page hold no words (25-Dec-2026) ───────────────────────

/** A stand-in document whose links record what they were when clicked. */
function withDocument(click: () => void, run: (opened: Record<string, string>[]) => void) {
  const opened: Record<string, string>[] = [];
  const g = globalThis as { document?: unknown };
  const before = g.document;
  g.document = {
    createElement: (tag: string) => {
      const link: Record<string, unknown> = { tag };
      link.click = () => { click(); opened.push({ ...link } as Record<string, string>); };
      return link;
    },
  };
  try { run(opened); } finally { if (before === undefined) delete g.document; else g.document = before; }
}

test("the chat href names the business number and nothing else", () => {
  assert.equal(businessChatHref(""), `https://wa.me/${WHATSAPP_BUSINESS_NUMBER}`);
  assert.equal(businessChatHref("447700900123"), "https://wa.me/447700900123");
  assert.equal(WHATSAPP_HREF, "https://wa.me/");
});

test("a tap opens the full link once, in a new tab, and stops the plain one", () => {
  const full = confirmCallWhatsAppHref("Meera", "1 Dec", "10:00 am", "");
  withDocument(() => {}, (opened) => {
    let stopped = 0;
    openOnTap({ preventDefault: () => { stopped++; } }, full);
    assert.equal(opened.length, 1);
    assert.deepEqual(
      { tag: opened[0].tag, href: opened[0].href, target: opened[0].target, rel: opened[0].rel },
      { tag: "a", href: full, target: "_blank", rel: "noopener noreferrer" },
    );
    assert.equal(stopped, 1);
  });
});

test("when the full link cannot be opened, the tap keeps the page's own link", () => {
  withDocument(() => { throw new Error("blocked"); }, () => {
    let stopped = 0;
    assert.doesNotThrow(() => openOnTap({ preventDefault: () => { stopped++; } }, "https://wa.me/1?text=x"));
    assert.equal(stopped, 0);
  });
});

test("no href in the booked page is built from her name, date or time", () => {
  const page = readFileSync(join(import.meta.dirname, "..", "app/booking-confirmed/page.tsx"), "utf8");
  const hrefs = [...page.matchAll(/href=\{([^}]*)\}/g)].map((m) => m[1]);
  assert.deepEqual(hrefs, ["CALENDAR_HREF", "CHAT_HREF", "CHAT_HREF", "WHATSAPP_HREF"]);
  assert.match(page, /const CHAT_HREF = businessChatHref\(process\.env\.NEXT_PUBLIC_WHATSAPP_NUMBER\);/);
  assert.equal(page.split("openOnTap(e, ").length - 1, 4, "the calendar, the reports, the invite and the confirm");
});

test("the confirm message can carry the page where her books open after the call, and is still the confirm sentence", () => {
  const page = payLink("dq_1766900000000_aaaaaa");
  const text = (booksPage?: string) => new URL(confirmCallWhatsAppHref("Test", "Monday, 4 January 2027", "7:00 PM", undefined, booksPage)).searchParams.get("text")!;
  assert.equal(text(page), `${text()}\nMy books after the call: ${page}`);
  assert.ok(isConfirmSentence(text(page)) && !isPayLinkAsk(text(page)));
  assert.match(text(page), /^[\x20-\x7e\n]+$/);
});
