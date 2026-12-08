/**
 * Row 1 of the Leads tab: read whole, grown one cell at a time, never rewritten.
 *
 * /api/quiz-lead read the header as A1:BC1 (55 columns) on a sheet that runs
 * to CS (97). "Budget" is in BD, so on every quiz carrying a budget it decided
 * the column was missing and wrote the WHOLE of row 1 back with what it had
 * read, re-stamping a stray "Q85" in A1 and "count=2 total=167" in Z1.
 *
 * These tests run the real helpers against an in-memory sheet that behaves
 * like Google's (row 1 comes back trimmed of trailing blanks, a write past the
 * grid fails). No network, no credentials, nothing touches the live sheet.
 * Run: `npm test`
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  colLetter,
  headerCellRange,
  headerCellWrites,
  headerRowRange,
  planLeadWrite,
  RESERVED_INDEXES,
  type SheetsClient,
} from "./lead-sheet.ts";
import { BLOCKERS_HEADER, THYROID_SCORE_HEADER, columnPlacer, readHeaderRow } from "./leads-header.ts";
import {
  BOOKING_WEBHOOK_TITLES, CLOSED_HEADER, META_SENT_HEADER, TOO_OLD_SKIP, TOO_OLD_STATUS,
  openLeadsColumns, programmeCloseCells, sendWinOnce, writeRowCells,
} from "./leads-mark.ts";
import { RECORD_ONLY_MARK, planSaleWrite } from "./record-only-sale.ts";
import { IN_FLIGHT_RESULT } from "./server-tracking.ts";
import { BOOKING_STATUS_HEADER, SESSION_DATE_HEADER } from "./booking-state.ts";
import { headerIndex, readLeadsColumns } from "./leads-columns.ts";
import { FBC_HEADER, FBP_HEADER, readLeadSignals } from "./click-ids.ts";
import { BOT_CHECK_HEADER } from "./turnstile.ts";
import { PARTNER_ON_CALL_HEADER } from "./decode-commitment.ts";
import { GATE_OUTCOME_HEADER } from "./decode-gate.ts";
import { QUIZ_TIER_HEADER } from "./lead-scoring.ts";

// The live Leads header as read on 28-Nov-2026 (audit/sheets.md), A..CS.
// The two stray values are kept on purpose: this code must leave them alone.
const LIVE: [string, string][] = [
  ["A", "Q85"], ["B", "Lead ID"], ["C", "Name"], ["D", "Phone"], ["E", "Email"], ["F", "Age"],
  ["G", "Thyroid Condition"], ["H", "Weight Struggles"], ["I", "Energy Level"], ["J", "Biggest Frustration"],
  ["K", "Main Goal"], ["L", "UTM Source"], ["M", "UTM Medium"], ["N", "UTM Campaign"], ["O", "FBclid"],
  ["P", "Visitor ID"], ["Q", "Status"], ["R", "Payment Date"], ["S", "Booking Status"], ["T", "Session Date"],
  ["U", ""], ["V", ""], ["W", ""], ["X", ""], ["Y", ""], ["Z", "count=2 total=167"],
  ["AA", ""], ["AB", ""], ["AC", ""], ["AD", ""], ["AE", ""], ["AF", ""], ["AG", ""], ["AH", ""], ["AI", ""],
  ["AJ", "Lead Score (/100)"], ["AK", "Lead Tier"], ["AL", "City"], ["AM", "Goal"], ["AN", "Biggest Challenge"],
  ["AO", "Diagnosis"], ["AP", "On Medication"], ["AQ", "Struggle Duration"], ["AR", "Profession"],
  ["AS", "Tried Before"], ["AT", "Amount Spent"], ["AU", "Commitment (1-10)"], ["AV", "Timing"],
  ["AW", "Investment Ability"], ["AX", "Decision Maker"], ["AY", "UTM Content"], ["AZ", "UTM Term"],
  ["BA", "Lead Score"], ["BB", "Paid"], ["BC", "Paid Amount"], ["BD", "Budget"], ["BE", "Msg1 Sent"],
  ["BF", "Reminder Sent"], ["BG", "Reminder At"], ["BH", "Paid At"], ["BI", "Payment Ref"],
  ["BJ", "Booking Nudge Sent"], ["BK", "Booking Nudge At"], ["BL", "Tpl blocker_video"],
  ["BM", "Tpl payment_reminder"], ["BN", "Showed"], ["BO", "Reminder 2 Sent"], ["BP", "Reminder 2 At"],
  ["BQ", "Booking Nudge 2 Sent"], ["BR", "Booking Nudge 2 At"], ["BS", "Call Reminder 24h Sent"],
  ["BT", "Call Reminder 24h At"], ["BU", "Call Reminder 1h Sent"], ["BV", "Call Reminder 1h At"],
  ["BW", "Msg2 Sent"], ["BX", "Msg3 Sent"], ["BY", "Partner On Call"], ["BZ", "Gate Outcome"],
  ["CA", "Quiz Tier"], ["CB", "Source Path"], ["CC", "Webinar Date"], ["CD", "Amount Agreed"], ["CE", "Rail"],
  ["CF", "Programme Value"], ["CG", "Programme Collected"], ["CH", "DM Present"], ["CI", "Payment Plan"],
  ["CJ", "Meta Sent"], ["CK", "Tpl webinar_reminder_day"], ["CL", "Free Booking Nudge Sent"],
  ["CM", "Free Booking Nudge At"], ["CN", "Free Booking Nudge 2 Sent"], ["CO", "Free Booking Nudge 2 At"],
  ["CP", "Tpl webinar_reminder_1h"], ["CQ", "Tpl webinar_live_now"], ["CR", "Tpl webinar_replay"],
  ["CS", "Bot Check"],
];
const LIVE_HEADER = LIVE.map(([, h]) => h);

/** Column letters back to a 0-based index (the inverse of colLetter). */
function colIndex(letters: string): number {
  return [...letters].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
}

/**
 * "update" is a write to a row-1 (header) cell, "data" a write to any other
 * row, whichever call carried it (values.update or values.batchUpdate).
 */
type Op = {
  kind: "get" | "update" | "data" | "meta" | "widen" | "batchGet";
  range?: string;
  ranges?: string[];
  majorDimension?: string;
  values?: unknown[][];
  by?: number;
};

/**
 * An in-memory Leads tab that answers the calls the header and mark code make.
 * `data` holds rows 2+ by sheet row number. No network, no credentials.
 */
