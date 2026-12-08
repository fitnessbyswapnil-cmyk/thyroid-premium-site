/**
 * "Record an old sale" (lib/old-sale, POST /api/admin/record-sale). DATA-01.
 *
 * The form always records only. These tests run the real module against an
 * in-memory sheet: no network, no credentials, nothing touches the live
 * sheet, and nothing here can reach Meta or WhatsApp. Made-up women only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  OLD_SALE_REFUSAL_STATUS, manualLeadId, oldSaleEventId, parseOldSale, planOldSale, recordOldSale,
} from "./old-sale.ts";
import { programEventId } from "./meta-conversion.ts";
import { colLetter, type SheetsClient } from "./lead-sheet.ts";
import { headerIndex } from "./leads-columns.ts";
import { LEADS_MIN_WIDTH } from "./header-cells.ts";
import { SALE_WORDS, saleRefusalText } from "./sale-words.ts";

const NOW = Date.parse("2026-12-09T06:00:00.000Z");
const DAY = 86_400_000;
const SHEET = { spreadsheetId: "sheet-id", sheetName: "Leads" } as const;

// A header as wide as the live one, with the columns this module reads or
// writes scattered through it, so nothing can pass by sitting at a low index.
const NAMED: Record<number, string> = {
  0: "Timestamp", 1: "Lead ID", 2: "Name", 3: "Phone", 4: "Email", 16: "Status", 17: "Payment Date",
  18: "Booking Status", 19: "Session Date", 40: "Welcome", 53: "Paid", 54: "Paid Amount", 59: "Paid At",
  82: "Rail", 83: "Programme Value", 84: "Programme Collected", 86: "Payment Plan", 87: "Meta Sent",
};
const WIDTH = Math.max(LEADS_MIN_WIDTH, 97);
const HEADER = Array.from({ length: WIDTH }, (_, i) => NAMED[i] ?? `Column ${i}`);
const at = (title: string) => headerIndex(HEADER, title);
const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;

function row(fields: Record<string, string>): string[] {
  const r = HEADER.map(() => "");
  for (const [title, v] of Object.entries(fields)) {
    const i = at(title);
    if (i < 0) throw new Error(`no column named ${title}`);
    r[i] = v;
  }
  return r;
}

type Write = { range: string; value: string; raw: boolean };
function fakeSheet(data: string[][]) {
  const row1 = [...HEADER];
  const rows = data.map((r) => [...r]); // rows[0] is sheet row 2
  const writes: Write[] = [];
  const appended: { values: string[]; raw: boolean; range: string }[] = [];
  let batchUpdates = 0;
  const trim = (a: string[]) => {
    let end = a.length;
    while (end > 0 && !a[end - 1]) end--;
    return a.slice(0, end);
  };
  const rowAt = (n: number) => (n === 1 ? row1 : rows[n - 2] ?? []);
  const client = {
    spreadsheets: {
      // The grid is wider than row 1, as the live one is: a new header fits without widening.
      get: async () => ({ data: { sheets: [{ properties: { title: "Leads", sheetId: 7, gridProperties: { columnCount: WIDTH + 20 } } }] } }),
      values: {
        get: async ({ range }: { range: string }) => {
          if (range === "Leads!1:1") return { data: { values: [trim(row1)] } };
          const m = /^Leads!([A-Z]+)1$/.exec(range);
          if (m) {
            const v = row1[colIndex(m[1])] ?? "";
            return { data: v ? { values: [[v]] } : {} };
          }
          throw new Error(`fake sheet: unexpected read ${range}`);
        },
        batchGet: async ({ ranges, majorDimension }: { ranges: string[]; majorDimension?: string }) => ({
          data: {
            valueRanges: ranges.map((range) => {
              const m = /^Leads!([A-Z]+):([A-Z]+)$/.exec(range);
              if (!m || m[1] !== m[2] || majorDimension !== "COLUMNS") throw new Error(`fake sheet: unexpected batchGet ${range}`);
              const c = colIndex(m[1]);
              const col: string[] = [];
              for (let n = 1; n <= rows.length + 1; n++) col.push(rowAt(n)[c] ?? "");
              const t = trim(col);
              return t.length ? { range, values: [t] } : { range };
            }),
          },
        }),
        update: async ({ range, requestBody }: { range: string; requestBody: { values: unknown[][] } }) => {
          const m = /^Leads!([A-Z]+)1$/.exec(range);
          if (!m) throw new Error(`fake sheet: unexpected update ${range}`);
          row1[colIndex(m[1])] = String(requestBody.values[0][0]);
          writes.push({ range, value: String(requestBody.values[0][0]), raw: true });
          return { data: {} };
        },
        batchUpdate: async ({ requestBody }: { requestBody: { valueInputOption: string; data: { range: string; values: unknown[][] }[] } }) => {
          batchUpdates++;
          for (const d of requestBody.data) {
            const m = /^Leads!([A-Z]+)(\d+)$/.exec(d.range);
            if (!m || d.values.length !== 1 || d.values[0].length !== 1) throw new Error(`fake sheet: not a single cell: ${d.range}`);
            const n = Number(m[2]);
            const target = n === 1 ? row1 : (rows[n - 2] ??= []);
            target[colIndex(m[1])] = String(d.values[0][0]);
            writes.push({ range: d.range, value: String(d.values[0][0]), raw: requestBody.valueInputOption === "RAW" });
          }
          return { data: {} };
        },
        append: async (p: { range: string; valueInputOption: string; insertDataOption: string; requestBody: { values: string[][] } }) => {
          assert.equal(p.insertDataOption, "INSERT_ROWS");
          assert.equal(p.requestBody.values.length, 1, "one row");
          appended.push({ values: [...p.requestBody.values[0]], raw: p.valueInputOption === "RAW", range: p.range });
          rows.push([...p.requestBody.values[0]]);
          return { data: {} };
        },
      },
    },
  };
  return { sheets: client as unknown as SheetsClient, row1, rows, writes, appended, batchUpdates: () => batchUpdates };
}

const SALE = { phone: "9000000201", name: "Asha Example", amount: 25000, paidAtMs: NOW - 60 * DAY };
const PAID_ISO = new Date(SALE.paidAtMs).toISOString();

// ── The form, parsed ─────────────────────────────────────────────────────────

test("the form needs a 10-digit phone, a name, a whole amount above 0 and a date", () => {
  const good = { phone: "+91 90000 00201", name: "  Asha   Example ", amount: "25,000", paidAt: PAID_ISO };
  assert.deepEqual(parseOldSale(good), { ok: true, sale: SALE });
  assert.deepEqual(parseOldSale({ ...good, phone: "09000000201", amount: 25000 }), { ok: true, sale: SALE });
  for (const phone of ["", "12345", "900000020", "90000002011", "919000000201234"]) {
    assert.deepEqual(parseOldSale({ ...good, phone }), { ok: false, error: "phone_invalid" }, phone);
  }
  assert.deepEqual(parseOldSale({ ...good, name: "   " }), { ok: false, error: "name_required" });
  for (const amount of ["", "0", "abc", -5, 0, 2500.5, NaN]) {
    assert.deepEqual(parseOldSale({ ...good, amount }), { ok: false, error: "amount_invalid" }, String(amount));
  }
  for (const paidAt of [undefined, "", "last month", 1764570600000]) {
    assert.deepEqual(parseOldSale({ ...good, paidAt }), { ok: false, error: "paid_at_required" }, String(paidAt));
  }
  assert.equal(parseOldSale({ ...good, name: "x".repeat(200) }).ok && true, true);
});

test("every refusal has a status and words", () => {
  assert.equal(OLD_SALE_REFUSAL_STATUS.sale_already_recorded, 409);
  for (const e of ["phone_invalid", "name_required", "amount_invalid", "paid_at_required"] as const) assert.equal(OLD_SALE_REFUSAL_STATUS[e], 400);
  for (const e of Object.keys(OLD_SALE_REFUSAL_STATUS)) assert.notEqual(saleRefusalText(e), "", e);
  assert.equal(saleRefusalText("paid_at_required"), SALE_WORDS.dateRequired);
});

test("the stamp's event id is the id the sender would use, without importing the sender", () => {
  for (const seed of ["dq_test_1", "manual_1765260000000", " row12 ", ""]) assert.equal(oldSaleEventId(seed), programEventId(seed));
  assert.equal(manualLeadId(NOW), `manual_${NOW}`);
});

// ── Against the sheet ────────────────────────────────────────────────────────

test("she has a row and no sale: the sale goes on her first row in one write, stamped record_only", async () => {
  const s = fakeSheet([
    row({ Timestamp: "2026-10-01T05:00:00.000Z", "Lead ID": "dq_test_other", Name: "Test Meera", Phone: "9000000299" }),
    row({ Timestamp: "2026-10-02T05:00:00.000Z", "Lead ID": "dq_test_first", Name: "Asha Example", Phone: "919000000201" }),
    row({ Timestamp: "2026-10-09T05:00:00.000Z", "Lead ID": "dq_test_second", Name: "Asha Example", Phone: "9000000201.0" }),
  ]);
  const done = await recordOldSale({ sheets: s.sheets, ...SHEET, sale: SALE, nowMs: NOW });
  assert.deepEqual(done, { ok: true, action: "update" });
  assert.equal(s.appended.length, 0, "no new row");
  assert.equal(s.batchUpdates(), 1, "ONE write to her row");

  // "Closed ₹" and "Programme Closed At" were not in row 1: each is one cell past the last column.
  const header = s.writes.filter((w) => /^Leads![A-Z]+1$/.test(w.range));
  assert.deepEqual(header.map((w) => w.value).sort(), ["Closed ₹", "Programme Closed At"]);
  assert.ok(header.every((w) => colIndex(/^Leads!([A-Z]+)1$/.exec(w.range)![1]) >= WIDTH), "past the last column, never on a live one");
  assert.deepEqual(s.row1.slice(0, WIDTH), HEADER, "row 1 is otherwise untouched");

  const cells = s.writes.filter((w) => !/^Leads![A-Z]+1$/.test(w.range));
  assert.ok(cells.every((w) => /^Leads![A-Z]+3$/.test(w.range)), "every value on sheet row 3, her first row");
  assert.ok(cells.every((w) => w.raw), "RAW: text stays text");
  const hers = s.rows[1];
  const read = (title: string) => hers[headerIndex(s.row1, title)];
  assert.equal(read("Closed ₹"), "25000");
  assert.equal(read("Paid"), "Y");
  assert.equal(read("Paid Amount"), "25000");
  assert.equal(read("Paid At"), PAID_ISO, "the real sale date");
  assert.equal(read("Programme Value"), "25000");
  assert.equal(read("Programme Collected"), "25000");
  assert.equal(read("Programme Closed At"), PAID_ISO);
  assert.equal(read("Payment Plan"), "full");
  assert.equal(read("Rail"), "manual");
  assert.equal(read("Meta Sent"), `${new Date(NOW).toISOString()}|record_only|25000|program_dq_test_first`);
  assert.equal(read("Lead ID"), "dq_test_first", "her identity cells are not touched");
  assert.equal(read("Booking Status"), "");
  // The other woman, and her own later row, are as they were.
  assert.equal(s.rows[0][at("Paid")], "");
  assert.equal(s.rows[2][at("Paid")], "");
});

test("her phone already has a sale: refused, and nothing at all is written", async () => {
  const soldRows: Record<string, string>[] = [{ "Programme Value": "30000" }, { "Paid Amount": "30000", "Programme Value": "30000.0" }];
  for (const sold of soldRows) {
    const s = fakeSheet([
      row({ "Lead ID": "dq_test_first", Name: "Asha Example", Phone: "9000000201" }),
      row({ "Lead ID": "dq_test_second", Name: "Asha Example", Phone: "9000000201", ...sold }),
    ]);
    // Row 1 has no "Closed ₹" and no "Programme Closed At" here. A refusal
    // comes before either is added: not even a header cell is written.
    const done = await recordOldSale({ sheets: s.sheets, ...SHEET, sale: SALE, nowMs: NOW });
    assert.deepEqual(done, { ok: false, error: "sale_already_recorded" });
    assert.deepEqual(s.writes, []);
    assert.deepEqual(s.appended, []);
  }
  // The sale cell itself counts too.
  const s = fakeSheet([row({ "Lead ID": "dq_test_first", Phone: "9000000201" })]);
  s.row1[WIDTH] = "Closed ₹";
  s.row1[WIDTH + 1] = "Programme Closed At";
  s.rows[0][WIDTH] = "20000";
  assert.deepEqual(await recordOldSale({ sheets: s.sheets, ...SHEET, sale: SALE, nowMs: NOW }), { ok: false, error: "sale_already_recorded" });
  assert.deepEqual(s.writes, []);
});

test("she has no row: one row is appended, every cell under its own header", async () => {
  const s = fakeSheet([row({ "Lead ID": "dq_test_other", Name: "Test Meera", Phone: "9000000299" })]);
  s.row1[WIDTH] = "Closed ₹";
  s.row1[WIDTH + 1] = "Programme Closed At";
  const done = await recordOldSale({ sheets: s.sheets, ...SHEET, sale: SALE, nowMs: NOW });
  assert.deepEqual(done, { ok: true, action: "append" });
  assert.deepEqual(s.writes, [], "no cell of an existing row, no header");
  assert.equal(s.appended.length, 1);
  assert.equal(s.appended[0].raw, true, "RAW: a name is never read as a formula");
  assert.equal(s.appended[0].range, "Leads!A1");

  const v = s.appended[0].values;
  const filled = Object.fromEntries(v.map((x, i) => [s.row1[i], x] as const).filter(([, x]) => x !== ""));
  assert.deepEqual(filled, {
    Timestamp: PAID_ISO, // the sale date, so she counts in the month she bought
    "Lead ID": `manual_${NOW}`,
    Name: "Asha Example",
    Phone: "9000000201",
    "Closed ₹": "25000",
    Paid: "Y",
    "Paid Amount": "25000",
    "Paid At": PAID_ISO,
    Rail: "manual",
    "Programme Value": "25000",
    "Programme Collected": "25000",
    "Programme Closed At": PAID_ISO,
    "Payment Plan": "full",
    "Meta Sent": `${new Date(NOW).toISOString()}|record_only|25000|program_manual_${NOW}`,
  });
  // The cells a timed message reads stay empty, so none reads her as someone to write to.
  for (const title of ["Booking Status", "Session Date", "Welcome", "Status", "Email", "Payment Date"]) assert.equal(v[at(title)] ?? "", "", title);
});

test("a formula typed as a name is stored as text", async () => {
  const s = fakeSheet([]);
  s.row1[WIDTH] = "Closed ₹";
  s.row1[WIDTH + 1] = "Programme Closed At";
  await recordOldSale({ sheets: s.sheets, ...SHEET, sale: { ...SALE, name: "=HYPERLINK(1)" }, nowMs: NOW });
  assert.equal(s.appended[0].raw, true);
  assert.equal(s.appended[0].values[at("Name")], "=HYPERLINK(1)");
});

test("a recent date is still record only: this form never plans a send", () => {
  const plan = planOldSale({
    header: [...HEADER, "Closed ₹", "Programme Closed At"],
    rows: [],
    at: { timestamp: 0, leadId: 1, name: 2, phone: 3, closed: WIDTH, programmeValue: at("Programme Value"), metaSent: at("Meta Sent") },
    sale: { ...SALE, paidAtMs: NOW - 3_600_000 },
    nowMs: NOW,
  });
  assert.equal(plan.action, "append");
  if (plan.action !== "append") return;
  assert.match(plan.values[at("Meta Sent")], /\|record_only\|25000\|program_manual_/);
});

test("identity columns fall back to the sheet's positional contract when row 1 does not name them", () => {
  // A1 once held a stray value instead of "Timestamp".
  const header = [...HEADER, "Closed ₹", "Programme Closed At"];
  header[0] = "Q85";
  const plan = planOldSale({
    header,
    rows: [],
    // What recordOldSale resolves for such a header: PIN.timestamp for the unnamed column.
    at: { timestamp: 0, leadId: 1, name: 2, phone: 3, closed: WIDTH, programmeValue: at("Programme Value"), metaSent: at("Meta Sent") },
    sale: SALE,
    nowMs: NOW,
  });
  assert.equal(plan.action, "append");
  if (plan.action !== "append") return;
  assert.equal(plan.values[0], PAID_ISO);
  assert.equal(colLetter(0), "A");
});

// ── No path to Meta (source text) ────────────────────────────────────────────

test("the old-sale route and its module never reference the Meta sender, the ledger or WhatsApp", () => {
  const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
  const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const f of ["app/api/admin/record-sale/route.ts", "lib/old-sale.ts"]) {
    const src = code(read(f));
    assert.doesNotMatch(src, /meta-conversion|server-tracking|sendProgramConversion|sendCAPIEvent|sendWinOnce|sendWinToMeta|sendToCAPI/, `${f}: no Meta sender`);
    assert.doesNotMatch(src, /ledger|meta_events|meta_send_claims|getLedgerDb/i, `${f}: no ledger row`);
    assert.doesNotMatch(src, /whatsapp|wa-send|sendTemplate|graph\.facebook/i, `${f}: no WhatsApp`);
    assert.doesNotMatch(src, /\bfetch\(/, `${f}: no request of its own`);
  }
  const route = read("app/api/admin/record-sale/route.ts");
  assert.match(route, /if \(!checkAdminKey\(req\)\) return NextResponse\.json\(\{ error: "unauthorized" \}, \{ status: 401 \}\);/);
  assert.match(route, /return NextResponse\.json\(\{ ok: true, meta: \{ status: RECORD_ONLY_STATUS \} \}\);/);
  // The form posts here and nowhere else.
  const form = read("app/admin/OldSaleForm.tsx");
  assert.match(form, /fetch\("\/api\/admin\/record-sale", \{/);
  assert.doesNotMatch(form, /\/api\/admin\/mark/);
});
