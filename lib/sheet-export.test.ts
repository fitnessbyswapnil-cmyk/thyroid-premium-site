/**
 * The weekly copy of the sheet (SEC-05): lib/sheet-export and its route.
 *
 * The sheet and the bucket are in-memory fakes. No network, no Google, no
 * Cloudflare. Test identities only.
 * Run: `npm test`
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EXPORT_BUCKET_BINDING, EXPORT_KEEP_WEEKS, EXPORT_PREFIX,
  csvField, expiredKeys, exportDay, exportKey, exportKeyDay, isExportDay, runSheetExport, toCsv,
  type ExportBucket, type ExportTab,
} from "./sheet-export.ts";
import type { SheetsClient } from "./lead-sheet.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
/** Source with comments removed, so a word in a comment never satisfies a pin. */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const TABS: ExportTab[] = [
  { name: "leads", range: "Leads!A1:DZ" },
  { name: "calls", range: "Calls!A1:BZ" },
  { name: "messages", range: "Messages!A1:Z" },
];

/** Monday 14-Dec-2026, 02:30 UTC: the trigger's own minute, 08:00 in India. */
const MONDAY = Date.parse("2026-12-14T02:30:00.000Z");

function fakeSheets(byRange: Record<string, unknown[][] | Error>) {
  const ranges: string[] = [];
  const client = {
    spreadsheets: {
      values: {
        get: async ({ range }: { range: string }) => {
          ranges.push(range);
          const v = byRange[range];
          if (v instanceof Error) throw v;
          return { data: { values: v } };
        },
      },
    },
  };
  return { sheets: client as unknown as SheetsClient, ranges };
}

function fakeBucket(existing: string[] = [], opts: { pageSize?: number; failList?: boolean } = {}) {
  const files = new Map<string, { body: string; contentType?: string }>(existing.map((k) => [k, { body: "" }]));
  const deletes: string[][] = [];
  const lists: { prefix: string; cursor?: string }[] = [];
  const bucket: ExportBucket = {
    put: async (key, value, options) => {
      files.set(key, { body: value, contentType: options?.httpMetadata?.contentType });
    },
    list: async ({ prefix, cursor }) => {
      lists.push({ prefix, cursor });
      if (opts.failList) throw new Error("list refused");
      const all = [...files.keys()].filter((k) => k.startsWith(prefix)).sort();
      const size = opts.pageSize ?? 1000;
      const from = cursor ? Number(cursor) : 0;
      const to = from + size;
      return { objects: all.slice(from, to).map((key) => ({ key })), truncated: to < all.length, cursor: to < all.length ? String(to) : undefined };
    },
    delete: async (keys) => {
      deletes.push(keys);
      for (const k of keys) files.delete(k);
    },
  };
  return { bucket, files, deletes, lists };
}

/** console.log and console.error lines written while `work` runs. */
async function logsOf(work: () => Promise<unknown>): Promise<string[]> {
  const real = { log: console.log, error: console.error };
  const seen: string[] = [];
  console.log = (...a: unknown[]) => { seen.push(a.map(String).join(" ")); };
  console.error = (...a: unknown[]) => { seen.push(a.map(String).join(" ")); };
  try {
    await work();
  } finally {
    console.log = real.log;
    console.error = real.error;
  }
  return seen;
}

// ── When ────────────────────────────────────────────────────────────────────

test("the export runs on Monday in India, and on no other day", () => {
  assert.equal(isExportDay(MONDAY), true, "the 02:30 UTC trigger on a Monday");
  for (let d = 1; d <= 6; d++) assert.equal(isExportDay(MONDAY + d * 86_400_000), false, `+${d} days`);
  assert.equal(isExportDay(MONDAY + 7 * 86_400_000), true);
  // The day is India's: late Sunday UTC is already Monday there, late Monday UTC already Tuesday.
  assert.equal(isExportDay(Date.parse("2026-12-13T18:29:00.000Z")), false, "Sunday 23:59 IST");
  assert.equal(isExportDay(Date.parse("2026-12-13T18:30:00.000Z")), true, "Monday 00:00 IST");
  assert.equal(isExportDay(Date.parse("2026-12-14T18:30:00.000Z")), false, "Tuesday 00:00 IST");
});

test("the folder is named for the day in India", () => {
  assert.equal(exportDay(MONDAY), "2026-12-14");
  assert.equal(exportDay(Date.parse("2026-12-13T18:30:00.000Z")), "2026-12-14");
  assert.equal(exportDay(Date.parse("2026-12-31T19:00:00.000Z")), "2027-01-01");
});

// ── Where ───────────────────────────────────────────────────────────────────