function fakeSheet(header: string[], gridColumns = header.length, data: Record<number, string[]> = {}) {
  const row1 = [...header];
  const rows = new Map<number, string[]>(Object.entries(data).map(([n, r]) => [Number(n), [...r]]));
  let width = gridColumns;
  const ops: Op[] = [];
  /** Google drops trailing blank cells from a row or column it returns. */
  const trim = (a: string[]) => {
    let end = a.length;
    while (end > 0 && !a[end - 1]) end--;
    return a.slice(0, end);
  };
  const height = () => Math.max(1, ...rows.keys());
  const rowAt = (n: number) => (n === 1 ? row1 : rows.get(n) ?? []);
  /** One single-cell write, to row 1 (a header) or to a data row. */
  const writeCell = (range: string, values: unknown[][]) => {
    const m = /^Leads!([A-Z]+)(\d+)$/.exec(range);
    if (!m || values.length !== 1 || values[0].length !== 1) {
      throw new Error(`fake sheet: write is not a single cell: ${range}`);
    }
    const at = colIndex(m[1]);
    const n = Number(m[2]);
    if (at >= width) throw new Error(`Range (${range}) exceeds grid limits`);
    ops.push({ kind: n === 1 ? "update" : "data", range, values });
    const target = n === 1 ? row1 : rows.get(n) ?? (rows.set(n, []), rows.get(n)!);
    while (target.length < at) target.push("");
    target[at] = String(values[0][0]);
  };
  const client = {
    spreadsheets: {
      get: async () => {
        ops.push({ kind: "meta" });
        return { data: { sheets: [{ properties: { title: "Leads", sheetId: 7, gridProperties: { columnCount: width } } }] } };
      },
      batchUpdate: async ({ requestBody }: { requestBody: { requests: { appendDimension: { length: number } }[] } }) => {
        const by = requestBody.requests[0].appendDimension.length;
        width += by;
        ops.push({ kind: "widen", by });
        return { data: {} };
      },
      values: {
        get: async ({ range }: { range: string }) => {
          ops.push({ kind: "get", range });
          if (range === "Leads!1:1") return { data: { values: [trim(row1)] } };
          // A bounded header read, e.g. the old Leads!A1:BC1.
          let m = /^Leads!A1:([A-Z]+)1$/.exec(range);
          if (m) return { data: { values: [row1.slice(0, colIndex(m[1]) + 1)] } };
          // One header cell, e.g. Leads!CT1.
          m = /^Leads!([A-Z]+)1$/.exec(range);
          if (m) {
            const v = row1[colIndex(m[1])] ?? "";
            return { data: v ? { values: [[v]] } : {} };
          }
          // A bounded grid read, e.g. the old Leads!A1:BC.
          m = /^Leads!A1:([A-Z]+)$/.exec(range);
          if (m) {
            const end = colIndex(m[1]) + 1;
            const out: string[][] = [];
            for (let n = 1; n <= height(); n++) out.push(trim(rowAt(n).slice(0, end)));
            return { data: { values: out } };
          }
          throw new Error(`fake sheet: unexpected read ${range}`);
        },
        batchGet: async ({ ranges, majorDimension }: { ranges: string[]; majorDimension?: string }) => {
          ops.push({ kind: "batchGet", ranges, majorDimension });
          const valueRanges = ranges.map((range) => {
            if (range === "Leads!1:1") return { range, values: [trim(row1)] };
            let m = /^Leads!(\d+):(\d+)$/.exec(range);
            if (m && m[1] === m[2]) {
              const r = trim(rowAt(Number(m[1])));
              return r.length ? { range, values: [r] } : { range };
            }
            m = /^Leads!([A-Z]+):([A-Z]+)$/.exec(range);
            if (m && m[1] === m[2] && majorDimension === "COLUMNS") {
              const c = colIndex(m[1]);
              const col: string[] = [];
              for (let n = 1; n <= height(); n++) col.push(rowAt(n)[c] ?? "");
              const t = trim(col);
              return t.length ? { range, values: [t] } : { range };
            }
            throw new Error(`fake sheet: unexpected batchGet range ${range}`);
          });
          return { data: { valueRanges } };
        },
        update: async ({ range, requestBody }: { range: string; requestBody: { values: unknown[][] } }) => {
          writeCell(range, requestBody.values);
          return { data: {} };
        },
        batchUpdate: async ({ requestBody }: { requestBody: { data: { range: string; values: unknown[][] }[] } }) => {
          for (const d of requestBody.data) writeCell(d.range, d.values);
          return { data: {} };
        },
      },
    },
  };
  return { sheets: client as unknown as SheetsClient, row1, rows, ops, width: () => width };
}

/** Header (row 1) writes only. */
const writes = (ops: Op[]) => ops.filter((o) => o.kind === "update");
/** Writes to data rows only. */
const dataWrites = (ops: Op[]) => ops.filter((o) => o.kind === "data");

/** A data row on the live layout, from header name → value. Test identities only. */
function liveRow(fields: Record<string, string>): string[] {
  const r: string[] = LIVE_HEADER.map(() => "");
  for (const [name, v] of Object.entries(fields)) {
    const i = LIVE_HEADER.lastIndexOf(name);
    if (i < 0) throw new Error(`no live column named ${name}`);
    r[i] = v;
  }
  return r;
}

test("the live header fixture is the real A..CS layout, 97 columns", () => {
  assert.equal(LIVE.length, 97);
  LIVE.forEach(([letter], i) => assert.equal(colLetter(i), letter, `fixture row ${i}`));
  assert.equal(colIndex("BD"), 55);
  assert.equal(colIndex("CS"), 96);
});

test("the header is read as all of row 1, so a 97-column sheet comes back 97 wide", async () => {
  const s = fakeSheet(LIVE_HEADER);
  const hdr = await readHeaderRow(s.sheets, "sheet-id", "Leads");
  assert.equal(headerRowRange("Leads"), "Leads!1:1");
  assert.deepEqual(s.ops, [{ kind: "get", range: "Leads!1:1" }]);
  assert.ok(hdr.length >= 97, `read ${hdr.length} columns`);
  assert.equal(hdr.length, 97);
  assert.equal(hdr.lastIndexOf("Budget"), 55, "Budget is BD");
  assert.equal(hdr.lastIndexOf("Bot Check"), 96, "Bot Check is CS");
});

test("the old A1:BC1 read could not see Budget, which is why row 1 kept being rewritten", async () => {
  const s = fakeSheet(LIVE_HEADER);
  const r = await s.sheets.spreadsheets.values.get({ spreadsheetId: "sheet-id", range: "Leads!A1:BC1" });
  const old = (r.data.values?.[0] ?? []) as string[];
  assert.equal(old.length, 55);
  assert.equal(old.lastIndexOf("Budget"), -1);
});

test("reading past BC moves no column the quiz resolves by name", () => {
  // Every name /api/quiz-lead looks up with lastIndexOf. A duplicate past BC
  // would silently move one of them once the whole row is read.
  const names = [
    "Name", "Phone", "Email", "Age", "Thyroid Condition", "Weight Struggles", "Main Goal",
    "UTM Source", "UTM Medium", "UTM Campaign", "FBclid", "Visitor ID", "Status", "Lead Tier",
    "City", "Goal", "Biggest Challenge", "Diagnosis", "On Medication", "Struggle Duration",
    "Tried Before", "Amount Spent", "Commitment (1-10)", "Timing", "UTM Content", "UTM Term",
    "Lead Score", "Decision Maker",
  ];
  const first55 = LIVE_HEADER.slice(0, 55);
  for (const n of names) {
    assert.ok(first55.includes(n), `${n} is in A..BC`);
    assert.equal(LIVE_HEADER.lastIndexOf(n), first55.lastIndexOf(n), `${n} resolves to the same column`);
  }
  // And no filled header in A..BC appears again in BD..CS.
  const tail = new Set(LIVE_HEADER.slice(55));
  for (const h of first55) if (h) assert.ok(!tail.has(h), `${h} is duplicated past BC`);
});

