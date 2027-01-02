/**
 * lib/fee-state.ts: what the page shows her, and whether an order may be made.
 * Real SQLite, fake Cashfree, fake sheet. Fake women only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { CALL_FEE } from "../app/lib/pricing.ts";
import { DAY_MS, FEE_VALID_MS, HOUR_MS, MINUTE_MS } from "./call-fee.ts";
import { actOnFee, bookFee, cancelFee, feePhoneKey, readFees, recordOrder, settlePaid, waiveFee } from "./call-fee-store.ts";
import type { FeeOrderAnswer } from "./fee-cashfree.ts";
import { FEE_LEAD_COLUMNS } from "./fee-lead.ts";
import { feeState, startOrder, type FeeStateDeps } from "./fee-state.ts";
import { brokenDb, testDb } from "./test-support/d1.ts";
import { gatesOn } from "./test-support/gates-on.ts";

const NOW = Date.parse("2026-12-30T06:00:00Z");
const LEAD = "dq_1766900000000_aaaaaa";
const OTHER = "dq_1766900000001_bbbbbb";
const PHONE = "9000000001";
const order = (n = 0, lead = LEAD) => `fee_${lead}_${NOW + n}`;
const index = Object.fromEntries(FEE_LEAD_COLUMNS.map((n, i) => [n, i]));
type Cells = Partial<Record<(typeof FEE_LEAD_COLUMNS)[number], string>>;
const HER: Cells = {
  Timestamp: "2026-12-29T06:00:00.000Z", "Lead ID": LEAD, Name: "Test Woman", Phone: PHONE,
  Diagnosis: "Yes, hypothyroid and on medication", Timing: "Right away", Budget: "₹20,000 to ₹30,000", "Gate Outcome": "eligible",
};
const sheet = (...rows: Cells[]) => async () => ({ index, rows: rows.map((r) => FEE_LEAD_COLUMNS.map((n) => r[n] ?? "")) });

async function world(over: Partial<FeeStateDeps> & { answers?: Record<string, FeeOrderAnswer> } = {}) {
  const t = await testDb();
  const asked: string[] = [];
  const made: string[] = [];
  const alerts: string[] = [];
  const deps: FeeStateDeps = {
    db: async () => t.db,
    readSheet: sheet(HER),
    readOrder: async (id) => { asked.push(id); return over.answers?.[id] ?? { status: "not_paid" }; },
    createOrder: async (o) => { made.push(o.orderId); return { ok: true, sessionId: `sess_${made.length}` }; },
    alert: (why) => { alerts.push(why); },
    now: () => NOW,
    ...over,
  };
  return { t, deps, asked, made, alerts };
}
const her = async () => ({ leadId: LEAD, phoneKey: await feePhoneKey(PHONE) });
const PAID: FeeOrderAnswer = { status: "paid", amount: CALL_FEE };

test("a woman with no fee is asked to pay; the page learns her first name and nothing else about her", async () => {
  const w = await world();
  assert.deepEqual(await feeState({ leadId: LEAD }, w.deps), { state: "pay", firstName: "Test", askThyroid: false, why: null });
});

test("back from Cashfree and paid: the calendar opens, the fee is written once", async () => {
  const w = await world({ answers: { [order()]: PAID } });
  assert.equal((await feeState({ leadId: LEAD, orderId: order() }, w.deps)).state, "open");
  assert.equal((await feeState({ leadId: LEAD, orderId: order() }, w.deps)).state, "open");
  assert.equal(w.asked.length, 1, "the second look needs no Cashfree");
  assert.equal((await readFees(w.t.db, await her())).length, 1);
});

test("back in another browser with only the order id in the address", async () => {
  const w = await world({ answers: { [order()]: PAID } });
  const s = await feeState({ orderId: order() }, w.deps);
  assert.deepEqual([s.state, s.leadId], ["open", LEAD]);
});

test("an order that is unpaid, another woman's, for another amount or of another kind opens nothing", async () => {
  const w = await world({ answers: { [order(0, OTHER)]: PAID, [order(1)]: { status: "paid", amount: 1 }, [`prog_${LEAD}_${NOW}`]: PAID } });
  assert.equal((await feeState({ leadId: LEAD, orderId: order(2) }, w.deps)).state, "not_paid");
  assert.equal((await feeState({ leadId: LEAD, orderId: order(0, OTHER) }, w.deps)).state, "pay");
  assert.notEqual((await feeState({ leadId: LEAD, orderId: order(1) }, w.deps)).state, "open");
  assert.equal((await feeState({ leadId: LEAD, orderId: `prog_${LEAD}_${NOW}` }, w.deps)).state, "pay");
  assert.equal(w.asked.includes(`prog_${LEAD}_${NOW}`), false);
});

test("a payment on its way is being checked, with or without its order id, and no second order is made", async () => {
  const w = await world({ answers: { [order()]: { status: "pending" } } });
  await recordOrder(w.t.db, { orderId: order(), ...(await her()), amount: CALL_FEE, now: NOW, sessionId: "s" });
  assert.equal((await feeState({ leadId: LEAD, orderId: order() }, w.deps)).state, "checking");
  assert.equal((await feeState({ leadId: LEAD }, w.deps)).state, "checking");
  assert.equal((await startOrder({ leadId: LEAD }, w.deps)).state, "checking");
  assert.deepEqual(w.made, []);
});

test("pending for five minutes, then paid: one fee and the calendar", async () => {
  const answers: Record<string, FeeOrderAnswer> = { [order()]: { status: "pending" } };
  const w = await world({ answers });
  await recordOrder(w.t.db, { orderId: order(), ...(await her()), amount: CALL_FEE, now: NOW, sessionId: "s" });
  assert.equal((await feeState({ leadId: LEAD, orderId: order() }, w.deps)).state, "checking");
  answers[order()] = PAID;
  const later = { ...w.deps, now: () => NOW + 5 * MINUTE_MS };
  assert.equal((await feeState({ leadId: LEAD, orderId: order() }, later)).state, "open");
  assert.equal(await settlePaid(w.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW }), "already");
});

test("Cashfree does not answer about an order: she is told it is being checked, never to pay again", async () => {
  const w = await world({ answers: { [order()]: { status: "unknown" } } });
  assert.equal((await feeState({ leadId: LEAD, orderId: order() }, w.deps)).state, "checking");
});

test("the answer says that a fee of hers opens the books: a returned one too, an unpaid order not, and Cashfree is not asked for it", async () => {
  const w = await world();
  await recordOrder(w.t.db, { orderId: order(), ...(await her()), amount: CALL_FEE, now: NOW });
  const unpaid = await feeState({ leadId: LEAD }, w.deps);
  assert.deepEqual([unpaid.state, unpaid.books, w.asked.length], ["pay", undefined, 1]);

  await settlePaid(w.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW, phoneKey: (await her()).phoneKey });
  await actOnFee(w.t.db, { orderId: order(), action: "refunded", now: NOW });
  const back = await feeState({ leadId: LEAD }, w.deps);
  assert.deepEqual([back.state, back.books, w.asked.length], ["pay", true, 1]);

  // She took the quiz again on the same phone: the fee is found by it.
  const again = { ...w.deps, readSheet: sheet({ ...HER, "Lead ID": OTHER }) };
  assert.equal((await feeState({ leadId: OTHER }, again)).books, true);
  // Another woman holds no fee.
  const other = { ...w.deps, readSheet: sheet({ ...HER, "Lead ID": OTHER, Phone: "9000000002" }) };
  assert.equal((await feeState({ leadId: OTHER }, other)).books, undefined);
});

test("while she waits for her own payment the sheet is not read", async () => {
  let reads = 0;
  const answers: Record<string, FeeOrderAnswer> = { [order()]: { status: "pending" } };
  const w = await world({ answers, readSheet: async () => { reads++; return sheet(HER)(); } });
  await recordOrder(w.t.db, { orderId: order(), ...(await her()), amount: CALL_FEE, now: NOW, sessionId: "s" });
  for (let i = 0; i < 5; i++) assert.equal((await feeState({ leadId: LEAD, orderId: order() }, w.deps)).state, "checking");
  assert.deepEqual([reads, w.asked.length], [0, 5]);
  answers[order()] = PAID;
  assert.deepEqual(await feeState({ leadId: LEAD, orderId: order() }, w.deps), { state: "open", paid: true, firstName: "Test", books: true });
  assert.deepEqual([reads, w.asked.length], [1, 6], "one question to Cashfree each time");
});

test("neither the database nor Cashfree answers: she is not asked to pay, and he is told", async () => {
  const w = await world({ db: async () => brokenDb(), answers: { [order()]: { status: "unknown" } } });
  assert.equal((await feeState({ leadId: LEAD, orderId: order() }, w.deps)).state, "checking");
  assert.deepEqual(w.alerts, ["fee_db_unreadable"]);
});

test("with the gates off, every answer may pay", async () => {
  for (const cells of [{ Budget: "Not right now", "Gate Outcome": "nurture_money" }, { Timing: "Just exploring for now", "Gate Outcome": "nurture_timing" }, { Budget: "I'll decide on the call" }]) {
    const w = await world({ readSheet: sheet({ ...HER, ...cells }) });
    assert.equal((await startOrder({ leadId: LEAD }, w.deps)).state, "ready", JSON.stringify(cells));
    assert.equal(w.made.length, 1);
  }
});

test("the two filters hold on the server; 'In a month or two' may pay", gatesOn(async () => {
  for (const [cells, state] of [
    [{ Budget: "Not right now", "Gate Outcome": "nurture_money" }, "not_now"],
    [{ Timing: "Just exploring for now", "Gate Outcome": "nurture_timing" }, "not_now"],
    [{ Timing: "In a month or two", "Gate Outcome": "nurture_timing" }, "ready"],
  ] as const) {
    const w = await world({ readSheet: sheet({ ...HER, ...cells }) });
    assert.equal((await startOrder({ leadId: LEAD }, w.deps)).state, state, JSON.stringify(cells));
    assert.equal(w.made.length, state === "ready" ? 1 : 0);
  }
}));

test("a fee outranks the filters", async () => {
  const w = await world({ readSheet: sheet({ ...HER, Budget: "Not right now", "Gate Outcome": "nurture_money" }) });
  await settlePaid(w.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW, phoneKey: (await her()).phoneKey });
  assert.equal((await feeState({ leadId: LEAD }, w.deps)).state, "open");
});

test("a new quiz on the same phone finds the unused fee", async () => {
  const w = await world({ readSheet: sheet(HER, { ...HER, "Lead ID": OTHER, Budget: "Not right now" }) });
  await settlePaid(w.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW, phoneKey: (await her()).phoneKey });
  assert.equal((await feeState({ leadId: OTHER }, w.deps)).state, "open");
});

test("one order: made once, used again for 15 minutes, then a new one", async () => {
  const w = await world();
  const a = await startOrder({ leadId: LEAD }, w.deps);
  assert.deepEqual(a, { state: "ready", orderId: order(), sessionId: "sess_1" });
  assert.deepEqual(await startOrder({ leadId: LEAD }, { ...w.deps, now: () => NOW + 14 * MINUTE_MS }), a);
  const b = await startOrder({ leadId: LEAD }, { ...w.deps, now: () => NOW + 16 * MINUTE_MS });
  assert.equal(b.state === "ready" && b.orderId, order(16 * MINUTE_MS));
  assert.equal(w.made.length, 2);
});

test("with a fee already, no order is made", async () => {
  const w = await world();
  await waiveFee(w.t.db, { ...(await her()), now: NOW });
  assert.equal((await startOrder({ leadId: LEAD }, w.deps)).state, "open");
  assert.deepEqual(w.made, []);
});

test("the database cannot be read: Cashfree is asked, and if that fails too she waits a minute and he is told", async () => {
  const paid = await world({ db: async () => brokenDb(), answers: { [order()]: PAID } });
  // She has paid, and nobody can read whether her time is booked already: not the calendar.
  assert.equal((await feeState({ leadId: LEAD, orderId: order() }, paid.deps)).state, "booking");
  for (const db of [async () => brokenDb(), async () => null]) {
    const w = await world({ db });
    assert.equal((await feeState({ leadId: LEAD }, w.deps)).state, "try_again");
    assert.equal((await startOrder({ leadId: LEAD }, w.deps)).state, "try_again");
    assert.deepEqual(w.made, []);
    assert.ok(w.alerts.length > 0);
  }
  const wrong = await world({ db: async () => brokenDb(), answers: { [order()]: { status: "paid", amount: 1 } } });
  assert.equal((await feeState({ leadId: LEAD, orderId: order() }, wrong.deps)).state, "try_again");
});

test("the sheet cannot be read: a fee still opens the calendar, and nobody is asked to pay", async () => {
  const down = async () => { throw new Error("503"); };
  const w = await world({ readSheet: down });
  assert.equal((await startOrder({ leadId: LEAD }, w.deps)).state, "try_again");
  assert.ok(w.alerts.length > 0);
  await settlePaid(w.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW });
  assert.equal((await feeState({ leadId: LEAD }, w.deps)).state, "open");
});

test("Cashfree makes no order: try again, and he is told", async () => {
  const w = await world({ createOrder: async () => ({ ok: false }) });
  assert.equal((await startOrder({ leadId: LEAD }, w.deps)).state, "try_again");
  assert.equal(w.alerts.length, 1);
});

test("no lead id, a malformed one, and one with no quiz", async () => {
  const w = await world({ readSheet: sheet() });
  assert.equal((await feeState({}, w.deps)).state, "no_quiz");
  assert.equal((await feeState({ leadId: "a b" }, w.deps)).state, "no_quiz");
  assert.equal((await feeState({ leadId: LEAD }, w.deps)).state, "no_quiz");
  // Her quiz was sent a moment ago and is not on the sheet yet.
  assert.equal((await feeState({ leadId: `dq_${NOW - MINUTE_MS}_cccccc` }, w.deps)).state, "try_again");
  assert.deepEqual(w.alerts, []);
});

test("a call ahead: booked, on the fee or on a booking made before the fee", async () => {
  const w = await world();
  await settlePaid(w.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW });
  await bookFee(w.t.db, { uid: "bk_1", ...(await her()), startMs: NOW + DAY_MS, now: NOW });
  assert.equal((await feeState({ leadId: LEAD }, w.deps)).state, "booked");
  const old = await world({ readSheet: sheet({ ...HER, "Session Date": "2026-12-31", "Session Time": "11:00 AM", "Booking Status": "Confirmed" }) });
  assert.equal((await feeState({ leadId: LEAD }, old.deps)).state, "booked");
  assert.equal((await startOrder({ leadId: LEAD }, old.deps)).state, "booked");
});

test("the owner's own test call ahead does not stop his next test payment; a woman's does", async () => {
  const ahead = { ...HER, "Session Date": "31 Dec 2026 11:00 AM", "Session Time": "", "Booking Status": "Booked" };
  const his = await world({ readSheet: sheet({ ...ahead, Name: "Swapnil" }) });
  assert.equal((await feeState({ leadId: LEAD }, his.deps)).state, "pay");
  assert.equal((await startOrder({ leadId: LEAD }, his.deps)).state, "ready");
  assert.equal(his.made.length, 1);
  const hers = await world({ readSheet: sheet(ahead) });
  assert.equal((await startOrder({ leadId: LEAD }, hers.deps)).state, "booked");
  assert.deepEqual(hers.made, []);
});

test("the time she picked stands beside the pay button only, and a store that has none changes nothing", async () => {
  const slot = "2026-12-31T05:30:00.000Z";
  const w = await world({ pickedSlot: async () => slot });
  assert.equal((await feeState({ leadId: LEAD }, w.deps)).picked, slot);
  assert.equal((await feeState({ leadId: LEAD, orderId: order() }, w.deps)).picked, slot, "not paid");
  await settlePaid(w.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW });
  assert.equal("picked" in (await feeState({ leadId: LEAD }, w.deps)), false);
  const none = await world({ pickedSlot: async () => "" });
  assert.equal("picked" in (await feeState({ leadId: LEAD }, none.deps)), false);
});

test("after a missed call or a late cancel she is told why a new fee is needed", async () => {
  const w = await world();
  await settlePaid(w.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW });
  await bookFee(w.t.db, { uid: "bk_1", ...(await her()), startMs: NOW + HOUR_MS, now: NOW });
  const s = await feeState({ leadId: LEAD }, { ...w.deps, now: () => NOW + 3 * HOUR_MS });
  assert.deepEqual([s.state, s.state === "pay" && s.why], ["pay", "call_time"]);
  const c = await world();
  await settlePaid(c.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW });
  await bookFee(c.t.db, { uid: "bk_1", ...(await her()), startMs: NOW + HOUR_MS, now: NOW });
  await cancelFee(c.t.db, { uid: "bk_1", by: "her", now: NOW });
  const l = await feeState({ leadId: LEAD }, c.deps);
  assert.equal(l.state === "pay" && l.why, "late_cancel");
});

test("a second cancel is told as that, however early it was", async () => {
  const w = await world();
  await settlePaid(w.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW });
  for (const uid of ["bk_1", "bk_2"]) {
    await bookFee(w.t.db, { uid, ...(await her()), startMs: NOW + 3 * DAY_MS, now: NOW });
    await cancelFee(w.t.db, { uid, by: "her", now: NOW });
  }
  const s = await feeState({ leadId: LEAD }, w.deps);
  assert.equal(s.state === "pay" && s.why, "cancelled_again");
});

test("a call from before the fee is over: she is told why she is asked to pay now", async () => {
  const old = await world({ readSheet: sheet({ ...HER, "Session Date": "2026-12-28", "Session Time": "11:00 AM", "Booking Status": "Confirmed" }) });
  const s = await feeState({ leadId: LEAD }, old.deps);
  assert.equal(s.state === "pay" && s.why, "call_time");
});

test("an old order id in the address does not hide that her fee is used", async () => {
  const w = await world({ answers: { [order()]: PAID } });
  await settlePaid(w.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW });
  await bookFee(w.t.db, { uid: "bk_1", ...(await her()), startMs: NOW + HOUR_MS, now: NOW });
  assert.equal((await feeState({ leadId: LEAD, orderId: order() }, { ...w.deps, now: () => NOW + 3 * HOUR_MS })).state, "pay");
});

test("an unused fee older than 30 days waits for him; no second payment", async () => {
  const w = await world();
  await settlePaid(w.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW });
  const late = { ...w.deps, now: () => NOW + FEE_VALID_MS };
  assert.equal((await feeState({ leadId: LEAD }, late)).state, "expired");
  assert.equal((await startOrder({ leadId: LEAD }, late)).state, "expired");
});

test("she said no doctor told her of a thyroid problem: the page asks first", async () => {
  const w = await world({ readSheet: sheet({ ...HER, Diagnosis: "No" }) });
  const s = await feeState({ leadId: LEAD }, w.deps);
  assert.equal(s.state === "pay" && s.askThyroid, true);
});

// ── Is her time still free? Asked before an order ───────────────────────────

const SLOT = "2026-12-31T05:30:00.000Z";
const PICK = { leadId: LEAD, slot: SLOT, name: "", email: "test@example.test", phone: "", recordingOk: "", signals: {} };
/** A world in which `free` is what Cal.com's list says about a time, and every tie is written down. */
async function timed(free: boolean | null | "fails", over: Partial<FeeStateDeps> = {}) {
  const asked: string[] = [];
  const ties: { orderId: string; pick?: { name: string; phone: string } | null }[] = [];
  const forgotten: string[] = [];
  const w = await world({
    timeOpen: async (slot) => { asked.push(slot); if (free === "fails") throw new Error("down"); return free; },
    tiePick: async (_db, q) => { ties.push(q); return q.pick || q.slot ? "tied" : "none"; },
    forgetPick: async (_db, leadId) => { forgotten.push(leadId); },
    ...over,
  });
  return { ...w, times: asked, ties, forgotten };
}

