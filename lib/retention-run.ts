/**
 * lib/retention-run.ts — SERVER ONLY. Reads what lib/retention needs and
 * returns the report-only result for the admin screen (WA-06).
 *
 * READ ONLY, BY CONSTRUCTION
 * Every call this file makes is a read: Sheets `values.get` and
 * `values.batchGet`, one Cal.com list, and one D1 `SELECT`. It never calls the
 * Drive bridge. lib/retention-run.test.ts runs it against a sheet, a database
 * and a `fetch` that fail the test on anything else.
 *
 * WHAT IT READS, AND WHAT IT LEAVES ALONE
 *   Messages   columns A and B only: when, and which number. Never the text,
 *              the name or the media columns.
 *   Leads      row 1, then the few columns that say who she is and whether
 *              money moved (by header name, as lib/metrics-source), plus the
 *              pinned Timestamp column. Never the quiz answers.
 *   Cal.com    every booking (lib/cal-bookings fetchAllBookings).
 *   D1         drive_files, grouped to one line per hashed number: the newest
 *              saved report's time. Never a file name or a link.
 *
 * FAIL CLOSED
 * If the Messages tab, the Leads sheet or Cal.com cannot be read in full,
 * there is no list at all: a keep rule that could not be checked must not
 * look like "not kept". The Leads read counts as full only when row 1 comes
 * back at least as wide as the tab is known to be (lib/header-cells
 * LEADS_MIN_WIDTH) and holds the Phone and Paid Amount headers. If only D1
 * cannot be read, the message rows are still reported and the folders are
 * shown as not checked.
 *
 * Narrow reads on purpose: a whole-grid read of the Leads sheet takes seconds
 * on the worker and is what trips the 10 ms CPU limit.
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { hashKey } from "./journey-store.ts";
import { LEADS_MIN_WIDTH } from "./header-cells.ts";
import { headerIndex } from "./leads-columns.ts";
import { readHeaderRow } from "./leads-header.ts";
import { PIN, SHEET_NAME as LEADS_SHEET, colLetter, type SheetsClient } from "./lead-sheet.ts";
import {
  DEFAULT_RETENTION_RULES, decideRetention, phonesToMatch, planFromDecision, retentionReport,
  type RetentionBooking, type RetentionDriveFolder, type RetentionLead, type RetentionMessage,
  type RetentionReport, type RetentionRules,
} from "./retention.ts";

/** The tab lib/wa-messages writes. Named here so this file loads nothing that can write to it. */
export const MESSAGES_TAB = "Messages";
/** Timestamp and Phone, from row 2 down. Column C onwards is never asked for. */
export const MESSAGES_RANGE = `${MESSAGES_TAB}!A2:B`;

/** A header row without these was not read properly, so nothing is listed. */
export const REQUIRED_LEAD_HEADERS = ["Phone", "Paid Amount"] as const;
/**
 * Read when the sheet has them. The three sale columns are added to the sheet
 * by the first sale that is marked (lib/leads-mark), so a sheet without one
 * has no row with that value: the same reading lib/metrics-source makes.
 */
