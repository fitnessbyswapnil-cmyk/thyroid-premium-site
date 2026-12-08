/**
 * "Not now" on /decode (D7, audit/intended-flow.md §5 and §7).
 *
 * A woman who answers "In a month or two" or "Just exploring for now" sees her
 * score and the SAME free booking as everyone else, framed as no rush, plus an
 * Instagram follow link. Until 28-Nov-2026 she was sent to /webinar instead,
 * and the webinar is retired. On WhatsApp she gets the day-3 nudge only.
 *
 * The nudge rules themselves are tested in lib/free-booking-nudge.test.ts.
 * This file holds the two places those rules could be undone without a
 * planner test noticing: the quiz screen, and the cron route that wires the
 * stages to their templates. Source-shape assertions, like
 * free-call-tracking.test.ts, because the failure is a future edit quietly
 * putting the old routing back.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const QUIZ = read("app/decode/DecodeQuiz.tsx");
const ROUTE = read("app/api/cron/payment-reminder/route.ts");

/** Comments may explain the history; only code and copy are checked. The
 *  `[^:]` guard keeps the "//" of a URL from being read as a comment. */
const code = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const between = (src: string, from: string, to: string): string => {
  const start = src.indexOf(from);
  if (start < 0) return "";
  const end = src.indexOf(to, start + from.length);
  return end < 0 ? "" : src.slice(start, end);
};

const NOT_NOW_SCREEN = between(QUIZ, ") : gatedOut ? (", ") : hasReport ? (");
const NOT_NOW_MEANING = between(QUIZ, "const meaning = notNow ? (", ") : !booking ?");

test("nothing in the quiz links to, or talks about, the retired webinar", () => {
  const live = code(QUIZ);
  assert.doesNotMatch(live, /webinar|masterclass/i);
  assert.doesNotMatch(live, /NURTURE_DESTINATION|decode_nurture/);
});

test("the not-now screen books through the same free scheduler as everyone else", () => {
  assert.ok(NOT_NOW_SCREEN.length > 0, "the not-now branch was not found; rewrite this test, do not delete it");
  assert.match(NOT_NOW_SCREEN, /<ScheduleClient\b/);
  // Nothing on this path can charge: ScheduleClient has no paid leg since
  // 30-Nov (lib/free-call-tracking.test.ts holds that), so no `free` flag.
  assert.match(NOT_NOW_SCREEN, /ctaLabel=\{"Book my free session"\}/, "the same button label");
  assert.match(NOT_NOW_SCREEN, /existingLeadId=\{leadId \|\| undefined\}/, "her lead is reused, not minted twice");
  // One answers object for every screen, so the not-now booking writes the
  // same sheet columns as the eligible one.
  const uses = (QUIZ.match(/<ScheduleClient\b/g) ?? []).length;
  assert.equal((QUIZ.match(/extraAnswers=\{bookingAnswers\}/g) ?? []).length, uses);
});

