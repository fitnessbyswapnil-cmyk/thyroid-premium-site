/**
 * One way to find a column of the Leads tab (SEC-05): lib/leads-table (pure),
 * lib/leads-read readLeads, and the readers moved onto them.
 *
 * The sheet is an in-memory fake. No network, no Google. Test identities only.
 * Run: `npm test`
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LEADS_REQUIRED_TITLES, cellAt, columnOf, leadsTable } from "./leads-table.ts";
import { leadsReadRange, readLeads } from "./leads-read.ts";
import { headerIndex } from "./leads-columns.ts";
import { leadStatusFrom, leadStatusFromTable } from "./lead-lookup.ts";
import { amountOf, leadRecordsFrom } from "./metrics-leads.ts";
import type { SheetsClient } from "./lead-sheet.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

function fakeSheets(values: unknown[][]) {
  const ranges: string[] = [];
  const client = {
    spreadsheets: {
      values: {
        get: async ({ range }: { range: string }) => {
          ranges.push(range);
          return { data: { values } };
        },
      },
    },
  };
  return { sheets: client as unknown as SheetsClient, ranges };
}

/** console.error calls made while `work` runs. */
async function errorsOf(work: () => Promise<unknown>): Promise<string[]> {
  const real = console.error;
  const seen: string[] = [];
  console.error = (...a: unknown[]) => { seen.push(a.map(String).join(" ")); };
  try {
    await work();
  } finally {
    console.error = real;
  }
  return seen;
}

// ── The rule ────────────────────────────────────────────────────────────────

test("a column is found by its title: case and outer spaces do not count, and the rightmost wins", () => {
  const header = ["Timestamp", "Lead ID", "Paid", " paid ", "", "PAID AT"];
  assert.equal(columnOf(header, "Lead ID"), 1);
  assert.equal(columnOf(header, "lead id "), 1);
  assert.equal(columnOf(header, "Paid"), 3, "the rightmost of two");
  assert.equal(columnOf(header, "Paid At"), 5);
  assert.equal(columnOf(header, "Showed"), -1);
  assert.equal(columnOf(header, ""), -1, "a blank title names no column, even beside a blank header cell");
  // The writers' lookup is the same rule, not a copy of it.
  for (const t of ["Lead ID", "Paid", "paid at", "Showed", ""]) assert.equal(headerIndex(header, t), columnOf(header, t), t);
});

test("leadsTable: rows keep their sheet row numbers, and a cell is read by title", () => {
  const t = leadsTable([
    ["Timestamp", "Lead ID", "Name", "Phone"],
    ["2026-12-01T06:00:00.000Z", "dq_test_1", " Test Lead ", "9999900001"],
    [],
    ["2026-12-02T06:00:00.000Z", "dq_test_2", "Test Other"],
  ]);
  assert.deepEqual(t.header, ["Timestamp", "Lead ID", "Name", "Phone"]);
  assert.deepEqual(t.rows.map((r) => r.row), [2, 3, 4]);
  assert.equal(t.get(t.rows[0], "Name"), "Test Lead");
  assert.equal(t.get(t.rows[2], "Phone"), "", "a cell the row does not reach is blank");
  assert.equal(t.get(t.rows[0], "Showed"), "", "a title the sheet does not have is blank");
  assert.equal(t.col("Showed"), -1);
  assert.deepEqual(t.duplicated, []);
  assert.equal(cellAt(["a", " b "], 1), "b");
  assert.equal(cellAt(["a"], -1), "");
  // Nothing read at all: an empty table, not a throw.
  for (const empty of [undefined, null, []]) {
    const e = leadsTable(empty);
    assert.deepEqual([e.header, e.rows, e.duplicated], [[], [], []]);
  }
});

/** A row 1 with every required title, then `extra`. */
const fullHeader = (...extra: string[]) => [...LEADS_REQUIRED_TITLES, ...extra];
/** A data row for fullHeader: the required cells, then `extra`. */
const fullRow = (...extra: string[]) => ["2026-12-01T06:00:00.000Z", "dq_test_1", "Test Lead", "9999900001", "lead@example.com", "lead_captured", "", "", ...extra];

test("readLeads: rightmost wins on a duplicate, and the duplicate is reported", async () => {
  const s = fakeSheets([fullHeader("Lead Score", "City", "lead score"), fullRow("10", "Testville", "72")]);
  let table: Awaited<ReturnType<typeof readLeads>> | undefined;
  const errors = await errorsOf(async () => {
    table = await readLeads({ sheets: s.sheets, spreadsheetId: "sheet-id", sheetName: "Leads" });
  });
  assert.ok(table);
  assert.equal(table.col("Lead Score"), LEADS_REQUIRED_TITLES.length + 2);
  assert.equal(table.get(table.rows[0], "Lead Score"), "72", "the rightmost column's value");
  assert.deepEqual(table.duplicated, ["Lead Score"]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /"Lead Score" heads more than one column of Leads/);
  assert.doesNotMatch(errors[0], /Test Lead|dq_test_1/, "the report names the title and no row");
});

