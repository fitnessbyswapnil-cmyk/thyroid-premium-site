/**
 * A confirmed Cashfree payment → one Purchase, run end to end on fakes: the
 * real webhook route, the real lib/payment-owner, lib/payment-purchase,
 * lib/record-sale-core, lib/meta-conversion and lib/ledger. Replaced: Google
 * Sheets (an in-memory Leads tab), Meta (a recorder that answers like Meta and
 * refuses every other address), D1 (node:sqlite with the real migrations),
 * next/server's after() (a list this file runs) and the clock.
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

const ROOT = fileURLToPath(new URL("..", import.meta.url));

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const FAKES: Record<string, string> = {
  "@opennextjs/cloudflare": dataModule(`export function getCloudflareContext() { return { env: { LEDGER: globalThis.__payFakes.ledger } }; }`),
  "@/lib/google": dataModule(`export const google = { auth: { GoogleAuth: class {} }, sheets: () => globalThis.__payFakes.sheets };`),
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
  var __payFakes: { sheets: unknown; ledger: unknown; after: (() => Promise<void>)[] };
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
  return { sheets, cell: (row: number, title: string) => grid[row - 1]?.[HEADER.indexOf(title)] ?? "" };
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
    payments: () => sql.prepare("SELECT order_ref, lead_id, amount, status, paid_at FROM payments ORDER BY rowid").all().map((r) => ({ ...(r as object) })) as { order_ref: string; lead_id: string | null; paid_at: number }[],
  };
}

process.env.CASHFREE_WEBHOOK_SECRET = "kkkk";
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

function world(rows: Cells[]) {
  const sheet = fakeSheet(rows);
  const ledger = fakeLedger();
  const meta: MetaEvent[] = [];
  const at = { now: NOW };
  const realFetch = globalThis.fetch;

  async function inWorld<T>(fn: () => Promise<T>): Promise<T> {
    globalThis.__payFakes = { sheets: sheet.sheets, ledger: ledger.db, after: [] };
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      assert.ok(String(input).startsWith("https://graph.facebook.com/"), `called ${String(input)}`);
      meta.push(...(JSON.parse(String(init?.body)) as { data: MetaEvent[] }).data);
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

  const pay = (o: { ref: string; amount: number; by?: Cells; paidAt?: string | null; currency?: string }) =>
    inWorld(async () => {
      const { POST } = (await import("../app/api/cashfree-webhook/route.ts")) as unknown as { POST: (req: Request) => Promise<Response> };
      const by = o.by ?? ASHA;
      const paidAt = o.paidAt === undefined ? new Date(at.now - HOUR).toISOString() : o.paidAt;
      const body = JSON.stringify({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        data: {
          order: { order_id: o.ref, order_amount: o.amount, order_currency: o.currency ?? "INR" },
          payment: { payment_status: "SUCCESS", payment_amount: o.amount, ...(paidAt ? { payment_time: paidAt } : {}) },
          customer_details: { customer_name: by.Name, customer_phone: `+91${by.Phone}`, customer_email: by.Email },
        },
      });
      const res = await POST(new Request("https://site.invalid/api/cashfree-webhook", {
        method: "POST",
        headers: { "x-webhook-timestamp": "1", "x-webhook-signature": createHmac("sha256", "kkkk").update(`1${body}`).digest("base64") },
        body,
      }));
      assert.equal(res.status, 200);
      return res.json();
    });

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
  return { sheet, ledger, meta, at, pay, mark };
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

test("a payment on a /premium-plans form is never a Purchase, whatever its size; one on a programme form is", async () => {
  for (const form of ["CFPay_fat-loss-7900_ab12", "CFPay_fat_loss_7900_ab13", "CFPay_fat-loss-5900_ab14"]) {
    const w = world([ASHA]);
    await w.pay({ ref: form, amount: 10000 });
    assert.deepEqual(w.meta, [], form);
    assert.equal(w.sheet.cell(2, "Paid Amount"), "10000", "still recorded");
  }
  for (const form of ["CFPay_PersonalizThyroid_Fat_Lo_ab15", "CFPay_thyroid_ab16"]) {
    const w = world([ASHA]);
    await w.pay({ ref: form, amount: 10000 });
    assert.deepEqual(w.meta.map((e) => e.event_id), ["program_dq_asha"], form);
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
