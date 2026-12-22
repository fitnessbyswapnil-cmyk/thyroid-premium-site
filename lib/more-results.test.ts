/**
 * /decode's "More results" section: the women coached under Miracle Veda.
 * The data and the pure functions are tested as they run; the component and
 * the page are read as source, like the rest of the /decode guards.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { MORE_RESULTS, photoOf, visibleGroups, type MoreResult } from "../app/decode/proof/more-results.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const uncommented = (s: string) =>
  s
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

const SECTION = uncommented(read("app/decode/proof/MoreResults.tsx"));
const GROUP = uncommented(read("app/decode/proof/MoreResultsGroup.tsx"));
const PAGE = uncommented(read("app/decode/page.tsx"));
const PHOTO_DIR = "public/transformations/more";

/** Width and height from a JPEG's frame header. */
function jpegSize(file: string): [number, number] {
  const b = readFileSync(join(root, file));
  for (let i = 2; i < b.length; ) {
    assert.equal(b[i], 0xff, `${file} is not a JPEG`);
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xc2) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + b.readUInt16BE(i + 2);
  }
  throw new Error(`${file} has no frame header`);
}

test("the eleven women, in the owner's order, every thyroid result before every PCOD result", () => {
  // Her facts, pinned: a wrong weight or condition here is a false claim about
  // a real woman.
  assert.deepEqual(MORE_RESULTS.map((r) => `${r.name}, ${r.state}, ${r.condition}, ${r.fromKg}-${r.toKg} kg, ${r.days} days`), [
    "Divya, Andhra Pradesh, PCOD and thyroid, 71-56 kg, 90 days",
    "Neha, Maharashtra, PCOD and thyroid, 64-53 kg, 90 days",
    "Soundarya, Karnataka, PCOD and thyroid, 74-68 kg, 45 days",
    "Anita, Maharashtra, thyroid, 61-56 kg, 30 days",
    "Mamali, Odisha, PCOD, 100-85 kg, 90 days",
    "Vijaya, Kerala, PCOD, 72-58 kg, 90 days",
    "Anjali, Tamil Nadu, PCOS, 74-61 kg, 90 days",
    "Soniya, Delhi, PCOD, 71-60 kg, 90 days",
    "Diyasha, West Bengal, PCOD, 72-62 kg, 90 days",
    "Vardhini, Telangana, PCOD, 68-62 kg, 60 days",
    "Khuman, Gujarat, PCOD, 80-75 kg, 30 days",
  ]);
  const groups = MORE_RESULTS.map((r) => r.group);
  assert.ok(groups.lastIndexOf("thyroid") < groups.indexOf("pcod"));
  assert.deepEqual(visibleGroups().map((g) => g.id), ["thyroid", "pcod"]);
});

test("each loss is her start weight minus her end weight", () => {
  for (const r of MORE_RESULTS) assert.equal(r.fromKg - r.toKg, r.lossKg, r.name);
});

test("the headline uses her own days, never a fixed 90", () => {
  assert.match(GROUP, /\$\{woman\.lossKg\} kg/);
  assert.match(GROUP, /\$\{woman\.days\} days/);
  assert.ok(!/90/.test(GROUP));
});

test("no PCOD card mentions thyroid", () => {
  for (const r of MORE_RESULTS.filter((x) => x.group === "pcod")) {
    assert.doesNotMatch(JSON.stringify(r), /thyroid|TSH/i, r.name);
  }
  // The card itself adds no condition word of its own.
  assert.doesNotMatch(GROUP, /thyroid|TSH/i);
});

test("an unapproved woman never renders, and an empty group has no heading", () => {
  const shown = visibleGroups().flatMap((g) => g.women);
  assert.deepEqual(shown.map((w) => w.slug), MORE_RESULTS.filter((r) => r.approved).map((r) => r.slug));

  const only = (group: MoreResult["group"]) =>
    MORE_RESULTS.map((r) => ({ ...r, approved: r.group === group }));
  assert.deepEqual(visibleGroups(only("thyroid")).map((g) => g.title), ["Thyroid"]);
  assert.deepEqual(visibleGroups(only("pcod")).map((g) => g.title), ["PCOD"]);
  assert.deepEqual(visibleGroups(MORE_RESULTS.map((r) => ({ ...r, approved: false }))), []);

  assert.match(SECTION, /if \(groups\.length === 0\) return null;/);
  // The list is read only through visibleGroups, and only on the server: the
  // browser code imports its type and nothing else.
  assert.ok(!SECTION.includes("MORE_RESULTS") && !SECTION.includes("use client"));
  assert.match(GROUP, /^\s*"use client";/);
  assert.deepEqual(GROUP.match(/^import .*more-results".*$/gm), ['import type { VisibleGroup } from "./more-results";']);
});

test("every approved woman has both photos, 501 x 789 and under 90 KB, and no other photo ships", () => {
  const wanted = MORE_RESULTS.filter((r) => r.approved).flatMap((r) => [
    `public${photoOf(r, "before")}`,
    `public${photoOf(r, "after")}`,
  ]);
  for (const f of wanted) {
    assert.ok(existsSync(join(root, f)), `${f} is missing`);
    assert.deepEqual(jpegSize(f), [501, 789], f);
    assert.ok(statSync(join(root, f)).size < 90 * 1024, `${f} is 90 KB or more`);
    assert.ok(!readFileSync(join(root, f)).includes("Exif\0\0"), `${f} carries camera data`);
  }
  assert.deepEqual(readdirSync(join(root, PHOTO_DIR)).map((f) => `${PHOTO_DIR}/${f}`).sort(), [...wanted].sort());
});

test("the section says whose clients they were and that a result is not typical", () => {
  const text = SECTION.replace(/&apos;/g, "'").replace(/\s+/g, " ");
  assert.ok(text.includes("Coached under Miracle Veda, now part of"));
  assert.ok(text.includes("Each card is one client's own outcome, not a typical result."));
  assert.ok(!/coaching team/i.test(text));
});

test("PCOD opens with three, the button counts the rest from the data, and nothing scrolls sideways", () => {
  const limits = Object.fromEntries(visibleGroups().map((g) => [g.id, g.limit]));
  assert.deepEqual(limits, { thyroid: Infinity, pcod: 3 });
  assert.match(GROUP, /Show \{hidden\} more/);
  assert.match(GROUP, /group\.women\.slice\(0, group\.limit\)/);
  assert.match(GROUP, /const hidden = group\.women\.length - shown\.length;/);
  assert.ok(!/scroll-snap|overflow-x:\s*(auto|scroll)/.test(read("app/decode/premium/more-results.css")));
});

test("it sits right after the wall and before that band's button, and the wall keeps its four", () => {
  assert.match(PAGE, /<CaseWall \/>\s*<MoreResults \/>\s*<ButtonRow \/>/);
  const wall = read("app/components/TransformationWall.tsx");
  assert.equal((wall.match(/src: "\/transformations\//g) ?? []).length, 4);
});
