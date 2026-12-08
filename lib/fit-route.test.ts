/**
 * lib/fit-route.ts: the three routes (QZ-03, CALL-04) and the "Fit" column.
 * Run: `npm test`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DIAGNOSED_ON_MEDICINE,
  FIT_HEADER,
  FIT_ROUTE_KEY,
  FIT_ROUTE_MAX_AGE_MS,
  OTHER_PROGRAMME_BLOCKS,
  OTHER_PROGRAMME_OPTIONS,
  OTHER_PROGRAMME_QUESTION,
  ROUTE_B_FAILED_FACTS,
  ROUTE_C_LINE,
  failedFacts,
  fitRoute,
  normalizeFitRoute,
  recallFitRoute,
  rememberFitRoute,
  type FitAnswers,
} from "./fit-route.ts";
import { BUDGET_OPTIONS } from "./budget-bands.ts";
import { DECIDES_ALONE, PARTNER_ON_CALL_OPTIONS } from "./decode-commitment.ts";
import { EXPLORING_ANSWER, ROUTE_B_EXPLORING, gateOutcome } from "./decode-gate.ts";

const SHARED = "No, I need to discuss it with my spouse or family";
const label = (band: string) => BUDGET_OPTIONS.find((o) => o.band === band)!.label;

/** A woman who passes all four facts and is starting soon: route A. */
const A: FitAnswers = {
  timing: "This week",
  budget: label("high"),
  diagnosis: DIAGNOSED_ON_MEDICINE,
  decisionMaker: DECIDES_ALONE,
  partnerOnCall: "",
  otherProgramme: "No",
};
const route = (over: Partial<FitAnswers>) => fitRoute({ ...A, ...over });
const failed = (over: Partial<FitAnswers>) => failedFacts({ ...A, ...over });

// ── The words ───────────────────────────────────────────────────────────────

test("the new question and route C's line are the approved words", () => {
  assert.equal(OTHER_PROGRAMME_QUESTION, "Are you in another paid weight-loss programme right now?");
  assert.deepEqual(OTHER_PROGRAMME_OPTIONS, ["No", "Yes, it ends this month", "Yes, for a while longer"]);
  assert.equal(OTHER_PROGRAMME_BLOCKS, "Yes, for a while longer");
  assert.equal(ROUTE_C_LINE, "Please bring your husband or family for the last 15 minutes. It saves you a second call.");
  assert.equal(FIT_HEADER, "Fit");
  assert.equal(ROUTE_B_FAILED_FACTS, 2);
});

test("the answers this file reads are the quiz's own options", () => {
  const quiz = readFileSync(join(import.meta.dirname, "..", "app/decode/DecodeQuiz.tsx"), "utf8");
  for (const option of [DIAGNOSED_ON_MEDICINE, EXPLORING_ANSWER, DECIDES_ALONE, SHARED]) {
    assert.ok(quiz.includes(`"${option}"`), `${option} is not a quiz option any more`);
  }
  assert.ok(PARTNER_ON_CALL_OPTIONS.some((o) => o.value === "no"));
});

// ── Route A ─────────────────────────────────────────────────────────────────

test("route A: everyone who is not B or C, including a woman with one failed fact", () => {
  assert.equal(fitRoute(A), "A");
  assert.deepEqual(failedFacts(A), []);
  // One failed fact is not enough for B.
  assert.equal(route({ diagnosis: "Yes, hypothyroid but not on medication" }), "A");
  assert.equal(route({ budget: label("low") }), "A");
  assert.equal(route({ otherProgramme: OTHER_PROGRAMME_BLOCKS }), "A");
  assert.equal(route({ decisionMaker: SHARED, partnerOnCall: "unsure" }), "A");
  // A shared decision with the partner joining fails nothing.
  assert.equal(route({ decisionMaker: SHARED, partnerOnCall: "yes" }), "A");
  assert.deepEqual(failed({ decisionMaker: SHARED, partnerOnCall: "yes" }), []);
  // A timing "not now" that is not exploring is not B by itself.
  assert.equal(route({ timing: "In a month or two" }), "A");
  assert.equal(route({ timing: "This month" }), "A");
});

// ── Route B ─────────────────────────────────────────────────────────────────

test("route B: 'Just exploring for now', whatever else she answered", () => {
  assert.equal(route({ timing: EXPLORING_ANSWER }), "B");
  assert.equal(route({ timing: "  just exploring for now " }), "B");
  // B is checked before C.
  assert.equal(route({ timing: EXPLORING_ANSWER, decisionMaker: SHARED, partnerOnCall: "no" }), "B");
});

