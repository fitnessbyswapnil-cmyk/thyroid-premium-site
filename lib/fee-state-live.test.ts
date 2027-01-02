/**
 * The call fee on the server, run end to end on fakes: the real routes
 * GET /api/booking-access, POST /api/call-fee/order, POST /api/call-fee/no-time
 * and POST /api/cashfree-webhook, with the real lib/fee-state-live, lib/fee-state,
 * lib/call-fee-store, lib/fee-cashfree, lib/legal/acceptance, lib/owner-alert
 * and lib/ledger. Replaced: Google Sheets (an in-memory Leads tab), D1
 * (node:sqlite), Cashfree and WhatsApp (behind a fake fetch that refuses every
 * other address, Meta's events included), after() and the clock.
 * Fake women only.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CALL_FEE, CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { DAY_MS, FEE_VALID_MS, HOUR_MS, MINUTE_MS } from "./call-fee.ts";
import { actOnFee, bookFee, cancelFee, feePhoneKey, moveFee, settlePaid, waiveFee } from "./call-fee-store.ts";
import { LEGAL_VERSION } from "./legal/details.ts";
import type { D1Database } from "./ledger.ts";
import { brokenDb, testDb } from "./test-support/d1.ts";
import { gatesOn } from "./test-support/gates-on.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const FAKES: Record<string, string> = {
  "@opennextjs/cloudflare": dataModule(`export function getCloudflareContext() { return { env: { LEDGER: globalThis.__feeFakes.db } }; }`),
  "@/lib/google": dataModule(`export const google = { auth: { GoogleAuth: class {} }, sheets: () => globalThis.__feeFakes.sheets };`),
  "next/server": dataModule(`
export class NextRequest extends Request {}
export class NextResponse extends Response { static json(body, init) { return Response.json(body, init); } }
export function after(fn) { globalThis.__feeFakes.after.push(fn); }
`),
};
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (FAKES[specifier]) return { url: FAKES[specifier], shortCircuit: true };
    if (specifier.startsWith("@/")) {
      const base = join(ROOT, specifier.slice(2));
      const file = [base, `${base}.ts`].find((f) => existsSync(f) && statSync(f).isFile());
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

declare global {
  var __feeFakes: { sheets: unknown; db: D1Database | null; after: (() => unknown)[] };
}

Object.assign(process.env, {
  CASHFREE_WEBHOOK_SECRET: "kkkk", CASHFREE_APP_ID: "aaaa", CASHFREE_SECRET_KEY: "ssss", CAL_API_KEY: "cccc",
  GOOGLE_SERVICE_ACCOUNT_EMAIL: "bot@sheets.invalid", GOOGLE_PRIVATE_KEY: "none", GOOGLE_SHEETS_ID: "sheet-one",
  OWNER_ALERT_PHONE: "9000000009", WHATSAPP_TOKEN: "tttt", WHATSAPP_PHONE_NUMBER_ID: "1",
});
for (const k of ["CASHFREE_LINK_WEBHOOK_SECRET", "META_PIXEL_ID", "OWNER_TEST_PHONES", "OWNER_TEST_EMAILS"]) delete process.env[k];

// ── The world ───────────────────────────────────────────────────────────────

const NOW = Date.parse("2026-12-30T06:00:00.000Z");
const LEAD = "dq_1766900000000_aaaaaa";
const OTHER = "dq_1766900000001_bbbbbb";
const PHONE = "9000000001";
const orderId = (lead = LEAD, at = NOW) => `fee_${lead}_${at}`;

const HEADER: string[] = [
  "Timestamp", "Lead ID", "Name", "Phone", "Email", "City", "Age", "Goal", "Diagnosis", "Timing",
  "Budget", "Gate Outcome", "Q12", "Q13", "Q14", "Q15", "Status", "Payment Date", "Booking Status", "Session Date",
  "Session Time", "Paid", "Paid Amount", "Paid At", "Payment Ref",
];
while (HEADER.length < 96) HEADER.push(`Col ${HEADER.length + 1}`);

type Cells = Record<string, string>;
const HER: Cells = {
  Timestamp: "2026-12-29T06:00:00.000Z", "Lead ID": LEAD, Name: "Test Woman", Phone: PHONE, Email: "test@mail.invalid",
  Diagnosis: "Yes, hypothyroid and on medication", Timing: "Right away", Budget: "₹20,000 to ₹30,000", "Gate Outcome": "eligible",
};

const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

function fakeSheet(rows: Cells[]) {
  const grid = [[...HEADER], ...rows.map((r) => HEADER.map((h) => r[h] ?? ""))];
  const at = { down: false };
  const read = (range: string): string[][] => {
    if (at.down) throw new Error("503");
    const row = /^Leads!(\d+):(\d+)$/.exec(range);
    if (row) return [[...(grid[Number(row[1]) - 1] ?? [])]];
    const col = /^Leads!([A-Z]+):([A-Z]+)$/.exec(range);
    assert.ok(col, `unexpected range ${range}`);
    return [grid.map((r) => r[colIndex(col[1])] ?? "")];
  };
  const values = {
    async get(o: { range: string }) { return { data: { values: read(o.range) } }; },
    async batchGet(o: { ranges: string[] }) { return { data: { valueRanges: o.ranges.map((r) => ({ values: read(r) })) } }; },
    async batchUpdate(o: { requestBody: { data: { range: string; values: string[][] }[] } }) {
      for (const d of o.requestBody.data) {
        const cell = /^Leads!([A-Z]+)(\d+)$/.exec(d.range);
        assert.ok(cell, `unexpected write ${d.range}`);
        grid[Number(cell[2]) - 1][colIndex(cell[1])] = d.values[0][0];
      }
      return { data: {} };
    },
    async append(o: { requestBody: { values: string[][] } }) { grid.push(o.requestBody.values[0]); return { data: {} }; },
  };
  return { sheets: { spreadsheets: { values } }, at, all: () => structuredClone(grid), cell: (row: number, title: string) => grid[row - 1]?.[HEADER.indexOf(title)] };
}

type Obj = Record<string, unknown>;
type CashfreeOrder = { status: string; amount: number; payment?: string };

async function world(...rows: Cells[]) {
  const sheet = fakeSheet(rows.length ? rows : [HER]);
  const t = await testDb();
  for (const m of ["0001_init.sql", "0004_settings.sql"]) t.sqlite.exec(readFileSync(join(ROOT, "migrations", m), "utf8"));
  t.sqlite.exec(`INSERT INTO settings (key, value, updated_at) VALUES ('mode:owner_alerts', 'on', 0)`);
  const at = { now: NOW, db: t.db as D1Database | null, cashfreeDown: false };
  /** Every booking the server asked Cal.com to make, as sent. */
  const calls: Obj[] = [];
  /**
   * Cal.com. `says`: what it answers to a new booking. "silent" gives no answer
   * in time, and `makes` says whether the booking is made all the same.
   * `list`: what it holds, and how often that was read.
   */
  const cal = {
    /** The times in its public list. null: the list does not answer. */
    free: [SLOT, LATER] as string[] | null, freeLooks: 0,
    says: "ok" as "ok" | "silent" | number, makes: true, error: "", list: [] as { uid: string; start: string; metadata: Obj }[], listDown: false, looks: 0,
  };
  const makeCall = (body: Obj) => {
    const made = { uid: `bk_Test000${cal.list.length + 1}`, start: String(body.start), metadata: body.metadata as Obj };
    cal.list.push(made);
    return made;
  };
  const orders: Record<string, CashfreeOrder> = {};
  /** Every order the server asked Cashfree to make, as sent. */
  const made: { order_id: string; order_amount: number }[] = [];
  /** The texts of the alerts to his own number. */
  const alerts: string[] = [];

  const fakeFetch = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (/^https:\/\/graph\.facebook\.com\/[^/]+\/1\/messages$/.test(url)) {
      const m = JSON.parse(String(init?.body));
      assert.equal(m.to, "919000000009", "only his own number is ever written to");
      alerts.push(m.template.components[0].parameters[0].text);
      return Response.json({ messages: [{ id: "wamid.t" }] });
    }
    if (url === "https://api.cal.com/v2/bookings" && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as Obj;
      calls.push(body);
      if (typeof cal.says === "number") return Response.json({ status: "error", error: { message: cal.error } }, { status: cal.says });
      const made = cal.makes ? makeCall(body) : null;
      if (cal.says === "silent") throw new DOMException("timed out", "TimeoutError");
      return Response.json({ status: "success", data: made }, { status: 201 });
    }
    if (url.startsWith("https://api.cal.com/v2/slots?")) {
      cal.freeLooks++;
      if (!cal.free) throw new DOMException("timed out", "TimeoutError");
      return Response.json({ status: "success", data: cal.free.length ? { day: cal.free.map((start) => ({ start })) } : {} });
    }
    if (url.startsWith("https://api.cal.com/v2/bookings?")) {
      cal.looks++;
      return cal.listDown ? Response.json({}, { status: 502 }) : Response.json({ status: "success", data: cal.list });
    }
    assert.ok(url.startsWith("https://api.cashfree.com/pg/orders"), `called ${url}`);
    if (at.cashfreeDown) throw new DOMException("timed out", "TimeoutError");
    if (init?.method === "POST") {
      const o = JSON.parse(String(init.body));
      made.push(o);
      orders[o.order_id] = { status: "ACTIVE", amount: o.order_amount };
      return Response.json({ payment_session_id: `session_${made.length}` });
    }
    const [id, payments] = url.slice("https://api.cashfree.com/pg/orders/".length).split("/");
    const o = orders[id];
    if (!o) return Response.json({}, { status: 404 });
    if (payments) return Response.json(o.payment ? [{ payment_status: o.payment }] : []);
    return Response.json({ order_status: o.status, order_amount: o.amount });
  };

  /** Runs one request, then what it left for after the answer. */
  async function call(run: () => Promise<Response>) {
    globalThis.__feeFakes = { sheets: sheet.sheets, db: at.db, after: [] };
    const realFetch = globalThis.fetch;
    globalThis.fetch = fakeFetch as typeof fetch;
    mock.timers.enable({ apis: ["Date"], now: at.now });
    const logs: string[] = [];
    const consoles = (["log", "warn", "error", "info"] as const).map((m) => mock.method(console, m, (...a: unknown[]) => void logs.push(a.map(String).join(" "))));
    try {
      const res = await run();
      const reply = await res.json();
      const later = globalThis.__feeFakes.after.length;
      for (const job of globalThis.__feeFakes.after) await job();
      return { status: res.status, reply, logs, later, headers: res.headers };
    } finally {
      for (const c of consoles) c.mock.restore();
      mock.timers.reset();
      globalThis.fetch = realFetch;
    }
  }

  const get = async (query: Record<string, string>) => {
    const { GET } = (await import("../app/api/booking-access/route.ts")) as unknown as { GET: (r: Request) => Promise<Response> };
    return GET(new Request(`https://site.invalid/api/booking-access?${new URLSearchParams(query)}`));
  };
  const post = async (handler: (r: Request) => Promise<Response>, path: string, body: unknown, headers: Record<string, string> = {}) =>
    handler(new Request(`https://site.invalid${path}`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }));
  const hook = async (event: object, key = "kkkk") => {
    const { POST } = (await import("../app/api/cashfree-webhook/route.ts")) as unknown as { POST: (r: Request) => Promise<Response> };
    const body = JSON.stringify(event);
    return post(POST, "/api/cashfree-webhook", body, {
      "x-webhook-timestamp": "1", "x-webhook-signature": createHmac("sha256", key).update(`1${body}`).digest("base64"),
    });
  };

  return {
    t, sheet, at, orders, made, alerts, calls, cal, makeCall, call, get, hook,
    /** /api/cal-webhook hears of every booking Cal.com holds. */
    told: async () => {
      for (const b of cal.list) await bookFee(t.db, { leadId: LEAD, phoneKey: await feePhoneKey(PHONE), uid: b.uid, startMs: Date.parse(b.start), now: at.now });
    },
    access: (query: Record<string, string>) => call(() => get(query)),
    state: async (query: Record<string, string> = { leadId: LEAD }) => (await call(() => get(query))).reply.state as string,
    order: (body: unknown, headers?: Record<string, string>) =>
      call(async () => post((await import("../app/api/call-fee/order/route.ts")).POST as never, "/api/call-fee/order", body, headers)),
    noTime: (body: unknown) =>
      call(async () => post((await import("../app/api/call-fee/no-time/route.ts")).POST as never, "/api/call-fee/no-time", body)),
    pick: (body: unknown) =>
      call(async () => post((await import("../app/api/call-fee/pick/route.ts")).POST as never, "/api/call-fee/pick", body)),
    book: (body: unknown) =>
      call(async () => post((await import("../app/api/call-fee/book/route.ts")).POST as never, "/api/call-fee/book", body)),
    webhook: (event: object, key?: string) => call(() => hook(event, key)),
    fees: () => t.rows("SELECT * FROM call_fees ORDER BY created_at, order_id") as { order_id: string; status: string; phone_key: string; no_time_at: number | null }[],
    statuses: () => t.rows("SELECT status FROM call_fees ORDER BY created_at, order_id").map((r) => r.status),
    payments: () => t.rows("SELECT order_ref, amount FROM payments"),
  };
}

