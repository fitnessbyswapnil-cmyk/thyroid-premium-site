/**
 * The call fee's timed job (lib/jobs/call-fee.ts), on the real tables in
 * SQLite. Cashfree, the booking check and WhatsApp are fakes. Every person is
 * made up.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CALL_FEE_RECEIVED_TEMPLATE,
  MAX_FEE_ORDERS_PER_RUN,
  MAX_FEE_STEPS_PER_RUN,
  runCallFeeJobs,
  type CallFeeDeps,
} from "./call-fee.ts";
import { stopListOf, type JobCtx } from "./types.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS, feeOrderId } from "../call-fee.ts";
import { bookFee, feePhoneKey, recordOrder, settlePaid } from "../call-fee-store.ts";
import type { FeeOrderAnswer } from "../fee-cashfree.ts";
import { defaultFlags } from "../automation-flags.ts";
import { unsurePicks } from "../call-pick.ts";
import type { SendOutcome } from "../reminder-plan.ts";
import type { D1Database } from "../ledger.ts";
import { brokenDb, testDb } from "../test-support/d1.ts";

/** 3 pm in India. */
const PAID = Date.parse("2026-12-29T09:30:00Z");
const NEXT_10AM = Date.parse("2026-12-30T04:30:00Z");
const HER = { leadId: "dq_1766900000000_aaaaaa", name: "Test Woman", phone: "9000000001" };
const OTHER = { leadId: "dq_1766900000000_bbbbbb", name: "Second Woman", phone: "9000000002" };
type Woman = typeof HER;

const leadsRow = (w: Woman) => ["2026-12-29T09:00:00Z", w.leadId, w.name, w.phone, ""];

async function setup(
  o: {
    flag?: boolean;
    rows?: string[][];
    stop?: string[] | null;
    messagesOff?: string[] | null;
    calBookings?: Map<string, number[]> | null;
    pollBookings?: unknown[] | null;
    send?: () => Promise<SendOutcome>;
    order?: (orderId: string) => FeeOrderAnswer;
    reconcile?: CallFeeDeps["reconcile"];
    settleUnsure?: CallFeeDeps["settleUnsure"];
    bookPicked?: CallFeeDeps["bookPicked"];
    db?: D1Database | null;
    budget?: number;
    dryRun?: boolean;
  } = {},
) {
  const t = await testDb();
  const sends: { phone: string; params: string[]; leadId: string }[] = [];
  const asked: string[] = [];
  const checked: { now: number; bookings: readonly unknown[] | null }[] = [];
  const set = { flag: o.flag ?? true, send: o.send, budget: o.budget ?? 8 };
  const deps: CallFeeDeps = {
    readFlags: async () => ({ ...defaultFlags(), fee_received_template_approved: set.flag }),
    readOrder: async (id) => {
      asked.push(id);
      return o.order ? o.order(id) : { status: "pending" };
    },
    reconcile: o.reconcile ?? (async (r) => { checked.push({ now: r.now, bookings: r.bookings }); return { decided: 0, sent: 0, failed: 0 }; }),
    settleUnsure: o.settleUnsure ?? (async () => "late"),
    bookPicked: o.bookPicked ?? (async () => "none"),
    send: async (phone, params, leadId) => {
      sends.push({ phone, params, leadId });
      return set.send ? set.send() : { sent: true, messageId: "wamid.T" };
    },
    isConfigError: (e) => /132001/.test(e ?? ""),
  };
  const at = (now: number): JobCtx => ({
    now,
    dryRun: o.dryRun ?? false,
    takeSend: () => set.budget-- > 0,
    db: async () => (o.db === undefined ? t.db : o.db),
    sheet: { header: [], rows: o.rows ?? [leadsRow(HER), leadsRow(OTHER)] },
    optedOut: o.stop === null ? async () => null : stopListOf(o.stop ?? []),
    messagesOff: o.messagesOff === null ? null : new Set(o.messagesOff ?? []),
    calBookings: o.calBookings === undefined ? new Map() : o.calBookings,
    pollBookings: o.pollBookings === undefined ? [] : o.pollBookings,
  });
  const run = (now: number) => runCallFeeJobs(at(now), deps);
  /** Her order, made and not paid. */
  const order = async (w: Woman, madeAt: number, phoneKey?: string) => {
    const orderId = feeOrderId(w.leadId, madeAt)!;
    await recordOrder(t.db, { orderId, leadId: w.leadId, phoneKey: phoneKey ?? (await feePhoneKey(w.phone)), amount: 199, now: madeAt, sessionId: "session_test" });
    return orderId;
  };
  /** Her fee, paid two minutes after the order. */
  const pay = async (w: Woman, paidAt = PAID) => {
    const orderId = await order(w, paidAt - 2 * MINUTE_MS);
    assert.equal(await settlePaid(t.db, { orderId, amount: 199, paidAt, now: paidAt }), "paid");
    return orderId;
  };
  const fee = () => t.rows("SELECT * FROM call_fees ORDER BY created_at")[0];
  return { ...t, sends, asked, checked, set, run, order, pay, fee };
}

