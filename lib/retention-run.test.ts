import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { D1Database } from "./ledger.ts";
import { LEADS_MIN_WIDTH } from "./header-cells.ts";
import { hashKey } from "./journey-store.ts";
import { colLetter, type SheetsClient } from "./lead-sheet.ts";
import {
  DRIVE_FOLDERS_SQL, FAILURE_HINT, MESSAGES_RANGE, REQUIRED_LEAD_HEADERS, readLeadFacts, readMessageIndex,
  runRetentionReport, type RetentionDeps,
} from "./retention-run.ts";
import type { RetentionBooking } from "./retention.ts";

// Every name, number and address here is made up. Nothing here reaches Google,
// Cal.com, Cloudflare or the Drive bridge: all three are stand-ins that fail
// the test the moment anything but a read is asked of them.

const NOW = Date.parse("2026-12-09T06:00:00.000Z");
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(NOW - n * DAY).toISOString();

const CLIENT = "9999900001";
const OLD_LEAD = "9999900002";
const RECENT_LEAD = "9999900003";
const UNMATCHED = "9999900004";
const BOOKED = "9999900005";

/** What must never come back from a read, or reach the answer. */
const TEXT_SENTINEL = "MESSAGE-TEXT-SENTINEL";
const NAME_SENTINEL = "ProfileNameSentinel";
const HEALTH_SENTINEL = "QUIZ-ANSWER-SENTINEL";

// ── A sheet that can only be read ───────────────────────────────────────────

type Read = { method: "get" | "batchGet"; ranges: string[] };

const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;

/**
 * `spreadsheets.values.get` and `.batchGet` over in-memory tabs. Every other
 * property on the client, at any depth, is a trap: calling it records a
 * violation and throws.
 */
function readOnlySheets(tabs: Record<string, string[][]>) {
  const reads: Read[] = [];
  const violations: string[] = [];

  const trap = (path: string): unknown =>
    new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" ? undefined : trap(`${path}.${String(prop)}`)),
      apply: () => {
        violations.push(path);
        throw new Error(`not a read: ${path}`);
      },
    });
  const only = <T extends object>(path: string, allowed: T): T =>
    new Proxy(allowed, {
      get: (t, prop) => (prop in t ? (t as Record<string | symbol, unknown>)[prop] : prop === "then" ? undefined : trap(`${path}.${String(prop)}`)),
    });

  const cells = (range: string): string[][] => {
    const [tab, a1] = range.split("!");
    const grid = tabs[tab];
    if (!grid) throw new Error(`Unable to parse range: ${range}`);
    if (a1 === "1:1") return [grid[0] ?? []];
    const m = /^([A-Z]+)(\d*):([A-Z]+)$/.exec(a1);
    if (!m) throw new Error(`the stand-in sheet does not know ${range}`);
    const [from, to, top] = [colIndex(m[1]), colIndex(m[3]), m[2] ? Number(m[2]) : 1];
    return grid.slice(top - 1).map((r) => r.slice(from, to + 1));
  };

  const values = only("spreadsheets.values", {
    get: async ({ range }: { range: string }) => {
      reads.push({ method: "get", ranges: [range] });
      return { data: { values: cells(range) } };
    },
    batchGet: async ({ ranges, majorDimension }: { ranges: string[]; majorDimension?: string }) => {
      reads.push({ method: "batchGet", ranges });
      assert.equal(majorDimension, "COLUMNS");
      return { data: { valueRanges: ranges.map((r) => ({ range: r, values: [cells(r).map((row) => row[0] ?? "")] })) } };
    },
  });
  const sheets = only("sheets", { spreadsheets: only("spreadsheets", { values }) }) as unknown as SheetsClient;
  return { sheets, reads, violations };
}

// ── A database that can only be read ────────────────────────────────────────

