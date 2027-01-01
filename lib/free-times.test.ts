/**
 * The open call times: lib/free-times.ts, the read of Cal.com
 * (lib/cal-free-times.ts) and the route (app/api/free-times/route.ts). Cal.com
 * is replaced by a stand-in here, so no test touches the network.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readOpenTimes, stillOpen } from "./cal-free-times.ts";
import {
  calendarWeeks, clockLabel, daysWithTimes, isSlot, longTimeLabel, nearTimeLabel, nearTimes, noneOpen, openTimes, shortTimeLabel, timeLabel, timeParts,
} from "./free-times.ts";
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

// ── The long words, and the 3 times offered first ───────────────────────────

/** A time on India's clock, as a slot. */
const ist = (day: string, clock: string) => new Date(`${day}T${clock}:00.000+05:30`).toISOString();

test("the long words: whole day and month, and AM or PM in capitals", () => {
  assert.equal(longTimeLabel(ist("2027-01-05", "19:00")), "Tuesday, 5 January, 7:00 PM");
  assert.equal(clockLabel(ist("2027-01-05", "19:00")), "7:00 PM");
  assert.equal(longTimeLabel(ist("2026-12-31", "23:59")), "Thursday, 31 December, 11:59 PM");
  assert.equal(longTimeLabel(ist("2027-01-01", "00:00")), "Friday, 1 January, 12:00 AM");
});