test("route B: two or more failed facts", () => {
  assert.equal(route({ budget: label("low"), otherProgramme: OTHER_PROGRAMME_BLOCKS }), "B");
  assert.equal(route({ diagnosis: "No", budget: label("none") }), "B");
  assert.equal(route({ diagnosis: "Not tested, but I think so", decisionMaker: SHARED, partnerOnCall: "unsure" }), "B");
  assert.equal(route({ diagnosis: "No", budget: label("low"), otherProgramme: OTHER_PROGRAMME_BLOCKS }), "B");
  // Shared decision, coming alone, plus one more failed fact: B outranks C.
  assert.equal(route({ decisionMaker: SHARED, partnerOnCall: "no", budget: label("low") }), "B");
});

test("the four facts, each on its own", () => {
  // Diagnosed and on medicine: any other answer to that question fails it.
  assert.deepEqual(failed({ diagnosis: "Yes, hypothyroid but not on medication" }), ["diagnosis"]);
  assert.deepEqual(failed({ diagnosis: "Not tested, but I think so" }), ["diagnosis"]);
  assert.deepEqual(failed({ diagnosis: "No" }), ["diagnosis"]);
  // Who decides: fails only when it is shared and the partner is not joining.
  assert.deepEqual(failed({ decisionMaker: SHARED, partnerOnCall: "no" }), ["decision"]);
  assert.deepEqual(failed({ decisionMaker: SHARED, partnerOnCall: "unsure" }), ["decision"]);
  assert.deepEqual(failed({ decisionMaker: SHARED, partnerOnCall: "" }), ["decision"]);
  assert.deepEqual(failed({ decisionMaker: SHARED, partnerOnCall: "No, I will come alone" }), ["decision"]);
  // Budget: the low band and "Not right now". The rest pass.
  assert.deepEqual(failed({ budget: label("low") }), ["budget"]);
  assert.deepEqual(failed({ budget: label("none") }), ["budget"]);
  for (const band of ["mid", "high", "decide"]) assert.deepEqual(failed({ budget: label(band) }), [], band);
  assert.deepEqual(failed({ budget: "I can invest ₹15,000" }), [], "an answer stored before the options changed");
  // Another programme: only the last answer counts.
  assert.deepEqual(failed({ otherProgramme: "Yes, for a while longer" }), ["programme"]);
  assert.deepEqual(failed({ otherProgramme: "Yes, it ends this month" }), []);
  assert.deepEqual(failed({ otherProgramme: "No" }), []);
});

test("an unanswered question is never a failed fact", () => {
  assert.deepEqual(failedFacts({}), []);
  assert.deepEqual(failedFacts(null), []);
  assert.deepEqual(failedFacts(undefined), []);
  assert.equal(fitRoute({}), "A");
  assert.equal(fitRoute(null), "A");
  assert.deepEqual(failedFacts({ diagnosis: "", budget: "", decisionMaker: "", otherProgramme: "" }), []);
  // A budget answer no funnel offered is not read as "cannot pay".
  assert.deepEqual(failedFacts({ budget: "something else" }), []);
});

// ── Route C ─────────────────────────────────────────────────────────────────

test("route C: the decision is shared and she said she will come alone", () => {
  assert.equal(route({ decisionMaker: SHARED, partnerOnCall: "no" }), "C");
  assert.equal(route({ decisionMaker: SHARED, partnerOnCall: "No, I will come alone" }), "C");
  // Not C: unsure, not asked, or she decides alone.
  assert.equal(route({ decisionMaker: SHARED, partnerOnCall: "unsure" }), "A");
  assert.equal(route({ decisionMaker: SHARED, partnerOnCall: "" }), "A");
  assert.equal(route({ decisionMaker: DECIDES_ALONE, partnerOnCall: "no" }), "A");
});

// ── What the letter does, and does not do ───────────────────────────────────

test("the letter takes the calendar away from nobody: only the switch can, and it reads her timing answer alone", () => {
  // A woman who is B because she fails two facts is still eligible at the gate.
  const twoFacts = { ...A, budget: label("low"), otherProgramme: OTHER_PROGRAMME_BLOCKS };
  assert.equal(fitRoute(twoFacts), "B");
  for (const on of [false, true]) {
    assert.equal(gateOutcome({ timing: twoFacts.timing, budget: twoFacts.budget }, on), "eligible", `switch ${on}`);
  }
  // An exploring woman keeps her booking while the switch is off, which is how this ships.
  assert.equal(ROUTE_B_EXPLORING, false);
  assert.equal(gateOutcome({ timing: EXPLORING_ANSWER, budget: A.budget }), "nurture_timing");
  // Route C never gates, either way.
  for (const on of [false, true]) assert.equal(gateOutcome({ timing: "This week", budget: A.budget }, on), "eligible");
  const src = readFileSync(join(import.meta.dirname, "decode-gate.ts"), "utf8");
  assert.doesNotMatch(src, /fit-route|fitRoute/, "the gate does not read the route letter");
});