function readOnlyDb(rows: { phone_key: string; newest_at: number | null }[]) {
  const statements: string[] = [];
  const violations: string[] = [];
  const refuse = (what: string) => {
    violations.push(what);
    throw new Error(`not a read: ${what}`);
  };
  const db: D1Database = {
    prepare(sql: string) {
      statements.push(sql);
      if (!/^\s*SELECT\b/i.test(sql) || /;|\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i.test(sql)) refuse(sql);
      const stmt = {
        bind: () => stmt,
        first: async () => null,
        all: async () => ({ results: rows as never[] }),
        run: async () => refuse("run()"),
      };
      return stmt;
    },
    batch: async () => refuse("batch()"),
  };
  return { db, statements, violations };
}

// ── The fixture ─────────────────────────────────────────────────────────────

/** As wide as the live tab is known to be, with the sale columns at the far end, where the first marked sale puts them. */
const LEADS_HEADER = (() => {
  const h = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "Diagnosis", "Paid", "Paid Amount"];
  while (h.length < LEADS_MIN_WIDTH) h.push(`Other ${h.length}`);
  return [...h, "Programme Value", "Programme Collected", "Closed ₹"];
})();
type LeadCells = { at: string; name: string; phone: string; email?: string; closed?: string; programmeValue?: string };
const leadRow = (o: LeadCells) => {
  const row = LEADS_HEADER.map(() => "");
  const set = (title: string, v: string) => { row[LEADS_HEADER.indexOf(title)] = v; };
  set("Timestamp", o.at);
  set("Lead ID", "id");
  set("Name", o.name);
  set("Phone", o.phone);
  set("Email", o.email ?? "");
  set("Diagnosis", HEALTH_SENTINEL);
  set("Closed ₹", o.closed ?? "");
  set("Programme Value", o.programmeValue ?? "");
  return row;
};

const messageRow = (ageDays: number, phone: string) =>
  [daysAgo(ageDays), `91${phone}`, "in", TEXT_SENTINEL, "wamid.test", NAME_SENTINEL, "", "media-id", "document", "application/pdf", "file.pdf"];

function fixture() {
  return {
    Leads: [
      LEADS_HEADER,
      leadRow({ at: daysAgo(300), name: "Kept Kappa", phone: CLIENT, email: "client@example.com", closed: "20000" }),
      leadRow({ at: daysAgo(200), name: "Old Sigma", phone: OLD_LEAD, email: "old@example.com" }),
      leadRow({ at: daysAgo(10), name: "Fresh Omega", phone: RECENT_LEAD }),
      leadRow({ at: daysAgo(400), name: "Booked Theta", phone: BOOKED }),
    ],
    Messages: [
      ["Timestamp", "Phone", "Direction", "Text", "Message ID", "Name", "Read", "Media ID", "Media Type", "Media MIME", "Media Filename"],
      messageRow(290, CLIENT), // row 2
      messageRow(280, CLIENT), // row 3
      messageRow(195, OLD_LEAD), // row 4
      messageRow(190, OLD_LEAD), // row 5
      messageRow(9, RECENT_LEAD), // row 6
      messageRow(20, UNMATCHED), // row 7
      messageRow(390, BOOKED), // row 8
    ],
  };
}

const BOOKINGS: RetentionBooking[] = [
  { phone: `+91${BOOKED}`, email: "", name: "Booked Theta", createdAt: daysAgo(2), startAt: new Date(NOW + 3 * DAY).toISOString(), cancelled: false },
];

async function folderRows() {
  const row = async (phone: string, ageDays: number) => ({ phone_key: await hashKey(`p:${phone}`), newest_at: NOW - ageDays * DAY });
  return Promise.all([row(CLIENT, 280), row(OLD_LEAD, 190), row(RECENT_LEAD, 9), row(UNMATCHED, 20), row(BOOKED, 390)]);
}

type Harness = {
  deps: Partial<RetentionDeps>;
  sheet: ReturnType<typeof readOnlySheets>;
  d1: ReturnType<typeof readOnlyDb>;
  hashed: string[];
};

async function harness(over: Partial<RetentionDeps> = {}, tabs: Record<string, string[][]> = fixture()): Promise<Harness> {
  const sheet = readOnlySheets(tabs);
  const d1 = readOnlyDb(await folderRows());
  const hashed: string[] = [];
  return {
    sheet, d1, hashed,
    deps: {
      sheets: async () => ({ sheets: sheet.sheets, spreadsheetId: "sheet-id" }),
      bookings: async () => BOOKINGS,
      db: async () => d1.db,
      hash: (k) => {
        hashed.push(k);
        return hashKey(k);
      },
      now: () => NOW,
      ...over,
    },
  };
}