const TAP = { leadId: LEAD, termsAccepted: true };
const payment = (id: string, o: { amount?: number; paid?: number; status?: string; phone?: string } = {}) => ({
  type: "PAYMENT_SUCCESS_WEBHOOK",
  data: {
    order: { order_id: id, order_amount: o.amount ?? CALL_FEE, order_currency: "INR" },
    payment: { payment_status: o.status ?? "SUCCESS", payment_amount: o.paid ?? o.amount ?? CALL_FEE, payment_time: "2026-12-30T11:20:00+05:30" },
    customer_details: { customer_name: HER.Name, customer_phone: `+91${o.phone ?? PHONE}`, customer_email: HER.Email },
  },
});

// ── What opens the calendar ─────────────────────────────────────────────────

test("she pays, comes back and the calendar opens, in this browser or in another one that holds only the order id", async () => {
  const w = await world();
  const { reply } = await w.order(TAP);
  assert.deepEqual(reply, { state: "ready", orderId: orderId(), sessionId: "session_1" });
  w.orders[orderId()].status = "PAID";
  const back = await w.access({ leadId: LEAD, orderId: orderId() });
  assert.deepEqual(back.reply, { state: "open", paid: true, firstName: "Test", books: true, allowed: true });
  assert.equal(back.status, 200);
  assert.equal(back.headers.get("cache-control"), "no-store");
  assert.deepEqual((await w.access({ order_id: orderId() })).reply, { state: "open", paid: true, firstName: "Test", leadId: LEAD, books: true, allowed: true });
  assert.deepEqual(w.statuses(), ["paid"]);
});

test("an old order id, Paid, an old session date, an old booking status and an unreadable sheet open nothing", async () => {
  for (const [query, cells] of [
    [{ orderId: `thyroid_${LEAD}_${NOW}` }, {}],
    [{ leadId: LEAD, orderId: "CFPay_thyroid_ab12" }, {}],
    [{ leadId: LEAD }, { Paid: "Y", "Paid Amount": "20000" }],
    [{ leadId: LEAD }, { "Session Date": "15 Sep 2026 9:00 PM", "Session Time": "21:00", "Booking Status": "Booked" }],
    [{ leadId: LEAD }, { "Booking Status": "Cancelled" }],
    [{}, {}],
  ] as [Record<string, string>, Cells][]) {
    const w = await world({ ...HER, ...cells });
    const { reply } = await w.access(query);
    assert.equal(reply.allowed, false, JSON.stringify([query, cells]));
    assert.notEqual(reply.state, "open");
  }
  const w = await world();
  w.sheet.at.down = true;
  assert.deepEqual((await w.access({ leadId: LEAD })).reply, { state: "try_again", allowed: false });
});