test("the not-now screen says there is no rush, and offers Instagram in a new tab", () => {
  assert.match(NOT_NOW_SCREEN, /<NextSteps hasReport=\{!!hasReport\} noRush \/>/);
  assert.match(NOT_NOW_SCREEN, /href=\{NURTURE_INSTAGRAM_URL\}/);
  assert.match(NOT_NOW_SCREEN, /target="_blank"/, "the score and the booking stay where she left them");
  assert.match(NOT_NOW_SCREEN, /rel="noopener noreferrer"/);
  assert.match(QUIZ, /notNow \? \{ href: "#next-step", label: "Book my free session", sub: "No rush/);
  assert.ok(NOT_NOW_MEANING.length > 0, "the not-now meaning line was not found");
});

test("the not-now copy keeps the copy rules: no fee, no em dash, no banned words", () => {
  for (const [where, text] of [["screen", NOT_NOW_SCREEN], ["meaning", NOT_NOW_MEANING]] as const) {
    assert.doesNotMatch(text, /₹|299|\bfee\b|\bcosts?\b|\bpay\b/i, `${where}: the call is free, so no money words`);
    assert.doesNotMatch(text, /—/, `${where}: no em dashes`);
    assert.doesNotMatch(text, /\b(unlock|elevate|transform|journey|dive into)\b/i, `${where}: banned words`);
  }
});

test("the cron reads Gate Outcome for the free nudges, and no longer blanks not-now phones", () => {
  const base = between(ROUTE, "const freeNudgeColsBase = {", "};");
  assert.match(base, /gateOutcome: findCol\(header, GATE_OUTCOME_HEADER\)/);
  assert.match(
    ROUTE,
    /const nudgeableRows = nudgeableRowsOnly\(rows, 3, findCol\(header, "Bot Check"\)\);/,
    "the bot check still blanks; the gate is decided per stage now",
  );
});

test("the next-morning nudge is stage 1 rules, the day-3 nudge is stage 2 rules", () => {
  const p1 = between(ROUTE, "const freeNudgePlan = planFreeBookingNudges({", "});");
  const p2 = between(ROUTE, "const freeNudge2Plan = planFreeBookingNudges({", "});");
  assert.match(p1, /\.\.\.FREE_NUDGE_STAGE1,/);
  assert.match(p2, /\.\.\.FREE_NUDGE_STAGE2,/);
  for (const [name, call] of [["stage 1", p1], ["stage 2", p2]] as const) {
    assert.match(call, /rows: nudgeableRows,/, name);
    // An override after the spread would quietly change the window or the
    // audience the planner tests prove.
    assert.doesNotMatch(code(call), /minAgeHours|maxAgeDays|includeNurture/, `${name}: no override`);
  }
  // And each plan goes out under the template it was written for.
  assert.match(ROUTE, /const FREE_NUDGE_TEMPLATE = "free_booking_nudge_v1";/);
  assert.match(ROUTE, /const FREE_NUDGE_TEMPLATE2 = "free_booking_nudge_day3_v1";/);
  assert.match(ROUTE, /template: FREE_NUDGE_TEMPLATE, candidates: freeNudgePlan\.candidates/);
  assert.match(ROUTE, /template: FREE_NUDGE_TEMPLATE2, candidates: freeNudge2Plan\.candidates/);
});

// ── "Not right now" to the budget question (nurture_money, 7-Dec-2026) ──────
//
// The money step of the PUMA filter (owner approved). She finishes the quiz,
// gives her name and number and sees her score exactly as before, then a
// thank-you with free help instead of the booking. No booking of any kind may
// appear on her screen, and nothing on it may name a price.

// Changed 9-Dec-2026 (QZ-03): the route-B screen now sits between the money
// screen and the not-now screen, so the money screen ends where that begins.
const MONEY_SCREEN = between(QUIZ, ") : moneyGated ? (", ") : exploringGated ? (");
const EXPLORING_SCREEN = between(QUIZ, ") : exploringGated ? (", ") : gatedOut ? (");

test("the money screen sits between the booked screen and the not-now screen", () => {
  assert.ok(MONEY_SCREEN.length > 0, "the money branch was not found; rewrite this test, do not delete it");
  const booked = QUIZ.indexOf("{already ? (");
  const money = QUIZ.indexOf(") : moneyGated ? (");
  const exploring = QUIZ.indexOf(") : exploringGated ? (");
  const notNow = QUIZ.indexOf(") : gatedOut ? (");
  assert.ok(
    booked > 0 && booked < money && money < exploring && exploring < notNow,
    "already booked wins, then money, then exploring, then not now",
  );
});

test("the money screen offers no booking at all", () => {
  // Its comment may say what is missing; only its code and copy are checked.
  const live = code(MONEY_SCREEN);
  assert.doesNotMatch(live, /<ScheduleClient\b/);
  assert.doesNotMatch(live, /<NextSteps\b/);
  assert.doesNotMatch(live, /Book my free session|#next-step|cal\.com/i);
  // The score card's own CTA: only the booking and not-now screens pass one.
  // Changed 9-Dec-2026 (QZ-03): the route-B screen is the third that gets none.
  assert.match(QUIZ, /const booking = done && !already && !gatedOut && !moneyGated && !exploringGated;/);
  assert.match(QUIZ, /const notNow = done && !already && gatedOut;/);
  const next = between(QUIZ, "next={", "/>");
  assert.match(next, /booking \? \{ href: "#next-step"/);
  assert.match(next, /: notNow \? \{ href: "#next-step"/);
  assert.match(next, /: undefined/);
});

test("the money screen thanks her, gives free help, and the way back to /decode", () => {
  assert.match(MONEY_SCREEN, /Thank you for being honest\./);
  assert.match(MONEY_SCREEN, /The coaching is a paid programme, so I won&rsquo;t take up your time with a call\s+right now\./);
  assert.match(MONEY_SCREEN, /Here is some free help in the meantime\./);
  assert.match(MONEY_SCREEN, /href=\{KSHAMA_STORY\.src\}/);
  assert.match(MONEY_SCREEN, /Watch Kshama&rsquo;s story/);
  assert.match(MONEY_SCREEN, /href=\{NURTURE_INSTAGRAM_URL\}/);
  assert.match(MONEY_SCREEN, /href=\{NURTURE_MONEY_RETURN_PATH\}/);
  assert.match(MONEY_SCREEN, /When you are ready, you can come back and book here\./);
  // The free help opens in a new tab, so her score stays where she left it.
  assert.equal((MONEY_SCREEN.match(/target="_blank"/g) ?? []).length, 2);
  assert.equal((MONEY_SCREEN.match(/rel="noopener noreferrer"/g) ?? []).length, 2);
  // Kshama's story is found by id, never by its place in STORIES.
  assert.match(QUIZ, /const KSHAMA_STORY = STORIES\.find\(\(st\) => st\.id === "kshama"\);/);
});

test("the money copy keeps the copy rules: no price, no em dash, no banned words", () => {
  const copy = code(MONEY_SCREEN);
  assert.doesNotMatch(copy, /₹|\bRs\.?\s?\d|\d{2},\d{3}|\bfee\b|\bcosts?\b/i, "no price");
  assert.doesNotMatch(copy, /—/, "no em dashes");
  assert.doesNotMatch(copy, /\b(unlock|elevate|transform|journey|weigh|dive into)\b/i, "banned words");
  assert.doesNotMatch(copy, /\bit'?s not\b[^.]*\bit'?s\b/i, 'no "it is not X, it is Y"');
});

test("the money gate is decided from her answers by id, remembered, and announced to the dataLayer only", () => {
  assert.match(QUIZ, /const outcome = gateOutcome\(\{ timing: a\.timing, budget: a\.budget \}\);\s*rememberGateOutcome\(id, outcome\);/);
  assert.match(QUIZ, /gateOutcome: outcome,/, "the outcome rides to /api/quiz-lead for the Gate Outcome column");
  assert.match(QUIZ, /strictestGateOutcome\(remembered, gateOutcome\(\{ timing: a\.timing, budget: a\.budget \}\)\)/);
  assert.match(QUIZ, /if \(moneyGated && !already\) pushDL\(\{ event: "decode_gate_nurture_money" \}\);/);
  // The resume link (and her WhatsApp "View my result" button) must show the
  // same screen: the sheet's verdict is read, and can only make it stricter.
  assert.match(QUIZ, /const fromSheet = normalizeGateOutcome\(d\?\.gate\);/);
  assert.match(QUIZ, /setRemembered\(\(prev\) => strictestGateOutcome\(prev, fromSheet\)\);/);
});

test("the money gate sends no Meta event of its own", () => {
  // QuizComplete and Lead stay exactly as they are for every outcome; the gate
  // only changes what she is shown and which WhatsApp follows.
  const block = between(QUIZ, "const shownGate: GateOutcome = done", "const hasReport");
  assert.ok(block.length > 0);
  assert.doesNotMatch(block, /trackLead|fbq|sendServerEvent|QualifiedSchedule|Schedule\b/);
});

// ── Route B: "Just exploring for now" (nurture_exploring, QZ-03) ────────────
//
// Built 9-Dec-2026 behind ROUTE_B_EXPLORING, which is off (lib/decode-gate.ts,
// where both sides of the switch are tested). With it on she sees her score
// and these words, and nothing to book.

test("the route-B screen says exactly the approved words, and nothing else", () => {
  assert.ok(EXPLORING_SCREEN.length > 0, "the route-B branch was not found; rewrite this test, do not delete it");
  const words = code(EXPLORING_SCREEN)
    .replace(/<[^>]*>/g, " ")
    .replace(/\{[^}]*\}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  assert.ok(
    words.endsWith(
      "No problem. I will send you a short video on WhatsApp. When you are ready to start, reply READY and I will open my calendar.",
    ),
    words,
  );
  // One paragraph, no link, no button.
  assert.equal((EXPLORING_SCREEN.match(/<p\b/g) ?? []).length, 1);
  assert.doesNotMatch(code(EXPLORING_SCREEN), /<a\b|<button\b|href=/);
});

test("the route-B screen offers no booking at all", () => {
  const live = code(EXPLORING_SCREEN);
  assert.doesNotMatch(live, /<ScheduleClient\b/);
  assert.doesNotMatch(live, /<NextSteps\b/);
  assert.doesNotMatch(live, /Book my free session|#next-step|cal\.com/i);
  assert.doesNotMatch(live, /₹|\bRs\.?\s?\d|\d{2},\d{3}|—/, "no price, no em dash");
  // The score card's own button is passed only for `booking` and `notNow`,
  // and an exploring-gated woman is neither.
  assert.match(QUIZ, /const exploringGated = shownGate === "nurture_exploring";/);
  assert.match(QUIZ, /const gatedOut = shownGate === "nurture_timing";/);
});

test("the route-B gate adds no event of any kind: not Meta, not the dataLayer", () => {
  const live = code(QUIZ);
  assert.doesNotMatch(live, /decode_gate_nurture_exploring/);
  assert.equal((live.match(/exploringGated/g) ?? []).length, 3, "declared, read by `booking`, read by the screen switch");
});

test("the resume link honours a sheet stamp of nurture_exploring, like the two older gates", () => {
  assert.match(
    QUIZ,
    /if \(fromSheet === "nurture_timing" \|\| fromSheet === "nurture_exploring" \|\| fromSheet === "nurture_money"\) \{/,
  );
});

// ── Route C: the decision is shared and she is coming alone (QZ-03) ──────────

test("route C's line sits directly above every booking card, and on no screen without one", () => {
  assert.match(QUIZ, /\{ROUTE_C_LINE\}/);
  const cards = (QUIZ.match(/<ScheduleClient\b/g) ?? []).length;
  assert.equal(cards, 3);
  assert.equal((QUIZ.match(/\{partnerLine\}\s*<div className="mt-6 text-left">\s*<ScheduleClient\b/g) ?? []).length, cards);
  assert.equal((QUIZ.match(/\{partnerLine\}/g) ?? []).length, cards);
  for (const [name, screen] of [["money", MONEY_SCREEN], ["route B", EXPLORING_SCREEN]] as const) {
    assert.doesNotMatch(screen, /partnerLine|ROUTE_C_LINE/, name);
  }
});

test("route C is worked out from her answers by id, shown only on the fresh run, and sent nowhere", () => {
  const block = between(QUIZ, "const routeC =", "useEffect(");
  assert.match(block, /done && !resumed &&/);
  assert.match(block, /fitRoute\(\{\s*timing: a\.timing, budget: a\.budget, diagnosis: a\.diagnosis, decisionMaker: a\.decision,\s*partnerOnCall: partnerOnCallValue\(a\.decision, a\.partner\), otherProgramme: a\.programme,\s*\}\) === "C"/);
  // The letter never reaches the dataLayer, Clarity, Meta or an address.
  const live = code(QUIZ);
  for (const sink of [/pushDL\([^)]*(fitRoute|routeC|route:)/, /clarityTag\([^)]*(fitRoute|routeC)/, /trackLead\([^)]*(fitRoute|routeC)/, /[?&](fit|route)=/]) {
    assert.doesNotMatch(live, sink);
  }
  // It is kept on her device for the page where she picks her time.
  assert.match(live, /rememberFitRoute\(fitRoute\(\{/);
});

test("the page where she picks her time shows route C's line from her device, and sends it nowhere", () => {
  const BOOKED = read("app/session-booked/page.tsx");
  assert.match(BOOKED, /import \{ ROUTE_C_LINE, recallFitRoute \} from "@\/lib\/fit-route";/);
  assert.match(BOOKED, /const \[routeC\] = useState\(\(\) => recallFitRoute\(\) === "C"\);/);
  assert.match(BOOKED, /\{routeC && \(\s*<p [^>]*>\s*\{ROUTE_C_LINE\}\s*<\/p>\s*\)\}/);
  // The note every woman sees is unchanged.
  assert.match(BOOKED, /If you make health decisions together with someone at home, please pick a slot/);
  // Read for display only: it is in no Cal.com field, no fetch and no address.
  assert.equal((code(BOOKED).match(/routeC/g) ?? []).length, 2);
});

test("the cron's free nudges read the same Gate Outcome column for the money gate", () => {
  // The planner skips nurture_money before any stage rule (lib/reminder-plan.ts),
  // and the welcome planner is handed the same column for its result-only send.
  assert.match(ROUTE, /gateOutcome: freeNudgeColsBase\.gateOutcome,/);
  assert.match(ROUTE, /\{ resultOnly: c\.resultOnly \},/);
});
