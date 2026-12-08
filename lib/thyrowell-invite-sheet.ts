/**
 * lib/thyrowell-invite-sheet.ts — SERVER-ONLY. The Leads-sheet reads behind
 * "Send ThyroWell invite" (lib/thyrowell-invite.ts): who a row is, and which
 * row is hers.
 *
 * Reads only. Four columns are ever looked at (Lead ID, Name, Phone, Email),
 * each found BY HEADER NAME; the positions the funnel has always kept them at
 * are the fallback when a title is missing. Row 1 is read whole, however wide
 * the tab has grown, and never written.
 */
import { headerIndex } from "./leads-columns.ts";
import { MATCH_COLUMNS, PIN, SHEET_NAME, colLetter, headerRowRange, type SheetsClient } from "./lead-sheet.ts";
import type { RowIdentity } from "./thyrowell-invite.ts";

type Columns = { leadId: number; name: number; phone: number; email: number };

function columnsOf(header: readonly unknown[]): Columns {
  const at = (title: string, fallback: number) => {
    const i = headerIndex(header, title);
    return i >= 0 ? i : fallback;
  };
  return {
    leadId: at("Lead ID", MATCH_COLUMNS.leadId),
    name: at("Name", PIN.name),
    phone: at("Phone", MATCH_COLUMNS.phone),
    email: at("Email", PIN.email),
  };
}

const cell = (row: readonly unknown[], i: number) => String(row[i] ?? "").trim();
/** Sheets can hand a number back as "9999900001.0". */
const phoneDigits = (v: unknown) => String(v ?? "").trim().replace(/\.0$/, "").replace(/\D/g, "");

/** PURE. One row, read against row 1. */
export function identityFromRow(header: readonly unknown[], values: readonly unknown[]): RowIdentity {
  const c = columnsOf(header);
  return { leadId: cell(values, c.leadId), name: cell(values, c.name), phone: phoneDigits(values[c.phone]), email: cell(values, c.email) };
}

/**
 * Row 1 and the rows asked for, in ONE call. A row that is empty or past the
 * end of the sheet is left out of the answer. Throws when the sheet cannot be
 * read; the caller then sends nothing.
 */
export async function readInviteRows(sheets: SheetsClient, spreadsheetId: string, rows: number[]): Promise<Map<number, RowIdentity>> {
  const out = new Map<number, RowIdentity>();
  const wanted = [...new Set(rows)].filter((r) => Number.isInteger(r) && r >= 2);
  if (!wanted.length) return out;
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: [headerRowRange(SHEET_NAME), ...wanted.map((r) => `${SHEET_NAME}!${r}:${r}`)],
  });
  const ranges = res.data.valueRanges ?? [];
  const header = (ranges[0]?.values?.[0] ?? []) as unknown[];
  wanted.forEach((r, k) => {
    const values = (ranges[k + 1]?.values?.[0] ?? []) as unknown[];
    if (values.length) out.set(r, identityFromRow(header, values));
  });
  return out;
}

/** PURE. The newest row (last in the sheet) with this number AND a lead id. Index 0 of each column is its header. */
export function newestRowFor(phone10: string, cols: { leadIds: readonly unknown[]; phones: readonly unknown[] }): number | null {
  if (phone10.length !== 10) return null;
  for (let i = cols.phones.length - 1; i >= 1; i--) {
    if (phoneDigits(cols.phones[i]).slice(-10) === phone10 && cell(cols.leadIds, i)) return i + 1;
  }
  return null;
}

/**
 * Her row, by her number. Two calls: row 1, then the four columns by their
 * real letters. Null when no row with that number carries a lead id. Throws
 * when the sheet cannot be read.
 */
export async function findInviteRow(sheets: SheetsClient, spreadsheetId: string, phone10: string): Promise<({ row: number } & RowIdentity) | null> {
  const head = await sheets.spreadsheets.values.get({ spreadsheetId, range: headerRowRange(SHEET_NAME) });
  const c = columnsOf((head.data.values?.[0] ?? []) as unknown[]);
  const order = [c.leadId, c.name, c.phone, c.email];
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: order.map((i) => `${SHEET_NAME}!${colLetter(i)}:${colLetter(i)}`),
    majorDimension: "COLUMNS",
  });
  const [leadIds, names, phones, emails] = (res.data.valueRanges ?? []).map((r) => (r.values?.[0] ?? []) as unknown[]);
  const row = newestRowFor(phone10, { leadIds: leadIds ?? [], phones: phones ?? [] });
  if (!row) return null;
  const i = row - 1;
  return { row, leadId: cell(leadIds ?? [], i), name: cell(names ?? [], i), phone: phoneDigits((phones ?? [])[i]), email: cell(emails ?? [], i) };
}
