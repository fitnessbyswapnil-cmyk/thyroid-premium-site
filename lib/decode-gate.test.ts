import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as gate from "./decode-gate.ts";
import {
  GATE_OUTCOME_HEADER,
  NURTURE_INSTAGRAM_URL,
  NURTURE_MONEY_ANSWER,
  NURTURE_MONEY_RETURN_PATH,
  NURTURE_TIMING_ANSWERS,
  gateOutcome,
  isMoneyGated,
  isNurtureGated,
  normalizeGateOutcome,
  offersBooking,
  savedGate,
} from "./decode-gate.ts";
import { BUDGET_ANSWERS, BUDGET_DISCUSS, BUDGET_NOT_NOW, BUDGET_ON_CALL, BUDGET_ONE_PAYMENT, BUDGET_RANGES, BUDGET_TWO_PARTS } from "./budget-answers.ts";
import { gatesOn } from "./test-support/gates-on.ts";

/** What the quiz offered from 24 to 28-Dec-2026, still on the sheet. */
const DEC24_PAYING = [BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS, BUDGET_DISCUSS];

/** The answers past leads hold, from before 24-Dec-2026. */
const OLD_PAYING = ["I can invest ₹50,000", "I can invest ₹30,000", "I can invest ₹15,000", "I'll decide on the call"];

const timing = (t: string | null | undefined) => gateOutcome({ timing: t });

test("both gates are off: every woman may book, whatever she answered", () => {
  assert.deepEqual(gate.GATES, { money: false, timing: false });
  for (const budget of [...BUDGET_ANSWERS, ...DEC24_PAYING, ...OLD_PAYING, "", undefined]) {
    for (const t of ["This week", "This month", "In a month or two", "Just exploring for now", "", undefined]) {
      assert.equal(gateOutcome({ budget, timing: t }), "eligible", `${budget}, ${t}`);
    }
  }
  // A row saved while the gates were on: her answers are read again. With no answer left, the saved outcome stands.
  assert.equal(savedGate({ timing: "This week", budget: NURTURE_MONEY_ANSWER, outcome: "nurture_money" }), "eligible");
  assert.equal(savedGate({ timing: "", budget: "", outcome: "nurture_money" }), "nurture_money");
});

test("what her phone kept holds her back only while that gate is on", () => {
  const { standingGate } = gate;
  for (const kept of ["nurture_money", "nurture_timing", "eligible"]) assert.equal(standingGate(kept), "eligible", kept);
  for (const none of ["", "junk", null, undefined]) assert.equal(standingGate(none), "");
  assert.equal(standingGate("nurture_money", { money: true, timing: false }), "nurture_money");
  assert.equal(standingGate("nurture_timing", { money: true, timing: false }), "eligible");
  assert.equal(standingGate("nurture_timing", { money: false, timing: true }), "nurture_timing");
});

test("each gate works alone", () => {
  const both = { budget: NURTURE_MONEY_ANSWER, timing: NURTURE_TIMING_ANSWERS[0] };
  assert.equal(gateOutcome(both, { money: true, timing: false }), "nurture_money");
  assert.equal(gateOutcome(both, { money: false, timing: true }), "nurture_timing");
  assert.equal(gateOutcome(both, { money: false, timing: false }), "eligible");
});

test("starting soon is eligible", () => {
  assert.equal(timing("This week"), "eligible");
  assert.equal(timing("This month"), "eligible");
});

test("starting in a month or two is eligible: she may pay and book", () => {
  assert.equal(timing("In a month or two"), "eligible");
});

test("only 'Just exploring for now' is stamped nurture_timing", gatesOn(() => {
  assert.deepEqual([...NURTURE_TIMING_ANSWERS], ["Just exploring for now"]);
  assert.equal(timing("Just exploring for now"), "nurture_timing");
}));

test("the gate points nowhere near the retired webinar (D7)", () => {
  // The not-now screen used to link /webinar?src=decode_nurture. Any string
  // this module exports is something the quiz can render or link to.
  for (const [name, value] of Object.entries(gate)) {
    if (typeof value === "string") assert.doesNotMatch(value, /webinar|masterclass/i, name);
  }
  assert.equal("NURTURE_DESTINATION" in gate, false, "the webinar destination is gone, not renamed");
});

test("the Instagram follow link is the owner's handle, over https", () => {
  assert.equal(NURTURE_INSTAGRAM_URL, "https://www.instagram.com/heal_thyroid_with_swapnil/");
});

