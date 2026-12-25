/**
 * The "Confirm this sale" card and "Did she pay?" on an unmarked call
 * (lib/confirm-sale.ts, lib/pay-asks.ts, lib/next-action.ts). DATA-01, OPS-02.
 *
 * The card adds no sender and no event. These tests take a payment from D1 to
 * the card, from the card to the request its button posts, and that request
 * through the sale route's own code: `postSale` below parses the body as the
 * route does and calls lib/record-sale-core recordProgrammeSale, the route's
 * sale path, unchanged. A test at the end pins the route to that call
 * (lib/mark-purchase-payload.test.ts runs the route file itself).
 *
 * Nothing here reaches Meta, Google, Cashfree, Cal.com or WhatsApp. The sheet
 * is an in-memory fake, the D1 is in-memory SQLite, and `fetch` is replaced
 * before the sender is loaded, so "sent" means "handed to the fake". Every
 * woman, payment and id is made up.
 * Run: `npm test`
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { D1Database } from "./ledger.ts";
import type { SheetsClient } from "./lead-sheet.ts";
import {
  CONFIRM_SALE_ANSWERS, CONFIRM_SALE_WORDS, NOT_A_SALE_KIND, PAYMENT_HANDLED_KIND,
  confirmSaleIsOld, confirmSaleLateLine, confirmSaleLine, confirmSaleRequest, parseConfirmSaleAnswer, saleNotInMetaLine, unmatchedPaymentLine,
  type ConfirmSale,
} from "./confirm-sale.ts";
import { paymentsToConfirm, saleLeads, type PayColumns } from "./pay-asks.ts";
import { headerIndex } from "./leads-columns.ts";
import {
  CLOSED_HEADER, IDENTITY_TITLES, META_SENT_HEADER, checkRowIdentity, openLeadsColumns, saleStatusColumn, writeRowCells,
} from "./leads-mark.ts";
import { ROW_CHANGED_ERROR, markRequestBody, rowIdentity } from "./mark-identity.ts";
import { META_ATTRIBUTION_WINDOW_DAYS } from "./payment-date.ts";
import { RECORD_ONLY_STATUS, parsePaidAt } from "./record-only-sale.ts";
import { SALE_WORDS, saleRefusalText, saleSavedText } from "./sale-words.ts";
import { ACTION_LABEL, type ActionItem } from "./journey.ts";
import { buildCard, type CardFacts, type PaidAsk } from "./next-action.ts";

// ── Meta, faked before the sender is loaded ─────────────────────────────────

type Posted = { data: Array<{ event_name: string; event_id: string; event_time: number; action_source?: string; custom_data?: { value?: number; currency?: string } }>; test_event_code?: string };
const posted: Posted[] = [];
process.env.META_PIXEL_ID ??= "PIXEL_TEST";
globalThis.fetch = (async (_url: string, init: { body: string }) => {
  posted.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
}) as unknown as typeof fetch;
const { programEventId } = await import("./meta-conversion.ts");
const { recordProgrammeSale } = await import("./record-sale-core.ts");

const NOW = Date.now();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
/** Source with comments removed, so a comment naming a call is not code. */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

// ── A Leads tab (fake), as wide as the real one ─────────────────────────────

const SHEET = { spreadsheetId: "sheet-id", sheetName: "Leads" } as const;
const HEADER = (() => {
  const h = Array.from({ length: 93 }, () => "");
  const put: [number, string][] = [
    [0, "Timestamp"], [1, "Lead ID"], [2, "Name"], [3, "Phone"], [4, "Email"], [16, "Status"], [37, "City"],
    [53, "Paid"], [54, "Paid Amount"], [59, "Paid At"], [65, "Showed"], [70, "DM Present"], [82, "Rail"], [83, "Programme Value"],
    [84, "Programme Collected"], [86, "Payment Plan"], [87, META_SENT_HEADER], [90, CLOSED_HEADER], [91, "Programme Closed At"], [92, "Bot Check"],
  ];
  for (const [i, t] of put) h[i] = t;
  return h;
})();
const at = (title: string) => HEADER.lastIndexOf(title);
const COLUMNS: PayColumns = {
  name: at("Name"), phone: at("Phone"), email: at("Email"),
  closed: at(CLOSED_HEADER), programmeValue: at("Programme Value"), dmPresent: at("DM Present"),
  identity: { leadId: headerIndex(HEADER, IDENTITY_TITLES.leadId), phone: headerIndex(HEADER, IDENTITY_TITLES.phone) },
  status: saleStatusColumn(HEADER),
  metaSent: at(META_SENT_HEADER), closedAt: at("Programme Closed At"),
};
function leadRow(fields: Record<string, string>): string[] {
  const r = HEADER.map(() => "");
  for (const [t, v] of Object.entries(fields)) {
    if (at(t) < 0) throw new Error(`no column ${t}`);
    r[at(t)] = v;
  }
  return r;
}
const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;

/** An in-memory Leads tab: row reads, single-cell writes, and a log of every write. */
function fakeSheet(data: Record<number, string[]>) {
  const rows = new Map<number, string[]>([[1, [...HEADER]], ...Object.entries(data).map(([n, r]) => [Number(n), [...r]] as [number, string[]])]);
  const writes: { range: string; value: string }[] = [];
  const trim = (a: string[]) => {
    let end = a.length;
    while (end > 0 && !a[end - 1]) end--;
    return a.slice(0, end);
  };
  const readRange = (range: string) => {
    const whole = /^Leads!(\d+):(\d+)$/.exec(range);
    if (whole && whole[1] === whole[2]) {
      const r = trim(rows.get(Number(whole[1])) ?? []);
      return r.length ? [r] : undefined;
    }
    const one = /^Leads!([A-Z]+)(\d+)$/.exec(range);
    if (one) {
      const v = rows.get(Number(one[2]))?.[colIndex(one[1])] ?? "";
      return v ? [[v]] : undefined;
    }
    throw new Error(`fake sheet: unexpected read ${range}`);
  };
  const client = {
    spreadsheets: {
      values: {
        get: async ({ range }: { range: string }) => ({ data: { values: readRange(range) } }),
        batchGet: async ({ ranges }: { ranges: string[] }) => ({ data: { valueRanges: ranges.map((range) => ({ range, values: readRange(range) })) } }),
        batchUpdate: async ({ requestBody }: { requestBody: { data: { range: string; values: unknown[][] }[] } }) => {
          for (const d of requestBody.data) {
            const m = /^Leads!([A-Z]+)(\d+)$/.exec(d.range);
            if (!m) throw new Error(`fake sheet: not a single cell: ${d.range}`);
            const r = rows.get(Number(m[2])) ?? (rows.set(Number(m[2]), []), rows.get(Number(m[2]))!);
            while (r.length < colIndex(m[1])) r.push("");
            r[colIndex(m[1])] = String(d.values[0][0]);
            writes.push({ range: d.range, value: String(d.values[0][0]) });
          }
          return { data: {} };
        },
      },
    },
  };
  /** The data rows as the Today feed holds them: sheet row 2 first. */
  const dataRows = () => {
    const last = Math.max(1, ...rows.keys());
    return Array.from({ length: last - 1 }, (_, i) => rows.get(i + 2) ?? []);
  };
  const cellOf = (row: number, title: string) => rows.get(row)?.[at(title)] ?? "";
  return { sheets: client as unknown as SheetsClient, rows, writes, dataRows, cellOf };
}
type FakeSheet = ReturnType<typeof fakeSheet>;

