/**
 * Numbers and labels worked out from her answers stay on her own screen and in
 * the owner's sheet (TRK-04). This file holds each place they were taken out
 * of, so none comes back:
 *
 *   - session recordings: the quiz and the result card are masked, and the one
 *     session tag left says how far she got, never how she answered;
 *   - the browser's dataLayer: the homepage checklist pushes no event;
 *   - the booking hand-off and Cal.com: no score is stored or passed on;
 *   - the public lead-status answer: no internal Lead Score;
 *   - the server log: a score is logged as present, never as a number.
 *
 * The two numbers on her own result screen (patternScore, markersHit) are
 * still answered to the page she reopens from her link; that is held, both
 * ways, in lib/public-routes-locked.test.ts. "No score in a link" is held in
 * lib/decode-resume-source.test.ts.
 *
 * Code in app/ cannot be loaded by `node --test`, so it is checked as text.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { FUNNEL_STAGES } from "../app/lib/clarity.ts";
import { leadStatusFrom } from "./lead-lookup.ts";

const root = (p: string) => join(import.meta.dirname, "..", p);
const read = (p: string) => readFileSync(root(p), "utf8");

/** Every .ts/.tsx file under a folder, tests left out. */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(root(dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(root(rel)).isDirectory()) out.push(...sources(rel));
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".test.ts")) out.push(rel);
  }
  return out;
}

const APP = sources("app");
const LIB = sources("lib");
const QUIZ = read("app/decode/DecodeQuiz.tsx");
const REPORT = read("app/decode/ScoreReport.tsx");

/** Files in `files` whose text matches `re`. */
const holding = (files: string[], re: RegExp) => files.filter((f) => re.test(read(f)));

// ── Session recordings: masked, and tagged with the stage only ──────────────

