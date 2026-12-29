/** lib/pay-link.ts: her own payment link, and the WhatsApp sentence that asks for it. */
import test from "node:test";
import assert from "node:assert/strict";
import { isPayLinkAsk, payLink, payLinkAsk, payLinkAskRef } from "./pay-link.ts";

const LEAD = "dq_1766900000000_aaaaaa";

test("her link is on the www site, carries only her lead id, and works with nothing saved on the phone", () => {
  assert.equal(payLink(LEAD), `https://www.swapnilumbarkarfitness.in/session-booked?leadId=${LEAD}`);
});

test("the ready sentence is recognised, with her lead id, also when she edits it", () => {
  assert.equal(isPayLinkAsk(payLinkAsk(LEAD)), true);
  assert.equal(payLinkAskRef(payLinkAsk(LEAD)), LEAD);
  assert.equal(isPayLinkAsk("please send my payment link"), true);
  assert.equal(payLinkAskRef("please send my payment link"), "");
  assert.equal(payLinkAskRef(`Ref: ${LEAD}`), LEAD);
});

test("other messages are not read as that ask", () => {
  for (const t of ["", "Hi", "I made the payment", "How much is it?", "link", "Ref: x"]) assert.equal(isPayLinkAsk(t), false, t);
});
