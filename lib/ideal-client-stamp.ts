/**
 * The ideal-client verdict, kept on HER Leads row so the coach sees it.
 *
 * Why (owner, 2-Dec-2026): an ideal client (lib/ideal-client: she can invest,
 * starts now, lives in a metro, and decides or brings the person who does) is
 * the booking worth a call within minutes, not whenever the day allows. The
 * webhook already decides it for Meta (QualifiedSchedule); this records the
 * same verdict where the dashboard can read it:
 *
 *   "Ideal Client"     Y
 *   "Ideal Client At"  ISO time the verdict was made
 *
 * Only a YES is written. A booking that is not ideal leaves both cells as
 * they were, so an earlier booking's Y is never wiped by a later reschedule.
 *
 * Both headers are placed one cell at a time after the last column in use
 * (lib/leads-header columnPlacer). Row 1 is never rewritten as a whole.
 *
 * No IO of its own beyond the Sheets client it is handed, so the tests drive
 * it with a fake. lib/ideal-client-stamp-sheet.ts binds the real client.
 */
import { columnPlacer, readHeaderRow } from "./leads-header.ts";
import { colLetter, type SheetsClient } from "./lead-sheet.ts";

export { IDEAL_FRESH_HOURS, isFreshIdeal } from "./ideal-client-fresh.ts";

export const IDEAL_CLIENT_HEADER = "Ideal Client";
export const IDEAL_CLIENT_AT_HEADER = "Ideal Client At";
export const IDEAL_YES = "Y";

export type StampOutcome = "stamped" | "no_row" | "no_column" | "failed";

/**
 * The row to stamp: her NEWEST matched row. Rows are 1-based sheet rows;
 * row 1 is the header and never a woman's row.
 */
export function idealStampRow(rows: readonly number[] | undefined): number | null {
  const valid = (rows ?? []).filter((r) => Number.isInteger(r) && r >= 2);
  return valid.length ? Math.max(...valid) : null;
}

/** The two cell writes, as one batchUpdate's data. */
export function idealStampData(
  sheetName: string,
  row: number,
  idealCol: number,
  atCol: number,
  atIso: string,
): { range: string; values: string[][] }[] {
  return [
    { range: `${sheetName}!${colLetter(idealCol)}${row}`, values: [[IDEAL_YES]] },
    { range: `${sheetName}!${colLetter(atCol)}${row}`, values: [[atIso]] },
  ];
}

/**
 * Writes the verdict on her newest row. Never throws: it runs in the
 * webhook's after(), after Schedule and QualifiedSchedule have gone, and a
 * sheet problem must cost only the badge.
 */
export async function stampIdealClient(
  deps: { sheets: SheetsClient; spreadsheetId: string; sheetName: string },
  rows: readonly number[] | undefined,
  atIso: string,
): Promise<StampOutcome> {
  const row = idealStampRow(rows);
  if (row === null) return "no_row";
  try {
    const { sheets, spreadsheetId, sheetName } = deps;
    const header = await readHeaderRow(sheets, spreadsheetId, sheetName);
    const place = columnPlacer({ sheets, spreadsheetId, sheetName, header });
    const idealCol = await place(IDEAL_CLIENT_HEADER);
    const atCol = await place(IDEAL_CLIENT_AT_HEADER);
    if (idealCol < 0 || atCol < 0) return "no_column";
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: { valueInputOption: "RAW", data: idealStampData(sheetName, row, idealCol, atCol, atIso) },
    });
    return "stamped";
  } catch (err) {
    console.error("[ideal-client] stamp failed (swallowed):", err instanceof Error ? err.message : String(err));
    return "failed";
  }
}

// ── Reading it back (Today) ─────────────────────────────────────────────────

/** Every row marked ideal: who she is and when the verdict was made. */
export function idealRowsOf(
  rows: readonly (readonly string[] | undefined)[],
  cols: { ideal: number; at: number; phone: number; email: number },
): { phone: string; email: string; at: string }[] {
  if (cols.ideal < 0) return [];
  const cell = (r: readonly string[] | undefined, i: number) => (i >= 0 ? String(r?.[i] ?? "").trim() : "");
  const out: { phone: string; email: string; at: string }[] = [];
  for (const r of rows) {
    if (cell(r, cols.ideal).toUpperCase() !== IDEAL_YES) continue;
    out.push({ phone: cell(r, cols.phone), email: cell(r, cols.email), at: cell(r, cols.at) });
  }
  return out;
}

/** The newer of two ISO times; a blank or unreadable one loses. */
export function laterIso(a: string | undefined, b: string): string {
  const ta = Date.parse(a ?? "");
  const tb = Date.parse(b);
  if (!Number.isFinite(tb)) return a ?? b;
  if (!Number.isFinite(ta)) return b;
  return tb > ta ? b : (a as string);
}
