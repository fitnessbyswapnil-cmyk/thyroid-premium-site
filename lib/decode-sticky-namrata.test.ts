/**
 * Two /decode fixes from 7-Dec-2026, held in place.
 *
 *  1. The sticky Book bar covered the hero's own Book button on a 390x844
 *     phone (bar y 751-807, hero button y 768-825): its observer ignored the
 *     bottom 140px of the screen, which is exactly where that button sits.
 *     The bar now stands down while ANY part of an inline Book button (a link
 *     to the quiz outside the bar) is on screen, and stays down until the
 *     observer has reported once, so it never flashes up on load.
 *  2. Namrata's shared "after" crop carries a strip of a second photo along
 *     its right edge. /decode uses its own clean crop, swapped in by path in
 *     CaseWall; the shared file, and so the homepage, are untouched.
 *
 * Source-text checks (as lib/decode-landing.test.ts does for this page),
 * plus the new image's own header for its size.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
/** Source without comments, so a check never trips on the explanation. */
const code = (p: string) =>
  read(p)
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

const STICKY = code("app/decode/DecodeStickyCta.tsx");
const STICKY_CSS = code("app/decode/premium/score-sticky.css");
const CASE_WALL = code("app/decode/proof/CaseWall.tsx");
const WALL = read("app/components/TransformationWall.tsx");

const SHARED_AFTER = "/transformations/cards/namrata-after.jpg";
const DECODE_AFTER = "/transformations/cards/namrata-after-decode.jpg";

/** Width and height from a JPEG's start-of-frame marker. */
function jpegSize(file: string): { w: number; h: number } {
  const b = readFileSync(file);
  assert.equal(b.readUInt16BE(0), 0xffd8, `${file} is not a JPEG`);
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = b[i + 1];
    // SOF0..SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  throw new Error(`${file}: no frame header`);
}

test("the sticky bar counts every link to the quiz outside itself as an inline button", () => {
  assert.match(STICKY, /querySelectorAll<HTMLElement>\('a\[href\^="\/decode\/quiz"\]'\)/);
  assert.match(STICKY, /\.filter\(\s*\(el\) => !bar\?\.contains\(el\)/, "the bar's own link never counts");
});

test("any part of an inline button on screen counts, the whole screen is the root", () => {
  assert.match(STICKY, /new IntersectionObserver\(/);
  assert.match(STICKY, /\{ threshold: 0 \}/);
  // The old observer shrank the root by 140px at the bottom, which is where
  // the hero's button sits on a phone, and wanted a third of a button.
  assert.ok(!/rootMargin/.test(STICKY), "no strip of the screen is ignored");
  assert.ok(!/threshold: 0\.\d/.test(STICKY), "no fraction of a button is required");
});

test("the bar stays down until the observer has reported, and yields while a button shows", () => {
  assert.match(STICKY, /const show = visible && !retired && inlineKnown && !inlineOnScreen;/);
  // With no inline button (or no observer) the bar is not held down forever.
  assert.match(STICKY, /if \(!inline\.length \|\| !\("IntersectionObserver" in window\)\) \{\s*setInlineKnown\(true\);/);
});

test("the retire rule and the body padding handling are unchanged", () => {
  assert.match(STICKY, /addEventListener\("decode-quiz-done", off\)/);
  assert.match(STICKY, /document\.body\.style\.paddingBottom = h \? `\$\{h\}px` : "";/);
  assert.match(STICKY, /new ResizeObserver\(apply\)/);
  assert.match(STICKY, /\}, \[show\]\);/, "the padding follows the bar's own show state");
  assert.match(STICKY, /aria-hidden=\{!show\}/);
});

test("the bar moves in one plain slide and fade: no pulse, no wobble", () => {
  const bar = STICKY_CSS.slice(STICKY_CSS.indexOf(".theme-clinic.decode-premium .decode-sticky-bar {"));
  const rule = bar.slice(0, bar.indexOf("}"));
  assert.match(rule, /transition:\s*transform 360ms var\(--dp-ease-out\),\s*opacity 240ms var\(--dp-ease-out\);/);
  assert.match(STICKY_CSS, /\.decode-sticky-bar\[aria-hidden="true"\] \{\s*opacity: 0;/);
  assert.ok(!/@keyframes/.test(STICKY_CSS), "no keyframe animation in the bar's stylesheet");
  assert.ok(!/animation\s*:/.test(STICKY_CSS), "and none applied");
});

test("Namrata's clean after crop is /decode's own file, in the shared crops' shape", () => {
  const file = join(root, "public", DECODE_AFTER);
  assert.ok(existsSync(file), `${DECODE_AFTER} exists`);
  assert.deepEqual(jpegSize(file), { w: 501, h: 789 });
  // Same shape as the crop it stands in for.
  assert.deepEqual(jpegSize(join(root, "public", SHARED_AFTER)), { w: 501, h: 789 });
  assert.notDeepEqual(readFileSync(file), readFileSync(join(root, "public", SHARED_AFTER)));
});

test("CaseWall swaps it in by path, and the homepage keeps the shared file", () => {
  assert.ok(
    CASE_WALL.includes(`"${SHARED_AFTER}": "${DECODE_AFTER}",`),
    "the override is keyed by the shared crop's path",
  );
  assert.match(CASE_WALL, /const cropFor = \(src: string\) => CROP_OVERRIDE\[src\] \?\? src;/);
  assert.match(CASE_WALL, /\[\["before", cropFor\(entry\.before\)\], \["after", cropFor\(entry\.after\)\]\]/);
  // Every key must still name a crop the shared data uses, or a rename there
  // would quietly switch the override off.
  const keys = [...CASE_WALL.matchAll(/"(\/transformations\/cards\/[^"]+)":/g)].map((m) => m[1]);
  assert.ok(keys.length >= 1);
  for (const k of keys) assert.ok(WALL.includes(`"${k}"`), `${k} is still in WALL`);
  // The shared data (homepage) is untouched: old file, no /decode file.
  assert.ok(WALL.includes(`after: "${SHARED_AFTER}"`));
  assert.ok(!WALL.includes("namrata-after-decode"), "the homepage never sees the /decode crop");
});

test("Surekha's wider crops are /decode's own files, and the homepage keeps the shared ones", () => {
  const own: Array<[string, string, { w: number; h: number }]> = [
    ["/transformations/cards/surekha-before.jpg", "/transformations/cards/surekha-before-decode.jpg", { w: 501, h: 789 }],
    ["/transformations/cards/surekha-after.jpg", "/transformations/cards/surekha-after-decode.jpg", { w: 501, h: 789 }],
    ["/transformations/Surekha 3.png", "/transformations/cards/surekha-full-decode.jpg", { w: 1080, h: 1920 }],
  ];
  for (const [shared, decode, size] of own) {
    assert.ok(CASE_WALL.includes(`"${shared}": "${decode}",`), `${shared} is swapped by path`);
    assert.ok(WALL.includes(`"${shared}"`), `${shared} is still in WALL`);
    assert.ok(!WALL.includes(decode), "the homepage never sees the /decode file");
    assert.deepEqual(jpegSize(join(root, "public", decode)), size);
  }
  assert.match(CASE_WALL, /<Zoom src=\{cropFor\(card\.entry\.src\)\}/);
});
