/**
 * lib/leads-columns.ts — SERVER-ONLY. Reads named columns of the Leads tab,
 * however wide it has grown.
 *
 * A bounded read such as `Leads!A1:BC` silently loses every column past its
 * edge, and the tab only ever grows to the right (97 columns, A..CS, on
 * 28-Nov-2026, with Thyroid Score and Blockers next). The CRM timeline read
 * A1:BC and then looked up "Paid At", which is BH: the lookup returned -1, so
 * every payment in her story had no time and sank to the bottom.
 *
 * Here row 1 is read whole, and then only the columns asked for, by their
 * real letters (majorDimension COLUMNS), the same pattern as
 * lib/booking-lead-score-sheet.ts. Complete, and much lighter than the whole
 * grid on a worker with a 10 ms CPU budget.
 */
import { readHeaderRow } from "./leads-header.ts";
import { colLetter, type SheetsClient } from "./lead-sheet.ts";
import { columnOf } from "./leads-table.ts";

/**
 * Rightmost column whose header is `title`, ignoring case and spaces at the
 * ends. -1 when none is. The rule itself is lib/leads-table.ts columnOf, a
 * file with no imports, so pure and client-safe modules share the same one.
 */
export function headerIndex(header: readonly unknown[], title: string): number {
  return columnOf(header, title);
}

export type LeadsColumnsRead = {
  /** Each requested name → its 0-based column, or -1 when the sheet has no such header. */
  index: Record<string, number>;
  /**
   * One sparse row per data row, sheet row 2 first. Only the requested columns
   * are filled, each at its real index, so `row[index[name]]` reads as it would
   * on a full row.
   */
  rows: string[][];
};

export async function readLeadsColumns(opts: {
  sheets: SheetsClient;
  spreadsheetId: string;
  sheetName: string;
  names: string[];
}): Promise<LeadsColumnsRead> {
  const { sheets, spreadsheetId, sheetName, names } = opts;
  const header = await readHeaderRow(sheets, spreadsheetId, sheetName);
  const index: Record<string, number> = {};
  for (const n of names) index[n] = headerIndex(header, n);

  const cols = [...new Set(Object.values(index).filter((i) => i >= 0))];
  if (cols.length === 0) return { index, rows: [] };

  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: cols.map((c) => `${sheetName}!${colLetter(c)}:${colLetter(c)}`),
    majorDimension: "COLUMNS",
  });
  const columns = (res.data.valueRanges ?? []).map((r) =>
    ((r.values?.[0] ?? []) as unknown[]).map((v) => String(v ?? "")));
  // Row 0 of each column is its header; the data starts at sheet row 2.
  const height = Math.max(0, ...columns.map((c) => c.length - 1));
  const rows: string[][] = [];
  for (let r = 1; r <= height; r++) {
    const row: string[] = [];
    cols.forEach((c, k) => { row[c] = columns[k]?.[r] ?? ""; });
    rows.push(row);
  }
  return { index, rows };
}