test("every column the quiz already has is found where it is, with no header write at all", async () => {
  const s = fakeSheet(LIVE_HEADER);
  const hdr = await readHeaderRow(s.sheets, "sheet-id", "Leads");
  const place = columnPlacer({ sheets: s.sheets, spreadsheetId: "sheet-id", sheetName: "Leads", header: hdr });
  const expected: [string, string][] = [
    ["Budget", "BD"],
    ["Decision Maker", "AX"],
    [BOT_CHECK_HEADER, "CS"],
    [PARTNER_ON_CALL_HEADER, "BY"],
    [QUIZ_TIER_HEADER, "CA"],
    [GATE_OUTCOME_HEADER, "BZ"],
  ];
  for (const [title, letter] of expected) {
    assert.equal(colLetter(await place(title)), letter, title);
  }
  assert.deepEqual(writes(s.ops), [], "nothing is written to row 1");
  assert.equal(s.ops.filter((o) => o.kind === "get").length, 1, "found in the row already read, no second read");
  assert.deepEqual(s.row1, LIVE_HEADER);
});

test("a missing header is added as exactly ONE cell, in the first column after the last one in use", async () => {
  const s = fakeSheet(LIVE_HEADER, 120);
  const hdr = await readHeaderRow(s.sheets, "sheet-id", "Leads");
  const place = columnPlacer({ sheets: s.sheets, spreadsheetId: "sheet-id", sheetName: "Leads", header: hdr });

  const score = await place(THYROID_SCORE_HEADER);
  assert.equal(colLetter(score), "CT");
  assert.deepEqual(writes(s.ops), [{ kind: "update", range: "Leads!CT1", values: [["Thyroid Score"]] }]);

  const blockers = await place(BLOCKERS_HEADER);
  assert.equal(colLetter(blockers), "CU", "the second new column goes after the first, not on top of it");
  assert.deepEqual(
    writes(s.ops).map((o) => o.range),
    ["Leads!CT1", "Leads!CU1"],
  );

  // Placing them again finds them; nothing more is written.
  assert.equal(await place(THYROID_SCORE_HEADER), score);
  assert.equal(await place(BLOCKERS_HEADER), blockers);
  assert.equal(writes(s.ops).length, 2);

  // Existing columns are untouched and unshifted, stray values included.
  assert.deepEqual(s.row1.slice(0, 97), LIVE_HEADER);
  assert.equal(s.row1[0], "Q85", "A1 is left as found: repairing it is the owner's call");
  assert.equal(s.row1[25], "count=2 total=167", "Z1 is left as found");
  assert.deepEqual(s.row1.slice(97), ["Thyroid Score", "Blockers"]);
  // And the caller's own copy now resolves both by name.
  assert.equal(hdr.lastIndexOf("Thyroid Score"), 97);
  assert.equal(hdr.lastIndexOf("Blockers"), 98);
});

test("row 1 is never written wholesale: every header write is one cell in row 1", async () => {
  const s = fakeSheet(LIVE_HEADER, 120);
  const hdr = await readHeaderRow(s.sheets, "sheet-id", "Leads");
  const place = columnPlacer({ sheets: s.sheets, spreadsheetId: "sheet-id", sheetName: "Leads", header: hdr });
  for (const t of ["Budget", "Decision Maker", THYROID_SCORE_HEADER, BLOCKERS_HEADER, BOT_CHECK_HEADER, "Closed ₹"]) {
    await place(t);
  }
  const w = writes(s.ops);
  assert.equal(w.length, 3, "only the three missing titles were written");
  for (const o of w) {
    assert.match(o.range ?? "", /^Leads![A-Z]+1$/, `${o.range} is a single cell`);
    assert.notEqual(o.range, "Leads!1:1");
    assert.equal(o.values?.length, 1);
    assert.equal(o.values?.[0].length, 1);
    assert.ok(colIndex((o.range ?? "").slice(6, -1)) >= 97, `${o.range} is past CS`);
  }
});

test("the grid is widened before a header is written past its last column", async () => {
  const s = fakeSheet(LIVE_HEADER, 97); // grid ends exactly at CS
  const hdr = await readHeaderRow(s.sheets, "sheet-id", "Leads");
  const place = columnPlacer({ sheets: s.sheets, spreadsheetId: "sheet-id", sheetName: "Leads", header: hdr });
  assert.equal(await place(THYROID_SCORE_HEADER), 97);
  const kinds = s.ops.map((o) => o.kind);
  assert.ok(kinds.indexOf("widen") >= 0 && kinds.indexOf("widen") < kinds.indexOf("update"), kinds.join(","));
  assert.ok(s.width() > 97);
});

test("a header another request added a moment ago is reused, never added twice", async () => {
  const s = fakeSheet([...LIVE_HEADER, "Thyroid Score"], 120);
  // This request read the header just before the other one wrote CT1.
  const stale = [...LIVE_HEADER];
  const place = columnPlacer({ sheets: s.sheets, spreadsheetId: "sheet-id", sheetName: "Leads", header: stale });
  assert.equal(await place(THYROID_SCORE_HEADER), 97);
  assert.deepEqual(writes(s.ops), []);
});

test("a header that cannot be written loses that one value, never the lead", async () => {
  const s = fakeSheet(LIVE_HEADER, 120);
  s.sheets.spreadsheets.values.update = (async () => {
    throw new Error("quota");
  }) as unknown as SheetsClient["spreadsheets"]["values"]["update"];
  const hdr = await readHeaderRow(s.sheets, "sheet-id", "Leads");
  const place = columnPlacer({ sheets: s.sheets, spreadsheetId: "sheet-id", sheetName: "Leads", header: hdr });
  assert.equal(await place(BLOCKERS_HEADER), -1);
  assert.equal(hdr.length, 97, "the caller's header is not grown on failure");
});

// ── lib/lead-sheet.ts writeLeadRow (dormant: /api/lead) ─────────────────────

test("the lead-sheet planner adds nothing on the live sheet, so it writes no header", () => {
  const plan = planLeadWrite({ header: LIVE_HEADER, fields: { name: "Test Priya", phone: "9999900001" } });
  assert.deepEqual(plan.newHeaders, []);
  assert.deepEqual(headerCellWrites("Leads", plan.newHeaders), []);
});

test("a header the planner must add becomes one single-cell write past CS, and nothing else in row 1", () => {
  const header = LIVE_HEADER.map((h) => (h === "Profession" ? "" : h));
  const plan = planLeadWrite({ header, fields: { name: "Test Priya", profession: "Teacher" } });
  assert.deepEqual(plan.newHeaders, [{ index: 97, title: "Profession" }]);
  assert.deepEqual(headerCellWrites("Leads", plan.newHeaders), [{ range: "Leads!CT1", values: [["Profession"]] }]);
  assert.equal(headerCellRange("Leads", 55), "Leads!BD1");
  // The plan's picture of row 1 keeps every existing column where it was.
  assert.deepEqual(plan.header.slice(0, 97), header);
});

