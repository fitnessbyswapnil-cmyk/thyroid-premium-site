/**
 * lib/quiz-start.test.ts: one id per quiz start, on the push GTM reads and in
 * the post to /api/events; nothing about her in the post; nothing posted off
 * the production host; and never an error into the quiz.
 *
 * Run: node --test --experimental-strip-types lib/quiz-start.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QUIZ_START_EVENT_ID, mintQuizStartId, quizStartBody, sendQuizStart, type QuizStartWindow } from "./quiz-start.ts";
import { ADMIN_KEY_STORE, OWNER_DEVICE_MARKER, PAGEVIEW_BEACON_PATH } from "./pageview-beacon.ts";
import { redactSourceUrl } from "./ledger.ts";
import { PRODUCTION_HOST, UNTRACKED_PATHS } from "./tracking-host.ts";

const NOW = 1_798_780_000_000;
const ID = mintQuizStartId(NOW, () => 0.123456789);
const QUIZ_URL = `https://${PRODUCTION_HOST}/decode/quiz`;

type Post = { via: "beacon" | "fetch"; url: string; json: string; init?: Record<string, unknown> };

function page(o: { host?: string; path?: string; search?: string; beacon?: "ok" | "refuses" | "throws" | "missing"; noFetch?: boolean; local?: Record<string, string>; storageThrows?: boolean } = {}) {
  const posts: Post[] = [];
  const hostname = o.host ?? PRODUCTION_HOST;
  const pathname = o.path ?? "/decode/quiz";
  const beacon = o.beacon ?? "ok";
  const w = {
    location: { hostname, pathname, href: `https://${hostname}${pathname}${o.search ?? ""}` },
    navigator: beacon === "missing" ? {} : {
      sendBeacon: (url: string, json: string) => {
        if (beacon === "throws") throw new TypeError("refused");
        if (beacon === "refuses") return false;
        posts.push({ via: "beacon", url, json });
        return true;
      },
    },
    ...(o.noFetch ? {} : {
      fetch: (url: string, init: Record<string, unknown>) => {
        posts.push({ via: "fetch", url, json: String(init.body), init });
        return Promise.reject(new Error("offline"));
      },
    }),
    get localStorage() {
      if (o.storageThrows) throw new Error("SecurityError");
      return { getItem: (k: string) => o.local?.[k] ?? null };
    },
  } as unknown as QuizStartWindow;
  return { w, posts };
}

// ── The id ──────────────────────────────────────────────────────────────────

test("the id always has the qs_ form, also when the random number is short or the clock is wrong", () => {
  assert.equal(mintQuizStartId(NOW, () => 0), "qs_1798780000000_000000000");
  assert.equal(mintQuizStartId(NOW, () => 0.5), "qs_1798780000000_i00000000");
  for (const r of [0, 0.5, 0.25, 1 / 36, 1e-7, 1e-12, Number.MIN_VALUE, 1 - Number.EPSILON / 2]) {
    assert.match(mintQuizStartId(NOW, () => r), QUIZ_START_EVENT_ID, `random ${r}`);
  }
  for (const now of [0, -5, 1, NaN, NOW + 0.7, 9_999_999_999, 1e15, Infinity]) {
    assert.match(mintQuizStartId(now, () => 0.3), QUIZ_START_EVENT_ID, `clock ${now}`);
  }
  const ids = new Set(Array.from({ length: 20_000 }, () => mintQuizStartId()));
  for (const id of ids) assert.match(id, QUIZ_START_EVENT_ID);
  assert.ok(ids.size > 19_990, "a new id for each start");
});

test("no other event's id passes as a quiz start", () => {
  for (const id of ["pv_1798780000000_abcdefghi", "schedule_abc", "program_abc", "lead_1798780000_abcd", "qs_1_abcd", "qs_1798780000000_abc", `${ID}\n`, ` ${ID}`, `${ID}-x`, ID.toUpperCase()]) {
    assert.doesNotMatch(id, QUIZ_START_EVENT_ID, JSON.stringify(id));
  }
});

// ── The body ────────────────────────────────────────────────────────────────

test("the body is the name, the id, the address and, on the owner's device, owner_device", () => {
  assert.deepEqual(quizStartBody(ID, QUIZ_URL, false), { event_name: "QuizStart", event_id: ID, source_url: QUIZ_URL });
  assert.deepEqual(quizStartBody(ID, QUIZ_URL, true), { event_name: "QuizStart", event_id: ID, source_url: QUIZ_URL, owner_device: true });
});

test("the address keeps fbclid and utm_* only: no answer, no lead id, the same as the server's own rule", () => {
  const search = "?stuck=More+than+3+years&leadId=lead-x&utm_source=ig&fbclid=AbC-1_2&s=6#top";
  assert.equal(quizStartBody(ID, QUIZ_URL + search, false).source_url, `${QUIZ_URL}?utm_source=ig&fbclid=AbC-1_2`);
  for (const url of [QUIZ_URL, QUIZ_URL + search, `${QUIZ_URL}?stuck=x`, `${QUIZ_URL}?utm_campaign=a%20b+c`, "not a url?stuck=x#y"]) {
    assert.equal(quizStartBody(ID, url, false).source_url, redactSourceUrl(url), url);
  }
});

// ── The post ────────────────────────────────────────────────────────────────

test("one start is one beacon to /api/events with the id it was given", () => {
  const { w, posts } = page();
  const body = sendQuizStart(ID, w);
  assert.equal(posts.length, 1);
  assert.deepEqual([posts[0].via, posts[0].url], ["beacon", PAGEVIEW_BEACON_PATH]);
  assert.deepEqual(JSON.parse(posts[0].json), { event_name: "QuizStart", event_id: ID, source_url: QUIZ_URL });
  assert.deepEqual(body, JSON.parse(posts[0].json));
});

test("no beacon: one keepalive fetch, and a failed one is silent", async () => {
  for (const beacon of ["refuses", "throws", "missing"] as const) {
    const { w, posts } = page({ beacon });
    sendQuizStart(ID, w);
    assert.deepEqual(posts.map((p) => p.via), ["fetch"], beacon);
    assert.equal(posts[0].init?.keepalive, true);
    assert.equal(JSON.parse(posts[0].json).event_id, ID);
  }
  await new Promise((r) => setTimeout(r, 0)); // an unhandled rejection would fail this test
  assert.equal(sendQuizStart(ID, page({ beacon: "missing", noFetch: true }).w), null);
});

test("nothing is posted off the production host or on a page nothing measures", () => {
  for (const host of ["localhost", "swapnilumbarkarfitness.in", "thyroid.vercel.app", `${PRODUCTION_HOST}.evil.example`]) {
    const { w, posts } = page({ host });
    assert.equal(sendQuizStart(ID, w), null, host);
    assert.equal(posts.length, 0, host);
  }
  for (const path of UNTRACKED_PATHS) {
    const { w, posts } = page({ path });
    assert.equal(sendQuizStart(ID, w), null, path);
    assert.equal(posts.length, 0, path);
  }
});

test("the owner's device says so, without the key; blocked storage is a visitor; a broken window never throws", () => {
  for (const key of [OWNER_DEVICE_MARKER, ADMIN_KEY_STORE]) {
    const { w, posts } = page({ local: { [key]: "xxxxxxxx" } });
    sendQuizStart(ID, w);
    assert.equal(JSON.parse(posts[0].json).owner_device, true, key);
    assert.doesNotMatch(posts[0].json, /xxxxxxxx/);
  }
  const blocked = page({ storageThrows: true });
  sendQuizStart(ID, blocked.w);
  assert.equal("owner_device" in JSON.parse(blocked.posts[0].json), false);
  assert.equal(sendQuizStart(ID, {} as QuizStartWindow), null);
});

// ── Wiring ──────────────────────────────────────────────────────────────────

test("the quiz: one id per start, on the push and in the post, at the same two places as before", () => {
  const quiz = readFileSync(join(import.meta.dirname, "../app/decode/DecodeQuiz.tsx"), "utf8");
  assert.match(
    quiz,
    /function quizStarted\(\) \{\s*const id = mintQuizStartId\(\);\s*pushDL\(\{ event: "decode_quiz_start", quiz_start_event_id: id \}\);\s*sendQuizStart\(id, window\);\s*\}/,
  );
  assert.equal(quiz.split('"decode_quiz_start"').length - 1, 1, "one push, inside quizStarted");
  assert.equal(quiz.split("sendQuizStart(").length - 1, 1, "one post, inside quizStarted");
  assert.equal(quiz.split("quizStarted();").length - 1, 2, "the page's own start, and the start button");
  // The button is drawn only without autostart, and the page's own start runs only with it.
  assert.match(quiz, /useState\(autostart \? 0 : -1\)/);
  assert.match(quiz, /if \(autostart && !\(link\.get\("leadId"\) \|\| link\.get\("lead"\)\)\) \{\s*quizStarted\(\);/);
  assert.match(quiz, /if \(i === -1\) \{[\s\S]{0,900}onClick=\{\(\) => \{ quizStarted\(\);/);
});
