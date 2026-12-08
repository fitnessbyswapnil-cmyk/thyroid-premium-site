/**
 * lib/click-ids.ts — SERVER-ONLY. Her Meta click id and browser id in the
 * Leads sheet: written once when she submits the quiz, read back when a call
 * is marked held or a sale is recorded (TRK-06).
 *
 * WHY. CallHeld and the programme Purchase happen days after her visit, on a
 * phone call, with no browser in reach. What ties them to the ad she clicked
 * is the pair of values her browser held on the day: the `_fbc` cookie (the
 * click) and the `_fbp` cookie (the browser). The sheet kept only the bare
 * click id, and the D1 booking hint keeps the cookies for 7 days only
 * (lib/booking-hints). Two columns, "FBC" and "FBP", keep them with her row.
 *
 * THE COLUMNS ARE THE OWNER'S TO ADD. Nothing here creates a header. Each is
 * found BY NAME in row 1 (never a fixed position), and a sheet that has no
 * such column behaves exactly as it did before this file existed: nothing is
 * written, nothing is read, every event goes out as it always did.
 *
 * FIRST WRITE ONLY. A cell that already holds a value is never replaced: a
 * resubmit, a resume link or a retried request must not swap the click she
 * arrived with for a later one.
 *
 * ONLY META'S OWN COOKIE FORMAT. Every value passes cleanFbc / cleanFbp
 * (lib/booking-hints) on the way in AND on the way out, so a mangled or
 * hand-edited cell can never reach Meta from here. These are identifiers, not
 * health data; they still never go into a URL or a log line. Logs name which
 * signals were found (describeSignals), never their values.
 */
import { cleanFbc, cleanFbp } from "./booking-hints.ts";
import { headerIndex } from "./leads-columns.ts";
import { readHeaderRow } from "./leads-header.ts";
import { mergeLeadRows } from "./lead-row-merge.ts";
import { MATCH_COLUMNS, colLetter, type SheetsClient } from "./lead-sheet.ts";
import { PLACEHOLDER_EMAIL } from "./owner-filter.ts";

/** Exact header text. Matched ignoring case and spaces at the ends, rightmost first. */
export const FBC_HEADER = "FBC";
export const FBP_HEADER = "FBP";
/** Already on the sheet since the first version: her first-party visitor id. */
export const VISITOR_ID_HEADER = "Visitor ID";

const MAX_EXTERNAL_ID_LENGTH = 128;

// ── Writing (the quiz submission) ────────────────────────────────────────────

export type ClickIdCell = { index: number; value: string };

function firstClean(
  candidates: readonly (string | null | undefined)[],
  clean: (v: string | null | undefined) => string | null,
): string | null {
  for (const c of candidates) {
    const v = clean(c);
    if (v) return v;
  }
  return null;
}

/**
 * PURE. The "FBC" and "FBP" cells for one submission: each candidate in order
 * (the value her page sent, then the cookie on the request), the first that is
 * a real Meta cookie value. No column, or no value: no cell.
 */
export function clickIdCells(
  header: readonly unknown[],
  got: { fbc: readonly (string | null | undefined)[]; fbp: readonly (string | null | undefined)[] },
): ClickIdCell[] {
  const out: ClickIdCell[] = [];
  const fbcAt = headerIndex(header, FBC_HEADER);
  const fbc = fbcAt >= 0 ? firstClean(got.fbc, cleanFbc) : null;
  if (fbc) out.push({ index: fbcAt, value: fbc });
  const fbpAt = headerIndex(header, FBP_HEADER);
  const fbp = fbpAt >= 0 ? firstClean(got.fbp, cleanFbp) : null;
  if (fbp) out.push({ index: fbpAt, value: fbp });
  return out;
}

/** One submission's two values, as decided when she submitted. A missing key means none. */
export type ClickIdPair = { fbc?: string; fbp?: string };

/**
 * PURE. The choice clickIdCells makes, made without a sheet: of each list, the
 * first candidate that is a real Meta cookie value. /api/quiz-lead calls this
 * once when she submits, and the pair it returns is what her row is written
 * from, at that moment or later (lib/quiz-lead-row.ts). Reads no clock and
 * builds nothing: a value comes back exactly as it was handed in, or not at all.
 */
export function pickClickIds(got: {
  fbc: readonly (string | null | undefined)[];
  fbp: readonly (string | null | undefined)[];
}): ClickIdPair {
  const out: ClickIdPair = {};
  const fbc = firstClean(got.fbc, cleanFbc);
  if (fbc) out.fbc = fbc;
  const fbp = firstClean(got.fbp, cleanFbp);
  if (fbp) out.fbp = fbp;
  return out;
}

/**
 * PURE, in place. On a row that already exists, a filled "FBC" or "FBP" cell
 * wins over whatever this submission carried. `merged` is the row about to be
 * written back, `existing` the row as it was read.
 */
export function keepFirstClickIds(merged: string[], existing: readonly string[], cells: readonly ClickIdCell[]): void {
  for (const c of cells) {
    const had = String(existing[c.index] ?? "").trim();
    if (had) merged[c.index] = existing[c.index];
  }
}

// ── Reading (CallHeld, the programme Purchase) ───────────────────────────────

/** What a later event may carry about her. Every field absent when the row has nothing usable. */
export type LeadSignals = { fbc?: string; fbp?: string; externalId?: string };

/** Where the three cells sit. -1: the sheet has no such header. */
export type SignalCols = { fbc: number; fbp: number; visitorId: number };

