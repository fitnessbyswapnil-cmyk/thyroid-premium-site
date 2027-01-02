/**
 * The videos around the call (lib/call-videos): a card or a row shows only
 * when its file exists, and none plays by itself. Also the order of the booked
 * page: "Confirm on WhatsApp" comes first.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OFFER_VIDEO, STUCK_VIDEO, withVideo } from "./call-videos.ts";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const BOOKED = code(read("app/booking-confirmed/page.tsx"));
const SCORE = code(read("app/decode/ScoreReport.tsx"));
const VIDEO = { src: "https://media.example/videos/a.mp4", poster: "/a.jpg" };

test("a card with no video is left out, and the order is kept", () => {
  const cards = [{ title: "a", video: null }, { title: "b", video: VIDEO }, { title: "c", video: undefined }, { title: "d", video: { src: "", poster: "" } }, { title: "e", video: VIDEO }];
  assert.deepEqual(withVideo(cards).map((c) => c.title), ["b", "e"]);
  assert.deepEqual(withVideo([{ title: "a", video: null }]), []);
});

test("a video that is up has an address on the media host and a first picture", () => {
  for (const v of [OFFER_VIDEO, STUCK_VIDEO]) {
    if (!v) continue;
    assert.match(v.src, /^https:\/\/media\.swapnilumbarkarfitness\.in\/videos\/[\w-]+\.mp4$/);
    assert.match(v.poster, /^\/.+\.(jpg|webp|png)$/);
  }
});

test("the booked page: three cards in his order, drawn only from the list, no empty block", () => {
  const at = ['title: "How the 90 days work", video: OFFER_VIDEO', 'title: "On the tablet, and still stuck?", video: STUCK_VIDEO', "video: KSHAMA,"].map((x) => BOOKED.indexOf(x));
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], String(at));
  assert.match(BOOKED, /const WATCH = withVideo\(\[/);
  assert.match(BOOKED, /\{WATCH\.length > 0 && \(/);
  assert.match(BOOKED, />Watch before our call</);
  assert.equal(BOOKED.split("<video").length - 1, 1, "every card is the same card");
});

test("the booked page: Confirm on WhatsApp first, then what she does before the call, and the videos last", () => {
  const page = BOOKED.slice(BOOKED.indexOf("return (\n    <main"));
  const at = ["<h1", "Confirm on WhatsApp", "Send your thyroid report", "WATCH.map"].map((x) => page.indexOf(x));
  assert.ok(at[0] > 0 && at.every((n, i) => i === 0 || n > at[i - 1]), String(at));
});

test("the offer video on the score screen: only for a woman who can book, between her score and the payment, never by itself", () => {
  assert.match(SCORE, /\{mode === "book" && OFFER_VIDEO && \(\s*<details className="scale-video">/);
  const at = ['className="scale-card"', 'className="scale-note"', 'className="scale-video"', 'className="scale-call"'].map((x) => SCORE.indexOf(x));
  assert.ok(at[0] > 0 && at.every((n, i) => i === 0 || n > at[i - 1]), `below the whole card, above what follows it: ${at}`);
  const quiz = code(read("app/decode/DecodeQuiz.tsx"));
  const card = quiz.indexOf("<ScoreReport");
  assert.ok(card > 0 && card < quiz.indexOf(") : payPlace}"), "the payment comes after the score");
  const video = SCORE.slice(SCORE.indexOf("<video"), SCORE.indexOf("/>", SCORE.indexOf("<video")));
  assert.match(video, /preload="none"/);
  assert.doesNotMatch(video, /autoPlay/i);
  assert.doesNotMatch(SCORE, /<details[^>]*\bopen\b/, "closed until she opens it");
});
