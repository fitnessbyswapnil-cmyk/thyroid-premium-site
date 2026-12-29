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
  assert.equal(isPayLinkAsk("payment link for the 60 minute call please"), true);
  assert.equal(payLinkAskRef("payment link for the 60 minute call please"), "");
  assert.equal(payLinkAskRef(`Ref: ${LEAD}`), LEAD);
});

test("other messages are not read as that ask", () => {
  const coaching = ["please send the payment link", "Yes, send me the payment link for the coaching", "On the call you said you will send the payment link"];
  const refs = ["Paid 10,000 by UPI. UPI Ref: 512345678901", "Lab Ref: 2214587 report attached", "Ref: CFPay_fat-loss-5900"];
  for (const t of [...refs, "", "Hi", "I made the payment", "How much is it?", "link", "Ref: x", ...coaching]) assert.equal(isPayLinkAsk(t), false, t);
});