export const OPTIONAL_LEAD_HEADERS = ["Name", "Email", "Closed ₹", "Programme Value", "Programme Collected"] as const;

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const num = (v: string | undefined): number | null => {
  const cleaned = String(v ?? "").replace(/[^\d.]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
};

/** Where and when every message is, and whose. Sheet row = position + 2. */
export async function readMessageIndex(sheets: SheetsClient, spreadsheetId: string): Promise<RetentionMessage[]> {
  const res = await sheets.spreadsheets.values.get({ spreadsheetId, range: MESSAGES_RANGE });
  const rows = (res.data.values as unknown[][] | undefined) ?? [];
  const out: RetentionMessage[] = [];
  rows.forEach((r, i) => {
    const phone = String(r?.[1] ?? "").replace(/\D/g, "");
    // A row with no number belongs to nobody the plan could name. lib/wa-messages skips it too.
    if (!phone) return;
    out.push({ row: i + 2, phone, at: String(r?.[0] ?? "").trim() });
  });
  return out;
}

/** Thrown when the Leads sheet did not come back whole enough to say who is a client. */
export class LeadsIncomplete extends Error {}

/** Every lead row, reduced to identity, its date and the money columns. */
export async function readLeadFacts(
  sheets: SheetsClient,
  spreadsheetId: string,
  minWidth: number = LEADS_MIN_WIDTH,
): Promise<RetentionLead[]> {
  const header = await readHeaderRow(sheets, spreadsheetId, LEADS_SHEET);
  // A narrower read is a bad read, not a narrower sheet (lib/header-cells).
  if (header.length < minWidth) throw new LeadsIncomplete(`Leads header read ${header.length} columns wide, under ${minWidth}`);
  const at = (title: string) => headerIndex(header, title);
  const missing = REQUIRED_LEAD_HEADERS.filter((t) => at(t) < 0);
  if (missing.length) throw new LeadsIncomplete(`Leads header has no ${missing.join(", ")}`);

  const titles = [...REQUIRED_LEAD_HEADERS, ...OPTIONAL_LEAD_HEADERS].filter((t) => at(t) >= 0);
  // Timestamp is pinned to its column: it is read by position, as every other reader does.
  const cols = [...new Set([PIN.timestamp, ...titles.map(at)])];
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: cols.map((c) => `${LEADS_SHEET}!${colLetter(c)}:${colLetter(c)}`),
    majorDimension: "COLUMNS",
  });
  const ranges = res.data.valueRanges ?? [];
  if (ranges.length !== cols.length) throw new LeadsIncomplete("Leads columns came back short");
  const column = new Map<number, string[]>();
  cols.forEach((c, k) => column.set(c, ((ranges[k]?.values?.[0] ?? []) as unknown[]).map((v) => String(v ?? ""))));

  const cell = (title: string, r: number) => (at(title) >= 0 ? (column.get(at(title))?.[r] ?? "").trim() : "");
  const height = Math.max(0, ...[...column.values()].map((c) => c.length));
  const out: RetentionLead[] = [];
  // Row 0 of each column is its header.
  for (let r = 1; r < height; r++) {
    // A number cell can read back as "919999900001.0" (lib/report-save sheetPhone10 strips it the same way).
    const phone = cell("Phone", r).replace(/\.0$/, "");
    const email = cell("Email", r);
    if (!phone && !email) continue;
    out.push({
      phone,
      email,
      name: cell("Name", r),
      createdAt: (column.get(PIN.timestamp)?.[r] ?? "").trim(),
      paidAmount: num(cell("Paid Amount", r)),
      closedAmt: num(cell("Closed ₹", r)),
      programmeValue: num(cell("Programme Value", r)),
      programmeCollected: num(cell("Programme Collected", r)),
    });
  }
  return out;
}

/** One line per number that has a saved report. The statement text is pinned by a test. */
export const DRIVE_FOLDERS_SQL =
  "SELECT phone_key, MAX(saved_at) AS newest_at FROM drive_files WHERE url <> '' GROUP BY phone_key";

export async function readDriveFolders(db: D1Database): Promise<RetentionDriveFolder[]> {
  const res = await db.prepare(DRIVE_FOLDERS_SQL).all<{ phone_key: string; newest_at: number | null }>();
  return (res.results ?? [])
    .filter((r) => r.phone_key)
    .map((r) => ({ phoneKey: String(r.phone_key), newestAt: r.newest_at === null ? NaN : Number(r.newest_at) }));
}

export type RetentionDeps = {
  sheets: () => Promise<{ sheets: SheetsClient; spreadsheetId: string }>;
  /** Every booking. Must throw when the list is incomplete. */
  bookings: () => Promise<RetentionBooking[]>;
  /** D1, or null off Cloudflare. */
  db: () => Promise<D1Database | null>;
  hash: (key: string) => Promise<string>;
  now: () => number;
  rules: RetentionRules;
};

