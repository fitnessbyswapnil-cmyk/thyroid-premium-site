/**
 * The booking card asks only for what is still missing (QZ-06).
 *
 * The rule itself is called directly, both ways: it drops a field she has
 * already given, and it keeps every field nothing upstream supplied. The
 * wiring (the card reads the rule, shows what it holds on one line with a
 * "Change" control, and never checks a number it did not ask for) is checked
 * in the source, because the risk is a later edit quietly putting the second
 * ask back.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BOOKING_FIELDS, bookingFieldsToAsk } from "./booking-fields.ts";

const ROOT = resolve(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
/** Code and copy only: block comments (JSX ones too) and // line comments go. */
const code = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const CARD = read("app/schedule/ScheduleClient.tsx");
const QUIZ = read("app/decode/DecodeQuiz.tsx");

// ── the rule, both ways ─────────────────────────────────────────────────────

test("name and number already given: only the email is asked", () => {
  assert.deepEqual(bookingFieldsToAsk({ hasName: true, hasPhone: true, hasLeadId: true }), ["email"]);
  // The lead id changes nothing here: both are on the device either way.
  assert.deepEqual(bookingFieldsToAsk({ hasName: true, hasPhone: true, hasLeadId: false }), ["email"]);
});

test("back on her link (a lead, no number on this device): only the email is asked", () => {
  assert.deepEqual(bookingFieldsToAsk({ hasName: true, hasPhone: false, hasLeadId: true }), ["email"]);
});

test("nothing known and no lead: all three are asked", () => {
  assert.deepEqual(bookingFieldsToAsk({ hasName: false, hasPhone: false, hasLeadId: false }), ["name", "phone", "email"]);
});

test("a lead never hides a name the device does not hold", () => {
  // Her link's first name did not arrive (the lookup failed). The number
  // stays un-asked, because her row holds it; the name is asked.
  assert.deepEqual(bookingFieldsToAsk({ hasName: false, hasPhone: false, hasLeadId: true }), ["name", "email"]);
});

test("without a lead, a missing number is always asked", () => {
  // No lead means no row to find her number on.
  assert.deepEqual(bookingFieldsToAsk({ hasName: true, hasPhone: false, hasLeadId: false }), ["phone", "email"]);
});

test("the email is asked in every case, and nothing outside the three is", () => {
  for (const hasName of [true, false]) {
    for (const hasPhone of [true, false]) {
      for (const hasLeadId of [true, false]) {
        const ask = bookingFieldsToAsk({ hasName, hasPhone, hasLeadId });
        assert.ok(ask.includes("email"), "Cal.com needs her email for the invite");
        for (const field of ask) assert.ok(BOOKING_FIELDS.includes(field));
        assert.equal(new Set(ask).size, ask.length, "no field twice");
      }
    }
  }
});

// ── the card reads the rule ─────────────────────────────────────────────────

test("the card takes its fields from the rule, with the shared number check", () => {
  assert.match(CARD, /import \{ bookingFieldsToAsk \} from "@\/lib\/booking-fields";/);
  assert.match(CARD, /import \{ indianMobileDigits, isIndianMobile, maskIndianMobile \} from "@\/lib\/phone-check";/);
  assert.match(
    CARD,
    /const ask = bookingFieldsToAsk\(\{ hasName: !!knownName, hasPhone, hasLeadId: !!existingLeadId \}\);/,
  );
  // "Known" is what the caller handed in, never what she is typing: a field
  // must not fold away under her fingers.
  assert.match(CARD, /const knownName = \(initial\?\.name \?\? ""\)\.trim\(\);/);
  assert.match(CARD, /const hasPhone = isIndianMobile\(indianMobileDigits\(initial\?\.phone\)\);/);
});

test("the email label says what the email is for", () => {
  assert.match(CARD, /<label style=\{labelCss\} htmlFor="sch-email">Email for your calendar invite<\/label>/);
  assert.doesNotMatch(code(CARD), /htmlFor="sch-email">Email<\/label>/);
});

test("what she already gave is one read-only line with a Change control", () => {
  const live = code(CARD);
  const at = live.indexOf("{heldLine ? (");
  assert.ok(at > -1, "the read-only line was not found; rewrite this test, do not delete it");
  const block = live.slice(at, live.indexOf(") : null}", at));
  // One control, labelled with the one word, and it opens the inputs.
  assert.match(block, /<button\s+type="button" onClick=\{\(\) => setEditing\(true\)\}/);
  assert.match(block, />\s*Change\s*<\/button>/);
  assert.equal((live.match(/>\s*Change\s*<\/button>/g) ?? []).length, 1);
  // The line holds her name and her number with the middle digits hidden,
  // and its text is marked to be masked in session recordings.
  assert.match(live, /maskIndianMobile\(indianMobileDigits\(f\.phone\)\)/);
  assert.match(block, /<p data-clarity-mask="true"/);
  // It sits above the email field, where the name field was.
  assert.ok(at < live.indexOf('htmlFor="sch-email"'));
});

