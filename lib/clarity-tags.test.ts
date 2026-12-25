/**
 * Clarity funnel tags (app/lib/clarity.ts): the owner filters recordings by
 * funnel stage. Two things must hold: the right stage is set at
 * the right moment, and NOTHING but those fixed values ever reaches Clarity
 * (tags are visible to anyone with project access).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
  loose("lead_tier", "best");
  loose("city", "Mumbai");
  loose("funnel_stage", "booked ");
  assert.equal(h.calls.length, 0);
  for (const v of FUNNEL_STAGES) h.tag("funnel_stage", v);
  assert.equal(h.calls.length, FUNNEL_STAGES.length);
});

test("a throwing Clarity never breaks the page", () => {
  const tag = createClarityTagger({
    win: () => ({ clarity: () => { throw new Error("boom"); }, location: { hostname: "www.swapnilumbarkarfitness.in", pathname: "/decode" } }),
    setTimer: () => {},
    now: () => 0,
  });
  assert.doesNotThrow(() => tag("funnel_stage", "booked"));
});

// 25-Dec-2026, changed on purpose: the tier is no longer a Clarity tag.
test("no lead tier reaches Clarity, under any of its names, before or after it loads", () => {
  for (const loaded of [true, false]) {
    const h = harness({ loaded });
    const loose = h.tag as unknown as (k: string, v: string) => void;
    for (const v of ["Best", "Average", "Worst", "best", "average", "low"]) loose("lead_tier", v);
    h.load();
    h.advance(CLARITY_WAIT_MS);
    assert.equal(h.calls.length, 0);
  }
});

// ── Wiring ──────────────────────────────────────────────────────────────────

const QUIZ = readFileSync(join(import.meta.dirname, "../app/decode/DecodeQuiz.tsx"), "utf8");
const BOOKED = readFileSync(join(import.meta.dirname, "../app/booking-confirmed/page.tsx"), "utf8");

test("quiz_started is set at both quiz-start moments, next to decode_quiz_start", () => {
  // 25-Dec-2026, changed on purpose: opening her own result is not a quiz start.
  assert.match(
    QUIZ,
    /const link = linkParams\(\);\s*if \(autostart && !\(link\.get\("leadId"\) \|\| link\.get\("lead"\)\)\) \{\s*pushDL\(\{ event: "decode_quiz_start" \}\);\s*clarityTag\("funnel_stage", "quiz_started"\);\s*\}\s*\}, \[autostart\]\);/,
  );
  assert.match(QUIZ, /onClick=\{\(\) => \{ pushDL\(\{ event: "decode_quiz_start" \}\); clarityTag\("funnel_stage", "quiz_started"\); setI\(0\); \}\}/);
});

test("quiz_completed is set when the gate submits, with no tier; the sheet keeps the tier", () => {
  const gate = QUIZ.indexOf("setLeadId(id); setGateBusy(false); setI((n) => n + 1);");
  const done = QUIZ.indexOf('clarityTag("funnel_stage", "quiz_completed")');
  assert.ok(gate > 0 && done > gate && done - gate < 400);
  assert.doesNotMatch(QUIZ, /lead_tier|leadTierTag/);
  assert.match(QUIZ, /leadScore: leadNow\.score, leadTier: leadNow\.tier,/);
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
