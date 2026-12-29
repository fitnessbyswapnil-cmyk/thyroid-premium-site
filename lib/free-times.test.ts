/**
 * The open call times on the score screen: lib/free-times.ts, and the route
 * that reads Cal.com (app/api/free-times/route.ts). Cal.com is replaced by a
 * stand-in here, so no test touches the network.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { calendarWeeks, isSlot, noneOpen, openTimes, timeLabel, timeParts } from "./free-times.ts";
import { FREE_CALL_BOOKING_URL } from "./whatsapp.ts";

const NOW = Date.parse("2026-12-24T06:00:00.000Z"); // 11:30 am in India
const reply = (data: unknown, status: unknown = "success") => ({ status, data });

// ── openTimes ───────────────────────────────────────────────────────────────

test("Cal.com's reply becomes UTC times", () => {
  const payload = reply({
    "2026-12-24": [{ start: "2026-12-24T17:00:00.000+05:30" }],
    "2026-12-26": [{ start: "2026-12-26T11:00:00.000+05:30" }],
  });
  assert.deepEqual(openTimes(payload, NOW), ["2026-12-24T11:30:00.000Z", "2026-12-26T05:30:00.000Z"]);
});

test("earliest first, whatever order the days and times arrive in", () => {
  const payload = reply({
    "2026-12-26": [{ start: "2026-12-26T17:00:00.000+05:30" }, { start: "2026-12-26T11:00:00.000+05:30" }],
    "2026-12-24": [{ start: "2026-12-24T19:00:00.000+05:30" }],
  });
  assert.deepEqual(openTimes(payload, NOW), [
    "2026-12-24T13:30:00.000Z",
    "2026-12-26T05:30:00.000Z",
    "2026-12-26T11:30:00.000Z",
  ]);
});

test("one moment is listed once, even when it is written in two zones", () => {
  const payload = reply({
    "2026-12-26": [
      { start: "2026-12-26T11:00:00.000+05:30" },
      { start: "2026-12-26T11:00:00.000+05:30" },
      { start: "2026-12-26T05:30:00.000Z" },
    ],
  });
  assert.deepEqual(openTimes(payload, NOW), ["2026-12-26T05:30:00.000Z"]);
});

test("a time that is past, or starting this moment, is left out", () => {
  const payload = reply({
    "2026-12-24": [
      { start: "2026-12-24T11:00:00.000+05:30" },
      { start: "2026-12-24T11:30:00.000+05:30" },
      { start: "2026-12-24T11:30:00.001+05:30" },
    ],
  });
  assert.deepEqual(openTimes(payload, NOW), ["2026-12-24T06:00:00.001Z"]);
});

test("a reply of any other shape gives no times", () => {
  const good = { "2026-12-26": [{ start: "2026-12-26T11:00:00.000+05:30" }] };
  for (const payload of [
    undefined, null, "", "success", 0, 42, true, [], [good], {},
    { data: good }, reply(good, "error"), reply(good, true),
    reply(null), reply(undefined), reply([]), reply([good["2026-12-26"]]), reply("2026-12-26"), reply({}),
    reply({ "2026-12-26": null }), reply({ "2026-12-26": {} }), reply({ "2026-12-26": "11:00" }), reply({ "2026-12-26": [] }),
  ]) {
    assert.deepEqual(openTimes(payload, NOW), [], JSON.stringify(payload));
  }
});

test("a broken entry is left out and the good ones stay", () => {
  const payload = reply({
    "2026-12-25": null,
    "2026-12-26": [
      null, "2026-12-26T09:00:00.000+05:30", [], {},
      { start: null },
      { start: Date.parse("2026-12-26T09:00:00Z") },
      { start: "" },
      { start: "tomorrow" },
      { start: "2026-12-26" },
      { start: "2026-12-26T09:00:00.000" }, // no zone: which clock is unknown
      { start: "2026-13-40T09:00:00.000+05:30" },
      { start: "2026-12-26T11:00:00.000+05:30" },
    ],
  });
  assert.deepEqual(openTimes(payload, NOW), ["2026-12-26T05:30:00.000Z"]);
});

// ── noneOpen ────────────────────────────────────────────────────────────────

test("the calendar is full only when Cal.com sent its list and the list is empty", () => {
  for (const full of [reply({}), reply({ "2026-12-26": [] }), reply({ "2026-12-26": [], "2026-12-27": [] })]) {
    assert.equal(noneOpen(full), true, JSON.stringify(full));
  }
  const entry = [{ start: "2026-12-26T11:00:00.000+05:30" }];
  for (const other of [
    undefined, null, "", "success", 0, true, [], {}, { data: {} }, reply({}, "error"), reply({}, true), reply(null), reply(undefined), reply([]), reply("none"),
    reply({ "2026-12-26": entry }), reply({ "2026-12-26": [], "2026-12-27": entry }),
    // Entries nobody can read are a reply that was not understood, not a full calendar.
    reply({ "2026-12-26": [{ start: "tomorrow" }] }), reply({ "2026-12-26": [null] }), reply({ "2026-12-26": null }), reply({ "2026-12-26": {} }),
  ]) {
    assert.equal(noneOpen(other), false, JSON.stringify(other));
  }
});

// ── isSlot ──────────────────────────────────────────────────────────────────

test("isSlot takes only the text toISOString writes for a real date", () => {
  for (const v of ["2026-12-26T05:30:00.000Z", "2028-02-29T00:00:00.000Z", new Date(NOW).toISOString()]) {
    assert.equal(isSlot(v), true, v);
  }
  for (const v of [
    undefined, null, 0, NOW, {}, [], new Date(NOW), ["2026-12-26T05:30:00.000Z"],
    "", "2026-12-26", "2026-12-26T05:30:00Z", "2026-12-26T05:30:00.00Z", "2026-12-26T05:30:00.000",
    "2026-12-26T11:00:00.000+05:30", "2026-12-26t05:30:00.000z", "2026-12-26 05:30:00.000Z",
    " 2026-12-26T05:30:00.000Z", "2026-12-26T05:30:00.000Z ", "2026-12-26T05:30:00.000Z\n",
    "2026-12-26T05:30:00.000Z&x=1", "+002026-12-26T05:30:00.000Z",
    "2026-02-31T05:30:00.000Z", "2027-02-29T05:30:00.000Z", "2026-13-01T05:30:00.000Z",
    "2026-12-26T24:00:00.000Z", "2026-12-26T05:60:00.000Z",
  ]) {
    assert.equal(isSlot(v), false, JSON.stringify(v));
  }
});

test("everything openTimes returns is a slot", () => {
  const times = openTimes(reply({ "2026-12-26": [{ start: "2026-12-26T11:00+05:30" }] }), NOW);
  assert.equal(times.length, 1);
  assert.ok(times.every(isSlot));
});

// ── India time in words ─────────────────────────────────────────────────────

test("a time is written in India time", () => {
  assert.deepEqual(timeParts("2026-12-26T05:30:00.000Z"), { day: "Sat, 26 Dec", time: "11:00 am" });
  assert.equal(timeLabel("2026-12-26T05:30:00.000Z"), "Sat, 26 Dec, 11:00 am");
  assert.equal(timeLabel("2026-12-25T13:30:00.000Z"), "Fri, 25 Dec, 7:00 pm");
  assert.equal(timeLabel("2027-01-02T03:35:00.000Z"), "Sat, 2 Jan, 9:05 am");
});

test("midnight and noon are both 12", () => {
  assert.equal(timeLabel("2026-12-25T18:30:00.000Z"), "Sat, 26 Dec, 12:00 am");
  assert.equal(timeLabel("2026-12-26T06:30:00.000Z"), "Sat, 26 Dec, 12:00 pm");
  assert.equal(timeLabel("2026-12-26T06:29:00.000Z"), "Sat, 26 Dec, 11:59 am");
});

test("the day turns at India's midnight, not at UTC's, also at the end of a month and a year", () => {
  assert.equal(timeLabel("2026-12-25T18:29:00.000Z"), "Fri, 25 Dec, 11:59 pm");
  assert.equal(timeLabel("2026-12-31T18:29:00.000Z"), "Thu, 31 Dec, 11:59 pm");
  assert.equal(timeLabel("2026-12-31T18:30:00.000Z"), "Fri, 1 Jan, 12:00 am");
  assert.equal(timeLabel("2027-01-01T00:00:00.000Z"), "Fri, 1 Jan, 5:30 am");
  assert.equal(timeLabel("2028-02-28T18:30:00.000Z"), "Tue, 29 Feb, 12:00 am");
});

test("the arithmetic agrees with the platform's own India clock for every hour of a year", () => {
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true,
  });
  for (let h = 0; h < 366 * 24; h++) {
    const at = new Date(NOW + h * 3_600_000);
    const p = Object.fromEntries(clock.formatToParts(at).map((x) => [x.type, x.value]));
    assert.equal(
      timeLabel(at.toISOString()),
      `${p.weekday}, ${p.day} ${p.month}, ${p.hour}:${p.minute} ${p.dayPeriod.toLowerCase()}`,
    );
  }
});

// ── The calendar ────────────────────────────────────────────────────────────

test("the calendar: whole weeks from Monday, each time once under its own day in India", () => {
  const times = [
    "2026-12-30T07:30:00.000Z", // Wed 30 Dec, 1 pm
    "2026-12-31T18:29:00.000Z", // Thu 31 Dec, 11:59 pm
    "2026-12-31T18:30:00.000Z", // Fri 1 Jan, midnight
    "2027-01-05T04:30:00.000Z", // Tue 5 Jan
  ];
  const weeks = calendarWeeks(times);
  assert.deepEqual(weeks.map((w) => w.map((d) => d.date)), [[28, 29, 30, 31, 1, 2, 3], [4, 5, 6, 7, 8, 9, 10]]);
  assert.deepEqual(weeks.map((w) => [w[0].label, w[6].label]), [["Mon, 28 Dec", "Sun, 3 Jan"], ["Mon, 4 Jan", "Sun, 10 Jan"]]);
  const open = weeks.flat().filter((d) => d.times.length);
  assert.deepEqual(open.map((d) => [d.label, d.times]), [
    ["Wed, 30 Dec", [times[0]]], ["Thu, 31 Dec", [times[1]]], ["Fri, 1 Jan", [times[2]]], ["Tue, 5 Jan", [times[3]]],
  ]);
  assert.deepEqual(calendarWeeks([]), []);
});

test("the calendar agrees with timeParts for every hour of a year, whatever the first day is", () => {
  for (let d = 0; d < 366; d++) {
    const times = [0, 5, 11, 18, 19, 23, 40, 24 * 9].map((h) => new Date(NOW + d * 86_400_000 + h * 3_600_000).toISOString());
    const weeks = calendarWeeks(times);
    assert.ok(weeks.length <= 3 && weeks.every((w) => w.length === 7 && w[0].label.startsWith("Mon") && w[6].label.startsWith("Sun")));
    assert.ok(weeks[0].some((x) => x.times.length) && weeks.at(-1)!.some((x) => x.times.length), "no empty week at either end");
    assert.deepEqual(weeks.flat().flatMap((x) => x.times), times);
    for (const x of weeks.flat()) for (const t of x.times) assert.equal(timeParts(t).day, x.label);
  }
});

// ── GET /api/free-times ─────────────────────────────────────────────────────

const ROUTE = "app/api/free-times/route.ts";
const source = readFileSync(join(import.meta.dirname, "..", ROUTE), "utf8");
/** The route without its comments, so a word in a comment is not code. */
const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const HOUR = 3_600_000;
const inHours = (n: number) => new Date(Math.ceil(Date.now() / HOUR) * HOUR + n * HOUR).toISOString();
const calReply = (starts: string[]) => () => Response.json(reply({ day: starts.map((start) => ({ start })) }));

