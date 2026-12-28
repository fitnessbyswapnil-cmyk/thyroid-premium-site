/**
 * lib/leads-mark.ts — SERVER-ONLY. The Leads-sheet side of POST /api/admin/mark:
 * finding its columns, writing its cells, and stamping "Meta Sent".
 *
 * The route used to find each column with a resolveOrAppendColumn of its own.
 * It read row 1, and when a title was missing it wrote it at `header.length`,
 * with no check that the read was whole and no second look before writing.
 * Then every data write wrote the header cell AGAIN beside the value. Two taps
 * at the same moment (the decision-maker question and the money buttons sit
 * on the same "Did she pay?" card) both claimed the same new column, and the
 * header rewrite let the later tap's title win. The live sheet fits that: a
 * first close appends Closed ₹, Rail, Programme Value, Programme Collected,
 * Programme Closed At, Payment Plan and Meta Sent, and CD..CJ read Amount
 * Agreed, Rail, Programme Value, Programme Collected, DM Present, Payment
 * Plan, Meta Sent. So "Closed ₹" and "Programme Closed At" are missing, and
 * every reader of them gets nothing.
 *
 * Here:
 *  - row 1 is read ONCE per request, all of it (readHeaderRow);
 *  - a title the sheet has never had goes through the #207 placer
 *    (lib/leads-header columnPlacer). It reads row 1 again just before
 *    writing, so a column another request added a moment ago is reused, and
 *    it writes ONE header cell past the last column;
 *  - nothing is added when the first read came back narrower than the tab is
 *    known to be (headerAppendRefusal), so a short or empty read can never put
 *    a title on A1 or on top of a live column;
 *  - after adding a title it reads that one cell back. If another request's
 *    title won the cell, it places its own after it. This narrows the
 *    two-taps window; with no lock it cannot close it completely;
 *  - data writes never touch row 1 (writeRowCells refuses it).
 *
 * Names are matched ignoring case and spaces at the ends, rightmost first,
 * exactly as the old resolveOrAppendColumn did.
 */
import { columnPlacer, readHeaderRow } from "./leads-header.ts";
import { headerIndex } from "./leads-columns.ts";
import { FBC_HEADER, FBP_HEADER, VISITOR_ID_HEADER } from "./click-ids.ts";
import { LEADS_MIN_WIDTH, headerAppendRefusal } from "./header-cells.ts";
import { PIN, RESERVED_INDEXES, colLetter, headerCellRange, type SheetsClient } from "./lead-sheet.ts";
import { rowMatches, type RowIdentity } from "./mark-identity.ts";
import { isQuizRow } from "./sale-place.ts";

export type ColumnLookup =
  | { ok: true; index: number }
  /**
   * reserved:     R (Payment Date, frozen legacy history) or a booking column
   *               /api/cal-webhook owns (Booking Status S, Session Date T).
   * header_short: the title is missing and row 1 read back too narrow to add it safely.
   * unwritable:   the header cell could not be written.
   */
  | { ok: false; reason: "reserved" | "header_short" | "unwritable" };

export type LeadsColumns = {
  /** Row 1 as read at the start of the request, grown in place as titles are added. */
  header: string[];
  /** The column for `title`, adding the header as one cell past the last column if the sheet has never had it. */
  resolve: (title: string) => Promise<ColumnLookup>;
};

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();

/**
 * Titles admin/mark never writes: since #223 Booking Status (S) and Session
 * Date (T) are written only by /api/cal-webhook (lib/booking-state.ts).
 * Until then lib/lead-sheet's RESERVED_INDEXES held S too, and this module's
 * refusal came from there. #223 dropped S from that set so the booking webhook
 * can write it, and deliberately left admin/mark refusing it, so the refusal
 * is kept here, by name. Same strings as lib/booking-state's
 * BOOKING_STATUS_HEADER / SESSION_DATE_HEADER (lib/leads-header.test.ts keeps
 * them equal); this module does not import booking-state, which pulls in the
 * WhatsApp sender.
 */
export const BOOKING_WEBHOOK_TITLES = ["Booking Status", "Session Date"] as const;
const isBookingWebhookTitle = (t: unknown) => BOOKING_WEBHOOK_TITLES.some((b) => norm(b) === norm(t));

