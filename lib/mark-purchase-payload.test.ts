/**
 * POST /api/admin/mark, the sale path, run end to end on fakes: the real
 * route file, the real lib/leads-mark, lib/meta-conversion, lib/server-tracking
 * and lib/ledger, with only the outside world replaced.
 *
 *   - the Google Sheets client is an in-memory Leads tab that records every call;
 *   - fetch is a recorder that answers like Meta and refuses every other address;
 *   - the worker's D1 binding is node:sqlite with migrations 0001 and 0011, so
 *     the ledger's meta_events row and its send claim are real rows;
 *   - Date is held at one instant, so every stamp is the same on every run.
 *
 * Each case records what the route did (its reply, every sheet call in order,
 * every request to Meta, the ledger rows) and compares it with what it did
 * when this file was written. The Purchase request body is compared as the
 * exact string sent to Meta: event name, event_id (programEventId of her Lead
 * ID), value, currency, event_time (the date she paid) and every user_data
 * field, byte for byte. Moving the sale code to another file must leave every
 * one of these unchanged.
 *
 * The route imports "@/..." and "../_lib". Node's test runner resolves
 * neither, so a resolve hook (node:module registerHooks) maps "@/" to the
 * repository root, "../_lib" to a fake admin library, and
 * "@opennextjs/cloudflare" to a fake that hands the ledger its database.
 * Made-up people only.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

// ── Module resolution for the route ─────────────────────────────────────────

type ResolveResult = { url: string; shortCircuit?: boolean; format?: string };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};

/** A module made from source text, for the two fakes. They read their state from globalThis at call time. */
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const FAKE_ADMIN_LIB = dataModule(`
export const SHEET_NAME = "Leads";
export function checkAdminKey() { return true; }
export async function getSheetsClient() {
  globalThis.__markFakes.opened++;
  return { sheets: globalThis.__markFakes.sheets, sheetId: "sheet-test" };
}
`);
const FAKE_CLOUDFLARE = dataModule(`
export function getCloudflareContext() { return { env: { LEDGER: globalThis.__markFakes.ledger } }; }
`);

const fileUrl = (p: string) => pathToFileURL(p).href;
/** "@/lib/x" → the file it names: as written, or with .ts / .tsx, or its index.ts. */
function asTsFile(base: string): string | null {
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "../_lib" && context.parentURL?.endsWith("/app/api/admin/mark/route.ts")) {
      return { url: FAKE_ADMIN_LIB, shortCircuit: true };
    }
    if (specifier === "@opennextjs/cloudflare") return { url: FAKE_CLOUDFLARE, shortCircuit: true };
    // next has no "exports" map, so ESM needs the file name.
    if (specifier === "next/server") return next("next/server.js", context);
    if (specifier.startsWith("@/")) {
      const file = asTsFile(join(ROOT, specifier.slice(2)));
      if (file) return { url: fileUrl(file), shortCircuit: true };
    }
    return next(specifier, context);
  },
});

// ── The fakes ───────────────────────────────────────────────────────────────

const NOW = Date.parse("2026-12-12T06:30:00.000Z");
const DAY = 86_400_000;

/** Row 1: the titles the sale path reads and writes, padded past the 93 columns the tab is known to have. */
const HEADER: string[] = [
  "Timestamp", "Lead ID", "Name", "Phone", "Email", "City", "Age", "Goal", "Q8", "Q9",
  "Q10", "Q11", "Q12", "Q13", "Q14", "Q15", "Status", "Payment Date", "Booking Status", "Session Date",
  "FBclid", "FBC", "FBP", "Visitor ID", "Paid", "Paid Amount", "Paid At", "Rail", "Closed ₹", "Programme Value",
  "Programme Collected", "Programme Closed At", "Payment Plan", "Meta Sent", "DM Present",
];
while (HEADER.length < 96) HEADER.push(`Col ${HEADER.length + 1}`);
const col = (title: string) => HEADER.indexOf(title);

