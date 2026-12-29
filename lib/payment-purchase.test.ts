/**
 * A confirmed Cashfree payment → one Purchase, run end to end on fakes: the
 * real webhook route, the real lib/payment-owner, lib/payment-purchase,
 * lib/record-sale-core, lib/program-sent, lib/meta-conversion and lib/ledger,
 * and the real /api/cron/meta-retry route. Replaced: Google Sheets (an
 * in-memory Leads tab), Meta (a recorder that answers like Meta, or not at all
 * while `meta.down` is on, and refuses every other address), D1 (node:sqlite
 * with the real migrations), next/server's after() (a list this file runs) and
 * the clock.
 * Made-up people only.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { paymentTimeMs } from "./cashfree-payload.ts";
import { RETRY_BATCH_SIZE } from "./ledger.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const FAKES: Record<string, string> = {
  "@opennextjs/cloudflare": dataModule(`export function getCloudflareContext() { return { env: { LEDGER: globalThis.__payFakes.ledger } }; }`),
  "@/lib/google": dataModule(`export const google = { auth: { GoogleAuth: class {} }, sheets: () => { globalThis.__payFakes.opened++; return globalThis.__payFakes.sheets; } };`),
  // The admin library, as the retry route imports it.
  "../../admin/_lib": dataModule(`
export const SHEET_NAME = "Leads";
export function checkAdminKey() { return false; }
export async function getSheetsClient() { globalThis.__payFakes.opened++; return { sheets: globalThis.__payFakes.sheets, sheetId: "sheet-one" }; }
`),
  "next/server": dataModule(`
export class NextRequest extends Request {}
export class NextResponse extends Response { static json(body, init) { return Response.json(body, init); } }
export function after(fn) { globalThis.__payFakes.after.push(fn); }
`),
};
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (FAKES[specifier]) return { url: FAKES[specifier], shortCircuit: true };
    if (specifier.startsWith("@/")) {
      const base = join(ROOT, specifier.slice(2));
      const file = [base, `${base}.ts`, join(base, "index.ts")].find((f) => existsSync(f) && statSync(f).isFile());
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

declare global {
  var __payFakes: { sheets: unknown; ledger: unknown; after: (() => Promise<void>)[]; opened: number };
}

// ── The world ───────────────────────────────────────────────────────────────

const NOW = Date.parse("2026-12-12T06:30:00.000Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const HEADER: string[] = [
  "Timestamp", "Lead ID", "Name", "Phone", "Email", "City", "Age", "Goal", "Q8", "Q9",
  "Q10", "Q11", "Q12", "Q13", "Q14", "Q15", "Status", "Payment Date", "Booking Status", "Session Date",
  "FBclid", "FBC", "FBP", "Visitor ID", "Paid", "Paid Amount", "Paid At", "Payment Ref", "Rail", "Closed ₹", "Programme Value",
  "Programme Collected", "Programme Closed At", "Payment Plan", "Meta Sent", "DM Present",
];
while (HEADER.length < 96) HEADER.push(`Col ${HEADER.length + 1}`);

type Cells = Record<string, string>;
const rowOf = (cells: Cells) => HEADER.map((title) => cells[title] ?? "");
const ASHA: Cells = { Timestamp: "2026-12-08T05:30:00.000Z", "Lead ID": "dq_asha", Name: "Asha Sample", Phone: "9811100001", Email: "asha@mail.in", City: "Pune", Status: "booked" };
const BINA: Cells = { ...ASHA, "Lead ID": "dq_bina", Name: "Bina Sample", Phone: "9811100002", Email: "bina@mail.in" };

const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

function fakeSheet(rows: Cells[]) {
  const grid: string[][] = [[...HEADER], ...rows.map(rowOf)];
  const readRange = (range: string): string[][] => {
    const rows = /^Leads!(\d+):(\d+)$/.exec(range);
    if (rows) return [[...(grid[Number(rows[1]) - 1] ?? [])]];
    const cols = /^Leads!([A-Z]+):([A-Z]+)$/.exec(range);
    if (cols) return grid.map((r) => [r[colIndex(cols[1])] ?? ""]);
    const cell = /^Leads!([A-Z]+)(\d+)$/.exec(range);
    assert.ok(cell, `unexpected range ${range}`);
    return [[grid[Number(cell[2]) - 1]?.[colIndex(cell[1])] ?? ""]];
  };
  const write = (range: string, value: string) => {
    const cell = /^Leads!([A-Z]+)(\d+)$/.exec(range);
    assert.ok(cell, `unexpected write ${range}`);
    grid[Number(cell[2]) - 1][colIndex(cell[1])] = value;
  };
  const values = {
    async get(o: { range: string }) { return { data: { values: readRange(o.range) } }; },
    async batchGet(o: { ranges: string[]; majorDimension?: string }) {
      const flip = (v: string[][]) => (o.majorDimension === "COLUMNS" ? [v.map((r) => r[0])] : v);
      return { data: { valueRanges: o.ranges.map((r) => ({ values: flip(readRange(r)) })) } };
    },
    async batchUpdate(o: { requestBody: { data: { range: string; values: string[][] }[] } }) {
      for (const d of o.requestBody.data) write(d.range, String(d.values[0][0]));
      return { data: {} };
    },
    async update(o: { range: string; requestBody: { values: string[][] } }) { write(o.range, String(o.requestBody.values[0][0])); return { data: {} }; },
    async append(o: { requestBody: { values: string[][] } }) { grid.push(o.requestBody.values[0].map(String)); return { data: {} }; },
  };
  const sheets = { spreadsheets: { values, async get() { return { data: { sheets: [{ properties: { title: "Leads", sheetId: 0, gridProperties: { columnCount: 200 } } }] } }; } } };
  return {
    sheets,
    all: () => structuredClone(grid),
    cell: (row: number, title: string) => grid[row - 1]?.[HEADER.indexOf(title)] ?? "",
    set: (row: number, title: string, value: string) => { grid[row - 1][HEADER.indexOf(title)] = value; },
  };
}

type Sqlite = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

function fakeLedger() {
  const sql = new DatabaseSync(":memory:");
  for (const m of ["0001_init.sql", "0011_meta_send_claims.sql"]) sql.exec(readFileSync(join(ROOT, "migrations", m), "utf8"));
  const prepare = (query: string) => {
    let params: unknown[] = [];
    const stmt = {
      bind(...v: unknown[]) { params = v; return stmt; },
      async first() { return sql.prepare(query).get(...params) ?? null; },
      async all() { return { results: sql.prepare(query).all(...params) }; },
      async run() { return { meta: { changes: Number(sql.prepare(query).run(...params).changes) } }; },
    };
    return stmt;
  };
  return {
    db: { prepare, async batch(s: ReturnType<typeof prepare>[]) { return Promise.all(s.map((x) => x.run())); } },
    events: () => sql.prepare("SELECT event_id, status FROM meta_events ORDER BY event_id").all().map((r) => Object.values(r as object).join(" ")),
    addEvent: (id: string, status: string, testCode: string | null = null, name = "Purchase", payload: object = {}) =>
      void sql
        .prepare("INSERT INTO meta_events (event_id, event_name, status, attempts, payload_json, test_code, created_at, next_retry_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?)")
        .run(id, name, status, JSON.stringify(payload), testCode, NOW, status === "failed" && !testCode ? NOW : null),
    payments: () => sql.prepare("SELECT order_ref, lead_id, amount, status, paid_at FROM payments ORDER BY rowid").all().map((r) => ({ ...(r as object) })) as { order_ref: string; lead_id: string | null; paid_at: number }[],
  };
}

process.env.CASHFREE_WEBHOOK_SECRET = "kkkk";
process.env.CRON_SECRET = "cccc";
process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = "bot@sheets.invalid";
process.env.GOOGLE_PRIVATE_KEY = "none";
process.env.GOOGLE_SHEETS_ID = "sheet-one";
process.env.META_PIXEL_ID = "1111111111";
process.env.OWNER_TEST_EMAILS = "owner@mail.in";
delete process.env.META_TEST_EVENT_CODE;
delete process.env.OWNER_TEST_PHONES;
delete process.env.CASHFREE_LINK_WEBHOOK_SECRET;
delete process.env.AUTOMATION_JOBS;

type MetaEvent = { event_name: string; event_id: string; event_time: number; custom_data: { value: number; currency: string } };

const customer = (who: Cells) => ({ customer_name: who.Name, customer_phone: `+91${who.Phone}`, customer_email: who.Email });

function world(rows: Cells[]) {
  const sheet = fakeSheet(rows);
  const ledger = fakeLedger();
  /** What Meta accepted. */
  const meta: MetaEvent[] = [];
  /** The event id of every request, answered or not. */
  const asked: string[] = [];
  /** Every address called. */
  const called: string[] = [];
  const at = { now: NOW, metaDown: false, noLedger: false };
  const realFetch = globalThis.fetch;

  async function inWorld<T>(fn: () => Promise<T>): Promise<T> {
    globalThis.__payFakes = { sheets: sheet.sheets, ledger: at.noLedger ? undefined : ledger.db, after: [], opened: 0 };
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      called.push(String(input));
      assert.ok(String(input).startsWith("https://graph.facebook.com/"), `called ${String(input)}`);
      const { data } = JSON.parse(String(init?.body)) as { data: MetaEvent[] };
      asked.push(...data.map((e) => e.event_id));
      if (at.metaDown) throw new DOMException("The operation timed out.", "TimeoutError");
      meta.push(...data);
      return Response.json({ events_received: 1, fbtrace_id: "t" });
    }) as typeof fetch;
    mock.timers.enable({ apis: ["Date"], now: at.now });
    try {
      const out = await fn();
      for (const job of globalThis.__payFakes.after) await job();
      return out;
    } finally {
      mock.timers.reset();
      globalThis.fetch = realFetch;
    }
  }

  /** One webhook from Cashfree, signed with `key`, and what the route did with it. */
  const send = (event: object, key = "kkkk") =>
    inWorld(async () => {
      const { POST } = (await import("../app/api/cashfree-webhook/route.ts")) as unknown as { POST: (req: Request) => Promise<Response> };
      const body = JSON.stringify(event);
      const logs: string[] = [];
      const consoles = (["log", "warn", "error", "info"] as const).map((m) => mock.method(console, m, (...a: unknown[]) => void logs.push(a.map(String).join(" "))));
      try {
        const res = await POST(new Request("https://site.invalid/api/cashfree-webhook", {
          method: "POST",
          headers: { "x-webhook-timestamp": "1", "x-webhook-signature": createHmac("sha256", key).update(`1${body}`).digest("base64") },
          body,
        }));
        const { opened, after } = globalThis.__payFakes;
        return { status: res.status, reply: await res.json(), logs, opened, later: after.length };
      } finally {
        for (const c of consoles) c.mock.restore();
      }
    });

  const pay = async (o: { ref: string; amount: number; by?: Cells; paidAt?: string | null; currency?: string }) => {
    const by = o.by ?? ASHA;
    const paidAt = o.paidAt === undefined ? new Date(at.now - HOUR).toISOString() : o.paidAt;
    const { status, reply } = await send({
      type: "PAYMENT_SUCCESS_WEBHOOK",
      data: {
        order: { order_id: o.ref, order_amount: o.amount, order_currency: o.currency ?? "INR" },
        payment: { payment_status: "SUCCESS", payment_amount: o.amount, ...(paidAt ? { payment_time: paidAt } : {}) },
        customer_details: customer(by),
      },
    });
    assert.equal(status, 200);
    return reply;
  };

  /** His tap on the desk, through the recorder /api/admin/mark uses. */
  const mark = (row: number, who: Cells, amount: number, collected = 0) =>
    inWorld(async () => {
      const { recordProgrammeSale } = await import("./record-sale-core.ts");
      const reply = await recordProgrammeSale(
        {
          row, sent: { leadId: who["Lead ID"], phoneLast4: who.Phone.slice(-4) },
          amount, collected, value: String(amount), rail: "cashfree", paidAtMs: at.now - HOUR, nowMs: at.now, recordOnly: false,
        },
        { sheetName: "Leads", open: async () => ({ sheets: sheet.sheets as never, sheetId: "sheet-one" }) },
      );
      return (reply.body as { meta?: { status: string } }).meta?.status;
    });

  /** The 15-minute job, `minutes` later, through its own route. `opened`: how often it opened the sheet. */
  const retry = (minutes = 16) => {
    at.now += minutes * 60_000;
    return inWorld(async () => {
      const { GET } = (await import("../app/api/cron/meta-retry/route.ts")) as unknown as { GET: (req: Request) => Promise<Response> };
      const res = await GET(new Request("https://site.invalid/api/cron/meta-retry", { headers: { authorization: "Bearer cccc" } }));
      assert.equal(res.status, 200);
      const { sent, failed, dead } = (await res.json()) as Record<string, number>;
      return { sent, failed, dead, opened: globalThis.__payFakes.opened };
    });
  };
  return { sheet, ledger, meta, asked, called, at, send, pay, mark, retry };
}