// ── /api/admin/mark (lib/leads-mark) ────────────────────────────────────────
//
// On 28-Nov the live sheet had no "Closed ₹" and no "Programme Closed At":
// CD read "Amount Agreed" and CH read "DM Present", where a first close would
// have put them. mark used to append a missing title at header.length with no
// second look, and then wrote the header cell again with every value.

const SHEET = { spreadsheetId: "sheet-id", sheetName: "Leads" } as const;
const PAID_AT = "2026-11-30T06:00:00.000Z";
const accepted = { success: true, eventName: "Purchase", eventId: "evt_test", timestampAdjusted: false };

/**
 * Every step a "closed" mark takes, in the route's order, against the fake
 * sheet. Since DATA-01 the sale cell and the programme cells go in ONE write
 * (it was two), planned by lib/record-only-sale; the cells are the same.
 */
async function markClosed(s: ReturnType<typeof fakeSheet>, row: number, send: () => Promise<typeof accepted>) {
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
  const main = await cols.resolve("Closed ₹");
  assert.ok(main.ok, "Closed ₹ resolves");
  const paid = Date.parse(PAID_AT);
  const plan = planSaleWrite({ amount: 20000, paidAtMs: paid, nowMs: paid + 3600_000, recordOnly: false, metaSentCell: "", eventId: "unused" });
  assert.equal(plan.action, "record_and_send");
  assert.deepEqual(plan.cells, [
    [CLOSED_HEADER, "20000"],
    ...programmeCloseCells({ amount: 20000, collected: 20000, paidAt: PAID_AT, rail: "manual" }),
  ], "the cells of a sale that is sent are what they were before");
  const cells: { index: number; value: string }[] = [];
  for (const [title, v] of plan.cells) {
    const c = await cols.resolve(title);
    assert.ok(c.ok, `${title} resolves`);
    cells.push({ index: c.index, value: v });
  }
  await writeRowCells({ sheets: s.sheets, ...SHEET, row, cells });
  return sendWinOnce({ sheets: s.sheets, ...SHEET, row, amount: 20000, cols, send });
}

/** The route's record-only steps: read her row's stamp, plan, ONE write. Nothing is sent. */
async function markRecordOnly(s: ReturnType<typeof fakeSheet>, row: number, o: { paidAtMs: number; nowMs: number; leadId: string }) {
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
  const at = cols.header.lastIndexOf(META_SENT_HEADER);
  const metaSentCell = at >= 0 ? String(s.rows.get(row)?.[at] ?? "") : "";
  const plan = planSaleWrite({
    amount: 20000, paidAtMs: o.paidAtMs, nowMs: o.nowMs, recordOnly: true, metaSentCell, eventId: `program_${o.leadId}`,
  });
  assert.equal(plan.action, "record_only");
  assert.equal(plan.sendToMeta, false);
  const cells: { index: number; value: string }[] = [];
  for (const [title, v] of plan.cells) {
    const c = await cols.resolve(title);
    assert.ok(c.ok, `${title} resolves`);
    cells.push({ index: c.index, value: v });
  }
  let batches = 0;
  const real = s.sheets.spreadsheets.values.batchUpdate;
  s.sheets.spreadsheets.values.batchUpdate = (async (p: Parameters<typeof real>[0]) => { batches++; return real(p); }) as unknown as typeof real;
  try {
    await writeRowCells({ sheets: s.sheets, ...SHEET, row, cells });
  } finally {
    s.sheets.spreadsheets.values.batchUpdate = real;
  }
  return { cols, batches };
}

test("a closed mark adds Closed ₹ and Programme Closed At as single cells past CS, and writes no existing header cell", async () => {
  const s = fakeSheet(LIVE_HEADER, 120, { 5: liveRow({ "Lead ID": "dq_test_mark", Name: "Test Priya", Phone: "9999900001" }) });
  let sends = 0;
  const meta = await markClosed(s, 5, async () => { sends++; return accepted; });
  assert.equal(meta.status, "sent");
  assert.equal(sends, 1);

  // Row 1: the two missing titles, one cell each, after CS. Nothing else.
  assert.deepEqual(
    writes(s.ops).map((o) => [o.range, o.values?.[0][0]]),
    [["Leads!CT1", "Closed ₹"], ["Leads!CU1", "Programme Closed At"]],
  );
  assert.deepEqual(s.row1.slice(0, 97), LIVE_HEADER, "A..CS unchanged, Q85 and Z1 included");
  assert.equal(s.row1[colIndex("CD")], "Amount Agreed", "CD is left for the owner to settle");
  assert.equal(s.row1[colIndex("CH")], "DM Present", "CH is left for the owner to settle");

  // Every value lands on her row, under the title it belongs to.
  const got = Object.fromEntries(dataWrites(s.ops).map((o) => [o.range, String(o.values?.[0][0])]));
  const stamp = got["Leads!CJ5"];
  delete got["Leads!CJ5"];
  assert.deepEqual(got, {
    "Leads!CT5": "20000", // Closed ₹
    "Leads!BB5": "Y", // Paid
    "Leads!BC5": "20000", // Paid Amount
    "Leads!BH5": PAID_AT, // Paid At
    "Leads!CE5": "manual", // Rail
    "Leads!CF5": "20000", // Programme Value
    "Leads!CG5": "20000", // Programme Collected
    "Leads!CU5": PAID_AT, // Programme Closed At
    "Leads!CI5": "full", // Payment Plan
  });
  assert.match(stamp ?? "", /\|Purchase\|20000\|evt_test$/, "Meta Sent (CJ) is stamped on her row");
  assert.ok(dataWrites(s.ops).every((o) => /^Leads![A-Z]+5$/.test(o.range ?? "")), "nothing outside row 5");
});

test("marking the same win again returns already_sent and never sends a second Purchase", async () => {
  const s = fakeSheet(LIVE_HEADER, 120, { 7: liveRow({ "Lead ID": "dq_test_twice", Name: "Test Priya" }) });
  let sends = 0;
  const send = async () => { sends++; return accepted; };
  assert.equal((await markClosed(s, 7, send)).status, "sent");
  const before = s.ops.length;
  // A second request: the typo fix, the double tap.
  assert.equal((await markClosed(s, 7, send)).status, "already_sent");
  assert.equal(sends, 1, "Meta was told once");
  assert.equal(writes(s.ops.slice(before)).length, 0, "the second mark adds no header");
  assert.ok(!dataWrites(s.ops.slice(before)).some((o) => o.range === "Leads!CJ7"), "the stamp is not rewritten");

  // A row stamped long ago is guarded the same way, before anything is sent.
  const t = fakeSheet(LIVE_HEADER, 120, { 9: liveRow({ "Lead ID": "dq_test_old", [META_SENT_HEADER]: "2026-09-20T00:00:00.000Z|Purchase|30000|evt_old" }) });
  const cols = await openLeadsColumns({ sheets: t.sheets, ...SHEET });
  const r = await sendWinOnce({ sheets: t.sheets, ...SHEET, row: 9, amount: 30000, cols, send });
  assert.equal(r.status, "already_sent");
  assert.equal(sends, 1);
  assert.deepEqual([...writes(t.ops), ...dataWrites(t.ops)], []);
});

