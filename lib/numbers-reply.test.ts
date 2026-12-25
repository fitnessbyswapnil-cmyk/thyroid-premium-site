import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { CLIENTS_EXPORT_URL, NUMBERS_URL, cutoffsLine, idealClientsLine, numbersReplyFrom, paidOfCame, tooFewToJudge } from "../app/admin/numbers-types.ts";
import type { ByBand, NumbersResponse, WindowNumbers } from "./numbers.ts";

const byBandOf = (booked: number): ByBand => ({
  rows: [
    { band: "Hot", booked, showed: 2, paid: 1 },
    { band: "Warm", booked: 4, showed: 3, paid: 1 },
    { band: "Cool", booked: 1, showed: 0, paid: 0 },
    { band: "No score", booked: 1, showed: 1, paid: 0 },
  ],
  cutoffs: { hot: 68, warm: 58, from: 24, fixed: false },
});

const win = (days: number, over: Partial<WindowNumbers> = {}): WindowNumbers => ({
  days,
  funnel: { leads: days, booked: 3, confirmed: 2, showed: 1, paid: 1 },
  spend: 1000,
  bookedCalls: 3,
  clients: 1,
  revenue: 15000,
  costPerBookedCall: 333,
  costPerClient: 1000,
  creatives: [{ creative: "Test Ad", leads: 5, booked: 3, held: 1, clients: 1, revenue: 15000 }],
  bestCreative: "Test Ad",
  whoPays: {
    clients: 1, city: [{ label: "Testville", clients: 1 }], ageBand: [{ label: "36 to 40", clients: 1 }],
    profession: [], decides: [{ label: "On her own", clients: 1 }], daysToPay: [2, 5, 9], medianDaysToPay: 5,
  },
  byBand: byBandOf(days),
  ...over,
});

const reply: NumbersResponse = {
  generatedAt: "2026-12-12T06:00:00.000Z",
  windows: [win(7), win(30)],
  weeklyFit: { last7: { finished: 22, ideal: 3 }, before7: { finished: 31, ideal: 2 } },
  spendAsOf: null,
  health: { dot: "red", reasons: ["Ads spent ₹0 yesterday."], checks: { ads: "alert", whatsapp: "ok", fathom: "unknown", meta: "ok", cron: "ok" }, since: {} },
};

test("the Numbers tab reads the server's reply: windows by length, who pays from 30 days, the health dot as it is", () => {
  const r = numbersReplyFrom(reply);
  assert.equal(r.windows.d7.funnel.leads, 7);
  assert.equal(r.windows.d30.funnel.leads, 30);
  assert.deepEqual(r.windows.d7.creatives, [{ name: "Test Ad", clients: 1, leads: 5 }]);
  assert.equal(r.whoPays.clients, 1);
  assert.deepEqual(r.whoPays.city, [{ label: "Testville", count: 1 }]);
  assert.deepEqual(r.whoPays.daysToPay, { median: 5, min: 2, max: 9 });
  assert.equal(r.whoPays.since, "2026-11-12T06:00:00.000Z");
  assert.deepEqual(r.health, { dot: "red", reasons: ["Ads spent ₹0 yesterday."], checks: reply.health.checks, since: {} });
});

test("since when: each red check's start time is carried to the tab as the server sent it", () => {
  const since = { ads: "2026-12-11T18:30:00.000Z" };
  const r = numbersReplyFrom({ ...reply, health: { ...reply.health, since } });
  assert.deepEqual(r.health.since, since);
});

test("a window the server left out reads as empty, not as a crash", () => {
  const r = numbersReplyFrom({ ...reply, windows: [win(30)] });
  assert.equal(r.windows.d7.funnel.leads, 0);
  assert.equal(r.windows.d7.spend, null);
  assert.equal(r.windows.d7.byBand, null);
  assert.deepEqual(r.windows.d30.byBand, byBandOf(30));
});