let n = 0;
const ref = () => `order_${++n}`;

// ── One clear match: one Purchase, the same day, for what she really paid ───

test("₹20,000 from one woman: one Purchase, her lead id, the amount and the time she paid", async () => {
  const w = world([BINA, ASHA]);
  const paidAt = "2026-12-11T18:05:09+05:30";
  const order = ref();
  await w.pay({ ref: order, amount: 20000, paidAt });
  assert.equal(w.meta.length, 1);
  const [e] = w.meta;
  assert.deepEqual([e.event_name, e.event_id, e.custom_data.value, e.custom_data.currency], ["Purchase", "program_dq_asha", 20000, "INR"]);
  assert.equal(e.event_time, Date.parse(paidAt) / 1000);
  assert.match(w.sheet.cell(3, "Meta Sent"), /\|Purchase\|20000\|program_dq_asha$/);
  assert.equal(w.sheet.cell(2, "Meta Sent"), "");
  // The agreed price stays his to enter.
  assert.equal(w.sheet.cell(3, "Closed ₹"), "");
  assert.deepEqual(w.ledger.payments().map((p) => [p.order_ref, p.lead_id, p.paid_at]), [[order, "dq_asha", Date.parse(paidAt)]]);
});

test("₹10,000 counts and ₹9,999 does not", async () => {
  const at = world([ASHA]);
  await at.pay({ ref: ref(), amount: 10000 });
  assert.deepEqual(at.meta.map((e) => e.custom_data.value), [10000]);
  const under = world([ASHA]);
  await under.pay({ ref: ref(), amount: 9999 });
  assert.deepEqual(under.meta, []);
  assert.equal(under.sheet.cell(2, "Paid Amount"), "9999", "still recorded");
});

