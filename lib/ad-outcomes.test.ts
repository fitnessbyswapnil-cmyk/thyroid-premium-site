import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AD_WINDOW_DAYS,
  NO_AD_LABEL,
  adTable,
  adWindowDays,
  judgeAd,
  namesAd,
  outcomeCoverage,
  outcomeForAd,
} from "./ad-outcomes.ts";
import { HELD_CALL_BAR, JUDGED_ON_BOOKINGS } from "./ad-verdict.ts";
import type { AdOutcome } from "./metrics.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** One outcome row. Every ad name and id here is made up. */
function outcome(key: string, over: Partial<AdOutcome> = {}): AdOutcome {
  return { key, leads: 0, booked: 0, held: 0, pastCalls: 0, markedCalls: 0, clients: 0, revenue: 0, ...over };
}

// ── The windows ─────────────────────────────────────────────────────────────

test("the by-ad numbers exist for 14 and 90 days, the two per-ad spend snapshots", () => {
  assert.deepEqual([...AD_WINDOW_DAYS], [14, 90]);
  assert.equal(adWindowDays("14"), 14);
  assert.equal(adWindowDays(14), 14);
  assert.equal(adWindowDays("90"), 90);
  for (const raw of [null, undefined, "", "30", "7", "abc", "14days", -14]) assert.equal(adWindowDays(raw), 90, String(raw));
});

// ── Which ad a UTM Content names ────────────────────────────────────────────

test("a UTM Content names an ad by its id exactly, or by its name whatever the case", () => {
  const ad = { adId: "900000000000001", adName: "Test Ad One" };
  assert.equal(namesAd("900000000000001", ad), true);
  assert.equal(namesAd("Test Ad One", ad), true);
  assert.equal(namesAd("  test ad one ", ad), true);
  assert.equal(namesAd("Test Ad", ad), false, "part of a name is not the name");
  assert.equal(namesAd("900000000000002", ad), false);
});

test("an empty value names no ad, and an ad with no name or id is named by nothing", () => {
  assert.equal(namesAd("", { adId: "", adName: "" }), false);
  assert.equal(namesAd("   ", { adId: "1", adName: "A" }), false);
  assert.equal(namesAd("x", { adId: "", adName: "" }), false);
});

test("an ad's outcome is the row its id or name matches, or all zeros", () => {
  const rows = [outcome("", { leads: 9 }), outcome("Test Ad One", { leads: 4, booked: 2 }), outcome("900000000000002", { leads: 1 })];
  assert.equal(outcomeForAd(rows, { adId: "900000000000001", adName: "test ad one" }).leads, 4);
  assert.equal(outcomeForAd(rows, { adId: "900000000000002", adName: "Test Ad Two" }).leads, 1);
  assert.deepEqual(outcomeForAd(rows, { adId: "900000000000003", adName: "Test Ad Three" }), outcome(""));
  // The women with no ad on their row belong to no ad, not to an ad with no name.
  assert.equal(outcomeForAd(rows, { adId: "", adName: "" }).leads, 0);
});

// ── Coverage ────────────────────────────────────────────────────────────────

test("coverage is the share of an ad's past calls that have an outcome; none yet is null, not zero", () => {
  assert.equal(outcomeCoverage({ pastCalls: 10, markedCalls: 9 }), 0.9);
  assert.equal(outcomeCoverage({ pastCalls: 4, markedCalls: 0 }), 0);
  assert.equal(outcomeCoverage({ pastCalls: 0, markedCalls: 0 }), null);
});

// ── The by-ad table ─────────────────────────────────────────────────────────

test("the table sets each ad's spend beside what it brought, joined by ad id or ad name", () => {
  const rows = adTable(
    [
      outcome("Test Ad One", { leads: 10, booked: 4, held: 2, clients: 1, revenue: 20000 }),
      outcome("900000000000002", { leads: 3, booked: 1 }),
    ],
    [
      { adId: "900000000000001", adName: "Test Ad One", spend: 6000 },
      { adId: "900000000000002", adName: "Test Ad Two", spend: 1500 },
    ],
  );
  assert.deepEqual(rows, [
    {
      creative: "Test Ad One", key: "Test Ad One", spend: 6000,
      leads: 10, booked: 4, held: 2, clients: 1, revenue: 20000,
      costPerBooking: 1500, costPerHeld: 3000, costPerClient: 6000,
    },
    {
      // A row keyed by the bare id is shown with the ad's name beside it.
      creative: "Test Ad Two (900000000000002)", key: "900000000000002", spend: 1500,
      leads: 3, booked: 1, held: 0, clients: 0, revenue: 0,
      costPerBooking: 1500, costPerHeld: null, costPerClient: null,
    },
  ]);
});