/** Runs with the network shut: any fetch at all (Cal.com, Graph, the Drive bridge) fails the test. */
async function withNoNetwork<T>(work: () => Promise<T>): Promise<{ value: T; fetches: number }> {
  const real = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = (async () => {
    fetches++;
    throw new Error("the report run reached for the network");
  }) as typeof fetch;
  try {
    return { value: await work(), fetches };
  } finally {
    globalThis.fetch = real;
  }
}

// ── The run ─────────────────────────────────────────────────────────────────

test("the report run performs no write and no delete: sheet, database and network are read-only stand-ins", async () => {
  const h = await harness();
  const { value: run, fetches } = await withNoNetwork(() => runRetentionReport(h.deps));

  assert.equal(run.ok, true);
  assert.deepEqual(h.sheet.violations, [], "something other than values.get / values.batchGet was called on the sheet");
  assert.deepEqual(h.d1.violations, [], "something other than a SELECT reached D1");
  assert.equal(fetches, 0, "no bridge call, no Graph call, no Cal.com call of its own");

  // Exactly three sheet reads, one database read.
  assert.deepEqual(h.sheet.reads.map((r) => r.method).sort(), ["batchGet", "get", "get"]);
  assert.deepEqual(h.d1.statements, [DRIVE_FOLDERS_SQL]);
});

test("the stand-ins themselves refuse a write, so the test above can fail", async () => {
  const sheet = readOnlySheets(fixture());
  const client = sheet.sheets as unknown as {
    spreadsheets: {
      batchUpdate: (a: unknown) => Promise<unknown>;
      values: Record<"update" | "batchUpdate" | "append" | "clear", (a: unknown) => Promise<unknown>>;
    };
  };
  for (const method of ["update", "batchUpdate", "append", "clear"] as const) {
    assert.throws(() => client.spreadsheets.values[method]({}), /not a read/);
  }
  assert.throws(() => client.spreadsheets.batchUpdate({}), /not a read/);
  assert.equal(sheet.violations.length, 5);

  const d1 = readOnlyDb([]);
  assert.throws(() => d1.db.prepare("DELETE FROM drive_files WHERE phone_key = ?1"), /not a read/);
  assert.throws(() => d1.db.prepare("UPDATE drive_files SET url = '' WHERE phone_key = ?1"), /not a read/);
  assert.throws(() => d1.db.prepare("SELECT 1; DROP TABLE drive_files"), /not a read/);
  await assert.rejects(() => d1.db.prepare("SELECT 1").run(), /not a read/);
  await assert.rejects(() => d1.db.batch([]), /not a read/);
  assert.equal(d1.violations.length, 5);
});

test("a never-client past the limit is listed; a client, a recent lead and a booked lead are not", async () => {
  const h = await harness();
  const { value: run } = await withNoNetwork(() => runRetentionReport(h.deps));
  assert.ok(run.ok);
  const r = run.report;

  assert.equal(r.messageRows, 2, "rows 4 and 5, the old lead's");
  assert.equal(r.folders, 2, "the old lead's folder and the Unmatched one");
  assert.equal(r.line, "Retention (report only): 2 message rows and 2 report folders are older than the limit and belong to women who are not clients.");
  assert.deepEqual(r.list, [
    { who: "Old · ***0002", lastActive: daysAgo(190).slice(0, 10), messageRows: 2, folder: "non_client" },
    { who: "No name · ***0004", lastActive: daysAgo(20).slice(0, 10), messageRows: 0, folder: "unmatched" },
  ]);
  assert.equal(r.kept.client, 1);
  assert.equal(r.kept.upcoming_booking, 1);
  assert.equal(r.kept.recent, 2, "the recent lead, and the Unmatched number whose messages are inside 90 days");
  for (const who of ["***0001", "***0003", "***0005"]) {
    assert.ok(!JSON.stringify(r.list).includes(who), `${who} must not be listed`);
  }
  assert.equal(run.checkedAt, new Date(NOW).toISOString());
});