// ── The two /premium-plans forms: nothing at all ────────────────────────────

/** Every way Cashfree tells of a payment on a plan form, from a woman who is in the Leads tab. */
const planEvents = (form: string, number: number, amount: number): [string, object][] => {
  const paid = (order: object, status = "SUCCESS") => ({
    type: `PAYMENT_${status}_WEBHOOK`,
    data: {
      order: { order_amount: amount, order_currency: "INR", order_tags: null, ...order },
      payment: { cf_payment_id: "5114910", payment_status: status, payment_amount: amount, payment_time: new Date(NOW - HOUR).toISOString() },
      customer_details: customer(ASHA),
    },
  });
  return [
    ["by its order id", paid({ order_id: `CFPay_${form}_ab12` })],
    ["by the form's number, on an id with no form name", paid({ order_id: "CFPay_x7Qm_ab12", order_tags: { cf_form_id: String(number) } })],
    ["as the payment form's own webhook", {
      type: "PAYMENT_FORM_ORDER_WEBHOOK",
      data: {
        form: { form_id: form, cf_form_id: number, form_url: `https://payments.cashfree.com/forms/${form}`, form_currency: "INR" },
        order: { order_id: "CFPay_x7Qm_ab13", order_amount: amount, order_status: "PAID", transaction_id: 5114910, customer_details: customer(ASHA) },
      },
    }],
    ["failed", paid({ order_id: `CFPay_${form}_ab14` }, "FAILED")],
    ["refunded", { type: "REFUND_STATUS_WEBHOOK", data: { refund: { order_id: `CFPay_${form}_ab12`, refund_amount: amount, refund_status: "SUCCESS" } } }],
  ];
};
const PLAN_FORMS: [string, number, number][] = [["fat-loss-5900", 427825742, 5900], ["fat-loss-7900", 427825971, 7900]];