// ── The message ──────────────────────────────────────────────────────────────

test("10 minutes after the payment, once: her first name, and her own link in the button", async () => {
  const s = await setup();
  await s.pay(HER);
  assert.equal((await s.run(PAID + 9 * MINUTE_MS)).sent, 0);
  const r = await s.run(PAID + 10 * MINUTE_MS);
  assert.deepEqual([r.job, r.sent, r.failed, r.error], ["call-fee", 1, 0, undefined]);
  assert.deepEqual(s.sends, [{ phone: "9000000001", params: ["Test"], leadId: HER.leadId }]);
  await s.run(PAID + 15 * MINUTE_MS);
  await s.run(PAID + 3 * HOUR_MS);
  assert.equal(s.sends.length, 1);
});

test("still no time the next morning at 10: one more, and never a third", async () => {
  const s = await setup();
  await s.pay(HER);
  await s.run(PAID + 10 * MINUTE_MS);
  await s.run(NEXT_10AM - 5 * MINUTE_MS);
  assert.equal(s.sends.length, 1);
  for (const at of [NEXT_10AM, NEXT_10AM + 5 * MINUTE_MS, NEXT_10AM + DAY_MS, NEXT_10AM + 2 * DAY_MS]) await s.run(at);
  assert.equal(s.sends.length, 2);
});

test("a time is picked: no message, before the first one and before the second", async () => {
  const book = async (s: Awaited<ReturnType<typeof setup>>, now: number) =>
    bookFee(s.db, { leadId: HER.leadId, phoneKey: await feePhoneKey(HER.phone), uid: "bk_test_1", startMs: PAID + 3 * DAY_MS, now });
  const first = await setup();
  await first.pay(HER);
  await book(first, PAID + 5 * MINUTE_MS);
  await first.run(PAID + 10 * MINUTE_MS);
  assert.equal(first.sends.length, 0);

  const second = await setup();
  await second.pay(HER);
  await second.run(PAID + 10 * MINUTE_MS);
  await book(second, PAID + HOUR_MS);
  await second.run(NEXT_10AM);
  assert.equal(second.sends.length, 1);
});

test("Cal.com shows a call of hers that has not reached the fee table: no message; Cal.com not readable: it waits", async () => {
  const booked = await setup({ calBookings: new Map([["9000000001", [PAID + DAY_MS]]]) });
  await booked.pay(HER);
  const r = await booked.run(PAID + 10 * MINUTE_MS);
  assert.deepEqual([r.sent, r.skipped.hasCall], [0, 1]);

  const past = await setup({ calBookings: new Map([["9000000001", [PAID - DAY_MS]]]) });
  await past.pay(HER);
  assert.equal((await past.run(PAID + 10 * MINUTE_MS)).sent, 1, "an old call of hers stops nothing");

  const dark = await setup({ calBookings: null });
  await dark.pay(HER);
  await dark.run(PAID + 10 * MINUTE_MS);
  assert.equal(dark.sends.length, 0);
  assert.equal(dark.fee().nudge1_at, null, "nothing is used up");
});

