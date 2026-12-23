/**
 * lib/quiz-lead-write.ts — SERVER-ONLY. How POST /api/quiz-lead puts a
 * submission on the Leads tab (SEC-05).
 *
 * Two rules:
 *
 *  1. RAW. Every value a visitor typed is stored as the text she typed. The
 *     ISO time, the scores and her phone are stored as text too, which every
 *     reader already parses (lib/quiz-lead-write.test.ts reads both the shape
 *     older rows hold and this one).
 *
 *  2. A resubmit writes CELLS, not the row. A second post for a lead who
 *     already has a row (the resume link, a retried request) sends one range
 *     per cell this submission sets, the way lib/booking-state.ts does. No
 *     other cell of her row is read or written, so a stamp another job put on
 *     the row a moment earlier stays as it is.
 *
 * The keep rules of a resubmit are the ones the route always had: a blank
 * incoming value never replaces what the row holds, and a cell named in
 * `keepIfFilled` (the welcome stamp) is left alone once the row has it. The one
 * exception is a cell the caller names in `clear`: it is emptied.
 */
import { colLetter, type SheetsClient } from "./lead-sheet.ts";

export type CellWrite = { range: string; values: string[][] };

/**
 * PURE. The single-cell writes of a resubmit: one per non-blank value, each
 * naming its own cell on `row`, in column order. `skip` holds the columns the
 * row already has and keeps.
 */
export function resubmitCellWrites(
  sheetName: string,
  row: number,
  cells: ReadonlyMap<number, string>,
  skip: ReadonlySet<number> = new Set(),
): CellWrite[] {
  return [...cells.entries()]
    .filter(([index, value]) => index >= 0 && value !== "" && !skip.has(index))
    .sort((a, b) => a[0] - b[0])
    .map(([index, value]) => ({ range: `${sheetName}!${colLetter(index)}${row}`, values: [[value]] }));
}

/** PURE. A new lead's row: each value at its column, "" between them. */
export function newLeadRow(cells: ReadonlyMap<number, string>): string[] {
  const width = cells.size ? Math.max(...cells.keys()) + 1 : 0;
  return Array.from({ length: width }, (_, i) => cells.get(i) ?? "");
}

/**
 * The sheet row holding `leadId` in the column at `leadIdColumn`, or 0. Row 1
 * is the header and is skipped. The FIRST match is taken: where older
 * duplicates exist, the oldest row is the one a payment would have matched.
 */
export async function findLeadRow(opts: {
  sheets: SheetsClient;
  spreadsheetId: string;
  sheetName: string;
  leadIdColumn: number;
  leadId: string;
}): Promise<number> {
  const { sheets, spreadsheetId, sheetName, leadIdColumn } = opts;
  const wanted = opts.leadId.trim();
  if (!wanted || leadIdColumn < 0) return 0;
  const letter = colLetter(leadIdColumn);
  const col = await sheets.spreadsheets.values.get({ spreadsheetId, range: `${sheetName}!${letter}:${letter}` });
  const ids = (col.data.values ?? []).map((r) => String(r?.[0] ?? "").trim());
  for (let i = 1; i < ids.length; i++) if (ids[i] === wanted) return i + 1;
  return 0;
}

export type QuizLeadWriteResult =
  | { action: "append" }
  | { action: "update"; row: number; written: number };

/**
 * Writes the submission. `targetRow` 0 appends one new row; otherwise only the
 * cells of `cells` are written on that row. Always RAW. Row 1 is refused.
 */
export async function writeQuizLead(opts: {
  sheets: SheetsClient;
  spreadsheetId: string;
  sheetName: string;
  /** 0-based column → value, as the route resolved them by header name. */
  cells: ReadonlyMap<number, string>;
  /** Her existing sheet row, or 0 when she has none. */
  targetRow: number;
  /** Columns a resubmit leaves alone when her row already holds a value there. */
  keepIfFilled?: readonly number[];
  /** Columns a resubmit empties, because the answer there no longer applies. */
  clear?: readonly number[];
}): Promise<QuizLeadWriteResult> {
  const { sheets, spreadsheetId, sheetName, cells, targetRow } = opts;

  if (!targetRow) {
    await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: `${sheetName}!A1`,
      valueInputOption: "RAW",
      requestBody: { values: [newLeadRow(cells)] },
    });
    return { action: "append" };
  }

  if (!Number.isInteger(targetRow) || targetRow < 2) throw new Error(`refusing to write row ${targetRow}: row 1 is the header`);

  // Only the cells the keep rule is about are read, each on its own.
  const guarded = (opts.keepIfFilled ?? []).filter((i) => i >= 0 && (cells.get(i) ?? "") !== "");
  const skip = new Set<number>();
  if (guarded.length > 0) {
    const got = await sheets.spreadsheets.values.batchGet({
      spreadsheetId,
      ranges: guarded.map((i) => `${sheetName}!${colLetter(i)}${targetRow}`),
    });
    guarded.forEach((i, k) => {
      if (String(got.data.valueRanges?.[k]?.values?.[0]?.[0] ?? "").trim() !== "") skip.add(i);
    });
  }

  const data = resubmitCellWrites(sheetName, targetRow, cells, skip);
  for (const i of opts.clear ?? []) {
    if (i >= 0 && !cells.get(i)) data.push({ range: `${sheetName}!${colLetter(i)}${targetRow}`, values: [[""]] });
  }
  if (data.length > 0) {
    await sheets.spreadsheets.values.batchUpdate({ spreadsheetId, requestBody: { valueInputOption: "RAW", data } });
  }
  return { action: "update", row: targetRow, written: data.length };
}