test("her time was taken before she pays: no order is made, and an open one is not handed out again", async () => {
  const w = await timed(false);
  assert.deepEqual(await startOrder({ leadId: LEAD, pick: PICK }, w.deps), { state: "time_taken" });
  assert.deepEqual([w.made, w.ties, await readFees(w.t.db, await her())], [[], [], []]);
  await recordOrder(w.t.db, { orderId: order(), ...(await her()), amount: CALL_FEE, now: NOW, sessionId: "s" });
  assert.deepEqual(await startOrder({ leadId: LEAD, pick: PICK }, w.deps), { state: "time_taken" });
  assert.deepEqual([w.made, w.ties], [[], []]);
  // With no time on her screen nothing is asked, and she can pay.
  assert.equal((await startOrder({ leadId: LEAD }, w.deps)).state, "ready");
  assert.deepEqual(w.times, [SLOT, SLOT]);
});

test("her time is free, or nobody can read whether it is: the order is made, with the name and number of her row", async () => {
  for (const free of [true, null, "fails"] as const) {
    const w = await timed(free);
    assert.equal((await startOrder({ leadId: LEAD, pick: PICK }, w.deps)).state, "ready", String(free));
    assert.deepEqual([w.ties.length, w.ties[0].pick?.name, w.ties[0].pick?.phone], [1, "Test Woman", PHONE]);
  }
});

