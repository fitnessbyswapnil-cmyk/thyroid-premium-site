/**
 * One woman from the pay button to her call, in the six ways a payment can go,
 * each with the switch books_offer off and on. The real routes are RUN over one
 * database: POST /api/call-fee/order, GET /api/booking-access, POST
 * /api/cashfree-webhook, POST /api/cal-webhook, GET /api/call-fee/schedule,
 * GET /api/books and GET /api/books/[book].
 *
 * What is held: the switch changes no order, no call to Cashfree by the routes
 * of the payment, no fee row and no event; one fee has one Schedule and never a
 * Purchase; the screen of /session-booked, and whether her books open.
 *
 * Replaced: Google Sheets, D1 (node:sqlite), the worker's static files,
 * after(), the clock, and fetch. Each route has its own tests in
 * lib/fee-state-live.test.ts, lib/fee-schedule.test.ts and lib/books.test.ts.
 * A fake woman only.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CALL_FEE } from "../app/lib/pricing.ts";
import { setFlag } from "./automation-flags.ts";
import { sealBook } from "./book-seal.ts";
import { BOOKS } from "./books.ts";
import { DAY_MS, FEE_VALID_MS, HOUR_MS, MINUTE_MS } from "./call-fee.ts";
import { actOnFee } from "./call-fee-store.ts";
import type { FeeState } from "./fee-state.ts";
import { LOADING, booksUnder, nextView } from "./session-booked-view.ts";
import { testDb } from "./test-support/d1.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** One sealed book and the key that opens it, both made for this run. */
const sealed = (async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]);
  return {
    key: JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey)),
    file: await sealBook(new TextEncoder().encode("%PDF").buffer as ArrayBuffer, await crypto.subtle.exportKey("jwk", pair.publicKey)),
  };
})();

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const FAKES: Record<string, string> = {
  "@opennextjs/cloudflare": dataModule(`export function getCloudflareContext() { return { env: { LEDGER: globalThis.__payFlow.db, ASSETS: globalThis.__payFlow.assets, BOOKS_KEY: globalThis.__payFlow.key } }; }`),
  "@/lib/google": dataModule(`export const google = { auth: { GoogleAuth: class {} }, sheets: () => globalThis.__payFlow.sheets };`),
  "next/server": dataModule(`
export class NextRequest extends Request {}
export class NextResponse extends Response { static json(body, init) { return Response.json(body, init); } }
export function after(fn) { globalThis.__payFlow.after.push(fn); }
`),
  "@/lib/booking-state-sheet": dataModule("export const applyBookingState = async () => {};"),
  "@/lib/booking-lead-score-sheet": dataModule("export const lookupSheetAnswers = async () => null;"),
  "@/lib/ideal-client-stamp-sheet": dataModule("export const stampIdealClientOnSheet = async () => null;"),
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
  var __payFlow: { db: unknown; assets: unknown; sheets: unknown; after: (() => unknown)[]; key: string };
}
Object.assign(process.env, {
  CASHFREE_WEBHOOK_SECRET: "kkkk", CASHFREE_APP_ID: "aaaa", CASHFREE_SECRET_KEY: "ssss", CAL_WEBHOOK_SECRET: "cccc",
  META_PIXEL_ID: "1", META_CAPI_TOKEN: "mmmm",
  GOOGLE_SERVICE_ACCOUNT_EMAIL: "bot@sheets.invalid", GOOGLE_PRIVATE_KEY: "none", GOOGLE_SHEETS_ID: "sheet-one",
});
for (const k of ["OWNER_ALERT_PHONE", "OWNER_TEST_PHONES", "OWNER_TEST_EMAILS"]) delete process.env[k];

// ── The world ───────────────────────────────────────────────────────────────

const NOW = Date.parse("2026-12-30T06:00:00.000Z");
const LEAD = "dq_1766900000000_aaaaaa";
const PHONE = "9000000001";
const HER: Record<string, string> = {
  Timestamp: "2026-12-29T06:00:00.000Z", "Lead ID": LEAD, Name: "Test Woman", Phone: PHONE, Email: "test@mail.invalid",
  Diagnosis: "Yes, hypothyroid and on medication", Timing: "Right away", Budget: "₹20,000 to ₹30,000", "Gate Outcome": "eligible",
};
const HEADER = [...Object.keys(HER), "Session Date", "Session Time", "Booking Status"];
while (HEADER.length < 96) HEADER.push(`Col ${HEADER.length + 1}`);
const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