test("the switch is off: nothing goes and nothing is used up; once it is on, she gets it", async () => {
  const s = await setup({ flag: false });
  await s.pay(HER);
  await s.run(PAID + 10 * MINUTE_MS);
  assert.equal(s.sends.length, 0);
  assert.equal(s.fee().nudge1_at, null);
  s.set.flag = true;
  await s.run(PAID + 15 * MINUTE_MS);
  assert.equal(s.sends.length, 1);
});

test("she replied STOP, or is on the do-not-message list: nothing; either list unreadable: nothing to anybody", async () => {
  for (const why of ["optedOut", "messagesOff"]) {
    const s = await setup(why === "optedOut" ? { stop: [HER.phone] } : { messagesOff: [HER.phone] });
    await s.pay(HER);
    await s.pay(OTHER);
    const r = await s.run(PAID + 10 * MINUTE_MS);
    assert.deepEqual(s.sends.map((x) => x.phone), [OTHER.phone], why);
    assert.equal(r.skipped[why], 1);
  }
  for (const o of [{ stop: null }, { messagesOff: null }]) {
    const s = await setup(o);
    await s.pay(HER);
    assert.equal((await s.run(PAID + 10 * MINUTE_MS)).sent, 0);
    assert.equal(s.sends.length, 0);
    assert.equal(s.fee().nudge1_at, null);
  }
});

test("a send Meta refused is tried again; one with an unknown end is not", async () => {
  const s = await setup({ send: async () => ({ sent: false, error: "131026: Message undeliverable" }) });
  await s.pay(HER);
  const r = await s.run(PAID + 10 * MINUTE_MS);
  assert.deepEqual([r.sent, r.failed], [0, 1]);
  s.set.send = undefined;
  assert.equal((await s.run(PAID + 15 * MINUTE_MS)).sent, 1);
  assert.equal(s.sends.length, 2);

  const lost = await setup({ send: async () => { throw new Error("timeout"); } });
  await lost.pay(HER);
  await lost.run(PAID + 10 * MINUTE_MS);
  await lost.run(PAID + 15 * MINUTE_MS);
  assert.equal(lost.sends.length, 1, "it may have reached her");
});

test("the template cannot be sent: the job stops for this run and nobody loses her message", async () => {
  const s = await setup({ send: async () => ({ sent: false, error: "132001: Template name does not exist" }) });
  await s.pay(HER);
  await s.pay(OTHER);
  await s.run(PAID + 10 * MINUTE_MS);
  assert.equal(s.sends.length, 1);
  assert.deepEqual(s.rows("SELECT nudge1_at FROM call_fees").map((r) => r.nudge1_at), [null, null]);
});

test("her number: from the row with her lead id, else from a row with the same phone; not found: skipped", async () => {
  const phoneOnly = await setup({ rows: [leadsRow(OTHER), leadsRow({ ...HER, leadId: "dq_older_quiz", name: "Asha Test" })] });
  await phoneOnly.pay(HER);
  await phoneOnly.run(PAID + 10 * MINUTE_MS);
  assert.deepEqual(phoneOnly.sends, [{ phone: HER.phone, params: ["Asha"], leadId: HER.leadId }]);

  const unknown = await setup({ rows: [leadsRow(OTHER)] });
  await unknown.pay(HER);
  await unknown.pay(OTHER);
  const r = await unknown.run(PAID + 10 * MINUTE_MS);
  assert.deepEqual(unknown.sends.map((x) => x.phone), [OTHER.phone]);
  assert.equal(r.skipped.noNumber, 1);
});

// ── Payments that got stuck ──────────────────────────────────────────────────

