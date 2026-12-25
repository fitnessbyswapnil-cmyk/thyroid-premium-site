/**
 * At most five automatic messages between a booking and its call
 * (lib/message-limit): the rule over many booking and call times with the
 * switch changing at any moment, the D1 read on real SQLite, and the wiring.
 * Every number is made up.
 *
 * node --test --experimental-strip-types lib/message-limit.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { MAX_BEFORE_CALL, has24h, hasMorning, hasRoom, readSent } from "./message-limit.ts";
import { MORNING_OF_KIND, inMorningOfWindow, isFreshBooking } from "./show-up.ts";
import { istDayKey } from "./ist-day.ts";
import { claimKind, PRECALL_CLAIMS_DDL } from "./precall-story.ts";
import { CONFIRM_REPLY_CLAIM_KIND } from "./confirm-reply.ts";
import { CONFIRM_REMINDER_KIND } from "./jobs/confirm-reminder.ts";
import { BLOCKER_MAPS_DDL, claimMap, phoneKeyOf } from "./blocker-map.ts";
import { WA_FLOW_DDL, claimReportNudge, claimStory, markReportAsked } from "./wa-flow-state.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const PHONE = "9999900001";
/** 20 Dec 2026, 00:00 IST. */
const MIDNIGHT = Date.parse("2026-12-19T18:30:00Z");
const EVENING = { startMs: MIDNIGHT + 19 * HOUR, createdMs: MIDNIGHT - 2 * DAY };
const none = { extras: 0, morning: false };

/**
 * Every poll from the booking to the call, each message sent as soon as its
 * own rule and the limit allow it. `morningOn(t)` is the morning-of switch,
 * `extras` the times an extra becomes due.
 */
function live(startMs: number, createdMs: number, morningOn: (t: number) => boolean, extras: number[]) {
  const went: string[] = ["confirmation"];
  const sent = { extras: 0, morning: false };
  let h24 = false;
  const due = [...extras];
  const call = { startMs, createdMs };
  for (let t = createdMs; t < startMs; t += 5 * MIN) {
    const o = { morningOn: morningOn(t), h24Sent: h24 };
    const left = startMs - t;
    if (left <= HOUR && !went.includes("1h")) went.push("1h");
    if (left <= 15 * MIN && !went.includes("10m")) went.push("10m");
    const fresh = isFreshBooking(createdMs, t);
    const today = istDayKey(t) === istDayKey(startMs);
    if (o.morningOn && !sent.morning && !fresh && today && inMorningOfWindow(t) && left >= 2 * HOUR && hasRoom("morning", call, sent, o)) {
      sent.morning = true;
      went.push("morning");
    }
    if (!h24 && !fresh && !today && left <= DAY && left > 2 * HOUR && hasRoom("h24", call, sent, o)) {
      h24 = true;
      went.push("24h");
    }
    if (due.length && t >= due[0] && left > HOUR) {
      if (hasRoom("extra", call, sent, { ...o, h24Sent: h24 })) {
        due.shift();
        sent.extras++;
        went.push("extra");
      }
    }
  }
  return went;
}

test("never more than five, for any booking time, call time and moment the switch changes; the Meet-link messages always go", () => {
  let most = 0;
  let runs = 0;
  for (let callHour = 8; callHour <= 22; callHour += 1.5) {
    const start = MIDNIGHT + callHour * HOUR;
    for (const lead of [2, 5, 7, 11, 14, 20, 23, 25, 28, 34, 50, 75]) {
      const created = start - lead * HOUR;
      const flips = [-1, 0.2, 0.5, 0.8, 0.95, 2].map((f) => created + f * lead * HOUR);
      for (const flip of flips) {
        for (const morningOn of [(t: number) => t >= flip, (t: number) => t < flip]) {
          const went = live(start, created, morningOn, [2, 3, 5, 6].map((h) => created + h * HOUR));
          runs++;
          most = Math.max(most, went.length);
          assert.ok(went.length <= MAX_BEFORE_CALL, `call ${callHour}h lead ${lead}h: ${went.join(", ")}`);
          for (const kept of ["confirmation", "1h", "10m"]) assert.ok(went.includes(kept));
        }
      }
    }
  }
  assert.equal(most, MAX_BEFORE_CALL, "the limit is reached, so the test means something");
  assert.ok(runs > 1000);
});

test("booked two days ahead with the morning message on: the five that matter go, no extra does", () => {
  const went = live(EVENING.startMs, EVENING.createdMs, () => true, [EVENING.createdMs + 2 * HOUR]);
  assert.deepEqual(went, ["confirmation", "24h", "morning", "1h", "10m"]);
});

test("the morning message off: one extra goes, as today", () => {
  const went = live(EVENING.startMs, EVENING.createdMs, () => false, [2, 3].map((h) => EVENING.createdMs + h * HOUR));
  assert.deepEqual(went, ["confirmation", "extra", "24h", "1h", "10m"]);
});