test("the run never asks for message text, a profile name, a media column or a quiz answer", async () => {
  const h = await harness();
  const { value: run } = await withNoNetwork(() => runRetentionReport(h.deps));
  assert.ok(run.ok);

  const asked = h.sheet.reads.flatMap((r) => r.ranges);
  assert.deepEqual(asked.filter((r) => r.startsWith("Messages!")), [MESSAGES_RANGE]);
  assert.equal(MESSAGES_RANGE, "Messages!A2:B");

  const leadColumns = asked.filter((r) => r.startsWith("Leads!") && r !== "Leads!1:1");
  const letter = (title: string) => colLetter(LEADS_HEADER.indexOf(title));
  assert.deepEqual(
    [...leadColumns].sort(),
    ["Timestamp", "Name", "Phone", "Email", "Paid Amount", "Closed ₹", "Programme Value", "Programme Collected"]
      .map((t) => `Leads!${letter(t)}:${letter(t)}`).sort(),
  );
  assert.ok(!leadColumns.includes(`Leads!${letter("Diagnosis")}:${letter("Diagnosis")}`));

  const sent = JSON.stringify(run);
  for (const secret of [TEXT_SENTINEL, NAME_SENTINEL, HEALTH_SENTINEL, CLIENT, OLD_LEAD, RECENT_LEAD, UNMATCHED, BOOKED, "example.com", "Kappa", "Sigma", "Omega", "Theta", "Kept", "Fresh", "Booked", "media-id", "file.pdf"]) {
    assert.ok(!sent.includes(secret), `the answer carries ${secret}`);
  }
});

test("only numbers that could be planned are hashed: never a client's, never a booked woman's", async () => {
  const h = await harness();
  await withNoNetwork(() => runRetentionReport(h.deps));
  assert.deepEqual([...h.hashed].sort(), [`p:${OLD_LEAD}`, `p:${RECENT_LEAD}`, `p:${UNMATCHED}`]);
});

test("with no saved report anywhere, nothing is hashed at all", async () => {
  const empty = readOnlyDb([]);
  const h = await harness({ db: async () => empty.db });
  const { value: run } = await withNoNetwork(() => runRetentionReport(h.deps));
  assert.ok(run.ok);
  assert.equal(run.report.folders, 0);
  assert.deepEqual(h.hashed, []);
});

// ── Fail closed ─────────────────────────────────────────────────────────────

test("a Leads header without Phone or Paid Amount was not read properly: nothing is listed", async () => {
  assert.deepEqual([...REQUIRED_LEAD_HEADERS], ["Phone", "Paid Amount"]);
  for (const gone of REQUIRED_LEAD_HEADERS) {
    const tabs = fixture();
    tabs.Leads[0] = tabs.Leads[0].map((h) => (h === gone ? "" : h));
    const h = await harness({}, tabs);
    const { value: run } = await withNoNetwork(() => runRetentionReport(h.deps));
    assert.deepEqual(run, { ok: false, reason: "leads_unreadable", hint: FAILURE_HINT.leads_unreadable }, gone);
    assert.deepEqual(h.sheet.violations, []);
  }
});

test("a Leads header that reads narrower than the tab is known to be lists nothing", async () => {
  const tabs = fixture();
  // Phone and Paid Amount are both still there: only the width says the read was short.
  tabs.Leads = tabs.Leads.map((r) => r.slice(0, LEADS_MIN_WIDTH - 1));
  const h = await harness({}, tabs);
  const { value: run } = await withNoNetwork(() => runRetentionReport(h.deps));
  assert.deepEqual(run, { ok: false, reason: "leads_unreadable", hint: FAILURE_HINT.leads_unreadable });
});

test("with the header whole the same sheet does list", async () => {
  const h = await harness();
  const { value: run } = await withNoNetwork(() => runRetentionReport(h.deps));
  assert.equal(run.ok, true);
});

