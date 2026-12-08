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
  EXPLORING_ANSWER,
  GATE_REOPENED,
  ROUTE_B_EXPLORING,
  gateOutcome,
  isBookingGated,
  isExploringGated,
  isMoneyGated,
  isNurtureGated,
  isReopenedGate,
  normalizeGateOutcome,
  nurtureTimingAnswers,
  strictestGateOutcome,
} from "./decode-gate.ts";
import { BUDGET_LABELS } from "./budget-bands.ts";
import { leadStatusFrom } from "./lead-lookup.ts";

const timing = (t: string | null | undefined) => gateOutcome({ timing: t });

test("starting soon is eligible", () => {
  assert.equal(timing("This week"), "eligible");
  assert.equal(timing("This month"), "eligible");
});

test("not starting yet is stamped nurture_timing", () => {
  assert.equal(timing("In a month or two"), "nurture_timing");
  assert.equal(timing("Just exploring for now"), "nurture_timing");
});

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

test("the answer is matched whatever the sheet did to its casing or spacing", () => {
  assert.equal(timing("  just exploring for now  "), "nurture_timing");
  assert.equal(timing("THIS WEEK"), "eligible");
  assert.equal(gateOutcome({ budget: "  NOT RIGHT NOW " }), "nurture_money");
});

// ── The money gate: "Not right now" to the budget question (7-Dec-2026) ─────

test('"Not right now" to the budget question is stamped nurture_money', () => {
  assert.equal(NURTURE_MONEY_ANSWER, "Not right now");
  assert.equal(gateOutcome({ budget: "Not right now" }), "nurture_money");
  assert.equal(gateOutcome({ budget: "Not right now", timing: "This week" }), "nurture_money");
});

test("money beats timing when both apply", () => {
  for (const t of NURTURE_TIMING_ANSWERS) {
    assert.equal(gateOutcome({ budget: NURTURE_MONEY_ANSWER, timing: t }), "nurture_money", t);
  }
});

test("every paying budget answer leaves the decision to timing, exactly as before", () => {
  // The three options the quiz offered until 9-Dec-2026, and every option it
  // offers today except the one that gates.
  const paying = [
    "I can invest ₹50,000", "I can invest ₹30,000", "I can invest ₹15,000", "I'll decide on the call",
    ...BUDGET_LABELS.filter((l) => l !== NURTURE_MONEY_ANSWER),
  ];
  assert.equal(BUDGET_LABELS.length - 1, 5, "five of today's six options do not gate");
  for (const budget of paying) {
    assert.equal(gateOutcome({ budget, timing: "This week" }), "eligible", budget);
    assert.equal(gateOutcome({ budget, timing: "This month" }), "eligible", budget);
    assert.equal(gateOutcome({ budget, timing: "In a month or two" }), "nurture_timing", budget);
    assert.equal(gateOutcome({ budget, timing: "Just exploring for now" }), "nurture_timing", budget);
  }
});

test("an unknown or empty budget never gates: behaviour is unchanged", () => {
  // Legacy leads, other entry points and a renamed option must not lose the
  // booking because a budget field is missing or reads differently.
  for (const budget of [undefined, null, "", "   ", "Not now", "Not right now, maybe later", "Rs 0"]) {
    assert.equal(gateOutcome({ budget, timing: "This week" }), "eligible", String(budget));
    assert.equal(gateOutcome({ budget, timing: "Just exploring for now" }), "nurture_timing", String(budget));
  }
});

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
  const options = quiz.slice(quiz.indexOf("options: [", at), quiz.indexOf("]", quiz.indexOf("options: [", at)));
  // Changed 9-Dec-2026 (QZ-02): the options are no longer typed in the quiz.
  // It spreads BUDGET_LABELS (lib/budget-bands.ts), whose last entry IS this
  // module's constant, so the quiz offers the exact answer the gate reads.
  assert.equal(options, "options: [...BUDGET_LABELS");
  assert.equal(BUDGET_LABELS.filter((l) => l === NURTURE_MONEY_ANSWER).length, 1, "offered exactly once");
  assert.equal(BUDGET_LABELS.at(-1), NURTURE_MONEY_ANSWER, "and it is the last option");
  assert.equal(gateOutcome({ budget: BUDGET_LABELS.at(-1) }), "nurture_money");
});

// ── Route B: "Just exploring for now" (QZ-03), behind a switch that is off ──