test("an ad that spent and brought no one still has a row; women with no ad have theirs", () => {
  const rows = adTable(
    [outcome("", { leads: 7, booked: 5, held: 1 })],
    [{ adId: "900000000000003", adName: "Test Ad Three", spend: 2500 }],
  );
  assert.deepEqual(rows.map((r) => [r.creative, r.spend, r.leads, r.booked, r.held]), [
    ["Test Ad Three (900000000000003)", 2500, 0, 0, 0],
    [NO_AD_LABEL, 0, 7, 5, 1],
  ]);
  assert.equal(rows[0].costPerBooking, null);
  // No spend is ever put on the no-ad row, whatever an ad is called.
  const unnamed = adTable([outcome("", { leads: 2 })], [{ adId: "", adName: "", spend: 900 }]);
  assert.deepEqual(unnamed.map((r) => [r.creative, r.spend]), [[NO_AD_LABEL, 0]]);
});

test("largest spend first; two snapshot lines for one ad add up; a bad spend counts as nothing", () => {
  const rows = adTable(
    [outcome("Test Ad One", { leads: 1 })],
    [
      { adId: "900000000000004", adName: "Test Ad Four", spend: 100 },
      { adId: "900000000000004", adName: "Test Ad Four", spend: 250 },
      { adId: "900000000000001", adName: "Test Ad One", spend: 300 },
      { adId: "900000000000001", adName: "Test Ad One", spend: Number.NaN },
      { adId: "900000000000005", adName: "Test Ad Five", spend: 5000 },
    ],
  );
  assert.deepEqual(rows.map((r) => [r.creative, r.spend]), [
    ["Test Ad Five (900000000000005)", 5000],
    ["Test Ad Four (900000000000004)", 350],
    ["Test Ad One", 300],
  ]);
});

test("the table's totals are the outcomes' totals: joining spend moves no woman", () => {
  const outcomes = [
    outcome("", { leads: 5, booked: 3, held: 1, clients: 1, revenue: 15000 }),
    outcome("Test Ad One", { leads: 10, booked: 4, held: 2, clients: 1, revenue: 20000 }),
    outcome("Test Ad Six", { leads: 2 }),
  ];
  const rows = adTable(outcomes, [{ adId: "900000000000001", adName: "Test Ad One", spend: 6000 }, { adId: "900000000000007", adName: "Test Ad Seven", spend: 10 }]);
  for (const k of ["leads", "booked", "held", "clients", "revenue"] as const) {
    assert.equal(rows.reduce((s, r) => s + r[k], 0), outcomes.reduce((s, o) => s + o[k], 0), k);
  }
});

// ── The verdict line ────────────────────────────────────────────────────────

test("an ad is judged on its own window's outcomes: held calls once its past calls are marked", () => {
  const ad = { adId: "900000000000001", adName: "Test Ad One", spend: 6000, impressions: 10000, linkClicks: 150, frequency: 1.4 };
  const marked = judgeAd(ad, [outcome("Test Ad One", { leads: 12, booked: 5, held: 3, pastCalls: 5, markedCalls: 5 })]);
  assert.equal(marked.leads, 12);
  assert.equal(marked.booked, 5);
  assert.equal(marked.held, 3);
  assert.equal(marked.ctr, 1.5);
  assert.equal(marked.costPerLead, 500);
  assert.equal(marked.costPerBooking, 1200);
  assert.equal(marked.costPerHeld, 2000);
  assert.deepEqual(marked.verdict, { label: "SCALE", why: "held calls at ₹2,000 each. Raise budget 20 to 30%.", judgedOn: "held_calls" });
});

test("the same ad with its calls unmarked is judged on bookings, and says so", () => {
  const ad = { adId: "900000000000001", adName: "Test Ad One", spend: 6000, impressions: 10000, linkClicks: 150, frequency: 1.4 };
  const unmarked = judgeAd(ad, [outcome("Test Ad One", { leads: 12, booked: 5, held: 1, pastCalls: 5, markedCalls: 1 })]);
  assert.equal(unmarked.verdict.label, "SCALE");
  assert.equal(unmarked.verdict.judgedOn, "bookings_unmarked");
  assert.ok(unmarked.verdict.why.endsWith(`(${JUDGED_ON_BOOKINGS})`));
});