/** The route with nothing held, and a stand-in for Cal.com that counts its calls. */
let copy = 0;
async function route(answer: () => Response | Promise<Response>) {
  const calls: { url: URL; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: new URL(url), init });
    return answer();
  }) as typeof fetch;
  const { GET } = (await import(`../${ROUTE}?copy=${++copy}`)) as { GET: (req: Request) => Promise<Response> };
  return {
    calls,
    async get(query = "") {
      const res = await GET(new Request(`https://example.test/api/free-times${query}`));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      return res.json();
    },
  };
}

test("the route gives every open time, earliest first", async () => {
  const r = await route(calReply([4, 1, 3, 2, 5].map(inHours)));
  assert.deepEqual(await r.get(), { times: [1, 2, 3, 4, 5].map(inHours) });
  const many = Array.from({ length: 200 }, (_, n) => inHours(n + 1));
  assert.deepEqual(await (await route(calReply(many))).get(), { times: many });
});

test("with fewer open it gives only those", async () => {
  const r = await route(calReply([inHours(2)]));
  assert.deepEqual(await r.get(), { times: [inHours(2)] });
});

test("the list is held between two visitors; a check of one time is always a new read", async () => {
  const r = await route(calReply([inHours(1)]));
  await r.get();
  await r.get();
  assert.equal(r.calls.length, 1);
  const at = `?at=${encodeURIComponent(inHours(1))}`;
  assert.deepEqual(await r.get(at), { open: true });
  assert.deepEqual(await r.get(at), { open: true });
  assert.equal(r.calls.length, 3);
});