test("an order that is unpaid, another woman's or for Rs 1 opens nothing", async () => {
  const w = await world();
  w.orders[orderId()] = { status: "ACTIVE", amount: CALL_FEE };
  w.orders[orderId(OTHER)] = { status: "PAID", amount: CALL_FEE };
  w.orders[orderId(LEAD, NOW + 1)] = { status: "PAID", amount: 1 };
  assert.equal(await w.state({ leadId: LEAD, orderId: orderId() }), "not_paid");
  for (const id of [orderId(OTHER), orderId(LEAD, NOW + 1)]) {
    assert.equal((await w.access({ leadId: LEAD, orderId: id })).reply.allowed, false, id);
  }
});

test("the answer holds her first name and nothing else of hers, in every state", async () => {
  const w = await world();
  const seen = [await w.access({ leadId: LEAD }), await w.order(TAP), await w.webhook(payment(orderId())), await w.access({ orderId: orderId() })];
  for (const { reply } of seen) assert.doesNotMatch(JSON.stringify(reply), /Woman|900000000[12]|mail\.invalid|hypothyroid|20,000|Right away/);
});

test("fee for a call: moved, cancelled early, cancelled late, missed, missed by him, waived, unused for 30 days", async () => {
  const her = { leadId: LEAD, phoneKey: await feePhoneKey(PHONE) };
  const booked = async (startsIn: number) => {
    const w = await world();
    await settlePaid(w.t.db, { orderId: orderId(), amount: CALL_FEE, paidAt: NOW, now: NOW, phoneKey: her.phoneKey });
    await bookFee(w.t.db, { ...her, uid: "bk_1", startMs: NOW + startsIn, now: NOW });
    return w;
  };
  const moved = await booked(HOUR_MS);
  await moveFee(moved.t.db, { ...her, fromUid: "bk_1", uid: "bk_2", startMs: NOW + DAY_MS, now: NOW });
  assert.equal(await moved.state(), "booked");

  const early = await booked(DAY_MS);
  await cancelFee(early.t.db, { uid: "bk_1", by: "her", now: NOW });
  assert.equal(await early.state(), "open");

  const late = await booked(HOUR_MS);
  await cancelFee(late.t.db, { uid: "bk_1", by: "her", now: NOW });
  assert.deepEqual((await late.access({ leadId: LEAD })).reply, { state: "pay", askThyroid: false, why: "late_cancel", firstName: "Test", books: true, booksAll: true, allowed: false });

  const missed = await booked(HOUR_MS);
  missed.at.now = NOW + 3 * HOUR_MS;
  assert.equal((await missed.access({ leadId: LEAD })).reply.why, "call_time");
  await actOnFee(missed.t.db, { orderId: orderId(), action: "he_missed", now: missed.at.now });
  assert.equal(await missed.state(), "open");

  const waived = await world();
  await waiveFee(waived.t.db, { ...her, now: NOW });
  // The calendar opens, and nothing says that she paid.
  assert.deepEqual((await waived.access({ leadId: LEAD })).reply, { state: "open", firstName: "Test", books: true, allowed: true });
  waived.at.now = NOW + FEE_VALID_MS;
  assert.equal(await waived.state(), "expired");
  assert.equal((await waived.order(TAP)).reply.state, "expired");
});

test("a call that is over keeps all 4 books open when she books again, also on the lead id of a new quiz", async () => {
  const w = await world(HER, { ...HER, "Lead ID": OTHER });
  const her = { leadId: LEAD, phoneKey: await feePhoneKey(PHONE) };
  const books = async (leadId = LEAD) => {
    const { state, books: on, booksAll } = (await w.access({ leadId })).reply as Record<string, unknown>;
    return [state, on, booksAll];
  };
  assert.deepEqual(await books(), ["pay", undefined, undefined], "nothing before a fee");
  await settlePaid(w.t.db, { orderId: orderId(), amount: CALL_FEE, paidAt: NOW, now: NOW, phoneKey: her.phoneKey });
  assert.deepEqual(await books(), ["open", true, undefined]);
  await bookFee(w.t.db, { ...her, uid: "bk_1", startMs: NOW + HOUR_MS, now: NOW });
  assert.deepEqual(await books(), ["booked", true, undefined], "her call is ahead");
  w.at.now = NOW + 3 * HOUR_MS;
  assert.deepEqual(await books(), ["pay", true, true]);
  const next = { ...her, leadId: OTHER };
  await settlePaid(w.t.db, { orderId: orderId(OTHER, w.at.now), amount: CALL_FEE, paidAt: w.at.now, now: w.at.now, phoneKey: her.phoneKey });
  assert.deepEqual(await books(OTHER), ["open", true, true]);
  await bookFee(w.t.db, { ...next, uid: "bk_2", startMs: w.at.now + HOUR_MS, now: w.at.now });
  assert.deepEqual(await books(OTHER), ["booked", true, true]);
});

test("she fills the quiz again on the same phone and says 'Not right now': the unused fee still opens the calendar", async () => {
  const w = await world(HER, { ...HER, "Lead ID": OTHER, Budget: "Not right now", "Gate Outcome": "nurture_money" });
  await w.webhook(payment(orderId()));
  assert.equal(await w.state({ leadId: OTHER }), "open");
});

test("the database is down: her paid order is never asked for again, and opens no calendar while nobody knows about a booking", async () => {
  const w = await world();
  w.at.db = brokenDb();
  w.orders[orderId()] = { status: "PAID", amount: CALL_FEE };
  assert.equal(await w.state({ leadId: LEAD, orderId: orderId() }), "booking");
  assert.deepEqual((await w.book({ leadId: LEAD, orderId: orderId() })).reply, { state: "wait" });
  for (const query of [{ leadId: LEAD }, { leadId: LEAD, orderId: orderId(LEAD, NOW + 1) }] as Record<string, string>[]) assert.equal(await w.state(query), "try_again");
  assert.equal((await w.order(TAP)).reply.state, "try_again");
  assert.deepEqual(w.made, []);
});

test("the sheet does not answer: she waits a minute, and he gets one alert in an hour, without her in it", async () => {
  const w = await world();
  w.sheet.at.down = true;
  assert.equal(await w.state(), "try_again");
  assert.equal((await w.order(TAP)).reply.state, "try_again");
  assert.deepEqual(w.alerts, [`The ${CALL_FEE_TEXT} fee could not be read. She was asked to try again`]);
  w.at.now += HOUR_MS;
  await w.access({ leadId: LEAD });
  assert.equal(w.alerts.length, 2);
});

test("a sheet that hangs is given up after 4 seconds", async () => {
  const { feeStateDeps } = await import("./fee-state-live.ts");
  const never = () => new Promise(() => {});
  globalThis.__feeFakes = { sheets: { spreadsheets: { values: { get: never } } }, db: null, after: [] };
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let failed = false;
    const read = feeStateDeps().readSheet().catch(() => { failed = true; });
    mock.timers.tick(3999);
    await new Promise((r) => setImmediate(r));
    assert.equal(failed, false);
    mock.timers.tick(1);
    await read;
    assert.equal(failed, true);
  } finally {
    mock.timers.reset();
  }
});

// ── Her tap on the pay button ───────────────────────────────────────────────