test("an input shows only when its field is asked, or after Change", () => {
  const live = code(CARD);
  assert.match(live, /const showName = editing \|\| ask\.includes\("name"\);/);
  assert.match(live, /const showPhone = ask\.includes\("phone"\) \|\| \(editing && hasPhone\);/);
  assert.match(live, /\{showName \? \(\s*<div[^>]*>\s*<label style=\{labelCss\} htmlFor="sch-name">/);
  assert.match(live, /\{showPhone \? \(\s*<div[^>]*>\s*<label style=\{labelCss\} htmlFor="sch-phone">/);
  // The email field is never behind a condition.
  const email = live.indexOf('htmlFor="sch-email"');
  assert.doesNotMatch(live.slice(live.lastIndexOf("\n\n", email), email), /\? \(/);
});

test("a number the card did not ask for is not an error, and a number it holds is still checked", () => {
  const from = CARD.indexOf("const e: Partial<Record<keyof Form, string>> = {};");
  const to = CARD.indexOf('setFormErr("");', from);
  assert.ok(from > -1 && to > from, "the validation block was not found");
  const checks = CARD.slice(from, to);
  // Checked whenever the card holds a number (shown back, or asked for);
  // on her link it holds none.
  assert.match(CARD, /const phoneOnCard = hasPhone \|\| ask\.includes\("phone"\);/);
  assert.match(checks, /\n\s+if \(phoneOnCard && digits\.length < 10\) e\.phone = "Enter a 10-digit WhatsApp number";/);
  assert.doesNotMatch(checks, /\n\s+if \(digits\.length < 10\) e\.phone/);
  // The email stays required in every case.
  assert.match(checks, /\n\s+if \(!\/\^\[\^\\s@\]\+@\[\^\\s@\]\+\\\.\[\^\\s@\]\+\$\/\.test\(f\.email\.trim\(\)\)\) e\.email = "Please enter a valid email";/);
  assert.match(checks, /\n\s+if \(!f\.name\.trim\(\)\) e\.name = "Please enter your name";/);
  // A problem in a folded field opens it, so the message is never invisible.
  assert.match(checks, /if \(e\.name \|\| e\.phone\) setEditing\(true\);/);
});

test("a number that was never asked is never stored or carried", () => {
  // The form starts with a number only when the card will show it back or
  // ask for it; otherwise it starts empty, so nothing can ride along unseen.
  assert.match(CARD, /phone: phoneOnCard \? \(initial\?\.phone \?\? ""\) : "",/);
  // Her identity on the device is written only with a number in hand.
  assert.match(CARD, /\.\.\.\(phoneDigits && \{ phone: phoneDigits \}\),/);
  // /session-booked does the same with what the card stored, so a booking
  // from her link cannot blank a number this device already holds.
  const sb = read("app/session-booked/page.tsx");
  assert.match(
    sb,
    /persistUserIdentity\(\{ first_name: stored\.step1\.name, \.\.\.\(stored\.step1\.phone && \{ phone: stored\.step1\.phone \}\) \}\);/,
  );
  assert.doesNotMatch(sb, /persistUserIdentity\(\{ first_name: stored\.step1\.name, phone: stored\.step1\.phone \}\)/);
});

test("the quiz hands the card what the gate collected, and her link hands it a first name only", () => {
  // Two cards since 24-Dec-2026: with a report, and without one. The "not now"
  // screen, the third until then, offers no booking.
  const uses = (QUIZ.match(/<ScheduleClient\b/g) ?? []).length;
  assert.equal(uses, 2);
  assert.equal((QUIZ.match(/initial=\{resumeInit \?\? \{ name: gate\.name, phone: gate\.phone \}\}/g) ?? []).length, uses);
  assert.equal((QUIZ.match(/existingLeadId=\{leadId \|\| undefined\}/g) ?? []).length, uses);
  // Every card sends her answers with the booking, from the one object.
  assert.equal((QUIZ.match(/extraAnswers=\{bookingAnswers\}/g) ?? []).length, uses);
  // The link's lookup is not widened to make this work: first name only.
  assert.match(QUIZ, /const \[resumeInit, setResumeInit\] = useState<\{ name\?: string \} \| undefined>\(undefined\);/);
  assert.match(QUIZ, /if \(d\?\.firstName\) setResumeInit\(\{ name: d\.firstName \}\);/);
});
