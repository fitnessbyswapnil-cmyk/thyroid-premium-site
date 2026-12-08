/**
 * lib/old-sale.ts — SERVER-ONLY. The "Record an old sale" form on Pipeline
 * (POST /api/admin/record-sale): a programme sale for a woman who may have no
 * Leads row at all. DATA-01.
 *
 * THIS FORM ALWAYS RECORDS ONLY. Whatever the date, nothing is sent to Meta,
 * no ledger row is written and no WhatsApp goes out. This module and its route
 * do not import the Meta sender at all (lib/old-sale.test.ts reads both
 * sources to keep it so), so there is no code path from this form to Meta.
 *
 * What it does, by her phone (last 10 digits):
 *   - a row of hers already holds a sale → refused, nothing written. An old
 *     sale is entered once; a second entry would only change the first.
 *   - she has a row and no sale → the sale is written on her FIRST row, in one
 *     write, with the record-only "Meta Sent" stamp (lib/record-only-sale
 *     planSaleWrite, the same plan /api/admin/mark uses for a ticked sale).
 *   - she has no row → ONE new row is appended: the sale date as its
 *     Timestamp, a lead id `manual_<epoch ms>`, her name, her phone, the sale
 *     cells and the stamp. Every cell is placed by header name. Booking
 *     Status, Welcome and Status stay empty, so no timed message reads her as
 *     someone to write to.
 *
 * Identity columns (Timestamp, Lead ID, Name, Phone) are looked up by name
 * first. Their fallback is lib/lead-sheet's positional contract (PIN,
 * MATCH_COLUMNS), which every reader of those four already relies on; an
 * identity header is never added to row 1 by this module.
 */
import { headerIndex } from "./leads-columns.ts";
import { CLOSED_HEADER, META_SENT_HEADER, openLeadsColumns, writeRowCells } from "./leads-mark.ts";
import { MATCH_COLUMNS, PIN, colLetter, type SheetsClient } from "./lead-sheet.ts";
import { parsePaidAt, planSaleWrite, saleTimeOf } from "./record-only-sale.ts";

export type OldSaleRefusal =
  | "phone_invalid"
  | "name_required"
  | "amount_invalid"
  | "paid_at_required"
  | "sale_already_recorded";

/** The HTTP status for each refusal. Nothing is written before any of them. */
export const OLD_SALE_REFUSAL_STATUS: Record<OldSaleRefusal, number> = {
  phone_invalid: 400,
  name_required: 400,
  amount_invalid: 400,
  paid_at_required: 400,
  sale_already_recorded: 409,
};

export type OldSaleInput = { phone: string; name: string; amount: number; paidAtMs: number };