test("an unanswered or unrecognised timing never gates", () => {
  // A gate that fires on missing data takes the next-morning nudge away
  // silently, for a renamed option or a dropped field, and nobody sees it.
  assert.equal(timing(""), "eligible");
  assert.equal(timing("   "), "eligible");
  assert.equal(timing(undefined), "eligible");
  assert.equal(timing(null), "eligible");
  assert.equal(timing("Some option nobody has written yet"), "eligible");
  assert.equal(gateOutcome({}), "eligible");
  assert.equal(gateOutcome(undefined), "eligible");
  assert.equal(gateOutcome(null), "eligible");
});

test("the answer is matched whatever the sheet did to its casing or spacing", gatesOn(() => {
  assert.equal(timing("  just exploring for now  "), "nurture_timing");
  assert.equal(timing("THIS WEEK"), "eligible");
  assert.equal(gateOutcome({ budget: "  NOT RIGHT NOW " }), "nurture_money");
}));

// ── The money gate: "Not right now" to the budget question (7-Dec-2026) ─────

test('"Not right now" to the budget question is stamped nurture_money', gatesOn(() => {
  assert.equal(NURTURE_MONEY_ANSWER, "Not right now");
  assert.equal(NURTURE_MONEY_ANSWER, BUDGET_NOT_NOW, "the gate and the quiz use one wording");
  assert.equal(gateOutcome({ budget: "Not right now" }), "nurture_money");
  for (const t of ["This week", "This month", "In a month or two", "Just exploring for now", "", undefined]) {
    assert.equal(gateOutcome({ budget: "Not right now", timing: t }), "nurture_money", String(t));
  }
}));

test("money beats timing when both apply", gatesOn(() => {
  for (const t of NURTURE_TIMING_ANSWERS) {
    assert.equal(gateOutcome({ budget: NURTURE_MONEY_ANSWER, timing: t }), "nurture_money", t);
  }
}));

test("every other budget answer, the three ranges and the old ones, leaves the decision to timing", gatesOn(() => {
  const paying = BUDGET_ANSWERS.filter((b) => b !== NURTURE_MONEY_ANSWER);
  assert.deepEqual(paying, ["₹20,000 to ₹30,000", "₹30,000 to ₹50,000", "₹50,000 or more", "I'll decide on the call"]);
  assert.deepEqual(paying, [...BUDGET_RANGES, BUDGET_ON_CALL]);
  assert.deepEqual(DEC24_PAYING, ["Yes, in one payment", "Yes, in 2 parts", "Yes, after I discuss it at home"]);
  for (const budget of [...paying, ...DEC24_PAYING, ...OLD_PAYING]) {
    assert.equal(gateOutcome({ budget }), "eligible", budget);
    assert.equal(gateOutcome({ budget, timing: "This week" }), "eligible", budget);
    assert.equal(gateOutcome({ budget, timing: "This month" }), "eligible", budget);
    assert.equal(gateOutcome({ budget, timing: "In a month or two" }), "eligible", budget);
    assert.equal(gateOutcome({ budget, timing: "Just exploring for now" }), "nurture_timing", budget);
  }
}));

test("an unknown or empty budget never gates: behaviour is unchanged", gatesOn(() => {
  // Legacy leads, other entry points and a renamed option must not lose the
  // booking because a budget field is missing or reads differently.
  for (const budget of [undefined, null, "", "   ", "Not now", "Not right now, maybe later", "Rs 0"]) {
    assert.equal(gateOutcome({ budget, timing: "This week" }), "eligible", String(budget));
    assert.equal(gateOutcome({ budget, timing: "Just exploring for now" }), "nurture_timing", String(budget));
  }
}));

test("the decision maker is still not part of this decision at all", () => {
  // The gate reads timing and budget only. A woman who needs to ask her
  // husband is describing a delay, not a refusal. Stated plainly so a future
  // edit that adds the decision maker has to delete a test to do it.
  const withDecision = { timing: "This week", budget: "I can invest ₹30,000", decision: "No, I need to discuss it with my spouse or family" };
  assert.equal(gateOutcome(withDecision), "eligible");
  const src = readFileSync(new URL("./decode-gate.ts", import.meta.url), "utf8");
  const type = src.slice(src.indexOf("export type GateAnswers = {"), src.indexOf("};", src.indexOf("export type GateAnswers = {")));
  assert.deepEqual([...type.matchAll(/^\s+(\w+)\?:/gm)].map((m) => m[1]).sort(), ["budget", "timing"]);
});