test("a payment on a /premium-plans form leaves no trace, though she is in the Leads tab: 200 and one line without her", async () => {
  for (const [form, number, amount] of PLAN_FORMS) {
    for (const [how, event] of planEvents(form, number, amount)) {
      const w = world([BINA, ASHA]);
      const before = w.sheet.all();
      for (const time of ["first", "repeated"]) {
        const why = `${form} ${how}, ${time}`;
        const { logs, ...did } = await w.send(event);
        assert.deepEqual(did, { status: 200, reply: { ok: true, ignored: "plan_form" }, opened: 0, later: 0 }, why);
        assert.equal(logs.length, 1, why);
        assert.doesNotMatch(logs[0], /\d|CFPay|asha|sample|mail\.in/i, why);
        assert.deepEqual(w.sheet.all(), before, why);
        assert.deepEqual([w.ledger.payments(), w.ledger.events(), w.called], [[], [], []], why);
      }
    }
  }
});

test("a plan event with a bad signature is a 401, and with no secret set a 503", async () => {
  const [, event] = planEvents(...PLAN_FORMS[0])[0];
  assert.equal((await world([ASHA]).send(event, "wrong")).status, 401);
  delete process.env.CASHFREE_WEBHOOK_SECRET;
  try {
    assert.equal((await world([ASHA]).send(event)).status, 503);
  } finally {
    process.env.CASHFREE_WEBHOOK_SECRET = "kkkk";
  }
});

test("a plan's price on another form, or on an id that names no form, is recorded as before", async () => {
  for (const order of ["CFPay_thyroid_ab21", "CFPay_x7Qm_ab22"]) {
    const w = world([ASHA]);
    await w.pay({ ref: order, amount: 5900 });
    assert.deepEqual([w.sheet.cell(2, "Paid"), w.sheet.cell(2, "Paid Amount"), w.sheet.cell(2, "Payment Ref")], ["Y", "5900", order]);
    assert.deepEqual(w.ledger.payments().map((p) => [p.order_ref, p.lead_id]), [[order, "dq_asha"]]);
    assert.deepEqual(w.called, []);
  }
});

test("₹10,000 or more on a programme form is one Purchase", async () => {
  for (const order of ["CFPay_PersonalizThyroid_Fat_Lo_ab15", "CFPay_thyroid_ab16"]) {
    const w = world([ASHA]);
    await w.pay({ ref: order, amount: 10000 });
    assert.deepEqual(w.meta.map((e) => e.event_id), ["program_dq_asha"], order);
  }
});

// ── Never twice ─────────────────────────────────────────────────────────────

test("two parts: one Purchase, on the first part", async () => {
  const w = world([ASHA]);
  await w.pay({ ref: ref(), amount: 10000 });
  w.at.now += 3 * DAY;
  await w.pay({ ref: ref(), amount: 10000 });
  assert.deepEqual(w.meta.map((e) => e.custom_data.value), [10000]);
  assert.equal(w.sheet.cell(2, "Paid Amount"), "20000");
});

