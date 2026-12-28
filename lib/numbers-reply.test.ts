import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import {
  CLIENTS_EXPORT_URL, FIT_MEANS, MIN_FOR_PERCENT, MIN_MARKED_CALLS, NUMBERS_URL, beforeTitle, cameLine, changeDateLine, cutoffsLine, dateInWords,
  fitCameCost, funnelStages, idealClientsLine, numbersReplyFrom, paidOfCame, saveDateError, shareText, sinceRows, sinceTitle, spendFromLine, todayIst, tooFewToJudge,
} from "../app/admin/numbers-types.ts";
import * as server from "./numbers.ts";
import type { ByBand, NumbersResponse, SinceChange, WindowNumbers, WomenCounts } from "./numbers.ts";

const women = (over: Partial<WomenCounts> = {}): WomenCounts => ({
  women: 45, finished: 42, fit: 12, booked: 10, confirmed: 8, came: 5, unmarked: 2, paid: 1, fitBooked: 4, fitConfirmed: 4, fitCame: 3, fitPaid: 1, markedCalls: 10, ...over,
});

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
  counts: women({ finished: days }),
  costPerFitCame: 333,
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
  sinceChange: null,
  spendAsOf: null,
  health: { dot: "red", reasons: ["Ads spent ₹0 yesterday."], checks: { ads: "alert", whatsapp: "ok", fathom: "unknown", meta: "ok", cron: "ok" }, since: {} },
};

test("the Numbers tab reads the server's reply: windows by length, who pays from 30 days, the health dot as it is", () => {
  const r = numbersReplyFrom(reply);
  assert.equal(r.windows.d7.counts?.finished, 7);
  assert.equal(r.windows.d30.counts?.finished, 30);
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
  assert.equal(r.windows.d7.counts, null);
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
  assert.equal(r.windows.d30.counts?.finished, 30);
  assert.equal(r.whoPays.clients, 1);
});

