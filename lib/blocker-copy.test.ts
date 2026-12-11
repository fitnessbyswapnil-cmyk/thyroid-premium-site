/**
 * lib/blocker-copy.test.ts — the rules every word on the Blocker Map and in
 * its WhatsApp messages keeps.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOTS, type RootId } from "./root-cause.ts";
import {
  BLOCKER_COPY,
  BLOCKER_ORDER,
  MAP_TEMPLATE,
  MAP_TEMPLATE_BODY,
  MAP_TEMPLATE_BUTTON,
  MESSAGES,
  PAGE,
  SIGN_LABELS,
} from "./blocker-copy.ts";

const URL = "https://www.swapnilumbarkarfitness.in/map/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** Every string she can read, with sample data in the functions. */
function everyLine(): string[] {
  const page = Object.values(PAGE).map((v) => (typeof v === "function" ? (v as (x: never) => string)("Test" as never) : v));
  return [
    ...Object.values(BLOCKER_COPY).flatMap((b) => [b.name, b.line]),
    ...Object.values(SIGN_LABELS),
    ...page,
    PAGE.heading(""),
    PAGE.sealedName(4),
    MESSAGES.quiz("Test", "Friday, 18 December", "11:00 am", URL),
    MESSAGES.report("Test", "Friday, 18 December", "11:00 am", URL),
    MESSAGES.updated("Test", URL),
    MAP_TEMPLATE_BODY,
    MAP_TEMPLATE_BUTTON,
  ];
}

test("no cure, reversal or healing words, no guarantee", () => {
  for (const line of everyLine()) {
    assert.doesNotMatch(line, /\bcur(e|es|ed|ing)\b|\brevers(e|es|ed|al|ing)\b|\bheal(s|ed|ing)?\b|guarantee|permanent|forever|miracle/i, line);
  }
});

test("no weight promise and no number of kilos", () => {
  for (const line of everyLine()) {
    assert.doesNotMatch(line, /\d\s*(kg|kilo)|\bkgs?\b|you will lose|lose \d|drop \d/i, line);
  }
});

test("no doctor claim, no diagnosis, no medicine advice", () => {
  for (const line of everyLine()) {
    // The footer's own disclaimer is the one place the word may appear.
    const rest = line.replace("not a diagnosis", "");
    assert.doesNotMatch(rest, /diagnos/i, line);
    assert.doesNotMatch(line, /\bDr\b\.?|\bRx\b|prescri|stethoscope|clinic\b|medicine|medication|tablet|\bdose\b|dosage|you have \w+ disease|disease|disorder/i, line);
  }
  assert.match(PAGE.footer, /lifestyle coaching, not a diagnosis/i);
  assert.match(PAGE.footer, /your doctor/i);
});

test("no em dash anywhere, and the WhatsApp texts are plain ASCII (no emoji)", () => {
  for (const line of everyLine()) assert.ok(!line.includes("—"), line);
  const texts = [
    MESSAGES.quiz("Test", "Friday, 18 December", "11:00 am", URL),
    MESSAGES.report("Test", "Friday, 18 December", "11:00 am", URL),
    MESSAGES.updated("Test", URL),
    MAP_TEMPLATE_BODY,
    MAP_TEMPLATE_BUTTON,
  ];
  for (const t of texts) assert.match(t, /^[\x20-\x7E]+$/, t);
});

test("each WhatsApp text carries the link and her first name, nothing else of her", () => {
  for (const t of [
    MESSAGES.quiz("Test", "Friday, 18 December", "11:00 am", URL),
    MESSAGES.report("Test", "Friday, 18 December", "11:00 am", URL),
    MESSAGES.updated("Test", URL),
  ]) {
    assert.ok(t.includes(URL), t);
    assert.ok(t.startsWith("Hi Test,"), t);
  }
});

test("the blockers are her roots: same ids and the same names as lib/root-cause ROOTS", () => {
  const rootIds = (Object.keys(ROOTS) as RootId[]).filter((id) => id !== "other").sort();
  assert.deepEqual([...BLOCKER_ORDER].sort(), rootIds);
  assert.deepEqual(Object.keys(BLOCKER_COPY).sort(), rootIds);
  for (const id of BLOCKER_ORDER) assert.equal(BLOCKER_COPY[id].name, ROOTS[id].name, id);
});

test("lines stay short enough to read on a phone", () => {
  for (const b of Object.values(BLOCKER_COPY)) assert.ok(b.line.length <= 130, b.line);
  for (const t of [MESSAGES.quiz("Test", "Wednesday, 30 September", "11:30 am", URL), MESSAGES.report("Test", "Wednesday, 30 September", "11:30 am", URL)]) {
    assert.ok(t.length <= 300, t);
  }
});

test("the template spec in docs/templates holds the same name, body and button as the code", () => {
  const doc = readFileSync(join(process.cwd(), "docs/templates/precall_map_ready_v1.md"), "utf8");
  assert.ok(doc.startsWith(`# ${MAP_TEMPLATE}\n`));
  const body = doc.split("## Body (exact)")[1]?.match(/```text\n([\s\S]*?)\n```/)?.[1];
  assert.equal(body, MAP_TEMPLATE_BODY);
  assert.match(doc, /\| Category \| UTILITY \|/);
  assert.ok(doc.includes(`"${MAP_TEMPLATE_BUTTON}"`));
  assert.ok(doc.includes("https://www.swapnilumbarkarfitness.in/map/{{1}}"));
  // One body placeholder: her first name.
  assert.deepEqual(MAP_TEMPLATE_BODY.match(/\{\{\d+\}\}/g), ["{{1}}"]);
});
