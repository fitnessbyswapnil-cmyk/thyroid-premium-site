import test from "node:test";
import assert from "node:assert/strict";
import { doneWordsOf, doneTodayOf } from "./desk-done.ts";
import type { Marks } from "./journey-marks.ts";

const P1 = "9000000001";
const P2 = "9000000002";
const names: Record<string, string> = { [P1]: "Asha", [P2]: "Meera" };
const nameOf = (p: string) => names[p] ?? "";

// 10-Dec-2026 12:00 IST.
const NOW = Date.parse("2026-12-10T06:30:00.000Z");
const mk = (iso: string, url = "") => ({ at: Date.parse(iso), url });

test("doneWordsOf maps each action id to its words", () => {
  const cases: Record<string, string> = {
    ideal_hello: "Said hello",
    rebook: "Offered new times",
    mark_call: "Call marked",
    paid_ask: "Payment answered",
    lead_nudge: "Messaged",
    reminder: "Reminder sent",
    followup: "Follow-up sent",
    pay_link: "Payment link sent",
    send_price: "Price sent",
    precall: "Pre-call PDF done",
    notes_today: "Notes done",
    notes_live: "Notes done",
    notes_after: "Notes done",
    replied: "Replied",
    onboard: "Onboarded",
    thanks: "Thanked",
    summary: "Summary done",
    waiting_nudge: "Meet link sent",
    welcome: "Welcomed",
  };
  for (const [id, words] of Object.entries(cases)) {
    assert.equal(doneWordsOf(`${id}@2026-12-03T05:30:00.000Z`), words, id);
    assert.equal(doneWordsOf(`${id}@`), words, id);
  }
});

test("doneWordsOf: unknown or empty action id gives Done", () => {
  assert.equal(doneWordsOf("something_new@2026-12-03T05:30:00.000Z"), "Done");
  assert.equal(doneWordsOf(""), "Done");
  assert.equal(doneWordsOf("toString@"), "Done");
});

test("each counted mark kind has its words", () => {
  const m: Marks = {
    summary_sent: mk("2026-12-10T01:00:00.000Z"),
    thank_you_sent: mk("2026-12-10T01:01:00.000Z"),
    followup_1: mk("2026-12-10T01:02:00.000Z"),
    followup_2: mk("2026-12-10T01:03:00.000Z"),
    followup_3: mk("2026-12-10T01:04:00.000Z"),
    precall_sent: mk("2026-12-10T01:05:00.000Z"),
    onboarded: mk("2026-12-10T01:06:00.000Z"),
    desk_done: mk("2026-12-10T01:07:00.000Z", "rebook@2026-12-03T05:30:00.000Z"),
  };
  const got = doneTodayOf(new Map([[P1, m]]), nameOf, NOW);
  const byKey = Object.fromEntries(got.map((d) => [d.key, d.what]));
  assert.deepEqual(byKey, {
    [`${P1}:summary_sent`]: "Summary sent",
    [`${P1}:thank_you_sent`]: "Thank-you sent",
    [`${P1}:followup_1`]: "Follow-up 1 sent",
    [`${P1}:followup_2`]: "Follow-up 2 sent",
    [`${P1}:followup_3`]: "Follow-up 3 sent",
    [`${P1}:precall_sent`]: "Pre-call PDF sent",
    [`${P1}:onboarded`]: "Onboarded",
    [`${P1}:desk_done`]: "Offered new times",
  });
  assert.ok(got.every((d) => d.name === "Asha"));
});

test("desk_skip and made-only marks are not done items", () => {
  const m: Marks = {
    desk_skip: mk("2026-12-10T02:00:00.000Z", "rebook@"),
    notes_made: mk("2026-12-10T02:00:00.000Z"),
    summary_made: mk("2026-12-10T02:00:00.000Z"),
    precall_made: mk("2026-12-10T02:00:00.000Z"),
  };
  assert.deepEqual(doneTodayOf(new Map([[P1, m]]), nameOf, NOW), []);
});

test("unknown desk_done action id reads Done", () => {
  const m: Marks = { desk_done: mk("2026-12-10T02:00:00.000Z", "mystery@") };
  const got = doneTodayOf(new Map([[P1, m]]), nameOf, NOW);
  assert.equal(got.length, 1);
  assert.equal(got[0].what, "Done");
});

test("IST day boundary: 18:29 UTC is 23:59 IST that day, 18:31 UTC is 00:01 IST next day", () => {
  const before = new Map<string, Marks>([[P1, { summary_sent: mk("2026-12-09T18:29:00.000Z") }]]);
  const after = new Map<string, Marks>([[P1, { summary_sent: mk("2026-12-09T18:31:00.000Z") }]]);
  // now = 10-Dec 12:00 IST
  assert.deepEqual(doneTodayOf(before, nameOf, NOW), []);
  assert.equal(doneTodayOf(after, nameOf, NOW).length, 1);
  // now = 9-Dec 20:00 IST
  const now9 = Date.parse("2026-12-09T14:30:00.000Z");
  assert.equal(doneTodayOf(before, nameOf, now9).length, 1);
  assert.deepEqual(doneTodayOf(after, nameOf, now9), []);
});

test("same words twice for one woman are kept once (the newer)", () => {
  const m: Marks = {
    onboarded: mk("2026-12-10T01:00:00.000Z"),
    desk_done: mk("2026-12-10T03:00:00.000Z", "onboard@"),
  };
  const got = doneTodayOf(new Map([[P1, m]]), nameOf, NOW);
  assert.equal(got.length, 1);
  assert.equal(got[0].what, "Onboarded");
  assert.equal(got[0].key, `${P1}:desk_done`);
  // A different woman with the same words still counts.
  const two = doneTodayOf(new Map<string, Marks>([[P1, m], [P2, { onboarded: mk("2026-12-10T02:00:00.000Z") }]]), nameOf, NOW);
  assert.equal(two.length, 2);
});

test("newest first across women; missing name shows (no name)", () => {
  const marks = new Map<string, Marks>([
    [P1, { summary_sent: mk("2026-12-10T01:00:00.000Z"), followup_2: mk("2026-12-10T04:00:00.000Z") }],
    [P2, { thank_you_sent: mk("2026-12-10T02:00:00.000Z") }],
    ["9000000003", { precall_sent: mk("2026-12-10T03:00:00.000Z") }],
  ]);
  const got = doneTodayOf(marks, nameOf, NOW);
  assert.deepEqual(got.map((d) => d.what), ["Follow-up 2 sent", "Pre-call PDF sent", "Thank-you sent", "Summary sent"]);
  assert.equal(got[1].name, "(no name)");
  assert.equal(got[2].name, "Meera");
});

test("empty map gives []", () => {
  assert.deepEqual(doneTodayOf(new Map(), nameOf, NOW), []);
});