test("a send Meta refuses leaves the win unstamped, so it can be sent again", async () => {
  const s = fakeSheet(LIVE_HEADER, 120, { 4: liveRow({ "Lead ID": "dq_test_retry" }) });
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
  const refused = await sendWinOnce({
    sheets: s.sheets, ...SHEET, row: 4, amount: 20000, cols,
    send: async () => ({ ...accepted, success: false }),
  });
  assert.equal(refused.status, "capi_failed");
  assert.deepEqual(dataWrites(s.ops), [], "no stamp after a refusal");
  const again = await sendWinOnce({ sheets: s.sheets, ...SHEET, row: 4, amount: 20000, cols, send: async () => accepted });
  assert.equal(again.status, "sent");
  assert.deepEqual(dataWrites(s.ops).map((o) => o.range), ["Leads!CJ4"]);
});

test("a send held by another request (in flight) is never stamped, and the win can still be sent", async () => {
  // The double tap on "closed": the first request holds the Meta send claim
  // (lib/server-tracking IN_FLIGHT_RESULT). The second must not stamp "Meta
  // Sent", or its guard would answer already_sent for ever even if the first
  // send then fails.
  const s = fakeSheet(LIVE_HEADER, 120, { 6: liveRow({ "Lead ID": "dq_test_inflight" }) });
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
  const held = await sendWinOnce({
    sheets: s.sheets, ...SHEET, row: 6, amount: 20000, cols,
    send: async () => ({ ...accepted, ...IN_FLIGHT_RESULT }),
  });
  assert.equal(held.status, "in_flight", "its own status, not a Meta failure to alarm the owner with");
  assert.deepEqual(dataWrites(s.ops), [], "no stamp while nobody has confirmed Meta accepted it");
  const later = await sendWinOnce({ sheets: s.sheets, ...SHEET, row: 6, amount: 20000, cols, send: async () => accepted });
  assert.equal(later.status, "sent");
  assert.deepEqual(dataWrites(s.ops).map((o) => o.range), ["Leads!CJ6"]);
});

test("a send that skips (the owner's own test row, #218) returns its status and leaves the row unstamped", async () => {
  const s = fakeSheet(LIVE_HEADER, 120, { 6: liveRow({ "Lead ID": "dq_test_owner", Name: "Swapnil Test" }) });
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
  let seen = "";
  const skipped = await sendWinOnce({
    sheets: s.sheets, ...SHEET, row: 6, amount: 20000, cols,
    send: async (lead) => { seen = lead.name; return { skipped: "owner_test_skipped" }; },
  });
  assert.equal(seen, "Swapnil Test", "the send callback is handed her row");
  assert.equal(skipped.status, "owner_test_skipped");
  assert.deepEqual([...writes(s.ops), ...dataWrites(s.ops)], [], "no Meta Sent stamp, no header");
  // Nothing claimed Meta has it, so a later real send still goes and stamps.
  const again = await sendWinOnce({ sheets: s.sheets, ...SHEET, row: 6, amount: 20000, cols, send: async () => accepted });
  assert.equal(again.status, "sent");
  assert.deepEqual(dataWrites(s.ops).map((o) => o.range), ["Leads!CJ6"]);
});

// ── Record only (DATA-01) ────────────────────────────────────────────────────

/** A sender that fails the test if it is ever called. */
const mustNotSend = async (): Promise<typeof accepted> => {
  throw new Error("Meta was called for a record-only sale");
};

test("sendWinOnce returns already_sent for a row stamped record_only", async () => {
  const s = fakeSheet(LIVE_HEADER, 120, {
    9: liveRow({ "Lead ID": "dq_test_recorded", Name: "Test Priya", [META_SENT_HEADER]: `2026-12-01T06:00:00.000Z|${RECORD_ONLY_MARK}|20000|program_dq_test_recorded` }),
  });
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
  const r = await sendWinOnce({ sheets: s.sheets, ...SHEET, row: 9, amount: 20000, cols, send: mustNotSend });
  assert.equal(r.status, "already_sent");
  assert.deepEqual([...writes(s.ops), ...dataWrites(s.ops)], [], "nothing written, the stamp untouched");
});

test("a record-only sale is one write with its stamp, and no later mark can send it", async () => {
  const s = fakeSheet(LIVE_HEADER, 120, { 5: liveRow({ "Lead ID": "dq_test_old_sale", Name: "Test Priya", Phone: "9999900001" }) });
  const now = Date.parse("2026-12-09T06:00:00.000Z");
  const paid = now - 30 * 86_400_000;
  const { cols, batches } = await markRecordOnly(s, 5, { paidAtMs: paid, nowMs: now, leadId: "dq_test_old_sale" });
  assert.equal(batches, 1, "the sale, the programme cells and the stamp go in ONE write");

  const got = Object.fromEntries(dataWrites(s.ops).map((o) => [o.range, String(o.values?.[0][0])]));
  const paidIso = new Date(paid).toISOString();
  assert.deepEqual(got, {
    "Leads!CT5": "20000", // Closed ₹
    "Leads!BB5": "Y", // Paid
    "Leads!BC5": "20000", // Paid Amount
    "Leads!BH5": paidIso, // Paid At: the real sale date, 30 days back
    "Leads!CE5": "manual", // Rail
    "Leads!CF5": "20000", // Programme Value
    "Leads!CG5": "20000", // Programme Collected
    "Leads!CU5": paidIso, // Programme Closed At
    "Leads!CI5": "full", // Payment Plan
    "Leads!CJ5": `${new Date(now).toISOString()}|record_only|20000|program_dq_test_old_sale`, // Meta Sent
  });
  assert.ok(dataWrites(s.ops).every((o) => /^Leads![A-Z]+5$/.test(o.range ?? "")), "nothing outside row 5");

  // The same row, any later button: the guard answers before a sender is reached.
  const later = await sendWinOnce({ sheets: s.sheets, ...SHEET, row: 5, amount: 20000, cols, send: mustNotSend });
  assert.equal(later.status, "already_sent");
  // And the ordinary "closed" path, run afterwards on the same row, sends nothing either.
  let sends = 0;
  assert.equal((await markClosed(s, 5, async () => { sends++; return accepted; })).status, "already_sent");
  assert.equal(sends, 0);
});

test("recording only a sale Meta already has leaves its Meta Sent stamp as it is", async () => {
  const sentStamp = "2026-11-20T00:00:00.000Z|Purchase|20000|program_dq_test_sent";
  const s = fakeSheet(LIVE_HEADER, 120, { 8: liveRow({ "Lead ID": "dq_test_sent", [META_SENT_HEADER]: sentStamp }) });
  const now = Date.parse("2026-12-09T06:00:00.000Z");
  await markRecordOnly(s, 8, { paidAtMs: now - 20 * 86_400_000, nowMs: now, leadId: "dq_test_sent" });
  assert.ok(!dataWrites(s.ops).some((o) => o.range === "Leads!CJ8"), "Meta Sent is not written");
  assert.equal(s.rows.get(8)?.[colIndex("CJ")], sentStamp);
});