test("the money answer is verbatim the quiz's budget option", () => {
  const quiz = readFileSync(new URL("../app/decode/DecodeQuiz.tsx", import.meta.url), "utf8");
  const at = quiz.indexOf('id: "budget"');
  // Since 24-Dec-2026 the quiz, the gate and the scores read one list.
  const options = quiz.slice(quiz.indexOf("options: [", at), quiz.indexOf("]", quiz.indexOf("options: [", at)) + 1);
  assert.equal(options, "options: [...BUDGET_ANSWERS]");
  assert.match(quiz, /import \{ BUDGET_ANSWERS \} from "@\/lib\/budget-answers";/);
  assert.ok(BUDGET_ANSWERS.includes(NURTURE_MONEY_ANSWER), "the quiz must offer the exact answer the gate reads");
});

test("a money-gated woman is sent back to /decode, never to a booking or a price", () => {
  assert.equal(NURTURE_MONEY_RETURN_PATH, "/decode");
});

// ── The sheet cell ──────────────────────────────────────────────────────────

test("a Gate Outcome cell reads back as what was written", () => {
  assert.equal(normalizeGateOutcome("eligible"), "eligible");
  assert.equal(normalizeGateOutcome("nurture_timing"), "nurture_timing");
  assert.equal(normalizeGateOutcome(" NURTURE_TIMING "), "nurture_timing");
  assert.equal(normalizeGateOutcome("nurture_money"), "nurture_money");
  assert.equal(normalizeGateOutcome(" Nurture_Money "), "nurture_money");
});

test("a legacy row with no Gate Outcome column is not a gated row", () => {
  assert.equal(normalizeGateOutcome(""), "");
  assert.equal(normalizeGateOutcome(undefined), "");
  assert.equal(isNurtureGated(""), false);
  assert.equal(isNurtureGated(undefined), false);
  assert.equal(isNurtureGated(null), false);
  assert.equal(isNurtureGated("something else"), false);
  assert.equal(isMoneyGated(""), false);
  assert.equal(isMoneyGated(undefined), false);
  assert.equal(isMoneyGated(null), false);
  assert.equal(isMoneyGated("something else"), false);
});

test("only a row positively stamped nurture_timing is treated as not now by the cron", () => {
  assert.equal(isNurtureGated("nurture_timing"), true);
  assert.equal(isNurtureGated("eligible"), false);
  assert.equal(GATE_OUTCOME_HEADER, "Gate Outcome");
});

test("money and timing are separate checks, so the cron counts the two apart", () => {
  assert.equal(isNurtureGated("nurture_money"), false);
  assert.equal(isMoneyGated("nurture_money"), true);
  assert.equal(isMoneyGated("nurture_timing"), false);
  assert.equal(isMoneyGated("eligible"), false);
});

test("nobody the page gated is asked to book: both gated outcomes, and only those", () => {
  // Since 24-Dec-2026 a timing "not now" sees no booking either, so WhatsApp
  // treats her as it treats "Not right now".
  assert.equal(offersBooking("nurture_money"), false);
  assert.equal(offersBooking("nurture_timing"), false);
  assert.equal(offersBooking(" Nurture_Timing "), false);
  // A blank or unknown cell is a lead from before the column: as before.
  for (const cell of ["eligible", "", "   ", undefined, null, "something else"]) {
    assert.equal(offersBooking(cell), true, String(cell));
  }
});

test("a saved quiz is read by today's rule; the saved outcome counts only when no answer is left", gatesOn(() => {
  // Rows from 24 to 29-Dec-2026 hold "In a month or two" beside nurture_timing.
  assert.equal(savedGate({ timing: "In a month or two", budget: BUDGET_RANGES[0], outcome: "nurture_timing" }), "eligible");
  assert.equal(savedGate({ timing: "Just exploring for now", budget: "", outcome: "eligible" }), "nurture_timing");
  assert.equal(savedGate({ timing: "This week", budget: NURTURE_MONEY_ANSWER, outcome: "eligible" }), "nurture_money");
  for (const outcome of ["nurture_timing", "nurture_money"]) assert.equal(savedGate({ timing: "", budget: " ", outcome }), outcome);
  for (const outcome of ["", undefined, null, "junk", "eligible"]) assert.equal(savedGate({ outcome }), "eligible", String(outcome));
}));

test("no function keeps the strictest answer ever given: a newer quiz replaces an older one", () => {
  assert.equal("strictestGateOutcome" in gate, false);
});