test("route B ships switched off", () => {
  // Turning this on is the owner's decision, and only once the WhatsApp video
  // and the READY reply exist. Change this line in the same commit, on purpose.
  assert.equal(ROUTE_B_EXPLORING, false);
  assert.equal(EXPLORING_ANSWER, "Just exploring for now");
  const quiz = readFileSync(new URL("../app/decode/DecodeQuiz.tsx", import.meta.url), "utf8");
  assert.ok(quiz.includes(`"${EXPLORING_ANSWER}"`), "the quiz must offer the exact answer route B reads");
});

test("route B guard, switch OFF: 'Just exploring for now' is a timing 'not now' exactly as before, and keeps her booking", () => {
  assert.equal(gateOutcome({ timing: EXPLORING_ANSWER }, false), "nurture_timing");
  assert.equal(gateOutcome({ timing: "In a month or two" }, false), "nurture_timing");
  assert.equal(gateOutcome({ timing: "This week" }, false), "eligible");
  assert.deepEqual(nurtureTimingAnswers(false), ["In a month or two", "Just exploring for now"]);
  // With no second argument the switch as shipped decides: off.
  assert.equal(gateOutcome({ timing: EXPLORING_ANSWER }), "nurture_timing");
  assert.deepEqual(NURTURE_TIMING_ANSWERS, ["In a month or two", "Just exploring for now"]);
  // Off, nothing the quiz can answer is stamped nurture_exploring.
  for (const t of ["This week", "This month", "In a month or two", "Just exploring for now", "", undefined]) {
    for (const budget of [...BUDGET_LABELS, "", undefined]) {
      assert.notEqual(gateOutcome({ timing: t, budget }, false), "nurture_exploring", `${t} / ${budget}`);
    }
  }
});

test("route B guard, switch ON: 'Just exploring for now' is nurture_exploring, and nobody else is", () => {
  assert.equal(gateOutcome({ timing: EXPLORING_ANSWER }, true), "nurture_exploring");
  assert.equal(gateOutcome({ timing: "  just exploring for now " }, true), "nurture_exploring");
  assert.deepEqual(nurtureTimingAnswers(true), ["In a month or two"]);
  // The other timing answers are untouched by the switch.
  assert.equal(gateOutcome({ timing: "In a month or two" }, true), "nurture_timing");
  assert.equal(gateOutcome({ timing: "This week" }, true), "eligible");
  assert.equal(gateOutcome({ timing: "This month" }, true), "eligible");
  assert.equal(gateOutcome({}, true), "eligible");
  // Money still outranks it.
  assert.equal(gateOutcome({ timing: EXPLORING_ANSWER, budget: NURTURE_MONEY_ANSWER }, true), "nurture_money");
  // Only her timing answer is read: no budget answer sends anyone to route B.
  for (const budget of BUDGET_LABELS.filter((l) => l !== NURTURE_MONEY_ANSWER)) {
    assert.equal(gateOutcome({ timing: "This week", budget }, true), "eligible", budget);
  }
});

test("a row stamped nurture_exploring is read as that whatever the switch says", () => {
  assert.equal(normalizeGateOutcome("nurture_exploring"), "nurture_exploring");
  assert.equal(normalizeGateOutcome(" Nurture_Exploring "), "nurture_exploring");
  assert.equal(isExploringGated("nurture_exploring"), true);
  for (const other of ["", undefined, null, "eligible", "nurture_timing", "nurture_money", "reopened", "junk"]) {
    assert.equal(isExploringGated(other), false, String(other));
  }
  // Not a timing "not now": the day-3 nudge that opens for those never reaches her.
  assert.equal(isNurtureGated("nurture_exploring"), false);
  assert.equal(isMoneyGated("nurture_exploring"), false);
});

test("isBookingGated is the one answer to 'was she shown no booking?': money or exploring, nothing else", () => {
  assert.equal(isBookingGated("nurture_money"), true);
  assert.equal(isBookingGated("nurture_exploring"), true);
  for (const other of ["", undefined, null, "eligible", "nurture_timing", "reopened", "junk"]) {
    assert.equal(isBookingGated(other), false, String(other));
  }
});

