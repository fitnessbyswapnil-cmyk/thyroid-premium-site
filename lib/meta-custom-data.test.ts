/**
 * QuizComplete and QualifiedSchedule send value and currency to Meta, and
 * nothing about her quiz (Phase D rows 577 and 579).
 *
 * Before 30-Nov-2026 QuizComplete (quiz_<leadId>) carried the thyroid pattern
 * score, the lead tier and a decides_alone flag, and QualifiedSchedule
 * (qsched_<uid>) carried the lead score, all on a dataset Meta has flagged
 * under its health-data terms. These pin the exact keys three ways: the
 * builders, the request body sendCAPIEvent actually posts, and the two send
 * blocks in the route source (routes cannot be loaded by this test runner).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { quizCompleteCustomData, qualifiedScheduleCustomData } from "./meta-custom-data.ts";

test("QuizComplete custom_data is exactly value and currency, both as before", () => {
  const cd = quizCompleteCustomData();
  assert.deepEqual(Object.keys(cd).sort(), ["currency", "value"]);
  assert.deepEqual(cd, { value: 0, currency: "INR" });
});

test("QualifiedSchedule custom_data is exactly value and currency, both as before", () => {
  const cd = qualifiedScheduleCustomData();
  assert.deepEqual(Object.keys(cd).sort(), ["currency", "value"]);
  assert.deepEqual(cd, { value: 0, currency: "INR" });
});

// ── What actually goes over the wire ─────────────────────────────────────────
type Posted = { url: string; body: { data: Array<Record<string, unknown>>; test_event_code?: string } };
const posted: Posted[] = [];
process.env.META_PIXEL_ID ??= "PIXEL_TEST";
globalThis.fetch = (async (url: string, init: { body: string }) => {
  posted.push({ url: String(url), body: JSON.parse(init.body) });
  return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
}) as unknown as typeof fetch;
const { sendCAPIEvent } = await import("./server-tracking.ts");

for (const [name, eventId, build] of [
  ["QuizComplete", "quiz_lead_test_1", quizCompleteCustomData],
  ["QualifiedSchedule", "qsched_uid_test_1", qualifiedScheduleCustomData],
] as const) {
  test(`${name}: the posted event's custom_data keys are value and currency, and the event_id is unchanged`, async () => {
    posted.length = 0;
    const r = await sendCAPIEvent(name, {
      eventId,
      sourceUrl: "https://www.swapnilumbarkarfitness.in/decode/quiz",
      userData: {},
      customData: build(),
    });
    assert.equal(r.success, true);
    assert.equal(posted.length, 1);
    const ev = posted[0].body.data[0];
    assert.equal(ev.event_name, name);
    assert.equal(ev.event_id, eventId);
    assert.deepEqual(Object.keys(ev.custom_data as object).sort(), ["currency", "value"]);
    for (const k of ["score", "tier", "decides_alone"]) {
      assert.ok(!(k in (ev.custom_data as object)), `${name} must not send ${k}`);
    }
  });
}

// ── The routes use the builders, and nothing else, in those two sends ───────
const root = (p: string) => join(import.meta.dirname, "..", p);
const QUIZ_ROUTE = readFileSync(root("app/api/quiz-lead/route.ts"), "utf8");
const CAL_ROUTE = readFileSync(root("app/api/cal-webhook/route.ts"), "utf8");

/** The object literal passed to sendCAPIEvent(<name>, { ... }), braces balanced. */
function sendBlock(src: string, eventName: string): string {
  const start = src.search(new RegExp(`sendCAPIEvent\\(\\s*['"]${eventName}['"],\\s*\\{`));
  assert.ok(start >= 0, `sendCAPIEvent("${eventName}", …) not found — this test needs rewriting, not deleting`);
  const open = src.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(open, i + 1);
  }
  throw new Error(`unbalanced braces after sendCAPIEvent("${eventName}"`);
}

test("/api/quiz-lead's QuizComplete send uses the builder and carries no score, tier or decides_alone", () => {
  const block = sendBlock(QUIZ_ROUTE, "QuizComplete");
  assert.match(block, /customData: quizCompleteCustomData\(\),/);
  assert.match(block, /eventId: `quiz_\$\{leadId\}`,/, "the QuizComplete event_id is unchanged");
  assert.doesNotMatch(block, /\bscore\s*:|\btier\s*:|decides_alone/);
});

test("/api/cal-webhook's QualifiedSchedule send uses the builder and carries no score", () => {
  const block = sendBlock(CAL_ROUTE, "QualifiedSchedule");
  assert.match(block, /customData: qualifiedScheduleCustomData\(\),/);
  assert.match(block, /eventId: `qsched_\$\{uid\}`,/, "the QualifiedSchedule event_id is unchanged");
  assert.doesNotMatch(block, /\bscore\s*:/);
});

test("QuizComplete still fires on the same condition, inside the bot-check fence", () => {
  const fence = QUIZ_ROUTE.indexOf("if (str(payload.phone) && !unverified) {");
  assert.ok(fence > 0);
  const cond = QUIZ_ROUTE.indexOf(
    'if (str(payload.source) === "decode_quiz" && typeof payload.patternScore === "number" && leadId) {',
  );
  assert.ok(cond > fence, "QuizComplete's fire condition is unchanged and inside the fence");
  assert.ok(QUIZ_ROUTE.indexOf('sendCAPIEvent("QuizComplete"') > cond);
});

test("QualifiedSchedule fires only for the ideal client, from after() (2-Dec-2026)", () => {
  assert.match(CAL_ROUTE, /const verdict = idealClientVerdict\(found\?\.answers\)/);
  assert.match(CAL_ROUTE, /if \(verdict\.ideal\) \{\s*\n\s*const q = await sendCAPIEvent\('QualifiedSchedule'/);
  assert.match(CAL_ROUTE, /after\(qualifyBooking\)/);
  // The score bar and its fallbacks are gone: the decision is the answers.
  assert.doesNotMatch(CAL_ROUTE, /QUALIFIED_MIN_SCORE|qScore|qualifiedScore\(|lookupSheetScore/);
});

test("an unreadable sheet sends NO QualifiedSchedule, and her answers never reach Meta", () => {
  const block = sendBlock(CAL_ROUTE, "QualifiedSchedule");
  for (const k of ["budget", "timing", "city", "decisionMaker", "partnerOnCall", "answers", "verdict", "reasons"]) {
    assert.doesNotMatch(block, new RegExp(`\\b${k}\\s*:`), `${k} must not be in the event`);
  }
  // The lookup's catch returns before any send.
  const a = CAL_ROUTE.indexOf("found = await lookupSheetAnswers(");
  const fail = CAL_ROUTE.indexOf("QualifiedSchedule not sent: answers could not be read", a);
  const ret = CAL_ROUTE.indexOf("return", fail);
  const send = CAL_ROUTE.indexOf("sendCAPIEvent('QualifiedSchedule'", a);
  assert.ok(a > 0 && fail > a && ret > fail && ret < send, "the failed lookup returns before the send");
  // The log carries reason codes, never her answers.
  assert.match(CAL_ROUTE, /ideal: no \(\$\{verdict\.reasons\.join\(','\)\}\)/);
});