test("the Fit column is written by the server, from the answers in the post, for quiz leads only", () => {
  const route = readFileSync(join(import.meta.dirname, "..", "app/api/quiz-lead/route.ts"), "utf8");
  assert.match(route, /import \{ FIT_HEADER, fitRoute \} from "@\/lib\/fit-route";/);
  assert.match(route, /if \(str\(payload\.source\) === "decode_quiz" && \(str\(payload\.timing\) \|\| str\(payload\.budget\)\)\) \{\s*const fitIdx = await placeColumn\(FIT_HEADER\);/);
  assert.match(route, /cells\.set\(fitIdx, fitRoute\(\{\s*timing: str\(payload\.timing\),\s*budget: str\(payload\.budget\),\s*diagnosis: str\(payload\.diagnosis\),\s*decisionMaker: str\(payload\.decisionMaker\),\s*partnerOnCall: partnerOnCall,\s*otherProgramme: str\(payload\.otherProgramme\),\s*\}\)\);/);
  // Placed by header name through the shared helper: never an index, never a
  // rewrite of row 1.
  assert.doesNotMatch(route, /Fit: \d+/);
  // Sheet only. The letter appears in no Meta payload, and the route still
  // sends the same two events it always did.
  const sends = [...route.matchAll(/sendCAPIEvent\(\s*["'](\w+)["']/g)].map((m) => m[1]).sort();
  assert.deepEqual(sends, ["Lead", "QuizComplete"]);
  const afterFit = route.slice(route.indexOf("const fitIdx"));
  assert.equal((afterFit.match(/\bfitIdx\b/g) ?? []).length, 3, "declared, tested, written: used nowhere else");
  assert.doesNotMatch(route, /customData:[^\n]*fit/i);
});

test("a Fit cell reads back as what was written", () => {
  assert.equal(normalizeFitRoute("A"), "A");
  assert.equal(normalizeFitRoute(" b "), "B");
  assert.equal(normalizeFitRoute("C"), "C");
  for (const other of ["", "D", "AB", "yes", null, undefined]) assert.equal(normalizeFitRoute(other as string), "", String(other));
});

// ── Remembered on her device ────────────────────────────────────────────────

function fakeStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

test("the route is kept on her device and read back, for a week", () => {
  const store = fakeStore();
  const t0 = 1_800_000_000_000;
  assert.equal(recallFitRoute(t0, store), "", "nothing saved yet");
  rememberFitRoute("C", t0, store);
  assert.equal(recallFitRoute(t0 + 60_000, store), "C");
  assert.equal(recallFitRoute(t0 + FIT_ROUTE_MAX_AGE_MS, store), "C");
  assert.equal(recallFitRoute(t0 + FIT_ROUTE_MAX_AGE_MS + 1, store), "", "stale after a week");
  // A later quiz run replaces it, so an old C never outlives a new A.
  rememberFitRoute("A", t0 + 1000, store);
  assert.equal(recallFitRoute(t0 + 2000, store), "A");
  // Only the letter and the time are stored: no answer, no name, no number.
  assert.deepEqual(Object.keys(JSON.parse(store.data.get(FIT_ROUTE_KEY)!)).sort(), ["at", "route"]);
});

test("a missing, broken or refused store costs her nothing", () => {
  assert.equal(recallFitRoute(Date.now(), null), "");
  assert.doesNotThrow(() => rememberFitRoute("C", Date.now(), null));
  const store = fakeStore();
  for (const junk of ["", "not json", "{}", '{"route":"Z","at":1}', '{"route":"C"}', '{"route":"C","at":"soon"}', "null"]) {
    store.data.set(FIT_ROUTE_KEY, junk);
    assert.equal(recallFitRoute(1_800_000_000_000, store), "", junk);
  }
  // A time from the future is not trusted.
  store.data.set(FIT_ROUTE_KEY, JSON.stringify({ route: "C", at: 1_900_000_000_000 }));
  assert.equal(recallFitRoute(1_800_000_000_000, store), "");
  const throwing = {
    getItem: () => { throw new Error("private mode"); },
    setItem: () => { throw new Error("private mode"); },
  };
  assert.equal(recallFitRoute(Date.now(), throwing), "");
  assert.doesNotThrow(() => rememberFitRoute("C", Date.now(), throwing));
  // No window at all (the server, a test): the default store is simply absent.
  assert.equal(recallFitRoute(), "");
  assert.doesNotThrow(() => rememberFitRoute("A"));
});