test("only that exact time counts as open", async () => {
  const r = await route(calReply([inHours(1), inHours(3)]));
  assert.deepEqual(await r.get(`?at=${encodeURIComponent(inHours(2))}`), { open: false });
});

test("a bad or past time is answered without a call to Cal.com", async () => {
  const r = await route(calReply([inHours(1)]));
  for (const at of ["", "x", "2026-02-31T05:30:00.000Z", "2026-12-26T11:00:00.000%2B05:30", "2020-01-01T00:00:00.000Z"]) {
    assert.deepEqual(await r.get(`?at=${at}`), { open: false }, at);
  }
  assert.equal(r.calls.length, 0);
});

test("no free time is an empty list, and nothing else", async () => {
  for (const full of [{}, { "2026-12-26": [] }]) {
    const r = await route(() => Response.json(reply(full)));
    assert.deepEqual(await r.get(), { times: [] });
  }
});

test("a read that failed says so beside the empty list, is not open for one time, and is not held", async () => {
  const failures: (() => Response | Promise<Response>)[] = [
    () => Promise.reject(new DOMException("late", "TimeoutError")),
    () => new Response("down", { status: 503 }),
    () => new Response("<html>"),
    () => Response.json({ status: "error" }),
    () => Response.json(reply({ "2026-12-26": [{ start: "tomorrow" }] })),
  ];
  for (const fail of failures) {
    const r = await route(fail);
    assert.deepEqual(await r.get(), { times: [], failed: true });
    assert.deepEqual(await r.get(`?at=${encodeURIComponent(inHours(1))}`), { open: false });
  }
  let down = true;
  const r = await route(() => (down ? new Response("down", { status: 503 }) : calReply([inHours(1)])()));
  assert.deepEqual(await r.get(), { times: [], failed: true });
  down = false;
  assert.deepEqual(await r.get(), { times: [inHours(1)] });
});