test("a sale the sender refuses as too old comes back too_old_not_sent, and the row is not stamped", async () => {
  const s = fakeSheet(LIVE_HEADER, 120, { 6: liveRow({ "Lead ID": "dq_test_late", Name: "Test Priya" }) });
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
  const r = await sendWinOnce({
    sheets: s.sheets, ...SHEET, row: 6, amount: 20000, cols,
    send: async () => ({ skipped: TOO_OLD_SKIP }),
  });
  assert.equal(r.status, TOO_OLD_STATUS);
  assert.equal(r.status, "too_old_not_sent");
  assert.equal(r.tooOld, true);
  assert.deepEqual([...writes(s.ops), ...dataWrites(s.ops)], [], "no stamp: Meta does not have this sale");
});

test("a short or empty row-1 read adds no header, so a title can never land on A1 or on a live column", async () => {
  for (const width of [0, 40, 92]) {
    const s = fakeSheet(LIVE_HEADER, 120);
    const real = s.sheets.spreadsheets.values.get;
    s.sheets.spreadsheets.values.get = (async (p: { range: string }) =>
      p.range === "Leads!1:1"
        ? { data: width ? { values: [LIVE_HEADER.slice(0, width)] } : {} }
        : real(p as never)) as unknown as SheetsClient["spreadsheets"]["values"]["get"];
    const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
    assert.deepEqual(await cols.resolve("Closed ₹"), { ok: false, reason: "header_short" }, `read ${width} wide`);
    assert.deepEqual(await cols.resolve("Programme Closed At"), { ok: false, reason: "header_short" }, `read ${width} wide`);
    assert.deepEqual(writes(s.ops), [], `read ${width} wide: nothing written to row 1`);
    assert.deepEqual(s.row1, LIVE_HEADER);
  }
});

test("a column already on the sheet is reused whatever its case, and R/S stay refused", async () => {
  const s = fakeSheet(LIVE_HEADER, 120);
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
  assert.deepEqual(await cols.resolve("meta sent"), { ok: true, index: colIndex("CJ") });
  assert.deepEqual(await cols.resolve("  DM PRESENT "), { ok: true, index: colIndex("CH") });
  assert.deepEqual(await cols.resolve("Payment Date"), { ok: false, reason: "reserved" }, "R");
  assert.deepEqual(await cols.resolve("Booking Status"), { ok: false, reason: "reserved" }, "S");
  // Integration of #221 with #223: lib/lead-sheet no longer reserves S (the
  // booking webhook writes it), but admin/mark still refuses the booking
  // columns, by name, and never appends them.
  assert.deepEqual(await cols.resolve("session date"), { ok: false, reason: "reserved" }, "T");
  assert.equal(RESERVED_INDEXES.has(colIndex("S")), false, "lead-sheet's own set is R only (#223)");
  assert.deepEqual([...BOOKING_WEBHOOK_TITLES], [BOOKING_STATUS_HEADER, SESSION_DATE_HEADER], "same titles as lib/booking-state");
  const bare = fakeSheet(LIVE_HEADER.map((h) => (h === "Booking Status" ? "" : h)), 120);
  const bareCols = await openLeadsColumns({ sheets: bare.sheets, ...SHEET });
  assert.deepEqual(await bareCols.resolve("Booking Status"), { ok: false, reason: "reserved" }, "not appended when missing");
  assert.deepEqual(writes(bare.ops), []);
  assert.deepEqual(writes(s.ops), []);
  assert.equal(s.ops.filter((o) => o.kind === "get").length, 1, "row 1 is read once");
});

test("two taps that each add a new title at the same moment end up in two columns", async () => {
  // The #207 placer on its own: both requests re-read 97 wide, both write CT1.
  const raw = fakeSheet(LIVE_HEADER, 120);
  const pa = columnPlacer({ sheets: raw.sheets, ...SHEET, header: [...LIVE_HEADER] });
  const pb = columnPlacer({ sheets: raw.sheets, ...SHEET, header: [...LIVE_HEADER] });
  const [xa, xb] = await Promise.all([pa("Closed ₹"), pb("Meet Link")]);
  assert.equal(xa, xb, "without a second look both claim the same column");

  // With the read-back, the request whose title lost the cell places it after.
  const s = fakeSheet(LIVE_HEADER, 120);
  const [a, b] = await Promise.all([openLeadsColumns({ sheets: s.sheets, ...SHEET }), openLeadsColumns({ sheets: s.sheets, ...SHEET })]);
  const [ra, rb] = await Promise.all([a.resolve("Closed ₹"), b.resolve("Meet Link")]);
  assert.ok(ra.ok && rb.ok);
  assert.notEqual(ra.index, rb.index);
  assert.equal(s.row1[ra.index], "Closed ₹");
  assert.equal(s.row1[rb.index], "Meet Link");
  assert.ok(ra.index >= 97 && rb.index >= 97);
  assert.deepEqual(s.row1.slice(0, 97), LIVE_HEADER);
});

test("a data write never touches row 1", async () => {
  const s = fakeSheet(LIVE_HEADER, 120);
  await assert.rejects(writeRowCells({ sheets: s.sheets, ...SHEET, row: 1, cells: [{ index: 97, value: "x" }] }));
  await writeRowCells({ sheets: s.sheets, ...SHEET, row: 2, cells: [] });
  assert.deepEqual(s.ops, []);
});

// ── Narrow reads: the CRM timeline (lib/leads-columns) ──────────────────────

test("the CRM timeline's old A1:BC read could not see Paid At, which is BH", async () => {
  const s = fakeSheet(LIVE_HEADER, 120, { 2: liveRow({ Email: "test@example.com", Paid: "Y", "Paid At": PAID_AT }) });
  const r = await s.sheets.spreadsheets.values.get({ spreadsheetId: "sheet-id", range: "Leads!A1:BC" });
  const grid = (r.data.values ?? []) as string[][];
  assert.equal(headerIndex(grid[0], "Paid At"), -1);
  assert.equal(colLetter(LIVE_HEADER.lastIndexOf("Paid At")), "BH");
});

test("readLeadsColumns reads row 1 whole, then only the named columns, so Paid At comes back", async () => {
  const s = fakeSheet(LIVE_HEADER, 120, {
    2: liveRow({ Email: "test@example.com", Phone: "9999900001", Paid: "Y", "Paid Amount": "20000", "Paid At": PAID_AT }),
    4: liveRow({ Email: "other@example.com" }),
  });
  const names = ["Email", "Phone", "Paid", "Paid Amount", "Paid At", "Not A Column"];
  const r = await readLeadsColumns({ sheets: s.sheets, ...SHEET, names });
  assert.equal(colLetter(r.index["Paid At"]), "BH");
  assert.equal(r.index["Not A Column"], -1);
  assert.equal(r.rows.length, 3, "sheet rows 2..4");
  assert.equal(r.rows[0][r.index["Paid At"]], PAID_AT);
  assert.equal(r.rows[0][r.index["Paid Amount"]], "20000");
  assert.equal(r.rows[1][r.index.Email] ?? "", "", "row 3 is empty");
  assert.equal(r.rows[2][r.index.Email], "other@example.com");
  const bg = s.ops.filter((o) => o.kind === "batchGet");
  assert.equal(bg.length, 1);
  assert.equal(bg[0].majorDimension, "COLUMNS");
  assert.deepEqual(bg[0].ranges, ["Leads!E:E", "Leads!D:D", "Leads!BB:BB", "Leads!BC:BC", "Leads!BH:BH"]);
});

