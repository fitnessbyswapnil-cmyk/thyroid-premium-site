import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { CLIENTS_EXPORT_URL, NUMBERS_URL, numbersReplyFrom } from "../app/admin/numbers-types.ts";
import type { NumbersResponse, WindowNumbers } from "./numbers.ts";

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
  ...over,
});

const reply: NumbersResponse = {
  generatedAt: "2026-12-12T06:00:00.000Z",
  windows: [win(7), win(30)],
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
});

test("both addresses the tab calls are real routes", () => {
  for (const url of [NUMBERS_URL, CLIENTS_EXPORT_URL]) {
    assert.ok(existsSync(new URL(`../app${url}/route.ts`, import.meta.url)), url);
  }
});