test("a payment nobody told us about: one fee, counted from now, and one message", async () => {
  const s = await setup({ order: () => ({ status: "paid", amount: 199 }) });
  const orderId = await s.order(HER, PAID - 10 * MINUTE_MS);
  const r = await s.run(PAID);
  assert.deepEqual(s.asked, [orderId]);
  assert.deepEqual([s.fee().status, s.fee().paid_at], ["paid", PAID]);
  assert.equal(r.sent, 0, "her 10 minutes start now");
  for (const m of [5, 10, 15, 25, 60]) await s.run(PAID + m * MINUTE_MS);
  assert.equal(s.sends.length, 1);
  assert.equal(s.rows("SELECT * FROM call_fees").length, 1);
  assert.deepEqual(s.asked, [orderId], "a paid order is not asked about again");
});

test("a payment nobody told us about also books the time she picked; another amount books nothing", async () => {
  for (const amount of [199, 2]) {
    const booked: string[][] = [];
    const s = await setup({ order: () => ({ status: "paid", amount }), bookPicked: async (...a) => { booked.push(a); return "booked"; } });
    const orderId = await s.order(HER, PAID);
    await s.run(PAID + 10 * MINUTE_MS);
    await s.run(PAID + 40 * MINUTE_MS);
    assert.deepEqual(booked, amount === 199 ? [[HER.leadId, orderId]] : [], String(amount));
  }
});

test("an order with no phone key gets it from her row, so her next quiz finds the fee", async () => {
  const s = await setup({ order: () => ({ status: "paid", amount: 199 }) });
  await s.order(HER, PAID - 10 * MINUTE_MS, "");
  await s.run(PAID);
  assert.equal(s.fee().phone_key, await feePhoneKey(HER.phone));
});

test("not paid, pending or no answer from Cashfree: nothing changes, and it is asked again after 20 minutes", async () => {
  for (const status of ["pending", "not_paid", "unknown"] as const) {
    const s = await setup({ order: () => ({ status }) });
    await s.order(HER, PAID - 10 * MINUTE_MS);
    await s.run(PAID);
    await s.run(PAID + 5 * MINUTE_MS);
    assert.equal(s.asked.length, 1);
    await s.run(PAID + 21 * MINUTE_MS);
    assert.equal(s.asked.length, 2);
    assert.equal(s.fee().status, "created", status);
  }
});

test("a payment of another amount is not her fee, and the run says so", async () => {
  const s = await setup({ order: () => ({ status: "paid", amount: 1 }) });
  await s.order(HER, PAID - 10 * MINUTE_MS);
  const r = await s.run(PAID);
  assert.equal(s.fee().status, "created");
  assert.ok(r.items.some((i) => /amount/.test(i.action)));
});

test("a stuck payment is found with the message switch off too", async () => {
  const s = await setup({ flag: false, order: () => ({ status: "paid", amount: 199 }) });
  await s.order(HER, PAID - 10 * MINUTE_MS);
  await s.run(PAID);
  assert.equal(s.fee().status, "paid");
});

// ── The booking check ────────────────────────────────────────────────────────

test("the booking check gets the bookings the run has, before any message; null when Cal.com was not readable", async () => {
  const raw = [{ uid: "bk_test_1" }];
  const s = await setup({ pollBookings: raw });
  await s.run(PAID);
  assert.deepEqual(s.checked, [{ now: PAID, bookings: raw }]);

  const late = await setup({
    reconcile: async (r) => {
      await bookFee(r.db, { leadId: HER.leadId, phoneKey: await feePhoneKey(HER.phone), uid: "bk_test_1", startMs: PAID + DAY_MS, now: r.now });
      return { decided: 0, sent: 0, failed: 0 };
    },
  });
  await late.pay(HER);
  await late.run(PAID + 10 * MINUTE_MS);
  assert.equal(late.sends.length, 0, "the booking it found stops the message");

  const dark = await setup({ pollBookings: null });
  await dark.run(PAID);
  assert.deepEqual(dark.checked, [{ now: PAID, bookings: null }]);
});