// ── The "FBC" and "FBP" columns (lib/click-ids, TRK-06) ──────────────────────
//
// The owner adds the two headers by hand, at the right-hand end. Each test
// runs against the live layout WITHOUT them (today's sheet) and WITH them.

const TEST_FBC = "fb.1.1765000000000.TESTclick0001";
const TEST_FBP = "fb.1.1765000000000.1234567890";
/** The live header with the two new cells in the first two empty columns, CT and CU. */
const HEADER_WITH_CLICK_IDS = [...LIVE_HEADER, FBC_HEADER, FBP_HEADER];
function rowWithClickIds(fields: Record<string, string>, fbc = "", fbp = ""): string[] {
  return [...liveRow(fields), fbc, fbp];
}

test("the two new headers go in the first two empty cells past everything in use (CT and CU on this fixture)", () => {
  assert.equal(colLetter(HEADER_WITH_CLICK_IDS.lastIndexOf(FBC_HEADER)), "CT");
  assert.equal(colLetter(HEADER_WITH_CLICK_IDS.lastIndexOf(FBP_HEADER)), "CU");
  assert.equal(headerIndex(LIVE_HEADER, FBC_HEADER), -1, "today's sheet has neither");
  assert.equal(headerIndex(LIVE_HEADER, FBP_HEADER), -1);
});

test("readLeadSignals, columns present: her FBC, FBP and visitor id come back, reading only the columns needed and writing nothing", async () => {
  const s = fakeSheet(HEADER_WITH_CLICK_IDS, 120, {
    2: rowWithClickIds({ "Lead ID": "dq_other", Phone: "9999900002", Email: "other@example.com" }, "fb.1.1765900000000.TESTclick0002"),
    3: rowWithClickIds({ "Lead ID": "dq_test_1", Phone: "9999900001", Email: "lead@example.com", "Visitor ID": "visitor-test-0001" }, TEST_FBC, TEST_FBP),
  });
  const got = await readLeadSignals({ sheets: s.sheets, ...SHEET, who: { phone: "9999900001", email: "lead@example.com" } });
  assert.deepEqual(got, { fbc: TEST_FBC, fbp: TEST_FBP, externalId: "visitor-test-0001" });
  assert.deepEqual(s.ops.map((o) => o.kind), ["get", "batchGet"], "row 1, then one narrow read");
  assert.equal(s.ops[0].range, "Leads!1:1", "row 1 whole, so a column past CS is seen");
  assert.equal(s.ops[1].majorDimension, "COLUMNS");
  assert.deepEqual(s.ops[1].ranges, ["Leads!B:B", "Leads!D:D", "Leads!E:E", "Leads!CT:CT", "Leads!CU:CU", "Leads!P:P"]);
  assert.deepEqual([...writes(s.ops), ...dataWrites(s.ops)], [], "no header and no cell is written");
  // By email alone, and by lead id.
  assert.deepEqual(await readLeadSignals({ sheets: s.sheets, ...SHEET, who: { email: "lead@example.com" } }), got);
  assert.deepEqual(await readLeadSignals({ sheets: s.sheets, ...SHEET, who: { leadId: "dq_test_1" } }), got);
  // Somebody the sheet does not know.
  assert.equal(await readLeadSignals({ sheets: s.sheets, ...SHEET, who: { phone: "9999900009" } }), null);
});

test("readLeadSignals, columns absent: today's sheet gives the visitor id only, and no header is added", async () => {
  const s = fakeSheet(LIVE_HEADER, 120, {
    3: liveRow({ "Lead ID": "dq_test_1", Phone: "9999900001", Email: "lead@example.com", "Visitor ID": "visitor-test-0001" }),
  });
  const got = await readLeadSignals({ sheets: s.sheets, ...SHEET, who: { phone: "9999900001" } });
  assert.deepEqual(got, { externalId: "visitor-test-0001" });
  assert.deepEqual(s.ops[1].ranges, ["Leads!B:B", "Leads!D:D", "Leads!E:E", "Leads!P:P"], "no FBC or FBP column is asked for");
  assert.deepEqual([...writes(s.ops), ...dataWrites(s.ops)], []);
  assert.deepEqual(s.row1, LIVE_HEADER, "row 1 is exactly what it was");
  assert.equal(s.width(), 120, "and the grid was not widened");
});

test("readLeadSignals reads nothing at all without a usable key, and nothing past row 1 when the sheet has none of the three columns", async () => {
  const s = fakeSheet(HEADER_WITH_CLICK_IDS, 120, { 2: rowWithClickIds({ Phone: "9999900001" }, TEST_FBC) });
  assert.equal(await readLeadSignals({ sheets: s.sheets, ...SHEET, who: {} }), null);
  assert.equal(await readLeadSignals({ sheets: s.sheets, ...SHEET, who: { phone: "123", email: "" } }), null);
  assert.deepEqual(s.ops, [], "no key: not even row 1");
  const bare = fakeSheet(["Timestamp", "Lead ID", "Name", "Phone", "Email"], 26, { 2: ["", "dq_test_1", "Test Lead", "9999900001"] });
  assert.equal(await readLeadSignals({ sheets: bare.sheets, ...SHEET, who: { phone: "9999900001" } }), null);
  assert.deepEqual(bare.ops.map((o) => o.kind), ["get"], "row 1 only");
});