test("ideal clients: both weeks are carried to the tab, and a reply without them costs only that block", () => {
  assert.deepEqual(numbersReplyFrom(reply).weeklyFit, reply.weeklyFit);
  const older: Partial<NumbersResponse> = { ...reply };
  delete older.weeklyFit;
  const r = numbersReplyFrom(older as NumbersResponse);
  assert.equal(r.weeklyFit, null);
  assert.equal(r.windows.d7.counts?.finished, 7);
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

test("paid of came: a count below twenty women, a percent from twenty, never more than came", () => {
  assert.equal(paidOfCame({ showed: 3, paid: 1 }), "1 of 3");
  assert.equal(paidOfCame({ showed: 0, paid: 0 }), "0 of 0");
  assert.equal(paidOfCame({ showed: 1, paid: 2 }), "1 of 1");
  assert.equal(paidOfCame({ showed: 40, paid: 10 }), "25%");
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

test("the tab's two limits are the server's", () => {
  assert.equal(MIN_MARKED_CALLS, server.MIN_MARKED_CALLS);
  assert.equal(MIN_FOR_PERCENT, server.MIN_FOR_PERCENT);
});

test("a share is a count below twenty women and a percent from twenty", () => {
  assert.equal(shareText(3, 12), "3 of 12");
  assert.equal(shareText(5, 19), "5 of 19");
  assert.equal(shareText(5, 20), "25%");
  assert.equal(shareText(0, 40), "0%");
  assert.equal(shareText(199, 200), "99%", "all but one is not everyone");
});

test("counts, the main figure and the change date are carried; a reply without them costs only those blocks", () => {
  const since: SinceChange = { date: "2026-12-12", counts: women(), before: women(), spend: 900, spendFrom: null, costPerFitCame: 300 };
  const r = numbersReplyFrom({ ...reply, sinceChange: since });
  assert.deepEqual(r.windows.d30.counts, women({ finished: 30 }));
  assert.equal(r.windows.d7.costPerFitCame, 333);
  assert.deepEqual(r.sinceChange, since);
  assert.equal(numbersReplyFrom(reply).sinceChange, null, "no date set");

  const w: Partial<WindowNumbers> = win(7);
  delete w.counts;
  delete w.costPerFitCame;
  const older: Partial<NumbersResponse> = { ...reply, windows: [w as WindowNumbers] };
  delete older.sinceChange;
  const o = numbersReplyFrom(older as NumbersResponse);
  assert.equal(o.windows.d7.counts, null);
  assert.equal(o.windows.d7.costPerFitCame, null);
  assert.equal(o.windows.d7.spend, 1000);
  assert.equal(o.sinceChange, undefined, "not in the reply, so the block is left out");
});

test("the main figure waits for ten marked calls, then gives the cost and what it is made of", () => {
  const of = (over: Partial<WomenCounts>, spend: number | null, cost: number | null) => fitCameCost(women(over), spend, cost);
  assert.deepEqual(of({ markedCalls: 4 }, 12600, null), { value: "Not enough calls marked", line: "4 of 10 marked", known: false });
  assert.deepEqual(of({ markedCalls: 9 }, null, null), { value: "Not enough calls marked", line: "9 of 10 marked", known: false });
  assert.deepEqual(of({ markedCalls: 10 }, 12600, 4200), { value: "₹4,200", line: "₹12,600 spent on ads. 3 fit women came.", known: true });
  assert.deepEqual(of({ fitCame: 1 }, 12600, 12600), { value: "₹12,600", line: "₹12,600 spent on ads. 1 fit woman came.", known: true });
});

test("enough calls marked but no figure: it says which part is missing", () => {
  const of = (over: Partial<WomenCounts>, spend: number | null) => fitCameCost(women(over), spend, null);
  assert.deepEqual(of({ fitCame: 0 }, 12600), { value: "No fit woman came", line: "₹12,600 spent on ads.", known: false });
  assert.deepEqual(of({ fitCame: 0 }, null), { value: "No fit woman came", line: "Ad spend is not known.", known: false });
  assert.deepEqual(of({ fitCame: 3 }, null), { value: "Ad spend is not known", line: "3 fit women came.", known: false });
});

test("the funnel: Fit sits between Finished and Booked, and the fit women stand beside the later steps", () => {
  const s = funnelStages(women());
  assert.deepEqual(s.map((x) => [x.label, x.count, x.aside]), [
    ["Finished", 42, undefined], ["Fit", 12, undefined], ["Booked", 10, "4 fit"], ["Confirmed", 8, "4 fit"], ["Came", 5, "3 fit"], ["Paid", 1, "1 fit"],
  ]);
});

test("the funnel: no share from Fit to Booked or from Confirmed to Came, counts below twenty, none out of nobody", () => {
  assert.deepEqual(funnelStages(women()).map((x) => x.share), [undefined, "29%", null, "8 of 10", null, "1 of 5"]);
  assert.deepEqual(funnelStages(women({ finished: 0, fit: 0, booked: 0, confirmed: 0, came: 0, paid: 0 })).map((x) => x.share), [undefined, null, null, null, null, null]);
});

test("came and not marked yet, in the owner's own form", () => {
  assert.equal(cameLine(women()), "Came: 5. Not marked yet: 2.");
  assert.equal(cameLine(women({ came: 0, unmarked: 0 })), "Came: 0. Not marked yet: 0.");
});

test("today is the day in India, and a date is said in words", () => {
  assert.equal(todayIst("2026-12-27T18:29:00.000Z"), "2026-12-27");
  assert.equal(todayIst("2026-12-27T18:30:00.000Z"), "2026-12-28");
  assert.equal(dateInWords("2026-12-05"), "5 December 2026");
});

test("since last change: the line, the two column titles and the rows", () => {
  const s: SinceChange = { date: "2026-12-12", counts: women(), before: women({ finished: 42, fit: 6, booked: 9, came: 4, unmarked: 0, paid: 0 }), spend: 900, spendFrom: null, costPerFitCame: 300 };
  assert.equal(changeDateLine(s), "Counting from 12 December 2026.");
  assert.equal(changeDateLine(null), "No date set. Pick the day you made a change.");
  assert.equal(sinceTitle(s.date), "Since 12 Dec");
  assert.equal(beforeTitle(42), "The 42 women before that");
  assert.equal(beforeTitle(1), "The 1 woman before that");
  assert.equal(beforeTitle(0), "Women before that");
  assert.deepEqual(sinceRows(s), [
    ["Finished", 42, 42], ["Fit", 12, 6], ["Booked", 10, 9], ["Came", 5, 4], ["Not marked yet", 2, 0], ["Paid", 1, 0],
  ]);
});

test("ad spend known for only part of the time says from which day", () => {
  assert.equal(spendFromLine("2026-12-15"), "Ad spend is known only from 15 December 2026.");
});

test("a date that was not saved says so in plain words, and never a code", () => {
  for (const status of [null, 400, 401, 403, 404, 500, 503]) {
    const words = saveDateError(status);
    assert.match(words, /not saved/);
    assert.doesNotMatch(words, /\d{3}|HTTP|_/);
  }
  assert.match(saveDateError(400), /last 12 months, not after today/);
  assert.match(saveDateError(null), /internet/);
});

test("no dash is used in the new words, and Fit is said the way Ideal clients says it", () => {
  const s: SinceChange = { date: "2026-12-12", counts: women(), before: women(), spend: null, spendFrom: "2026-12-15", costPerFitCame: null };
  const words = [FIT_MEANS, changeDateLine(s), changeDateLine(null), spendFromLine("2026-12-15"), saveDateError(400), saveDateError(503), paidOfCame({ showed: 0, paid: 0 })];
  for (const w of words) assert.doesNotMatch(w, /[\u2013\u2014]/);
  assert.equal(FIT_MEANS, "women who said they can pay, want to start this month, and decide alone or bring their partner to the call.");
});