test("one part that fails does not stop the others, and the run says what failed", async () => {
  const s = await setup({ reconcile: async () => { throw new Error("booking check broke"); } });
  await s.pay(HER);
  const r = await s.run(PAID + 10 * MINUTE_MS);
  assert.equal(r.sent, 1);
  assert.match(r.error ?? "", /booking check broke/);

  const cashfree = await setup({ order: () => { throw new Error("payments broke"); } });
  await cashfree.order(OTHER, PAID);
  await cashfree.pay(HER);
  const r2 = await cashfree.run(PAID + 10 * MINUTE_MS);
  assert.equal(r2.sent, 1);
  assert.match(r2.error ?? "", /payments broke/);
});

// ── Limits ───────────────────────────────────────────────────────────────────

test("no database, or one that fails: nothing is sent and the job does not throw", async () => {
  const none = await setup({ db: null });
  assert.equal((await none.run(PAID)).sent, 0);
  const broken = await setup({ db: brokenDb() });
  const r = await broken.run(PAID);
  assert.equal(r.sent, 0);
  assert.match(r.error ?? "", /D1 is down/);
  assert.equal(broken.asked.length + broken.sends.length, 0);
});

test("the first run writes down when the fee went live; later runs keep it", async () => {
  const s = await setup();
  await s.run(PAID);
  await s.run(PAID + HOUR_MS);
  assert.deepEqual(s.rows("SELECT value FROM settings WHERE key = 'call_fee_since'"), [{ value: String(PAID) }]);
});

test("a dry run names who would get it, by the last digits only, and changes nothing", async () => {
  const s = await setup({ dryRun: true, order: () => ({ status: "paid", amount: 199 }), pollBookings: [{ uid: "bk_test_1" }] });
  await s.pay(HER);
  await s.order(OTHER, PAID);
  const before = s.rows("SELECT * FROM call_fees ORDER BY order_id");
  const r = await s.run(PAID + 10 * MINUTE_MS);
  assert.ok(r.items.some((i) => i.who === "…0001" && i.action === `would send ${CALL_FEE_RECEIVED_TEMPLATE}`));
  assert.doesNotMatch(JSON.stringify(r), /9000000001|Test Woman|dq_/);
  assert.deepEqual(s.rows("SELECT * FROM call_fees ORDER BY order_id"), before);
  assert.deepEqual([s.sends.length, s.asked.length, s.checked.length], [0, 0, 0]);
  assert.throws(() => s.rows("SELECT * FROM settings"), /no such table/);
});

test("small numbers: a few orders and a few messages a run, each from the run's own budget; the rest go next time", async () => {
  const women = Array.from({ length: 6 }, (_, i) => ({ leadId: `dq_1766900000000_test0${i}`, name: "Test Woman", phone: `900000010${i}` }));
  const s = await setup({ rows: women.map(leadsRow), budget: 50 });
  for (const w of women) await s.pay(w);
  await s.run(PAID + 10 * MINUTE_MS);
  assert.equal(s.sends.length, MAX_FEE_STEPS_PER_RUN);
  assert.equal(50 - s.set.budget, MAX_FEE_STEPS_PER_RUN);
  await s.run(PAID + 15 * MINUTE_MS);
  assert.equal(new Set(s.sends.map((x) => x.phone)).size, women.length);

  const orders = await setup({ budget: 50 });
  for (const w of women) await orders.order(w, PAID - 10 * MINUTE_MS);
  await orders.run(PAID);
  assert.equal(orders.asked.length, MAX_FEE_ORDERS_PER_RUN);
  assert.equal(50 - orders.set.budget, MAX_FEE_ORDERS_PER_RUN);

  const spent = await setup({ budget: 0 });
  await spent.pay(HER);
  await spent.run(PAID + 10 * MINUTE_MS);
  assert.equal(spent.sends.length, 0);
  assert.equal(spent.fee().nudge1_at, null);
});