test("an ad no row names has no leads, bookings or held calls, and no cost per any of them", () => {
  const j = judgeAd({ adId: "900000000000008", adName: "Test Ad Eight", spend: HELD_CALL_BAR + 1000 }, [outcome("", { leads: 40, booked: 20, held: 9, pastCalls: 20, markedCalls: 20 })]);
  assert.deepEqual([j.leads, j.booked, j.held, j.ctr], [0, 0, 0, 0]);
  assert.deepEqual([j.costPerLead, j.costPerBooking, j.costPerHeld], [null, null, null]);
  // No past call of its own: bookings judge it, and nothing is asked of him.
  assert.deepEqual(j.verdict, { label: "KILL", why: `Rs${HELD_CALL_BAR + 1000} spent, zero bookings`, judgedOn: "bookings" });
});

// ── Source: one reader, one window, one verdict ─────────────────────────────

test("SOURCE: the spend route reads no sheet and counts nothing", () => {
  const route = code(src("app/api/admin/creative-outcomes/route.ts"));
  assert.doesNotMatch(route, /getSheetsClient|googleapis|spreadsheets|indexOf\(|lastIndexOf\(|Showed|Booking Status|isWonRow/);
  assert.match(route, /checkAdminKey\(req\)/);
  assert.match(route, /const days = adWindowDays\(req\.nextUrl\.searchParams\.get\("days"\)\);/);
  assert.match(route, /readAdsCache\(/);
  assert.match(route, /days === 14 \? cache\?\.ads \?\? \[\] : cache\?\.ads90 \?\? \[\]/, "14 days of spend for 14, 90 for 90");
  assert.doesNotMatch(route, /windsor/i, "no live spend call on a page request");
});

test("SOURCE: what each ad brought is built once, by lib/metrics, for the same windows as the spend", () => {
  const metricsRoute = code(src("app/api/admin/metrics/route.ts"));
  assert.match(metricsRoute, /const byAd = outcomesByAd\(data, AD_WINDOW_DAYS\.map\(\(d\) => windowFor\(d, now\)\), now\);/);
  assert.match(metricsRoute, /adOutcomes: Object\.fromEntries\(byAd\.map\(\(rows, i\) => \[String\(AD_WINDOW_DAYS\[i\]\), rows\]\)\)/);
  // The ad is the rightmost "UTM Content" column, the rule every writer uses.
  const source = code(src("lib/metrics-source.ts"));
  assert.match(source, /const col = \(name: string\) => hdr\.lastIndexOf\(name\);/);
  assert.match(source, /adId: col\("UTM Content"\),/);
  // Held calls come from the Calls sheet's record, never from a Leads column.
  const metrics = code(src("lib/metrics.ts"));
  const fn = metrics.slice(metrics.indexOf("export function outcomesByAd("));
  assert.match(fn.slice(0, fn.indexOf("\n}\n")), /call\?\.attended === true/);
  assert.doesNotMatch(metrics, /Showed/);
});

test("SOURCE: the two screens print lib/ad-outcomes and decide nothing themselves", () => {
  const table = code(src("app/admin/CreativeOutcomes.tsx"));
  assert.match(table, /adTable\(brought, ads\)/);
  assert.match(table, /const DAYS: AdWindowDays = 90;/);
  assert.match(table, /`\/api\/admin\/creative-outcomes\?days=\$\{DAYS\}`/);
  assert.match(table, /outcomes\?\.\[String\(DAYS\)\]/, "outcomes and spend cover the same days");

  const analytics = code(src("app/admin/AnalyticsDashboard.tsx"));
  assert.match(analytics, /import \{ judgeAd, namesAd \} from "@\/lib\/ad-outcomes";/);
  assert.match(analytics, /judgeAd\(a, adOutcomes14\)/);
  assert.match(analytics, /metrics\.data\?\.adOutcomes\?\.\["14"\]/, "the 14-day feed is judged on 14 days of outcomes");
  // The numbers an ad is judged against live in lib/ad-verdict and nowhere else.
  assert.doesNotMatch(analytics, /cpb <= 1200|spend > 1500|spend < 500|"SCALE"|"KILL"/);
  assert.doesNotMatch(analytics, /raise budget|zero bookings|too early to judge/i);
});
