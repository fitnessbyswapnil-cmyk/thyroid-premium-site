import { test } from "node:test";
import assert from "node:assert/strict";
import {
  lookupCashfreeRef,
  lookupCashfreeRefs,
  splitRefs,
  istDate,
  toUtcIso,
  isValidRef,
  MAX_REFS,
} from "./cashfree-lookup.ts";

// A fake fetch: answers from a path → [status, body] table and records every call.
type Route = [number, unknown];
function fakeFetch(routes: Record<string, Route>) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const path = url.replace("https://cf.test", "");
    const hit = routes[path];
    const [status, body] = hit ?? [404, { code: "not_found" }];
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { impl, calls };
}

const deps = (impl: typeof fetch) => ({ fetchImpl: impl, appId: "app-aaaa", secret: "sec-aaaa", base: "https://cf.test" });

const customer = { customer_name: "Test Client", customer_email: "a@example.com", customer_phone: "+919000000001" };

test("order paid: amount, payment time, IST date and customer come back", async () => {
  const ref = "CFPay_test_ab12_1700000000000";
  const { impl, calls } = fakeFetch({
    [`/pg/orders/${ref}`]: [200, { order_id: ref, order_amount: 20000, order_status: "PAID", customer_details: customer }],
    [`/pg/orders/${ref}/payments`]: [
      200,
      [
        { payment_status: "FAILED", payment_amount: 20000, payment_time: "2026-12-01T10:00:00+05:30" },
        { payment_status: "SUCCESS", payment_amount: 20000, payment_time: "2026-12-01T10:05:00+05:30" },
      ],
    ],
  });
  const r = await lookupCashfreeRef(ref, deps(impl));
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.found, {
    ref,
    kind: "order",
    amount: 20000,
    paidAt: "2026-12-01T04:35:00.000Z",
    date: "2026-12-01",
    status: "PAID",
    paid: true,
    name: "Test Client",
    email: "a@example.com",
    phone: "9000000001",
  });
  assert.equal(calls[0].headers["x-api-version"], "2023-08-01");
  assert.equal(calls[0].headers["x-client-id"], "app-aaaa");
  assert.equal(calls.length, 2);
});

test("order with two SUCCESS payments sums them and keeps the latest time", async () => {
  const ref = "thyroid_quiz_1_ab_1700000000000";
  const { impl } = fakeFetch({
    [`/pg/orders/${ref}`]: [200, { order_amount: 10000, order_status: "PAID", customer_details: customer }],
    [`/pg/orders/${ref}/payments`]: [
      200,
      [
        { payment_status: "SUCCESS", payment_amount: 10000.1, payment_time: "2026-12-03T09:00:00+05:30" },
        { payment_status: "SUCCESS", payment_amount: 9999.9, payment_time: "2026-12-02T09:00:00+05:30" },
      ],
    ],
  });
  const r = await lookupCashfreeRef(ref, deps(impl));
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.found.amount, 20000);
  assert.equal(r.found.date, "2026-12-03");
});

test("order 404 falls through to a paid payment link", async () => {
  const ref = "link_test_1";
  const { impl, calls } = fakeFetch({
    [`/pg/links/${ref}`]: [
      200,
      { link_id: ref, link_status: "PAID", link_amount: 15000, link_amount_paid: 15000, customer_details: { customer_phone: "9000000001" } },
    ],
    [`/pg/links/${ref}/orders`]: [
      200,
      [{ order_id: "CF_link_order_1", order_status: "PAID", customer_details: { customer_name: "Test Client", customer_email: "a@example.com" } }],
    ],
    [`/pg/orders/CF_link_order_1/payments`]: [200, [{ payment_status: "SUCCESS", payment_amount: 15000, payment_time: "2026-11-30T20:00:00Z" }]],
  });
  const r = await lookupCashfreeRef(ref, deps(impl));
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.found.kind, "link");
  assert.equal(r.found.amount, 15000);
  assert.equal(r.found.paid, true);
  assert.equal(r.found.status, "PAID");
  assert.equal(r.found.phone, "9000000001");
  assert.equal(r.found.name, "Test Client");
  assert.equal(r.found.email, "a@example.com");
  // 20:00 UTC on 30-Nov is 01:30 IST on 1-Dec.
  assert.equal(r.found.date, "2026-12-01");
  assert.ok(calls[0].url.endsWith(`/pg/orders/${ref}`));
  assert.ok(calls[1].url.endsWith(`/pg/links/${ref}`));
});

test("paid link whose orders cannot be read still resolves, with no date", async () => {
  const ref = "link_test_2";
  const { impl } = fakeFetch({
    [`/pg/links/${ref}`]: [200, { link_status: "PAID", link_amount: 5000, link_amount_paid: 5000, customer_details: customer }],
    [`/pg/links/${ref}/orders`]: [500, {}],
  });
  const r = await lookupCashfreeRef(ref, deps(impl));
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.found.date, "");
  assert.equal(r.found.paidAt, "");
  assert.equal(r.found.amount, 5000);
});

test("neither order nor link → not_found", async () => {
  const { impl } = fakeFetch({});
  const r = await lookupCashfreeRef("nothing_here", deps(impl));
  assert.deepEqual(r.ok ? null : r.code, "not_found");
});