test("Cashfree repeats a message: nothing more is sent", async () => {
  const w = world([ASHA]);
  const order = ref();
  await w.pay({ ref: order, amount: 20000 });
  await w.pay({ ref: order, amount: 20000 });
  assert.equal(w.meta.length, 1);
});

test("she filled the quiz twice: one Purchase, and every row of hers carries the stamp", async () => {
  const w = world([ASHA, BINA, { ...ASHA, "Lead ID": "dq_asha2" }]);
  await w.pay({ ref: ref(), amount: 20000 });
  assert.equal(w.meta.length, 1);
  assert.notEqual(w.sheet.cell(2, "Meta Sent"), "");
  assert.equal(w.sheet.cell(4, "Meta Sent"), w.sheet.cell(2, "Meta Sent"));
  assert.equal(w.sheet.cell(3, "Meta Sent"), "", "not on another woman's row");
});

test("a sale already recorded, sent, or paid on any row that could be hers stops the send", async () => {
  const again = { ...ASHA, "Lead ID": "dq_asha0" };
  const cases: [string, Cells][] = [
    ["sent", { ...again, "Meta Sent": "2026-10-01T00:00:00.000Z|Purchase|20000|program_dq_asha0" }],
    ["his choice not to send", { ...again, "Meta Sent": "2026-10-01T00:00:00.000Z|record_only|20000|x" }],
    ["closed", { ...again, "Closed ₹": "₹20,000" }],
    ["programme value", { ...again, "Programme Value": "20000" }],
    ["an earlier payment of that size", { ...again, Paid: "Y", "Paid Amount": "15000", "Paid At": "2026-10-01T00:00:00.000Z", "Payment Ref": "order_old" }],
    ["the same email under another phone", { ...again, Phone: "9811100009", "Closed ₹": "20000" }],
  ];
  for (const [why, old] of cases) {
    const w = world([old, ASHA]);
    await w.pay({ ref: ref(), amount: 20000 });
    assert.deepEqual(w.meta, [], why);
  }
});

test("the desk's button and the payment never both send, whichever comes first, on any row of hers", async () => {
  const again = { ...ASHA, "Lead ID": "dq_asha2" };
  const paidFirst = world([ASHA, again]);
  await paidFirst.pay({ ref: ref(), amount: 10000 });
  assert.equal(await paidFirst.mark(2, ASHA, 20000, 10000), "already_sent");
  assert.equal(await paidFirst.mark(3, again, 20000, 10000), "already_sent");
  assert.equal(paidFirst.meta.length, 1);
  assert.equal(paidFirst.sheet.cell(2, "Closed ₹"), "20000", "the agreed price is recorded");

  const markedFirst = world([ASHA, again]);
  assert.equal(await markedFirst.mark(2, ASHA, 20000, 10000), "sent");
  await markedFirst.pay({ ref: ref(), amount: 10000 });
  assert.deepEqual(markedFirst.meta.map((e) => e.custom_data.value), [10000], "a part payment sends what she paid, not the full price");
});

// ── One Purchase per woman, whoever sends it and whenever it arrives ─────────

const ASHA2: Cells = { ...ASHA, "Lead ID": "dq_asha2" };

test("the payment's send times out, the retry delivers it, then he marks her other row: one Purchase, and every row of hers is stamped", async () => {
  // The payment is written on her newest row, so the sale goes out from there.
  const w = world([ASHA, BINA, ASHA2]);
  w.at.metaDown = true;
  await w.pay({ ref: ref(), amount: 20000 });
  assert.deepEqual([w.meta.length, w.ledger.events()], [0, ["program_dq_asha2 failed"]]);

  w.at.metaDown = false;
  assert.equal((await w.retry()).sent, 1);
  assert.equal(await w.mark(2, ASHA, 20000), "already_sent");
  assert.deepEqual(w.asked, ["program_dq_asha2", "program_dq_asha2"], "the send that timed out and its retry, under one id");
  assert.equal(w.meta.length, 1);
  assert.deepEqual(w.ledger.events(), ["program_dq_asha2 sent"]);

  assert.match(w.sheet.cell(4, "Meta Sent"), /^2026-12-12T06:46:00\.000Z\|Purchase\|20000\|program_dq_asha2$/);
  assert.equal(w.sheet.cell(2, "Meta Sent"), w.sheet.cell(4, "Meta Sent"));
  assert.equal(w.sheet.cell(3, "Meta Sent"), "", "not on another woman's row");
});

