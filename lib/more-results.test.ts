/**
 * /decode's "More results" section: the women with PCOD, and the four
 * thyroid clients on the results wall above it (wall-more.ts).
 * The data and the pure functions are tested as they run; the component and
 * the page are read as source, like the rest of the /decode guards.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { LIMIT, MORE_RESULTS, photoOf, visibleWomen } from "../app/decode/proof/more-results.ts";
import { WALL_MORE } from "../app/decode/proof/wall-more.ts";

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

test("the seven women with PCOD, in the owner's order", () => {
  // Her facts, pinned: a wrong weight or condition here is a false claim about
  // a real woman.
  assert.deepEqual(MORE_RESULTS.map((r) => `${r.name}, ${r.state}, ${r.condition}, ${r.fromKg}-${r.toKg} kg, ${r.days} days`), [
    "Mamali, Odisha, PCOD, 100-85 kg, 90 days",
    "Vijaya, Kerala, PCOD, 72-58 kg, 90 days",
    "Anjali, Tamil Nadu, PCOS, 74-61 kg, 90 days",
    "Soniya, Delhi, PCOD, 71-60 kg, 90 days",
    "Diyasha, West Bengal, PCOD, 72-62 kg, 90 days",
    "Vardhini, Telangana, PCOD, 68-62 kg, 60 days",
    "Khuman, Gujarat, PCOD, 80-75 kg, 30 days",
  ]);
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
  for (const r of MORE_RESULTS) {
    assert.doesNotMatch(JSON.stringify(r), /thyroid|TSH/i, r.name);
  }
  // The card itself adds no condition word of its own.
  assert.doesNotMatch(GROUP, /thyroid|TSH/i);
});

test("an unapproved woman never renders, and with none approved the section is gone", () => {
  assert.deepEqual(visibleWomen().map((w) => w.slug), MORE_RESULTS.filter((r) => r.approved).map((r) => r.slug));
  assert.deepEqual(visibleWomen(MORE_RESULTS.map((r) => ({ ...r, approved: false }))), []);
  assert.match(SECTION, /if \(women\.length === 0\) return null;/);
  // The list is read only through visibleWomen, and only on the server: the
  // browser code imports its type and nothing else.
  assert.ok(!SECTION.includes("MORE_RESULTS") && !SECTION.includes("use client"));
  assert.match(GROUP, /^\s*"use client";/);
  assert.deepEqual(GROUP.match(/^import .*more-results".*$/gm), ['import type { VisibleWoman } from "./more-results";']);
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
  assert.equal(LIMIT, 3);
  assert.match(SECTION, /limit=\{LIMIT\}/);
  assert.match(GROUP, /Show \{hidden\} more/);
  assert.match(GROUP, /women\.slice\(0, limit\)/);
  assert.match(GROUP, /const hidden = women\.length - shown\.length;/);
  assert.ok(!/scroll-snap|overflow-x:\s*(auto|scroll)/.test(read("app/decode/premium/more-results.css")));
});

test("it sits right after the wall and before that band's button, and the wall keeps its four", () => {
  assert.match(PAGE, /<CaseWall \/>\s*<MoreResults \/>\s*<ButtonRow \/>/);
  const wall = read("app/components/TransformationWall.tsx");
  assert.equal((wall.match(/src: "\/transformations\//g) ?? []).length, 4);
});

test("the four thyroid clients on the wall: their facts, pinned", () => {
  assert.deepEqual(WALL_MORE.map((w) => `${w.name}, ${w.condition}, ${w.from} to ${w.to}, ${w.kg}, ${w.days} days`), [
    "Reena, Thyroid, 87 kg to 72 kg, 15 kg, 90 days",
    "Divya, PCOD and thyroid, 71 kg to 56 kg, 15 kg, 90 days",
    "Prabha, Thyroid, 69 kg to 60 kg, 9 kg, 90 days",
    "Anita, Thyroid, 61 kg to 56 kg, 5 kg, 30 days",
  ]);
  for (const w of WALL_MORE) {
    assert.equal(parseInt(w.from) - parseInt(w.to), parseInt(w.kg), w.name);
    assert.equal(w.alt, `${w.name}, before and after, lost ${w.kg} in ${w.days} days`);
  }
});

test("each of the four has her pair, 501 x 789, and her full card, with no camera data", () => {
  const files = WALL_MORE.flatMap((w) => [w.before, w.after, w.src]);
  for (const f of files) {
    const p = `public${f}`;
    assert.ok(existsSync(join(root, p)), `${p} is missing`);
    assert.deepEqual(jpegSize(p), f.endsWith("-before.jpg") || f.endsWith("-after.jpg") ? [501, 789] : [1080, 1920], p);
    assert.ok(statSync(join(root, p)).size < 350 * 1024, `${p} is too heavy`);
    assert.ok(!readFileSync(join(root, p)).includes("Exif\0\0"), `${p} carries camera data`);
  }
  assert.deepEqual(readdirSync(join(root, "public/transformations/wall")).sort(), files.map((f) => f.split("/").pop()).sort());
});

test("they stand directly under the first four, in the wall's own card, with their own days", () => {
  const wall = uncommented(read("app/decode/proof/CaseWall.tsx"));
  const order = [...wall.slice(wall.indexOf("const ORDER = [")).matchAll(/"photo:(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["Surekha", "Vaidehi", "Namrata", "Heenal", ...WALL_MORE.map((w) => w.name)]);
  assert.match(wall, /\.\.\.WALL_MORE\]/);
  assert.match(wall, /\$\{entry\.days \?\? 90\} days/);
  // Not every one of them was coached on the method the hero names.
  const heading = wall.slice(wall.indexOf('id="wall-c-heading"'), wall.indexOf("</h2>", wall.indexOf('id="wall-c-heading"')));
  assert.ok(!heading.includes("Method"));
});