test("a key is prefix, day, file; and only a key of that shape is read back as this job's", () => {
  assert.equal(exportKey("2026-12-14", "leads"), "sheet-export/2026-12-14/leads.csv");
  assert.ok(exportKey("2026-12-14", "leads").startsWith(EXPORT_PREFIX));
  assert.equal(exportKeyDay("sheet-export/2026-12-14/leads.csv"), "2026-12-14");
  for (const other of ["sheet-export/notes.txt", "sheet-export/2026-12-14/leads.csv.bak", "reports/2026-12-14/leads.csv", "sheet-export/2026-12-14/sub/leads.csv", ""]) {
    assert.equal(exportKeyDay(other), null, other);
  }
});

test("eight weeks are kept: a folder eight weeks old or older goes, a newer one stays", () => {
  assert.equal(EXPORT_KEEP_WEEKS, 8);
  const days = ["2026-12-14", "2026-12-07", "2026-11-30", "2026-11-23", "2026-11-16", "2026-11-09", "2026-11-02", "2026-10-26", "2026-10-19", "2026-10-12", "2025-12-15"];
  const keys = days.flatMap((d) => TABS.map((t) => exportKey(d, t.name)));
  const gone = expiredKeys(keys, "2026-12-14");
  assert.deepEqual([...new Set(gone.map(exportKeyDay))], ["2026-10-19", "2026-10-12", "2025-12-15"]);
  assert.equal(gone.length, 3 * TABS.length);
  const kept = new Set(keys.filter((k) => !gone.includes(k)).map(exportKeyDay));
  assert.equal(kept.size, EXPORT_KEEP_WEEKS, "today and the seven Mondays before it");
  // A run by hand mid-week adds a folder and takes none away early.
  assert.deepEqual(expiredKeys(keys, "2026-12-16").map(exportKeyDay).filter((d) => d === "2026-10-26"), []);
});

test("a key this job did not write is never chosen for deletion, whatever its age", () => {
  const foreign = ["sheet-export/notes.txt", "sheet-export/2020-01-06/leads.csv.bak", "sheet-export/2020-01-06/sub/leads.csv", "other/2020-01-06/leads.csv"];
  assert.deepEqual(expiredKeys(foreign, "2026-12-14"), []);
  assert.deepEqual(expiredKeys(["sheet-export/2020-01-06/leads.csv"], "not a day"), [], "an unreadable today deletes nothing");
  assert.deepEqual(expiredKeys(["sheet-export/2020-13-45/leads.csv"], "2026-12-14"), [], "an unreadable folder day is left alone");
});

// ── What ────────────────────────────────────────────────────────────────────

test("CSV: a field is quoted only when it must be, and the cell text is unchanged", () => {
  assert.equal(csvField("Test Lead"), "Test Lead");
  assert.equal(csvField("Lead, Test"), '"Lead, Test"');
  assert.equal(csvField('she said "ok"'), '"she said ""ok"""');
  assert.equal(csvField("line one\nline two"), '"line one\nline two"');
  assert.equal(csvField("a\r\nb"), '"a\r\nb"');
  assert.equal(csvField(""), "");
  assert.equal(csvField(null), "");
  assert.equal(csvField(undefined), "");
  assert.equal(csvField(20000), "20000");
  assert.equal(csvField("=1+1"), "=1+1", "the text stored, nothing added");
  assert.equal(csvField(" 9999900001 "), " 9999900001 ", "not trimmed");
});

test("CSV: one line per row, CRLF, ragged rows as they are, nothing for an empty tab", () => {
  assert.equal(
    toCsv([["Timestamp", "Lead ID", "Name"], ["2026-12-01T06:00:00.000Z", "dq_test_1", "Lead, Test"], [], ["", "dq_test_2"], undefined]),
    'Timestamp,Lead ID,Name\r\n2026-12-01T06:00:00.000Z,dq_test_1,"Lead, Test"\r\n\r\n,dq_test_2\r\n\r\n',
  );
  assert.equal(toCsv([]), "");
});

// ── The run ─────────────────────────────────────────────────────────────────

const SHEET = {
  "Leads!A1:DZ": [["Timestamp", "Lead ID", "Name", "Phone"], ["2026-12-01T06:00:00.000Z", "dq_test_1", "Test Lead", "9999900001"]],
  "Calls!A1:BZ": [["Call ID", "Phone"], ["call_test_1", "9999900001"], ["call_test_2", "9999900002"]],
  "Messages!A1:Z": [["At", "To"]],
};

