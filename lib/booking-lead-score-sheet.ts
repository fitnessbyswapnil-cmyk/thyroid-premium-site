/**
 * SERVER ONLY. The Leads-sheet read behind lib/booking-lead-score.
 *
 * Used by app/api/cal-webhook to decide whether a booking is an ideal client
 * (lib/ideal-client), for the desk badge and the owner's alert.
 *
 * Reads only the columns it needs: lead id, phone and email to find her, and
 * her budget, timing, city, decision and partner answers, located by header
 * name in the WHOLE header row (Leads!1:1, never a fixed A1:BZ). Whole-sheet
 * reads take 3-9 s on the worker and this runs on every booking.
 *
 * Throws on a Sheets failure; the caller writes no badge and sends no alert then.
 */
import { getSheetsClient } from "@/app/api/admin/_lib";
import { PLACEHOLDER_EMAIL } from "@/lib/server-tracking";
import { MATCH_COLUMNS, SHEET_NAME, colLetter } from "@/lib/lead-sheet";
import { answerColumns, findBookingAnswers, type AnswersMatch, type Booker } from "./booking-lead-score.ts";

export async function lookupSheetAnswers(who: Booker): Promise<AnswersMatch | null> {
  const { sheets, sheetId } = await getSheetsClient();
  const hdr = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `${SHEET_NAME}!1:1` });
  const header = ((hdr.data.values?.[0] as string[]) ?? []).map((h) => String(h ?? ""));
  const answers = answerColumns(header);
  const cols = { ...MATCH_COLUMNS, answers };
  const order = [cols.leadId, cols.phone, cols.email, ...Object.values(answers).filter((c) => c >= 0)];
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: sheetId,
    ranges: order.map((c) => `${SHEET_NAME}!${colLetter(c)}:${colLetter(c)}`),
    majorDimension: "COLUMNS",
  });
  const columns = (res.data.valueRanges ?? []).map((r) => ((r.values?.[0] as string[]) ?? []).map((v) => String(v ?? "")));
  const height = Math.max(0, ...columns.map((c) => c.length));
  // Sparse rows holding only these columns, at their real indexes, so the
  // pure lookup reads them exactly as it would a full row.
  const all: string[][] = [];
  for (let r = 0; r < height; r++) {
    const row: string[] = [];
    order.forEach((c, k) => { row[c] = columns[k]?.[r] ?? ""; });
    all.push(row);
  }
  return findBookingAnswers(all, who, cols, PLACEHOLDER_EMAIL);
}
