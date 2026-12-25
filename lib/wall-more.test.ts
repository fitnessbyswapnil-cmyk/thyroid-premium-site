/**
 * The eight women in wall-more.ts: four with thyroid, whom /decode's results
 * wall shows, and four with PCOD only, whom it does not (owner's brief,
 * 24-Dec-2026). The data is tested as it runs; the wall and the styles are
 * read as source, like the rest of the /decode guards.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { WALL_MORE } from "../app/decode/proof/wall-more.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const uncommented = (s: string) =>
  s
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

const WALL = uncommented(read("app/decode/proof/CaseWall.tsx"));
const ORDER = [...WALL.slice(WALL.indexOf("const ORDER = ["), WALL.indexOf("];", WALL.indexOf("const ORDER = ["))).matchAll(/"(photo|chat):([^"]+)"/g)];
const PHOTOS = ORDER.filter((m) => m[1] === "photo").map((m) => m[2]);

/** The women of WALL_MORE the wall shows. */
const SHOWN = WALL_MORE.filter((w) => w.condition !== "PCOD");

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

test("the eight women's facts, pinned", () => {
  // A wrong weight, state or condition here is a false claim about a real woman.
  assert.deepEqual(
    WALL_MORE.map((w) => `${w.name}, ${"state" in w ? w.state : "no state"}, ${w.condition}, ${w.from} to ${w.to}, ${w.kg}, ${w.days} days`),
    [
      "Reena, no state, Thyroid, 87 kg to 72 kg, 15 kg, 90 days",
      "Divya, Andhra Pradesh, PCOD and thyroid, 71 kg to 56 kg, 15 kg, 90 days",
      "Prabha, no state, Thyroid, 69 kg to 60 kg, 9 kg, 90 days",
      "Anita, Maharashtra, Thyroid, 61 kg to 56 kg, 5 kg, 30 days",
      "Mamali, Odisha, PCOD, 100 kg to 85 kg, 15 kg, 90 days",
      "Diyasha, West Bengal, PCOD, 72 kg to 62 kg, 10 kg, 90 days",
      "Vardhini, Telangana, PCOD, 68 kg to 62 kg, 6 kg, 60 days",
      "Khuman, Gujarat, PCOD, 80 kg to 75 kg, 5 kg, 30 days",
    ],
  );
  for (const w of WALL_MORE) {
    assert.equal(parseInt(w.from) - parseInt(w.to), parseInt(w.kg), w.name);
    assert.equal(w.alt, `${w.name}, before and after, lost ${w.kg} in ${w.days} days`);
  }
});

test("a woman with PCOD only is never said to have thyroid", () => {
  const pcod = WALL_MORE.filter((w) => w.condition === "PCOD");
  assert.equal(pcod.length, 4);
  for (const w of pcod) assert.doesNotMatch(JSON.stringify(w), /thyroid|TSH/i, w.name);
});

test("each woman has her own pair, 501 x 789, and her full card, with no camera data, and no other file ships", () => {
  const files = WALL_MORE.flatMap((w) => {
    const base = `/transformations/wall/${w.name.toLowerCase()}`;
    assert.deepEqual([w.src, w.before, w.after], [`${base}.jpg`, `${base}-before.jpg`, `${base}-after.jpg`]);
    return [w.src, w.before, w.after];
  });
  for (const f of files) {
    const p = `public${f}`;
    const crop = /-(before|after)\.jpg$/.test(f);
    assert.ok(existsSync(join(root, p)), `${p} is missing`);
    assert.deepEqual(jpegSize(p), crop ? [501, 789] : [1080, 1920], p);
    assert.ok(statSync(join(root, p)).size < (crop ? 90 : 350) * 1024, `${p} is too heavy`);
    assert.ok(!readFileSync(join(root, p)).includes("Exif\0\0"), `${p} carries camera data`);
  }
  assert.deepEqual(readdirSync(join(root, "public/transformations/wall")).sort(), files.map((f) => f.split("/").pop()).sort());
});