test("'reopened' reads as eligible, and is the one stamp that lifts a gate", () => {
  assert.equal(GATE_REOPENED, "reopened");
  assert.equal(normalizeGateOutcome("reopened"), "eligible");
  assert.equal(normalizeGateOutcome(" Reopened "), "eligible");
  assert.equal(isReopenedGate("reopened"), true);
  assert.equal(isReopenedGate(" REOPENED "), true);
  for (const other of ["", undefined, null, "eligible", "nurture_exploring", "nurture_money", "nurture_timing"]) {
    assert.equal(isReopenedGate(other), false, String(other));
  }
  // A reopened row is nudged and messaged as any eligible row is.
  assert.equal(isBookingGated("reopened"), false);
  assert.equal(isNurtureGated("reopened"), false);
  // strictestGateOutcome still cannot lift a gate by itself: the quiz handles
  // a reopened sheet value before it calls it.
  assert.equal(strictestGateOutcome("nurture_exploring", "reopened"), "nurture_exploring");
});

test("the quiz clears the device's memory of the gate only for a 'reopened' sheet value", () => {
  const quiz = readFileSync(new URL("../app/decode/DecodeQuiz.tsx", import.meta.url), "utf8");
  const effect = quiz.slice(quiz.indexOf("fetch(`/api/lead-status?leadId="), quiz.indexOf(".finally(() => setStatusLoaded(true))"));
  const reopened = effect.indexOf("if (isReopenedGate(d?.gate)) {");
  const strictest = effect.indexOf("const fromSheet = normalizeGateOutcome(d?.gate);");
  assert.ok(reopened > 0 && strictest > reopened, "the reopened case is handled first");
  const block = effect.slice(reopened, strictest);
  assert.match(block, /setRemembered\("eligible"\);\s*rememberGateOutcome\(id, "eligible"\);\s*return;/);
  // Everywhere else the device memory is only ever written through the strictest outcome, or from her live answers.
  const writes = [...quiz.matchAll(/^\s+rememberGateOutcome\(([^;\n]*)\);$/gm)].map((m) => m[1]);
  assert.deepEqual(writes, [
    'id, "eligible"',
    "id, strictestGateOutcome(recallGateOutcome(id), fromSheet)",
    "id, outcome",
  ]);
});

test("the lead lookup passes 'reopened' through as itself, and nothing else new", () => {
  const sheet = (gateCell: string) => [
    ["Timestamp", "Lead ID", "Name", GATE_OUTCOME_HEADER],
    ["2026-12-09T10:00:00.000Z", "dq_1765274400000_abc123", "Test Lead", gateCell],
  ];
  const gateOf = (gateCell: string) => leadStatusFrom(sheet(gateCell), "dq_1765274400000_abc123").gate;
  assert.equal(gateOf("reopened"), "reopened");
  assert.equal(gateOf(" Reopened "), "reopened");
  assert.equal(gateOf("nurture_exploring"), "nurture_exploring");
  // Unchanged: eligible and legacy read as "", the two older gates as themselves.
  assert.equal(gateOf("eligible"), "");
  assert.equal(gateOf(""), "");
  assert.equal(gateOf("nurture_timing"), "nurture_timing");
  assert.equal(gateOf("nurture_money"), "nurture_money");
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

test("money and timing are separate checks, so the day-3 opening for not-now never reaches money", () => {
  // isNurtureGated is what includeNurture opens up for the day-3 nudge. If it
  // read nurture_money as well, stage 2 would message a woman who said she
  // cannot pay.
  assert.equal(isNurtureGated("nurture_money"), false);
  assert.equal(isMoneyGated("nurture_money"), true);
  assert.equal(isMoneyGated("nurture_timing"), false);
  assert.equal(isMoneyGated("eligible"), false);
});

test("the strictest outcome wins: money, then exploring, then timing, then eligible", () => {
  // Changed 9-Dec-2026 (QZ-03): exploring was added between money and timing.
  assert.equal(strictestGateOutcome("nurture_exploring", "nurture_money"), "nurture_money");
  assert.equal(strictestGateOutcome("nurture_timing", "nurture_exploring"), "nurture_exploring");
  assert.equal(strictestGateOutcome("eligible", "nurture_exploring", ""), "nurture_exploring");
  assert.equal(strictestGateOutcome("nurture_timing", "nurture_exploring", "nurture_money"), "nurture_money");
  assert.equal(strictestGateOutcome(), "eligible");
  assert.equal(strictestGateOutcome("", undefined, null, "junk"), "eligible");
  assert.equal(strictestGateOutcome("eligible", "nurture_timing"), "nurture_timing");
  assert.equal(strictestGateOutcome("nurture_timing", "nurture_money"), "nurture_money");
  assert.equal(strictestGateOutcome("nurture_money", "eligible"), "nurture_money");
  // Nothing turns a gated woman back into an eligible one.
  assert.equal(strictestGateOutcome("nurture_timing", "eligible", ""), "nurture_timing");
});