test("the time kept for her is checked too, and dropped once it is taken; one that is not hers is answered like a taken one", async () => {
  const taken = await timed(false, { pickedSlot: async () => SLOT });
  assert.equal((await startOrder({ leadId: LEAD, slot: SLOT }, taken.deps)).state, "time_taken");
  assert.deepEqual([taken.made, taken.forgotten], [[], [LEAD]]);
  const old = await timed(true, { pickedSlot: async () => "" });
  assert.equal((await startOrder({ leadId: LEAD, slot: SLOT }, old.deps)).state, "time_taken");
  assert.deepEqual([old.made, old.forgotten], [[], []]);
  for (const slot of ["soon", ""]) {
    const w = await timed(false, { pickedSlot: async () => "" });
    assert.equal((await startOrder({ leadId: LEAD, slot }, w.deps)).state, "ready", slot);
    assert.deepEqual(w.forgotten, []);
  }
});

test("a time that has passed gets no order, whatever Cal.com's list says", async () => {
  const late = () => Date.parse(SLOT);
  for (const ask of [{ slot: SLOT }, { pick: PICK }]) {
    const w = await timed(null);
    assert.equal((await startOrder({ leadId: LEAD, ...ask }, { ...w.deps, now: late })).state, "time_taken");
    assert.deepEqual(w.made, []);
  }
});