test("the wall shows thyroid results only: PCOD alone is left out, PCOD and thyroid stays", () => {
  // The rule reads the condition, never a name.
  const rule = WALL.match(/\.\.\.WALL_MORE\]\s*\.filter\(\(entry: Entry\) => entry\.condition !== "([^"]+)"\);/)?.[1];
  assert.equal(rule, "PCOD");
  assert.deepEqual(SHOWN.map((w) => w.name), ["Reena", "Divya", "Prabha", "Anita"]);
  for (const w of WALL_MORE.filter((x) => x.condition === "PCOD")) assert.ok(!WALL.includes(w.name), `${w.name} is still named in the wall`);
  // Nothing else on the page speaks of PCOD: Divya's card is the one place.
  for (const dir of ["app/decode", "app/decode/proof", "app/decode/quiz"]) {
    for (const f of readdirSync(join(root, dir)).filter((x) => /\.tsx?$/.test(x) && x !== "wall-more.ts" && x !== "CaseWall.tsx")) {
      assert.doesNotMatch(uncommented(read(`${dir}/${f}`)), /PCOD|PCOS/i, `${dir}/${f}`);
    }
  }
  assert.equal((WALL.match(/PCOD/g) ?? []).length, 1, "only in the rule");
});

test("they stand directly under the first four, in the wall's own card, with their own days", () => {
  assert.deepEqual(PHOTOS, ["Surekha", "Vaidehi", "Namrata", "Heenal", ...SHOWN.map((w) => w.name)]);
  assert.match(WALL, /\.\.\.WALL_MORE\]/);
  assert.match(WALL, /\$\{entry\.days \?\? 90\} days/);
  // The homepage reads the first four from this list, so it stays at four.
  assert.equal((read("app/components/TransformationWall.tsx").match(/src: "\/transformations\//g) ?? []).length, 4);
});

test("the heading counts the women itself, and keeps the not-typical line", () => {
  assert.equal(new Set(ORDER.map((m) => m[2])).size, 13);
  assert.match(WALL, /const WOMEN = new Set\(CARDS\.map\(\(c\) => c\.name\)\)\.size;/, "counted from the cards shown, never typed");
  const at = WALL.indexOf('id="wall-c-heading"');
  const heading = WALL.slice(at, WALL.indexOf("</h2>", at));
  assert.match(heading, /\{COUNT_WORD\} of my clients\./);
  // Not every one of them was coached on the method the hero names.
  assert.ok(!heading.includes("Method"));
  assert.ok(WALL.includes("Each card is one client&apos;s own outcome, not a typical result."));
});

test("a phone shows two women per swipe with one dot each, and no row is left short", () => {
  assert.equal(PHOTOS.length % 2, 0);
  // Eight in rows of three on a laptop: the last row of two sits in the middle.
  assert.match(
    uncommented(read("app/decode/premium/case-wall.css")),
    /\.wall-c-card:nth-child\(3n \+ 1\):nth-last-child\(2\) \{\s*grid-column: 2 \/ span 2;/,
  );
  const night = uncommented(read("app/decode/premium/night.css"));
  const look = ".theme-clinic.decode-premium.look-night .wall-c";
  const photos = `${look} .wall-c-grid:not(.wall-c-grid-chat)`;
  // The two-row grid names the photos' grid more closely than the swipe row
  // for every grid, and comes after it, so it wins.
  const row = night.indexOf(`${look} .wall-c-grid {\n    display: flex;`);
  const grid = night.indexOf(`${photos} {\n    display: grid;`);
  assert.ok(row > -1 && grid > row);
  assert.match(night.slice(grid, night.indexOf("}", grid)), /grid-template-rows: repeat\(2, auto\);/);
  const dot = night.indexOf(`${look} .wall-c-card::scroll-marker {`);
  const evenDot = night.indexOf(`${photos} > .wall-c-card:nth-child(even)::scroll-marker {\n      content: none;`);
  assert.ok(dot > -1 && evenDot > dot);
});

test("nothing of the old PCOD section is left", () => {
  for (const p of [
    "public/transformations/more",
    "app/decode/proof/MoreResults.tsx",
    "app/decode/proof/MoreResultsGroup.tsx",
    "app/decode/proof/more-results.ts",
    "app/decode/premium/more-results.css",
  ]) {
    assert.ok(!existsSync(join(root, p)), `${p} is back`);
  }
  for (const f of readdirSync(join(root, "app/decode/premium"))) {
    assert.doesNotMatch(read(`app/decode/premium/${f}`), /\.more-r\b/, f);
  }
  assert.doesNotMatch(read("app/decode/layout.tsx") + read("app/decode/page.tsx"), /more-results|MoreResults/);
});
