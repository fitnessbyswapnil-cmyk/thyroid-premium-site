/**
 * lib/phone-check.ts: the one rule for "a number WhatsApp can reach her on"
 * (QZ-04), tested both ways. Every number here is made up.
 * Run: `npm test`
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  NUMBER_CHANGE_WINDOW_MINUTES,
  indianMobileDigits,
  isIndianMobile,
  maskIndianMobile,
  phoneProblem,
} from "./phone-check.ts";
import { WELCOME_DELAY_MINUTES } from "./welcome-plan.ts";

// ── The rule, both ways ─────────────────────────────────────────────────────

test("lets through: ten digits that start 6 to 9", () => {
  for (const ok of ["9876543210", "6000000001", "7000000002", "8999999990", "9999900001"]) {
    assert.equal(isIndianMobile(ok), true, ok);
  }
});

test("refuses: a wrong first digit, one digit repeated, the wrong length, or nothing", () => {
  for (const bad of ["5876543210", "1234567890", "9999999999", "987654321", "98765432100", ""]) {
    assert.equal(isIndianMobile(bad), false, JSON.stringify(bad));
  }
  // Every repeated digit, including the ones that start 6 to 9.
  for (const d of "0123456789") assert.equal(isIndianMobile(d.repeat(10)), false, d.repeat(10));
  // The rule reads bare digits only: formatting is the caller's to remove.
  for (const bad of ["98765 43210", "+919876543210", "919876543210", "98765-43210", " 9876543210", "98765432a0"]) {
    assert.equal(isIndianMobile(bad), false, JSON.stringify(bad));
  }
  // A value that is not a string never passes, whatever it holds.
  for (const bad of [9876543210, null, undefined, {}, ["9876543210"]]) {
    assert.equal(isIndianMobile(bad as unknown as string), false, JSON.stringify(bad));
  }
});

// ── What she typed, as digits ───────────────────────────────────────────────

/** The gate's own reading of her number before this module existed. */
const before = (typed: string): string => {
  const digits = typed.replace(/\D/g, "");
  return digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
};

test("a valid number comes out as the same ten digits the gate always posted", () => {
  const typed = [
    "9876543210",
    "98765 43210",
    "98765-43210",
    "+91 98765 43210",
    "+919876543210",
    "919876543210",
    " 6000000001 ",
    "(700) 000-0002",
  ];
  for (const t of typed) {
    const digits = indianMobileDigits(t);
    assert.equal(digits, before(t), `same reading as before for ${JSON.stringify(t)}`);
    assert.equal(isIndianMobile(digits), true, JSON.stringify(t));
    assert.match(digits, /^\d{10}$/);
  }
  // The same number in every format is one number.
  assert.equal(new Set(typed.slice(0, 6).map(indianMobileDigits)).size, 1);
});

test("nothing is repaired: a number that is wrong stays wrong after the formatting is removed", () => {
  const typed = ["987654321", "98765432100", "09876543210", "+1 415 000 0000", "12345 67890", "99999 99999", "91 99999 99999", "", "   ", "abc"];
  for (const t of typed) {
    assert.equal(indianMobileDigits(t), before(t), `same reading as before for ${JSON.stringify(t)}`);
    assert.equal(isIndianMobile(indianMobileDigits(t)), false, JSON.stringify(t));
  }
  // 91 comes off only a twelve-digit number: a ten-digit number that starts
  // with 91 is a whole number and is left alone.
  assert.equal(indianMobileDigits("9100000001"), "9100000001");
  assert.equal(indianMobileDigits("919100000001"), "9100000001");
  // A body field that is not text gives no digits, so it can never pass.
  for (const raw of [null, undefined, {}, [], true]) assert.equal(indianMobileDigits(raw), "", JSON.stringify(raw));
  assert.equal(indianMobileDigits(9876543210), "9876543210", "a number typed as a JSON number is still read");
});

// ── The log line's reason ───────────────────────────────────────────────────

test("the reason for a refusal is a category, never the number", () => {
  assert.equal(phoneProblem("9876543210"), "");
  assert.equal(phoneProblem(""), "empty");
  assert.equal(phoneProblem("987654321"), "length");
  assert.equal(phoneProblem("98765432100"), "length");
  assert.equal(phoneProblem("5876543210"), "prefix");
  assert.equal(phoneProblem("9999999999"), "repeated");
  assert.equal(phoneProblem("1111111111"), "repeated");
  for (const d of ["", "987654321", "5876543210", "9999999999"]) assert.doesNotMatch(phoneProblem(d), /\d/);
});

// ── Her number shown back ───────────────────────────────────────────────────

test("the number is shown back as its first two and last two digits, and only when it passes", () => {
  assert.equal(maskIndianMobile("9876543210"), "98xxxxxx10");
  assert.equal(maskIndianMobile("6000000001"), "60xxxxxx01");
  assert.equal(maskIndianMobile("9876543210").length, 10);
  // Six of her ten digits never reach the screen.
  assert.ok(!maskIndianMobile("9876543210").includes("765432"));
  for (const bad of ["", "987654321", "5876543210", "9999999999", "98765 43210"]) {
    assert.equal(maskIndianMobile(bad), "", JSON.stringify(bad));
  }
});

// ── "Change it" closes before her result message can go ─────────────────────

test("the change window ends at least two minutes before the queued result is sent", () => {
  assert.ok(Number.isInteger(NUMBER_CHANGE_WINDOW_MINUTES) && NUMBER_CHANGE_WINDOW_MINUTES > 0);
  assert.ok(
    NUMBER_CHANGE_WINDOW_MINUTES + 2 <= WELCOME_DELAY_MINUTES,
    "a correction made inside the window must reach her row before the result message is due",
  );
});
