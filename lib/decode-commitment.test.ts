import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DECIDES_ALONE,
  PARTNER_ON_CALL_OPTIONS,
  needsPartnerQuestion,
  normalizePartnerOnCall,
  partnerAskedAfter,
  partnerOnCallValue,
  talksAtHomeFirst,
  withAnswer,
} from "./decode-commitment.ts";
import { BUDGET_ANSWERS, BUDGET_DISCUSS, BUDGET_NOT_NOW, BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS } from "./budget-answers.ts";

const SHARED = "No, I need to discuss it with my spouse or family";

test("the follow-up is shown only when the decision is shared", () => {
  assert.equal(needsPartnerQuestion(SHARED), true);
  assert.equal(needsPartnerQuestion(DECIDES_ALONE), false);
});

test("an unanswered Q9 shows nothing, because she has not said the decision is shared", () => {
  assert.equal(needsPartnerQuestion(""), false);
  assert.equal(needsPartnerQuestion("   "), false);
  assert.equal(needsPartnerQuestion(undefined), false);
  assert.equal(needsPartnerQuestion(null), false);
});

test("each option label maps to the short value the sheet stores", () => {
  assert.deepEqual(
    PARTNER_ON_CALL_OPTIONS.map((o) => o.value),
    ["yes", "unsure", "no"],
  );
  assert.equal(normalizePartnerOnCall("Yes, I can bring them"), "yes");
  assert.equal(normalizePartnerOnCall("Not sure, I will try"), "unsure");
  assert.equal(normalizePartnerOnCall("No, I will come alone"), "no");
});

test("a value already in short form reads back unchanged, in any casing", () => {
  assert.equal(normalizePartnerOnCall("yes"), "yes");
  assert.equal(normalizePartnerOnCall("UNSURE"), "unsure");
  assert.equal(normalizePartnerOnCall(" No "), "no");
});

test("anything unrecognised becomes empty rather than being guessed at", () => {
  assert.equal(normalizePartnerOnCall("maybe later"), "");
  assert.equal(normalizePartnerOnCall(""), "");
  assert.equal(normalizePartnerOnCall(undefined), "");
});

test("a woman who decides alone stores nothing, even if an answer somehow arrives", () => {
  assert.equal(partnerOnCallValue({ decision: DECIDES_ALONE }, "Yes, I can bring them"), "");
  assert.equal(partnerOnCallValue({ decision: DECIDES_ALONE }, ""), "");
  for (const budget of [BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS, BUDGET_NOT_NOW, "I can invest ₹15,000"]) {
    assert.equal(partnerOnCallValue({ budget, decision: DECIDES_ALONE }, "Yes, I can bring them"), "", budget);
  }
  // An empty Q9 is the legacy lead: the question did not exist when she answered.
  assert.equal(partnerOnCallValue({ decision: "" }, "Yes, I can bring them"), "");
  assert.equal(partnerOnCallValue({}, "Yes, I can bring them"), "");
});

test("a shared decision stores whichever of the three she tapped", () => {
  assert.equal(partnerOnCallValue({ decision: SHARED }, "Yes, I can bring them"), "yes");
  assert.equal(partnerOnCallValue({ decision: SHARED }, "Not sure, I will try"), "unsure");
  assert.equal(partnerOnCallValue({ decision: SHARED }, "No, I will come alone"), "no");
});

// ── "Yes, after I discuss it at home" to the budget question (24-Dec-2026) ──

test("the question comes straight after the first answer that calls for it, and only once", () => {
  assert.equal(partnerAskedAfter({ budget: BUDGET_DISCUSS }), "budget");
  assert.equal(partnerAskedAfter({ budget: BUDGET_DISCUSS, decision: SHARED }), "budget", "the decision question does not ask it again");
  assert.equal(partnerAskedAfter({ budget: BUDGET_DISCUSS, decision: DECIDES_ALONE }), "budget");
  for (const budget of BUDGET_ANSWERS.filter((b) => b !== BUDGET_DISCUSS)) {
    assert.equal(partnerAskedAfter({ budget }), null, budget);
    assert.equal(partnerAskedAfter({ budget, decision: SHARED }), "decision", budget);
    assert.equal(partnerAskedAfter({ budget, decision: DECIDES_ALONE }), null, budget);
  }
  assert.equal(partnerAskedAfter({}), null);
});

test("her answer after the budget question is stored even when she says she decides alone", () => {
  for (const decision of [DECIDES_ALONE, SHARED]) {
    assert.equal(partnerOnCallValue({ budget: BUDGET_DISCUSS, decision }, "Yes, I can bring them"), "yes", decision);
    assert.equal(partnerOnCallValue({ budget: BUDGET_DISCUSS, decision }, "No, I will come alone"), "no", decision);
  }
  assert.equal(partnerOnCallValue({ budget: BUDGET_DISCUSS, decision: DECIDES_ALONE }, undefined), "", "asked, not answered");
});

test("changing an answer drops a partner answer whose question moved or went away", () => {
  const YES = "Yes, I can bring them";
  const asked = { budget: BUDGET_DISCUSS, decision: SHARED, partner: YES };
  // Same place: the answer stays.
  assert.equal(withAnswer(asked, "budget", BUDGET_DISCUSS).partner, YES);
  assert.equal(withAnswer(asked, "decision", DECIDES_ALONE).partner, YES);
  assert.equal(withAnswer(asked, "timing", "This week").partner, YES);
  // The budget no longer asks it. The decision question will, so she is asked there.
  const moved = withAnswer(asked, "budget", BUDGET_ONE_PAYMENT);
  assert.equal("partner" in moved, false);
  assert.equal(partnerAskedAfter(moved), "decision");
  // Nothing asks it any more: gone, not stored.
  assert.equal("partner" in withAnswer({ ...asked, decision: DECIDES_ALONE }, "budget", BUDGET_TWO_PARTS), false);
  assert.equal("partner" in withAnswer({ budget: BUDGET_ONE_PAYMENT, decision: SHARED, partner: YES }, "decision", DECIDES_ALONE), false);
  // It moves up to the budget question: she is asked there.
  assert.equal("partner" in withAnswer({ budget: BUDGET_ONE_PAYMENT, decision: SHARED, partner: YES }, "budget", BUDGET_DISCUSS), false);
  assert.deepEqual(asked, { budget: BUDGET_DISCUSS, decision: SHARED, partner: YES }, "her earlier answers are not changed in place");
});

// ── "Talk at home first." under her score (27-Dec-2026) ─────────────────────

test("only a woman who can book and will come alone is asked to talk at home first, until she asks for the times", () => {
  const ask = (answer: string | undefined, over: Partial<Parameters<typeof talksAtHomeFirst>[0]> = {}) =>
    talksAtHomeFirst({ canBook: true, asked: { decision: SHARED }, answer, talked: false, ...over });
  for (const { value, label } of PARTNER_ON_CALL_OPTIONS) assert.equal(ask(label), value === "no", label);
  assert.equal(ask("No, I will come alone", { asked: { budget: BUDGET_DISCUSS } }), true, "asked after the budget question too");
  assert.equal(ask("No, I will come alone", { talked: true }), false, "she asked for the times");
  assert.equal(ask("No, I will come alone", { canBook: false }), false, "gated, or already booked");
  assert.equal(ask("No, I will come alone", { asked: { decision: DECIDES_ALONE } }), false, "never asked: she decides alone");
  assert.equal(ask(undefined), false);
  assert.equal(ask(undefined, { asked: {} }), false, "back on her link: no answers on this phone");
});
