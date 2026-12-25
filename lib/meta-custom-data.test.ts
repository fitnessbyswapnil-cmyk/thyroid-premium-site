/**
 * QuizComplete sends value and currency to Meta, and nothing about her quiz
 * (Phase D rows 577 and 579). These pin the exact keys three ways: the
 * builder, the request body sendCAPIEvent actually posts, and the send block
 * in the route source (routes cannot be loaded by this test runner).
 *
 * The ideal-client verdict stays in the house: the last tests hold that the
 * booking webhook decides it, and that no live file sends it anywhere as an
 * event of its own.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { quizCompleteCustomData } from "./meta-custom-data.ts";

test("QuizComplete custom_data is exactly value and currency, both as before", () => {
  const cd = quizCompleteCustomData();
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

// ── The route uses the builder, and nothing else, in that send ──────────────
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

test("QuizComplete still fires on the same condition, inside the bot-check fence", () => {
  const fence = QUIZ_ROUTE.indexOf("if (str(payload.phone) && !unverified) {");
  assert.ok(fence > 0);
  const cond = QUIZ_ROUTE.indexOf(
    'if (str(payload.source) === "decode_quiz" && typeof payload.patternScore === "number" && leadId) {',
  );
  assert.ok(cond > fence, "QuizComplete's fire condition is unchanged and inside the fence");
  assert.ok(QUIZ_ROUTE.indexOf('sendCAPIEvent("QuizComplete"') > cond);
});

// ── The ideal-client verdict: decided on a booking, sent nowhere ─────────────

test("the booking webhook decides ideal client from her answers, from after(), and sends only Schedule", () => {
  assert.match(CAL_ROUTE, /const verdict = idealClientVerdict\(found\?\.answers\)/);
  assert.match(CAL_ROUTE, /after\(qualifyBooking\)/);
  // The decision is the answers, never a score.
  assert.doesNotMatch(CAL_ROUTE, /QUALIFIED_MIN_SCORE|qScore|qualifiedScore\(|lookupSheetScore/);
  // The work in after() holds no Meta send at all.
  const work = CAL_ROUTE.slice(CAL_ROUTE.indexOf("const qualifyBooking = async () => {"), CAL_ROUTE.indexOf("after(qualifyBooking)"));
  assert.ok(work.length > 0);
  assert.doesNotMatch(work, /sendCAPIEvent|sendToCAPI|eventId|userData/);
});

test("an unreadable sheet stops the check, and the log carries reason codes, never her answers", () => {
  // The lookup's catch returns before the badge and the alert.
  const a = CAL_ROUTE.indexOf("found = await lookupSheetAnswers(");
  const fail = CAL_ROUTE.indexOf("Ideal client not checked: answers could not be read", a);
  const ret = CAL_ROUTE.indexOf("return", fail);
  const stamp = CAL_ROUTE.indexOf("stampIdealClientOnSheet(found?.rows", a);
  const alert = CAL_ROUTE.indexOf("await sendOwnerAlert(", a);
  assert.ok(a > 0 && fail > a && ret > fail && ret < stamp && stamp < alert, "the failed lookup returns before the badge and the alert");
  assert.match(CAL_ROUTE, /ideal: no \(\$\{verdict\.reasons\.join\(','\)\}\)/);
});

/** Every .ts and .tsx file under app/ and lib/, tests left out. */
const liveFiles = (): string[] =>
  ["app", "lib"].flatMap((dir) =>
    (readdirSync(root(dir), { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .map((f) => `${dir}/${f}`),
  );

// Any string that is one of the two event names or their dataLayer names, or
// that starts with one of the two id prefixes. Comments name events without
// quotes, so they do not count.
const FIT_EVENTS = /['"`]Qualified(?:Lead|Schedule)['"`]|['"`]qualified_(?:lead|schedule)['"`]|['"`]q(?:lead|sched)_/i;

test("no live file sends or pushes QualifiedSchedule or QualifiedLead", () => {
  const files = liveFiles();
  assert.ok(files.length > 200 && files.includes("app/api/cal-webhook/route.ts") && files.includes("app/lib/analytics.ts"), "the live files were found");
  // The one line that may name it: the retry query's condition, which leaves its rows out.
  const live = (f: string) => readFileSync(root(f), "utf8").replace("event_name <> 'QualifiedSchedule'", "");
  assert.deepEqual(files.filter((f) => FIT_EVENTS.test(live(f))), []);
  // What the guard must catch, in the forms this code base writes an event.
  for (const line of [
    "await sendCAPIEvent('QualifiedSchedule', {",
    'sendCAPIEvent("QualifiedLead", {',
    'pushEvent({ event: "qualified_lead" })',
    "event: 'qualified_schedule',",
    "eventId: `qsched_${uid}`,",
    "eventId: `qlead_${leadId}`,",
  ]) assert.match(line, FIT_EVENTS, line);
});