test("with a fee already open, or a payment on its way, the check changes nothing", async () => {
  const paid = await timed(false);
  await settlePaid(paid.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW });
  assert.equal((await startOrder({ leadId: LEAD, pick: PICK }, paid.deps)).state, "booking");
  const pending = await timed(false, { readOrder: async () => ({ status: "pending" }) });
  await recordOrder(pending.t.db, { orderId: order(), ...(await her()), amount: CALL_FEE, now: NOW, sessionId: "s" });
  assert.equal((await startOrder({ leadId: LEAD, pick: PICK }, pending.deps)).state, "checking");
});

test("the time is asked about beside the sheet, not after it", async () => {
  let askedFirst = false;
  const w = await timed(true);
  const readSheet = async () => { await new Promise((r) => setTimeout(r, 5)); askedFirst = w.times.length === 1; return sheet(HER)(); };
  assert.equal((await startOrder({ leadId: LEAD, pick: PICK }, { ...w.deps, readSheet })).state, "ready");
  assert.equal(askedFirst, true);
});

// ── The time picker: it books, and never pays ───────────────────────────────

test("bookOnly without an open fee: the state she is in, and no order, no Cashfree order, no alert", gatesOn(async () => {
  const fee = async (w: Awaited<ReturnType<typeof timed>>) =>
    settlePaid(w.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW, phoneKey: (await her()).phoneKey });
  const unpaid = async (w: Awaited<ReturnType<typeof timed>>) =>
    recordOrder(w.t.db, { orderId: order(), ...(await her()), amount: CALL_FEE, now: NOW, sessionId: "s" });
  const cases: [string, Partial<FeeStateDeps>, ((w: Awaited<ReturnType<typeof timed>>) => Promise<unknown>)?][] = [
    ["pay", {}],
    // An order still open is not handed out again either.
    ["pay", {}, unpaid],
    ["booked", {}, async (w) => { await fee(w); await bookFee(w.t.db, { uid: "bk_1", ...(await her()), startMs: NOW + DAY_MS, now: NOW }); }],
    ["expired", { now: () => NOW + FEE_VALID_MS }, fee],
    ["checking", { readOrder: async () => ({ status: "pending" }) }, unpaid],
    ["booking", { pickStanding: async () => ({ kind: "booking", slot: SLOT }) }, fee],
    ["not_now", { readSheet: sheet({ ...HER, Budget: "Not right now", "Gate Outcome": "nurture_money" }) }],
    ["no_quiz", { readSheet: sheet() }],
  ];
  for (const [state, over, before] of cases) {
    const w = await timed(true, over);
    await before?.(w);
    const fees = await readFees(w.t.db, await her());
    assert.equal((await startOrder({ leadId: LEAD, pick: PICK, bookOnly: true }, w.deps)).state, state);
    assert.deepEqual(await readFees(w.t.db, await her()), fees, `${state}: no order recorded`);
    assert.deepEqual([w.made, w.alerts], [[], []], state);
    // While a time of hers is being booked, the one she has now may take its place.
    assert.deepEqual(w.ties.map((t) => (t as { pick?: { slot: string } }).pick?.slot), state === "booking" ? [PICK.slot] : [], state);
  }
}));

