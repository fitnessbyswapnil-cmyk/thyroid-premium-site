/**
 * Two /decode fixes from 7-Dec-2026, held in place.
 *
 *  1. The sticky Book bar covered the hero's own Book button on a 390x844
 *     phone (bar y 751-807, hero button y 768-825): its observer ignored the
 *     bottom 140px of the screen, which is exactly where that button sits.
 *     The bar then stood down while ANY part of an inline Book button (a link
 *     to the quiz outside the bar) was on screen. Since 29-Dec-2026 a button
 *     cut by the bottom edge no longer counts: on a 390x780 phone only a strip
 *     of the hero's button showed and there was no full button at all. The bar
 *     stays down until the observers have reported, so it never flashes up on
 *     load.
 *  2. Namrata's shared "after" crop carries a strip of a second photo along
 *     its right edge. /decode uses its own clean crop, swapped in by path in
 *     CaseWall; the shared file, and so the homepage, are untouched.
 *
 * Source-text checks (as lib/decode-landing.test.ts does for this page),
 * plus the new image's own header for its size.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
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

test("an inline button counts while part of it shows and the bottom edge does not cut it", () => {
  // Any part on screen, with the whole screen as the root: the old observer
  // shrank it by 140px at the bottom, where the hero's button sits on a phone.
  assert.match(STICKY, /part\.set\(e\.target, e\.isIntersecting\);[\s\S]*?\{ threshold: 0 \},/);
  // Not cut by the bottom edge: this root is open upwards only, so no strip
  // along the bottom of the screen is ignored.
  assert.match(STICKY, /clear\.set\(e\.target, e\.intersectionRatio >= 0\.99\);[\s\S]*?\{ rootMargin: "100000px 0px 0px 0px", threshold: 0\.99 \},/);
  assert.equal((STICKY.match(/rootMargin/g) ?? []).length, 1);
  assert.match(STICKY, /setInlineOnScreen\(inline\.some\(\(el\) => part\.get\(el\) && clear\.get\(el\)\)\);/, "both, for the same button");
});

/** The bar's rule run on made-up screens: the component's own two options and
 *  its own condition, on a button from `top` to `bottom` in a screen `vh` tall. */
const barIsUp = (top: number, bottom: number, vh: number) => {
  const share = (from: number, to: number) => Math.max(0, Math.min(bottom, to) - Math.max(top, from)) / (bottom - top);
  const margin = Number(STICKY.match(/rootMargin: "(\d+)px 0px 0px 0px"/)?.[1]);
  const whole = Number(STICKY.match(/intersectionRatio >= ([\d.]+)/)?.[1]);
  const part = share(0, vh) > 0;
  const clear = share(-margin, vh) >= whole;
  return !(part && clear);
};

test("one full Book button at every place an inline one can stand", () => {
  for (const vh of [600, 640, 780, 800, 820, 840, 844, 932]) {
    const h = 58;
    const at = (bottom: number) => barIsUp(bottom - h, bottom, vh);
    assert.equal(at(vh + h + 40), true, `${vh}: the button is below the screen, the bar is up`);
    assert.equal(at(vh + h - 6), true, `${vh}: only a strip of it shows, the bar is up`);
    assert.equal(at(vh + 2), true, `${vh}: two pixels are cut, the bar is up`);
    assert.equal(at(vh), false, `${vh}: whole and flush with the bottom edge, the bar is down`);
    assert.equal(at(vh - 20), false, `${vh}: whole near the bottom, the bar never covers it`);
    assert.equal(at(vh / 2), false, `${vh}: whole in the middle, the bar is down`);
    assert.equal(at(h), false, `${vh}: whole at the top edge, the bar is down`);
    assert.equal(at(20), false, `${vh}: leaving past the top, the bar waits`);
    assert.equal(at(-1), true, `${vh}: gone past the top, the bar is back`);
  }
});

test("the bar and the buttons on dark are one flat yellow, written once", () => {
  const bold = code("app/decode/premium/night-bold.css");
  assert.match(
    bold,
    /:is\(\.decode-hero, \.band-sand, \.decode-sticky-bar\) \{\s*--cta-bg: #ffd75e;\s*--cta-fg: #0b0b0c;/,
  );
  assert.ok(!/--cta-(?:bg|fg)/.test(STICKY_CSS), "the bar takes its colours from there");
  // Once in the night look's own sheets. base.css keeps the older look's token.
  const sheets = readdirSync(join(root, "app/decode/premium")).filter((f) => /^(?:night|hero-first|score-sticky|case-wall).*\.css$/.test(f));
  const uses = sheets.flatMap((f) => (code(`app/decode/premium/${f}`).match(/#ffd75e/gi) ?? []).map(() => f));
  assert.deepEqual(uses, ["night-bold.css"]);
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