test("no terms, no lead id, a malformed or a very large body: 400, and nothing is made or read", async () => {
  const w = await world();
  w.sheet.at.down = true;
  for (const body of [
    "", "not json", "[]", "null", { leadId: LEAD }, { ...TAP, termsAccepted: "true" }, { ...TAP, termsAccepted: false },
    { termsAccepted: true }, { ...TAP, leadId: "a b" }, { ...TAP, leadId: 7 }, { ...TAP, pageUrl: "x".repeat(9000) },
  ]) {
    const r = await w.order(body);
    assert.deepEqual([r.status, r.later], [400, 0], JSON.stringify(body).slice(0, 80));
  }
  assert.deepEqual([w.made, w.alerts], [[], []]);
});

test("an amount in the request changes nothing: the order is for the call fee", async () => {
  const w = await world();
  await w.order({ ...TAP, amount: 1, order_amount: 1 });
  assert.deepEqual(w.made.map((o) => [o.order_id, o.order_amount]), [[orderId(), CALL_FEE]]);
});

test("her yes to the Terms is kept with the version, the time and the page, each time an order is ready", async () => {
  const w = await world();
  const page = "https://www.swapnilumbarkarfitness.in/session-booked";
  await w.order({ ...TAP, pageUrl: `${page}?leadId=${LEAD}` }, { "cf-connecting-ip": "203.0.113.7", referer: "https://x.invalid/" });
  await w.order(TAP, { referer: `${page}?leadId=${LEAD}` });
  const kept = w.t.rows("SELECT lead_id, terms_version, terms_accepted, page_url, ip_address, source, at FROM terms_acceptances ORDER BY id");
  const row = { lead_id: LEAD, terms_version: LEGAL_VERSION, terms_accepted: 1, page_url: page, source: "call_fee", at: NOW };
  assert.deepEqual(kept, [{ ...row, ip_address: "203.0.113.7" }, { ...row, ip_address: null }]);
});

test("the two filters hold on a direct call to the server; 'In a month or two' may pay", gatesOn(async () => {
  for (const [cells, state] of [
    [{ Budget: "Not right now", "Gate Outcome": "nurture_money" }, "not_now"],
    [{ Timing: "Just exploring for now", "Gate Outcome": "nurture_timing" }, "not_now"],
    [{ Timing: "In a month or two", "Gate Outcome": "nurture_timing" }, "ready"],
  ] as [Cells, string][]) {
    const w = await world({ ...HER, ...cells });
    const r = await w.order(TAP);
    assert.equal(r.reply.state, state, JSON.stringify(cells));
    assert.deepEqual([w.made.length, r.later], state === "ready" ? [1, 1] : [0, 0]);
  }
}));

test("two taps are one order; two payments are one fee and one to give back; then no third order", async () => {
  const w = await world();
  const first = (await w.order(TAP)).reply;
  assert.deepEqual((await w.order(TAP)).reply, first);
  w.at.now += 16 * MINUTE_MS;
  const second = (await w.order(TAP)).reply;
  assert.notEqual(second.orderId, first.orderId);
  await w.webhook(payment(first.orderId));
  await w.webhook(payment(second.orderId));
  assert.deepEqual(w.statuses(), ["paid", "extra"]);
  assert.equal((await w.order(TAP)).reply.state, "open");
  assert.equal(w.made.length, 2);
});

test("Cashfree makes no order: she waits a minute and he is told", async () => {
  const w = await world();
  w.at.cashfreeDown = true;
  const r = await w.order(TAP);
  assert.equal(r.reply.state, "try_again");
  assert.deepEqual(w.alerts, [`A ${CALL_FEE_TEXT} order could not be made. She was asked to try again`]);
  assert.deepEqual(w.t.rows("SELECT name FROM sqlite_master WHERE name = 'terms_acceptances'"), []);
});

// ── "None of these times suit me" ───────────────────────────────────────────

test("no time suits her: it is on her fee for the desk, and he gets one alert a day with her first name only", async () => {
  const w = await world();
  await w.webhook(payment(orderId()));
  for (let i = 0; i < 2; i++) assert.deepEqual((await w.noTime({ leadId: LEAD })).reply, { ok: true });
  assert.equal(w.fees()[0].no_time_at, NOW);
  assert.deepEqual(w.alerts, ["No time suits her (Test)"]);
});

test("no time suits her, with the fee on her older quiz: found by the phone in the sheet", async () => {
  const w = await world(HER, { ...HER, "Lead ID": OTHER });
  await w.webhook(payment(orderId()));
  assert.deepEqual((await w.noTime({ leadId: OTHER })).reply, { ok: true });
  assert.equal(w.fees()[0].no_time_at, NOW);
});

test("no time suits her, with no fee, no lead id or no database: nothing is noted and no alert goes", async () => {
  const w = await world();
  const none = await w.noTime({ leadId: LEAD });
  assert.deepEqual([none.status, none.reply, none.later], [200, { ok: false }, 0]);
  for (const body of ["", {}, { leadId: "a b" }, { leadId: LEAD, more: "x".repeat(5000) }]) {
    const r = await w.noTime(body);
    assert.deepEqual([r.status, r.reply.ok], [400, false]);
  }
  for (const db of [null, brokenDb()]) {
    w.at.db = db;
    assert.deepEqual((await w.noTime({ leadId: LEAD })).reply, { ok: false });
  }
  assert.deepEqual(w.alerts, []);
});

// ── Cashfree's own message ──────────────────────────────────────────────────

test("a paid fee is one fee row and nothing else: no sheet, no payment, no sale, no event, no alert, no personal detail in the log", async () => {
  const w = await world();
  await w.order(TAP);
  const before = w.sheet.all();
  w.sheet.at.down = true;
  const r = await w.webhook(payment(orderId()));
  assert.deepEqual([r.status, r.later, r.logs.length], [200, 1, 1], "the one job after the answer finds no time to book");
  assert.equal(w.calls.length, 0);
  assert.doesNotMatch(r.logs[0], /Test|Woman|900000000[12]|mail\.invalid/);
  assert.deepEqual(w.statuses(), ["paid"]);
  assert.equal(w.fees()[0].phone_key, await feePhoneKey(PHONE));
  assert.deepEqual(w.sheet.all(), before);
  assert.deepEqual([w.payments(), w.alerts], [[], []]);
});

test("the page and Cashfree's message report one payment at the same moment, then again: one fee", async () => {
  const w = await world();
  await w.order(TAP);
  w.orders[orderId()].status = "PAID";
  const both = await w.call(async () => {
    const [page, message] = await Promise.all([w.get({ leadId: LEAD, orderId: orderId() }), w.hook(payment(orderId()))]);
    return Response.json([(await page.json()).state, message.status]);
  });
  assert.deepEqual(both.reply, ["open", 200]);
  assert.equal((await w.webhook(payment(orderId()))).status, 200);
  assert.deepEqual(w.statuses(), ["paid"]);
});

test("she closes the page before coming back, or pays from her husband's phone: the message alone opens the calendar on her lead id", async () => {
  const w = await world();
  await w.webhook(payment(orderId(), { phone: "9000000002" }));
  assert.equal(await w.state(), "open");
});

test("a payment on its way for five minutes, then paid: no second order meanwhile, one fee", async () => {
  const w = await world();
  await w.order(TAP);
  w.orders[orderId()].payment = "PENDING";
  for (const minutes of [0, 5]) {
    w.at.now = NOW + minutes * MINUTE_MS;
    assert.equal(await w.state({ leadId: LEAD, orderId: orderId() }), "checking");
    assert.equal((await w.order(TAP)).reply.state, "checking");
  }
  await w.webhook(payment(orderId()));
  assert.equal(await w.state(), "open");
  assert.deepEqual([w.made.length, w.statuses()], [1, ["paid"]]);
});