test("a run reads each tab once and writes three files under today's folder", async () => {
  const s = fakeSheets(SHEET);
  const b = fakeBucket();
  const result = await runSheetExport({ sheets: s.sheets, spreadsheetId: "sheet-id", bucket: b.bucket, tabs: TABS, nowMs: MONDAY });
  assert.deepEqual(s.ranges, ["Leads!A1:DZ", "Calls!A1:BZ", "Messages!A1:Z"]);
  assert.deepEqual(result, {
    ok: true,
    day: "2026-12-14",
    written: [
      { key: "sheet-export/2026-12-14/leads.csv", rows: 2 },
      { key: "sheet-export/2026-12-14/calls.csv", rows: 3 },
      { key: "sheet-export/2026-12-14/messages.csv", rows: 1 },
    ],
    failed: [],
    deleted: 0,
  });
  assert.deepEqual([...b.files.keys()].sort(), ["sheet-export/2026-12-14/calls.csv", "sheet-export/2026-12-14/leads.csv", "sheet-export/2026-12-14/messages.csv"]);
  const leads = b.files.get("sheet-export/2026-12-14/leads.csv");
  assert.equal(leads?.body, "Timestamp,Lead ID,Name,Phone\r\n2026-12-01T06:00:00.000Z,dq_test_1,Test Lead,9999900001\r\n");
  assert.equal(leads?.contentType, "text/csv; charset=utf-8");
  assert.deepEqual(b.deletes, [], "nothing old, nothing deleted");
});

test("a run deletes this job's files eight weeks old or older, and no other key", async () => {
  const old = ["2026-10-19", "2026-10-12"].flatMap((d) => TABS.map((t) => exportKey(d, t.name)));
  const recent = ["2026-12-07", "2026-10-26"].flatMap((d) => TABS.map((t) => exportKey(d, t.name)));
  const foreign = ["sheet-export/notes.txt", "other/2020-01-06/leads.csv"];
  // Six keys a page: the listing is followed to its end.
  const b = fakeBucket([...old, ...recent, ...foreign], { pageSize: 6 });
  const result = await runSheetExport({ sheets: fakeSheets(SHEET).sheets, spreadsheetId: "sheet-id", bucket: b.bucket, tabs: TABS, nowMs: MONDAY });
  assert.equal(result.ok, true);
  assert.equal(result.deleted, old.length);
  assert.deepEqual(b.deletes.flat().sort(), [...old].sort());
  for (const k of [...recent, ...foreign, ...result.written.map((w) => w.key)]) assert.ok(b.files.has(k), `${k} kept`);
  assert.ok(b.lists.length > 1, "more than one page was read");
  assert.ok(b.lists.every((l) => l.prefix === EXPORT_PREFIX), "only this job's prefix is listed");
});

test("a tab that cannot be read fails the run, the others are still written, and nothing old is deleted", async () => {
  const old = TABS.map((t) => exportKey("2026-10-12", t.name));
  const b = fakeBucket(old);
  const s = fakeSheets({ ...SHEET, "Calls!A1:BZ": new Error("read refused") });
  const result = await runSheetExport({ sheets: s.sheets, spreadsheetId: "sheet-id", bucket: b.bucket, tabs: TABS, nowMs: MONDAY });
  assert.equal(result.ok, false);
  assert.deepEqual(result.failed, ["calls"]);
  assert.deepEqual(result.written.map((w) => w.key), ["sheet-export/2026-12-14/leads.csv", "sheet-export/2026-12-14/messages.csv"]);
  assert.equal(result.deleted, 0);
  assert.deepEqual(b.deletes, []);
  assert.deepEqual(b.lists, [], "the bucket is not even listed");
  for (const k of old) assert.ok(b.files.has(k));
});

test("a listing that fails leaves the new copy stored and the run ok", async () => {
  const b = fakeBucket([], { failList: true });
  const result = await runSheetExport({ sheets: fakeSheets(SHEET).sheets, spreadsheetId: "sheet-id", bucket: b.bucket, tabs: TABS, nowMs: MONDAY });
  assert.equal(result.ok, true);
  assert.equal(result.written.length, 3);
  assert.equal(result.deleted, 0);
  assert.equal(b.files.size, 3);
});

test("the logs name files and counts, never a cell", async () => {
  const b = fakeBucket();
  const s = fakeSheets({ ...SHEET, "Calls!A1:BZ": new Error("read refused") });
  const lines = await logsOf(() => runSheetExport({ sheets: s.sheets, spreadsheetId: "sheet-id", bucket: b.bucket, tabs: TABS, nowMs: MONDAY }));
  assert.ok(lines.some((l) => /\[sheet-export\] 2026-12-14: wrote 2 of 3, deleted 0/.test(l)));
  assert.ok(lines.some((l) => /\[sheet-export\] calls not written: read refused/.test(l)));
  for (const l of lines) assert.doesNotMatch(l, /Test Lead|9999900001|dq_test_1|call_test/);
});