// ── A D1 that is real SQLite underneath ─────────────────────────────────────

type SqliteStatement = { get(...p: unknown[]): unknown; run(...p: unknown[]): { changes: number | bigint }; all(...p: unknown[]): unknown[] };
type Sqlite = { prepare(sql: string): SqliteStatement; exec(sql: string): void };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

function fakeD1() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(read("migrations/0001_init.sql"));
  sql.exec(read("migrations/0008_booking_claims.sql"));
  const plain = (r: unknown) => (r ? { ...(r as object) } : null);
  const prepare = (query: string) => {
    let params: unknown[] = [];
    const stmt = {
      bind(...values: unknown[]) { params = values; return stmt; },
      async first<T>() { return plain(sql.prepare(query).get(...params)) as T | null; },
      async all<T>() { return { results: sql.prepare(query).all(...params).map(plain) as T[] }; },
      async run() { return { meta: { changes: Number(sql.prepare(query).run(...params).changes) } }; },
    };
    return stmt;
  };
  const db = { prepare, async batch(statements: ReturnType<typeof prepare>[]) { return Promise.all(statements.map((s) => s.run())); } };
  const addPayment = (ref: string, leadId: string | null, amount: number, paidAgoMs: number) =>
    sql
      .prepare("INSERT INTO payments (order_ref, lead_id, amount, currency, status, source, sheet_result, paid_at, recorded_at) VALUES (?, ?, ?, 'INR', 'paid', 'LINK', 'updated', ?, ?)")
      .run(ref, leadId, amount, NOW - paidAgoMs, NOW - paidAgoMs);
  return { db: db as unknown as D1Database, addPayment };
}

// ── The sale branch of POST /api/admin/mark ────────────────────────────────

type Reply = { status: number; body: { ok?: boolean; error?: string; message?: string; meta?: { status: string } } };

/** The route's sale branch: its body parsing, then lib/record-sale-core recordProgrammeSale, as the route calls it. */
async function postSale(s: FakeSheet, raw: Record<string, unknown>, nowMs: number): Promise<Reply> {
  // What a browser sends and the route parses: JSON, nothing else.
  const body = JSON.parse(JSON.stringify(raw)) as { row?: number; leadId?: string; phoneLast4?: string; field?: string; value?: string; rail?: string; paidAt?: string; collected?: number; recordOnly?: boolean };
  const row = Number(body.row);
  const value = (body.value ?? "").toString().slice(0, 300);
  if (!Number.isInteger(row) || row < 2) return { status: 400, body: { error: "bad_request" } };
  const sent = { leadId: String(body.leadId ?? "").trim().slice(0, 80), phoneLast4: String(body.phoneLast4 ?? "").trim().slice(0, 8) };
  if (body.field !== "closed" || !/^\d{0,8}(\.\d{1,2})?$/.test(value)) return { status: 400, body: { error: "bad_value" } };
  const amount = parseFloat(value);
  if (!(Number.isFinite(amount) && amount > 0)) throw new Error("postSale only repeats the sale branch");
  const reply = await recordProgrammeSale(
    {
      row,
      sent,
      amount,
      value,
      paidAtMs: parsePaidAt(body.paidAt),
      recordOnly: body.recordOnly === true,
      collected: Number(body.collected),
      rail: body.rail === undefined ? undefined : String(body.rail),
      nowMs,
    },
    { open: async () => ({ sheets: s.sheets, sheetId: SHEET.spreadsheetId }), sheetName: SHEET.sheetName },
  );
  return reply as Reply;
}

// ── Fixtures ────────────────────────────────────────────────────────────────

const ASHA = { "Timestamp": new Date(NOW - 20 * DAY).toISOString(), "Lead ID": "dq_fixture_asha", Name: "Asha Example", Phone: "9000000001", Email: "asha@mail.invalid" };
const BINA = { "Timestamp": new Date(NOW - 20 * DAY).toISOString(), "Lead ID": "dq_fixture_bina", Name: "Bina Example", Phone: "9000000002", Email: "bina@mail.invalid" };
const ASHA_ROW = 5;

/** The cards Today would show for this sheet and this D1. */
const cardsFor = async (s: FakeSheet, db: D1Database) => (await paymentsToConfirm(db, () => saleLeads(s.dataRows(), COLUMNS), NOW)) ?? [];
const matched = (c: ConfirmSale | undefined) => {
  assert.equal(c?.kind, "match");
  return c as Extract<ConfirmSale, { kind: "match" }>;
};
/** What "Yes, record the sale" posts for this card, as the component builds it. */
const yesBody = (card: Extract<ConfirmSale, { kind: "match" }>) => confirmSaleRequest(card, confirmSaleIsOld(card, NOW));

// ── The words ───────────────────────────────────────────────────────────────