test("a payment that failed or was dropped changes nothing, and may still be paid later", async () => {
  const w = await world();
  await w.order(TAP);
  const before = w.fees();
  for (const status of ["FAILED", "USER_DROPPED"]) {
    const r = await w.webhook(payment(orderId(), { status }));
    assert.deepEqual([r.status, r.later], [200, 0], status);
  }
  assert.deepEqual(w.fees(), before);
  assert.equal(await w.state({ leadId: LEAD, orderId: orderId() }), "not_paid");
  await w.webhook(payment(orderId()));
  assert.equal(await w.state(), "open");
});

test("a wrong amount is no fee; Cashfree's own charge on top of the order is not a wrong amount", async () => {
  const w = await world();
  const r = await w.webhook(payment(orderId(), { amount: 1 }));
  assert.deepEqual([r.status, r.logs.length], [200, 1]);
  assert.equal(await w.state(), "pay");
  await w.webhook(payment(orderId(), { paid: CALL_FEE + 4.7 }));
  assert.equal(await w.state(), "open");
});

test("the fee cannot be written: 500, so Cashfree sends it again, and the next time it counts", async () => {
  const w = await world();
  const real = w.at.db;
  for (const db of [null, brokenDb()]) {
    w.at.db = db;
    const r = await w.webhook(payment(orderId()));
    assert.equal(r.status, 500);
    assert.doesNotMatch(r.logs.join(" "), /Test|Woman|900000000[12]|mail\.invalid/);
  }
  w.at.db = real;
  assert.equal((await w.webhook(payment(orderId()))).status, 200);
  assert.deepEqual(w.statuses(), ["paid"]);
});

test("a call-fee message with a wrong signature is a 401 and writes nothing", async () => {
  const w = await world();
  assert.equal((await w.webhook(payment(orderId()), "wrong")).status, 401);
  assert.equal(await w.state(), "pay");
});

test("every other order id is recorded as before; a /premium-plans payment still changes nothing", async () => {
  for (const [i, id] of [`prog_${LEAD}_${NOW}`, `thyroid_${LEAD}_${NOW}`, "CFPay_thyroid_ab12", `fee_${NOW}`].entries()) {
    const w = await world();
    const r = await w.webhook(payment(id, { amount: 5000 + i }));
    assert.equal(r.reply.sheet, "updated", id);
    assert.deepEqual([w.sheet.cell(2, "Paid"), w.sheet.cell(2, "Paid Amount"), w.sheet.cell(2, "Payment Ref")], ["Y", String(5000 + i), id]);
    assert.deepEqual(w.payments(), [{ order_ref: id, amount: 5000 + i }]);
    assert.equal(await w.state(), "pay", "coaching money opens no calendar");
  }
  const w = await world();
  const before = w.sheet.all();
  assert.deepEqual((await w.webhook(payment("CFPay_fat-loss-5900_ab12", { amount: 5900 }))).reply, { ok: true, ignored: "plan_form" });
  assert.deepEqual([w.sheet.all(), w.payments()], [before, []]);
  assert.equal(await w.state(), "pay");
});

// ── One pick, one payment, one booking ───────────────────────────────────────

const SLOT = new Date(NOW + DAY_MS).toISOString();
const LATER = new Date(NOW + 2 * DAY_MS).toISOString();
const SECOND = 1000;
const SIGNALS = { fbc: "fb.1.1.c", fbp: "fb.1.1.b", visitor_id: "v_1", utm_source: "ig" };
const PICK = { slot: SLOT, name: "Test Woman", email: "Test@Example.test ", phone: "", recordingOk: true, signals: { ...SIGNALS, other: "x" } };
type World = Awaited<ReturnType<typeof world>>;
const ask = { leadId: LEAD };

/** She picks a time on the card, taps the pay button and pays. */
async function paidFor(w: World, pick: object | null = PICK) {
  const { reply } = await w.order(pick ? { ...TAP, pick } : TAP);
  assert.equal(reply.state, "ready");
  w.orders[reply.orderId].status = "PAID";
  return { leadId: LEAD, orderId: reply.orderId as string };
}
/** One fee, one booking: Cal.com was asked once and holds one. */
const oneBooking = (w: World) => assert.deepEqual([w.calls.length, w.cal.list.length], [1, 1]);

test("she picks a time, pays, and that time is booked once with her details and her ad signals", async () => {
  const w = await world();
  const { orderId } = (await w.order({ ...TAP, pick: PICK })).reply;
  const back = { leadId: LEAD, orderId };
  assert.deepEqual((await w.book(back)).reply, { state: "none" }, "not paid: nothing is booked");
  assert.deepEqual((await w.book(ask)).reply, { state: "none" }, "no fee of hers is open");
  assert.deepEqual((await w.book({ leadId: LEAD, orderId: "thyroid_x" })).reply, { state: "none" }, "another order");
  assert.deepEqual((await w.book({ leadId: OTHER, orderId })).reply, { state: "none" }, "another woman");
  assert.equal(w.calls.length, 0);

  w.orders[orderId].status = "PAID";
  const seen = (await w.access(back)).reply;
  assert.deepEqual([seen.state, seen.paid, seen.allowed], ["booking", true, false], "never the calendar");
  assert.deepEqual((await w.book(back)).reply, { state: "booked", uid: "bk_Test0001", start: SLOT });
  assert.deepEqual(w.calls, [{
    start: SLOT, username: "swapnilumbarkarfitness", eventTypeSlug: "60min",
    attendee: { name: "Test Woman", email: "test@example.test", phoneNumber: `+91${PHONE}`, timeZone: "Asia/Kolkata", language: "en" },
    metadata: { leadId: LEAD, ...SIGNALS, recording_ok: "yes" },
  }], "her number comes from her row when the form held none");
  assert.deepEqual(w.t.rows("SELECT details FROM call_picks"), [{ details: "{}" }], "her details are gone once it is booked");
});

test("she pays in her UPI app and never comes back: Cashfree's message books the time she picked, once", async () => {
  const w = await world();
  const { orderId } = (await w.order({ ...TAP, pick: PICK })).reply;
  await w.webhook(payment(orderId, { status: "FAILED" }));
  await w.webhook(payment(orderId, { amount: CALL_FEE + 1 }));
  assert.equal(w.calls.length, 0, "nothing is paid yet");
  const r = await w.webhook(payment(orderId));
  assert.deepEqual([r.status, r.reply.fee], [200, "paid"]);
  assert.deepEqual([w.calls.length, w.calls[0].start], [1, SLOT]);
  assert.doesNotMatch(r.logs.join(" "), /Test|Woman|900000000[12]|mail\.invalid|example\.test/);
  await w.webhook(payment(orderId));
  w.at.now += 3 * HOUR_MS;
  assert.equal(await w.state(), "booked", "her link shows the call, hours later");
  oneBooking(w);
});

test("Cashfree's message and her page come at the same moment: one booking", async () => {
  const w = await world();
  const back = await paidFor(w);
  const { POST } = await import("../app/api/call-fee/book/route.ts");
  await w.call(async () => {
    const page = (POST as unknown as (r: Request) => Promise<Response>)(new Request("https://site.invalid/api/call-fee/book", { method: "POST", body: JSON.stringify(back) }));
    await Promise.all([w.hook(payment(back.orderId)), page]);
    return Response.json({});
  });
  w.at.now += 5 * SECOND;
  assert.equal(await w.state(back), "booked");
  oneBooking(w);
});

test("Cal.com is silent after Cashfree's message: nothing is asked twice, and her page waits", async () => {
  const w = await world();
  w.cal.says = "silent";
  w.cal.makes = false;
  const { orderId } = (await w.order({ ...TAP, pick: PICK })).reply;
  await w.webhook(payment(orderId));
  assert.equal(await w.state(), "booking");
  await w.book(ask);
  assert.equal(w.calls.length, 1);
});

