/**
 * Source-text guards: whether she joined her call has ONE record (OPS-03).
 *
 * The Calls sheet is that record, written by /api/admin/call-outcome from her
 * card on Today. The Leads sheet has an older attendance column of its own;
 * two screens could mark the two and disagree. These tests hold the desk to
 * the one record: nothing writes the Leads column, nothing reads it, and
 * every "showed" figure comes through lib/metrics.
 *
 * The behaviour (who counts as joined, by row, and held calls per ad) is
 * tested in lib/metrics.test.ts. Comments are stripped here: only code counts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

function walk(dir: string, keep: (name: string) => boolean): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(p, keep));
    else if (keep(e.name)) out.push(p);
  }
  return out.sort();
}

const ANALYTICS = "app/admin/AnalyticsDashboard.tsx";
const MARK = "app/api/admin/mark/route.ts";

test("Analytics has no attendance buttons and posts no attendance mark", () => {
  const src = code(ANALYTICS);
  assert.doesNotMatch(src, /mark\([^)]*"showed"/, 'no mark(..., "showed", ...) call');
  assert.doesNotMatch(src, /field === "showed"/);
  assert.match(src, /type MarkField = "meetlink" \| "msg1" \| "msg2" \| "msg3";/);
  assert.doesNotMatch(src, />\s*Showed\s*<\/button>/, "no Showed button");
  assert.doesNotMatch(src, />\s*No-show\s*<\/button>/, "no No-show button");
  // The words that pointed at those buttons point at Today now.
  assert.doesNotMatch(read(ANALYTICS), /Keep tapping Showed|mark calls below/);
});

test("the mark route takes no attendance field and names no attendance column", () => {
  const src = code(MARK);
  assert.doesNotMatch(src, /showed/i);
  const headers = src.slice(src.indexOf("const HEADERS = {"), src.indexOf("} as const;"));
  assert.deepEqual(
    [...headers.matchAll(/^\s+(\w+):/gm)].map((m) => m[1]),
    ["closed", "meetlink", "msg1", "msg2", "msg3", "dmPresent"],
    "the fields the route still writes",
  );
});

test("no screen, route or library reads or writes the Leads sheet's own attendance column", () => {
  const files = [
    ...walk("app", (n) => /\.tsx?$/.test(n)),
    ...walk("lib", (n) => n.endsWith(".ts") && !n.endsWith(".test.ts")),
  ];
  assert.ok(files.length > 150, `the walk found ${files.length} files`);
  // The column's title as a header lookup: col("Showed"), col(header, "Showed"),
  // headerIndex(x, "Showed"), indexOf("Showed"); or as an entry of a header
  // map (showed: "Showed"). Two screens print the word as a heading
  // (`label: "Showed"`, a list of column titles): a heading is not a lookup.
  const asArgument = /\(\s*(?:[\w.]+\s*,\s*)?["'`]Showed["'`]\s*[,)]/;
  const asEntry = /\b(?!label\b)\w+\s*:\s*["'`]Showed["'`]/;
  for (const f of files) {
    const src = code(f);
    assert.ok(!asArgument.test(src), `${f} looks the Leads attendance column up`);
    assert.ok(!asEntry.test(src), `${f} maps a field to the Leads attendance column`);
  }
  // The patterns do catch the three shapes the desk used to have.
  for (const was of ['col("Showed", -1)', 'col(header, "Showed")', 'showed: "Showed",']) {
    assert.ok(asArgument.test(was) || asEntry.test(was), was);
  }
  for (const heading of ['{ label: "Showed", value: 1 }', '["Booked", "Showed", "Clients"]']) {
    assert.ok(!asArgument.test(heading) && !asEntry.test(heading), heading);
  }
});

test("Analytics fills each row's showed from the metrics reply, and the feed sends it blank", () => {
  const src = code(ANALYTICS);
  assert.match(src, /const attendanceByRow = metrics\.data\?\.attendance\?\.byRow;/);
  assert.match(src, /sheetLeads\.map\(\(l\) => \(\{ \.\.\.l, showed: attendanceByRow\?\.\[l\.row\] \?\? "" \}\)\)/);
  const feed = code("app/api/admin/dashboard/route.ts");
  assert.match(feed, /showed: "",/);
  assert.doesNotMatch(feed, /C\.showed/);
});

// Changed on purpose for DATA-02: the by-ad half of this record is no longer a
// count of women who once joined (attendance.byAd, built by attendedByAd). It
// is `adOutcomes`: lib/metrics outcomesByAd, which counts held CALLS in a
// window beside that ad's leads, bookings and clients, from the same Calls
// sheet record. The by-row half is as it was.
test("the metrics reply carries attendance by row and held calls by ad, built by lib/metrics", () => {
  const src = code("app/api/admin/metrics/route.ts");
  assert.match(src, /byRow: Object\.fromEntries\(attendanceByRow\(data\)\),/);
  assert.match(src, /const byAd = outcomesByAd\(data, AD_WINDOW_DAYS\.map\(\(d\) => windowFor\(d, now\)\), now\);/);
  assert.match(src, /adOutcomes: Object\.fromEntries\(byAd\.map\(\(rows, i\) => \[String\(AD_WINDOW_DAYS\[i\]\), rows\]\)\)/);
  assert.doesNotMatch(src, /attendedByAd/);
  const metrics = code("lib/metrics.ts");
  assert.doesNotMatch(metrics, /export function attendedByAd/, "one by-ad count, not two");
  assert.match(metrics, /export function outcomesByAd\(/);
  // The loader hands lib/metrics the ad each row names, by header name.
  const source = code("lib/metrics-source.ts");
  assert.match(source, /adId: col\("UTM Content"\),/);
  assert.match(source, /adId: cell\(r, C\.adId\),/);
});

test("the creative table counts no attendance of its own: the screen takes it from the metrics reply", () => {
  // Changed on purpose for DATA-02: the route no longer reads the Leads sheet
  // at all (it sends each ad's spend), so it has no rows to key; the screen
  // prints lib/ad-outcomes adTable over the metrics reply's adOutcomes.
  const route = code("app/api/admin/creative-outcomes/route.ts");
  assert.doesNotMatch(route, /showed/i);
  assert.doesNotMatch(route, /getSheetsClient|spreadsheets/, "no sheet read, so no attendance column to read");
  const screen = code("app/admin/CreativeOutcomes.tsx");
  assert.match(screen, /adTable\(brought, ads\)/);
  assert.match(screen, /rupee\(r\.spend\), r\.leads, r\.booked, r\.held, r\.clients,/, "the Showed cell is the held calls lib/metrics counted");
  assert.doesNotMatch(screen, /attended === true|attendance/, "it counts nothing itself");
  assert.match(code(ANALYTICS), /<CreativeOutcomes t=\{t\} outcomes=\{metrics\.data\?\.adOutcomes\} \/>/);
});

test("Today's decision-maker figure takes 'held' from the same record", () => {
  const feed = code("app/api/admin/today/route.ts");
  assert.match(feed, /const joinedByRow = attendanceByRow\(metricsData\);/);
  assert.match(feed, /showed: joinedByRow\.get\(i \+ 2\) \?\? "",/);
  assert.match(feed, /const rows = all\.slice\(1\);/, "rows[0] is sheet row 2, which is what i + 2 relies on");
});

test("the one writer of attendance is still the call-outcome route, into the Calls sheet", () => {
  const src = code("app/api/admin/call-outcome/route.ts");
  assert.match(src, /await writeCall\(fields\)/);
  assert.match(src, /import \{ writeCall, type CallFields \} from "@\/lib\/crm-calls";/);
});