// ── The route and the trigger, read as source ───────────────────────────────

const ROUTE = "app/api/cron/sheet-export/route.ts";

test("the route refuses a caller with neither the cron secret nor the admin key, before anything else", () => {
  const src = code(ROUTE);
  const get = src.indexOf("export async function GET");
  const refuse = src.indexOf('return NextResponse.json({ error: "unauthorized" }, { status: 401 });', get);
  assert.ok(get > 0 && refuse > get);
  assert.match(src.slice(get, refuse), /const isCron = !!cronSecret && auth === `Bearer \$\{cronSecret\}`;\s*const isAdmin = !isCron && checkAdminKey\(req\);\s*if \(!isCron && !isAdmin\) \{/);
  for (const later of ["isExportDay(", "getExportBucket(", "getSheetsClient(", "runSheetExport("]) {
    assert.ok(src.indexOf(later, get) > refuse, `${later} comes after the refusal`);
  }
});

test("the route returns early unless it is Monday, then without a bucket, and only then reads the sheet", () => {
  const src = code(ROUTE);
  const day = src.indexOf("if (!forced && !isExportDay(now)) {");
  const noBucket = src.indexOf("if (!bucket) {");
  const sheet = src.indexOf("getSheetsClient()");
  assert.ok(day > 0 && day < src.indexOf("getExportBucket()") && src.indexOf("getExportBucket()") < noBucket && noBucket < sheet);
  assert.match(src.slice(day, day + 160), /skipped: "not_monday"/);
  assert.match(src.slice(noBucket, sheet), /skipped: "no_bucket"/);
  // Any-day runs are for the admin key only: the cron cannot force one.
  assert.match(src, /const forced = isAdmin && req\.nextUrl\.searchParams\.get\("force"\) === "1";/);
});

test("the route copies the three tabs, each whole, through the shared sheets client", () => {
  const src = code(ROUTE);
  assert.match(src, /\{ name: "leads", range: leadsReadRange\(SHEET_NAME\) \}/);
  assert.match(src, /\{ name: "calls", range: `\$\{CALLS_SHEET\}!A1:BZ` \}/);
  assert.match(src, /\{ name: "messages", range: `\$\{MESSAGES_SHEET\}!A1:Z` \}/);
  // Whole tabs: as wide as each tab's own reader, or wider.
  assert.match(read("lib/crm-calls.ts"), /range: `\$\{CALLS_SHEET\}!A1:BZ` \}/);
  assert.match(read("lib/wa-messages.ts"), /range: `\$\{MESSAGES_SHEET\}!A2:K`/);
  // getSheetsClient builds the one googleapis client, with googleClientOptions.
  assert.match(src, /const \{ sheets, sheetId \} = await getSheetsClient\(\);/);
  assert.doesNotMatch(src, /google\.sheets\(|from "googleapis"/);
  // It writes the bucket and nothing else.
  assert.doesNotMatch(src, /\.update\(|\.append\(|batchUpdate|sendCAPIEvent|whatsapp|fetch\(/i);
  assert.doesNotMatch(code("lib/sheet-export.ts"), /\.update\(|\.append\(|batchUpdate|sendCAPIEvent|whatsapp|fetch\(|process\.env/i);
});

test("the export shares the daily 02:30 UTC trigger, after the journey run, and adds none", () => {
  const worker = read("custom-worker.js");
  assert.match(worker, /"30 2 \* \* \*": \["\/api\/cron\/journey", "\/api\/cron\/sheet-export"\],/);
  assert.equal(worker.split("/api/cron/sheet-export").length - 1, 1, "on one trigger only");
  const crons = read("wrangler.jsonc").match(/"crons":\s*\[([^\]]*)\]/);
  assert.ok(crons);
  assert.equal((JSON.parse(`[${crons[1]}]`) as string[]).length, 4, "still four triggers");
});

test("the bucket is found by one binding name, and its absence is a null, not a throw", async () => {
  assert.equal(EXPORT_BUCKET_BINDING, "SHEET_EXPORTS");
  const lib = code("lib/sheet-export.ts");
  assert.match(lib, /env\?\.\[EXPORT_BUCKET_BINDING\]/);
  assert.match(lib, /import\("@opennextjs\/cloudflare"\)\.catch\(\(\) => null\)/, "loaded lazily, so tests never load it");
  const fn = lib.slice(lib.indexOf("export async function getExportBucket"));
  assert.match(fn, /\} catch \{\s*return null;\s*\}/);
});