export async function openLeadsColumns(opts: {
  sheets: SheetsClient;
  spreadsheetId: string;
  sheetName: string;
  /** How wide row 1 must read before anything may be added to it. */
  minWidth?: number;
}): Promise<LeadsColumns> {
  const { sheets, spreadsheetId, sheetName } = opts;
  const minWidth = opts.minWidth ?? LEADS_MIN_WIDTH;
  const header = await readHeaderRow(sheets, spreadsheetId, sheetName);
  const readWidth = header.length;
  const place = columnPlacer({ sheets, spreadsheetId, sheetName, header });

  const at = (index: number): ColumnLookup =>
    RESERVED_INDEXES.has(index) || isBookingWebhookTitle(header[index])
      ? { ok: false, reason: "reserved" }
      : { ok: true, index };

  /** What one header cell holds now. null when it cannot be read: the placement is then trusted. */
  async function headerCellNow(index: number): Promise<string | null> {
    try {
      const r = await sheets.spreadsheets.values.get({ spreadsheetId, range: headerCellRange(sheetName, index) });
      return String(r.data.values?.[0]?.[0] ?? "").trim();
    } catch {
      return null;
    }
  }

  return {
    header,
    async resolve(title: string): Promise<ColumnLookup> {
      // Refused even when the sheet lacks the title, so it is never appended either.
      if (isBookingWebhookTitle(title)) return { ok: false, reason: "reserved" };
      const known = headerIndex(header, title);
      if (known >= 0) return at(known);

      const refusal = headerAppendRefusal({
        headerLength: readWidth,
        minWidth,
        newHeaders: [{ index: readWidth, title }],
      });
      if (refusal) {
        console.warn(`[leads-mark] "${title}" not added to row 1: ${refusal}`);
        return { ok: false, reason: "header_short" };
      }

      for (let attempt = 0; attempt < 2; attempt++) {
        const placed = await place(title);
        if (placed < 0) return { ok: false, reason: "unwritable" };
        const now = await headerCellNow(placed);
        if (!now || norm(now) === norm(title)) return at(placed);
        // Another request's title won this cell. Keep its name where it is and put ours after it.
        header[placed] = now;
      }
      console.warn(`[leads-mark] "${title}" lost its header cell twice to another request; nothing written`);
      return { ok: false, reason: "unwritable" };
    },
  };
}

/** Writes cells on ONE data row in a single call. Row 1 is the header and is refused. */
export async function writeRowCells(opts: {
  sheets: SheetsClient;
  spreadsheetId: string;
  sheetName: string;
  row: number;
  cells: { index: number; value: string }[];
}): Promise<void> {
  const { sheets, spreadsheetId, sheetName, row, cells } = opts;
  if (!Number.isInteger(row) || row < 2) throw new Error(`refusing to write row ${row}: row 1 is the header`);
  if (cells.length === 0) return;
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: {
      valueInputOption: "RAW",
      data: cells.map((c) => ({ range: `${sheetName}!${colLetter(c.index)}${row}`, values: [[c.value]] })),
    },
  });
}

// ── Whose row is it: the identity check (SEC-05) ────────────────────────────

/** The two titles a row's identity is read from. Found by name, never by position. */
export const IDENTITY_TITLES = { leadId: "Lead ID", phone: "Phone" } as const;

export type RowIdentityCheck =
  /** The row is the one the desk meant. `values` is the row as read, for callers that need more of it. */
  | { ok: true; values: string[] }
  /**
   * row_changed:       the row's Lead ID or phone digits are not the ones sent.
   * identity_columns:  row 1 has no "Lead ID" or no "Phone" title, so the row cannot be checked.
   */
  | { ok: false; reason: "row_changed" | "identity_columns" };

/** PURE. The check, on a header and a row already read. */
export function rowIdentityVerdict(header: readonly unknown[], values: readonly unknown[], sent: RowIdentity): RowIdentityCheck {
  const idAt = headerIndex(header, IDENTITY_TITLES.leadId);
  const phoneAt = headerIndex(header, IDENTITY_TITLES.phone);
  if (idAt < 0 || phoneAt < 0) return { ok: false, reason: "identity_columns" };
  const row = values.map((c) => String(c ?? "").trim());
  const same = rowMatches({ rowLeadId: row[idAt], rowPhone: row[phoneAt], leadId: sent.leadId, phoneLast4: sent.phoneLast4 });
  return same ? { ok: true, values: row } : { ok: false, reason: "row_changed" };
}

/**
 * Reads ONE row and compares it with who the desk says it is. `header` is row
 * 1 as the request already read it. Writes nothing, and logs neither value.
 */
export async function checkRowIdentity(opts: {
  sheets: SheetsClient;
  spreadsheetId: string;
  sheetName: string;
  row: number;
  header: readonly unknown[];
  sent: RowIdentity;
}): Promise<RowIdentityCheck> {
  const { sheets, spreadsheetId, sheetName, row, header, sent } = opts;
  const got = await sheets.spreadsheets.values.get({ spreadsheetId, range: `${sheetName}!${row}:${row}` });
  return rowIdentityVerdict(header, (got.data.values?.[0] ?? []) as unknown[], sent);
}

