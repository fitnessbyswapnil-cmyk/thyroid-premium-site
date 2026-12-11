/**
 * The reminder poll (/api/cron/payment-reminder) must never send the same
 * WhatsApp twice because it ran out of the free plan's 50 outside calls.
 *
 * Found 3-Dec-2026: call reminders and nudges were capped at 25 each, every
 * send costs about four outside calls (Graph + the Messages tab mirror), and
 * their stamps were written once, at the very end. A run with ~14 sends threw
 * before that write, nothing was stamped, and the next poll five minutes later
 * sent them all again. These tests pin the three parts of the fix: a per-run
 * send budget, each job's stamps written straight after that job, and the
 * most urgent job first. Plus the retired quiz-lead branch that could send a
 * booking confirmation to any phone a POST named.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const CRON = readFileSync(join(import.meta.dirname, "../app/api/cron/payment-reminder/route.ts"), "utf8");
const QUIZ = readFileSync(join(import.meta.dirname, "../app/api/quiz-lead/route.ts"), "utf8");
const WORKER = readFileSync(join(import.meta.dirname, "../custom-worker.js"), "utf8");
const WRANGLER = readFileSync(join(import.meta.dirname, "../wrangler.jsonc"), "utf8");

test("one run sends at most MAX_SENDS_PER_RUN WhatsApps, which fits the 50-call budget", () => {
  const m = CRON.match(/const MAX_SENDS_PER_RUN = (\d+);/);
  assert.ok(m, "the budget is declared");
  const max = Number(m![1]);
  // ~4 outside calls per send, ~6 before the first send, up to 5 stamp writes.
  assert.ok(max * 4 + 6 + 5 < 50, `budget ${max} must leave room under 50 outside calls`);
  assert.ok(max >= 3, "at least the welcome cap fits in one run");
});

test("every send loop asks the budget before it sends", () => {
  const sends = [...CRON.matchAll(/await (sendTryingLanguages|sendQuizResult|sendTemplateAttempts|sendReportNudge|sendFreeNudge)\(/g)].map((m) => m.index!);
  assert.equal(sends.length, 5, "1h, 24h, welcome, the report reminder and the nudge stages");
  for (const at of sends) {
    const loopStart = CRON.lastIndexOf("for (const c of ", at);
    const guard = CRON.indexOf("if (!takeSend()) continue;", loopStart);
    assert.ok(guard > loopStart && guard < at, `send at ${at} is preceded by the budget check in its loop`);
  }
});

test("each job's stamps are written straight after that job, never in one batch at the end", () => {
  assert.doesNotMatch(CRON, /const updates: \{ range: string; values: string\[\]\[\] \}\[\] = \[\];/, "no run-wide stamp list");
  const call1Loop = CRON.indexOf("for (const c of call1Plan.candidates)");
  const call1Write = CRON.indexOf("await writeStamps(call1Stamps)");
  const call24Loop = CRON.indexOf("for (const c of call24Plan.candidates)");
  const call24Write = CRON.indexOf("await writeStamps(call24Stamps)");
  const welcomeLoop = CRON.indexOf("for (const c of welcomePlan.candidates)");
  const welcomeWrite = CRON.indexOf("data: welcomeUpdates");
  const nudgeWrite = CRON.indexOf("await writeStamps(stageStamps)");
  assert.ok(call1Loop > 0 && call1Loop < call1Write, "1h stamps after the 1h loop");
  assert.ok(call1Write < call24Loop, "1h stamps land before the 24h sends start");
  assert.ok(call24Loop < call24Write && call24Write < welcomeLoop, "24h stamps land before the welcome sends start");
  assert.ok(welcomeLoop < welcomeWrite && welcomeWrite < nudgeWrite, "welcome stamps land before the nudges start");
});

test("the 10-minute message gets the budget first, then the 1h reminder, then the 24h one", () => {
  const starting = CRON.indexOf("await sendShowUp(showUp.starting10m);");
  const call1 = CRON.indexOf("for (const c of call1Plan.candidates)");
  assert.ok(starting > 0 && starting < call1, "the 10-minute message is asked before the 1h loop");
  assert.ok(call1 < CRON.indexOf("for (const c of call24Plan.candidates)"));
});

test("the show-up stages draw on the same budget as every other send", () => {
  assert.match(CRON, /await runShowUpStage\(sends, \{\s*takeSend,/);
  assert.equal([...CRON.matchAll(/await sendShowUp\(showUp\.(starting10m|morningOf|noShow)\);/g)].length, 3);
});

test("the response says how many were left for the next poll", () => {
  assert.match(CRON, /deferredForBudget, jobs, results \}\)/);
});

// Until 8-Dec-2026 this test held the worker's once-a-day run to a minute off
// the 5-minute grid an outside caller polled on (23:52), because two runs at
// once could both send a reminder falling due in that minute. The worker now
// runs the poll every five minutes itself, so an off-grid minute no longer
// exists to hold. What it protected is held the other way: the route claims a
// run lock before it reads the sheet, so a second caller inside four minutes
// sends nothing (lib/poll-health.test.ts runs the lock both ways).
test("the worker runs the poll every 5 minutes, and two runs at once cannot both send", () => {
  assert.match(WORKER, /"\*\/5 \* \* \* \*": "\/api\/cron\/payment-reminder"/, "the worker runs the poll on its own schedule");
  assert.ok(WRANGLER.includes(`"*/5 * * * *"`), "wrangler.jsonc triggers match CRON_ROUTES");
  assert.doesNotMatch(WORKER, /"\d+ \d+ \* \* \*": "\/api\/cron\/payment-reminder"/, "no second, once-a-day run beside it");
  const get = CRON.indexOf("export async function GET");
  const lock = CRON.indexOf("if (!dryRun && !lockAllowsRun(await claimPollLock(pollDb, Date.now()))) {", get);
  const locked = CRON.indexOf('return NextResponse.json({ ok: true, skipped: "locked" });', lock);
  const firstRead = CRON.indexOf("getSheets()", get);
  const firstSend = CRON.search(/await (sendTryingLanguages|sendQuizResult|sendTemplateAttempts|sendReportNudge)\(/);
  assert.ok(lock > get, "the run lock is claimed in the handler");
  assert.ok(locked > lock && locked < firstRead && firstRead < firstSend, "a locked run returns before the sheet is read or anything is sent");
});

test("quiz-lead's retired calcom_pay_at_end branch sends no WhatsApp", () => {
  const at = QUIZ.indexOf('if (str(payload.source) === "calcom_pay_at_end") {');
  assert.ok(at > 0, "the branch still exists, so such a POST cannot fall through to the welcome");
  const body = QUIZ.slice(at, QUIZ.indexOf("\n        }\n", at));
  assert.match(body, /return;/);
  assert.doesNotMatch(body, /send[A-Z]\w*\(/, "no send call inside it");
  assert.doesNotMatch(QUIZ, /sendBookingConfirmedFree|sendBookingConfirmation/, "the confirmation senders are not even imported");
});
