/**
 * The written promise (WP-A11, OFF-02): one promise, the same words wherever
 * it is said.
 *
 * lib/legal/promise.ts is where it is typed. These tests pin the two
 * sentences word for word, hold the Terms of Service v1.1 to the full one,
 * and hold the short form to the same three numbers. The page's and the
 * summary's own tests (lib/decode-landing.test.ts, lib/summary-html.test.ts)
 * check that each prints it from the constant.
 *
 * The words are the owner's and the lawyer's. A test here that fails after an
 * edit to promise.ts is doing its job: a change to the promise is a new Terms
 * version, not a reworded constant.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { PROMISE, PROMISE_EXTRA_WEEKS, PROMISE_KG, PROMISE_SHORT, PROMISE_WEEKS } from "./promise.ts";
import { TERMS_V1_0_MD } from "./terms-v1-0.ts";
import { TERMS_V1_1_MD } from "./terms-v1-1.ts";
import { REFUND_V1_1_MD } from "./refund-v1-1.ts";
import { markdownToHtml } from "./markdown.ts";

const count = (text: string, needle: string) => text.split(needle).length - 1;

test("the promise, word for word", () => {
  assert.equal(
    PROMISE,
    "Follow the plan and log it: your meals, your walks, your weekly check-in. " +
      "If you do that for 12 weeks and have not lost at least 5 kg, I coach you for 4 more weeks at no cost. " +
      "No refund, no fine print beyond this. Your medicine and dose stay with your doctor.",
  );
  assert.equal(
    PROMISE_SHORT,
    "Follow the plan and log it. If you have not lost 5 kg in 12 weeks, I coach you 4 more weeks at no cost.",
  );
  assert.deepEqual([PROMISE_WEEKS, PROMISE_KG, PROMISE_EXTRA_WEEKS], [12, 5, 4]);
});

test("the short form carries the same three numbers as the full promise, and no others", () => {
  const numbers = (text: string) => (text.match(/\d+/g) ?? []).map(Number).sort((a, b) => a - b);
  const expected = [PROMISE_EXTRA_WEEKS, PROMISE_KG, PROMISE_WEEKS].sort((a, b) => a - b);
  assert.deepEqual(numbers(PROMISE), expected);
  assert.deepEqual(numbers(PROMISE_SHORT), expected);
  // Each number with its own unit, in both.
  for (const text of [PROMISE, PROMISE_SHORT]) {
    assert.ok(text.includes(`${PROMISE_KG} kg`), "the kilograms");
    assert.ok(text.includes(`${PROMISE_WEEKS} weeks`), "the weeks she follows the plan");
    assert.ok(text.includes(`${PROMISE_EXTRA_WEEKS} more weeks at no cost`), "the weeks he adds");
  }
  // Both open on the same condition, which is hers to meet.
  assert.ok(PROMISE.startsWith("Follow the plan and log it"));
  assert.ok(PROMISE_SHORT.startsWith("Follow the plan and log it"));
});

test("it promises more coaching, never a result, and leaves medicine with her doctor", () => {
  // The last sentence stays: this is a promise of the service, not of a
  // medical outcome.
  assert.ok(PROMISE.endsWith("Your medicine and dose stay with your doctor."));
  assert.ok(PROMISE.includes("No refund, no fine print beyond this."));
  for (const text of [PROMISE, PROMISE_SHORT]) {
    assert.doesNotMatch(text, /guarantee|refundable|money back|pay the rest|results gate/i);
    assert.doesNotMatch(text, /\b(heal|cure|reverse|reversal|treat|diagnos)/i);
    assert.doesNotMatch(text, /₹|\bRs\b/, "no price in the promise");
    assert.equal(count(text, "at no cost"), 1, "the remedy is said once");
  }
});

test("the Terms of Service v1.1 carry the promise word for word, once, as clause 15.4", () => {
  assert.equal(count(TERMS_V1_1_MD, PROMISE), 1, "the full promise, exactly once");
  assert.ok(
    TERMS_V1_1_MD.includes(`\n15.4 The Company makes this promise to the Client: "${PROMISE}"\n`),
    "clause 15.4 is the promise in quotation marks and nothing after it",
  );
  // Beside the clause that says no result is guaranteed, which is unchanged.
  const at152 = TERMS_V1_1_MD.indexOf("15.2 The Company does not guarantee any specific outcome");
  const at154 = TERMS_V1_1_MD.indexOf("15.4 The Company makes this promise");
  const at16 = TERMS_V1_1_MD.indexOf("## 16. Assumption of Risk");
  assert.ok(at152 > -1 && at152 < at154 && at154 < at16, "15.4 sits in section 15, after 15.2");
  // Version 1.0 never made it, and never will: that file is frozen.
  assert.equal(count(TERMS_V1_0_MD, "Follow the plan"), 0);
  // The No-Refund Policy does not repeat it.
  assert.equal(count(REFUND_V1_1_MD, "Follow the plan"), 0);
  // And the page that shows the Terms prints it whole: the renderer keeps
  // every character of the clause.
  const html = markdownToHtml(TERMS_V1_1_MD);
  const escaped = PROMISE.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  assert.equal(count(html.replace(/&quot;/g, '"'), escaped), 1, "the rendered Terms carry the promise once");
});
