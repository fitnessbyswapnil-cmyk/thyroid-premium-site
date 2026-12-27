import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DECIDES_ALONE,
  DECIDES_WITH_FAMILY,
  MIN_MARKED_CALLS,
  NUMBERS_WINDOWS,
  UNKNOWN,
  ageBandOf,
  byBandFor,
  decidesOf,
  numbersOf,
  professionByRowOf,
  professionOf,
  sinceChangeOf,
  spendFor,
  weeklyFitOf,
  type WindowNumbers,
  type WomenCounts,
} from "./numbers.ts";
import { journeysOf } from "./journey.ts";
import { NO_AD_LABEL } from "./ad-outcomes.ts";
import { BAND_CUTOFFS, type LeadAnswers } from "./lead-score-100.ts";
import { summarize, windowFor, type BookingRecord, type CallRecord, type Dataset, type LeadRecord, type MessageEvent } from "./metrics.ts";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

// 12-Dec-2026 10:00 IST.
const NOW = Date.parse("2026-12-12T04:30:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (t: number) => new Date(t).toISOString();

let rowNo = 1;
const lead = (o: Partial<LeadRecord> & { phone: string; name: string }): LeadRecord => ({
  row: ++rowNo,
  createdAt: iso(NOW - 2 * DAY),
  email: "",
  paid: false,
  paidAmount: null,
  paidAt: "",
  closedAmt: null,
  closedAt: "",
  programmeValue: null,
  programmeCollected: null,
  ...o,
});
const booking = (o: Partial<BookingRecord> & { uid: string; phone: string; name: string }): BookingRecord => ({
  createdAt: iso(NOW - 2 * DAY),
  startAt: iso(NOW - DAY),
  cancelled: false,
  email: "",
  ...o,
});
const call = (bookingUid: string, attended: boolean, at: number): CallRecord => ({ bookingUid, occurredAt: iso(at), attended, scorecard: null });
const msg = (phone: string, at: number, dir: "in" | "out"): MessageEvent => ({ phone, at: iso(at), dir, manual: true, mediaType: "" });

/*
 * Made-up women, all on 99999 000xx:
 *  01 Lead One    7d: quiz 3d ago (ad_a), booked, wrote in, joined, paid ₹30,000 12h ago
 *  02 Lead Two    7d: quiz 5d ago (ad_b), booked, wrote in, did not join
 *  03 Lead Three  7d: quiz 6d ago (ad_a), booked, wrote only BEFORE booking, call tomorrow
 *  04 Lead Four   7d: quiz 2d ago, no ad, nothing more
 *  05 Lead Five   30d: quiz 20d ago (ad_b), booked, joined, sale marked ₹25,000 10d ago
 *  07 Lead Seven  quiz 40d ago, no ad, paid ₹15,000 5d ago
 *  Test Owner     the owner's test identity: paid, and in no figure
 */
const A = lead({
  name: "Lead One", phone: "9999900001", createdAt: iso(NOW - 3 * DAY), adId: "ad_a",
  paid: true, paidAmount: 30000, paidAt: iso(NOW - 12 * HOUR),
  answers: { age: "36 to 40", city: "Pune", decision: "Yes, I decide on my own" },
});
const B = lead({
  name: "Lead Two", phone: "9999900002", createdAt: iso(NOW - 5 * DAY), adId: "ad_b",
  answers: { age: "41 to 50", city: "Mumbai", decision: "No, I need to discuss it with my spouse or family" },
});
const C = lead({ name: "Lead Three", phone: "9999900003", createdAt: iso(NOW - 6 * DAY), adId: "ad_a" });
const D = lead({ name: "Lead Four", phone: "9999900004", createdAt: iso(NOW - 2 * DAY) });
const E = lead({
  name: "Lead Five", phone: "9999900005", createdAt: iso(NOW - 20 * DAY), adId: "ad_b",
  closedAmt: 25000, programmeValue: 25000, closedAt: iso(NOW - 10 * DAY),
  answers: { age: "52", city: "PUNE" },
});
const G = lead({ name: "Lead Seven", phone: "9999900007", createdAt: iso(NOW - 40 * DAY), paid: true, paidAmount: 15000, paidAt: iso(NOW - 5 * DAY) });
const OWNER = lead({
  name: "Test Owner", phone: "9999900009", email: "owner@example.com", createdAt: iso(NOW - 3 * DAY), adId: "ad_a",
  paid: true, paidAmount: 30000, paidAt: iso(NOW - 3 * DAY),
});

const data: Dataset = {
  leads: [A, B, C, D, E, G, OWNER],
  bookings: [
    booking({ uid: "bk-a", name: "Lead One", phone: "9999900001", createdAt: iso(NOW - 2 * DAY), startAt: iso(NOW - DAY) }),
    booking({ uid: "bk-b", name: "Lead Two", phone: "9999900002", createdAt: iso(NOW - 4 * DAY), startAt: iso(NOW - 3 * DAY) }),
    booking({ uid: "bk-c", name: "Lead Three", phone: "9999900003", createdAt: iso(NOW - 5 * DAY), startAt: iso(NOW + DAY) }),
    booking({ uid: "bk-e", name: "Lead Five", phone: "9999900005", createdAt: iso(NOW - 18 * DAY), startAt: iso(NOW - 15 * DAY) }),
    booking({ uid: "bk-o", name: "Test Owner", phone: "9999900009", email: "owner@example.com", createdAt: iso(NOW - 3 * DAY) }),
  ],
  calls: [call("bk-a", true, NOW - DAY), call("bk-b", false, NOW - 3 * DAY), call("bk-e", true, NOW - 15 * DAY)],
  messages: [
    msg("9999900001", NOW - 1.5 * DAY, "in"),
    msg("9999900002", NOW - 3.5 * DAY, "in"),
    msg("9999900003", NOW - 5.5 * DAY, "in"),
    msg("9999900003", NOW - 4 * DAY, "out"),
  ],
};

const professions = new Map<number, string>([
  [A.row, "Homemaker"],
  [E.row, "Teacher / educator"],
]);

const daily = [
  { date: "2026-11-20", spend: 1000 },
  { date: "2026-12-04", spend: 100 },
  { date: "2026-12-05", spend: 200 },
  { date: "2026-12-11", spend: 300 },
];

const build = (d: typeof daily | null = daily) =>
  numbersOf({ data, journeys: journeysOf(data, { now: NOW }), now: NOW, daily: d, professionOfRow: (r) => professions.get(r) ?? "" });

const [w7, w30] = build();

test("two windows, 7 and 30 days, in that order", () => {
  assert.deepEqual(NUMBERS_WINDOWS, [7, 30]);
  assert.deepEqual(build().map((w) => w.days), [7, 30]);
});

test("funnel: Leads → Booked → Confirmed → Showed → Paid, each step at most the one before", () => {
  assert.deepEqual(w7.funnel, { leads: 4, booked: 3, confirmed: 2, showed: 1, paid: 1 });
  assert.deepEqual(w30.funnel, { leads: 5, booked: 4, confirmed: 3, showed: 2, paid: 2 });
  for (const w of [w7, w30]) {
    const f = w.funnel;
    assert.ok(f.leads >= f.booked && f.booked >= f.confirmed && f.confirmed >= f.showed && f.showed >= f.paid, JSON.stringify(f));
  }
});

test("a message before booking does not confirm her; one after does", () => {
  // Lead Three wrote in only before she booked: booked, not confirmed.
  const later = { ...data, messages: [...(data.messages ?? []), msg("9999900003", NOW - HOUR, "in")] };
  const [x7] = numbersOf({ data: later, journeys: journeysOf(later, { now: NOW }), now: NOW, daily, professionOfRow: () => "" });
  assert.equal(x7.funnel.confirmed, w7.funnel.confirmed + 1);
});

test("booked calls, clients and revenue are lib/metrics summarize, unchanged", () => {
  for (const w of [w7, w30]) {
    const s = summarize(data, windowFor(w.days, NOW), NOW);
    assert.equal(w.bookedCalls, s.booked);
    assert.equal(w.clients, s.won);
    assert.equal(w.revenue, s.revenue);
    assert.equal(w.whoPays.clients, s.won, "who pays covers exactly the clients counted");
  }
  assert.deepEqual([w7.bookedCalls, w7.clients, w7.revenue], [3, 2, 45000]);
  assert.deepEqual([w30.bookedCalls, w30.clients, w30.revenue], [4, 3, 70000]);
});

test("costs: the window's cached spend over booked calls and over clients, rounded", () => {
  assert.equal(w7.spend, 500);
  assert.equal(w7.costPerBookedCall, 167);
  assert.equal(w7.costPerClient, 250);
  assert.equal(w30.spend, 1600);
  assert.equal(w30.costPerBookedCall, 400);
  assert.equal(w30.costPerClient, 533);
});

test("no cached spend is no figure, never ₹0", () => {
  const [n7] = build(null);
  assert.equal(n7.spend, null);
  assert.equal(n7.costPerBookedCall, null);
  assert.equal(n7.costPerClient, null);
  assert.equal(spendFor([{ date: "2026-11-01", spend: 50 }], 7, NOW), null, "only older days cached");
  assert.equal(spendFor([], 7, NOW), null);
});

test("creatives: clients first; the best is the named ad that brought clients", () => {
  const pick = (w: WindowNumbers) => w.creatives.map((c) => [c.creative, c.clients, c.revenue]);
  assert.deepEqual(pick(w7), [
    ["ad_a", 1, 30000],
    [NO_AD_LABEL, 1, 15000],
    ["ad_b", 0, 0],
  ]);
  assert.equal(w7.bestCreative, "ad_a");
  assert.equal(w30.creatives[0].creative, "ad_a");
  assert.equal(w30.creatives.find((c) => c.creative === "ad_b")?.clients, 1);
});

test("who pays, 7 days: her own answers, Unknown for a question never asked", () => {
  const wp = w7.whoPays;
  assert.deepEqual(wp.city, [{ label: "Pune", clients: 1 }, { label: UNKNOWN, clients: 1 }]);
  assert.deepEqual(wp.ageBand, [{ label: "36 to 40", clients: 1 }, { label: UNKNOWN, clients: 1 }]);
  assert.deepEqual(wp.profession, [{ label: "Homemaker", clients: 1 }, { label: UNKNOWN, clients: 1 }]);
  assert.deepEqual(wp.decides, [{ label: DECIDES_ALONE, clients: 1 }, { label: UNKNOWN, clients: 1 }]);
  // Lead One: 3 days to 12 hours ago = 2 whole days. Lead Seven: 40 days to 5 days ago = 35.
  assert.deepEqual(wp.daysToPay, [2, 35]);
  assert.equal(wp.medianDaysToPay, 19);
});

test("who pays, 30 days: cities grouped whatever their case, a bare age put in its band", () => {
  const wp = w30.whoPays;
  assert.deepEqual(wp.city, [{ label: "Pune", clients: 2 }, { label: UNKNOWN, clients: 1 }]);
  assert.deepEqual(wp.ageBand, [
    { label: "36 to 40", clients: 1 },
    { label: "Over 50", clients: 1 },
    { label: UNKNOWN, clients: 1 },
  ]);
  assert.deepEqual(wp.profession.map((b) => b.label), ["Homemaker", "Teacher / educator", UNKNOWN]);
  assert.deepEqual(wp.decides, [{ label: DECIDES_ALONE, clients: 1 }, { label: UNKNOWN, clients: 2 }]);
  assert.deepEqual(wp.daysToPay, [2, 10, 35]);
  assert.equal(wp.medianDaysToPay, 10);
});

// ── By band ─────────────────────────────────────────────────────────────────

// Scores with the booking's 5 points: 85, 69 and 21.
const HOT: LeadAnswers = { budget: "₹30,000 to ₹50,000", timing: "This week", decision: "Yes, I decide on my own" };
const WARM: LeadAnswers = { budget: "₹30,000 to ₹50,000", timing: "In a month or two", decision: "Yes, I decide on my own" };
const COOL: LeadAnswers = { budget: "Not right now", timing: "Just exploring", decision: "Yes, I decide on my own" };

type Woman = { answers?: LeadAnswers; bookedAgo?: number | null; cancelled?: boolean; attended?: boolean; paid?: boolean; price?: number };

/** Made-up women, one booking each unless bookedAgo is null, read back as journeys. */
const womenOf = (list: Woman[]) => {
  const phone = (i: number) => `99999000${String(i + 10).padStart(2, "0")}`;
  const ago = (o: Woman) => (o.bookedAgo ?? 3) * DAY;
  return journeysOf(
    {
      leads: list.map((o, i) =>
        lead({
          name: `Band Lead ${i}`, phone: phone(i), createdAt: iso(NOW - ago(o) - HOUR), answers: o.answers,
          ...(o.paid ? { paid: true, paidAmount: 30000, paidAt: iso(NOW - DAY) } : {}),
        }),
      ),
      bookings: list.flatMap((o, i) =>
        o.bookedAgo === null
          ? []
          : [booking({ uid: `band-${i}`, name: `Band Lead ${i}`, phone: phone(i), createdAt: iso(NOW - ago(o)), startAt: iso(NOW - 2 * DAY), cancelled: !!o.cancelled })],
      ),
      calls: list.flatMap((o, i) =>
        o.attended === undefined ? [] : [{ ...call(`band-${i}`, o.attended, NOW - 2 * DAY), ...(o.price ? { pricePitched: o.price } : {}) }],
      ),
      messages: [],
    },
    { now: NOW },
  );
};
const week = windowFor(7, NOW);
const bandRows = (list: Woman[]) => byBandFor(womenOf(list), week).rows.map((r) => [r.band, r.booked, r.showed, r.paid]);

test("by band: four rows, always Hot, Warm, Cool, No score", () => {
  const empty = [["Hot", 0, 0, 0], ["Warm", 0, 0, 0], ["Cool", 0, 0, 0], ["No score", 0, 0, 0]];
  assert.deepEqual(bandRows([]), empty);
  assert.deepEqual(bandRows([{ answers: HOT, bookedAgo: 8 }]), empty, "booked before the window");
});

test("by band: booked, came and paid are counted in her own band", () => {
  assert.deepEqual(
    bandRows([
      { answers: HOT, attended: true, paid: true },
      { answers: HOT, attended: true },
      { answers: HOT, attended: false },
      { answers: WARM, attended: true },
      { answers: COOL },
      { attended: true },
      { answers: { city: "Pune" } },
    ]),
    [["Hot", 3, 2, 1], ["Warm", 1, 1, 0], ["Cool", 1, 0, 0], ["No score", 2, 1, 0]],
  );
});

test("by band: a payment without a booking is not a booking; a cancelled booking is one", () => {
  assert.deepEqual(bandRows([{ answers: HOT, bookedAgo: null, paid: true }, { answers: HOT, cancelled: true }])[0], ["Hot", 1, 0, 0]);
});

test("by band: she paid and her call was never marked: came, so paid is never more than came", () => {
  assert.deepEqual(bandRows([{ answers: HOT, paid: true }, { answers: HOT }])[0], ["Hot", 2, 1, 1]);
});

test("by band: a shared decision with no partner on the call is not Hot", () => {
  const shared: LeadAnswers = {
    budget: "₹30,000 to ₹50,000", timing: "This week", tried: "More than ₹25,000",
    decision: "No, I need to discuss it with my spouse or family",
  };
  const rows = bandRows([{ answers: { ...shared, partner: "No" } }, { answers: shared }, { answers: { ...shared, partner: "Yes" } }]);
  assert.deepEqual(rows.map((r) => r[1]), [1, 2, 0, 0], "only the one whose partner is joining");
});

test("by band: fixed cutoffs under 20 scores, set from the bookings at 20", () => {
  const list: Woman[] = [
    ...Array.from({ length: 6 }, () => ({ answers: WARM })),
    ...Array.from({ length: 13 }, () => ({ answers: COOL })),
    { bookedAgo: 3 }, // no answers: no score, not in the sample
  ];
  const under = byBandFor(womenOf(list), week);
  assert.deepEqual(under.cutoffs, { ...BAND_CUTOFFS, from: 19, fixed: true });
  assert.deepEqual(under.rows.map((r) => r.booked), [0, 6, 13, 1]);

  const at = byBandFor(womenOf([...list, { answers: WARM }]), week);
  assert.equal(at.cutoffs.from, 20);
  assert.equal(at.cutoffs.fixed, false);
  assert.ok(at.cutoffs.hot < BAND_CUTOFFS.hot && at.cutoffs.warm <= at.cutoffs.hot, JSON.stringify(at.cutoffs));
  assert.equal(at.rows[0].booked, 7, "the same scores now lead the list");
});

test("by band: both windows carry it, and its women are the booked calls (one booking each here)", () => {
  for (const w of [w7, w30]) {
    const sum = (k: "booked" | "showed" | "paid") => w.byBand.rows.reduce((n, r) => n + r[k], 0);
    assert.equal(sum("booked"), w.bookedCalls);
    assert.equal(sum("showed"), w.funnel.showed);
    assert.equal(sum("paid"), w.funnel.paid);
  }
});

// ── Ideal clients, by week ──────────────────────────────────────────────────

const FITS: LeadAnswers = { budget: "Yes, in one payment", timing: "This month", decision: "Yes, I decide on my own" };
const fitOf = (rows: (Partial<LeadRecord> & { phone: string; name: string })[]) =>
  weeklyFitOf(journeysOf({ leads: rows.map(lead), bookings: [], calls: [], messages: [] }, { now: NOW }), NOW);
const quiz = (n: number, createdAt: number, answers?: LeadAnswers, over: Partial<LeadRecord> = {}) => ({
  name: `Fit Lead ${n}`, phone: `99999007${String(n).padStart(2, "0")}`, createdAt: iso(createdAt), answers, ...over,
});

test("ideal clients: the last 7 days and the 7 before, each woman in her own week", () => {
  assert.deepEqual(
    fitOf([
      quiz(1, NOW - DAY, FITS),
      quiz(2, NOW - 2 * DAY, { ...FITS, city: "Somewhere else" }),
      quiz(3, NOW - 3 * DAY, { ...FITS, budget: "Not right now" }),
      quiz(4, NOW - 9 * DAY, FITS),
      quiz(5, NOW - 10 * DAY, { ...FITS, timing: "Just exploring for now" }),
      quiz(6, NOW - 20 * DAY, FITS),
    ]),
    { last7: { finished: 3, ideal: 2 }, before7: { finished: 2, ideal: 1 } },
  );
  assert.deepEqual(fitOf([]), { last7: { finished: 0, ideal: 0 }, before7: { finished: 0, ideal: 0 } });
});

test("ideal clients: her partner's answer is read", () => {
  const shared: LeadAnswers = { ...FITS, budget: "Yes, after I discuss it at home", decision: "No, I need to discuss it with my spouse or family" };
  assert.deepEqual(fitOf([quiz(1, NOW - DAY, { ...shared, partner: "yes" }), quiz(2, NOW - DAY, { ...shared, partner: "no" })]).last7, { finished: 2, ideal: 1 });
});

test("ideal clients: test identities are in neither figure", () => {
  assert.deepEqual(
    fitOf([
      quiz(1, NOW - DAY, FITS),
      quiz(2, NOW - DAY, FITS, { name: "Test Owner" }),
      quiz(3, NOW - DAY, FITS, { email: "someone@example.com" }),
      quiz(4, NOW - DAY, FITS, { phone: "9999999999" }),
      quiz(5, NOW - 9 * DAY, FITS, { email: "anything@swapnilumbarkarfitness.in" }),
    ]),
    { last7: { finished: 1, ideal: 1 }, before7: { finished: 0, ideal: 0 } },
  );
});

test("ideal clients: one woman on two rows counts once, in the week of her first finished quiz, by her newest answers", () => {
  // The same phone twice this week.
  assert.deepEqual(fitOf([quiz(1, NOW - 3 * DAY, FITS), quiz(1, NOW - DAY, FITS)]).last7, { finished: 1, ideal: 1 });
  // Two phones, one email: still one woman.
  const email = "one.woman@mail.invalid";
  assert.deepEqual(fitOf([quiz(1, NOW - 3 * DAY, FITS, { email }), quiz(2, NOW - DAY, FITS, { email })]).last7, { finished: 1, ideal: 1 });
  // The quiz last week and again this week: last week's figure only.
  assert.deepEqual(fitOf([quiz(1, NOW - 9 * DAY, { ...FITS, budget: "Not right now" }), quiz(1, NOW - DAY, FITS)]), {
    last7: { finished: 0, ideal: 0 },
    before7: { finished: 1, ideal: 1 },
  });
  // A row without a quiz is not her first quiz.
  assert.deepEqual(fitOf([quiz(1, NOW - 9 * DAY), quiz(1, NOW - DAY, FITS)]).last7, { finished: 1, ideal: 1 });
});

test("ideal clients: the edges of the two weeks, with no gap and no overlap", () => {
  const at = (t: number) => {
    const f = fitOf([quiz(1, t, FITS)]);
    return [f.last7.finished, f.before7.finished];
  };
  assert.deepEqual(at(NOW), [1, 0], "this moment");
  assert.deepEqual(at(NOW + HOUR), [0, 0], "not yet");
  assert.deepEqual(at(NOW - 7 * DAY), [1, 0], "exactly 7 days ago");
  assert.deepEqual(at(NOW - 7 * DAY - 1), [0, 1], "a moment earlier");
  assert.deepEqual(at(NOW - 14 * DAY), [0, 1], "exactly 14 days ago");
  assert.deepEqual(at(NOW - 14 * DAY - 1), [0, 0], "a moment earlier");
});

test("ideal clients: no answers is not a finished quiz; answers the rule does not know are never ideal", () => {
  assert.deepEqual(
    fitOf([
      quiz(1, NOW - DAY),
      quiz(2, NOW - DAY, {}),
      quiz(3, NOW - DAY, { city: "Pune", diagnosis: "Hypothyroid" }),
      quiz(4, NOW - DAY, FITS, { createdAt: "not a date" }),
    ]).last7,
    { finished: 0, ideal: 0 },
  );
  assert.deepEqual(
    fitOf([
      quiz(5, NOW - DAY, { budget: "#REF!", timing: "This week", decision: "Yes, I decide on my own" }),
      quiz(6, NOW - DAY, { age: "36 to 40", city: "Pune", goal: "Lose weight" }),
    ]).last7,
    { finished: 2, ideal: 0 },
  );
});

// ── One group of women, each counted once ───────────────────────────────────

const NOT_FIT: LeadAnswers = { ...FITS, budget: "Not right now" };
/** One call: when it starts (days ago, below 0 is ahead), and what was recorded. */
type Slot = { ago: number; joined?: boolean; cancelled?: boolean };
type Guest = { ago: number; answers?: LeadAnswers; calls?: Slot[]; wrote?: boolean; amount?: number; sale?: number; over?: Partial<LeadRecord> };

/** Made-up women on 90000000xx. Each booked one hour after her first row. */
const guests = (list: Guest[]): Dataset => {
  const phone = (i: number) => `90000000${String(i).padStart(2, "0")}`;
  const slots = list.flatMap((g, i) => (g.calls ?? []).map((c, k) => ({ g, i, c, uid: `g${i}-${k}` })));
  return {
    leads: list.map((g, i) =>
      lead({
        name: `Guest ${i}`, phone: phone(i), createdAt: iso(NOW - g.ago * DAY), answers: g.answers,
        ...(g.amount ? { paid: true, paidAmount: g.amount, paidAt: iso(NOW - HOUR) } : {}),
        ...(g.sale ? { closedAmt: g.sale, programmeValue: g.sale, closedAt: iso(NOW - HOUR) } : {}),
        ...g.over,
      }),
    ),
    bookings: slots.map(({ g, i, c, uid }) =>
      booking({ uid, name: `Guest ${i}`, phone: phone(i), createdAt: iso(NOW - g.ago * DAY + HOUR), startAt: iso(NOW - c.ago * DAY), cancelled: !!c.cancelled }),
    ),
    calls: slots.flatMap(({ c, uid }) => (c.joined === undefined ? [] : [call(uid, c.joined, NOW - c.ago * DAY)])),
    messages: list.flatMap((g, i) => (g.wrote ? [msg(phone(i), NOW - g.ago * DAY + 2 * HOUR, "in")] : [])),
  };
};
const windowsOf = (list: Guest[], d: typeof daily | null = daily) => {
  const g = guests(list);
  return numbersOf({ data: g, journeys: journeysOf(g, { now: NOW }), now: NOW, daily: d, professionOfRow: () => "" });
};
const NOBODY: WomenCounts = { women: 0, finished: 0, fit: 0, booked: 0, confirmed: 0, came: 0, unmarked: 0, paid: 0, fitBooked: 0, fitConfirmed: 0, fitCame: 0, fitPaid: 0, markedCalls: 0 };

const GROUP: Guest[] = [
  { ago: 6, answers: FITS, calls: [{ ago: 2, joined: true }], wrote: true, amount: 30000 }, // fit, came, paid
  { ago: 6, answers: FITS, calls: [{ ago: 2, joined: true }] }, // fit, came
  { ago: 6, answers: FITS, calls: [{ ago: 2, joined: false }], wrote: true }, // fit, did not join
  { ago: 6, answers: FITS, calls: [{ ago: 2 }] }, // fit, call over, nobody marked it
  { ago: 6, answers: NOT_FIT, calls: [{ ago: 2, joined: true }] }, // not fit, still booked and came
  { ago: 6, answers: NOT_FIT }, // finished only
  { ago: 6 }, // no quiz on her row
  { ago: 6, answers: FITS }, // fit, never booked
  { ago: 20, answers: FITS, calls: [{ ago: 15, joined: true }] }, // the 30-day window only
];

test("counts: finished, fit and how far each got, every woman once", () => {
  const [g7, g30] = windowsOf(GROUP);
  assert.deepEqual(g7.counts, {
    women: 8, finished: 7, fit: 5, booked: 5, confirmed: 4, came: 3, unmarked: 1, paid: 1,
    fitBooked: 4, fitConfirmed: 3, fitCame: 2, fitPaid: 1, markedCalls: 4,
  });
  assert.deepEqual([g30.counts.finished, g30.counts.fit, g30.counts.came, g30.counts.fitCame, g30.counts.markedCalls], [8, 6, 4, 3, 5]);
  assert.deepEqual(windowsOf([])[0].counts, NOBODY);
});

test("counts agree with the funnel, on every fixture and in both windows", () => {
  for (const [name, ws] of [["the tab's women", build()], ["the group", windowsOf(GROUP)]] as const) {
    for (const w of ws) {
      const { counts: c, funnel: f } = w;
      assert.deepEqual([c.booked, c.confirmed, c.came, c.paid], [f.booked, f.confirmed, f.showed, f.paid], `${name}, ${w.days} days`);
      assert.ok(c.fit <= c.finished && c.finished <= f.leads, JSON.stringify(c));
      assert.ok(c.fitPaid <= c.fitCame && c.fitCame <= c.fitConfirmed && c.fitConfirmed <= c.fitBooked && c.fitBooked <= c.fit, JSON.stringify(c));
      assert.ok(c.came + c.unmarked <= c.booked, "a woman who came is never also unmarked");
    }
  }
});

test("counts: one woman on two rows is one woman; a test identity is nobody", () => {
  const twice = guests([{ ago: 3, answers: FITS, calls: [{ ago: 1, joined: true }] }, { ago: 1, answers: FITS, over: { phone: "9000000000" } }]);
  const [x] = numbersOf({ data: twice, journeys: journeysOf(twice, { now: NOW }), now: NOW, daily, professionOfRow: () => "" });
  assert.deepEqual([x.funnel.leads, x.counts.finished, x.counts.fit, x.counts.fitCame], [1, 1, 1, 1]);
  assert.deepEqual(windowsOf([{ ago: 3, answers: FITS, over: { name: "Test Owner" } }])[0].counts, NOBODY);
});

test("unmarked: her call is over and nobody recorded it, and she has no call ahead", () => {
  const unmarked = (calls: Slot[], more: Partial<Guest> = {}) => {
    const { counts } = windowsOf([{ ago: 6, answers: FITS, calls, ...more }])[0];
    return [counts.booked, counts.unmarked, counts.came];
  };
  assert.deepEqual(unmarked([{ ago: 2 }]), [1, 1, 0]);
  assert.deepEqual(unmarked([{ ago: 3 }, { ago: 2 }]), [1, 1, 0], "two such calls are one woman");
  assert.deepEqual(unmarked([{ ago: 2, joined: false }]), [1, 0, 0], "recorded as not joined: known");
  assert.deepEqual(unmarked([{ ago: 2, cancelled: true }]), [1, 0, 0], "a cancelled call has no outcome to record");
  assert.deepEqual(unmarked([{ ago: 2 }, { ago: -1 }]), [1, 0, 0], "she booked again and that call is ahead");
  assert.deepEqual(unmarked([{ ago: 2 }, { ago: -1, cancelled: true }]), [1, 1, 0], "the one ahead was cancelled");
  assert.deepEqual(unmarked([{ ago: 1 / 24 }]), [1, 0, 0], "her call may still be running");
  assert.deepEqual(unmarked([{ ago: 3, joined: true }, { ago: 2 }]), [1, 0, 1], "she came to one of them");
  assert.deepEqual(unmarked([{ ago: 2 }], { amount: 30000 }), [1, 0, 1], "a programme payment proves the call");
});

test("one marked call never turns the unmarked ones into no-shows", () => {
  const { counts } = windowsOf([
    { ago: 6, answers: FITS, calls: [{ ago: 5, joined: true }] },
    { ago: 6, answers: FITS, calls: [{ ago: 3 }] },
    { ago: 6, answers: FITS, calls: [{ ago: 2 }] },
    { ago: 6, answers: FITS, calls: [{ ago: 1, joined: true }] },
  ])[0];
  assert.deepEqual([counts.came, counts.unmarked, counts.markedCalls], [2, 2, 2]);
});

test("₹299 or less is never a client, as a payment or as a marked sale", () => {
  const came = { ago: 6, answers: FITS, calls: [{ ago: 2, joined: true }] };
  for (const small of [1, 299]) {
    const [x] = windowsOf([{ ...came, amount: small }, { ...came, sale: small }]);
    assert.deepEqual([x.counts.paid, x.counts.fitPaid, x.funnel.paid, x.clients, x.revenue, x.whoPays.clients], [0, 0, 0, 0, 0, 0], `₹${small}`);
    assert.equal(x.byBand.rows.reduce((n, r) => n + r.paid, 0), 0);
    assert.equal(x.creatives.reduce((n, c) => n + c.clients, 0), 0);
    assert.equal(x.counts.came, 2);
  }
  const [y] = windowsOf([{ ...came, amount: 15000 }, { ...came, sale: 5000 }]);
  assert.deepEqual([y.counts.paid, y.clients], [2, 2], "one payment of ₹15,000, and a sale he marked");
});

test("ad spend per fit woman who came: only with spend, enough marked calls and one who came", () => {
  const many = (joined: number, missed: number, answers = FITS): Guest[] =>
    Array.from({ length: joined + missed }, (_, i) => ({ ago: 6, answers, calls: [{ ago: 2, joined: i < joined }] }));
  const cost = (list: Guest[], d: typeof daily | null = daily) => windowsOf(list, d)[0].costPerFitCame;
  assert.equal(MIN_MARKED_CALLS, 10);
  assert.equal(cost(many(3, 7)), 167, "₹500 over 3 women, rounded");
  assert.equal(cost(many(3, 6)), null, "9 marked calls");
  assert.equal(cost([...many(3, 6), { ago: 6, answers: FITS, calls: [{ ago: 2 }] }]), null, "an unmarked call is not a marked one");
  assert.equal(cost(many(0, 10)), null, "nobody came");
  assert.equal(cost(many(10, 0, NOT_FIT)), null, "nobody fit came");
  assert.equal(cost(many(3, 7), null), null, "no spend cached");
});

// ── Since the date he set ───────────────────────────────────────────────────

const since = (list: Guest[], date: string, d: typeof daily | null = daily, now = NOW) => {
  const g = guests(list);
  return sinceChangeOf({ data: g, journeys: journeysOf(g, { now }), now, daily: d, date });
};
/** Days before NOW of an instant. */
const agoOf = (at: string) => (NOW - Date.parse(at)) / DAY;

test("since the change: from 00:00 IST that day, beside the same number of women just before it", () => {
  const came = (ago: number, answers: LeadAnswers, joined: boolean): Guest => ({ ago, answers, calls: [{ ago: 0.5, joined }] });
  const r = since(
    [
      { ago: agoOf("2026-12-10T00:00:00+05:30"), answers: FITS }, // the first moment of the day
      came(1, FITS, true),
      came(agoOf("2026-12-09T23:59:59+05:30"), NOT_FIT, true), // one second before it
      came(4, FITS, false),
      came(9, FITS, true), // older than the two just before
      { ago: 30, answers: FITS },
    ],
    "2026-12-10",
  );
  assert.equal(r.date, "2026-12-10");
  assert.deepEqual(r.counts, { ...NOBODY, women: 2, finished: 2, fit: 2, booked: 1, confirmed: 1, came: 1, fitBooked: 1, fitConfirmed: 1, fitCame: 1, markedCalls: 1 });
  assert.deepEqual(r.before, { ...NOBODY, women: 2, finished: 2, fit: 1, booked: 2, confirmed: 1, came: 1, fitBooked: 1, markedCalls: 2 });
});

test("since the change: fewer women before it are all taken; nobody since is nobody before", () => {
  const three = [{ ago: 1, answers: FITS }, { ago: 1, answers: FITS }, { ago: 5, answers: FITS }];
  const r = since(three, "2026-12-10");
  assert.deepEqual([r.counts.finished, r.before.finished], [2, 1]);
  const none = since([{ ago: 5, answers: FITS }], "2026-12-12");
  assert.deepEqual([none.counts, none.before], [NOBODY, NOBODY]);
});

test("since the change: spend from that day to today, and the first cached day when the cache starts later", () => {
  const spend = (date: string, d: typeof daily | null = daily, now = NOW) => {
    const r = since([], date, d, now);
    return [r.spend, r.spendFrom];
  };
  assert.deepEqual(spend("2026-12-05"), [500, null]);
  assert.deepEqual(spend("2026-12-06"), [300, null], "no row for that very day, but the cache goes further back");
  assert.deepEqual(spend("2026-11-20"), [1600, null]);
  assert.deepEqual(spend("2026-11-01"), [1600, "2026-11-20"], "the days before it are not in the figure");
  assert.deepEqual(spend("2026-12-12"), [null, null], "nothing cached for today yet");
  assert.deepEqual(spend("2026-12-05", []), [null, null]);
  assert.deepEqual(spend("2026-12-05", null), [null, null]);
  // 01:00 IST on the 12th is still the 11th in UTC.
  const today = [...daily, { date: "2026-12-12", spend: 40 }];
  assert.deepEqual(spend("2026-12-12", today, Date.parse("2026-12-11T19:30:00Z")), [40, null]);
});

test("since the change: the cost follows the same three conditions", () => {
  const ten = Array.from({ length: 10 }, (_, i): Guest => ({ ago: 6, answers: FITS, calls: [{ ago: 2, joined: i < 4 }] }));
  assert.equal(since(ten, "2026-12-05").costPerFitCame, 125);
  assert.equal(since(ten.slice(1), "2026-12-05").costPerFitCame, null);
  assert.equal(since(ten, "2026-12-05", null).costPerFitCame, null);
});

test("the owner's test identity is in no figure", () => {
  const all = JSON.stringify(build());
  assert.doesNotMatch(all, /Test Owner|9999900009|owner@example\.com/);
  assert.equal(w7.funnel.leads, 4);
});

test("answers as the quiz words them", () => {
  assert.equal(ageBandOf("Under 30"), "Under 30");
  assert.equal(ageBandOf("over 50"), "Over 50");
  assert.equal(ageBandOf("29"), "Under 30");
  assert.equal(ageBandOf("35"), "30 to 35");
  assert.equal(ageBandOf("40"), "36 to 40");
  assert.equal(ageBandOf("50"), "41 to 50");
  assert.equal(ageBandOf(""), UNKNOWN);
  assert.equal(ageBandOf("forty"), UNKNOWN);
  assert.equal(decidesOf("Yes, I decide on my own"), DECIDES_ALONE);
  assert.equal(decidesOf("No, I need to discuss it with my spouse or family"), DECIDES_WITH_FAMILY);
  assert.equal(decidesOf("maybe"), UNKNOWN);
  assert.equal(decidesOf(undefined), UNKNOWN);
});

test("profession: its own column first, else the Work part of Weight Struggles", () => {
  assert.equal(professionOf("Business owner / entrepreneur", "Report: Yes | Work: Homemaker"), "Business owner / entrepreneur");
  assert.equal(professionOf("", "Report: Yes | Work: Corporate / IT professional | Pattern score: 60/100 (4/7)"), "Corporate / IT professional");
  assert.equal(professionOf("", "Report: Yes | Work: — | Pattern score: 60/100 (4/7)"), "");
  assert.equal(professionOf(undefined, "Tired all day"), "");
  // Columns found by header name, wherever they sit; rows[0] is sheet row 2.
  const map = professionByRowOf({
    index: { Profession: 7, "Weight Struggles": 3 },
    rows: [
      Object.assign([], { 3: "Report: No | Work: Homemaker | Pattern score: 40/100 (3/7)" }),
      Object.assign([], { 7: "Doctor / healthcare" }),
      [],
    ],
  });
  assert.deepEqual([...map], [[2, "Homemaker"], [3, "Doctor / healthcare"]]);
  assert.equal(professionByRowOf({ index: { Profession: -1, "Weight Struggles": -1 }, rows: [["x"]] }).size, 0);
});

// ── The route ───────────────────────────────────────────────────────────────

const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("/api/admin/numbers: owner key, the one metrics source, nothing sent; POST saves only his change date", () => {
  const src = code("app/api/admin/numbers/route.ts");
  assert.match(src, /if \(!checkAdminKey\(req\)\) return NextResponse\.json\(\{ error: "unauthorized" \}, \{ status: 401 \}\)/);
  assert.match(src, /export async function GET\(/);
  assert.doesNotMatch(src, /export async function (PUT|PATCH|DELETE)\b/);
  const [get, post] = src.split("export async function POST(");
  assert.doesNotMatch(get, /saveChangeDate\(/, "GET writes nothing");
  assert.match(post, /if \(!checkAdminKey\(req\)\) return reply\(401, /);
  assert.deepEqual(post.match(/\b(save|set|write|record|mark)[A-Z]\w*\(/g), ["saveChangeDate("], "the one write");
  assert.match(src, /loadJourneys\(/);
  assert.match(src, /numbersOf\(/);
  assert.match(src, /readLeadsColumns\(/, "profession read by header name, not a fixed range");
  assert.match(src, /weeklyFit: weeklyFitOf\(journeys, now\)/, "counted from the journeys already loaded");
  assert.equal(src.split("readLeadsColumns({").length - 1, 1, "no sheet read of its own");
  assert.doesNotMatch(src, /15000|15_000|paidAmount|closedAmt/, "no second revenue rule");
  assert.doesNotMatch(src, /server-tracking|sendCAPIEvent|sendWhatsApp|writeHealthHeartbeats|values\.update|values\.append/);
  const admin = read("lib/admin-key.ts");
  assert.doesNotMatch(admin, /\/api\/admin\/numbers/, "the Duet key does not open it");
});

test("lib/numbers defines no business number of its own", () => {
  const src = code("lib/numbers.ts");
  assert.doesNotMatch(src, /15000|15_000|PROGRAMME_MIN_AMOUNT|closedAmt|paidAmount|isTestIdentity/);
  assert.match(src, /summarize\(/);
  assert.match(src, /funnelOf\(/);
  assert.match(src, /outcomesByAd\(/);
  assert.match(src, /paymentsOf\(/);
});
