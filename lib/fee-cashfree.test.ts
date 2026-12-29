/**
 * lib/fee-cashfree.ts: the two things the call fee asks Cashfree, with a fake
 * Cashfree. No network.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { CALL_FEE } from "../app/lib/pricing.ts";
import { createFeeOrder, readFeeOrder } from "./fee-cashfree.ts";

const LEAD = "dq_1766900000000_aaaaaa";
const ORDER = `fee_${LEAD}_1766900000000`;
type Reply = { status?: number; body?: unknown } | Error;
function fake(replies: Record<string, Reply>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = replies[new URL(url).pathname];
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r?.body ?? {}), { status: r ? (r.status ?? 200) : 404 });
  }) as unknown as typeof fetch;
  return { calls, deps: { fetchImpl, appId: "app", secret: "secret" } };
}
const at = `/pg/orders/${ORDER}`;

test("the order is for the call fee, returns to the www site and carries her lead id", async () => {
  const f = fake({ "/pg/orders": { body: { payment_session_id: "sess_1", order_id: ORDER } } });
  const r = await createFeeOrder({ orderId: ORDER, leadId: LEAD, name: "Test Woman", phone: "9000000001", email: "" }, f.deps);
  assert.deepEqual(r, { ok: true, sessionId: "sess_1" });
  const body = JSON.parse(String(f.calls[0].init.body));
  assert.equal(body.order_amount, CALL_FEE);
  assert.equal(body.order_currency, "INR");
  assert.equal(body.order_id, ORDER);
  assert.equal(body.order_meta.return_url, `https://www.swapnilumbarkarfitness.in/session-booked?leadId=${LEAD}&order_id=${ORDER}`);
  assert.equal(body.order_meta.notify_url, "https://www.swapnilumbarkarfitness.in/api/cashfree-webhook");
  assert.match(body.customer_details.customer_id, /^[A-Za-z0-9]{3,50}$/);
  assert.match(body.customer_details.customer_email, /@/);
  assert.equal(body.order_tags, undefined, "no ad id or answer is given to Cashfree");
});

test("a refusal, an odd answer or no answer is a failure, never a session", async () => {
  for (const r of [{ status: 500 }, { body: {} }, new Error("down")]) {
    const f = fake({ "/pg/orders": r });
    assert.deepEqual(await createFeeOrder({ orderId: ORDER, leadId: LEAD, name: "", phone: "9000000001", email: "" }, f.deps), { ok: false });
  }
  assert.deepEqual(await createFeeOrder({ orderId: ORDER, leadId: LEAD, name: "", phone: "9000000001", email: "" }, { appId: "", secret: "" }), { ok: false });
});

test("only PAID is paid, and the amount comes with it", async () => {
  const f = fake({ [at]: { body: { order_id: ORDER, order_status: "PAID", order_amount: 199 } } });
  assert.deepEqual(await readFeeOrder(ORDER, f.deps), { status: "paid", amount: 199 });
  assert.equal(f.calls.length, 1);
});

test("a payment under way is pending; tried and failed, dropped or never tried is not paid", async () => {
  const active = { body: { order_id: ORDER, order_status: "ACTIVE", order_amount: 199 } };
  const payments = (...s: string[]) => ({ body: s.map((payment_status) => ({ payment_status })) });
  const ask = async (p: Reply) => (await readFeeOrder(ORDER, fake({ [at]: active, [`${at}/payments`]: p }).deps)).status;
  assert.equal(await ask(payments("PENDING")), "pending");
  assert.equal(await ask(payments("FAILED", "PENDING")), "pending");
  assert.equal(await ask(payments("SUCCESS")), "pending", "the order itself is not PAID yet: ask again");
  for (const s of ["FAILED", "USER_DROPPED", "NOT_ATTEMPTED", "CANCELLED", "VOID"]) assert.equal(await ask(payments(s)), "not_paid", s);
  assert.equal(await ask(payments()), "not_paid");
  assert.equal(await ask({ status: 500 }), "unknown", "an open order whose payments cannot be read is not called unpaid");
});

test("a closed or unknown order is not paid; no answer is unknown", async () => {
  const one = async (r: Reply | null) => (await readFeeOrder(ORDER, fake(r ? { [at]: r } : {}).deps)).status;
  assert.equal(await one({ body: { order_id: ORDER, order_status: "EXPIRED" } }), "not_paid");
  assert.equal(await one({ body: { order_id: ORDER, order_status: "TERMINATED" } }), "not_paid");
  assert.equal(await one(null), "not_paid");
  assert.equal(await one({ status: 500 }), "unknown");
  assert.equal(await one(new Error("down")), "unknown");
  assert.equal((await readFeeOrder(ORDER, { appId: "", secret: "" })).status, "unknown");
  assert.equal((await readFeeOrder("CFPay_fat-loss-5900_x", fake({}).deps)).status, "not_paid", "only a call-fee order is ever asked about");
});
