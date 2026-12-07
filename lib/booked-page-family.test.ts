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
  MONEY_DECISION_KEY, MONEY_DECISION_MAX_AGE_MS,
  recallMoneyDecision, rememberMoneyDecision, showFamilyBlock,
} from "./booked-page-family.ts";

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

test("the PII scrub still runs in the first render", () => {
  assert.ok(PAGE.includes('      history.replaceState(null, "", window.location.pathname);'));
  assert.ok(PAGE.includes("  const [{ uid, name, date, time }] = useState(captureAndScrubParams);"));
});

test("the Schedule-on-load block is byte-identical", () => {
  const FROZEN = [
    "    // Keep identity hydrated for the Schedule advanced-matching signals.",
    "    try {",
    '      if (name) persistUserIdentity({ first_name: name.split(" ")[0] });',
    "    } catch { /* non-critical */ }",
    "",
    "    // Clarity session tag: she booked (stage only; app/lib/clarity).",
    '    if (uid) clarityTag("funnel_stage", "booked");',
    "",
    "    // ── Schedule on load ──────────────────────────────────────────────────────",
    "    if (!scheduleFiredRef.current && uid) {",
    "      // Durable across tabs and restarts, and shared with /confirm-session so",
    "      // one booking cannot fire Schedule from both pages.",
    "      if (claimScheduleOnce(uid)) {",
    "        scheduleFiredRef.current = true;",
    "",
    "        trackSchedule(",
    "          { name, date, time },",
    "          `schedule_${uid}`,",
    '          name ? { first_name: name.split(" ")[0] } : undefined,',
    "        );",
    "      } else {",
    "        scheduleFiredRef.current = true;",
    "      }",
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

test("a throwing store (private mode) costs nothing", () => {
  const bad = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } };
  assert.doesNotThrow(() => rememberMoneyDecision(YES, 1, bad));
  assert.equal(recallMoneyDecision(1, bad), "");
});

test("the quiz saves the answer at the gate and the page gates the block on it", () => {
  assert.match(code(QUIZ), /rememberMoneyDecision\(a\.decision\)/);
  const page = code(PAGE);
  assert.match(page, /setFamilyBlock\(showFamilyBlock\(recallMoneyDecision\(\)\)\)/);
  assert.match(page, /\{familyBlock && \(/);
  assert.match(page, /useState\(true\)/, "unknown must default to shown");
});