test("a reload, a second tab and Back after the booking hear of the same booking, before and after Cal.com's message", async () => {
  const w = await world();
  const back = await paidFor(w);
  await w.access(back);
  await w.book(back);
  for (const told of [false, true]) {
    if (told) await w.told();
    w.at.now += 20 * SECOND;
    for (const who of [back, ask]) {
      assert.deepEqual([(await w.access(who)).reply].map((a) => [a.state, a.justMade, a.at, a.allowed]), [["booked", true, SLOT, false]], `told: ${told}`);
      assert.deepEqual((await w.book(who)).reply, { state: "booked", uid: "bk_Test0001", start: SLOT });
    }
  }
  w.at.now += 11 * MINUTE_MS;
  const later = (await w.access(ask)).reply;
  assert.deepEqual([later.state, "at" in later], ["booked", false], "later her link tells no time");
  assert.deepEqual((await w.book(ask)).reply, { state: "none" }, "and no booking id");
  oneBooking(w);
});

test("Cal.com's message never comes: the fee still shows her call, and not the calendar", async () => {
  const w = await world();
  const back = await paidFor(w);
  await w.access(back);
  await w.book(back);
  w.at.now += 3 * HOUR_MS;
  assert.equal(await w.state(), "booked");
  oneBooking(w);
});

test("she reloads while her time is being booked: the second request waits, asks nothing twice and gets the one booking", async () => {
  const w = await world();
  const back = await paidFor(w);
  await w.access(back);
  // The first request stopped after Cal.com was asked: its answer reached nobody.
  w.cal.says = "silent";
  assert.deepEqual((await w.book(back)).reply, { state: "wait" });
  w.at.now += SECOND;
  for (const who of [back, ask]) {
    assert.equal(await w.state(who), "booking");
    assert.deepEqual((await w.book(who)).reply, { state: "wait" });
  }
  w.at.now += 4 * SECOND;
  assert.deepEqual((await w.book(ask)).reply, { state: "booked", uid: "bk_Test0001", start: SLOT });
  oneBooking(w);
});

test("two tabs at the same moment: one question to Cal.com, one booking, and both open it", async () => {
  const w = await world();
  const back = await paidFor(w);
  await w.access(back);
  const { POST } = (await import("../app/api/call-fee/book/route.ts")) as unknown as { POST: (r: Request) => Promise<Response> };
  const tab = () => POST(new Request("https://site.invalid/api/call-fee/book", { method: "POST", body: JSON.stringify(back) })).then((r) => r.json());
  const both = (await w.call(async () => Response.json(await Promise.all([tab(), tab()])))).reply as { state: string }[];
  assert.deepEqual(both.map((a) => a.state).sort(), ["booked", "wait"]);
  w.at.now += 2 * SECOND;
  assert.deepEqual((await w.book(back)).reply, { state: "booked", uid: "bk_Test0001", start: SLOT });
  oneBooking(w);
});

test("Cal.com does not answer in time and makes the booking later: found in its list, or in its message, and never made twice", async () => {
  for (const how of ["list", "message"] as const) {
    const w = await world();
    const back = await paidFor(w);
    await w.access(back);
    Object.assign(w.cal, { says: "silent", makes: false });
    assert.deepEqual((await w.book(back)).reply, { state: "wait" });
    for (const [after, state] of [[5, "wait"], [20, "wait"], [31, "late"], [120, "late"]] as const) {
      w.at.now = NOW + after * SECOND;
      assert.deepEqual((await w.book(back)).reply, { state }, `${after} seconds`);
      assert.equal(await w.state(), "booking", "no calendar");
    }
    assert.deepEqual((await w.order({ ...TAP, pick: { ...PICK, slot: LATER } })).reply.state, "booking", "nor another time beside it");
    w.makeCall(w.calls[0]);
    if (how === "message") {
      w.cal.listDown = true;
      await w.told();
    }
    w.at.now = NOW + 180 * SECOND;
    assert.deepEqual((await w.book(back)).reply, { state: "booked", uid: "bk_Test0001", start: SLOT }, how);
    oneBooking(w);
  }
});

test("Cal.com does not answer and made nothing: the calendar opens only once its list was read after 10 minutes", async () => {
  const w = await world();
  const back = await paidFor(w);
  await w.access(back);
  Object.assign(w.cal, { says: "silent", makes: false });
  await w.book(back);
  w.at.now = NOW + 11 * MINUTE_MS;
  w.cal.listDown = true;
  assert.deepEqual((await w.book(back)).reply, { state: "late" }, "a list that cannot be read says nothing");
  assert.equal(await w.state(), "booking");
  w.cal.listDown = false;
  w.at.now += 5 * SECOND;
  assert.deepEqual((await w.book(back)).reply, { state: "none" });
  const open = (await w.access(ask)).reply;
  assert.deepEqual([open.state, open.notBooked, open.allowed], ["open", "other", true]);
  assert.equal(w.calls.length, 1);
});

test("Cal.com says no: the calendar opens at once, and only a time that is not free is called taken", async () => {
  for (const [says, error, notBooked] of [
    [409, "", "taken"], [400, "User either already has booking at this time or is not available", "taken"],
    [400, "responses - {x}error_required_field", "other"], [401, "", "other"], [403, "", "other"], [429, "Too many requests", "other"],
  ] as const) {
    const w = await world();
    const back = await paidFor(w);
    await w.access(back);
    Object.assign(w.cal, { says, error });
    assert.deepEqual((await w.book(back)).reply, { state: "none" });
    const open = (await w.access(back)).reply;
    assert.deepEqual([open.state, open.paid, open.notBooked], ["open", true, notBooked], `${says} ${error}`);
    await w.book(back);
    assert.equal(w.calls.length, 1, "not asked again");
  }
  for (const says of [500, 502, 408]) {
    const w = await world();
    const back = await paidFor(w);
    await w.access(back);
    w.cal.says = says;
    assert.deepEqual((await w.book(back)).reply, { state: "wait" }, String(says));
    assert.equal(await w.state(), "booking");
  }
});

/** A database that fails every write to call_picks that `broken` names. */
const withoutPicks = (db: D1Database, broken = /^\s*INSERT INTO call_picks/): D1Database => ({
  ...db,
  prepare: (sql: string) => {
    if (broken.test(sql)) throw new Error("D1 write failed");
    return db.prepare(sql);
  },
});

test("the time cannot be saved with the order: after the payment the calendar opens, and no older time is booked", async () => {
  const w = await world();
  // An older time, kept when she left for Chrome and tied to an order she did not pay.
  await w.pick({ ...PICK, leadId: LEAD });
  const first = (await w.order({ ...TAP, pick: PICK })).reply.orderId as string;
  const real = w.at.db!;
  w.at.now += MINUTE_MS;
  w.at.db = withoutPicks(real);
  const { reply } = await w.order({ ...TAP, pick: { ...PICK, slot: LATER } });
  assert.equal(reply.state, "ready", "she can still pay");
  assert.notEqual(reply.orderId, first, "the order that holds the older time is not used again");
  w.at.db = real;
  // She pays on the new order. Or on the old payment page, still open in another tab.
  for (const paid of [reply.orderId, first]) {
    w.orders[paid].status = "PAID";
    const back = { leadId: LEAD, orderId: paid };
    assert.equal(await w.state(back), "open", paid === first ? "the old page" : "the new order");
    assert.deepEqual((await w.book(back)).reply, { state: "none" });
  }
  assert.equal(w.calls.length, 0);
});