test("the long words agree with the platform's own India clock for every hour of a year", () => {
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" });
  for (let h = 0; h < 366 * 24; h++) {
    const iso = new Date(NOW + h * 3_600_000).toISOString();
    const p = Object.fromEntries(clock.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    assert.equal(longTimeLabel(iso), `${p.weekday}, ${p.day} ${p.month}, ${clockLabel(iso)}`);
  }
});

test("Today and Tomorrow turn at India's midnight, also over the end of a year", () => {
  const eleven = ist("2027-01-01", "11:00");
  assert.equal(nearTimeLabel(eleven, Date.parse(ist("2026-12-30", "23:59"))), "Friday, 1 January, 11:00 AM");
  assert.equal(nearTimeLabel(eleven, Date.parse(ist("2026-12-31", "00:00"))), "Tomorrow, 11:00 AM");
  assert.equal(nearTimeLabel(eleven, Date.parse(ist("2026-12-31", "23:59"))), "Tomorrow, 11:00 AM");
  assert.equal(nearTimeLabel(eleven, Date.parse(ist("2027-01-01", "00:00"))), "Today, 11:00 AM");
  // 5:30 AM in India is UTC's midnight: nothing changes there.
  assert.equal(nearTimeLabel(eleven, Date.parse(ist("2027-01-01", "05:30"))), "Today, 11:00 AM");
  assert.equal(nearTimeLabel(ist("2027-01-01", "00:00"), Date.parse(ist("2026-12-31", "23:59"))), "Tomorrow, 12:00 AM");
});

// 4 January 2027 is a Monday.
const MONDAY = Date.parse(ist("2027-01-04", "09:00"));

test("first the earliest, the earliest from 6 PM and the earliest on a weekend", () => {
  const times = [
    ist("2027-01-05", "11:00"), ist("2027-01-05", "12:00"), ist("2027-01-06", "19:00"),
    ist("2027-01-07", "20:00"), ist("2027-01-09", "11:00"), ist("2027-01-10", "11:00"),
  ];
  assert.deepEqual(nearTimes(times, MONDAY), [times[0], times[2], times[4]]);
});

test("6 PM itself is evening, 5:59 PM is not", () => {
  const [a, b, before, six, sat] = [
    ist("2027-01-05", "10:00"), ist("2027-01-05", "11:00"), ist("2027-01-05", "17:59"), ist("2027-01-05", "18:00"), ist("2027-01-09", "10:00"),
  ];
  assert.deepEqual(nearTimes([a, b, before, six, sat], MONDAY), [a, six, sat]);
  assert.deepEqual(nearTimes([a, b, before, sat], MONDAY), [a, b, sat]);
});

test("the weekend and the evening are India's, on both sides of midnight", () => {
  const [a, b, c] = [ist("2027-01-05", "10:00"), ist("2027-01-05", "11:00"), ist("2027-01-05", "12:00")];
  const friday = ist("2027-01-08", "23:59");
  const saturday = ist("2027-01-09", "00:00"); // still Friday in UTC
  const sunday = ist("2027-01-10", "23:59");
  const monday = ist("2027-01-11", "00:00"); // still Sunday in UTC
  assert.deepEqual(nearTimes([a, b, c, friday, saturday], MONDAY), [a, friday, saturday]);
  assert.deepEqual(nearTimes([a, b, c, saturday], MONDAY), [a, b, saturday], "midnight is not an evening");
  assert.deepEqual(nearTimes([a, b, c, sunday], MONDAY), [a, b, sunday], "one time is both evening and weekend");
  assert.deepEqual(nearTimes([a, b, c, monday], MONDAY), [a, b, c]);
});

test("where two are the same the next earliest takes the place", () => {
  const [satEvening, later, last, more] = [
    ist("2027-01-09", "18:00"), ist("2027-01-09", "19:00"), ist("2027-01-10", "11:00"), ist("2027-01-11", "11:00"),
  ];
  assert.deepEqual(nearTimes([satEvening, later, last, more], MONDAY), [satEvening, later, last]);
  const [satMorning, noon, one, evening] = [
    ist("2027-01-09", "11:00"), ist("2027-01-09", "12:00"), ist("2027-01-09", "13:00"), ist("2027-01-11", "18:00"),
  ];
  assert.deepEqual(nearTimes([satMorning, noon, one, evening], MONDAY), [satMorning, noon, evening]);
});

test("one time, two times, none", () => {
  const [a, b] = [ist("2027-01-05", "11:00"), ist("2027-01-06", "11:00")];
  assert.deepEqual(nearTimes([a], MONDAY), [a]);
  assert.deepEqual(nearTimes([a, b], MONDAY), [a, b]);
  assert.deepEqual(nearTimes([], MONDAY), []);
});

test("a time that has passed, or starts this moment, is not offered", () => {
  const [passed, now, a, b] = [ist("2027-01-03", "19:00"), ist("2027-01-04", "09:00"), ist("2027-01-04", "10:00"), ist("2027-01-04", "11:00")];
  assert.deepEqual(nearTimes([passed, now, a, b], MONDAY), [a, b]);
  assert.deepEqual(nearTimes([passed, now], MONDAY), []);
});

test("each time once, earliest first, never more than 3, whatever comes in; the list given is left as it was", () => {
  const [a, b, c, d] = [ist("2027-01-05", "11:00"), ist("2027-01-05", "18:00"), ist("2027-01-06", "11:00"), ist("2027-01-09", "11:00")];
  const given = [d, a, c, a, b, d, a, b];
  const copyOf = [...given];
  assert.deepEqual(nearTimes(given, MONDAY), [a, b, d]);
  assert.deepEqual(given, copyOf);
  assert.deepEqual(nearTimes([a, a, a, a], MONDAY), [a]);
  const month = Array.from({ length: 24 * 30 }, (_, h) => new Date(MONDAY + h * 3_600_000).toISOString());
  for (let h = 0; h < month.length + 2; h++) {
    const now = MONDAY + h * 3_600_000 - 1;
    const got = nearTimes(month, now);
    assert.equal(got.length, Math.min(3, Math.max(0, month.length - h)));
    assert.deepEqual(got, [...new Set(got)].sort());
    assert.equal(got[0], month[h]);
  }
});

// ── GET /api/free-times ─────────────────────────────────────────────────────

const ROUTE = "app/api/free-times/route.ts";
/** A file without its comments, so a word in a comment is not code. */
const codeOf = (path: string) =>
  readFileSync(join(import.meta.dirname, "..", path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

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

test("the list is held between two visitors", async () => {
  const r = await route(calReply([inHours(1)]));
  await r.get();
  await r.get();
  assert.equal(r.calls.length, 1);
});

test("no free time is an empty list, and nothing else", async () => {
  for (const full of [{}, { "2026-12-26": [] }]) {
    const r = await route(() => Response.json(reply(full)));
    assert.deepEqual(await r.get(), { times: [] });
  }
});

test("a read that failed says so beside the empty list, and is not held", async () => {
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

// ── daysWithTimes, shortTimeLabel ───────────────────────────────────────────

const NEW_YEAR = Date.parse("2027-01-01T06:00:00.000Z");

test("the short label: day, date and clock in India", () => {
  for (const [iso, label] of [
    ["2027-01-04T02:30:00.000Z", "Mon 4 Jan, 8:00 AM"],
    ["2027-01-04T13:30:00.000Z", "Mon 4 Jan, 7:00 PM"],
    ["2027-01-04T18:29:00.000Z", "Mon 4 Jan, 11:59 PM"],
    ["2027-01-04T18:30:00.000Z", "Tue 5 Jan, 12:00 AM"],
    ["2026-12-31T18:30:00.000Z", "Fri 1 Jan, 12:00 AM"],
    ["2027-01-04T06:30:00.000Z", "Mon 4 Jan, 12:00 PM"],
  ]) assert.equal(shortTimeLabel(iso), label);
});

test("a day with its times by part, in order, each once, and no part without a time", () => {
  const [morning, evening] = ["2027-01-04T02:30:00.000Z", "2027-01-04T13:30:00.000Z"];
  assert.deepEqual(daysWithTimes([evening, morning, evening], NEW_YEAR), [{
    key: "2027-01-04", weekday: "Mon", date: 4, month: "Jan",
    parts: [{ name: "Morning", times: [morning] }, { name: "Evening", times: [evening] }],
  }]);
  assert.deepEqual(daysWithTimes([], NEW_YEAR), []);
});

test("Afternoon is from 12:00 to 16:59 in India", () => {
  for (const [clock, name] of [["06:29", "Morning"], ["06:30", "Afternoon"], ["11:29", "Afternoon"], ["11:30", "Evening"]]) {
    const iso = `2027-01-04T${clock}:00.000Z`;
    assert.deepEqual(daysWithTimes([iso], NEW_YEAR)[0].parts, [{ name, times: [iso] }], clock);
  }
});

test("from 18:30Z a time belongs to the next day in India, over the new year too", () => {
  const times = ["2026-12-31T18:30:00.000Z", "2026-12-31T18:29:00.000Z", "2027-01-01T13:30:00.000Z"];
  assert.deepEqual(
    daysWithTimes(times, Date.parse("2026-12-31T06:00:00.000Z")).map((d) => [d.key, d.weekday, d.date, d.month, d.parts.flatMap((p) => p.times)]),
    [["2026-12-31", "Thu", 31, "Dec", [times[1]]], ["2027-01-01", "Fri", 1, "Jan", [times[0], times[2]]]],
  );
});

test("a time that has passed or starts now is left out, and its day with it", () => {
  const [first, next] = ["2027-01-04T02:30:00.000Z", "2027-01-05T02:30:00.000Z"];
  assert.equal(daysWithTimes([first, next], Date.parse(first) - 1).length, 2);
  assert.deepEqual(daysWithTimes([first, next], Date.parse(first)).map((d) => d.key), ["2027-01-05"]);
});

// ── stillOpen ───────────────────────────────────────────────────────────────

/** A stand-in for Cal.com that counts its calls. */
function cal(answer: () => Response | Promise<Response>) {
  const calls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    calls.push(url);
    return answer();
  }) as typeof fetch;
  return calls;
}

test("a listed time is still open, and each question is a new read", async () => {
  let starts = [inHours(1), inHours(2)];
  const calls = cal(() => calReply(starts)());
  assert.equal(await stillOpen(inHours(2), Date.now()), true);
  starts = [inHours(1)];
  assert.equal(await stillOpen(inHours(2), Date.now()), false, "taken since");
  assert.equal(calls.length, 2);
});

test("a full calendar was read: the time is not open", async () => {
  cal(calReply([]));
  assert.equal(await stillOpen(inHours(1), Date.now()), false);
});

test("a time that has passed, starts now or is no time is not open, without a call to Cal.com", async () => {
  const calls = cal(calReply([inHours(1)]));
  const at = inHours(1);
  assert.equal(await stillOpen(at, Date.parse(at)), false);
  assert.equal(await stillOpen(at, Date.parse(at) + 1), false);
  for (const v of ["", "x", "2026-02-31T05:30:00.000Z"]) assert.equal(await stillOpen(v, 0), false, v);
  assert.equal(calls.length, 0);
});

test("Cal.com could not be read: null, and readOpenTimes rejects", async () => {
  for (const fail of [
    () => Promise.reject(new DOMException("late", "TimeoutError")),
    () => new Response("down", { status: 503 }),
    () => new Response("<html>"),
    () => Response.json({ status: "error" }),
    () => Response.json(reply({ "2026-12-26": [{ start: "tomorrow" }] })),
  ]) {
    cal(fail);
    assert.equal(await stillOpen(inHours(1), Date.now()), null);
    await assert.rejects(readOpenTimes());
  }
});

// ── The sources ─────────────────────────────────────────────────────────────

test("the sources: a 4 s limit, no caching, no secret, no log, only these small imports", () => {
  const [read, route] = [codeOf("lib/cal-free-times.ts"), codeOf(ROUTE)];
  assert.match(read, /CAL_TIMEOUT_MS = 4_000\b/);
  assert.match(read, /AbortSignal\.timeout\(CAL_TIMEOUT_MS\)/);
  assert.match(read, /cache: "no-store"/);
  assert.match(route, /"Cache-Control": "no-store"/);
  assert.match(route, /dynamic = "force-dynamic"/);
  const imports = (code: string) => [...code.matchAll(/^import .* from "(.+)";$/gm)].map((m) => m[1]);
  assert.deepEqual(imports(read), ["./free-times.ts"]);
  assert.deepEqual(imports(route), ["../../../lib/cal-free-times.ts"]);
  for (const code of [read, route]) {
    assert.doesNotMatch(code, /revalidate|process\.env|Authorization|console\./);
    assert.doesNotMatch(code, /\bimport\(|\brequire\(/);
  }
});