const DEFAULT_DEPS: RetentionDeps = {
  // Imported lazily: the admin Sheets client and the Cal.com reader use the
  // app's path aliases, which the unit tests never need.
  sheets: async () => {
    const { getSheetsClient } = await import("@/app/api/admin/_lib");
    const { sheets, sheetId } = await getSheetsClient();
    return { sheets, spreadsheetId: sheetId };
  },
  bookings: async () => {
    const { fetchAllBookings } = await import("@/lib/cal-bookings");
    const res = await fetchAllBookings();
    if (res.error) throw new Error("Cal.com bookings not read in full");
    return res.bookings.map((b) => ({
      phone: b.phone, email: b.email, name: b.name, startAt: b.startIso, createdAt: b.createdAt, cancelled: b.cancelled,
    }));
  },
  db: getLedgerDb,
  hash: hashKey,
  now: () => Date.now(),
  rules: DEFAULT_RETENTION_RULES,
};

export type RetentionRunFailure = "messages_unreadable" | "leads_unreadable" | "bookings_unreadable";

export const FAILURE_HINT: Record<RetentionRunFailure, string> = {
  messages_unreadable: "The Messages tab could not be read, so nothing is listed. Try again in a minute.",
  leads_unreadable: "The Leads sheet could not be read in full, so nobody can be told from a client and nothing is listed.",
  bookings_unreadable: "Cal.com could not be read, so booked calls cannot be checked and nothing is listed. Try again in a minute.",
};

export type RetentionRun =
  | { ok: true; report: RetentionReport; checkedAt: string }
  | { ok: false; reason: RetentionRunFailure; hint: string };

const fail = (reason: RetentionRunFailure): RetentionRun => ({ ok: false, reason, hint: FAILURE_HINT[reason] });

/**
 * The report-only run. Reads, decides, counts. Changes nothing anywhere.
 * Never throws: a source that cannot be read is a result that says so.
 */
export async function runRetentionReport(deps: Partial<RetentionDeps> = {}): Promise<RetentionRun> {
  const d: RetentionDeps = { ...DEFAULT_DEPS, ...deps };
  const now = d.now();

  // The cause goes to the worker log by its message only: no row, number or name is ever in it.
  const tried = async <T>(what: string, work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch (err) {
      console.error(`[retention] ${what} not read:`, errText(err).slice(0, 160));
      return null;
    }
  };

  const client = await tried("sheet client", d.sheets);
  if (!client) return fail("messages_unreadable");

  const [messages, leads, bookings, folders] = await Promise.all([
    tried("messages", () => readMessageIndex(client.sheets, client.spreadsheetId)),
    tried("leads", () => readLeadFacts(client.sheets, client.spreadsheetId)),
    tried("bookings", d.bookings),
    tried("drive folders", async () => {
      const db = await d.db();
      if (!db) throw new Error("no D1 binding on this host");
      return readDriveFolders(db);
    }),
  ]);
  if (!messages) return fail("messages_unreadable");
  if (!leads) return fail("leads_unreadable");
  if (!bookings) return fail("bookings_unreadable");

  const decision = decideRetention({ messages, leads, bookings, now, rules: d.rules });

  // Hash only when there is a folder to look up, and only the numbers that could be planned.
  const phoneKeys = new Map<string, string>();
  let driveFolders = folders;
  if (driveFolders?.length) {
    const phones = phonesToMatch(decision);
    const keys = await tried("phone keys", () => Promise.all(phones.map((p) => d.hash(`p:${p}`))));
    if (keys) phones.forEach((p, i) => phoneKeys.set(p, keys[i]));
    // Without the keys no folder can be matched to a woman: say "not checked", never "none".
    else driveFolders = null;
  }

  const plan = planFromDecision({ decision, driveFolders: driveFolders ?? [], phoneKeys, now, rules: d.rules });
  return {
    ok: true,
    report: retentionReport(plan, { foldersRead: driveFolders !== null, rules: d.rules }),
    checkedAt: new Date(now).toISOString(),
  };
}