test("the words are the guide's, exactly", () => {
  assert.equal(CONFIRM_SALE_WORDS.title, "Confirm this sale");
  assert.equal(CONFIRM_SALE_WORDS.titleUnmatched, "Is this a sale?");
  assert.equal(CONFIRM_SALE_WORDS.yes, "Yes, record the sale");
  assert.equal(CONFIRM_SALE_WORDS.notASale, "Not a programme sale");
  assert.equal(CONFIRM_SALE_WORDS.tickOld, "Record only. Do not send to Meta (older than 7 days).");
  assert.equal(CONFIRM_SALE_WORDS.unmarkedReason, "Her call slot has passed. If she paid, mark it here. Mark whether she joined too.");
  assert.equal(CONFIRM_SALE_WORDS.noRow, "No quiz row. If she came from the Instant Form, mark her in the CRM.");
  assert.equal(
    confirmSaleLine({ amount: 20000, paidAt: "2026-12-03T06:00:00.000Z", first: "Asha" }),
    "Cashfree received ₹20,000 on 3 Dec from Asha. Is this her programme payment?",
  );
  assert.equal(
    unmatchedPaymentLine({ amount: 30000, paidAt: "2026-12-03T06:00:00.000Z" }),
    "Cashfree received ₹30,000 on 3 Dec, and it does not match one woman in your leads. If it is a sale, find her and mark it on her card.",
  );
});

test("the date on the card is his calendar's, and a row with no name still reads as a sentence", () => {
  // 20:00 UTC on the 3rd is 01:30 on the 4th in India.
  assert.match(confirmSaleLine({ amount: 15000, paidAt: "2026-12-03T20:00:00.000Z", first: "Asha" }), /₹15,000 on 4 Dec from Asha\./);
  assert.equal(confirmSaleLine({ amount: 15000, paidAt: "2026-12-03T06:00:00.000Z", first: " " }), "Cashfree received ₹15,000 on 3 Dec from her. Is this her programme payment?");
});

// ── The red line ────────────────────────────────────────────────────────────

test("a payment 2 to 7 days old whose sale Meta does not have carries a red line; not before, not after, not when Meta has it", () => {
  const card = (agoMs: number, more: { inMeta?: true } = {}): ConfirmSale => ({ kind: "match", orderRef: "order_asha", amount: 20000, paidAt: new Date(NOW - agoMs).toISOString(), row: 5, leadId: "dq_fixture_asha", phoneLast4: "0001", first: "Asha", ...more });
  assert.equal(confirmSaleLateLine(card(2 * DAY - 1), NOW), "");
  assert.match(confirmSaleLateLine(card(2 * DAY), NOW), /^Meta does not have this sale yet\. Meta takes it until \d{1,2} \w+\.$/);
  assert.match(confirmSaleLateLine(card(7 * DAY), NOW), /^Meta does not have this sale yet/);
  assert.equal(confirmSaleLateLine(card(7 * DAY + 1), NOW), "", "past Meta's 7 days the card shows the record-only tick instead");
  assert.equal(confirmSaleLateLine(card(3 * DAY, { inMeta: true }), NOW), "");
  // The sale of an unmatched payment may already be marked on her own card, so the line never says Meta lacks it.
  const unmatched: ConfirmSale = { kind: "unmatched", orderRef: "order_none", amount: 20000, paidAt: "2026-12-10T06:00:00.000Z" };
  assert.equal(confirmSaleLateLine(unmatched, Date.parse("2026-12-13T06:00:00.000Z")), "If it is a sale, mark it by 17 Dec. After that Meta does not take it.");
  assert.equal(
    saleNotInMetaLine({ row: 5, leadId: "dq_fixture_asha", first: "Asha", amount: 20000, paidAt: "2026-12-10T06:00:00.000Z" }),
    "Meta does not have Asha's sale of ₹20,000, paid on 10 Dec. Save it again in the CRM by 17 Dec.",
  );
});

// ── The request the button posts ────────────────────────────────────────────