test("she picks another time and the same order is used again: only the newer time is booked", async () => {
  const w = await world();
  const first = (await w.order({ ...TAP, pick: PICK })).reply.orderId;
  w.at.now += MINUTE_MS;
  const back = await paidFor(w, { ...PICK, slot: LATER });
  assert.equal(back.orderId, first);
  await w.access(back);
  assert.equal((await w.book(back)).reply.start, LATER);
  // And with no time the next time round, none is booked.
  const none = await world();
  await none.order({ ...TAP, pick: PICK });
  none.at.now += MINUTE_MS;
  const bare = await paidFor(none, null);
  assert.equal(await none.state(bare), "open");
  assert.equal(none.calls.length, 0);
});

test("she pays from her link in another browser: the time on that screen is booked, and an older one that is no longer kept is not paid for", async () => {
  const w = await world();
  assert.deepEqual((await w.pick({ ...PICK, leadId: LEAD })).reply, { ok: true });
  assert.equal((await w.access(ask)).reply.picked, SLOT);
  const { orderId } = (await w.order({ ...TAP, slot: SLOT })).reply;
  w.orders[orderId].status = "PAID";
  await w.access({ leadId: LEAD, orderId });
  assert.equal((await w.book({ leadId: LEAD, orderId })).reply.state, "booked");
  oneBooking(w);

  const other = await world();
  await other.pick({ ...PICK, leadId: LEAD });
  assert.deepEqual((await other.order({ ...TAP, slot: LATER })).reply, { state: "time_taken" }, "the kept time is not the one she saw");
  assert.deepEqual(Object.keys(other.orders), []);
  // She left with no time picked: the kept one is forgotten.
  await other.pick({ leadId: LEAD, slot: "" });
  assert.deepEqual(other.t.rows("SELECT * FROM call_picks"), []);
});

test("a fee still open when she taps: her new time is booked on it, without a payment; if it cannot be saved nothing is", async () => {
  const w = await world();
  await w.webhook(payment(orderId()));
  assert.equal(await w.state(), "open");
  const real = w.at.db!;
  w.at.db = withoutPicks(real);
  assert.equal((await w.order({ ...TAP, pick: PICK })).reply.state, "try_again");
  w.at.db = real;
  const r = (await w.order({ ...TAP, pick: PICK })).reply;
  assert.deepEqual([r.state, r.paid], ["booking", true]);
  assert.equal(await w.state(), "booking", "from the database: nothing in her address or this tab says so");
  assert.equal((await w.book(ask)).reply.state, "booked");
  await w.told();
  assert.deepEqual([w.made.length, w.statuses()], [0, ["paid"]]);
  oneBooking(w);

  // She cancels early: the fee is open again, and the cancelled time does not come back.
  w.at.now += MINUTE_MS;
  await cancelFee(w.t.db, { uid: "bk_Test0001", by: "her", now: w.at.now });
  assert.equal(await w.state(), "open");
  assert.deepEqual((await w.book(ask)).reply, { state: "none" });
  w.at.now += MINUTE_MS;
  assert.equal((await w.order({ ...TAP, pick: { ...PICK, slot: LATER } })).reply.state, "booking");
  assert.equal((await w.book(ask)).reply.start, LATER);
  assert.equal(w.calls.length, 2, "a second booking only because the first was cancelled");
});

test("the database fails in the middle: her page waits, and the calendar does not open", async () => {
  const w = await world();
  const back = await paidFor(w);
  await w.access(back);
  const real = w.at.db!;
  w.at.db = withoutPicks(real, /call_picks/);
  assert.equal(await w.state(back), "booking");
  assert.deepEqual((await w.book(back)).reply, { state: "wait" });
  // Cal.com has booked it, and that could not be written down.
  w.at.db = withoutPicks(real, /SET state = \?3/);
  assert.equal((await w.book(back)).reply.state, "booked");
  w.at.db = real;
  assert.equal(await w.state(back), "booking");
  w.at.now += 5 * SECOND;
  assert.deepEqual((await w.book(back)).reply, { state: "booked", uid: "bk_Test0001", start: SLOT });
  oneBooking(w);
});

test("nothing about her is in a log while her time is booked, looked for or refused", async () => {
  for (const says of ["ok", "silent", 400, 500] as const) {
    const w = await world();
    const back = await paidFor(w);
    w.cal.says = says;
    const logs = [...(await w.access(back)).logs];
    for (let i = 0; i < 3; i++) { logs.push(...(await w.book(back)).logs); w.at.now += 5 * SECOND; }
    assert.doesNotMatch(logs.join(" "), /Test|Woman|900000000[12]|example\.test|fb\.1|v_1/);
  }
});

test("a pick that cannot be used is refused, and nothing about her is told", async () => {
  const w = await world();
  const good = { leadId: LEAD, slot: new Date(NOW + DAY_MS).toISOString(), name: "Test", email: "a@b.co" };
  for (const bad of ["x", { ...good, leadId: "a b" }, { ...good, slot: "soon" }, { ...good, slot: new Date(NOW - 1000).toISOString() }, { ...good, email: "no" }, "y".repeat(9000)]) {
    const r = await w.pick(bad);
    assert.deepEqual([r.status, r.reply], [400, { ok: false }], JSON.stringify(bad).slice(0, 60));
  }
  assert.deepEqual((await w.pick({ ...good, name: "" })).reply, { ok: true }, "her row has her name");
  w.at.db = null;
  assert.deepEqual((await w.pick(good)).reply, { ok: false });
});

// ── The card under her score: a time and an email, nothing else ─────────────

const CARD = { slot: SLOT, email: "test@example.test", signals: {} };

test("a time and an email are enough: her name and number come from her row, and nothing says she answered about a recording", async () => {
  const w = await world();
  const back = await paidFor(w, CARD);
  w.sheet.at.down = true;
  assert.equal((await w.book(back)).reply.state, "booked", "the sheet is not needed after she has paid");
  const sent = w.calls[0] as { attendee: Obj; metadata: Obj };
  assert.deepEqual([sent.attendee.name, sent.attendee.phoneNumber, sent.attendee.email], [HER.Name, `+91${PHONE}`, CARD.email]);
  assert.deepEqual(sent.metadata, { leadId: LEAD });
  oneBooking(w);
});

test("her time was taken before she pays: no order, and the next time she picks is the one she pays for", async () => {
  const w = await world();
  w.cal.free = [LATER];
  const no = await w.order({ ...TAP, pick: CARD });
  assert.deepEqual([no.status, no.reply, no.later], [200, { state: "time_taken" }, 0], "and no yes to the Terms is stored");
  assert.deepEqual([w.made, w.fees(), w.t.rows("SELECT * FROM call_picks")], [[], [], []]);
  w.cal.free = [];
  assert.deepEqual((await w.order({ ...TAP, pick: CARD })).reply, { state: "time_taken" }, "nothing is free");
  w.cal.free = [LATER];
  const back = await paidFor(w, { ...CARD, slot: LATER });
  assert.equal((await w.book(back)).reply.start, LATER);
  oneBooking(w);
});

test("the time on her pay link was taken: she is told once, and her link then shows no time", async () => {
  const w = await world();
  await w.pick({ ...CARD, leadId: LEAD });
  w.cal.free = [LATER];
  assert.deepEqual((await w.order({ ...TAP, slot: SLOT })).reply, { state: "time_taken" });
  const now = (await w.access(ask)).reply;
  assert.deepEqual([now.state, "picked" in now, w.made], ["pay", false, []]);
});

test("Cal.com's list does not answer before she pays: she pays, and a time taken meanwhile opens the calendar on her fee", async () => {
  const w = await world();
  w.cal.free = null;
  const back = await paidFor(w, CARD);
  assert.equal(w.cal.freeLooks, 1);
  w.cal.says = 409;
  assert.deepEqual((await w.book(back)).reply, { state: "none" });
  const open = (await w.access(back)).reply;
  assert.deepEqual([open.state, open.paid, open.notBooked], ["open", true, "taken"]);
  // The fee is open, so another time needs no payment.
  w.cal.says = "ok";
  w.at.now += MINUTE_MS;
  assert.equal((await w.order({ ...TAP, pick: { ...CARD, slot: LATER } })).reply.state, "booking");
  assert.equal((await w.book(ask)).reply.start, LATER);
  assert.deepEqual([w.made.length, w.statuses()], [1, ["paid"]]);
});