test("the quiz is one masked section, and every screen of it is drawn inside that section", () => {
  assert.match(QUIZ, /data-clarity-mask/);
  const shell = QUIZ.slice(QUIZ.indexOf("function Shell("));
  assert.ok(shell.length > 0 && QUIZ.indexOf("function Shell(") > 0, "Shell was not found; rewrite this test, do not delete it");
  assert.match(shell, /<section id="quiz"[^>]*data-clarity-mask="true"[^>]*>/);
  // The component above Shell returns nothing but a <Shell>, so no question,
  // answer or score is drawn outside the masked section.
  const body = QUIZ.slice(QUIZ.indexOf("export default function"), QUIZ.indexOf("function Shell("));
  const returns = [...body.matchAll(/^ {2,6}return \(\s*\n\s*(<[A-Za-z.]+)/gm)].map((m) => m[1]);
  assert.ok(returns.length >= 4, "the quiz's screens were not found; rewrite this test, do not delete it");
  assert.deepEqual([...new Set(returns)], ["<Shell"]);
});

test("the result card is masked wherever it is drawn", () => {
  const card = REPORT.slice(REPORT.indexOf("export default function ScoreReport"));
  const rootTag = card.slice(card.indexOf("return ("), card.indexOf(">", card.indexOf("<div", card.indexOf("return ("))) + 1);
  assert.match(rootTag, /<div[^>]*data-clarity-mask="true"[^>]*>$/, "the card's outermost element carries the mask");
});

test("the mask reader notices a section or a card that lost its attribute", () => {
  assert.doesNotMatch('<section id="quiz" className={s.root}>', /<section id="quiz"[^>]*data-clarity-mask="true"[^>]*>/);
  assert.match('<section id="quiz" className={s.root} data-clarity-mask="true">', /<section id="quiz"[^>]*data-clarity-mask="true"[^>]*>/);
});

test("no page tags a session with a tier, a score or anything but a fixed funnel stage", () => {
  assert.deepEqual(holding(APP, /clarityTag\(\s*["'`]lead_tier/), [], 'clarityTag("lead_tier" came back');
  assert.deepEqual(holding([...APP, ...LIB], /lead_tier|leadTierTag|LEAD_TIER_TAGS/), []);
  // Every call, anywhere in app/: the key is funnel_stage and the value is a
  // written-out stage, never a variable that could hold something of hers.
  const calls = APP.filter((f) => f !== "app/lib/clarity.ts").flatMap((f) =>
    [...read(f).matchAll(/clarityTag\(([^)]*)\)/g)].map((m) => m[1].trim()),
  );
  assert.ok(calls.length >= 4, "the stage tags were not found");
  const allowed = new Set(FUNNEL_STAGES.map((s) => `"funnel_stage", "${s}"`));
  for (const c of calls) assert.ok(allowed.has(c), `clarityTag(${c}) is not a fixed funnel stage`);
  assert.deepEqual([...FUNNEL_STAGES], ["quiz_started", "quiz_completed", "booked"]);
});

test("nothing in app/ talks to Clarity except through the one tagger", () => {
  // No custom event, identifier or upgrade call, and no second way to set a tag.
  const direct = holding(
    APP.filter((f) => f !== "app/lib/clarity.ts"),
    /\bclarity\(\s*["'`](set|event|identify|upgrade|consent)/,
  );
  assert.deepEqual(direct, []);
  const tagger = read("app/lib/clarity.ts");
  assert.deepEqual([...tagger.matchAll(/\bc\(\s*"([a-z]+)"/g)].map((m) => m[1]), ["set", "set"], "the tagger only ever sets a tag");
});

// ── The dataLayer: the homepage checklist pushes nothing ────────────────────

test("the homepage checklist event is gone, and the checklist imports no tracker", () => {
  assert.deepEqual(holding([...APP, ...LIB], /trackSymptomPattern|symptom_pattern|symptom_count/), []);
  const chips = read("app/components/SymptomChips.tsx");
  assert.doesNotMatch(chips, /@\/app\/lib\/analytics|pushDL\(|dataLayer|fbq\(/);
  // What she ticked stays in this tab's own storage for the page, as before.
  assert.match(chips, /sessionStorage\.setItem\(SYMPTOM_TALLY_KEY/);
});

// ── The booking hand-off and Cal.com ────────────────────────────────────────

test("no file under app/ or lib/ carries the old booking score key", () => {
  assert.deepEqual(holding(APP, /qscore/i), [], "no file under app/ contains qscore");
  assert.deepEqual(holding(LIB, /qscore/i), []);
});

test("the booking hand-off stores her prefill and lead id, and no score", () => {
  const schedule = read("app/schedule/ScheduleClient.tsx");
  const at = schedule.indexOf("localStorage.setItem(NATIVE_BOOKING_KEY");
  assert.ok(at > 0, "the hand-off write was not found; rewrite this test, do not delete it");
  const write = schedule.slice(at, schedule.indexOf("}));", at));
  const keys = [...write.matchAll(/^\s{8}([A-Za-z_0-9]+)\s*[:,]/gm)].map((m) => m[1]);
  assert.deepEqual(keys, ["step1", "leadId", "startedAt"]);
  assert.doesNotMatch(write.replace(/^\s*\/\/.*$/gm, ""), /score|tier/i);
  // The address it sends her to carries the lead id and nothing else.
  assert.match(schedule, /window\.location\.href = `\/session-booked\?leadId=\$\{encodeURIComponent\(leadId\)\}`;/);
  assert.equal((schedule.match(/window\.location\.href = /g) ?? []).length, 1);
});

test("the hand-off reader sees a score key if one ever comes back", () => {
  const bad = "        step1: { name },\n        leadId,\n        score: extraAnswers?.leadScore,\n        startedAt: now,\n";
  assert.deepEqual([...bad.matchAll(/^\s{8}([A-Za-z_0-9]+)\s*[:,]/gm)].map((m) => m[1]), ["step1", "leadId", "score", "startedAt"]);
});

// ── The public lead-status answer ───────────────────────────────────────────

test("lead-status answers no Lead Score, and still answers what the return visit reads", () => {
  const header = ["Timestamp", "Lead ID", "Name", "Booking Status", "Session Date", "Lead Score", "Thyroid Score", "Blockers", "Gate Outcome"];
  const row = (cells: Record<string, string>) => header.map((h) => cells[h] ?? "");
  const id = "dq_1764512345678_ab12cd";
  const s = leadStatusFrom(
    [header, row({ "Lead ID": id, Name: "Test Lead", "Lead Score": "83", "Booking Status": "Booked", "Session Date": "2 Dec 2026, 11:00", "Thyroid Score": "43", Blockers: "3" })],
    id,
  );
  // Blocked.
  assert.ok(!("score" in s));
  assert.ok(!JSON.stringify(s).includes("83"));
  // Let through.
  assert.equal(s.found, true);
  assert.equal(s.booked, true);
  assert.equal(s.sessionDate, "2 Dec 2026, 11:00");
  assert.equal(s.gate, "");
  assert.equal(s.patternScore, 43);
  assert.equal(s.markersHit, 3);
});

test("the quiz is the only page that asks for lead-status, and it reads no Lead Score from it", () => {
  assert.deepEqual(holding(APP, /fetch\(\s*`\/api\/lead-status/), ["app/decode/DecodeQuiz.tsx"]);
  const at = QUIZ.indexOf("fetch(`/api/lead-status");
  const block = QUIZ.slice(at, QUIZ.indexOf(".catch", at));
  assert.doesNotMatch(block, /d\??\.score\b|\bscore\?: number/);
});

// ── The server log ──────────────────────────────────────────────────────────

/** Every console.* call in a source, each as one string up to its closing `);`. */
function logCalls(source: string): string[] {
  return [...source.matchAll(/console\.(?:log|info|warn|error|debug)\(([\s\S]*?)\);/g)].map((m) => m[1]);
}

test("the quiz route logs that a score came, never the number", () => {
  const route = read("app/api/quiz-lead/route.ts");
  assert.ok(!route.includes("score=${"), "app/api/quiz-lead/route.ts has no score=${");
  assert.match(route, /QuizComplete → Meta leadId=\$\{leadId\} score=present result=/);
  const logs = logCalls(route);
  assert.ok(logs.length >= 20, "the route's log lines were not found");
  for (const line of logs) {
    assert.doesNotMatch(
      line,
      /\$\{[^}]*(patternScore|markersHit|leadScore|leadTier|gateOutcome|\bscore\b|\bmarkers\b|\btier\b)[^}]*\}/,
      `a log line prints a value worked out from her answers: ${line.slice(0, 80)}`,
    );
  }
});

test("the log reader sees a printed score if one ever comes back", () => {
  const bad = "console.log(`[quiz-lead] sent leadId=${leadId} score=${payload.patternScore}`);";
  assert.equal(logCalls(bad).length, 1);
  assert.match(logCalls(bad)[0], /\$\{[^}]*patternScore[^}]*\}/);
  assert.deepEqual(logCalls("const score = 1;"), []);
});

test("the Meta send beside that log line is as it was", () => {
  const route = read("app/api/quiz-lead/route.ts");
  // This package changed the log text only. The event, its id and its
  // contents are untouched, and the score is not among them.
  assert.match(route, /sendCAPIEvent\("QuizComplete", \{\s*eventId: `quiz_\$\{leadId\}`,/);
  assert.match(route, /customData: quizCompleteCustomData\(\),/);
});