test("the button's request is built with markRequestBody and carries leadId and phoneLast4", () => {
  const card: ConfirmSale = { kind: "match", orderRef: "order_asha", amount: 20000, paidAt: "2026-12-03T06:00:00.000Z", row: 5, leadId: "dq_fixture_asha", phoneLast4: "0001", first: "Asha" };
  assert.deepEqual(confirmSaleRequest(card, false), {
    field: "closed", value: "20000", paidAt: "2026-12-03T06:00:00.000Z", rail: "cashfree", row: 5, leadId: "dq_fixture_asha", phoneLast4: "0001",
  });
  assert.deepEqual(
    confirmSaleRequest(card, false),
    markRequestBody(5, { leadId: "dq_fixture_asha", phoneLast4: "0001" }, { field: "closed", value: "20000", paidAt: "2026-12-03T06:00:00.000Z", rail: "cashfree" }),
  );
  // The tick, and only then the field.
  assert.equal(confirmSaleRequest(card, true).recordOnly, true);
  assert.ok(!("recordOnly" in confirmSaleRequest(card, false)));
  // The order reference, her first name and the card's kind stay on the screen.
  assert.deepEqual(Object.keys(confirmSaleRequest(card, true)).sort(), ["field", "leadId", "paidAt", "phoneLast4", "rail", "recordOnly", "row", "value"]);
  // An amount with paise is posted in a shape the route accepts.
  assert.match(String(confirmSaleRequest({ ...card, amount: 20000.5 }, false).value), /^\d{0,8}(\.\d{1,2})?$/);
  const lib = code("lib/confirm-sale.ts");
  assert.match(lib, /return markRequestBody\(sale\.row, sale, \{/);
});

test("the tick is on from 7 days and a moment, by the sender's own comparison", () => {
  assert.equal(META_ATTRIBUTION_WINDOW_DAYS, 7);
  const paid = (agoMs: number) => ({ paidAt: new Date(NOW - agoMs).toISOString() });
  assert.equal(confirmSaleIsOld(paid(2 * DAY), NOW), false);
  assert.equal(confirmSaleIsOld(paid(7 * DAY), NOW), false, "exactly 7 days is still sent");
  assert.equal(confirmSaleIsOld(paid(7 * DAY + 60_000), NOW), true);
  assert.equal(confirmSaleIsOld({ paidAt: "not a date" }, NOW), false);
  assert.match(code("lib/confirm-sale.ts"), /isStaleForMeta\(paid, nowMs\)/);
});

// ── Both ways, end to end ───────────────────────────────────────────────────

test("a sale inside 7 days confirmed from the new card sends exactly one event with program_<lead id> through the existing path", async () => {
  posted.length = 0;
  const d1 = fakeD1();
  d1.addPayment("order_asha", ASHA["Lead ID"], 20000, 2 * DAY);
  const s = fakeSheet({ [ASHA_ROW]: leadRow(ASHA), 6: leadRow(BINA) });

  const cards = await cardsFor(s, d1.db);
  assert.equal(cards.length, 1);
  const card = matched(cards[0]);
  assert.deepEqual({ row: card.row, leadId: card.leadId, phoneLast4: card.phoneLast4, amount: card.amount, first: card.first }, { row: ASHA_ROW, leadId: "dq_fixture_asha", phoneLast4: "0001", amount: 20000, first: "Asha" });
  assert.equal(confirmSaleIsOld(card, NOW), false, "no tick on a recent payment");
  const body = yesBody(card);
  assert.ok(!("recordOnly" in body));

  const reply = await postSale(s, body, NOW);
  assert.equal(reply.status, 200);
  assert.equal(reply.body.meta?.status, "sent");
  assert.equal(saleSavedText(reply.body.meta?.status), SALE_WORDS.savedSent);

  // One event, the same one "Did she pay?" sends: same name, same id, the payment's own time and amount.
  assert.equal(posted.length, 1, "exactly one event");
  assert.equal(posted[0].data.length, 1);
  const ev = posted[0].data[0];
  assert.equal(ev.event_name, "Purchase");
  assert.equal(ev.event_id, "program_dq_fixture_asha");
  assert.equal(ev.event_id, programEventId(ASHA["Lead ID"]));
  assert.equal(ev.event_time, Math.floor((NOW - 2 * DAY) / 1000));
  assert.equal(ev.custom_data?.value, 20000);
  assert.ok(!("test_event_code" in posted[0]));

  // Her row: the sale, the date the money arrived, the rail, and the stamp.
  assert.equal(s.cellOf(ASHA_ROW, CLOSED_HEADER), "20000");
  assert.equal(s.cellOf(ASHA_ROW, "Programme Value"), "20000");
  assert.equal(s.cellOf(ASHA_ROW, "Paid At"), new Date(NOW - 2 * DAY).toISOString());
  assert.equal(s.cellOf(ASHA_ROW, "Rail"), "cashfree");
  assert.match(s.cellOf(ASHA_ROW, META_SENT_HEADER), /\|Purchase\|20000\|program_dq_fixture_asha$/);
  // Nobody else's row was touched.
  assert.ok(s.writes.every((w) => w.range.endsWith(String(ASHA_ROW))));
  assert.equal(s.cellOf(6, CLOSED_HEADER), "");

  // The sale is recorded, so the card is gone on the next load.
  assert.deepEqual(await cardsFor(s, d1.db), []);
});

test("a second tap on the same card sends nothing: one sale, one event", async () => {
  posted.length = 0;
  const d1 = fakeD1();
  d1.addPayment("order_asha", ASHA["Lead ID"], 20000, 2 * DAY);
  const s = fakeSheet({ [ASHA_ROW]: leadRow(ASHA) });
  const body = yesBody(matched((await cardsFor(s, d1.db))[0]));

  assert.equal((await postSale(s, body, NOW)).body.meta?.status, "sent");
  assert.equal(posted.length, 1);
  const stamp = s.cellOf(ASHA_ROW, META_SENT_HEADER);

  // The same request again: a double tap, or a second tab that still shows the card.
  const again = await postSale(s, body, NOW);
  assert.equal(again.status, 200);
  assert.equal(again.body.meta?.status, "already_sent");
  assert.equal(posted.length, 1, "no second event");
  assert.equal(s.cellOf(ASHA_ROW, META_SENT_HEADER), stamp, "the stamp is the first send's");
  // And a third, a day later, from "Did she pay?" on her card: still nothing.
  const fromCard = markRequestBody(ASHA_ROW, { leadId: "dq_fixture_asha", phoneLast4: "0001" }, { field: "closed", value: "20000", paidAt: new Date(NOW - 2 * DAY).toISOString() });
  assert.equal((await postSale(s, fromCard, NOW + DAY)).body.meta?.status, "already_sent");
  assert.equal(posted.length, 1);
});

test("a sale older than 7 days shows the record-only tick locked on and sends nothing", async () => {
  posted.length = 0;
  const d1 = fakeD1();
  d1.addPayment("order_asha", ASHA["Lead ID"], 20000, 9 * DAY);
  const s = fakeSheet({ [ASHA_ROW]: leadRow(ASHA) });
  const card = matched((await cardsFor(s, d1.db))[0]);

  // The tick: on, and there is nothing on the card that turns it off.
  assert.equal(confirmSaleIsOld(card, NOW), true);
  const component = read("app/admin/ConfirmSaleCard.tsx");
  assert.match(component, /const old = refusedOld \|\| confirmSaleIsOld\(sale, nowMs\);/);
  assert.match(component, /<input type="checkbox" checked disabled readOnly/);
  assert.match(component, /\{CONFIRM_SALE_WORDS\.tickOld\}/);
  assert.doesNotMatch(component, /onChange=/);

  const body = yesBody(card);
  assert.equal(body.recordOnly, true);
  const reply = await postSale(s, body, NOW);
  assert.equal(reply.status, 200);
  assert.equal(reply.body.meta?.status, RECORD_ONLY_STATUS);
  assert.equal(saleSavedText(reply.body.meta?.status), SALE_WORDS.savedRecordOnly);
  assert.equal(posted.length, 0, "nothing was sent");
  // Saved, with the stamp that keeps it out of Meta for good.
  assert.equal(s.cellOf(ASHA_ROW, CLOSED_HEADER), "20000");
  assert.equal(s.cellOf(ASHA_ROW, "Paid At"), new Date(NOW - 9 * DAY).toISOString());
  assert.match(s.cellOf(ASHA_ROW, META_SENT_HEADER), /\|record_only\|20000\|program_dq_fixture_asha$/);
  // A later mark of the same sale without the tick, dated inside 7 days: still not sent.
  const later = markRequestBody(ASHA_ROW, { leadId: "dq_fixture_asha", phoneLast4: "0001" }, { field: "closed", value: "20000", paidAt: new Date(NOW - DAY).toISOString() });
  assert.equal((await postSale(s, later, NOW)).body.meta?.status, "already_sent");
  assert.equal(posted.length, 0);
});

test("the same old sale posted without the tick is refused: nothing saved, nothing sent", async () => {
  posted.length = 0;
  const d1 = fakeD1();
  d1.addPayment("order_asha", ASHA["Lead ID"], 20000, 9 * DAY);
  const s = fakeSheet({ [ASHA_ROW]: leadRow(ASHA) });
  const card = matched((await cardsFor(s, d1.db))[0]);
  // A page that sat open while the payment turned 7 days old would post this.
  const reply = await postSale(s, confirmSaleRequest(card, false), NOW);
  assert.equal(reply.status, 409);
  assert.equal(reply.body.error, "sale_too_old_for_meta");
  assert.equal(saleRefusalText(reply.body.error), SALE_WORDS.tooOld);
  assert.equal(posted.length, 0);
  assert.equal(s.writes.length, 0);
  assert.equal(s.cellOf(ASHA_ROW, CLOSED_HEADER), "");
  // The card then turns the tick on by itself, and his next tap saves it unsent.
  assert.match(read("app/admin/ConfirmSaleCard.tsx"), /if \(body\.error === "sale_too_old_for_meta"\) setRefusedOld\(true\);/);
  assert.equal((await cardsFor(s, d1.db)).length, 1, "the card is still there");
});

test("a payment that is not a programme sale (wrong amount band) never produces a card or a send", async () => {
  posted.length = 0;
  const d1 = fakeD1();
  d1.addPayment("order_fee", ASHA["Lead ID"], 299, DAY);
  d1.addPayment("order_part", ASHA["Lead ID"], 5000, DAY);
  d1.addPayment("order_under", BINA["Lead ID"], 9999, DAY);
  const s = fakeSheet({ [ASHA_ROW]: leadRow(ASHA), 6: leadRow(BINA) });
  assert.deepEqual(await cardsFor(s, d1.db), [], "no card");
  // No card, so no button and no request: the only request builder takes a card.
  assert.equal(posted.length, 0);
  assert.equal(s.writes.length, 0);
  // The other way: one rupee more, and the card is there.
  d1.addPayment("order_bar", BINA["Lead ID"], 10000, DAY);
  const cards = await cardsFor(s, d1.db);
  assert.deepEqual(cards.map((c) => [c.kind, c.orderRef]), [["match", "order_bar"]]);
  assert.equal(posted.length, 0, "listing a card sends nothing");
});

test("a wrong identity is refused (409) and sends nothing", async () => {
  posted.length = 0;
  const d1 = fakeD1();
  d1.addPayment("order_asha", ASHA["Lead ID"], 20000, 2 * DAY);
  const loaded = fakeSheet({ [ASHA_ROW]: leadRow(ASHA) });
  const body = yesBody(matched((await cardsFor(loaded, d1.db))[0]));

  // Between the page load and the tap, the row number came to hold another woman.
  const moved = fakeSheet({ [ASHA_ROW]: leadRow(BINA), 6: leadRow(ASHA) });
  const reply = await postSale(moved, body, NOW);
  assert.equal(reply.status, 409);
  assert.equal(reply.body.error, ROW_CHANGED_ERROR);
  assert.equal(posted.length, 0, "nothing was sent");
  assert.equal(moved.writes.length, 0, "nothing was written");
  assert.equal(moved.cellOf(ASHA_ROW, CLOSED_HEADER), "");
  assert.equal(moved.cellOf(ASHA_ROW, META_SENT_HEADER), "");

  // Her lead id on the row, another phone: refused the same way.
  const otherPhone = fakeSheet({ [ASHA_ROW]: leadRow({ ...ASHA, Phone: "9000000009" }) });
  assert.equal((await postSale(otherPhone, body, NOW)).status, 409);
  // A request with the identity left out: refused.
  const bare = { ...body, leadId: "", phoneLast4: "" };
  assert.equal((await postSale(loaded, bare, NOW)).status, 409);
  assert.equal(posted.length, 0);
  assert.equal(otherPhone.writes.length + loaded.writes.length, 0);

  // The other way: the same request against the row as the page read it is sent.
  assert.equal((await postSale(loaded, body, NOW)).body.meta?.status, "sent");
  assert.equal(posted.length, 1);
});

test("an unmatched payment has no row, no identity and no way to the sale route", async () => {
  posted.length = 0;
  const d1 = fakeD1();
  d1.addPayment("order_nolead", null, 30000, DAY);
  const s = fakeSheet({ [ASHA_ROW]: leadRow(ASHA) });
  const cards = await cardsFor(s, d1.db);
  assert.deepEqual(cards.map((c) => c.kind), ["unmatched"]);
  assert.deepEqual(Object.keys(cards[0]).sort(), ["amount", "kind", "orderRef", "paidAt"]);
  // The component posts a sale for a matched card only.
  const component = code("app/admin/ConfirmSaleCard.tsx");
  const unmatchedCard = component.slice(component.indexOf("function UnmatchedCard"), component.indexOf("export function ConfirmSales"));
  assert.doesNotMatch(unmatchedCard, /\/api\/admin\/mark|confirmSaleRequest/);
  assert.equal(posted.length, 0);
});

// ── One sale, one place (decision 4): the check in the sale route, both ways ─

const STAMP = new Date(NOW - 20 * DAY).toISOString();
// The three kinds of row with no quiz behind them, as their writers leave them.
const DIRECT = { "Timestamp": STAMP, "Lead ID": "cal_fixture_uid_esha", Name: "Esha Example", Phone: "9000000005", Email: "esha@mail.invalid", Status: "booked_direct" };
const ORPHAN = { "Timestamp": STAMP, "Lead ID": "dq_fixture_farah", Name: "Farah Example", Phone: "9000000006", Email: "farah@mail.invalid", Status: "payment_received|20000INR|orphan" };
const NO_ID = { "Timestamp": STAMP, "Lead ID": "", Name: "Gita Example", Phone: "9000000007", Email: "gita@mail.invalid", Status: "lead_captured" };
/** What "Did she pay?" posts for a row, with the identity the desk was handed for it: the identity check passes. */
const cardBody = (row: number, lead: { "Lead ID": string; Phone: string }, more: Record<string, unknown> = {}) =>
  markRequestBody(row, rowIdentity(lead["Lead ID"], lead.Phone), { field: "closed", value: "20000", paidAt: new Date(NOW - DAY).toISOString(), ...more });

test("a sale on a row with NO quiz behind it is refused before any write: 409 no_quiz_row, no cell, no event", async () => {
  posted.length = 0;
  for (const lead of [DIRECT, ORPHAN, NO_ID]) {
    const s = fakeSheet({ [ASHA_ROW]: leadRow(lead), 6: leadRow(ASHA) });
    const reply = await postSale(s, cardBody(ASHA_ROW, lead), NOW);
    const what = lead["Lead ID"] || "no lead id";
    assert.equal(reply.status, 409, what);
    assert.deepEqual(reply.body, { error: "no_quiz_row", message: "No quiz row. If she came from the Instant Form, mark her in the CRM." }, what);
    // The desk shows that sentence, not a status code.
    assert.equal(saleRefusalText(reply.body.error), reply.body.message);
    assert.equal(s.writes.length, 0, `${what}: no cell was written`);
    for (const title of [CLOSED_HEADER, "Paid", "Programme Value", META_SENT_HEADER]) assert.equal(s.cellOf(ASHA_ROW, title), "", `${what}: ${title}`);

    // The "Record only" tick does not change the place: still refused, still nothing written, no stamp.
    const ticked = await postSale(s, cardBody(ASHA_ROW, lead, { paidAt: new Date(NOW - 30 * DAY).toISOString(), recordOnly: true }), NOW);
    assert.equal(ticked.status, 409, what);
    assert.equal(ticked.body.error, "no_quiz_row", what);
    assert.equal(s.writes.length, 0, `${what}: no cell was written with the tick either`);
  }
  assert.equal(posted.length, 0, "nothing reached the sender");

  // "Confirm this sale": a payment whose lead id sits only on such a row has no row to confirm on, so no button.
  const d1 = fakeD1();
  d1.addPayment("order_farah", ORPHAN["Lead ID"], 20000, 2 * DAY);
  const s = fakeSheet({ [ASHA_ROW]: leadRow(ORPHAN) });
  assert.deepEqual((await cardsFor(s, d1.db)).map((c) => [c.kind, c.orderRef]), [["unmatched", "order_farah"]]);
  assert.equal(posted.length, 0);
});

test("the same sale on a row WITH a quiz behind it is written and sent once, with program_<lead id>, as before", async () => {
  posted.length = 0;
  const s = fakeSheet({ [ASHA_ROW]: leadRow({ ...ASHA, Status: "lead_captured" }), 6: leadRow(DIRECT) });
  const body = cardBody(ASHA_ROW, ASHA);
  const reply = await postSale(s, body, NOW);
  assert.equal(reply.status, 200);
  assert.equal(reply.body.meta?.status, "sent");
  assert.equal(posted.length, 1, "exactly one event");
  const ev = posted[0].data[0];
  assert.equal(ev.event_name, "Purchase");
  assert.equal(ev.event_id, "program_dq_fixture_asha");
  assert.equal(ev.event_id, programEventId(ASHA["Lead ID"]));
  assert.equal(ev.event_time, Math.floor((NOW - DAY) / 1000));
  assert.equal(ev.custom_data?.value, 20000);
  assert.equal(s.cellOf(ASHA_ROW, CLOSED_HEADER), "20000");
  assert.match(s.cellOf(ASHA_ROW, META_SENT_HEADER), /\|Purchase\|20000\|program_dq_fixture_asha$/);
  // A second tap sends nothing: the "Meta Sent" guard is the one it always was.
  assert.equal((await postSale(s, body, NOW)).body.meta?.status, "already_sent");
  assert.equal(posted.length, 1);
  // The row beside hers, which has no quiz behind it, was not touched.
  assert.ok(s.writes.every((w) => w.range.endsWith(String(ASHA_ROW))));

  // Every shape the rule does not name passes as it did: an id from before today's prefixes,
  // a quiz id on a row the booking webhook had to create, and a row whose payment was matched.
  const others = [
    { ...ASHA, "Lead ID": "lead_2025_0042", Status: "" },
    { ...ASHA, "Lead ID": "sched_1765000000000_ab12cd", Status: "booked_direct" },
    { ...ASHA, "Lead ID": "dq_1765000000000_ab12cd", Status: "payment_received|20000INR" },
  ];
  for (const lead of others) {
    posted.length = 0;
    const sheet = fakeSheet({ [ASHA_ROW]: leadRow(lead) });
    const out = await postSale(sheet, cardBody(ASHA_ROW, lead), NOW);
    assert.equal(out.body.meta?.status, "sent", lead["Lead ID"]);
    assert.equal(posted.length, 1, lead["Lead ID"]);
    assert.equal(posted[0].data[0].event_id, `program_${lead["Lead ID"]}`);
  }
});

test("every other mark on a row with no quiz behind it still works: she joined, the decision-maker answer, a cleared sale", async () => {
  posted.length = 0;
  const s = fakeSheet({ [ASHA_ROW]: leadRow(DIRECT) });
  const sent = rowIdentity(DIRECT["Lead ID"], DIRECT.Phone);
  // The route's steps for a mark that is not a sale: open, identity check, the column, the value.
  // (lib/sale-place.test.ts pins that the route's place check sits behind `isSale` only.)
  for (const [title, value] of [["Showed", "Y"], ["DM Present", "yes"], [CLOSED_HEADER, "0"]] as const) {
    const amount = title === CLOSED_HEADER ? parseFloat(value) : NaN;
    const isSale = title === CLOSED_HEADER && Number.isFinite(amount) && amount > 0;
    assert.equal(isSale, false, title);
    const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
    const who = await checkRowIdentity({ sheets: s.sheets, ...SHEET, row: ASHA_ROW, header: cols.header, sent });
    assert.equal(who.ok, true, title);
    const col = await cols.resolve(title);
    assert.ok(col.ok, title);
    await writeRowCells({ sheets: s.sheets, ...SHEET, row: ASHA_ROW, cells: [{ index: col.index, value }] });
    assert.equal(s.cellOf(ASHA_ROW, title), value);
  }
  assert.equal(s.writes.length, 3);
  assert.equal(posted.length, 0);
});

// ── "Not a programme sale" and "Done, hide this" ────────────────────────────

test("the two answers that hide a card are parsed strictly", () => {
  assert.deepEqual([...CONFIRM_SALE_ANSWERS], [NOT_A_SALE_KIND, PAYMENT_HANDLED_KIND]);
  assert.equal(NOT_A_SALE_KIND, "not_a_sale");
  assert.deepEqual(parseConfirmSaleAnswer({ orderRef: " order_1 ", answer: "not_a_sale" }), { ok: true, orderRef: "order_1", answer: "not_a_sale" });
  assert.deepEqual(parseConfirmSaleAnswer({ orderRef: "order_1", answer: "payment_handled" }), { ok: true, orderRef: "order_1", answer: "payment_handled" });
  assert.deepEqual(parseConfirmSaleAnswer({ orderRef: "", answer: "not_a_sale" }), { ok: false, error: "order_ref_required" });
  assert.deepEqual(parseConfirmSaleAnswer({ orderRef: 7, answer: "not_a_sale" }), { ok: false, error: "order_ref_required" });
  assert.deepEqual(parseConfirmSaleAnswer({ orderRef: "x".repeat(201), answer: "not_a_sale" }), { ok: false, error: "order_ref_required" });
  // Any other kind is refused: this route cannot write a claim another feature reads.
  for (const answer of ["confirm", "story", "", undefined, "NOT_A_SALE"]) {
    assert.deepEqual(parseConfirmSaleAnswer({ orderRef: "order_1", answer }), { ok: false, error: "answer_invalid" }, String(answer));
  }
  assert.deepEqual(parseConfirmSaleAnswer(null), { ok: false, error: "order_ref_required" });
});

test("the route behind those two buttons stores the answer and does nothing else", () => {
  const route = code("app/api/admin/confirm-sale/route.ts");
  assert.match(route, /if \(!checkAdminKey\(req\)\) return NextResponse\.json\(\{ error: "unauthorized" \}, \{ status: 401 \}\)/);
  assert.match(route, /const stored = await claimKind\(await getLedgerDb\(\), parsed\.orderRef, parsed\.answer, Date\.now\(\)\)/);
  assert.match(route, /if \(stored === "unclaimed"\) return NextResponse\.json\(\{ error: "not_saved" \}, \{ status: 503 \}\)/);
  // No sender, no sheet, no message.
  assert.doesNotMatch(route, /meta-conversion|server-tracking|sendCAPIEvent|sendProgramConversion|sendWin|leads-mark|getSheetsClient|whatsapp|recordPayment/i);
  // The log line carries the answer only.
  for (const line of route.split("\n").filter((l) => /console\.(log|warn|error)/.test(l))) {
    assert.doesNotMatch(line, /orderRef|amount|name|phone/, line.trim());
  }
});

// ── No new way to Meta ──────────────────────────────────────────────────────

test("the new files import no sender, and the card reaches Meta only through /api/admin/mark", () => {
  for (const file of ["lib/confirm-sale.ts", "lib/pay-asks.ts", "app/admin/ConfirmSaleCard.tsx", "app/api/admin/confirm-sale/route.ts"]) {
    assert.doesNotMatch(code(file), /meta-conversion|server-tracking|sendCAPIEvent|sendProgramConversion|sendWinOnce|sendWinToMeta|fbq\(|dataLayer/, file);
  }
  const component = code("app/admin/ConfirmSaleCard.tsx");
  assert.match(component, /fetch\("\/api\/admin\/mark", \{[\s\S]{0,220}?body: JSON\.stringify\(confirmSaleRequest\(sale, old\)\),/);
  assert.equal((component.match(/"\/api\/admin\/mark"/g) ?? []).length, 1);
  // A double tap is dropped while the first is running, and the card leaves the screen once saved.
  assert.match(component, /once\("answer", async \(\) => \{/);
  assert.match(component, /setGone\(true\);\s+hooks\.onChanged\(\);/);
});

test("every file in app/ that posts a mark is one of the three known files", () => {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(e.name) && /["'`]\/api\/admin\/mark["'`]/.test(code(p))) found.push(p);
    }
  };
  walk("app");
  assert.deepEqual(found.sort(), ["app/admin/AnalyticsDashboard.tsx", "app/admin/ConfirmSaleCard.tsx", "app/admin/JourneyCard.tsx"]);
});

test("the sale route hands a sale to recordProgrammeSale as postSale does, and the core still runs its steps in order and sends from one place", () => {
  const MARK = code("app/api/admin/mark/route.ts");
  const handOff = [
    "const isSale = field === \"closed\" && Number.isFinite(amount) && amount > 0;",
    "await recordProgrammeSale(",
    "paidAtMs: parsePaidAt(body.paidAt),",
    "recordOnly: body.recordOnly === true,",
    "collected: Number(body.collected),",
    "rail: body.rail === undefined ? undefined : String(body.rail),",
    "nowMs: Date.now(),",
    "{ open: getSheetsClient, sheetName: SHEET_NAME },",
  ];
  let from = MARK.indexOf("export async function POST");
  for (const step of handOff) {
    const i = MARK.indexOf(step, from);
    assert.ok(i >= 0, `the route no longer has, in order: ${step}`);
    from = i + step.length;
  }
  assert.equal((MARK.match(/recordProgrammeSale\(/g) ?? []).length, 1);
  assert.doesNotMatch(MARK, /sendWinOnce|sendProgramConversion|planSaleWrite/, "the route itself no longer sends or plans a sale");

  const CORE = code("lib/record-sale-core.ts");
  const order = [
    "const refused = saleRefusal({ paidAtMs, nowMs, recordOnly });",
    "const cols = await openLeadsColumns({ sheets, spreadsheetId: sheetId, sheetName });",
    // WP-R4 put the one-place check between the identity check and the first column: nothing else moved.
    "const who = await checkRowIdentity({ sheets, spreadsheetId: sheetId, sheetName, row, header: cols.header, sent });\n    if (!who.ok) return identityRefusal(who);\n    if (!rowHasQuiz(cols.header, who.values)) {\n      return { status: 409, body: { error: NO_QUIZ_ROW_ERROR, message: NO_QUIZ_ROW_MESSAGE } };\n    }\n    const col = await cols.resolve(CLOSED_HEADER);",
    "const plan = planSaleWrite({",
    "await writeRowCells({ sheets, spreadsheetId: sheetId, sheetName, row, cells });",
    "if (!plan.sendToMeta) {",
    "const received = sale.collected > 0 && sale.collected < amount ? sale.collected : amount;",
    "meta = await sendWinToMeta(sheets, sheetId, sheetName, cols, row, received, plan.closedAtMs, nowMs, sent);",
  ];
  from = CORE.indexOf("export async function recordProgrammeSale");
  for (const step of order) {
    const i = CORE.indexOf(step, from);
    assert.ok(i >= 0, `lib/record-sale-core no longer has, in order: ${step.split("\n")[0]}`);
    from = i + step.length;
  }
  assert.equal((CORE.match(/sendWinOnce\(\{/g) ?? []).length, 1);
  assert.equal((CORE.match(/return sendProgramConversion\(\{/g) ?? []).length, 1);
});

// ── "Did she pay?" on a card whose call nobody has marked ───────────────────

const iso = (t: number) => new Date(t).toISOString();
function facts(o: Partial<CardFacts> = {}): CardFacts {
  return {
    key: "p:9000000001",
    name: "Asha Example",
    phone: "9000000001",
    email: "asha@mail.invalid",
    stage: "unknown",
    reached: { new: { at: iso(NOW - 3 * DAY), inferred: false } },
    firstLeadAt: iso(NOW - 3 * DAY),
    booking: { uid: "uid_asha", startAt: iso(NOW - 20 * HOUR), createdAt: iso(NOW - 3 * DAY), cancelled: false },
    call: null,
    won: false,
    agreedButUnpaid: false,
    report: null,
    marks: {},
    inbox: { lastIn: 0, lastOut: 0, lastManualOut: 0, lastFailed: 0, lastReminder: 0 },
    action: null,
    queueIndex: -1,
    draft: null,
    payLink: null,
    templates: { followups: false, reminder: false },
    paidAsk: null,
    badge: null,
    ...o,
  };
}
const markCallItem: ActionItem = {
  personId: "p:9000000001", name: "Asha Example", phone: "9000000001", leadRow: ASHA_ROW, bookingUid: "uid_asha",
  kind: "mark_call", label: ACTION_LABEL.mark_call, since: iso(NOW - 19 * HOUR), waitMin: 19 * 60, overdue: true, tone: "amber",
};
const unmarkedAsk: PaidAsk = { row: ASHA_ROW, leadId: "dq_fixture_asha", phoneLast4: "0001", pitched: 0, objection: "", daysSince: 0, dmPresent: "", unmarked: true };

test("an unmarked call: 'Did she join?' stays first, 'Did she pay?' is second, with the guide's reason", () => {
  const card = buildCard(facts({ action: markCallItem, queueIndex: 0, paidAsk: unmarkedAsk }), NOW);
  assert.equal(card.primary?.id, "mark_call");
  assert.equal(card.primary?.label, "Did she join?");
  const pay = card.secondary.find((a) => a.id === "paid_ask");
  assert.ok(pay, "the pay question is on the card");
  assert.equal(pay.label, "Did she pay?");
  assert.equal(pay.reason, CONFIRM_SALE_WORDS.unmarkedReason);
  assert.deepEqual(card.paidAsk, unmarkedAsk);
  // Without the ask, the card is what it was: only "Did she join?".
  const before = buildCard(facts({ action: markCallItem, queueIndex: 0 }), NOW);
  assert.equal(before.primary?.id, "mark_call");
  assert.equal(before.secondary.some((a) => a.id === "paid_ask"), false);
});

test("a call marked joined keeps the reason it had, and a won card is never asked", () => {
  const start = NOW - 10 * DAY;
  const attended: PaidAsk = { row: ASHA_ROW, leadId: "dq_fixture_asha", phoneLast4: "0001", pitched: 20000, objection: "", daysSince: 10, dmPresent: "" };
  const held = { attended: true, occurredAt: iso(start), pricePitched: 20000, amountAgreed: null, namedPrice: false };
  const card = buildCard(facts({ stage: "lost", booking: { uid: "uid_asha", startAt: iso(start), createdAt: iso(start - DAY), cancelled: false }, call: held, paidAsk: attended, marks: { followup_3: { at: NOW - DAY, url: "" } } }), NOW);
  assert.equal(card.primary?.id, "paid_ask");
  assert.equal(card.primary?.reason, "No programme payment is recorded since her call. If it came by UPI or bank transfer, mark it here.");
  const won = buildCard(facts({ stage: "won", won: true, paidAsk: unmarkedAsk }), NOW);
  assert.equal([won.primary, ...won.secondary].some((a) => a?.id === "paid_ask"), false);
});

test("a booking with no lead row shows the note and no amount fields; a row is never guessed", () => {
  const cardFile = read("app/admin/JourneyCard.tsx");
  // The control returns the note before the form, so the form never sees a null row.
  const control = cardFile.slice(cardFile.indexOf("export function PaidControl"), cardFile.indexOf("function PaidForm"));
  // WP-R4 widened the condition (a row with no quiz behind it gets the same note) and
  // drops the note only where the card's own line above already says it.
  assert.match(control, /if \(!hasRow\(ask\) \|\| ask\.noQuizRow\) \{[\s\S]{0,400}?\{reasonShown \? null : <Note t=\{t\}>\{CONFIRM_SALE_WORDS\.noRow\}<\/Note>\}[\s\S]{0,60}?\);\s+\}\s+return <PaidForm /);
  assert.doesNotMatch(control, /\/api\/admin\/mark|markRequestBody|<input|Paid \{inr/);
  assert.match(cardFile, /const hasRow = \(ask: PaidAsk\): ask is RowAsk => typeof ask\.row === "number";/);
  assert.match(cardFile, /function PaidForm\(\{[^)]*\}: \{ t: Tokens; ask: RowAsk;/);
  // The card for an unmarked call hides the call facts it does not have, and says why it is there when it is the second button.
  assert.match(cardFile, /callFacts=\{!card\.paidAsk\.unmarked\}/);
  assert.match(cardFile, /note=\{card\.paidAsk\.unmarked && role === "secondary" \? action\.reason : undefined\}/);
  // The ask with no row, built into a card: the type allows it and nothing fills one in.
  const noRow: PaidAsk = { row: null, leadId: "", phoneLast4: "", pitched: 0, objection: "", daysSince: 0, dmPresent: "", unmarked: true };
  const card = buildCard(facts({ action: markCallItem, queueIndex: 0, paidAsk: noRow }), NOW);
  assert.equal(card.paidAsk?.row, null);
});

test("Today shows the cards at the top, from the feed's confirmSales", () => {
  const today = read("app/admin/Today.tsx");
  assert.match(today, /<ConfirmSales t=\{t\} hooks=\{hooks\} nowMs=\{nowMs\} sales=\{d\?\.confirmSales \?\? \[\]\} \/>/);
  assert.ok(today.indexOf("<ConfirmSales ") < today.indexOf('aria-label="Overdue"'), "above the overdue section");
  assert.match(code("app/admin/ConfirmSaleCard.tsx"), /if \(sales\.length === 0\) return null;/);
});