const digits = (v: unknown) => String(v ?? "").replace(/\.0$/, "").replace(/\D/g, "");
/** The sheet returns numbers variously ("9876543210.0", "+91 98765 43210"): compare the last 10 digits. */
const last10 = (v: unknown) => digits(v).slice(-10);
const amountOf = (v: unknown) => {
  const n = parseFloat(String(v ?? "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/** PURE. The posted form as a sale, or the first thing wrong with it. */
export function parseOldSale(body: {
  phone?: unknown;
  name?: unknown;
  amount?: unknown;
  paidAt?: unknown;
}): { ok: true; sale: OldSaleInput } | { ok: false; error: OldSaleRefusal } {
  let phone = digits(body.phone);
  if (phone.length === 12 && phone.startsWith("91")) phone = phone.slice(2);
  if (phone.length === 11 && phone.startsWith("0")) phone = phone.slice(1);
  if (phone.length !== 10) return { ok: false, error: "phone_invalid" };
  const name = String(body.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!name) return { ok: false, error: "name_required" };
  const amount = typeof body.amount === "number" ? body.amount : Number(String(body.amount ?? "").replace(/[^\d.]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isInteger(amount)) return { ok: false, error: "amount_invalid" };
  const paidAtMs = parsePaidAt(body.paidAt);
  if (paidAtMs === null) return { ok: false, error: "paid_at_required" };
  return { ok: true, sale: { phone, name, amount, paidAtMs } };
}

/** The Meta event id a sale for this lead would carry, for the stamp only. Same text as lib/meta-conversion programEventId. */
export function oldSaleEventId(seed: string): string {
  return `program_${String(seed ?? "").trim() || "unknown"}`;
}

/** The lead id of a row this form appends. */
export function manualLeadId(nowMs: number): string {
  return `manual_${nowMs}`;
}

export type OldSalePlan =
  | { action: "refuse"; error: "sale_already_recorded" }
  /** Title → value, for ONE write to her first row. */
  | { action: "update"; row: number; cells: Array<[string, string]> }
  /** One new row, each value at its column's index. */
  | { action: "append"; values: string[]; leadId: string };

/** Where each column a plan reads or places is. -1 = the sheet has none. */
export type OldSaleColumns = {
  timestamp: number; leadId: number; name: number; phone: number; closed: number; programmeValue: number; metaSent: number;
};

const cell = (r: readonly string[], i: number) => (i >= 0 ? String(r[i] ?? "").trim() : "");

/** PURE. Her rows (index into `rows`, sheet row 2 first), and whether any of them already holds a sale. */
export function rowsOfPhone(rows: readonly (readonly string[])[], at: OldSaleColumns, phone: string): { hers: number[]; sold: boolean } {
  const hers: number[] = [];
  rows.forEach((r, i) => {
    if (last10(cell(r, at.phone)) === phone) hers.push(i);
  });
  const sold = hers.some((i) => amountOf(cell(rows[i], at.closed)) > 0 || amountOf(cell(rows[i], at.programmeValue)) > 0);
  return { hers, sold };
}

/**
 * PURE. `header` is row 1; `rows` are the data rows, sheet row 2 first, each
 * readable at the indexes in `at`.
 */
export function planOldSale(o: {
  header: readonly string[];
  rows: readonly (readonly string[])[];
  at: OldSaleColumns;
  sale: OldSaleInput;
  nowMs: number;
}): OldSalePlan {
  const { at, sale, nowMs } = o;
  const { hers, sold } = rowsOfPhone(o.rows, at, sale.phone);
  if (sold) return { action: "refuse", error: "sale_already_recorded" };

  if (hers.length > 0) {
    const first = hers[0];
    const seed = cell(o.rows[first], at.leadId) || `row${first + 2}`;
    const plan = planSaleWrite({
      amount: sale.amount,
      paidAtMs: sale.paidAtMs,
      nowMs,
      recordOnly: true,
      metaSentCell: cell(o.rows[first], at.metaSent),
      eventId: oldSaleEventId(seed),
    });
    // recordOnly is true and the date is present, so the plan cannot refuse.
    if (plan.action === "refuse") throw new Error(`old sale plan refused: ${plan.error}`);
    return { action: "update", row: first + 2, cells: plan.cells };
  }

  const leadId = manualLeadId(nowMs);
  const plan = planSaleWrite({
    amount: sale.amount,
    paidAtMs: sale.paidAtMs,
    nowMs,
    recordOnly: true,
    metaSentCell: "",
    eventId: oldSaleEventId(leadId),
  });
  if (plan.action === "refuse") throw new Error(`old sale plan refused: ${plan.error}`);
  const placed: Array<[number, string]> = [
    [at.timestamp, new Date(saleTimeOf(sale.paidAtMs, nowMs)).toISOString()],
    [at.leadId, leadId],
    [at.name, sale.name],
    [at.phone, sale.phone],
  ];
  for (const [title, v] of plan.cells) {
    const i = headerIndex(o.header, title);
    // The caller resolved every title before planning; a missing one here is a bug, not a cell to drop.
    if (i < 0) throw new Error(`old sale: no column for "${title}"`);
    placed.push([i, v]);
  }
  const width = Math.max(...placed.map(([i]) => i)) + 1;
  const values: string[] = Array.from({ length: width }, () => "");
  for (const [i, v] of placed) values[i] = v;
  return { action: "append", values, leadId };
}

export type OldSaleResult =
  | { ok: true; action: "update" | "append" }
  | { ok: false; error: OldSaleRefusal | "reserved_column" | "header_read_short" | "sheet_write_failed" };

/**
 * Reads, plans and writes. One header read, one read of the few columns the
 * plan needs, one write. A phone that already has a sale is refused before
 * anything is written, a missing header included.
 */
export async function recordOldSale(opts: {
  sheets: SheetsClient;
  spreadsheetId: string;
  sheetName: string;
  sale: OldSaleInput;
  nowMs: number;
}): Promise<OldSaleResult> {
  const { sheets, spreadsheetId, sheetName, sale, nowMs } = opts;
  const cols = await openLeadsColumns({ sheets, spreadsheetId, sheetName });

  const named = (title: string, fallback: number) => {
    const i = headerIndex(cols.header, title);
    return i >= 0 ? i : fallback;
  };
  // As row 1 reads now. A sale column the sheet has never had is -1: no row can hold a value in it.
  const at: OldSaleColumns = {
    timestamp: named("Timestamp", PIN.timestamp),
    leadId: named("Lead ID", MATCH_COLUMNS.leadId),
    name: named("Name", PIN.name),
    phone: named("Phone", MATCH_COLUMNS.phone),
    closed: headerIndex(cols.header, CLOSED_HEADER),
    programmeValue: headerIndex(cols.header, "Programme Value"),
    metaSent: headerIndex(cols.header, META_SENT_HEADER),
  };

  const read = [at.phone, at.leadId, at.closed, at.programmeValue, at.metaSent].filter((i) => i >= 0);
  const wanted = [...new Set(read)];
  const got = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: wanted.map((c) => `${sheetName}!${colLetter(c)}:${colLetter(c)}`),
    majorDimension: "COLUMNS",
  });
  const columns = (got.data.valueRanges ?? []).map((r) => ((r.values?.[0] ?? []) as unknown[]).map((v) => String(v ?? "")));
  // Row 0 of each column is its header; the data starts at sheet row 2.
  const height = Math.max(0, ...columns.map((c) => c.length - 1));
  const rows: string[][] = [];
  for (let r = 1; r <= height; r++) {
    const row: string[] = [];
    wanted.forEach((c, k) => { row[c] = columns[k]?.[r] ?? ""; });
    rows.push(row);
  }

  // Refused before a header is added: a refusal writes nothing at all.
  if (rowsOfPhone(rows, at, sale.phone).sold) return { ok: false, error: "sale_already_recorded" };

  // Every column the sale writes, found or added BEFORE the row is planned,
  // so an appended row is never missing its stamp or half its sale.
  const probe = planSaleWrite({
    amount: sale.amount, paidAtMs: sale.paidAtMs, nowMs, recordOnly: true, metaSentCell: "", eventId: "probe",
  });
  if (probe.action === "refuse") return { ok: false, error: "paid_at_required" };
  const index = new Map<string, number>();
  for (const [title] of probe.cells) {
    const c = await cols.resolve(title);
    if (!c.ok) {
      return { ok: false, error: c.reason === "reserved" ? "reserved_column" : c.reason === "header_short" ? "header_read_short" : "sheet_write_failed" };
    }
    index.set(title, c.index);
  }

  const plan = planOldSale({ header: cols.header, rows, at, sale, nowMs });
  if (plan.action === "refuse") return { ok: false, error: plan.error };

  if (plan.action === "update") {
    const cells = plan.cells.map(([title, value]) => ({ index: index.get(title) as number, value }));
    await writeRowCells({ sheets, spreadsheetId, sheetName, row: plan.row, cells });
    return { ok: true, action: "update" };
  }

  // RAW, like every other write to a sale: a name is text, never a formula.
  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `${sheetName}!A1`,
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [plan.values] },
  });
  return { ok: true, action: "append" };
}