test("the order: an extra gives way first, then the 24-hour reminder, then the morning message", () => {
  const on = { morningOn: true };
  assert.equal(hasRoom("extra", EVENING, none, on), false);
  assert.equal(hasRoom("h24", EVENING, none, on), true);
  assert.equal(hasRoom("h24", EVENING, { extras: 1, morning: false }, on), false);
  assert.equal(hasRoom("morning", EVENING, { extras: 1, morning: false }, on), true);
  assert.equal(hasRoom("morning", EVENING, { extras: 1, morning: false }, { ...on, h24Sent: true }), false);
});

test("a call booked for the same evening has neither reminder, so two extras fit and a third does not", () => {
  const call = { startMs: EVENING.startMs, createdMs: MIDNIGHT + 9 * HOUR };
  assert.equal(has24h(call), false);
  assert.equal(hasMorning(call), false);
  assert.equal(hasRoom("extra", call, { extras: 1, morning: false }, { morningOn: true }), true);
  assert.equal(hasRoom("extra", call, { extras: 2, morning: false }, { morningOn: true }), false);
});

test("the record cannot be read: extras wait, the reminders go", async () => {
  const broken = sqliteD1({ schema: [...PRECALL_CLAIMS_DDL, ...WA_FLOW_DDL, BLOCKER_MAPS_DDL], failReads: true });
  for (const db of [null, broken.db, sqliteD1().db]) {
    const sent = await readSent(db, { ...EVENING, uid: "bk_1", phone: PHONE });
    assert.equal(sent, null);
    assert.equal(hasRoom("extra", EVENING, sent, { morningOn: false }), false);
    assert.equal(hasRoom("h24", EVENING, sent, { morningOn: true }), true);
    assert.equal(hasRoom("morning", EVENING, sent, { morningOn: true, h24Sent: true }), true);
  }
});

test("what is counted: the job's reminder, both maps, the report reminder and the morning message of THIS booking", async () => {
  const { db } = sqliteD1({ schema: [...PRECALL_CLAIMS_DDL, ...WA_FLOW_DDL, BLOCKER_MAPS_DDL] });
  const b = { ...EVENING, uid: "bk_1", phone: `+91 ${PHONE}` };
  const at = b.createdMs + 3 * HOUR;
  const read = () => readSent(db, b);
  assert.deepEqual(await read(), none);

  // Her own messages answered: not counted.
  await claimKind(db, "wamid.tap", CONFIRM_REPLY_CLAIM_KIND, at);
  await markReportAsked(db, PHONE, at);
  await claimStory(db, PHONE, at);
  assert.deepEqual(await read(), none);

  await claimKind(db, "bk_1", CONFIRM_REMINDER_KIND, at);
  assert.deepEqual(await read(), { extras: 1, morning: false });
  await claimReportNudge(db, PHONE, at, "unanswered");
  assert.deepEqual(await read(), { extras: 2, morning: false });
  const phoneKey = await phoneKeyOf(PHONE);
  await claimMap(db, { phoneKey, slotAt: b.startMs, version: "quiz", tokenHash: "q", now: at });
  await claimMap(db, { phoneKey, slotAt: b.startMs, version: "report", tokenHash: "r", now: at });
  assert.deepEqual(await read(), { extras: 4, morning: false });
  await claimKind(db, "bk_1", MORNING_OF_KIND, at);
  assert.deepEqual(await read(), { extras: 4, morning: true });

  // Another booking of hers, made later for another day: a new count.
  assert.deepEqual(await readSent(db, { uid: "bk_2", phone: PHONE, createdMs: at + HOUR, startMs: b.startMs + 2 * DAY }), none);
});

test("wiring: the poll asks for the morning, 24-hour, report and job messages, and never for the Meet-link ones", () => {
  const route = src("app/api/cron/payment-reminder/route.ts");
  assert.match(route, /call24Plan\.candidates = await withRoom\(call24Plan\.candidates, \(c\) => roomFor\("h24"/);
  assert.match(route, /showUp\.morningOf = await withRoom\(showUp\.morningOf, \(c\) => roomFor\("morning"/);
  assert.match(route, /reportNudgePlan\.candidates = await withRoom\(reportNudgePlan\.candidates, \(c\) =>\s+roomFor\("extra"/);
  assert.match(route, /hasRoom: \(who\) => roomFor\("extra", who\)/);
  assert.equal(route.match(/withRoom\(/g)?.length, 3, "three lists, and not the 1-hour or 10-minute one");
  assert.ok(route.lastIndexOf("await withRoom(") < route.indexOf("await sendShowUp(showUp.starting10m)"), "settled before the first send");
  for (const job of ["confirm-reminder", "blocker-map"]) {
    const s = src(`lib/jobs/${job}.ts`);
    assert.ok(s.indexOf("ctx.hasRoom(") > 0 && s.indexOf("ctx.hasRoom(") < s.indexOf("ctx.takeSend()", s.indexOf("ctx.hasRoom(")), `${job} asks before it takes a send`);
  }
});
