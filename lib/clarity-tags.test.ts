/**
 * Clarity funnel tags (app/lib/clarity.ts): the owner filters recordings by
 * funnel stage. Two things must hold: the right stage is set at the right
 * moment, and NOTHING but those fixed values ever reaches Clarity (tags are
 * visible to anyone with project access). A tier worked out from her answers
 * was a second tag until 9-Dec-2026; these tests also hold it out (TRK-04).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as clarity from "../app/lib/clarity.ts";
import {
  createClarityTagger,
  CLARITY_POLL_MS,
  CLARITY_WAIT_MS,
  FUNNEL_STAGES,
} from "../app/lib/clarity.ts";

type Call = [string, string, string];

function harness(opts: { host?: string; path?: string; loaded?: boolean } = {}) {
  let clock = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const calls: Call[] = [];
  const win: { clarity?: unknown; location: { hostname: string; pathname: string } } = {
    location: { hostname: opts.host ?? "www.swapnilumbarkarfitness.in", pathname: opts.path ?? "/decode" },
  };
  const load = () => { win.clarity = (c: string, k: string, v: string) => { calls.push([c, k, v]); }; };
  if (opts.loaded) load();
  const tag = createClarityTagger({
    win: () => win,
    setTimer: (fn, ms) => { timers.push({ at: clock + ms, fn }); },
    now: () => clock,
  });
  const advance = (ms: number) => {
    const until = clock + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > until) break;
      timers.shift();
      clock = next.at;
      next.fn();
    }
    clock = until;
  };
  return { tag, calls, load, advance, timers };
}

test("loaded Clarity: the tag is set straight away", () => {
  const h = harness({ loaded: true });
  h.tag("funnel_stage", "quiz_started");
  assert.deepEqual(h.calls, [["set", "funnel_stage", "quiz_started"]]);
});

test("Clarity not loaded yet: tags queue, then flush in order once it appears", () => {
  const h = harness();
  h.tag("funnel_stage", "quiz_started");
  h.tag("funnel_stage", "quiz_completed");
  assert.equal(h.calls.length, 0);
  h.advance(CLARITY_POLL_MS * 3);
  assert.equal(h.calls.length, 0, "still not loaded");
  h.load();
  h.advance(CLARITY_POLL_MS);
  assert.deepEqual(h.calls, [
    ["set", "funnel_stage", "quiz_started"],
    ["set", "funnel_stage", "quiz_completed"],
  ]);
});

test("Clarity never loads: the queue is dropped after the wait, and nothing fires later", () => {
  const h = harness();
  h.tag("funnel_stage", "quiz_started");
  h.advance(CLARITY_WAIT_MS + CLARITY_POLL_MS);
  assert.equal(h.timers.length, 0, "polling stopped");
  h.load();
  h.advance(CLARITY_WAIT_MS);
  assert.equal(h.calls.length, 0, "the dropped tag is not replayed");
});

test("a tag set after Clarity loads also flushes anything still queued, first", () => {
  const h = harness();
  h.tag("funnel_stage", "quiz_started");
  h.load();
  h.tag("funnel_stage", "quiz_completed");
  assert.deepEqual(h.calls, [
    ["set", "funnel_stage", "quiz_started"],
    ["set", "funnel_stage", "quiz_completed"],
  ]);
});

test("off the production host, or on an operator page, nothing is ever set", () => {
  for (const o of [
    { host: "thyroid-premium-site-abc.vercel.app" },
    { host: "localhost" },
    { path: "/admin" },
    { path: "/crm/today" },
    { path: "/inbox" },
  ]) {
    const h = harness({ ...o, loaded: true });
    h.tag("funnel_stage", "booked");
    h.advance(CLARITY_WAIT_MS);
    assert.equal(h.calls.length, 0, JSON.stringify(o));
  }
});

test("only the fixed values pass; anything else is dropped at runtime", () => {
  const h = harness({ loaded: true });
  const loose = h.tag as unknown as (k: string, v: string) => void;
  loose("funnel_stage", "Asha Patil");
  loose("lead_tier", "43");
  loose("city", "Mumbai");
  loose("funnel_stage", "booked ");
  assert.equal(h.calls.length, 0);
  for (const v of FUNNEL_STAGES) h.tag("funnel_stage", v);
  assert.equal(h.calls.length, FUNNEL_STAGES.length);
  assert.deepEqual(h.calls.map((c) => c[1]), FUNNEL_STAGES.map(() => "funnel_stage"), "one key only");
});

test("a throwing Clarity never breaks the page", () => {
  const tag = createClarityTagger({
    win: () => ({ clarity: () => { throw new Error("boom"); }, location: { hostname: "www.swapnilumbarkarfitness.in", pathname: "/decode" } }),
    setTimer: () => {},
    now: () => 0,
  });
  assert.doesNotThrow(() => tag("funnel_stage", "booked"));
});

test("the lead tier is no longer a tag: no mapping is exported, and the old key and values are dropped", () => {
  // Until 9-Dec-2026 this test pinned Best/Average/Worst -> best/average/low.
  const exported = Object.keys(clarity);
  assert.ok(!exported.includes("leadTierTag"), "no tier mapping");
  assert.ok(!exported.includes("LEAD_TIER_TAGS"), "no tier value list");
  const h = harness({ loaded: true });
  const loose = h.tag as unknown as (k: string, v: string) => void;
  for (const v of ["best", "average", "low", "Best", "Average", "Worst"]) loose("lead_tier", v);
  h.advance(CLARITY_WAIT_MS);
  assert.equal(h.calls.length, 0, "a tier never reaches Clarity");
  // The stage tag, which says nothing about her answers, still does.
  h.tag("funnel_stage", "quiz_completed");
  assert.deepEqual(h.calls, [["set", "funnel_stage", "quiz_completed"]]);
});

// ── Wiring ──────────────────────────────────────────────────────────────────

const QUIZ = readFileSync(join(import.meta.dirname, "../app/decode/DecodeQuiz.tsx"), "utf8");
const BOOKED = readFileSync(join(import.meta.dirname, "../app/booking-confirmed/page.tsx"), "utf8");

test("quiz_started is set at both quiz-start moments, next to decode_quiz_start", () => {
  assert.match(QUIZ, /if \(autostart\) \{\s*pushDL\(\{ event: "decode_quiz_start" \}\);\s*clarityTag\("funnel_stage", "quiz_started"\);/);
  assert.match(QUIZ, /onClick=\{\(\) => \{ pushDL\(\{ event: "decode_quiz_start" \}\); clarityTag\("funnel_stage", "quiz_started"\); setI\(0\); \}\}/);
});

test("quiz_completed is set when the gate submits, and no tier with it", () => {
  const gate = QUIZ.indexOf("setLeadId(id); setGateBusy(false); setI((n) => n + 1);");
  const done = QUIZ.indexOf('clarityTag("funnel_stage", "quiz_completed")');
  assert.ok(gate > 0 && done > gate && done - gate < 400);
  assert.doesNotMatch(QUIZ, /leadTierTag|tierTag|lead_tier/, "the quiz tags the stage only");
});

test("booked is set on the booking-confirmed page load, before Schedule fires", () => {
  const tagAt = BOOKED.indexOf('if (uid) clarityTag("funnel_stage", "booked");');
  const scheduleAt = BOOKED.indexOf("trackSchedule(");
  assert.ok(tagAt > 0 && tagAt < scheduleAt);
});

test("no other clarityTag call exists anywhere in the quiz or the booked page", () => {
  const calls = [...QUIZ.matchAll(/clarityTag\(([^)]*)\)/g), ...BOOKED.matchAll(/clarityTag\(([^)]*)\)/g)].map((m) => m[1]);
  assert.deepEqual(calls.sort(), [
    '"funnel_stage", "booked"',
    '"funnel_stage", "quiz_completed"',
    '"funnel_stage", "quiz_started"',
    '"funnel_stage", "quiz_started"',
  ].sort());
});
