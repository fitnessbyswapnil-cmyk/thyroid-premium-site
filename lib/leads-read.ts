/**
 * lib/leads-read.ts — SERVER-ONLY. The one read of the whole Leads tab.
 *
 * `Leads!A1:DZ`, once: the tab is about 93 columns wide and DZ (130) leaves
 * room to grow. Every column is then found by its title (lib/leads-table.ts),
 * rightmost first, which is what the writers use. A title that heads two
 * columns is reported with console.error on every read, so it is seen in the
 * logs and fixed in the sheet, not worked around in code. So is a required
 * title (LEADS_REQUIRED_TITLES) that row 1 does not have: its cells read as
 * blank, and the log says which title that is.
 */
import { headerProblems, leadsTable, type LeadsTable } from "./leads-table.ts";
import type { SheetsClient } from "./lead-sheet.ts";

/** The range every whole-tab read uses. */
export function leadsReadRange(sheetName: string): string {
  return `${sheetName}!A1:DZ`;
}

export async function readLeads(opts: {
  sheets: SheetsClient;
  spreadsheetId: string;
  sheetName: string;
}): Promise<LeadsTable> {
  const { sheets, spreadsheetId, sheetName } = opts;
  const res = await sheets.spreadsheets.values.get({ spreadsheetId, range: leadsReadRange(sheetName) });
  const table = leadsTable((res.data.values ?? []) as unknown[][]);
  for (const title of table.duplicated) {
    console.error(`[leads-read] the title "${title}" heads more than one column of ${sheetName}; the rightmost is read`);
  }
  for (const title of headerProblems(table.header).missing) {
    console.error(`[leads-read] row 1 of ${sheetName} has no "${title}" column; it reads as blank`);
  }
  return table;
}