test("a sale on a row with FBC and FBP hands both to the sender; on today's sheet it hands blanks, as before", async () => {
  // Columns present.
  const s = fakeSheet(HEADER_WITH_CLICK_IDS, 120, {
    5: rowWithClickIds({ "Lead ID": "dq_test_sale", Name: "Test Lead", Phone: "9999900001", FBclid: "TESTbareclick0002", "Visitor ID": "visitor-test-0001" }, TEST_FBC, TEST_FBP),
  });
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
  const seen: Record<string, unknown>[] = [];
  const send = async (lead: Record<string, unknown>) => { seen.push(lead); return accepted; };
  assert.equal((await sendWinOnce({ sheets: s.sheets, ...SHEET, row: 5, amount: 20000, cols, send })).status, "sent");
  assert.equal(seen[0].fbc, TEST_FBC);
  assert.equal(seen[0].fbp, TEST_FBP);
  assert.equal(seen[0].fbclid, "TESTbareclick0002", "the bare click id still travels, for a row with no FBC");
  assert.equal(seen[0].visitorId, "visitor-test-0001");
  assert.equal(seen[0].seed, "dq_test_sale", "the id is still program_<lead id>");
  assert.deepEqual(writes(s.ops), [], "no header written: FBC and FBP are found, never added");

  // Columns absent: the live sheet as it is today.
  const t = fakeSheet(LIVE_HEADER, 120, {
    5: liveRow({ "Lead ID": "dq_test_sale", Name: "Test Lead", Phone: "9999900001", FBclid: "TESTbareclick0002", "Visitor ID": "visitor-test-0001" }),
  });
  const tCols = await openLeadsColumns({ sheets: t.sheets, ...SHEET });
  assert.equal((await sendWinOnce({ sheets: t.sheets, ...SHEET, row: 5, amount: 20000, cols: tCols, send })).status, "sent");
  assert.equal(seen[1].fbc, "");
  assert.equal(seen[1].fbp, "");
  const rest = (lead: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(lead).filter(([k]) => k !== "fbc" && k !== "fbp"));
  assert.deepEqual(rest(seen[1]), rest(seen[0]), "everything else about her is handed over the same");
  assert.deepEqual(writes(t.ops), [], "and the sale does not add the two headers either");
  assert.equal(headerIndex(t.row1, FBC_HEADER), -1);
});

test("a second sale on a stamped row sends nothing (a later instalment is not a second Purchase)", async () => {
  const s = fakeSheet(HEADER_WITH_CLICK_IDS, 120, {
    8: rowWithClickIds({ "Lead ID": "dq_test_parts", Name: "Test Lead", Phone: "9999900001" }, TEST_FBC, TEST_FBP),
  });
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET });
  let sends = 0;
  const send = async () => { sends++; return accepted; };
  // The sale, typed once at the whole agreed price.
  assert.equal((await sendWinOnce({ sheets: s.sheets, ...SHEET, row: 8, amount: 30000, cols, send })).status, "sent");
  const before = s.ops.length;
  // Weeks later the second part arrives and the row is marked again, at any amount.
  for (const amount of [15000, 30000, 45000]) {
    assert.equal((await sendWinOnce({ sheets: s.sheets, ...SHEET, row: 8, amount, cols, send })).status, "already_sent");
  }
  assert.equal(sends, 1, "Meta was told once, at the whole price");
  assert.deepEqual([...writes(s.ops.slice(before)), ...dataWrites(s.ops.slice(before))], [], "and the stamp is left alone");
});

// ── Source guards ───────────────────────────────────────────────────────────

const root = join(import.meta.dirname, "..");

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      out.push(...sources(p));
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) {
      out.push(p);
    }
  }
  return out;
}

/** Every `range:` that names the whole of row 1 inside a write call. */
function wholeRowOneWrites(src: string): string[] {
  const found: string[] = [];
  const rangeRe = /\brange:\s*(`[^`]*!1:1`|"[^"]*!1:1"|'[^']*!1:1'|headerRowRange\([^)]*\))/g;
  const calls = ["values.get(", "values.batchGet(", "values.update(", "values.batchUpdate(", "values.append(", "values.clear("];
  for (const m of src.matchAll(rangeRe)) {
    const before = src.slice(0, m.index);
    let call = "";
    let at = -1;
    for (const c of calls) {
      const i = before.lastIndexOf(c);
      if (i > at) { at = i; call = c; }
    }
    if (call !== "values.get(" && call !== "values.batchGet(") found.push(`${call} ${m[1]}`);
  }
  return found;
}

test("the guard itself catches the write that corrupted row 1", () => {
  const old = 'await sheets.spreadsheets.values.update({\n  spreadsheetId: sheetId,\n  range: `${SHEET_NAME}!1:1`,\n  valueInputOption: "RAW",\n  requestBody: { values: [hdr] },\n});';
  assert.equal(wholeRowOneWrites(old).length, 1);
  const read = "await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `${SHEET_NAME}!1:1` });";
  assert.deepEqual(wholeRowOneWrites(read), []);
});

test("/api/quiz-lead reads the whole header row and never writes row 1 wholesale", () => {
  // The route, and since SEC-06 the file its sheet write lives in
  // (lib/quiz-lead-row.ts, shared with the timed run that writes a kept lead).
  const route = readFileSync(join(root, "app/api/quiz-lead/route.ts"), "utf8");
  const writer = readFileSync(join(root, "lib/quiz-lead-row.ts"), "utf8");
  for (const src of [route, writer]) {
    const bounded = src.match(/range:\s*`[^`]*!A1:[A-Z]+1`/);
    assert.equal(bounded, null, `a bounded header read is back: ${bounded?.[0]}`);
    assert.deepEqual(wholeRowOneWrites(src), []);
  }
  assert.ok(/writeQuizLeadRow\(\{/.test(route), "the route writes through writeQuizLeadRow");
  assert.ok(/readHeaderRow\(sheets, sheetId, SHEET_NAME\)/.test(writer), "the header comes from readHeaderRow");
});

test("/api/admin/mark finds its columns through lib/leads-mark and never writes a header cell itself", () => {
  const src = readFileSync(join(root, "app/api/admin/mark/route.ts"), "utf8");
  assert.ok(!/resolveOrAppendColumn/.test(src), "the old appender is back");
  assert.ok(/openLeadsColumns\(/.test(src), "columns come from openLeadsColumns");
  // `${letter}1` is a header cell. The route used to write one beside every value.
  assert.deepEqual(src.match(/\}1`/g) ?? [], [], "a row-1 cell range is built in the route");
  assert.ok(!/Headers are \(re\)written/.test(src), "the stale docstring is back");
  assert.deepEqual(wholeRowOneWrites(src), []);
});

test("the CRM timeline no longer reads the Leads tab through a bounded range", () => {
  // /api/admin/lead, the other reader this test covered, was retired on 9-Dec-2026 (OPS-03).
  for (const f of ["app/api/admin/crm/timeline/route.ts"]) {
    const src = readFileSync(join(root, f), "utf8");
    const bounded = src.match(/range:\s*`[^`]*!A1?:[A-Z]{1,2}`/)?.[0] ?? null;
    assert.equal(bounded, null, `${f} reads ${bounded}`);
  }
  const timeline = readFileSync(join(root, "app/api/admin/crm/timeline/route.ts"), "utf8");
  assert.ok(/readLeadsColumns\(/.test(timeline), "the timeline reads its five columns by name");
});

test("no Leads writer in app/ or lib/ rewrites row 1 wholesale", () => {
  // Owned by another open PR, which is rewriting that webhook. Its header
  // write (planPaymentColumns → Leads!1:1) has the same hazard and should
  // move to headerCellWrites there.
  const elsewhere = new Set(["app/api/cashfree-webhook/route.ts"]);
  const offenders: string[] = [];
  for (const file of [...sources(join(root, "app")), ...sources(join(root, "lib"))]) {
    const rel = relative(root, file);
    if (elsewhere.has(rel)) continue;
    for (const hit of wholeRowOneWrites(readFileSync(file, "utf8"))) offenders.push(`${rel}: ${hit}`);
  }
  assert.deepEqual(offenders, []);
});