test("a sheet that has never had a Closed ₹ column still lists, and a sale in Programme Value keeps her", async () => {
  const tabs = fixture();
  tabs.Leads[0] = tabs.Leads[0].map((h) => (h === "Closed ₹" ? "" : h));
  tabs.Leads[1] = leadRow({ at: daysAgo(300), name: "Kept Kappa", phone: CLIENT, programmeValue: "30000" });
  const h = await harness({}, tabs);
  const { value: run } = await withNoNetwork(() => runRetentionReport(h.deps));
  assert.ok(run.ok);
  assert.equal(run.report.kept.client, 1);
  assert.equal(run.report.messageRows, 2);
  assert.ok(!JSON.stringify(run.report.list).includes("***0001"));

  // The twin: the same woman with no sale anywhere is listed.
  tabs.Leads[1] = leadRow({ at: daysAgo(300), name: "Kept Kappa", phone: CLIENT });
  const twin = await harness({}, tabs);
  const { value: again } = await withNoNetwork(() => runRetentionReport(twin.deps));
  assert.ok(again.ok);
  assert.equal(again.report.kept.client, 0);
  assert.equal(again.report.messageRows, 4);
  assert.ok(JSON.stringify(again.report.list).includes("***0001"));
});

test("Cal.com unreadable: booked calls cannot be checked, so nothing is listed", async () => {
  const h = await harness({ bookings: async () => { throw new Error("Cal.com bookings not read in full"); } });
  const { value: run } = await withNoNetwork(() => runRetentionReport(h.deps));
  assert.deepEqual(run, { ok: false, reason: "bookings_unreadable", hint: FAILURE_HINT.bookings_unreadable });
});

test("the Messages tab or the Sheets client unreadable: nothing is listed", async () => {
  const noTab = fixture() as Record<string, string[][]>;
  delete noTab.Messages;
  const a = await harness({}, noTab);
  assert.deepEqual((await withNoNetwork(() => runRetentionReport(a.deps))).value,
    { ok: false, reason: "messages_unreadable", hint: FAILURE_HINT.messages_unreadable });

  const b = await harness({ sheets: async () => { throw new Error("Missing Google Sheets env vars"); } });
  assert.deepEqual((await withNoNetwork(() => runRetentionReport(b.deps))).value,
    { ok: false, reason: "messages_unreadable", hint: FAILURE_HINT.messages_unreadable });
});

test("D1 missing or failing: message rows are still reported, folders are shown as not checked", async () => {
  const failing: D1Database = {
    prepare: () => { throw new Error("no such table: drive_files"); },
    batch: async () => { throw new Error("unused"); },
  };
  for (const db of [async () => null, async () => failing]) {
    const h = await harness({ db });
    const { value: run } = await withNoNetwork(() => runRetentionReport(h.deps));
    assert.ok(run.ok);
    assert.equal(run.report.messageRows, 2);
    assert.equal(run.report.folders, null);
    assert.match(run.report.line, /Report folders could not be checked\.$/);
    assert.deepEqual(h.hashed, []);
  }
});

test("a hashing failure shows folders as not checked, and the run still does not throw", async () => {
  const h = await harness({ hash: async () => { throw new Error("no crypto"); } });
  const { value: run } = await withNoNetwork(() => runRetentionReport(h.deps));
  assert.ok(run.ok);
  assert.equal(run.report.folders, null);
  assert.equal(run.report.messageRows, 2);
});

// ── The readers ─────────────────────────────────────────────────────────────

