/**
 * /booking-confirmed: the "bring whoever decides with you" rule, the footer's
 * qualification wording, and a guard that the page's tracking stayed frozen.
 *
 * The page fires Schedule, the event the ads optimise for. Display edits to it
 * must leave every tracking line byte-identical, so the frozen block is held
 * here as text.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  HAS_REPORT_KEY, MONEY_DECISION_KEY, MONEY_DECISION_MAX_AGE_MS,
  decidesTogether, recallMoneyDecision, recallNoReport, rememberMoneyDecision, rememberReport, showFamilyBlock,
} from "./booked-page-family.ts";
import { BUDGET_ANSWERS, BUDGET_DISCUSS, BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS } from "./budget-answers.ts";
import { partnerAskedAfter } from "./decode-commitment.ts";

const ROOT = join(import.meta.dirname, "..");
const PAGE = readFileSync(join(ROOT, "app/booking-confirmed/page.tsx"), "utf8");
const QUIZ = readFileSync(join(ROOT, "app/decode/DecodeQuiz.tsx"), "utf8");

/** Code and copy only, so a comment explaining the history cannot satisfy or
 *  fail a wording check. */
const code = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const YES = "Yes, I decide on my own";
const SPOUSE = "No, I need to discuss it with my spouse or family";

// ── The decision ─────────────────────────────────────────────────────────────

test("the two answers tested here are the quiz's own wording", () => {
  assert.ok(QUIZ.includes(`"${YES}"`), "quiz yes option changed");
  assert.ok(QUIZ.includes(`"${SPOUSE}"`), "quiz spouse option changed");
});

test("she decides on her own: the family block is hidden", () => {
  assert.equal(showFamilyBlock(YES), false);
});

test("she decides with spouse or family: the family block is shown", () => {
  assert.equal(showFamilyBlock(SPOUSE), true);
});

test("answer unknown (other funnel, direct visit, cleared storage): shown", () => {
  for (const v of [undefined, null, "", "   ", "something else"]) {
    assert.equal(showFamilyBlock(v), true, String(v));
  }
});

// ── The footer ───────────────────────────────────────────────────────────────

test("footer says the certificates are a qualification, not current certification", () => {
  const src = code(PAGE);
  assert.match(src, /"ACE & INFS qualified"/);
  assert.doesNotMatch(src, /INFS certified/);
});

// ── Tracking stays frozen ───────────────────────────────────────────────────

test("tracking imports are unchanged", () => {
  for (const line of [
    'import { claimScheduleOnce, trackSchedule } from "../lib/analytics";',
    'import { clarityTag } from "../lib/clarity";',
    'import { persistUserIdentity } from "../components/tracking/UserIdentityTracker";',
  ]) {
    assert.ok(PAGE.includes(line), line);
  }
});

// 9-Dec-2026 (TRK-02), changed on purpose with the page: the booking now comes
// from the hand-off (lib/booking-handoff), not from the page address, and the
// Schedule block asks scheduleDecision for the id. lib/booking-handoff.test.ts
// runs that block both ways. The id is still schedule_<uid>.
test("an old link's query is still stripped in the first render, and the booking comes from the hand-off", () => {
  assert.ok(PAGE.includes('      history.replaceState(null, "", window.location.pathname);'));
  assert.ok(PAGE.includes("  const [handoff] = useState(readBookingHandoff);"));
  assert.ok(PAGE.includes("  const { uid, name, date, time } = handoff ?? NO_BOOKING;"));
  assert.ok(!PAGE.includes("captureAndScrubParams"), "the address is no longer read");
});

test("the Schedule block is byte-identical", () => {
  const FROZEN = [
    "    // Keep identity hydrated for the Schedule advanced-matching signals.",
    "    try {",
    '      if (name) persistUserIdentity({ first_name: name.split(" ")[0] });',
    "    } catch { /* non-critical */ }",
    "",
    "    // Clarity session tag: she booked (stage only; app/lib/clarity).",
    '    if (uid) clarityTag("funnel_stage", "booked");',
    "",
    "    // ── Schedule, when the server says it is due ──────────────────────────────",
    "    // Only for a booking the calendar page handed over (uid is empty without",
    "    // a hand-off), and only once per booking: the claim is durable across tabs",
    "    // and restarts, and it is made only when the event fires, so a reload while",
    "    // the page still asks loses nothing. The id is schedule_<uid>, built by",
    "    // scheduleDecision once scheduleIsDue has the server's answer",
    "    // (lib/booking-handoff).",
    "    if (!scheduleFiredRef.current && uid) {",
    "      scheduleFiredRef.current = true;",
    "      void scheduleIsDue(uid).then((due) => {",
    "        if (!due) return;",
    "        const decision = scheduleDecision({ handoff, alreadyClaimed: !claimScheduleOnce(uid) });",
    "        if (decision.fire) {",
    "          trackSchedule(",
    "            decision.eventId,",
    '            name ? { first_name: name.split(" ")[0] } : undefined,',
    "          );",
    "        }",
    "      });",
    "    }",
  ].join("\n");
  assert.ok(PAGE.includes(FROZEN), "the Schedule effect was edited");
  assert.equal(PAGE.split("trackSchedule(").length - 1, 1, "Schedule must fire from exactly one call");
});