// ── Where a sale is marked: one place (decision 4) ──────────────────────────

/** The title a row's Status is read from. */
export const STATUS_TITLE = "Status";

/**
 * The column a row's Status is in: the "Status" title, by name. A row 1 that
 * has no such title falls back to the position every writer of Status uses
 * (lib/lead-sheet PIN.status), so the cell read is always the one they wrote.
 */
export function saleStatusColumn(header: readonly unknown[]): number {
  const named = headerIndex(header, STATUS_TITLE);
  return named >= 0 ? named : PIN.status;
}

/**
 * PURE. Does this row have a quiz behind it (lib/sale-place isQuizRow)? On a
 * header and a row already read: POST /api/admin/mark hands in the ones its
 * identity check read, so the answer is about the row the sale would be
 * written on, and costs no read of its own.
 */
export function rowHasQuiz(header: readonly unknown[], values: readonly unknown[]): boolean {
  const idAt = headerIndex(header, IDENTITY_TITLES.leadId);
  return isQuizRow({ leadId: idAt >= 0 ? values[idAt] : "", status: values[saleStatusColumn(header)] });
}

/**
 * PURE. What a recorded programme win stamps, title → value, in write order.
 *
 * Paid / Paid Amount / Paid At stay as they always were, because the CRM and
 * dashboard read them for revenue. The programme also lands in columns of its
 * own, with instalments recorded as contracted vs collected: a client on 20k
 * now plus 20k at day 21 is 40,000 contracted and 20,000 collected.
 */
export function programmeCloseCells(o: {
  amount: number;
  collected: number;
  paidAt: string;
  rail: string;
}): Array<[string, string]> {
  return [
    ["Paid", "Y"], ["Paid Amount", String(o.amount)], ["Paid At", o.paidAt], ["Rail", o.rail],
    ["Programme Value", String(o.amount)],
    ["Programme Collected", String(o.collected)],
    ["Programme Closed At", o.paidAt],
    ["Payment Plan", o.collected < o.amount ? "instalments" : "full"],
  ];
}

// ── Meta Sent: the duplicate-Purchase guard ─────────────────────────────────

/**
 * Audit column for the programme conversion. A value in it is the durable
 * "already sent" guard: re-marking the same win (a typo fix, a double click)
 * must not send Meta a second sale.
 */
export const META_SENT_HEADER = "Meta Sent";

/** What that cell holds for a sale Meta accepted: when it was stamped, the event, the amount sent and the event id. */
export const metaSentStamp = (sale: { eventName: string; eventId: string }, amount: number) =>
  `${new Date().toISOString()}|${sale.eventName}|${amount}|${sale.eventId}`;

/** The sale cell /api/admin/mark writes: the full agreed price of a programme sale. */
export const CLOSED_HEADER = "Closed ₹";

/**
 * What `send` answers for a sale older than 7 days (lib/meta-conversion
 * ProgramConversionSkipped), and the status sendWinOnce returns for it.
 * Nothing was sent, and the row is not stamped.
 */
export const TOO_OLD_SKIP = "too_old";
export const TOO_OLD_STATUS = "too_old_not_sent";

/** sendWinOnce's status when `identity` was given and the row it read is not hers. Nothing was sent. */
export const ROW_CHANGED_STATUS = "row_changed";

/** Who she is, as the sheet row has it, for the conversion. */
export type WinLead = {
  seed: string;
  name: string;
  phone: string;
  email: string;
  city: string;
  fbclid: string;
  /**
   * Her "FBC" and "FBP" cells (lib/click-ids), "" when the sheet has no such
   * column or the cell is blank. The sender uses a stored FBC as it is, and
   * builds one from `fbclid` only without it (lib/meta-conversion).
   */
  fbc: string;
  fbp: string;
  visitorId: string;
  leadCreatedAtMs?: number;
};

type SendOutcome = {
  success: boolean;
  eventName: string;
  eventId: string;
  timestampAdjusted: boolean;
  /** Another request was sending this same event at that moment (lib/server-tracking IN_FLIGHT_RESULT). */
  inFlight?: boolean;
};

/**
 * What `send` returns when it decided, from her row, not to send at all (the
 * owner's own test row with no Test Events code). sendWinOnce then returns
 * that status, and the row is NOT stamped: nothing reached Meta.
 */
export type SendSkipped = { skipped: string };

