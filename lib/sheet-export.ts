/**
 * lib/sheet-export.ts — the weekly copy of the Leads, Calls and Messages tabs
 * (SEC-05). Each tab is read once and written as one CSV file to a private R2
 * bucket, under a folder named for the day in India:
 *
 *   sheet-export/2026-12-14/leads.csv
 *   sheet-export/2026-12-14/calls.csv
 *   sheet-export/2026-12-14/messages.csv
 *
 * Eight weeks are kept. A dated folder eight weeks old or older is deleted
 * after a run in which every tab was written; a run with a failed tab deletes
 * nothing.
 *
 * The files hold the cells as text, exactly as the sheet shows them. Nothing
 * else is sent anywhere: no Meta, no WhatsApp, no third party. Logs and
 * responses carry file names and row counts only, never a cell.
 *
 * DEGRADES TO A NO-OP: only a worker with the R2 binding below has a bucket.
 * Without it (the binding not yet added, `next dev`, `node --test`)
 * getExportBucket() returns null and the route reads nothing.
 *
 * Everything but getExportBucket is pure or takes its clients as arguments,
 * so the tests run it against in-memory fakes.
 */
import type { SheetsClient } from "./lead-sheet.ts";

/** The R2 binding name the worker looks for (wrangler.jsonc `r2_buckets`). */
export const EXPORT_BUCKET_BINDING = "SHEET_EXPORTS";
/** Every file this job writes or deletes sits under this prefix. */
export const EXPORT_PREFIX = "sheet-export/";
export const EXPORT_KEEP_WEEKS = 8;

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 5.5 * 3_600_000;

// ── When ────────────────────────────────────────────────────────────────────

/** The calendar day in India, YYYY-MM-DD. */
export function exportDay(nowMs: number): string {
  return new Date(nowMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Monday in India. The daily 02:30 UTC trigger is 08:00 there. */
export function isExportDay(nowMs: number): boolean {
  return new Date(nowMs + IST_OFFSET_MS).getUTCDay() === 1;
}

// ── Where ───────────────────────────────────────────────────────────────────

/** `name` is the file's base name: "leads", "calls", "messages". */
export function exportKey(day: string, name: string): string {
  return `${EXPORT_PREFIX}${day}/${name}.csv`;
}

const KEY_SHAPE = /^sheet-export\/(\d{4}-\d{2}-\d{2})\/[a-z]+\.csv$/;

/** The day folder of a key this job wrote, or null for any other key. */
export function exportKeyDay(key: string): string | null {
  return KEY_SHAPE.exec(key)?.[1] ?? null;
}

/**
 * PURE. The keys to delete after today's run: this job's own files whose day
 * folder is EXPORT_KEEP_WEEKS weeks before `today` or older. A key of any
 * other shape is never returned, whatever its age.
 */
export function expiredKeys(keys: readonly string[], today: string): string[] {
  const todayMs = Date.parse(`${today}T00:00:00.000Z`);
  if (!Number.isFinite(todayMs)) return [];
  const cutoff = todayMs - EXPORT_KEEP_WEEKS * 7 * DAY_MS;
  return keys.filter((key) => {
    const day = exportKeyDay(key);
    if (!day) return false;
    const at = Date.parse(`${day}T00:00:00.000Z`);
    return Number.isFinite(at) && at <= cutoff;
  });
}

// ── What ────────────────────────────────────────────────────────────────────

const NEEDS_QUOTES = /[",\r\n]/;

/** One CSV field (RFC 4180): quoted only when it holds a comma, a quote or a line break. */
export function csvField(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return NEEDS_QUOTES.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** PURE. A grid of cells as CSV text: one line per row, CRLF between lines, the cell text unchanged. */
export function toCsv(values: readonly (readonly unknown[] | undefined)[]): string {
  const lines: string[] = [];
  for (const row of values) lines.push((row ?? []).map(csvField).join(","));
  return lines.length > 0 ? `${lines.join("\r\n")}\r\n` : "";
}

// ── The run ─────────────────────────────────────────────────────────────────

/** The part of an R2 bucket this job uses. */
export type ExportBucket = {
  put(key: string, value: string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  list(options: { prefix: string; cursor?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
  delete(keys: string[]): Promise<unknown>;
};

/** One tab to copy: the file's base name and the range that reads the whole tab. */
export type ExportTab = { name: string; range: string };

export type ExportResult = {
  ok: boolean;
  day: string;
  /** Files written this run, with how many rows each holds (row 1 included). */
  written: { key: string; rows: number }[];
  /** Base names of the tabs that could not be read or written. */
  failed: string[];
  /** How many older files were deleted. 0 whenever a tab failed. */
  deleted: number;
};

/** Listing stops after this many pages: 8 weeks of 3 files is one page. */
const MAX_LIST_PAGES = 5;

export async function runSheetExport(opts: {
  sheets: SheetsClient;
  spreadsheetId: string;
  bucket: ExportBucket;
  tabs: readonly ExportTab[];
  nowMs: number;
}): Promise<ExportResult> {
  const { sheets, spreadsheetId, bucket, tabs, nowMs } = opts;
  const day = exportDay(nowMs);
  const written: ExportResult["written"] = [];
  const failed: string[] = [];

  // One tab at a time, so only one tab's cells are held in memory.
  for (const tab of tabs) {
    try {
      const res = await sheets.spreadsheets.values.get({ spreadsheetId, range: tab.range });
      const values = (res.data.values ?? []) as unknown[][];
      const key = exportKey(day, tab.name);
      await bucket.put(key, toCsv(values), { httpMetadata: { contentType: "text/csv; charset=utf-8" } });
      written.push({ key, rows: values.length });
    } catch (err) {
      failed.push(tab.name);
      console.error(`[sheet-export] ${tab.name} not written:`, err instanceof Error ? err.message : String(err));
    }
  }

  let deleted = 0;
  if (failed.length === 0) {
    try {
      const keys: string[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_LIST_PAGES; page++) {
        const listed = await bucket.list({ prefix: EXPORT_PREFIX, cursor });
        for (const o of listed.objects) keys.push(o.key);
        if (!listed.truncated || !listed.cursor) break;
        cursor = listed.cursor;
      }
      const old = expiredKeys(keys, day);
      if (old.length > 0) {
        await bucket.delete(old);
        deleted = old.length;
      }
    } catch (err) {
      // The new copy is already stored. Older files wait for next week's run.
      console.error("[sheet-export] older files not cleared:", err instanceof Error ? err.message : String(err));
    }
  }

  console.log(`[sheet-export] ${day}: wrote ${written.length} of ${tabs.length}, deleted ${deleted}`);
  return { ok: failed.length === 0, day, written, failed, deleted };
}

// ── Binding ─────────────────────────────────────────────────────────────────

type CloudflareModule = typeof import("@opennextjs/cloudflare");
let cloudflareModule: Promise<CloudflareModule | null> | null = null;

/**
 * The R2 bucket for THIS request, or null anywhere it does not exist. Same
 * shape as lib/ledger getLedgerDb: the sync context, the package imported
 * lazily so tests never load it, and never a throw.
 */
export async function getExportBucket(): Promise<ExportBucket | null> {
  try {
    cloudflareModule ??= import("@opennextjs/cloudflare").catch(() => null);
    const mod = await cloudflareModule;
    if (!mod) return null;
    const env = mod.getCloudflareContext().env as unknown as Record<string, unknown>;
    const bucket = env?.[EXPORT_BUCKET_BINDING] as ExportBucket | undefined;
    return bucket && typeof bucket.put === "function" && typeof bucket.list === "function" ? bucket : null;
  } catch {
    return null;
  }
}