test("an unpaid order → not_paid with its status", async () => {
  const ref = "CFPay_test_cd34_1700000000001";
  const { impl } = fakeFetch({
    [`/pg/orders/${ref}`]: [200, { order_amount: 20000, order_status: "ACTIVE", customer_details: customer }],
    [`/pg/orders/${ref}/payments`]: [200, [{ payment_status: "USER_DROPPED", payment_amount: 20000 }]],
  });
  const r = await lookupCashfreeRef(ref, deps(impl));
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.code, "not_paid");
  assert.match(r.detail, /ACTIVE/);
  assert.equal(r.ref, ref);
});

test("an unpaid link → not_paid", async () => {
  const ref = "link_test_3";
  const { impl } = fakeFetch({
    [`/pg/links/${ref}`]: [200, { link_status: "ACTIVE", link_amount: 5000, link_amount_paid: 0 }],
  });
  const r = await lookupCashfreeRef(ref, deps(impl));
  assert.equal(r.ok ? "" : r.code, "not_paid");
});

test("a 500 from Cashfree → failed, with the status code only", async () => {
  const ref = "CFPay_test_ef56_1700000000002";
  const { impl } = fakeFetch({ [`/pg/orders/${ref}`]: [500, { message: "Test Client a@example.com" }] });
  const r = await lookupCashfreeRef(ref, deps(impl));
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.code, "failed");
  assert.equal(r.detail, "Cashfree answered HTTP 500");
});

test("a fetch that throws → failed, never a throw", async () => {
  const impl = (async () => {
    throw new Error("socket hang up");
  }) as typeof fetch;
  const r = await lookupCashfreeRef("CFPay_x_1", deps(impl));
  assert.equal(r.ok ? "" : r.code, "failed");
});

test("a Cashfree that never answers times out → failed", async () => {
  const impl = ((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    })) as typeof fetch;
  const r = await lookupCashfreeRef("CFPay_x_2", { ...deps(impl), timeoutMs: 20 });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.code, "failed");
  assert.match(r.detail, /in time/);
});

test("bad refs are refused before any request", async () => {
  const { impl, calls } = fakeFetch({});
  for (const bad of ["", "ab", "has space", "a/b", "x".repeat(121), "../orders"]) {
    const r = await lookupCashfreeRef(bad, deps(impl));
    assert.equal(r.ok ? "" : r.code, "bad_ref", bad);
  }
  assert.equal(calls.length, 0);
  assert.equal(isValidRef("CFPay_PersonalizThyroid_Fat_Los_8e9a_1700000000000"), true);
  assert.equal(isValidRef("a.b-c_1"), true);
});

test("a paid call fee is never offered as coaching money: not found, before any request", async () => {
  const id = "fee_dq_1766900000000_aaaaaa_1767074400000";
  const { impl, calls } = fakeFetch({
    [`/pg/orders/${id}`]: [200, { order_status: "PAID", order_amount: 199, customer_details: customer }],
  });
  assert.deepEqual(await lookupCashfreeRef(` ${id} `, deps(impl)), {
    ok: false, ref: id, code: "not_found", detail: "This is the fee for the call, not a coaching payment.",
  });
  assert.equal(calls.length, 0);
});

test("missing keys → not_configured, before any request", async () => {
  const { impl, calls } = fakeFetch({});
  const a = await lookupCashfreeRef("CFPay_x_3", { fetchImpl: impl, appId: "", secret: "sec-aaaa" });
  const b = await lookupCashfreeRef("CFPay_x_3", { fetchImpl: impl, appId: "app-aaaa" });
  assert.equal(a.ok ? "" : a.code, "not_configured");
  assert.equal(b.ok ? "" : b.code, "not_configured");
  assert.equal(calls.length, 0);
});

test("the reference is URL-encoded into the path", async () => {
  const { impl, calls } = fakeFetch({});
  await lookupCashfreeRef("a.b-c_1", deps(impl));
  assert.equal(calls[0].url, "https://cf.test/pg/orders/a.b-c_1");
});

test("splitRefs trims, drops blanks and dedupes", () => {
  assert.deepEqual(splitRefs("a, b,c"), ["a", "b", "c"]);
  assert.deepEqual(splitRefs(" a ,, b , a ,"), ["a", "b"]);
  assert.deepEqual(splitRefs("a\nb; c"), ["a", "b", "c"]);
  assert.deepEqual(splitRefs(""), []);
});

test("lookupCashfreeRefs dedupes, caps at MAX_REFS and keeps order", async () => {
  const { impl } = fakeFetch({});
  const refs = ["r_1", "r_1", ...Array.from({ length: 12 }, (_, i) => `r_${i + 2}`)];
  const out = await lookupCashfreeRefs(refs, deps(impl));
  assert.equal(out.length, MAX_REFS);
  assert.deepEqual(out.map((r) => (r.ok ? r.found.ref : r.ref)).slice(0, 3), ["r_1", "r_2", "r_3"]);
});

test("IST date conversion near midnight UTC", () => {
  // 18:29 UTC is 23:59 IST the same day; 18:30 UTC is 00:00 IST the next day.
  assert.equal(istDate("2026-12-31T18:29:59Z"), "2026-12-31");
  assert.equal(istDate("2026-12-31T18:30:00Z"), "2027-01-01");
  assert.equal(istDate("2026-12-01T00:10:00+05:30"), "2026-12-01");
  assert.equal(istDate(""), "");
  assert.equal(istDate("not a date"), "");
  assert.equal(toUtcIso("2026-12-01T00:10:00+05:30"), "2026-11-30T18:40:00.000Z");
});