test("the page makes no network call of its own", () => {
  assert.doesNotMatch(code(PAGE), /\bfetch\(|sendBeacon|XMLHttpRequest/);
});

// ── The answer reaches the booked page (saved by the quiz, read by the page) ──

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

test("saved answer round-trips; stale, future, garbage or missing reads as unknown", () => {
  const st = memStore(); const now = 1_800_000_000_000;
  rememberMoneyDecision(YES, now, st);
  assert.equal(recallMoneyDecision(now + 60_000, st), YES);
  assert.equal(showFamilyBlock(recallMoneyDecision(now + 60_000, st)), false);
  assert.equal(recallMoneyDecision(now + MONEY_DECISION_MAX_AGE_MS + 1, st), "", "stale");
  assert.equal(recallMoneyDecision(now - 10 * 60_000, st), "", "saved in the future");
  st.setItem(MONEY_DECISION_KEY, "{not json"); assert.equal(recallMoneyDecision(now, st), "");
  assert.equal(recallMoneyDecision(now, memStore()), "");
  assert.equal(recallMoneyDecision(now, null), "");
  rememberMoneyDecision(SPOUSE, now, st);
  assert.equal(showFamilyBlock(recallMoneyDecision(now, st)), true);
});

/** What the booked page reads for these answers, through the line the quiz runs
 *  at the gate (held to these words in a test below). */
function kept(a: { budget: string; decision: string }): string {
  const st = memStore(); const now = 1_800_000_000_000;
  rememberMoneyDecision(partnerAskedAfter(a) === "budget" ? a.budget : a.decision, now, st);
  return recallMoneyDecision(now, st);
}

test("whatever she can invest, the decision answer is what is kept and what decides the block", () => {
  for (const budget of [...BUDGET_ANSWERS, BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS, ""]) {
    for (const decision of [YES, SPOUSE]) {
      const answer = kept({ budget, decision });
      assert.equal(answer, decision, `${budget} is not kept`);
      assert.equal(showFamilyBlock(answer), decision === SPOUSE, budget);
      assert.equal(decidesTogether(answer), decision === SPOUSE, budget);
    }
  }
});

test("saved before 28-Dec-2026: she will discuss it at home, then says she decides alone, and the block is still shown", () => {
  for (const decision of [YES, SPOUSE]) {
    const answer = kept({ budget: BUDGET_DISCUSS, decision });
    assert.equal(showFamilyBlock(answer), true, decision);
    assert.equal(decidesTogether(answer), true, decision);
  }
});

test("the report answer is kept as yes or no, and only a kept no changes the offer", () => {
  const st = memStore(); const now = 1_800_000_000_000;
  assert.equal(recallNoReport(now, st), false, "nothing kept");
  rememberReport(false, now, st);
  assert.deepEqual([...st.m], [[HAS_REPORT_KEY, JSON.stringify({ answer: "no", at: now })]]);
  assert.equal(recallNoReport(now, st), true);
  assert.equal(recallNoReport(now + MONEY_DECISION_MAX_AGE_MS + 1, st), false, "stale");
  rememberReport(true, now, st);
  assert.equal(recallNoReport(now, st), false);
  assert.equal(recallNoReport(now, null), false);
});

test("a throwing store (private mode) costs nothing", () => {
  const bad = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } };
  assert.doesNotThrow(() => rememberMoneyDecision(YES, 1, bad));
  assert.equal(recallMoneyDecision(1, bad), "");
});

test("the quiz saves the answer at the gate and the page gates the block on it", () => {
  assert.match(code(QUIZ), /rememberMoneyDecision\(partnerAskedAfter\(a\) === "budget" \? a\.budget : a\.decision\);/);
  const page = code(PAGE);
  assert.match(page, /setFamilyBlock\(showFamilyBlock\(recallMoneyDecision\(\)\)\)/);
  assert.match(page, /\{familyBlock && \(/);
  assert.match(page, /useState\(true\)/, "unknown must default to shown");
});

// ── She decides with someone: the line above the button, and the invite ───────

test("decidesTogether: only when she said so, never on an unknown answer", () => {
  assert.equal(decidesTogether(SPOUSE), true);
  assert.equal(decidesTogether(BUDGET_DISCUSS), true);
  for (const v of [YES, "", null, undefined, "something else"]) assert.equal(decidesTogether(v), false, String(v));
});

test("the score screen says it above the button, in the booking mode only, whatever she said about bringing them", () => {
  const score = code(readFileSync(join(ROOT, "app/decode/ScoreReport.tsx"), "utf8"));
  const line = "You decide together. Pick a time when they can join for 15 minutes.";
  assert.match(score, new RegExp(`mode === "book" && together && \\(\\s*<p className="scale-together">${line}</p>`));
  assert.ok(score.indexOf(line) < score.indexOf("<span>Book my call</span>"), "above the button");
  const quiz = code(QUIZ);
  assert.match(quiz, /const together = partnerAskedAfter\(a\) !== null \|\| \(resumed && decidesTogether\(recallMoneyDecision\(\)\)\);/);
  // It changes no gate: the booking depends on nothing it reads.
  assert.match(quiz, /const booking = done && !already && !gatedOut && !moneyGated;/);
  assert.match(quiz, /together=\{together\}/);
});

test("the invite button is hers only, needs a slot, and nothing says he", () => {
  const page = code(PAGE);
  assert.match(page, /setTogether\(decidesTogether\(recallMoneyDecision\(\)\)\)/);
  assert.match(page, /const \[together, setTogether\] = useState\(false\)/, "unknown shows no invite");
  assert.match(page, /\{together && dispDate && dispTime && \(\s*<a className="bk-invite" href=\{WHATSAPP_HREF\} onClick=\{\(e\) => openOnTap\(e, partnerInviteHref\(dispDate, dispTime\)\)\}/);
  assert.doesNotMatch(page, /\b(he|him) can\b|invite to him/i);
});