function rowOf(cells: Record<string, string>): string[] {
  const out = HEADER.map(() => "");
  for (const [title, v] of Object.entries(cells)) out[col(title)] = v;
  return out;
}

const LEAD_ROW = 5;
const OWNER_ROW = 6;
const CAL_ROW = 7;
const LEAD = {
  Timestamp: "2026-12-08T05:30:00.000Z",
  "Lead ID": "dq_testlead01",
  Name: "Test Lead",
  Phone: "9999900001",
  Email: "lead@example.com",
  City: "Test City",
  Status: "booked",
  FBclid: "IwAR0testclick0001",
  FBP: "fb.1.1765171800000.1111111111",
  "Visitor ID": "v_testlead01",
};
const OWNER = {
  Timestamp: "2026-12-08T06:30:00.000Z",
  "Lead ID": "dq_testowner01",
  Name: "Test Owner",
  Phone: "9999900009",
  Email: "owner@example.com",
  City: "Test City",
  Status: "booked",
};
const CAL_ONLY = { Timestamp: "2026-12-08T07:30:00.000Z", "Lead ID": "cal_uid0001", Name: "Test Booker", Phone: "9999900002", Status: "booked" };

type SheetCall = { op: string; ranges: string[]; values?: string[][] };

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** An in-memory Leads tab speaking the four Sheets calls the sale path makes. */
function fakeSheet() {
  const grid = new Map<number, string[]>([
    [1, [...HEADER]],
    [LEAD_ROW, rowOf(LEAD)],
    [OWNER_ROW, rowOf(OWNER)],
    [CAL_ROW, rowOf(CAL_ONLY)],
  ]);
  const calls: SheetCall[] = [];
  const rowRange = (range: string) => {
    const m = /^Leads!(\d+):(\d+)$/.exec(range);
    assert.ok(m && m[1] === m[2], `unexpected range ${range}`);
    return [...(grid.get(Number(m[1])) ?? [])];
  };
  const cellRange = (range: string) => {
    const m = /^Leads!([A-Z]+)(\d+)$/.exec(range);
    assert.ok(m, `unexpected cell range ${range}`);
    return { index: colIndex(m[1]), row: Number(m[2]) };
  };
  const write = (range: string, value: string) => {
    const { index, row } = cellRange(range);
    const cells = grid.get(row) ?? HEADER.map(() => "");
    while (cells.length <= index) cells.push("");
    cells[index] = value;
    grid.set(row, cells);
  };
  const sheets = {
    spreadsheets: {
      values: {
        async get(o: { range: string }) {
          calls.push({ op: "get", ranges: [o.range] });
          if (/^Leads!\d+:\d+$/.test(o.range)) return { data: { values: [rowRange(o.range)] } };
          const { index, row } = cellRange(o.range);
          return { data: { values: [[grid.get(row)?.[index] ?? ""]] } };
        },
        async batchGet(o: { ranges: string[] }) {
          calls.push({ op: "batchGet", ranges: [...o.ranges] });
          return { data: { valueRanges: o.ranges.map((r) => ({ values: [rowRange(r)] })) } };
        },
        async batchUpdate(o: { requestBody: { valueInputOption: string; data: { range: string; values: string[][] }[] } }) {
          calls.push({
            op: `batchUpdate:${o.requestBody.valueInputOption}`,
            ranges: o.requestBody.data.map((d) => d.range),
            values: o.requestBody.data.map((d) => d.values[0]),
          });
          for (const d of o.requestBody.data) write(d.range, String(d.values[0][0]));
          return { data: {} };
        },
        async update(o: { range: string; requestBody: { values: string[][] } }) {
          calls.push({ op: "update", ranges: [o.range], values: o.requestBody.values });
          write(o.range, String(o.requestBody.values[0][0]));
          return { data: {} };
        },
      },
      async get() {
        calls.push({ op: "spreadsheets.get", ranges: [] });
        return { data: { sheets: [{ properties: { title: "Leads", sheetId: 0, gridProperties: { columnCount: 200 } } }] } };
      },
      async batchUpdate() {
        calls.push({ op: "spreadsheets.batchUpdate", ranges: [] });
        return { data: {} };
      },
    },
  };
  return { sheets, calls, grid, cell: (row: number, title: string) => grid.get(row)?.[col(title)] ?? "" };
}