test("he marks her other row before the retry has worked: nothing new is sent, the retry delivers the one Purchase and stamps both rows", async () => {
  const w = world([ASHA, ASHA2]);
  w.at.metaDown = true;
  await w.pay({ ref: ref(), amount: 20000 });
  w.at.metaDown = false;
  assert.equal(await w.mark(2, ASHA, 20000), "in_flight");
  assert.equal(w.sheet.cell(2, "Closed ₹"), "20000", "his sale is recorded");
  assert.deepEqual([w.meta.length, w.sheet.cell(2, "Meta Sent")], [0, ""]);

  assert.equal((await w.retry()).sent, 1);
  assert.deepEqual(w.meta.map((e) => e.event_id), ["program_dq_asha2"]);
  for (const row of [2, 3]) assert.match(w.sheet.cell(row, "Meta Sent"), /\|Purchase\|20000\|program_dq_asha2$/);
  assert.equal(await w.mark(2, ASHA, 20000), "already_sent");
  assert.deepEqual(w.ledger.events(), ["program_dq_asha2 sent"]);
});

test("a sale he marks is stamped on every row of hers, a row with her email and no phone included", async () => {
  const w = world([ASHA, { ...ASHA2, Phone: "" }, BINA, { ...ASHA, "Lead ID": "dq_asha3", Email: "other@mail.in" }]);
  assert.equal(await w.mark(2, ASHA, 20000), "sent");
  for (const row of [3, 5]) assert.equal(w.sheet.cell(row, "Meta Sent"), w.sheet.cell(2, "Meta Sent"));
  assert.equal(w.sheet.cell(4, "Meta Sent"), "");
});

test("a stamp on another row of hers stops the sale he marks, whatever it says", async () => {
  for (const stamp of ["2026-10-01T00:00:00.000Z|Purchase|20000|program_dq_asha", "2026-10-01T00:00:00.000Z|record_only|20000|program_dq_asha"]) {
    const w = world([{ ...ASHA, "Meta Sent": stamp }, ASHA2]);
    assert.equal(await w.mark(3, ASHA2, 20000), "already_sent");
    assert.deepEqual(w.asked, []);
    assert.equal(w.sheet.cell(2, "Meta Sent"), stamp);
  }
});

test("a Purchase the ledger holds for another row of hers stops a new one in every state; one from Test Events does not", async () => {
  const cases: [string, string | null, string][] = [
    ["sent", null, "already_sent"],
    ["failed", null, "in_flight"],
    ["dead", null, "given_up_on_other_row"],
    ["sent", "TEST11111", "sent"],
    ["failed", "TEST11111", "sent"],
  ];
  for (const [state, testCode, answer] of cases) {
    const w = world([ASHA, ASHA2]);
    w.ledger.addEvent("program_dq_asha", state, testCode);
    assert.equal(await w.mark(3, ASHA2, 20000), answer, `${state} ${testCode ?? "live"}`);
    assert.deepEqual(w.asked, answer === "sent" ? ["program_dq_asha2"] : [], `${state} ${testCode ?? "live"}`);
  }
});

test("two women who share an email are two sales, stamped or still waiting in the ledger", async () => {
  const one = { ...ASHA, Email: "home@mail.in" };
  const two = { ...BINA, Email: "home@mail.in" };
  const w = world([one, two]);
  assert.equal(await w.mark(2, one, 20000), "sent");
  assert.equal(w.sheet.cell(3, "Meta Sent"), "");
  assert.equal(await w.mark(3, two, 20000), "sent");
  assert.deepEqual(w.asked, ["program_dq_asha", "program_dq_bina"]);

  const waiting = world([one, two]);
  waiting.at.metaDown = true;
  assert.equal(await waiting.mark(2, one, 20000), "capi_failed");
  waiting.at.metaDown = false;
  assert.equal(await waiting.mark(3, two, 20000), "sent");
  assert.equal((await waiting.retry()).sent, 1);
  assert.deepEqual(waiting.meta.map((e) => e.event_id), ["program_dq_bina", "program_dq_asha"]);
  assert.match(waiting.sheet.cell(3, "Meta Sent"), /program_dq_bina$/, "her own stamp, not the other woman's");
});

test("two women share an email and a third row has only that email: it is neither's, so each sale still goes out", async () => {
  const one = { ...ASHA, Email: "home@mail.in" };
  const two = { ...BINA, Email: "home@mail.in" };
  const w = world([one, { ...ASHA2, Phone: "", Email: "home@mail.in" }, two]);
  assert.equal(await w.mark(2, one, 20000), "sent");
  assert.equal(w.sheet.cell(3, "Meta Sent"), "", "whose it is cannot be told");
  assert.equal(await w.mark(4, two, 20000), "sent");
  assert.deepEqual(w.asked, ["program_dq_asha", "program_dq_bina"]);
});

