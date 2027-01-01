/**
 * The return visit to /decode/quiz, read from the source (QZ-01).
 *
 * lib/decode-resume.test.ts holds the rules. This file holds the page to
 * them: the score comes from her row and from nowhere else, a missing score
 * draws no number, the marker count is counted off the list, and the words a
 * returning woman reads are the ones the owner approved.
 *
 * Code in app/ cannot be loaded by `node --test`, so it is checked as text.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = (p: string) => join(import.meta.dirname, "..", p);
const read = (p: string) => readFileSync(root(p), "utf8");
const QUIZ = read("app/decode/DecodeQuiz.tsx");

const between = (src: string, from: string, to: string): string => {
  const start = src.indexOf(from);
  if (start < 0) return "";
  const end = src.indexOf(to, start + from.length);
  return end < 0 ? "" : src.slice(start, end);
};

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

const RESUME_EFFECT = between(QUIZ, "// Resume link from WhatsApp", "setI(QUESTIONS.length + 1);");

test("the resume effect reads the score through the parser, never through Number()", () => {
  assert.ok(RESUME_EFFECT.length > 0, "the resume effect was not found; rewrite this test, do not delete it");
  assert.ok(!QUIZ.includes('Number(q.get("s"))'), "Number(null) is 0: a link with no score must not become a score of 0");
  assert.match(RESUME_EFFECT, /const urlScore = parseResumeScore\(q\.get\("s"\)\);/);
  assert.match(RESUME_EFFECT, /if \(urlScore !== null\) setResumeScore\(urlScore\);/);
  assert.match(QUIZ, /import \{ parseResumeScore, pickResumeScore \} from "@\/lib\/decode-resume";/);
});

test("the score she is shown comes from her row, and the sheet outranks the address", () => {
  const status = between(RESUME_EFFECT, "fetch(`/api/lead-status", ".catch");
  assert.ok(status.length > 0);
  assert.match(status, /setResumeScore\(pickResumeScore\(urlScore, typeof d\?\.patternScore === "number" \? d\.patternScore : null\)\);/);
  assert.match(status, /if \(typeof d\?\.markersHit === "number"\) setResumeHits\(d\.markersHit\);/);
  // The page learns the lookup has settled whether it worked or not, so a
  // failed lookup ends in the welcome-back screen and not in a spinner.
  assert.match(RESUME_EFFECT, /\.catch\(\(\) => \{\}\)\s*\.finally\(\(\) => \{ clearTimeout\(limit\); setStatusLoaded\(true\); \}\);/);
  assert.match(RESUME_EFFECT, /const limit = setTimeout\(\(\) => stop\.abort\(\), FREE_TIMES_TIMEOUT_MS\);/, "a lookup that hangs settles too");
});

test("the resume effect no longer answers the report question for her", () => {
  assert.doesNotMatch(QUIZ, /report:\s*"Yes, from the last 6 months"/);
  assert.doesNotMatch(RESUME_EFFECT, /setA\(/, "a return visit sets no answers: her taps are gone");
});

test("no link to the quiz carries a score", () => {
  // A score in a URL ends up in logs, the address bar and analytics.
  const offenders = [...sources("app"), ...sources("lib")].filter((f) => read(f).includes("&s="));
  assert.deepEqual(offenders, []);
  assert.doesNotMatch(read("lib/whatsapp.ts"), /[?&]s=\$\{/);
  assert.doesNotMatch(read("lib/draft-message.ts"), /[?&]s=\$\{/);
});

test("the marker count is counted off the list, with no literal 7 in the maths or the copy", () => {
  assert.match(QUIZ, /const MARKER_COUNT = markers\(\{\}\)\.length;/);
  for (const literal of ["/ 7)", "* 7)", "/7)"]) assert.ok(!QUIZ.includes(literal), `DecodeQuiz.tsx still has "${literal}"`);
  assert.match(QUIZ, /const score100 = resumeScore \?\? Math\.round\(\(hits \/ MARKER_COUNT\) \* 100\);/);
  assert.match(QUIZ, /const scoreNow = Math\.round\(\(hitsNow \/ MARKER_COUNT\) \* 100\);/);
  assert.equal((QUIZ.match(/\/\$\{MARKER_COUNT\}\)`/g) ?? []).length, 2, "both sheet sentences write the count from the list");
  assert.match(QUIZ, /total=\{MARKER_COUNT\}/);
  // The score picture takes its studs, words and pointer from what it is
  // handed; lib/score-screen.test.ts holds it to that.
});

test("there are seven markers, the number her WhatsApp result quotes", () => {
  const list = between(QUIZ, "function markers(a: A)", "\n}\n");
  assert.ok(list.length > 0, "markers() was not found; rewrite this test, do not delete it");
  const count = (list.match(/\{ label: "/g) ?? []).length;
  assert.equal(
    count,
    7,
    "assessment_result_v2 says 'of 7' in approved text; a new marker count needs a new template (Part B)",
  );
  assert.match(read("docs/templates/approved/assessment_result_v2.md"), /Markers found: \{\{4\}\} of 7/);
});

test("a return visit draws no number until her row has answered, and none at all without a score", () => {
  assert.match(QUIZ, /const resumeLoading = resumed && !statusLoaded;/);
  assert.match(QUIZ, /const noScore = resumed && statusLoaded && resumeScore == null;/);
  const loading = QUIZ.indexOf("if (resumeLoading) {");
  const report = QUIZ.indexOf("<ScoreReport");
  assert.ok(loading > 0 && loading < report, "the waiting screen returns before the report can be drawn");
  assert.doesNotMatch(between(QUIZ, "if (resumeLoading) {", "const resumeNote"), /ScoreReport|score100|shownHits/);
  assert.match(QUIZ, /\{!noScore && \(\s*<ScoreReport/, "no stored score: no picture and no count");
  // Her taps are gone on a return visit, so the list of signs is not drawn.
  assert.match(QUIZ, /markers=\{resumed \? null : ms\}/);
  // The count comes from her row when it holds one.
  assert.match(QUIZ, /resumeHits != null && resumeHits <= MARKER_COUNT \? resumeHits/);
});

test("the words a returning woman reads", () => {
  // No stored score. With her name, and without it.
  assert.ok(QUIZ.includes("`${name ? `Welcome back, ${name}.` : \"Welcome back.\"} Your result is saved.${canBook ? \" Pick a time for your call.\" : \"\"}`"));
  assert.match(QUIZ, /\{noScore && \(\s*<h2 className=\{s\.ask\} data-ask>\s*\{welcomeBackLine\(resumeInit\?\.name \?\? "", booking\)\}\s*<\/h2>\s*\)\}/);
  // Above the booking: one line that fits a woman with a report and one without.
  assert.ok(
    QUIZ.includes('"I prepare from your answers before we speak. If you have a blood report, keep it ready to send on WhatsApp."'),
  );
  assert.match(QUIZ, /const resumeNote = resumed \? \(\s*<p [^>]*>\s*\{RESUME_NOTE\}\s*<\/p>\s*\) : null;/, "on a return visit only");
  assert.match(QUIZ, /\{!noTimes && resumeNote\}\s*<TimePicker\b/, "straight above the times she picks from, and not when no time is open");
  assert.equal((QUIZ.match(/\bresumeNote\b/g) ?? []).length, 2, "made once and drawn once");
});