type Obj = Record<string, unknown>;
type Handler = (req: Request, ctx?: { params: Promise<{ book: string }> }) => Promise<Response>;
type Order = { status: "ACTIVE" | "PAID"; amount: number; payment?: string };

async function world(booksOn: boolean) {
  const t = await testDb();
  for (const m of ["0001_init", "0004_settings", "0011_meta_send_claims", "0012_booking_hints"]) {
    t.sqlite.exec(readFileSync(join(ROOT, `migrations/${m}.sql`), "utf8"));
  }
  await setFlag("books_offer", booksOn, t.db);
  let now = NOW;
  const orders: Record<string, Order> = {};
  /** Every request to Cashfree, word for word. */
  const cashfree: string[] = [];
  const events: string[] = [];
  const seen: string[] = [];

  const grid = [HEADER, HEADER.map((h) => HER[h] ?? "")];
  const read = (range: string): string[][] => {
    const row = /^Leads!(\d+):(\d+)$/.exec(range);
    if (row) return [grid[Number(row[1]) - 1] ?? []];
    const col = /^Leads!([A-Z]+):([A-Z]+)$/.exec(range);
    assert.ok(col, `unexpected range ${range}`);
    return [grid.map((r) => r[colIndex(col[1])] ?? "")];
  };
  // It can only be read: a write to the sheet is a TypeError.
  const values = {
    async get(o: { range: string }) { return { data: { values: read(o.range) } }; },
    async batchGet(o: { ranges: string[] }) { return { data: { valueRanges: o.ranges.map((r) => ({ values: read(r) })) } }; },
  };
  const assets = {
    fetch: async (_url: string, init: { method: string }) =>
      new Response(init.method === "HEAD" ? null : (await sealed).file, { headers: { "content-type": "application/octet-stream" } }),
  };
  const fakeFetch = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (/^https:\/\/graph\.facebook\.com\/[^/]+\/1\/events/.test(url)) {
      const { data } = JSON.parse(String(init?.body)) as { data: { event_name: string; event_id: string }[] };
      events.push(...data.map((e) => `${e.event_name} ${e.event_id}`));
      return Response.json({ events_received: data.length });
    }
    const base = "https://api.cashfree.com/pg/orders";
    assert.ok(url.startsWith(base), `called ${url}`);
    cashfree.push(`${init?.method} ${url} ${String(init?.body ?? "")}`);
    if (init?.method === "POST") {
      const o = JSON.parse(String(init.body)) as { order_id: string; order_amount: number };
      orders[o.order_id] = { status: "ACTIVE", amount: o.order_amount };
      return Response.json({ payment_session_id: `session_${Object.keys(orders).length}` });
    }
    const [id, payments] = url.slice(base.length + 1).split("/");
    const o = orders[id];
    if (!o) return Response.json({}, { status: 404 });
    return Response.json(payments ? (o.payment ? [{ payment_status: o.payment }] : []) : { order_status: o.status, order_amount: o.amount });
  };

  /** Runs one request, then what it left for after the answer. */
  async function hit(file: string, method: "GET" | "POST", query = "", init: RequestInit = {}, book = ""): Promise<{ status: number; body: Obj | null }> {
    globalThis.__payFlow = { db: t.db, assets, sheets: { spreadsheets: { values } }, after: [], key: (await sealed).key };
    const realFetch = globalThis.fetch;
    globalThis.fetch = fakeFetch as typeof fetch;
    mock.timers.enable({ apis: ["Date"], now });
    const quiet = (["log", "warn", "error", "info"] as const).map((m) => mock.method(console, m, () => {}));
    try {
      // A name of its own for each world: a new server process, with an empty memory.
      const route = (await import(`../app/api/${file}/route.ts?books=${booksOn}`)) as Record<string, Handler>;
      const res = await route[method](new Request(`https://site.invalid/api/${file}${query}`, { method, ...init }), { params: Promise.resolve({ book }) });
      const text = await res.text();
      while (globalThis.__payFlow.after.length) await globalThis.__payFlow.after.shift()!();
      return { status: res.status, body: /json/.test(res.headers.get("content-type") ?? "") ? (JSON.parse(text) as Obj) : null };
    } finally {
      for (const c of quiet) c.mock.restore();
      mock.timers.reset();
      globalThis.fetch = realFetch;
    }
  }
  const signed = (key: string, text: string) => createHmac("sha256", key).update(text);

  /** She opens /session-booked. Notes the screen, whether her books may stand under it, and which books open. */
  async function visit(orderId = "") {
    const { body } = await hit("booking-access", "GET", `?${new URLSearchParams({ leadId: LEAD, ...(orderId && { order_id: orderId }) })}`);
    const view = nextView(LOADING, body as unknown as FeeState, now);
    const cashfreeBefore = cashfree.length;
    const opened: number[] = [];
    for (const b of BOOKS) opened.push((await hit("books/[book]", "GET", `?leadId=${LEAD}`, {}, b.key)).status);
    // A book asks on her tap on Open, not on the visit. Here only the visit's own requests are compared.
    cashfree.length = cashfreeBefore;
    assert.equal(new Set(opened).size, 1, "all four or none");
    if (["open", "expired", "booked", "pay"].includes(view.screen)) {
      // While she picks her time no book stands under it, so nothing takes her away from the times.
      const ended = body?.booksAll === true;
      const shelf = { open: null, expired: "all", booked: ended ? "after" : "first", pay: body?.why ? "after" : "all" }[view.screen as "open" | "expired" | "booked" | "pay"];
      assert.equal(booksUnder(view), opened[0] === 200 ? shelf : null, `${view.screen}: the shelf stands only where the books open`);
    }
    seen.push(`${view.screen}${body?.paid === true ? " paid" : ""} ${opened[0]}`);
  }
  async function tap(): Promise<string> {
    const { body } = await hit("call-fee/order", "POST", "", { body: JSON.stringify({ leadId: LEAD, termsAccepted: true }) });
    if (body?.state !== "ready") seen.push(`tap ${String(body?.state)}`);
    return String(body?.orderId ?? "");
  }
  /** Cashfree's own message about one order. */
  async function message(orderId: string, ok = true) {
    if (ok) orders[orderId].status = "PAID";
    else orders[orderId].payment = "FAILED";
    const text = JSON.stringify({
      type: ok ? "PAYMENT_SUCCESS_WEBHOOK" : "PAYMENT_FAILED_WEBHOOK",
      data: {
        order: { order_id: orderId, order_amount: CALL_FEE, order_currency: "INR" },
        payment: { payment_status: ok ? "SUCCESS" : "FAILED", payment_amount: CALL_FEE, payment_time: "2026-12-30T11:20:00+05:30" },
        customer_details: { customer_name: HER.Name, customer_phone: `+91${PHONE}`, customer_email: HER.Email },
      },
    });
    const { status } = await hit("cashfree-webhook", "POST", "", {
      body: text, headers: { "x-webhook-timestamp": "1", "x-webhook-signature": signed("kkkk", `1${text}`).digest("base64") },
    });
    assert.equal(status, 200);
  }
  /** She picks a time, and Cal.com tells the site twice. Returns what the booked page hears about its Schedule. */
  async function books(uid: string) {
    const text = JSON.stringify({
      triggerEvent: "BOOKING_CREATED",
      payload: {
        uid, type: "60min", startTime: new Date(now + 3 * DAY_MS).toISOString(), organizer: { email: "coach@site.invalid" },
        attendees: [{ name: HER.Name, email: HER.Email, phoneNumber: `+91${PHONE}` }], metadata: { leadId: LEAD },
      },
    });
    for (let i = 0; i < 2; i++) {
      const init = { body: text, headers: { "x-cal-signature-256": signed("cccc", text).digest("hex") } };
      assert.equal((await hit("cal-webhook", "POST", "", init)).status, 200);
    }
    return (await hit("call-fee/schedule", "GET", `?uid=${uid}`)).body?.schedule;
  }

  assert.deepEqual((await hit("books", "GET")).body, { on: booksOn });
  return {
    seen, events, visit, tap, message, books,
    wait: (ms: number) => { now += ms; },
    refund: (orderId: string) => actOnFee(t.db, { orderId, action: "refunded", now }),
    /** What must not depend on the switch. */
    record: () => ({
      seen, events, cashfree,
      fees: t.rows("SELECT * FROM call_fees ORDER BY created_at, order_id"),
      bookings: t.rows("SELECT * FROM call_fee_bookings ORDER BY uid"),
      payments: t.rows("SELECT * FROM payments"),
    }),
  };
}
type World = Awaited<ReturnType<typeof world>>;

