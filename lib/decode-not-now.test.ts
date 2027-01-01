/**
 * "Not now" on /decode.
 *
 * A woman who answers "Just exploring for now" sees her
 * score with the way back to /decode and an Instagram follow link in it
 * (ScoreReport's "later" mode; lib/score-screen.test.ts draws it). On a return
 * visit with no stored score there is no picture, so a card says it: "Come back
 * when you are ready." No booking, and no WhatsApp nudge (24-Dec-2026). "In a
 * month or two" was held back with her until 29-Dec-2026; she may book now
 * (lib/decode-gate.test.ts).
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

/** The last branch: the payment with no list of times, for a woman who can book. */
const PAY_BRANCH = ") : booking && !askTalk && unread && !cardWaits ? payPlace : null}";
const NOT_NOW_SCREEN = between(QUIZ, ") : gatedOut ? (", PAY_BRANCH);
const NOT_NOW_WITH_SCORE = between(QUIZ, ") : gatedOut && !noScore ? (", ") : gatedOut ? (");
const MONEY_SCREEN = between(QUIZ, ") : moneyGated ? (", ") : gatedOut && !noScore ? (");

test("nothing in the quiz links to, or talks about, the retired webinar", () => {
  const live = code(QUIZ);
  assert.doesNotMatch(live, /webinar|masterclass/i);
  assert.doesNotMatch(live, /NURTURE_DESTINATION|decode_nurture/);
});