test("a message's row number is its place on the sheet, and a row with no number is skipped", async () => {
  const tabs = fixture();
  tabs.Messages.splice(2, 0, [daysAgo(5), "", "in", TEXT_SENTINEL]); // row 3 now has no phone
  const sheet = readOnlySheets(tabs);
  const rows = await readMessageIndex(sheet.sheets, "sheet-id");
  assert.deepEqual(rows.map((r) => r.row), [2, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(rows[0], { row: 2, phone: `91${CLIENT}`, at: daysAgo(290) });
  assert.ok(rows.every((r) => Object.keys(r).sort().join() === "at,phone,row"));
});

test("lead facts come from the rightmost header of each name, and the pinned Timestamp column", async () => {
  const tabs = fixture();
  // An older, stale "Closed ₹" to the left of the real one, as the live sheet has for some headers.
  tabs.Leads = tabs.Leads.map((r, i) => [r[0], i === 0 ? "Closed ₹" : "", ...r.slice(1)]);
  // And a stray value where the Timestamp title should be: the column is found by position.
  tabs.Leads[0][0] = "Q85";
  const sheet = readOnlySheets(tabs);
  const leads = await readLeadFacts(sheet.sheets, "sheet-id");
  assert.equal(leads.length, 4);
  assert.deepEqual(leads[0], {
    phone: CLIENT, email: "client@example.com", name: "Kept Kappa", createdAt: daysAgo(300),
    paidAmount: null, closedAmt: 20000, programmeValue: null, programmeCollected: null,
  });
  assert.deepEqual(sheet.violations, []);
});

test("a phone cell that reads back as a number, and an amount with a rupee sign and commas, are read as they mean", async () => {
  const tabs = fixture();
  tabs.Leads[1][LEADS_HEADER.indexOf("Phone")] = `91${CLIENT}.0`;
  tabs.Leads[1][LEADS_HEADER.indexOf("Closed ₹")] = "₹20,000";
  const leads = await readLeadFacts(readOnlySheets(tabs).sheets, "sheet-id");
  assert.equal(leads[0].phone, `91${CLIENT}`);
  assert.equal(leads[0].closedAmt, 20000);
});

// ── Source guards: this change cannot remove anything ───────────────────────

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const RETENTION_SOURCES = [
  "lib/retention.ts",
  "lib/retention-run.ts",
  "app/api/admin/retention/route.ts",
  "app/admin/RetentionCard.tsx",
];

test("the retention sources hold no call that writes, clears, moves or sends", () => {
  const banned: [RegExp, string][] = [
    [/values\s*\.\s*(update|batchUpdate|append|clear)\b/, "a Sheets write"],
    [/\.batchUpdate\b/, "a Sheets batch write"],
    [/setTrashed|trashClientFolder|deleteFile|removeFile/, "a Drive removal"],
    [/\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER)\b/, "a database write"],
    [/\.run\s*\(|\.batch\s*\(|\.exec\s*\(/, "a database statement that is not a read"],
    [/method:\s*["'`](POST|PUT|PATCH|DELETE)/, "a request that is not a GET"],
    [/(from|import\()\s*["'`][^"'`]*\/(drive|bridge-settings|report-save|wa-messages|wa-webhook|whatsapp|leads-mark)(\.ts)?["'`]/, "a module that can write or send"],
  ];
  for (const file of RETENTION_SOURCES) {
    const src = read(file);
    for (const [re, what] of banned) assert.doesNotMatch(src, re, `${file} holds ${what}`);
  }
  for (const file of ["lib/retention.ts", "lib/retention-run.ts"]) {
    assert.doesNotMatch(read(file), /\bfetch\s*\(/, `${file} makes a network call of its own`);
  }
});

test("the one database statement is a single plain read", () => {
  assert.match(DRIVE_FOLDERS_SQL, /^SELECT phone_key, MAX\(saved_at\) AS newest_at FROM drive_files /);
  assert.doesNotMatch(DRIVE_FOLDERS_SQL, /;/);
});

test("the admin route answers GET only", () => {
  const src = read("app/api/admin/retention/route.ts");
  assert.match(src, /export async function GET\(/);
  assert.doesNotMatch(src, /export\s+(async\s+)?function\s+(POST|PUT|PATCH|DELETE)\b/);
  assert.match(src, /checkAdminKey\(req\)/);
});

test("no timed trigger runs retention, and the Drive script has no folder-removal action", () => {
  assert.doesNotMatch(read("custom-worker.js"), /retention/i);
  assert.doesNotMatch(read("wrangler.jsonc"), /retention/i);
  assert.equal(existsSync(join(root, "app/api/cron/retention")), false);
  assert.doesNotMatch(read("scripts/drive-bridge.gs"), /trashClientFolder/);
});