test("a sale Meta already has under another row of hers is stamped on the row he marks, so the desk does not ask for it again", async () => {
  const stamp = "2026-12-11T00:00:00.000Z|Purchase|20000|program_dq_asha";
  const bySheet = world([{ ...ASHA, "Meta Sent": stamp }, ASHA2, BINA]);
  assert.equal(await bySheet.mark(3, ASHA2, 20000), "already_sent");
  assert.equal(bySheet.sheet.cell(3, "Meta Sent"), stamp);
  assert.equal(bySheet.sheet.cell(4, "Meta Sent"), "", "not on another woman's row");

  // The first send landed, and its stamp never reached the sheet.
  const byLedger = world([ASHA, ASHA2]);
  assert.equal(await byLedger.mark(2, ASHA, 20000), "sent");
  byLedger.sheet.set(2, "Meta Sent", "");
  byLedger.sheet.set(3, "Meta Sent", "");
  assert.equal(await byLedger.mark(3, ASHA2, 20000), "already_sent");
  for (const row of [2, 3]) assert.match(byLedger.sheet.cell(row, "Meta Sent"), /\|Purchase\|20000\|program_dq_asha$/);
  assert.deepEqual(byLedger.asked, ["program_dq_asha"]);

  // Still on its way, or given up: Meta does not have it, so no stamp.
  for (const state of ["failed", "dead"]) {
    const w = world([ASHA, ASHA2]);
    w.ledger.addEvent("program_dq_asha", state, null);
    await w.mark(3, ASHA2, 20000);
    assert.equal(w.sheet.cell(3, "Meta Sent"), "", state);
  }
});

test("the same row marked again after a failed send goes out under its own id, as before", async () => {
  const w = world([ASHA, ASHA2]);
  w.at.metaDown = true;
  assert.equal(await w.mark(2, ASHA, 20000), "capi_failed");
  w.at.metaDown = false;
  assert.equal(await w.mark(2, ASHA, 20000), "sent");
  assert.deepEqual(w.asked, ["program_dq_asha", "program_dq_asha"]);
  assert.equal(w.sheet.cell(3, "Meta Sent"), w.sheet.cell(2, "Meta Sent"));
});

test("without the ledger, or with a sheet read that fails, a sale he marks is sent as before", async () => {
  const off = world([ASHA, ASHA2]);
  off.at.noLedger = true;
  assert.equal(await off.mark(3, ASHA2, 20000), "sent");

  const broken = world([ASHA, ASHA2]);
  const real = broken.sheet.sheets.spreadsheets.values.batchGet;
  broken.sheet.sheets.spreadsheets.values.batchGet = async (o) => {
    if (o.majorDimension === "COLUMNS") throw new Error("Sheets is down");
    return real(o);
  };
  assert.equal(await broken.mark(3, ASHA2, 20000), "sent");
  assert.match(broken.sheet.cell(3, "Meta Sent"), /program_dq_asha2$/);
});

test("the owner's own test under a Test Events code goes out from each new row of his", async () => {
  const his = { ...ASHA, Email: "owner@mail.in" };
  process.env.META_TEST_EVENT_CODE = "TEST11111";
  try {
    const w = world([{ ...his, "Meta Sent": "2026-12-01T00:00:00.000Z|Purchase|20000|program_dq_asha" }, { ...his, "Lead ID": "dq_asha2" }]);
    assert.equal(await w.mark(3, ASHA2, 20000), "sent");
    assert.deepEqual(w.asked, ["program_dq_asha2"]);
  } finally {
    delete process.env.META_TEST_EVENT_CODE;
  }
});

// ── The retry job and the sheet ─────────────────────────────────────────────

test("the retry job opens the sheet only when it delivered a Purchase", async () => {
  const idle = world([ASHA]);
  assert.deepEqual(await idle.retry(), { sent: 0, failed: 0, dead: 0, opened: 0 });

  const other = world([ASHA]);
  other.ledger.addEvent("call_uid1", "failed", null, "CallHeld", { event_name: "CallHeld", event_id: "call_uid1", event_time: NOW / 1000, action_source: "phone_call", user_data: {} });
  assert.deepEqual(await other.retry(), { sent: 1, failed: 0, dead: 0, opened: 0 });

  const down = world([ASHA]);
  down.at.metaDown = true;
  await down.pay({ ref: ref(), amount: 20000 });
  assert.deepEqual(await down.retry(), { sent: 0, failed: 1, dead: 0, opened: 0 });
  assert.equal(down.sheet.cell(2, "Meta Sent"), "");
});