test("readLeads reads the tab once, as A1:DZ, and says nothing when every title is single", async () => {
  const s = fakeSheets([fullHeader("City"), fullRow("Testville")]);
  const errors = await errorsOf(() => readLeads({ sheets: s.sheets, spreadsheetId: "sheet-id", sheetName: "Leads" }));
  assert.deepEqual(s.ranges, ["Leads!A1:DZ"]);
  assert.equal(leadsReadRange("Leads"), "Leads!A1:DZ");
  assert.deepEqual(errors, []);
  // Blank header cells are not a "duplicate title".
  assert.deepEqual(leadsTable([["Timestamp", "", "", "Lead ID", ""]]).duplicated, []);
});

test("readLeads names a required title row 1 does not have, and still returns the table", async () => {
  const header = fullHeader("City").filter((t) => t !== "Timestamp");
  const s = fakeSheets([header, fullRow("Testville").slice(1)]);
  let table: Awaited<ReturnType<typeof readLeads>> | undefined;
  const errors = await errorsOf(async () => {
    table = await readLeads({ sheets: s.sheets, spreadsheetId: "sheet-id", sheetName: "Leads" });
  });
  assert.deepEqual(errors, ['[leads-read] row 1 of Leads has no "Timestamp" column; it reads as blank']);
  assert.ok(table);
  assert.equal(table.col("Timestamp"), -1);
  assert.equal(table.get(table.rows[0], "Timestamp"), "", "blank, never the cell at a typed position");
  assert.equal(table.get(table.rows[0], "Lead ID"), "dq_test_1");
});

// ── lead-status ─────────────────────────────────────────────────────────────

test("lead-status finds her by the Lead ID title, wherever that column sits", () => {
  const cells = { ts: "2026-12-01T06:00:00.000Z", id: "dq_test_status", score: "72", date: "2026-12-10", status: "Booked", gate: "nurture_timing" };
  const usual = [
    ["Timestamp", "Lead ID", "Name", "Lead Score", "Session Date", "Booking Status", "Gate Outcome"],
    [cells.ts, cells.id, "Test Lead", cells.score, cells.date, cells.status, cells.gate],
  ];
  // The same sheet with a column inserted at the front and the titles in another case.
  const moved = [
    ["Notes", "timestamp", "LEAD ID", "Name", "Lead Score", "Session Date", "Booking Status", "Gate Outcome"],
    ["", cells.ts, cells.id, "Test Lead", cells.score, cells.date, cells.status, cells.gate],
  ];
  const want = { found: true, booked: true, sessionDate: "2026-12-10", gate: "nurture_timing", score: 72 };
  assert.deepEqual(leadStatusFrom(usual, cells.id), want);
  assert.deepEqual(leadStatusFrom(moved, cells.id), want);
  assert.deepEqual(leadStatusFromTable(leadsTable(moved), cells.id), want);
  // The value in the old position is not an id: a name in column B finds nobody.
  assert.deepEqual(leadStatusFrom(moved, "timestamp"), { found: false, booked: false });
  assert.deepEqual(leadStatusFrom(moved, "Test Lead"), { found: false, booked: false });
  // No Lead ID title: nobody is found, whatever column B holds.
  assert.deepEqual(leadStatusFrom([["Timestamp", "B", "Name"], [cells.ts, cells.id, "Test Lead"]], cells.id), { found: false, booked: false });
});

test("lead-status still assembles her from every row carrying her id, and uses the rightmost of a doubled title", () => {
  const all = [
    ["Timestamp", "Lead ID", "Lead Score", "Session Date", "Booking Status", "Lead Score"],
    ["2026-12-01T06:00:00.000Z", "dq_test_two", "10", "", "", "64"],
    ["2026-12-02T06:00:00.000Z", "dq_test_two", "", "2026-12-11", "Booked", ""],
  ];
  assert.deepEqual(leadStatusFrom(all, "dq_test_two"), { found: true, booked: true, sessionDate: "2026-12-11", gate: "", score: 64 });
});

// ── The metrics records ─────────────────────────────────────────────────────