test("a run that counted a payment or decided a booking leaves the rest to the next poll", async () => {
  const paid = await setup({ order: () => ({ status: "paid", amount: 199 }), pollBookings: [{ uid: "bk_test_1" }] });
  await paid.pay(HER);
  await paid.order(OTHER, PAID);
  await paid.run(PAID + 10 * MINUTE_MS);
  assert.deepEqual([paid.asked.length, paid.checked.length, paid.sends.length], [1, 0, 0]);
  await paid.run(PAID + 15 * MINUTE_MS);
  assert.deepEqual([paid.checked.length, paid.sends.length], [1, 1]);

  const left = [1, 0];
  const booked = await setup({ reconcile: async () => ({ decided: left.shift()!, sent: 0, failed: 0 }) });
  await booked.pay(HER);
  await booked.run(PAID + 10 * MINUTE_MS);
  assert.equal(booked.sends.length, 0);
  await booked.run(PAID + 15 * MINUTE_MS);
  assert.equal(booked.sends.length, 1);
});

test("what a run asks of D1, without the booking check: eight statements when nothing is due, at most 22 when much is", async () => {
  let statements = 0;
  const t = await testDb();
  const counting = { ...t.db, prepare: (sql: string) => { statements++; return t.db.prepare(sql); } } as D1Database;
  const women = Array.from({ length: 6 }, (_, i) => ({ leadId: `dq_1766900000000_test0${i}`, name: "Test Woman", phone: `900000010${i}` }));
  const s = await setup({ db: counting, rows: women.map(leadsRow), budget: 50, order: () => ({ status: "paid", amount: 199 }) });
  for (const [i, w] of women.entries()) {
    const madeAt = PAID - 2 * MINUTE_MS;
    const orderId = feeOrderId(w.leadId, madeAt)!;
    await recordOrder(t.db, { orderId, leadId: w.leadId, phoneKey: await feePhoneKey(w.phone), amount: 199, now: madeAt, sessionId: "session_test" });
    if (i < 4) await settlePaid(t.db, { orderId, amount: 199, paidAt: PAID, now: PAID });
  }
  await s.run(PAID + 10 * MINUTE_MS);
  assert.deepEqual([s.asked.length, s.sends.length], [2, 0]);
  assert.ok(statements <= 22, `two payments counted: ${statements}`);

  statements = 0;
  await s.run(PAID + 15 * MINUTE_MS);
  assert.equal(s.sends.length, MAX_FEE_STEPS_PER_RUN);
  assert.ok(statements <= 22, `messages: ${statements}`);

  statements = 0;
  const idle = await setup({ db: counting });
  await idle.run(PAID - 10 * DAY_MS);
  assert.equal(statements, 8);
});

test("a booking nobody can confirm is looked for once a run, and she is not told meanwhile that she picked no time", async () => {
  const asked: string[] = [];
  let found: "late" | "booked" | "none" = "late";
  const s = await setup({ settleUnsure: async (_db, orderId) => { asked.push(orderId); return found; } });
  await s.pay(HER);
  await unsurePicks(s.db, PAID);
  const [{ order_id }] = s.rows("SELECT order_id FROM call_fees");
  s.sqlite.exec(`INSERT INTO call_picks (lead_id, order_id, slot, details, state, picked_at, asked_at, looked_at)
    VALUES ('${HER.leadId}', '${order_id}', '${new Date(PAID + DAY_MS).toISOString()}', '{}', 'asked', ${PAID}, ${PAID}, ${PAID})`);
  await s.run(PAID + 11 * MINUTE_MS);
  assert.deepEqual([asked, s.sends.length], [[order_id], 0]);
  found = "none";
  await s.run(PAID + 16 * MINUTE_MS);
  assert.deepEqual([asked.length, s.sends.length], [2, 1], "it was not made: she is asked to pick a time");
});
