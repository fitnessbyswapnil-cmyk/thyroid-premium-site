import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// The hero player (app/components/HeroVideo.tsx) is the homepage's. /decode had
// a cut of its own in it until 29-Dec-2026 and shows his photo now. These hold
// the homepage's source, poster and label as they were, and keep the player and
// that cut's file off /decode. The file stays on the media domain, which serves
// every file as `immutable` for a year: a new cut is always a new file name.

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const PLAYER = read("app/components/HeroVideo.tsx");

test("the homepage plays its own video, with its own poster and label", () => {
  assert.match(read("app/components/Hero.tsx"), /<HeroVideo \/>/);
  assert.match(PLAYER, /: `\$\{MEDIA_BASE\}\/videos\/vsl\.mp4`;/, "the homepage file stays vsl.mp4");
  assert.match(PLAYER, /src: VSL_URL,\n/);
  const poster = PLAYER.match(/poster: "([^"]+)",/)?.[1] ?? "";
  assert.equal(poster, "/videos/posters/vsl-poster.jpg");
  assert.ok(existsSync(join(root, "public", poster)), `public${poster} must exist`);
  assert.match(PLAYER, /label: "Video: Why your thyroid blocks fat loss",/);
});

test("the player has one video, and no page under /decode uses it", () => {
  assert.doesNotMatch(PLAYER, /vsl-2026|decode/i);
  const under = (dir: string): string[] =>
    readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? under(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [],
    );
  for (const f of under("app/decode")) assert.doesNotMatch(read(f), /<HeroVideo|components\/HeroVideo|vsl-2026-12-07|vsl-2026-11-26/, f);
});
