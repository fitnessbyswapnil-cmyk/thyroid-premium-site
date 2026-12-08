/**
 * lib/leads-table.ts — PURE, no imports. The one way to find a column of the
 * Leads tab: by its title in row 1 (SEC-05).
 *
 * The rule, the same one the writers use (lib/leads-columns headerIndex,
 * lib/leads-mark): titles are compared ignoring case and spaces at the ends,
 * and when a title appears twice the RIGHTMOST column is the one. Nothing here
 * knows a column's position.
 *
 * leadsTable turns a grid read from A1 (row 1 first) into a header, the data
 * rows with their sheet row numbers, and a lookup by title. The server-side
 * read that feeds it is lib/leads-read.ts readLeads.
 */

/** How a title is compared: case and outer spaces do not count. */
export function titleKey(title: unknown): string {
  return String(title ?? "").trim().toLowerCase();
}

/** Rightmost column whose title is `title`. -1 when row 1 has none. */
export function columnOf(header: readonly unknown[], title: string): number {
  const want = titleKey(title);
  if (!want) return -1;
  for (let i = header.length - 1; i >= 0; i--) if (titleKey(header[i]) === want) return i;
  return -1;
}

// ── Row 1 health ────────────────────────────────────────────────────────────

/** Titles the readers and writers of the Leads tab cannot work without. */
export const LEADS_REQUIRED_TITLES = [
  "Timestamp", "Lead ID", "Name", "Phone", "Email", "Status", "Booking Status", "Session Date",
] as const;

export type HeaderProblems = {
  /** Titles that head more than one column, each once, as first written in row 1. */
  duplicated: string[];
  /** Required titles row 1 does not have. */
  missing: string[];
};

/** PURE. What is wrong with row 1: a title on two columns, or a required title on none. */
export function headerProblems(header: readonly unknown[], required: readonly string[] = LEADS_REQUIRED_TITLES): HeaderProblems {
  const seen = new Map<string, { title: string; count: number }>();
  for (const h of header) {
    const key = titleKey(h);
    if (!key) continue;
    const had = seen.get(key);
    if (had) had.count++;
    else seen.set(key, { title: String(h ?? "").trim(), count: 1 });
  }
  const duplicated = [...seen.values()].filter((s) => s.count > 1).map((s) => s.title);
  const missing = required.filter((t) => !seen.has(titleKey(t)));
  return { duplicated, missing };
}

/** The line for the nightly owner message: "Sheet headers: OK", or the first title that needs him. */
export function sheetHeadersLine(p: HeaderProblems): string {
  if (p.duplicated.length > 0) return `Sheet headers: "${p.duplicated[0]}" appears twice`;
  if (p.missing.length > 0) return `Sheet headers: "${p.missing[0]}" is missing`;
  return "Sheet headers: OK";
}

// ── The table ───────────────────────────────────────────────────────────────

/** One data row: where it sits in the sheet, and its cells as read. */
export type LeadsRow = { row: number; cells: readonly unknown[] };

export type LeadsTable = {
  /** Row 1, trimmed. */
  header: string[];
  /** Rows 2 and down, in sheet order, each with its 1-based sheet row number. */
  rows: LeadsRow[];
  /** Titles that head more than one column. The rightmost of each is the one read. */
  duplicated: string[];
  /** The column of a title, or -1. Looked up once per title, then remembered. */
  col: (title: string) => number;
  /** The trimmed cell of a row under a title. "" when the sheet has no such column. */
  get: (row: LeadsRow, title: string) => string;
};

/** PURE. `values` is the tab read from A1, row 1 first. */
export function leadsTable(values: readonly (readonly unknown[] | undefined)[] | null | undefined): LeadsTable {
  const grid = values ?? [];
  const header = (grid[0] ?? []).map((h) => String(h ?? "").trim());
  const rows: LeadsRow[] = [];
  for (let i = 1; i < grid.length; i++) rows.push({ row: i + 1, cells: grid[i] ?? [] });
  const known = new Map<string, number>();
  const col = (title: string): number => {
    const had = known.get(title);
    if (had !== undefined) return had;
    const at = columnOf(header, title);
    known.set(title, at);
    return at;
  };
  return {
    header,
    rows,
    duplicated: headerProblems(header, []).duplicated,
    col,
    get: (r, title) => cellAt(r.cells, col(title)),
  };
}

/** The trimmed cell at a column index. "" for -1 or a cell the row does not reach. */
export function cellAt(cells: readonly unknown[], index: number): string {
  return index >= 0 ? String(cells[index] ?? "").trim() : "";
}