test("her time passed while the page was open: no order, from the card and from her link, and Cal.com is not asked", async () => {
  for (const body of [{ pick: CARD }, { slot: SLOT }, { slot: "", pick: CARD }]) {
    const w = await world();
    w.at.now = Date.parse(SLOT);
    assert.deepEqual((await w.order({ ...TAP, ...body })).reply, { state: "time_taken" }, JSON.stringify(body));
    assert.deepEqual([w.made, w.cal.freeLooks], [[], 0]);
  }
  const w = await world();
  for (const pick of [{ ...CARD, slot: "soon" }, { ...CARD, slot: undefined }, "x", null]) {
    assert.equal((await w.order({ ...TAP, pick })).reply.state, "ready", "not a time: she picks after paying");
  }
});

test("her payment fails: nothing is booked, and when she pays on the same order her time is booked once", async () => {
  const w = await world();
  const { orderId } = (await w.order({ ...TAP, pick: CARD })).reply;
  await w.webhook(payment(orderId, { status: "FAILED" }));
  assert.equal(await w.state({ leadId: LEAD, orderId }), "not_paid");
  assert.deepEqual((await w.book({ leadId: LEAD, orderId })).reply, { state: "none" });
  assert.equal(w.calls.length, 0);
  w.at.now += MINUTE_MS;
  const back = await paidFor(w, CARD);
  assert.equal(back.orderId, orderId);
  assert.equal((await w.book(back)).reply.state, "booked");
  oneBooking(w);
});

test("she pays twice, on two payment pages: one fee, one to give back, one booking", async () => {
  const w = await world();
  const first = (await w.order({ ...TAP, pick: CARD })).reply.orderId as string;
  w.at.now += 16 * MINUTE_MS;
  const second = (await w.order({ ...TAP, pick: { ...CARD, slot: LATER } })).reply.orderId as string;
  assert.notEqual(second, first);
  await w.webhook(payment(second));
  await w.webhook(payment(first));
  for (const orderId of [first, second]) await w.book({ leadId: LEAD, orderId });
  assert.deepEqual(w.statuses().sort(), ["extra", "paid"]);
  assert.equal(w.calls[0].start, LATER, "the time she had last");
  oneBooking(w);
});

test("she pays in her UPI app, never comes back, and Cashfree's message is lost: the five-minute job books her time, once", async () => {
  const w = await world();
  const { orderId } = await paidFor(w, CARD);
  const { runCallFeeJobs } = await import("./jobs/call-fee.ts");
  const { bookOnFee } = await import("./book-on-fee.ts");
  const { readFeeOrder } = await import("./fee-cashfree.ts");
  const { defaultFlags } = await import("./automation-flags.ts");
  const poll = () => w.call(async () => {
    const r = await runCallFeeJobs({
      now: w.at.now, dryRun: false, takeSend: () => true, db: async () => w.at.db, sheet: { header: [], rows: [] },
      optedOut: async () => new Set(), messagesOff: new Set(), calBookings: new Map(), pollBookings: [],
    } as never, {
      readFlags: async () => defaultFlags(),
      readOrder: (id) => readFeeOrder(id),
      reconcile: async () => ({ decided: 0, sent: 0, failed: 0 }),
      bookPicked: async (leadId, id) => (await bookOnFee(leadId, id)).state,
      settleUnsure: async () => "late",
      send: async () => { throw new Error("no message is due"); },
      isConfigError: () => false,
    });
    return Response.json(r);
  });
  w.at.now += 4 * MINUTE_MS;
  await poll();
  assert.equal(w.calls.length, 0, "her own page has five minutes first");
  for (let i = 0; i < 3; i++) {
    w.at.now += 5 * MINUTE_MS;
    assert.equal((await poll()).reply.error, undefined);
  }
  assert.deepEqual([w.statuses(), w.calls[0].start], [["paid"], SLOT]);
  assert.equal(await w.state({ leadId: LEAD, orderId }), "booked");
  oneBooking(w);
});

// ── The time picker of /session-booked ──────────────────────────────────────

const PICKER = { leadId: LEAD, bookOnly: true, pick: { ...PICK, name: "", signals: { ...SIGNALS, owner_device: "1" } } };

test("the picker books on her open fee without the Terms, with her row's name and number and his device's mark", async () => {
  const w = await world();
  await w.webhook(payment(orderId()));
  const r = await w.order(PICKER);
  // Nothing is left for after the answer: no acceptance of the Terms is stored.
  assert.deepEqual([r.status, r.later, r.reply], [200, 0, { state: "booking", paid: true, firstName: "Test" }]);
  assert.equal((await w.book(ask)).reply.state, "booked");
  const sent = w.calls[0] as { attendee: Obj; metadata: Obj };
  assert.deepEqual([sent.attendee.name, sent.attendee.phoneNumber], [HER.Name, `+91${PHONE}`]);
  assert.deepEqual(sent.metadata, { leadId: LEAD, ...SIGNALS, owner_device: "1", recording_ok: "yes" });
  oneBooking(w);
  assert.deepEqual([w.made, w.alerts], [[], []]);
});

test("the answer to her tap was lost and she picks another time: that one is booked, unless Cal.com was asked for the first", async () => {
  const later = { ...PICKER, pick: { ...PICKER.pick, slot: LATER } };
  const w = await world();
  await w.webhook(payment(orderId()));
  for (const body of [PICKER, later]) assert.equal((await w.order(body)).reply.state, "booking");
  assert.equal((await w.book(ask)).reply.start, LATER);
  oneBooking(w);
  // Asked for already: her second tap changes nothing.
  const x = await world();
  await x.webhook(payment(orderId()));
  await x.order(PICKER);
  await x.book(ask);
  await x.order(later);
  assert.equal((await x.book(ask)).reply.start, PICK.slot);
  oneBooking(x);
  assert.deepEqual([w.made, x.made], [[], []]);
});

test("the picker without an open fee makes no order, with a yes to the Terms beside it too", async () => {
  const w = await world();
  for (const body of [PICKER, { ...PICKER, termsAccepted: true }]) {
    const r = await w.order(body);
    assert.deepEqual([r.status, r.later, r.reply.state], [200, 0, "pay"]);
  }
  assert.deepEqual([w.made, w.fees(), w.alerts], [[], [], []]);
});

test("only a real true is bookOnly: without it and without the Terms the answer is 400", async () => {
  const w = await world();
  for (const bookOnly of [undefined, false, "true", 1, null]) {
    assert.equal((await w.order({ ...PICKER, bookOnly })).status, 400, String(bookOnly));
  }
  assert.equal((await w.order({ bookOnly: true, pick: PICK })).status, 400, "no lead id");
  assert.deepEqual(w.made, []);
});

test("the picker sends a time that has passed or an email that is none: the fee stays open and nothing is booked", async () => {
  const w = await world();
  await w.webhook(payment(orderId()));
  for (const pick of [{ ...PICK, slot: new Date(NOW - SECOND).toISOString() }, { ...PICK, email: "no" }, {}, "x"]) {
    assert.equal((await w.order({ ...PICKER, pick })).reply.state, "open", JSON.stringify(pick));
  }
  assert.equal(await w.state(), "open");
  assert.deepEqual((await w.book(ask)).reply, { state: "none" });
  assert.deepEqual([w.calls, w.made, w.alerts], [[], [], []]);
});