test("Cal.com is asked for the same call the booking page books, with no key", async () => {
  const r = await route(calReply([]));
  await r.get();
  const { url, init } = r.calls[0];
  assert.equal(url.origin + url.pathname, "https://api.cal.com/v2/slots");
  assert.equal(
    `https://cal.com/${url.searchParams.get("username")}/${url.searchParams.get("eventTypeSlug")}`,
    FREE_CALL_BOOKING_URL,
  );
  assert.deepEqual(init.headers, { "cal-api-version": "2024-09-04" });
  assert.ok(init.signal, "the read has a time limit");
});

test("the route's source: a 4 s limit, no caching, no secret, no log, one small import", () => {
  assert.match(code, /CAL_TIMEOUT_MS = 4_000\b/);
  assert.match(code, /AbortSignal\.timeout\(CAL_TIMEOUT_MS\)/);
  assert.match(code, /"Cache-Control": "no-store"/);
  assert.match(code, /cache: "no-store"/);
  assert.match(code, /dynamic = "force-dynamic"/);
  assert.doesNotMatch(code, /revalidate|process\.env|Authorization|console\./);
  assert.deepEqual([...code.matchAll(/^import .* from "(.+)";$/gm)].map((m) => m[1]), ["../../../lib/free-times.ts"]);
  assert.doesNotMatch(code, /\bimport\(|\brequire\(/);
});