test("the metrics records are built by title: the time, the lead id and the money, wherever they sit", () => {
  const table = leadsTable([
    ["Notes", "Timestamp", "Lead ID", "Name", "Phone", "Email", "Paid", "Paid Amount", "Paid At", "Closed ₹", "Programme Value", "Programme Collected", "Programme Closed At", "City", "Lead Score"],
    ["x", "2026-12-01T06:00:00.000Z", "dq_test_m1", "Test Lead", "9999900001", "lead@example.com", "Y", "20000", "2026-12-02T06:00:00.000Z", "20000", "20000", "10000", "2026-12-02T06:00:00.000Z", "Testville", "72"],
    ["", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["", "2026-12-03T06:00:00.000Z", "", "Test Other", "", "", "", "", "", "", "", "", "", "", ""],
  ]);
  const recs = leadRecordsFrom(table);
  assert.equal(recs.length, 2, "the blank row is skipped");
  assert.deepEqual(recs[0], {
    row: 2, leadId: "dq_test_m1", createdAt: "2026-12-01T06:00:00.000Z", name: "Test Lead", phone: "9999900001", email: "lead@example.com",
    paid: true, paidAmount: 20000, paidAt: "2026-12-02T06:00:00.000Z", closedAmt: 20000, closedAt: "2026-12-02T06:00:00.000Z",
    programmeValue: 20000, programmeCollected: 10000, city: "Testville", leadScore: 72,
  });
  assert.equal(recs[1].row, 4, "the sheet row number, for anything that writes back");
  assert.equal(recs[1].createdAt, "2026-12-03T06:00:00.000Z");
});

test("the metrics records read a cell in the shape older rows hold and in the shape written now", () => {
  const header = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "Paid", "Paid Amount", "Programme Value", "Lead Score (/100)", "Lead Score"];
  const row = (phone: string, amount: string, score: string) => ["2026-12-01T06:00:00.000Z", "dq_test_shape", "Test Lead", phone, "", "Y", amount, amount, score, ""];
  // Older rows: Sheets typed and formatted the cell. Now: the text sent.
  const older = leadRecordsFrom(leadsTable([header, row("919999900001", "₹20,000.00", "72")]))[0];
  const now = leadRecordsFrom(leadsTable([header, row("+919999900001", "20000", "72")]))[0];
  assert.equal(older.paidAmount, 20000);
  assert.equal(now.paidAmount, 20000);
  assert.equal(older.programmeValue, now.programmeValue);
  assert.equal(older.leadScore, 72);
  assert.equal(now.leadScore, 72);
  assert.equal(older.phone.replace(/\D/g, "").slice(-10), now.phone.replace(/\D/g, "").slice(-10));
  assert.equal(older.createdAt, now.createdAt);
  for (const [cell, want] of [["15000", 15000], ["15,000", 15000], ["₹15,000.00", 15000], ["", null], ["n/a", null]] as const) {
    assert.equal(amountOf(cell), want, JSON.stringify(cell));
  }
});

// ── The moved readers, read as source ───────────────────────────────────────

const MOVED = [
  "app/api/admin/creative-outcomes/route.ts",
  "app/api/admin/dashboard/route.ts",
  "app/api/lead-status/route.ts",
  "lib/metrics-source.ts",
];

test("each moved reader reads the tab through readLeads, and none holds a range of its own", () => {
  for (const f of MOVED) {
    const src = read(f);
    assert.match(src, /readLeads\(\{ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME \}\)/, f);
    assert.doesNotMatch(src, /!A1:(ZZ|DZ|CZ|BZ|BC)\b/, `${f} names a range`);
  }
});

test("no moved reader finds a column by a typed position or by leftmost match", () => {
  for (const f of [...MOVED, "lib/lead-lookup.ts", "lib/metrics-leads.ts"]) {
    const code = read(f).split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    assert.doesNotMatch(code, /\.indexOf\(|\.lastIndexOf\(/, `${f} searches row 1 itself`);
    assert.doesNotMatch(code, /col\("[^"]+",\s*-?\d+\)/, `${f} gives a title a fallback position`);
    assert.doesNotMatch(code, /LEAD_ID_COLUMN|LEAD_ID_COL\b/, `${f} reads the Lead ID by position`);
    assert.doesNotMatch(code, /cell\(r(ow)?, \d+\)|\b(ts|leadId|name|phone|email): \d+\b/, `${f} reads a cell by a typed index`);
  }
});

test("/api/quiz-lead finds every column by title: no position map, no fixed cell, and a narrow row-1 read fails the write", () => {
  const src = read("app/api/quiz-lead/route.ts");
  assert.doesNotMatch(src, /\bFALLBACK\b\s*[:=\[]/, "no map from a field to a position");
  assert.doesNotMatch(src, /cells\.set\(\d+,/, "no value is placed at a typed index");
  assert.doesNotMatch(src, /LEAD_ID_COLUMN|!B:B/);
  assert.match(src, /set\("Timestamp", new Date\(\)\.toISOString\(\)\);\s*set\("Lead ID", str\(payload\.leadId\)\);/);
  assert.match(src, /const i = headerIndex\(hdr, name\);\s*if \(i >= 0\) return i;/);
  assert.match(src, /console\.error\(`\[quiz-lead\] row 1 has no "\$\{name\}" column; that value is not written, lead saved`\);\s*\}\s*return null;/);
  assert.match(src, /leadIdColumn: headerIndex\(hdr, "Lead ID"\), leadId \}\)/);
  const narrow = src.indexOf("if (hdr.length < LEADS_MIN_WIDTH) {");
  assert.ok(narrow > 0 && narrow < src.indexOf("const cells = new Map<number, string>();"), "checked before any cell is planned");
  assert.match(src.slice(narrow, narrow + 200), /throw new Error\(/);
});