function cell(row: string[], i: number): string {
  return i >= 0 ? String(row[i] ?? "").trim() : "";
}

/**
 * Sends the win once and stamps "Meta Sent", unless the row is already
 * stamped. Never stamps before Meta accepted the event, so a failure leaves
 * the win re-sendable rather than silently swallowed.
 *
 * The guard reads row 1 and her row fresh, in one call, as it always has: it
 * is the check that stops a second Purchase, so it does not trust a header
 * read earlier in the request. Only the stamp's column goes through `cols`.
 *
 * `send` may answer `{ skipped: status }` instead of sending (admin/mark does
 * for the owner's own test row): that status comes back, nothing is stamped.
 *
 * A row whose "Meta Sent" cell holds ANYTHING is never sent. That is also how
 * a "record only" sale stays out of Meta for good: /api/admin/mark stamps the
 * cell `<time>|record_only|<amount>|<id>` in the same write as the sale
 * (lib/record-only-sale), so this guard answers already_sent for it.
 */
export async function sendWinOnce<R extends SendOutcome>(opts: {
  sheets: SheetsClient;
  spreadsheetId: string;
  sheetName: string;
  row: number;
  amount: number;
  cols: LeadsColumns;
  /**
   * Who the desk says this row is. Compared with the row as THIS read finds
   * it, the read the event is built from. A row that is not hers answers
   * row_changed: nothing is sent and nothing is stamped.
   */
  identity?: RowIdentity;
  send: (lead: WinLead) => Promise<R | SendSkipped>;
  /** Called once Meta has the sale and this row is stamped. Never throws. */
  onStamped?: (detail: R) => Promise<void>;
}): Promise<{ status: string; tooOld?: boolean; detail?: R }> {
  const { sheets, spreadsheetId, sheetName, row, amount, cols, identity, send } = opts;
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: [`${sheetName}!1:1`, `${sheetName}!${row}:${row}`],
  });
  const header = ((res.data.valueRanges?.[0]?.values?.[0] ?? []) as unknown[]).map((c) => String(c ?? ""));
  const values = ((res.data.valueRanges?.[1]?.values?.[0] ?? []) as unknown[]).map((c) => String(c ?? ""));
  if (values.length === 0) return { status: "row_empty" };
  if (identity && !rowIdentityVerdict(header, values, identity).ok) return { status: ROW_CHANGED_STATUS };

  if (cell(values, headerIndex(header, META_SENT_HEADER))) return { status: "already_sent" };

  const tsRaw = cell(values, 0);
  const leadCreatedAtMs = tsRaw ? Date.parse(tsRaw) : NaN;
  const detail = await send({
    seed: cell(values, headerIndex(header, "Lead ID")) || `row${row}`,
    name: cell(values, headerIndex(header, "Name")) || cell(values, 2),
    phone: cell(values, headerIndex(header, "Phone")) || cell(values, 3),
    email: cell(values, headerIndex(header, "Email")) || cell(values, 4),
    city: cell(values, headerIndex(header, "City")),
    fbclid: cell(values, headerIndex(header, "FBclid")),
    fbc: cell(values, headerIndex(header, FBC_HEADER)),
    fbp: cell(values, headerIndex(header, FBP_HEADER)),
    visitorId: cell(values, headerIndex(header, VISITOR_ID_HEADER)),
    leadCreatedAtMs: Number.isFinite(leadCreatedAtMs) ? leadCreatedAtMs : undefined,
  });

  if ("skipped" in detail) {
    // A sale older than 7 days: the sender refused it. Its own status, so the
    // screen can say why, and no stamp: Meta does not have this sale.
    if (detail.skipped === TOO_OLD_SKIP) return { status: TOO_OLD_STATUS, tooOld: true };
    return { status: detail.skipped };
  }
  // Not stamped either way: only an accepted send is. "in_flight" is the
  // double tap: the first request is sending this sale right now and stamps
  // it when Meta accepts, so it is not a failure to show the owner.
  if (!detail.success) {
    return { status: detail.inFlight ? "in_flight" : "capi_failed", tooOld: detail.timestampAdjusted, detail };
  }

  const stamp = await cols.resolve(META_SENT_HEADER);
  if (!stamp.ok) return { status: "sent_unstamped", tooOld: detail.timestampAdjusted, detail };
  await writeRowCells({
    sheets,
    spreadsheetId,
    sheetName,
    row,
    cells: [{ index: stamp.index, value: metaSentStamp(detail, amount) }],
  });
  await opts.onStamped?.(detail);
  return { status: "sent", tooOld: detail.timestampAdjusted, detail };
}