type Sqlite = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

/** D1 on node:sqlite, with the ledger's two tables. */
function fakeLedger() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(read("migrations/0001_init.sql"));
  sql.exec(read("migrations/0011_meta_send_claims.sql"));
  const plain = (r: unknown) => (r ? { ...(r as object) } : null);
  const prepare = (query: string) => {
    let params: unknown[] = [];
    const stmt = {
      bind(...values: unknown[]) {
        params = values;
        return stmt;
      },
      async first<T>() {
        return plain(sql.prepare(query).get(...params)) as T | null;
      },
      async all<T>() {
        return { results: sql.prepare(query).all(...params).map(plain) as T[] };
      },
      async run() {
        return { meta: { changes: Number(sql.prepare(query).run(...params).changes) } };
      },
    };
    return stmt;
  };
  const db = { prepare, async batch(statements: ReturnType<typeof prepare>[]) { return Promise.all(statements.map((s) => s.run())); } };
  const rows = () =>
    sql
      .prepare("SELECT event_id, event_name, status, attempts, last_error, payload_json, test_code, created_at, sent_at, next_retry_at FROM meta_events ORDER BY event_id")
      .all()
      .map(plain);
  const claims = () => sql.prepare("SELECT event_id, kind, at FROM meta_send_claims ORDER BY event_id").all().map(plain);
  return { db, rows, claims };
}

type MetaRequest = { url: string; method: string; body: string };

/** fetch for the whole run: Meta's Conversions API answers "received 1"; anything else fails the test. */
function fakeFetch(requests: MetaRequest[]) {
  return async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://graph.facebook.com/")) throw new Error(`the sale path called ${url}`);
    requests.push({ url, method: String(init?.method ?? "GET"), body: String(init?.body ?? "") });
    return new Response(JSON.stringify({ events_received: 1, fbtrace_id: "trace_test" }), { status: 200, headers: { "content-type": "application/json" } });
  };
}

declare global {
  var __markFakes: { sheets: unknown; ledger: unknown; opened: number };
}

// ── Running the route ───────────────────────────────────────────────────────

process.env.META_PIXEL_ID = "1111111111";
process.env.OWNER_TEST_EMAILS = "owner@example.com";
delete process.env.META_TEST_EVENT_CODE;
delete process.env.OWNER_TEST_PHONES;

type Trace = {
  status: number;
  reply: unknown;
  opened: number;
  sheet: SheetCall[];
  meta: MetaRequest[];
  ledger: unknown[];
  claims: unknown[];
};

type World = { sheet: ReturnType<typeof fakeSheet>; ledger: ReturnType<typeof fakeLedger>; meta: MetaRequest[] };

function newWorld(): World {
  return { sheet: fakeSheet(), ledger: fakeLedger(), meta: [] };
}

const iso = (ms: number) => new Date(ms).toISOString();
const saleBody = (o: Record<string, unknown> = {}) => ({
  row: LEAD_ROW,
  leadId: LEAD["Lead ID"],
  phoneLast4: "0001",
  field: "closed",
  value: "20000",
  paidAt: iso(NOW - DAY),
  rail: "cashfree",
  ...o,
});