// ── The six ways ────────────────────────────────────────────────────────────

/** Each page she sees is "<screen>[ paid] <status of her books>": 200 they open, 403 pay first, 503 try again. */
const CASES: { name: string; run: (w: World) => Promise<void>; seen: string[]; events: string[]; fees: string[]; orders: number }[] = [
  {
    name: "paid, then booked",
    run: async (w) => {
      await w.visit();
      const id = await w.tap();
      await w.message(id);
      await w.visit(id);
      assert.equal(await w.books("bk_Flow0001"), "send");
      await w.visit();
      w.wait(4 * DAY_MS);
      await w.visit();
    },
    seen: ["pay 403", "open paid 200", "booked 200", "pay 200"],
    events: ["Schedule schedule_bk_Flow0001"], fees: ["paid"], orders: 1,
  },
  {
    name: "failed, then paid on the same order",
    run: async (w) => {
      const id = await w.tap();
      await w.message(id, false);
      await w.visit(id);
      w.wait(MINUTE_MS);
      assert.equal(await w.tap(), id);
      await w.message(id);
      await w.visit(id);
    },
    seen: ["not_paid 403", "open paid 200"], events: [], fees: ["paid"], orders: 1,
  },
  {
    name: "closed halfway",
    run: async (w) => {
      const id = await w.tap();
      w.wait(5 * MINUTE_MS);
      await w.visit(id);
      await w.visit();
      w.wait(2 * DAY_MS);
      await w.visit();
    },
    seen: ["not_paid 403", "pay 403", "pay 403"], events: [], fees: ["created"], orders: 1,
  },
  {
    name: "paid twice, and the second given back",
    run: async (w) => {
      const first = await w.tap();
      w.wait(16 * MINUTE_MS);
      const second = await w.tap();
      await w.message(first);
      await w.message(second);
      await w.visit(second);
      await w.tap();
      assert.equal(await w.books("bk_Flow0002"), "send");
      await w.refund(second);
      await w.visit();
      assert.equal(await w.books("bk_Flow0003"), "no");
    },
    seen: ["open paid 200", "tap open", "booked 200"],
    events: ["Schedule schedule_bk_Flow0002"], fees: ["paid", "refunded"], orders: 2,
  },
  {
    name: "paid, and no time picked",
    run: async (w) => {
      await w.message(await w.tap());
      w.wait(DAY_MS);
      await w.visit();
      w.wait(FEE_VALID_MS);
      await w.visit();
      await w.tap();
    },
    seen: ["open paid 200", "expired 200", "tap expired"], events: [], fees: ["paid"], orders: 1,
  },
  {
    name: "back after a refund, then paid again",
    run: async (w) => {
      const id = await w.tap();
      await w.message(id);
      w.wait(HOUR_MS);
      await w.refund(id);
      // Cashfree is not asked about an order this old: the refunded fee alone opens her books.
      w.wait(2 * DAY_MS);
      await w.visit(id);
      await w.message(id);
      await w.visit();
      const again = await w.tap();
      await w.message(again);
      await w.visit(again);
      assert.equal(await w.books("bk_Flow0004"), "send");
    },
    seen: ["pay 200", "pay 200", "open paid 200"],
    events: ["Schedule schedule_bk_Flow0004"], fees: ["refunded", "paid"], orders: 2,
  },
];

for (const c of CASES) {
  test(`${c.name}: the same with the books offered and not, and one fee has one Schedule at most`, async () => {
    const records = [];
    for (const booksOn of [false, true]) {
      const w = await world(booksOn);
      await c.run(w);
      const r = w.record();
      assert.deepEqual([r.seen, r.events, r.fees.map((f) => f.status), r.payments], [c.seen, c.events, c.fees, []], `books ${booksOn ? "on" : "off"}`);
      const made = r.cashfree.filter((x) => x.startsWith("POST ")).map((x) => JSON.parse(x.slice(x.indexOf("{"))) as Obj);
      assert.deepEqual(made.map((o) => [o.order_id, o.order_amount]), r.fees.map((f) => [f.order_id, CALL_FEE]));
      assert.equal(made.length, c.orders);
      records.push(r);
    }
    assert.deepEqual(records[1], records[0]);
  });
}