test("bookings by band are carried for each window", () => {
  const r = numbersReplyFrom(reply);
  assert.deepEqual(r.windows.d7.byBand, byBandOf(7));
  assert.deepEqual(r.windows.d30.byBand, byBandOf(30));
});

test("a reply without the bands costs only that block", () => {
  const older = [7, 30].map((days) => {
    const w: Partial<WindowNumbers> = win(days);
    delete w.byBand;
    return w as WindowNumbers;
  });
  const r = numbersReplyFrom({ ...reply, windows: older });
  assert.equal(r.windows.d7.byBand, null);
  assert.equal(r.windows.d30.byBand, null);
  assert.equal(r.windows.d30.funnel.leads, 30);
  assert.equal(r.whoPays.clients, 1);
});

test("ideal clients: both weeks are carried to the tab, and a reply without them costs only that block", () => {
  assert.deepEqual(numbersReplyFrom(reply).weeklyFit, reply.weeklyFit);
  const older: Partial<NumbersResponse> = { ...reply };
  delete older.weeklyFit;
  const r = numbersReplyFrom(older as NumbersResponse);
  assert.equal(r.weeklyFit, null);
  assert.equal(r.windows.d7.funnel.leads, 7);
});

test("the ideal clients line: counts in plain words, and an empty week said as one", () => {
  assert.equal(idealClientsLine(reply.weeklyFit), "Last 7 days: 3 of 22 who finished the quiz. The 7 days before: 2 of 31.");
  assert.equal(
    idealClientsLine({ last7: { finished: 0, ideal: 0 }, before7: { finished: 5, ideal: 0 } }),
    "Last 7 days: nobody finished the quiz. The 7 days before: 0 of 5.",
  );
  assert.equal(
    idealClientsLine({ last7: { finished: 1, ideal: 1 }, before7: { finished: 0, ideal: 0 } }),
    "Last 7 days: 1 of 1 who finished the quiz. The 7 days before: nobody finished the quiz.",
  );
});

test("paid of came: a whole percent, a dash when nobody came, never over 100%", () => {
  assert.equal(paidOfCame({ showed: 3, paid: 1 }), "33%");
  assert.equal(paidOfCame({ showed: 4, paid: 0 }), "0%");
  assert.equal(paidOfCame({ showed: 0, paid: 0 }), "—");
  assert.equal(paidOfCame({ showed: 0, paid: 1 }), "—");
  assert.equal(paidOfCame({ showed: 1, paid: 2 }), "100%");
});

test("the cutoffs line: set from bookings, fixed, and no backwards Warm range", () => {
  assert.equal(cutoffsLine({ hot: 68, warm: 58, from: 24, fixed: false }), "Hot 68+, Warm 58 to 67, Cool below 58. Set from 24 booked scores.");
  assert.equal(cutoffsLine({ hot: 75, warm: 55, from: 9, fixed: true }), "Hot 75+, Warm 55 to 74, Cool below 55. Fixed cutoffs until there are 20 booked scores (9 so far).");
  assert.equal(cutoffsLine({ hot: 60, warm: 60, from: 20, fixed: false }), "Hot 60+, Cool below 60. Set from 20 booked scores.");
  assert.equal(cutoffsLine({ hot: 60, warm: 59, from: 20, fixed: false }), "Hot 60+, Warm 59, Cool below 59. Set from 20 booked scores.");
});

test("too few to judge until ten Hot women came, whatever the other bands did", () => {
  const rows = (hotCame: number): ByBand["rows"] => [{ band: "Hot", booked: 20, showed: hotCame, paid: 0 }, { band: "Warm", booked: 50, showed: 40, paid: 2 }];
  assert.equal(tooFewToJudge(rows(9)), true);
  assert.equal(tooFewToJudge(rows(10)), false);
  assert.equal(tooFewToJudge([]), true);
});

test("both addresses the tab calls are real routes", () => {
  for (const url of [NUMBERS_URL, CLIENTS_EXPORT_URL]) {
    assert.ok(existsSync(new URL(`../app${url}/route.ts`, import.meta.url)), url);
  }
});
