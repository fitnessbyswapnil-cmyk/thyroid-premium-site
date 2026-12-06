/**
 * The consent lines in the /decode quiz (legal pages, 6-Dec-2026, developer
 * instructions §3.1 and §3.2).
 *
 * - The gate (her name and WhatsApp number, before the score) is a form, so
 *   the "By submitting this form" line sits directly under its button.
 * - Every booking card after the score, and the "Book my free session" button
 *   under the report that scrolls to it, carry the consultation line.
 *
 * The lines are rendered from DecodeQuiz.tsx, never from inside
 * ScheduleClient. And the gate's privacy link stays gone: the owner removed it
 * on 5-Dec-2026 (#242), and the consent line is not a way back for it.
 * Source-shape assertions, like decode-not-now.test.ts, because the failure is
 * a future edit quietly dropping a line.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const QUIZ = read("app/decode/DecodeQuiz.tsx");

/** Comments may explain the history; only code and copy are checked. */
const code = (src: string) =>
  src.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const LIVE = code(QUIZ);
const gateStart = LIVE.indexOf("if (atGate) {");
const GATE = gateStart < 0 ? "" : LIVE.slice(gateStart, LIVE.indexOf("</Shell>", gateStart));

test("the gate's consent line sits directly under its submit button, inside the form", () => {
  assert.ok(GATE.length > 0, "the gate block was not found");
  assert.match(
    GATE,
    /type="submit"[\s\S]*?<\/button>\s*<ConsentNote variant="form" \/>\s*<\/form>/,
    "the form line follows the button and closes the form",
  );
  assert.equal((LIVE.match(/<ConsentNote variant="form" \/>/g) ?? []).length, 1);
});

test("the gate still has no privacy link (owner's call, #242)", () => {
  assert.doesNotMatch(GATE, /\/privacy/);
});

test("every booking card is followed by the consultation line, from the quiz", () => {
  const cards = (LIVE.match(/<ScheduleClient\b/g) ?? []).length;
  assert.ok(cards >= 1);
  const after = LIVE.match(/<ScheduleClient\b[\s\S]*?\/>\s*<ConsentNote variant="consultation" \/>/g) ?? [];
  assert.equal(after.length, cards, "one consultation line directly after each ScheduleClient");
  assert.doesNotMatch(read("app/schedule/ScheduleClient.tsx"), /ConsentNote/, "not inside the booking card");
});

test("the report's booking button carries the consultation line too", () => {
  assert.match(LIVE, /next=\{scoreNext\}\s*\/>\s*\{scoreNext && <ConsentNote variant="consultation" \/>\}/);
});