test("the not-now screen offers no booking at all", () => {
  assert.ok(NOT_NOW_SCREEN.length > 0, "the not-now branch was not found; rewrite this test, do not delete it");
  // Which outcome opens which screen: this alone decides who sees no calendar.
  assert.match(QUIZ, /const gatedOut = shownGate === "nurture_timing";/);
  assert.match(QUIZ, /const moneyGated = shownGate === "nurture_money";/);
  // Its comment may say what is missing; only its code and copy are checked.
  const live = code(NOT_NOW_SCREEN);
  assert.doesNotMatch(live, /payPlace|\bbelow\b|<(?:ScheduleClient|CallOffer|TimePicker|AnswerBlock)\b/);
  assert.doesNotMatch(live, /<BookingPlace\b/);
  assert.doesNotMatch(live, /CALL_FEE|pick your time|#next-step|cal\.com/i);
  // Nothing around it sells the call either: the old no-rush framing is gone
  // from the quiz and from the steps list.
  assert.doesNotMatch(code(QUIZ), /notNow|noRush|No rush|Not starting yet\?|Not booking today\?/);
  assert.doesNotMatch(code(read("app/decode/ScoreReport.tsx")), /noRush|No rush/);
  // With a score, nothing is drawn under the picture: its "later" mode holds
  // the way back and Instagram.
  assert.equal(code(NOT_NOW_WITH_SCORE).replace(") : gatedOut && !noScore ? (", "").trim(), "null");
  // The welcome-back line speaks of booking only when one follows.
  assert.match(QUIZ, /welcomeBackLine\(resumeInit\?\.name \?\? "", booking\)/);
});

test("the not-now screen says the owner's words, with the way back in them, then Instagram, and nothing else", () => {
  // Everything she reads on it: tags off, {" "} read as the space it is.
  const from = NOT_NOW_SCREEN.indexOf("<div");
  const words = code(NOT_NOW_SCREEN.slice(from)).replace(/\{" "\}/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ \./g, ".").trim();
  assert.equal(
    words,
    "Come back when you are ready. " +
      "I keep my calls for women who can start within 30 days. Your score is yours to keep. When you are ready, book from this page. " +
      "Follow @heal_thyroid_with_swapnil on Instagram",
    "word for word",
  );
  assert.match(NOT_NOW_SCREEN, /href=\{NURTURE_INSTAGRAM_URL\}/);
  assert.match(NOT_NOW_SCREEN, /Follow @heal_thyroid_with_swapnil on Instagram/);
  assert.equal((NOT_NOW_SCREEN.match(/target="_blank"/g) ?? []).length, 1, "her score stays where she left it");
  assert.equal((NOT_NOW_SCREEN.match(/rel="noopener noreferrer"/g) ?? []).length, 1);
  assert.match(NOT_NOW_SCREEN, /href=\{NURTURE_MONEY_RETURN_PATH\}[\s\S]{0,160}>\s*book from this page\s*<\/a>/, "the brief's own words are the link");
  assert.doesNotMatch(NOT_NOW_SCREEN, /KSHAMA_STORY/, "the story is on the money screen only");
  const order = ["Come back when you are ready.", "I keep my calls", "NURTURE_MONEY_RETURN_PATH", "NURTURE_INSTAGRAM_URL"].map((x) => code(NOT_NOW_SCREEN).indexOf(x));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  // The Instagram link looks as it does on the money screen, and the link inside
  // the sentence has the same colour and underline.
  const linkStyles = (screen: string) => [...screen.matchAll(/className="(inline-flex[^"]*)"\s+style=\{\{([^}]*)\}\}/g)].map((m) => `${m[1]}|${m[2]}`);
  assert.deepEqual(linkStyles(NOT_NOW_SCREEN), linkStyles(MONEY_SCREEN).slice(-2, -1));
  assert.equal((NOT_NOW_SCREEN.match(/color: "var\(--p500\)", textDecoration: "underline", textUnderlineOffset: "2px"/g) ?? []).length, 2);
});

test("a retake is a new lead: what this device remembers belongs to one lead id only", () => {
  // She comes back, answers "This month" and must be offered the calendar.
  assert.match(QUIZ, /const \[leadId, setLeadId\] = useState\(""\);/);
  assert.match(QUIZ, /const id = leadId \|\| `dq_\$\{Date\.now\(\)\}_/);
  assert.match(QUIZ, /if \(!v \|\| v\.leadId !== leadId\) return "";/);
  assert.deepEqual([...QUIZ.matchAll(/recallGateOutcome\((\w+)\)/g)].map((m) => m[1]), ["id"], "read only for the lead id in her link");
});

test("the not-now copy keeps the copy rules: no fee, no em dash, no banned words", () => {
  const text = code(NOT_NOW_SCREEN);
  assert.doesNotMatch(text, /₹|299|\bfee\b|\bcosts?\b|\bpay\b/i, "no money words");
  assert.doesNotMatch(text, /—/, "no em dashes");
  assert.doesNotMatch(text, /\b(unlock|elevate|transform|journey|dive into)\b/i, "banned words");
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
    // An override after the spread would quietly change the window the
    // planner tests prove. Who is left out is not a stage rule at all.
    assert.doesNotMatch(code(call), /minAgeHours|maxAgeDays|includeNurture/, `${name}: no override`);
  }
  // And each plan goes out under the template it was written for.
  assert.match(ROUTE, /const FREE_NUDGE_TEMPLATE = "call_nudge_day1_v1";/);
  assert.match(ROUTE, /const FREE_NUDGE_TEMPLATE2 = "call_nudge_day3_v1";/);
  assert.match(ROUTE, /template: FREE_NUDGE_TEMPLATE, candidates: freeNudgePlan\.candidates/);
  assert.match(ROUTE, /template: FREE_NUDGE_TEMPLATE2, candidates: freeNudge2Plan\.candidates/);
});

// ── "Not right now" to the budget question (nurture_money, 7-Dec-2026) ──────
//
// The money step of the PUMA filter (owner approved). She finishes the quiz,
// gives her name and number and sees her score exactly as before, then a
// thank-you with free help instead of the booking. No booking of any kind may
// appear on her screen, and nothing on it may name a price.

test("the money screen sits between the booked screen and the not-now screen", () => {
  assert.ok(MONEY_SCREEN.length > 0, "the money branch was not found; rewrite this test, do not delete it");
  const booked = QUIZ.indexOf("{already ? (");
  const money = QUIZ.indexOf(") : moneyGated ? (");
  const notNow = QUIZ.indexOf(") : gatedOut && !noScore ? (");
  const notNowNoScore = QUIZ.indexOf(") : gatedOut ? (");
  assert.ok(booked > 0 && booked < money && money < notNow && notNow < notNowNoScore, "already booked wins, then money, then not now");
  // The payment comes after all of them. It is drawn in two places, and both ask
  // for a woman who can book.
  assert.ok(notNowNoScore < QUIZ.indexOf(PAY_BRANCH));
  const live = code(QUIZ);
  assert.deepEqual(live.split("\n").filter((l) => /\bpayPlace\b/.test(l)).map((l) => l.trim()), [
    "const payPlace = (",
    "if (booking && paying) return <Shell announce={announce}>{payPlace}</Shell>;",
    PAY_BRANCH,
  ]);
  // So does what stands under the score: the answer to her question and the times.
  const below = between(live, "const below = booking ? (", "\n    ) : null;");
  const pay = between(live, "const payPlace = (", "\n    );");
  for (const [tag, home] of [["AnswerBlock", below], ["TimePicker", below], ["CallOffer", pay], ["ScheduleClient", pay]] as const) {
    assert.ok(home.includes(`<${tag}`), `${tag} is in its place`);
    assert.equal(live.split(`<${tag}`).length - 1, 1, `${tag} is nowhere else`);
  }
});

test("the money screen offers no booking at all", () => {
  // Its comment may say what is missing; only its code and copy are checked.
  const live = code(MONEY_SCREEN);
  assert.doesNotMatch(live, /payPlace|\bbelow\b|<(?:ScheduleClient|CallOffer|TimePicker|AnswerBlock)\b/);
  assert.doesNotMatch(live, /<BookingPlace\b/);
  assert.doesNotMatch(live, /CALL_FEE|pick your time|#next-step|cal\.com/i);
  // Only a woman who can book is in "book" mode.
  assert.match(QUIZ, /const booking = done && !already && !gatedOut && !moneyGated;/);
  assert.match(QUIZ, /const mode = booking \? "book" : gatedOut && !already \? "later" : "plain";/);
  assert.match(QUIZ, /<ScoreReport[^>]*?\n\s+mode=\{mode\}\n/);
  assert.equal((code(QUIZ).match(/#next-step/g) ?? []).length, 0, "the quiz itself links to no booking");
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
  assert.match(QUIZ, /: gateOutcome\(\{ timing: a\.timing, budget: a\.budget \}\);\s*const moneyGated = /, "the answers she just gave decide");
  // One event for both gates (lib/decode-gate-event.test.ts runs it).
  assert.match(QUIZ, /const nurtured = gatedOut \|\| moneyGated;/);
  assert.match(QUIZ, /if \(nurtured && !already\) pushDL\(\{ event: "decode_gate_nurture" \}\);/);
  // What the resume link shows is run in lib/decode-quiz-walk.test.ts.
});

test("the money gate sends no Meta event of its own", () => {
  // QuizComplete and Lead stay exactly as they are for every outcome; the gate
  // only changes what she is shown and which WhatsApp follows.
  const block = between(QUIZ, "const shownGate: GateOutcome =", "const hasReport");
  assert.ok(block.length > 0);
  assert.doesNotMatch(block, /trackLead|fbq|sendServerEvent|QualifiedSchedule|Schedule\b/);
});

test("the cron's free nudges and the result message read the same Gate Outcome column", () => {
  // The planner skips both gated outcomes in every stage (lib/reminder-plan.ts),
  // and the welcome planner is handed the same column for its result-only send.
  assert.match(ROUTE, /gateOutcome: freeNudgeColsBase\.gateOutcome,/);
  assert.match(ROUTE, /\{ resultOnly: c\.resultOnly, buttonsApproved: resultButtonsApproved \},/);
});