test("bookOnly when nothing can be read: try again, with the alert that reading raises and no order", async () => {
  for (const over of [{ db: async () => brokenDb() }, { readSheet: async () => { throw new Error("503"); } }]) {
    const [w, page] = [await timed(true, over), await timed(true, over)];
    assert.equal((await startOrder({ leadId: LEAD, pick: PICK, bookOnly: true }, w.deps)).state, "try_again");
    await feeState({ leadId: LEAD }, page.deps);
    assert.deepEqual([w.made, w.ties, w.alerts], [[], [], page.alerts], "the alert the page's own question raises, and no other");
    assert.ok(!w.alerts.includes("fee_order_failed"));
  }
});

test("bookOnly with an open fee: the time is tied to it; a time that cannot be tied leaves her on open", async () => {
  const w = await timed(true);
  await settlePaid(w.t.db, { orderId: order(), amount: CALL_FEE, paidAt: NOW, now: NOW });
  assert.deepEqual(await startOrder({ leadId: LEAD, pick: PICK, bookOnly: true }, w.deps), { state: "booking", paid: true, firstName: "Test" });
  assert.deepEqual([w.ties.length, w.ties[0].orderId, w.ties[0].pick?.name, w.ties[0].pick?.phone], [1, order(), "Test Woman", PHONE]);
  const none = { ...w.deps, tiePick: async () => "none" as const };
  assert.equal((await startOrder({ leadId: LEAD, pick: null, slot: SLOT, bookOnly: true }, none)).state, "open");
  assert.equal((await startOrder({ leadId: LEAD, pick: null, bookOnly: true }, none)).state, "open");
  const fails = { ...w.deps, tiePick: async () => { throw new Error("down"); } };
  assert.equal((await startOrder({ leadId: LEAD, pick: PICK, bookOnly: true }, fails)).state, "try_again");
  assert.deepEqual([w.made, w.alerts], [[], []]);
});