export function signalColumns(header: readonly unknown[]): SignalCols {
  return {
    fbc: headerIndex(header, FBC_HEADER),
    fbp: headerIndex(header, FBP_HEADER),
    visitorId: headerIndex(header, VISITOR_ID_HEADER),
  };
}

const cellAt = (cells: readonly (string | undefined)[], i: number) => (i >= 0 ? String(cells[i] ?? "").trim() : "");

/** PURE. Her signals from one row's cells, cleaned. An unusable cell is simply left out. */
export function signalsFromCells(cells: readonly (string | undefined)[], cols: SignalCols): LeadSignals {
  const out: LeadSignals = {};
  const fbc = cleanFbc(cellAt(cells, cols.fbc));
  if (fbc) out.fbc = fbc;
  const fbp = cleanFbp(cellAt(cells, cols.fbp));
  if (fbp) out.fbp = fbp;
  const visitor = cellAt(cells, cols.visitorId);
  if (visitor && visitor.length <= MAX_EXTERNAL_ID_LENGTH) out.externalId = visitor;
  return out;
}

/** For logs: which signals, never their values. */
export function describeSignals(s: LeadSignals | null | undefined): string {
  if (!s) return "none";
  return [s.fbc ? "fbc" : "", s.fbp ? "fbp" : "", s.externalId ? "external_id" : ""].filter(Boolean).join("+") || "none";
}

export type LeadKey = { leadId?: string; phone?: string; email?: string };

const last10 = (s: string | undefined) => String(s ?? "").replace(/\.0+$/, "").replace(/\D/g, "").slice(-10);
const lower = (s: string | undefined) => String(s ?? "").trim().toLowerCase();

/**
 * PURE. Her signals from the sheet's rows (header at index 0; sparse rows are
 * fine). Strictest key first, the same order lib/booking-lead-score uses: a
 * lead id is exact and is the only key used when there is one; then her phone
 * (last ten digits); then her email, never the shared placeholder address.
 * Several rows for one woman are merged newest non-empty per column. Null when
 * no row is hers, or hers hold none of the three.
 */
export function findLeadSignals(
  all: readonly (string[] | undefined)[],
  who: LeadKey,
  cols: SignalCols & { leadId: number; phone: number; email: number },
): LeadSignals | null {
  const some = (s: LeadSignals) => (s.fbc || s.fbp || s.externalId ? s : null);

  const leadId = String(who.leadId ?? "").trim();
  if (leadId) {
    const merged = mergeLeadRows(all as (string[] | undefined)[], leadId, cols.leadId);
    return merged ? some(signalsFromCells(merged.cells, cols)) : null;
  }

  const byKey = (hit: (row: string[]) => boolean): LeadSignals | null => {
    const cells: string[] = [];
    for (let i = 1; i < all.length; i++) {
      const row = all[i];
      if (!row || !hit(row)) continue;
      for (const c of [cols.fbc, cols.fbp, cols.visitorId]) {
        const v = cellAt(row, c);
        if (v) cells[c] = v;
      }
    }
    return some(signalsFromCells(cells, cols));
  };

  const phone = last10(who.phone);
  if (phone.length === 10) {
    const m = byKey((r) => last10(r[cols.phone]) === phone);
    if (m) return m;
  }
  const email = lower(who.email);
  if (email && email !== PLACEHOLDER_EMAIL) {
    const m = byKey((r) => lower(r[cols.email]) === email);
    if (m) return m;
  }
  return null;
}

/**
 * Her signals, read from the Leads tab: row 1 whole, then only the columns
 * needed (her lead id, phone and email to find her, and whichever of the three
 * signal columns exist), by their real letters. When the sheet has none of the
 * three columns, or `who` carries no usable key, nothing beyond row 1 is read.
 *
 * Throws on a Sheets failure; lib/call-held treats that as "no signals" and
 * sends the event as it always did.
 */
export async function readLeadSignals(opts: {
  sheets: SheetsClient;
  spreadsheetId: string;
  sheetName: string;
  who: LeadKey;
}): Promise<LeadSignals | null> {
  const { sheets, spreadsheetId, sheetName, who } = opts;
  const hasKey =
    !!String(who.leadId ?? "").trim() ||
    last10(who.phone).length === 10 ||
    (!!lower(who.email) && lower(who.email) !== PLACEHOLDER_EMAIL);
  if (!hasKey) return null;

  const header = await readHeaderRow(sheets, spreadsheetId, sheetName);
  const sig = signalColumns(header);
  const wanted = [sig.fbc, sig.fbp, sig.visitorId].filter((c) => c >= 0);
  if (wanted.length === 0) return null;

  const cols = { ...MATCH_COLUMNS, ...sig };
  const order = [...new Set([cols.leadId, cols.phone, cols.email, ...wanted])];
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: order.map((c) => `${sheetName}!${colLetter(c)}:${colLetter(c)}`),
    majorDimension: "COLUMNS",
  });
  const columns = (res.data.valueRanges ?? []).map((r) =>
    ((r.values?.[0] ?? []) as unknown[]).map((v) => String(v ?? "")));
  const height = Math.max(0, ...columns.map((c) => c.length));
  // Sparse rows holding only these columns, each at its real index, header at 0.
  const all: string[][] = [];
  for (let r = 0; r < height; r++) {
    const row: string[] = [];
    order.forEach((c, k) => { row[c] = columns[k]?.[r] ?? ""; });
    all.push(row);
  }
  return findLeadSignals(all, who, cols);
}