test("a run that delivers two sales stamps both in one opening of the sheet, inside the 50 calls a run may make", async () => {
  const w = world([ASHA, ASHA2, BINA]);
  w.at.metaDown = true;
  await w.pay({ ref: ref(), amount: 20000 });
  await w.pay({ ref: ref(), amount: 15000, by: BINA });
  w.at.metaDown = false;
  const { values } = w.sheet.sheets.spreadsheets;
  const { get, batchGet, batchUpdate } = values;
  const calls: string[] = [];
  values.get = (o) => { calls.push("get"); return get(o); };
  values.batchGet = (o) => { calls.push("batchGet"); return batchGet(o); };
  values.batchUpdate = (o) => { calls.push("batchUpdate"); return batchUpdate(o); };
  assert.deepEqual(await w.retry(), { sent: 2, failed: 0, dead: 0, opened: 1 });
  assert.deepEqual([2, 3, 4].map((row) => w.sheet.cell(row, "Meta Sent").split("|").slice(2).join(" ")), ["20000 program_dq_asha2", "20000 program_dq_asha2", "15000 program_dq_bina"]);

  assert.deepEqual(calls, ["get", "batchGet", "batchUpdate"]);
  const { RETRY_STAMP_CALLS } = await import("./program-sent.ts");
  assert.equal(RETRY_STAMP_CALLS, calls.length + 1, "and the token");
  // The run's own calls, as lib/ledger RETRY_BATCH_SIZE counts them.
  assert.ok(4 + RETRY_BATCH_SIZE * 5 + RETRY_STAMP_CALLS <= 50);
});

test("the retry job never writes over a filled Meta Sent cell, and a sheet that is down does not fail its run", async () => {
  const w = world([ASHA, ASHA2]);
  w.at.metaDown = true;
  await w.pay({ ref: ref(), amount: 20000 });
  w.at.metaDown = false;
  w.sheet.set(3, "Meta Sent", "kept");
  assert.equal((await w.retry()).sent, 1);
  assert.deepEqual([w.sheet.cell(2, "Meta Sent") !== "", w.sheet.cell(3, "Meta Sent")], [true, "kept"]);

  const broken = world([ASHA, ASHA2]);
  broken.at.metaDown = true;
  await broken.pay({ ref: ref(), amount: 20000 });
  broken.at.metaDown = false;
  broken.sheet.sheets.spreadsheets.values.get = async () => { throw new Error("Sheets is down"); };
  assert.deepEqual(await broken.retry(), { sent: 1, failed: 0, dead: 0, opened: 1 });
  assert.deepEqual(broken.ledger.events(), ["program_dq_asha2 sent"]);
});

// ── Never an old sale, never a guessed date ─────────────────────────────────

test("a payment older than 7 days, or with no time in the message, is recorded and never sent", async () => {
  for (const paidAt of [new Date(NOW - 7 * DAY - HOUR).toISOString(), null]) {
    const w = world([ASHA]);
    await w.pay({ ref: ref(), amount: 20000, paidAt });
    assert.deepEqual(w.meta, []);
    assert.equal(w.sheet.cell(2, "Paid"), "Y");
    assert.equal(w.ledger.payments().length, 1);
  }
});

// ── Never a guess ───────────────────────────────────────────────────────────

test("no match, two women, or a row with no quiz behind it: nothing is sent, and the ledger row names nobody he could take for her", async () => {
  const nobody = world([BINA]);
  await nobody.pay({ ref: ref(), amount: 20000 });
  assert.deepEqual(nobody.meta, []);
  assert.equal(nobody.ledger.payments()[0].lead_id || null, null);

  const shared = world([{ ...ASHA, Email: "home@mail.in" }, { ...BINA, Email: "home@mail.in" }]);
  await shared.pay({ ref: ref(), amount: 20000, by: { ...ASHA, Phone: "9811177777", Email: "home@mail.in" } });
  assert.deepEqual(shared.meta, []);
  assert.equal(shared.ledger.payments()[0].lead_id || null, null);

  const booked = world([{ ...ASHA, "Lead ID": "cal_uid1" }]);
  await booked.pay({ ref: ref(), amount: 20000 });
  assert.deepEqual(booked.meta, []);
});

test("test data, his own test and another currency are never sent", async () => {
  const cases: [Cells, string?][] = [[{ ...ASHA, Name: "Test Asha" }], [{ ...ASHA, Email: "owner@mail.in" }], [ASHA, "USD"]];
  for (const [who, currency] of cases) {
    const w = world([who]);
    await w.pay({ ref: ref(), amount: 20000, by: who, currency });
    assert.deepEqual(w.meta, []);
  }
});

// ── The time ────────────────────────────────────────────────────────────────

test("paymentTimeMs: the payment's own time, else the event's; Indian time without a zone; never in the future", () => {
  const at = (data: object, event_time?: string) => paymentTimeMs({ data, event_time }, NOW);
  assert.equal(at({ payment: { payment_time: "2026-12-12T10:00:00+05:30" } }, "2026-12-12T11:00:00+05:30"), Date.parse("2026-12-12T04:30:00Z"));
  assert.equal(at({ link_status: "PAID" }, "2026-12-12T10:00:00+05:30"), Date.parse("2026-12-12T04:30:00Z"));
  assert.equal(at({ payment: { payment_time: "2026-12-12 10:00:00" } }), Date.parse("2026-12-12T04:30:00Z"));
  assert.equal(at({ payment: { payment_time: "2026-12-13T10:00:00+05:30" } }), NOW);
  assert.equal(at({ payment: { payment_time: "soon" } }), null);
  assert.equal(at({}), null);
});