/** One POST to the real route, in `world`, with the clock held at NOW. Sheet calls and Meta requests are this POST's only; the ledger is all of it. */
async function post(world: World, body: Record<string, unknown>, env: Record<string, string | undefined> = {}): Promise<Trace> {
  // The route types its argument as NextRequest; a plain Request carries everything it reads.
  const { POST } = (await import("../app/api/admin/mark/route.ts")) as unknown as { POST: (req: Request) => Promise<Response> };
  const before = { sheet: world.sheet.calls.length, meta: world.meta.length };
  globalThis.__markFakes = { sheets: world.sheet.sheets, ledger: world.ledger.db, opened: 0 };
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const realFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch(world.meta) as typeof fetch;
  mock.timers.enable({ apis: ["Date"], now: NOW });
  try {
    const res = await POST(
      new Request("https://site.test/api/admin/mark", {
        method: "POST",
        headers: { "content-type": "application/json", "x-admin-key": "k" },
        body: JSON.stringify(body),
      }),
    );
    return {
      status: res.status,
      reply: await res.json(),
      opened: globalThis.__markFakes.opened,
      sheet: world.sheet.calls.slice(before.sheet),
      meta: world.meta.slice(before.meta),
      ledger: world.ledger.rows(),
      claims: world.ledger.claims(),
    };
  } finally {
    mock.timers.reset();
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

// ── What the route did on 12-Dec-2026, before the sale moved to lib/record-sale-core ──

/**
 * The exact request bodies the route sent to Meta, as strings. A live sale of
 * ₹20,000 paid a day before NOW; the same sale as ₹40,000 contracted with
 * ₹20,000 collected; the owner's own sale under a Test Events code.
 */
const BODY_LIVE =
  '{"data":[{"event_name":"Purchase","event_id":"program_dq_testlead01","event_time":1796970600,"action_source":"phone_call","user_data":{"em":"9fbdefe2837a03c9225be80e741f316f4d174d1732b719b6abb6477efc1ae9d2","ph":"fb6bbcdb646fb8258ed38470b5dada644280dd3177ed3abbdf732d07066cf13f","fn":"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08","ln":"e3456bc1f4d270f4a97933758645fdc21e39642b31ca343c1818f7972ac27906","ct":"f082719d0f0d6fd81e6c92b72e0a6b7f101066852ec11a1efac762c299a50c6d","country":"582967534d0f909d196b97f9e6921342777aea87b46fa52df165389db1fb8ccf","external_id":"5205c34e2f62fa8aa0dbac4c72560227f6c66006ab50b0ab50c4e7ffa15bf7d3","fbc":"fb.1.1796707800000.IwAR0testclick0001","fbp":"fb.1.1765171800000.1111111111"},"custom_data":{"value":20000,"currency":"INR","content_name":"coaching_program_3m","content_category":"coaching_program","predicted_ltv":20000,"num_items":1}}]}';
const BODY_INSTALMENT =
  '{"data":[{"event_name":"Purchase","event_id":"program_dq_testlead01","event_time":1796970600,"action_source":"phone_call","user_data":{"em":"9fbdefe2837a03c9225be80e741f316f4d174d1732b719b6abb6477efc1ae9d2","ph":"fb6bbcdb646fb8258ed38470b5dada644280dd3177ed3abbdf732d07066cf13f","fn":"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08","ln":"e3456bc1f4d270f4a97933758645fdc21e39642b31ca343c1818f7972ac27906","ct":"f082719d0f0d6fd81e6c92b72e0a6b7f101066852ec11a1efac762c299a50c6d","country":"582967534d0f909d196b97f9e6921342777aea87b46fa52df165389db1fb8ccf","external_id":"5205c34e2f62fa8aa0dbac4c72560227f6c66006ab50b0ab50c4e7ffa15bf7d3","fbc":"fb.1.1796707800000.IwAR0testclick0001","fbp":"fb.1.1765171800000.1111111111"},"custom_data":{"value":40000,"currency":"INR","content_name":"coaching_program_3m","content_category":"coaching_program","predicted_ltv":40000,"num_items":1}}]}';
const BODY_OWNER_TEST =
  '{"data":[{"event_name":"Purchase","event_id":"program_dq_testowner01","event_time":1796970600,"action_source":"phone_call","user_data":{"em":"c8cd3c6427301eaf6665bccacd65ddb614527acc843a15463e3faba57124c351","ph":"d15ca750a8ed4255ccca0a82876e8a2a68d592cd34e6a37bf1313dcc0573d8f0","fn":"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08","ln":"4c1029697ee358715d3a14a2add817c4b01651440de808371f78165ac90dc581","ct":"f082719d0f0d6fd81e6c92b72e0a6b7f101066852ec11a1efac762c299a50c6d","country":"582967534d0f909d196b97f9e6921342777aea87b46fa52df165389db1fb8ccf"},"custom_data":{"value":20000,"currency":"INR","content_name":"coaching_program_3m","content_category":"coaching_program","predicted_ltv":20000,"num_items":1}}],"test_event_code":"TEST11111"}';

const META_URL = "https://graph.facebook.com/v19.0/1111111111/events";
/** The ledger's copy of the event: the one object in the body's data, as the ledger stores it. */
const eventOf = (body: string) => JSON.stringify((JSON.parse(body) as { data: unknown[] }).data[0]);

/** The sale cells in write order: Closed ₹, Paid, Paid Amount, Paid At, Rail, Programme Value, Programme Collected, Programme Closed At, Payment Plan. */
const SALE_COLUMNS = ["AC", "Y", "Z", "AA", "AB", "AD", "AE", "AF", "AG"];
/** "Meta Sent". */
const STAMP_COLUMN = "AH";
const PAID_DAY_BEFORE = "2026-12-11T06:30:00.000Z";

const readRow = (row: number): SheetCall[] => [
  { op: "get", ranges: ["Leads!1:1"] },
  { op: "get", ranges: [`Leads!${row}:${row}`] },
];
const saleWrite = (row: number, values: string[], extra: [string, string][] = []): SheetCall => ({
  op: "batchUpdate:RAW",
  ranges: [...SALE_COLUMNS, ...extra.map(([c]) => c)].map((c) => `Leads!${c}${row}`),
  values: [...values, ...extra.map(([, v]) => v)].map((v) => [v]),
});
const guardRead = (row: number): SheetCall => ({ op: "batchGet", ranges: ["Leads!1:1", `Leads!${row}:${row}`] });
const stampWrite = (row: number, stamp: string): SheetCall => ({ op: "batchUpdate:RAW", ranges: [`Leads!${STAMP_COLUMN}${row}`], values: [[stamp]] });

const FULL_20000 = ["20000", "Y", "20000", PAID_DAY_BEFORE, "cashfree", "20000", "20000", PAID_DAY_BEFORE, "full"];
const SENT_STAMP = "2026-12-12T06:30:00.000Z|Purchase|20000|program_dq_testlead01";

const ledgerRow = (eventId: string, body: string, testCode: string | null) => ({
  event_id: eventId,
  event_name: "Purchase",
  status: "sent",
  attempts: 1,
  last_error: null,
  payload_json: eventOf(body),
  test_code: testCode,
  created_at: NOW,
  sent_at: NOW,
  next_retry_at: null,
});
const sentDetail = (eventId: string, matchKeys: string[], received: 0 | 1) => ({
  success: true,
  events_received: received,
  ...(received ? { raw: { events_received: 1, fbtrace_id: "trace_test" } } : { duplicate: true }),
  eventId,
  eventName: "Purchase",
  eventTime: 1796970600,
  timestampAdjusted: false,
  matchKeys,
});
const LEAD_KEYS = ["em", "ph", "fn", "ln", "ct", "external_id", "fbc", "fbp"];

// ── The cases ───────────────────────────────────────────────────────────────

test("a live sale: one Purchase to Meta, byte for byte, then the sale cells, the guard read and the stamp, in that order", async () => {
  const world = newWorld();
  const t = await post(world, saleBody());
  assert.deepEqual(t.meta, [{ url: META_URL, method: "POST", body: BODY_LIVE }]);
  assert.deepEqual(t, {
    status: 200,
    reply: { ok: true, meta: { status: "sent", tooOld: false, detail: sentDetail("program_dq_testlead01", LEAD_KEYS, 1) } },
    opened: 1,
    sheet: [...readRow(LEAD_ROW), saleWrite(LEAD_ROW, FULL_20000), guardRead(LEAD_ROW), stampWrite(LEAD_ROW, SENT_STAMP)],
    meta: [{ url: META_URL, method: "POST", body: BODY_LIVE }],
    ledger: [ledgerRow("program_dq_testlead01", BODY_LIVE, null)],
    claims: [{ event_id: "program_dq_testlead01", kind: "live", at: NOW }],
  });

  // The fields the ads depend on, spelled out.
  const event = JSON.parse(BODY_LIVE).data[0];
  assert.equal(event.event_name, "Purchase");
  assert.equal(event.event_id, "program_dq_testlead01");
  assert.equal(event.event_time, Math.floor((NOW - DAY) / 1000), "the day she paid, not the moment of the tap");
  assert.equal(event.action_source, "phone_call");
  assert.deepEqual(event.custom_data, { value: 20000, currency: "INR", content_name: "coaching_program_3m", content_category: "coaching_program", predicted_ltv: 20000, num_items: 1 });
  assert.deepEqual(Object.keys(event.user_data), ["em", "ph", "fn", "ln", "ct", "country", "external_id", "fbc", "fbp"]);
  assert.equal(event.user_data.fbc, "fb.1.1796707800000.IwAR0testclick0001", "built from her click id and her lead's own time");
  assert.equal(JSON.parse(BODY_LIVE).test_event_code, undefined, "a real woman's sale never carries a test code");
});

test("marked again: the Meta Sent stamp stops a second Purchase; the sale cells are written again, nothing else", async () => {
  const world = newWorld();
  await post(world, saleBody());
  const t = await post(world, saleBody());
  assert.deepEqual(t, {
    status: 200,
    reply: { ok: true, meta: { status: "already_sent" } },
    opened: 1,
    sheet: [...readRow(LEAD_ROW), saleWrite(LEAD_ROW, FULL_20000), guardRead(LEAD_ROW)],
    meta: [],
    ledger: [ledgerRow("program_dq_testlead01", BODY_LIVE, null)],
    claims: [{ event_id: "program_dq_testlead01", kind: "live", at: NOW }],
  });
});

test("Meta Sent cleared by hand: the ledger's event id stops the second Purchase, and the stamp is written back", async () => {
  const world = newWorld();
  await post(world, saleBody());
  world.sheet.grid.get(LEAD_ROW)![col("Meta Sent")] = "";
  const t = await post(world, saleBody());
  assert.deepEqual(t, {
    status: 200,
    reply: { ok: true, meta: { status: "sent", tooOld: false, detail: sentDetail("program_dq_testlead01", LEAD_KEYS, 0) } },
    opened: 1,
    sheet: [...readRow(LEAD_ROW), saleWrite(LEAD_ROW, FULL_20000), guardRead(LEAD_ROW), stampWrite(LEAD_ROW, SENT_STAMP)],
    meta: [],
    ledger: [ledgerRow("program_dq_testlead01", BODY_LIVE, null)],
    claims: [{ event_id: "program_dq_testlead01", kind: "live", at: NOW }],
  });
});

test("a sale on instalments: Purchase carries the contracted value, the sheet also keeps what was collected", async () => {
  const t = await post(newWorld(), saleBody({ value: "40000", collected: 20000 }));
  assert.deepEqual(t, {
    status: 200,
    reply: { ok: true, meta: { status: "sent", tooOld: false, detail: sentDetail("program_dq_testlead01", LEAD_KEYS, 1) } },
    opened: 1,
    sheet: [
      ...readRow(LEAD_ROW),
      saleWrite(LEAD_ROW, ["40000", "Y", "40000", PAID_DAY_BEFORE, "cashfree", "40000", "20000", PAID_DAY_BEFORE, "instalments"]),
      guardRead(LEAD_ROW),
      stampWrite(LEAD_ROW, "2026-12-12T06:30:00.000Z|Purchase|40000|program_dq_testlead01"),
    ],
    meta: [{ url: META_URL, method: "POST", body: BODY_INSTALMENT }],
    ledger: [ledgerRow("program_dq_testlead01", BODY_INSTALMENT, null)],
    claims: [{ event_id: "program_dq_testlead01", kind: "live", at: NOW }],
  });
  assert.equal(JSON.parse(BODY_INSTALMENT).data[0].custom_data.value, 40000);
});

test("the owner's own sale: Test Events under a valid code, and nothing at all without one", async () => {
  const ownerBody = saleBody({ row: OWNER_ROW, leadId: OWNER["Lead ID"], phoneLast4: "0009" });
  const withCode = await post(newWorld(), ownerBody, { META_TEST_EVENT_CODE: "TEST11111" });
  assert.deepEqual(withCode, {
    status: 200,
    reply: { ok: true, meta: { status: "sent", tooOld: false, detail: sentDetail("program_dq_testowner01", ["em", "ph", "fn", "ln", "ct"], 1) } },
    opened: 1,
    sheet: [
      ...readRow(OWNER_ROW),
      saleWrite(OWNER_ROW, FULL_20000),
      guardRead(OWNER_ROW),
      stampWrite(OWNER_ROW, "2026-12-12T06:30:00.000Z|Purchase|20000|program_dq_testowner01"),
    ],
    meta: [{ url: META_URL, method: "POST", body: BODY_OWNER_TEST }],
    ledger: [ledgerRow("program_dq_testowner01", BODY_OWNER_TEST, "TEST11111")],
    claims: [{ event_id: "program_dq_testowner01", kind: "test", at: NOW }],
  });
  assert.equal(JSON.parse(BODY_OWNER_TEST).test_event_code, "TEST11111");

  const noCode = await post(newWorld(), ownerBody);
  assert.deepEqual(noCode, {
    status: 200,
    reply: { ok: true, meta: { status: "owner_test_skipped" } },
    opened: 1,
    sheet: [...readRow(OWNER_ROW), saleWrite(OWNER_ROW, FULL_20000), guardRead(OWNER_ROW)],
    meta: [],
    ledger: [],
    claims: [],
  });
});

test("a record-only sale: the sale cells and the record_only stamp in one write, nothing sent", async () => {
  const t = await post(newWorld(), saleBody({ paidAt: iso(NOW - 10 * DAY), recordOnly: true }));
  const paid = "2026-12-02T06:30:00.000Z";
  assert.deepEqual(t, {
    status: 200,
    reply: { ok: true, meta: { status: "record_only" } },
    opened: 1,
    sheet: [
      ...readRow(LEAD_ROW),
      saleWrite(LEAD_ROW, ["20000", "Y", "20000", paid, "cashfree", "20000", "20000", paid, "full"], [
        [STAMP_COLUMN, "2026-12-12T06:30:00.000Z|record_only|20000|program_dq_testlead01"],
      ]),
    ],
    meta: [],
    ledger: [],
    claims: [],
  });
});

test("refused: no date or too old before the sheet is opened; another row or a row with no quiz after reading it, nothing written", async () => {
  const nothing = { opened: 0, sheet: [], meta: [], ledger: [], claims: [] };
  assert.deepEqual(await post(newWorld(), saleBody({ paidAt: undefined })), { status: 400, reply: { error: "paid_at_required" }, ...nothing });
  assert.deepEqual(await post(newWorld(), saleBody({ paidAt: iso(NOW - 10 * DAY) })), {
    status: 409,
    reply: { error: "sale_too_old_for_meta", hint: "record_only" },
    ...nothing,
  });
  assert.deepEqual(await post(newWorld(), saleBody({ phoneLast4: "0002" })), {
    status: 409,
    reply: { error: "row_changed" },
    ...nothing,
    opened: 1,
    sheet: readRow(LEAD_ROW),
  });
  assert.deepEqual(await post(newWorld(), saleBody({ row: CAL_ROW, leadId: CAL_ONLY["Lead ID"], phoneLast4: "0002" })), {
    status: 409,
    reply: { error: "no_quiz_row", message: "No quiz row. If she came from the Instant Form, mark her in the CRM." },
    ...nothing,
    opened: 1,
    sheet: readRow(CAL_ROW),
  });
});
