/**
 * Her city as Meta's `ct` match key: which answers are a city, and what text
 * is hashed for each (lib/meta-city.ts).
 *
 * Tested where it matters, in what a sender builds and posts: buildUserData
 * (lib/server-tracking.ts), which every server event goes through, and the
 * programme Purchase (lib/meta-conversion.ts sendProgramConversion).
 *
 * No request leaves this file: fetch is replaced and records what would have
 * been posted. Made-up people only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildUserData } from "./server-tracking.ts";
import { sendProgramConversion } from "./meta-conversion.ts";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** The `ct` one city gives: its hash, or undefined when the key is absent. */
function ctOf(city: string | undefined): string | undefined {
  const ud = buildUserData({ phone: "9000000001", city, country: "in" });
  if (!("ct" in ud)) return undefined;
  assert.equal(typeof ud.ct, "string", "a ct that is there is always text");
  return ud.ct;
}

// ── The quiz's own options ───────────────────────────────────────────────────

/** Every option of the quiz's city question: the text hashed for Meta, or null for "no city". */
const QUIZ_CITIES: Record<string, string | null> = {
  "Delhi NCR": "delhi",
  Mumbai: "mumbai",
  Bengaluru: "bengaluru",
  Hyderabad: "hyderabad",
  Pune: "pune",
  Chennai: "chennai",
  Kolkata: "kolkata",
  Ahmedabad: "ahmedabad",
  Kerala: null,
  "Somewhere else": null,
};

/** The options as app/decode/DecodeQuiz.tsx declares them. */
function quizCityOptions(): string[] {
  const quiz = readFileSync(join(import.meta.dirname, "..", "app/decode/DecodeQuiz.tsx"), "utf8");
  const list = quiz.match(/id: "city",[\s\S]*?options: \[([^\]]*)\]/)?.[1] ?? "";
  return [...list.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
}

test("every city option of the quiz is listed here as a city or as no city", () => {
  assert.deepEqual(
    quizCityOptions().sort(),
    Object.keys(QUIZ_CITIES).sort(),
    "a new or reworded option needs a line in QUIZ_CITIES, and in lib/meta-city.ts when it is not a city name",
  );
});

test("each quiz option gives its city, and Kerala and Somewhere else give no ct", () => {
  for (const option of quizCityOptions()) {
    const city = QUIZ_CITIES[option];
    assert.equal(ctOf(option), city ? sha(city) : undefined, option);
  }
});

// ── The same answers, written another way ────────────────────────────────────

test("Somewhere else and Kerala give no ct in any case or spacing", () => {
  for (const raw of ["somewhere else", "SOMEWHERE ELSE", "  Somewhere   else ", "Somewhere-else.", "kerala", " KERALA ", "Kerala."]) {
    assert.equal(ctOf(raw), undefined, JSON.stringify(raw));
  }
});

test("Delhi NCR is sent as delhi in any case or spacing", () => {
  for (const raw of ["Delhi NCR", "delhi ncr", " DELHI  NCR ", "Delhi-NCR", "Delhi (NCR)"]) {
    assert.equal(ctOf(raw), sha("delhi"), JSON.stringify(raw));
  }
});

test("a city she typed herself is sent as before: lower case, no spaces or punctuation", () => {
  const typed: Record<string, string> = {
    "New Delhi": "newdelhi",
    Delhi: "delhi",
    " Navi Mumbai ": "navimumbai",
    "Pune, Maharashtra": "punemaharashtra",
    "St. John's": "stjohns",
    KOCHI: "kochi",
  };
  for (const [raw, sent] of Object.entries(typed)) assert.equal(ctOf(raw), sha(sent), raw);
});

test("a value with nothing left after cleaning gives no ct key, never an empty one", () => {
  for (const raw of [undefined, "", "   ", "-", "...", "??", "पुणे", "ಬೆಂಗಳೂರು"]) {
    assert.equal(ctOf(raw), undefined, JSON.stringify(raw));
  }
});

test("the other match keys are the same with a city, without one, and with no-city answers", () => {
  const her = { email: "asha@mail.invalid", phone: "9000000001", firstName: "Asha", lastName: "Example", country: "in" };
  const without = buildUserData(her);
  assert.deepEqual(buildUserData({ ...her, city: "Somewhere else" }), without);
  assert.deepEqual(buildUserData({ ...her, city: "पुणे" }), without);
  assert.deepEqual(buildUserData({ ...her, city: "Pune" }), { ...without, ct: sha("pune") });
});

// ── The programme Purchase ───────────────────────────────────────────────────

type Posted = { data: Array<{ event_name: string; event_id: string; user_data: Record<string, unknown> }> };
const posted: Posted[] = [];
globalThis.fetch = (async (_url: string, init: { body: string }) => {
  posted.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
}) as unknown as typeof fetch;

const NOW = 1786500000000; // fixed clock

/** One sale with this city: the user_data posted and the match keys reported. */
async function sale(city: string) {
  posted.length = 0;
  const r = await sendProgramConversion(
    { seed: "lead_test_city", amount: 20000, name: "Asha Example", phone: "9000000001", city, closedAtMs: NOW - 60_000 },
    NOW,
  );
  assert.ok("matchKeys" in r, "the sale was sent");
  assert.equal(posted.length, 1);
  assert.equal(posted[0].data[0].event_id, "program_lead_test_city");
  return { userData: posted[0].data[0].user_data, matchKeys: r.matchKeys };
}

test("a Purchase carries a hashed city, and ct is among its match keys", async () => {
  for (const [city, sent] of [["Pune", "pune"], ["Delhi NCR", "delhi"]]) {
    const { userData, matchKeys } = await sale(city);
    assert.equal(userData.ct, sha(sent), city);
    assert.deepEqual(matchKeys, ["ph", "fn", "ln", "ct"], city);
  }
});

test("a Purchase with no real city has no ct in its body or its match keys", async () => {
  for (const city of ["Somewhere else", "Kerala", "", "...", "पुणे"]) {
    const { userData, matchKeys } = await sale(city);
    assert.ok(!("ct" in userData), JSON.stringify(city));
    assert.deepEqual(matchKeys, ["ph", "fn", "ln"], JSON.stringify(city));
  }
});
