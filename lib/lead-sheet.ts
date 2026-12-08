/**
 * lib/lead-sheet.ts — SERVER-ONLY Google Sheets lead writer.
 *
 * Writes the FULL qualifying-flow lead (contact + all answers + UTMs + score +
 * tier) to the "Leads" tab, idempotently by email. Never import in a client
 * component (uses googleapis + server-only env).
 *
 * SAFETY CONTRACT (first set by the Make automations, now retired):
 *  - Positional pins, which readers still match by LETTER/INDEX:
 *      Timestamp → A (0)   "created" anchor for the nudges (row 1's A1 holds a
 *                          stray value, so it cannot be found by name)
 *      Name      → C (2)
 *      Email     → E (4)
 *      Status    → Q (16)  lead_captured / booked_direct / payment status
 *  - RESERVED, never written here: R (17) Payment Date, legacy history from
 *    the retired Make scenarios, kept frozen.
 *  - S Booking Status, T Session Date and U (the session time, no header) are
 *    written ONLY by /api/cal-webhook (lib/booking-state.ts). Nothing here
 *    declares them, so the lead writer never races it.
 *  - Every other field maps by HEADER NAME; unknown headers are APPENDED after
 *    the current last column (safely past the lifecycle "sent flag" columns), so
 *    no existing column is ever moved or renamed.
 *  - Update-or-append by email: same email updates its row (never touching the
 *    reserved/booking/flag columns); new email appends a fresh row.
 */
import { google } from "./google.ts";
import { googleClientOptions } from "./google-fetch.ts";

export const SHEET_NAME = "Leads";

// Columns readers match by position (see the contract above).
export const PIN = { timestamp: 0, name: 2, email: 4, status: 16 } as const;
// R "Payment Date": legacy history, never written. S/T/U belong to
// /api/cal-webhook, which writes them by header name through the #207 placer.
export const RESERVED_INDEXES = new Set<number>([17]);

export type LeadColumn = {
  key: string; // matches a key in LeadFields
  title: string; // header text (canonical; one-time sheet setup should match)
  pin?: number; // forced 0-based column index (automation contract)
  createOnly?: boolean; // written only when appending a new row, never on update
};

// Canonical column order (titles the one-time sheet setup should create). The
// writer still maps by NAME at runtime, so exact existing positions win; this is
// the order used only when a column has to be appended.
export const LEAD_COLUMNS: LeadColumn[] = [
  { key: "timestamp", title: "Timestamp", pin: PIN.timestamp, createOnly: true },
  { key: "leadId", title: "Lead ID" },
  { key: "name", title: "Name", pin: PIN.name },
  { key: "phone", title: "Phone" },
  { key: "email", title: "Email", pin: PIN.email, createOnly: true },
  { key: "city", title: "City" },
  { key: "age", title: "Age" }, // not collected by the form; kept for legacy layout
  { key: "goal", title: "Goal" },
  { key: "challenge", title: "Biggest Challenge" },
  { key: "diagnosis", title: "Diagnosis" },
  { key: "medication", title: "On Medication" },
  { key: "duration", title: "Struggle Duration" },
  { key: "profession", title: "Profession" },
  { key: "tried", title: "Tried Before" },
  { key: "spent", title: "Amount Spent" },
  { key: "commitment", title: "Commitment (1-10)" },
  { key: "timing", title: "Timing" },
  { key: "investment", title: "Investment Ability" },
  { key: "decisionMaker", title: "Decision Maker" },
  { key: "utm_source", title: "UTM Source" },
  { key: "utm_medium", title: "UTM Medium" },
  { key: "utm_campaign", title: "UTM Campaign" },
  { key: "utm_content", title: "UTM Content" },
  { key: "utm_term", title: "UTM Term" },
  { key: "fbclid", title: "FBclid" },
  { key: "visitor_id", title: "Visitor ID" },
  { key: "leadScore", title: "Lead Score" },
  { key: "leadTier", title: "Lead Tier" },
  { key: "status", title: "Status", pin: PIN.status, createOnly: true },
  // What she said she can invest, asked last in the quiz. This is the column
  // follow-up should be sorted by — lead score measures symptom severity, not
  // ability to buy the Rs20,000 programme.
  { key: "budget", title: "Budget" },
  // Payment state is NOT declared here. recordPaymentInSheet (the Cashfree
  // webhook) owns Paid / Paid Amount / Paid At / Payment Ref via
  // planPaymentColumns below. Declaring them in both places would have the
  // lead writer and the payment writer racing over the same cells.
];

export type LeadFields = Record<string, string>;

export type LeadWritePlan = {
  action: "append" | "update";
  rowNumber?: number; // 1-based, for update
  newHeaders: { index: number; title: string }[];
  // What row 1 reads once newHeaders land. Never written back as a whole:
  // only the newHeaders cells are written (headerCellWrites).
  header: string[];
  appendRow?: string[];
  updateCells?: { index: number; value: string }[];
};

function norm(s: string): string {
  return s.trim().toLowerCase();
}

/**
 * PURE planner — no IO. Given the current header row, whether the email already
 * exists (rowNumber), and the field values, decide exactly what to write.
 * Unit-tested in lib/lead-sheet.test.ts.
 */
export function planLeadWrite(opts: {
  header: string[];
  existingRowNumber?: number;
  fields: LeadFields;
}): LeadWritePlan {
  // The live Leads sheet always has at least A..S (R Payment Date, S Booking
  // Status). A narrower header means it's uninitialised — refuse rather than
  // risk appended data landing on R or on the booking columns that
  // /api/cal-webhook owns. Run the one-time setup first.
  if (opts.header.length < 19) {
    throw new Error(
      `lead-sheet: header has only ${opts.header.length} columns — run the one-time header setup (needs at least A..S) before writing.`,
    );
  }

  const header = [...opts.header];
  const headerIndex = new Map<string, number>();
  header.forEach((h, i) => headerIndex.set(norm(String(h)), i));

  const newHeaders: { index: number; title: string }[] = [];

  // Resolve each column to a concrete 0-based index.
  const resolved = LEAD_COLUMNS.map((col) => {
    let index: number;
    if (col.pin != null) {
      index = col.pin;
    } else {
      const found = headerIndex.get(norm(col.title));
      // A name match that lands on a reserved column is ignored — we never
      // write R — and the field is appended instead.
      if (found != null && !RESERVED_INDEXES.has(found)) {
        index = found;
      } else {
        index = header.length;
        header.push(col.title);
        headerIndex.set(norm(col.title), index);
        newHeaders.push({ index, title: col.title });
      }
    }
    return { col, index };
  });

  // Hard guard: nothing we write may target a reserved column.
  for (const { col, index } of resolved) {
    if (RESERVED_INDEXES.has(index)) {
      throw new Error(`lead-sheet: refusing to write reserved column ${index} (${col.key})`);
    }
  }

  const isUpdate = opts.existingRowNumber != null;

  if (isUpdate) {
    const updateCells = resolved
      .filter(({ col }) => !col.createOnly && opts.fields[col.key] != null && opts.fields[col.key] !== "")
      .map(({ col, index }) => ({ index, value: opts.fields[col.key] }));
    return {
      action: "update",
      rowNumber: opts.existingRowNumber,
      newHeaders,
      header,
      updateCells,
    };
  }

  // Append: build a full-width row, our values at their indexes, "" elsewhere.
  const width = header.length;
  const appendRow = new Array<string>(width).fill("");
  for (const { col, index } of resolved) {
    const v = opts.fields[col.key];
    if (v != null) appendRow[index] = v;
  }
  return { action: "append", newHeaders, header, appendRow };
}

// ── Payment → existing lead row matching ────────────────────────────────────────
// A payment must UPDATE the lead's row, never append a second one. Appending
// created two unlinked rows per paying customer, inflated the lead count, and
// left the dashboard with no way to show who had actually paid.

/** Columns the matcher searches, as laid out in the live Leads sheet. */
export const MATCH_COLUMNS = { leadId: 1, phone: 3, email: 4 } as const;

/** Indian mobiles arrive variously as 9876543210 / 919876543210 / +91 98765 43210
 *  and the sheet returns them as "9876543210.0". Compare the last 10 digits. */
function last10(v: string): string {
  return String(v ?? "").replace(/\.0$/, "").replace(/\D/g, "").slice(-10);
}

/**
 * PURE — given the Lead ID / Phone / Email columns (index 0 = header row),
 * return the 1-based row number of the lead this payment belongs to.
 *
 * Match order is strongest-signal-first: an exact Lead ID beats a phone match,
 * which beats an email match. Email is last because the funnel writes a shared
 * placeholder address when a real one isn't supplied — matching on it first
 * would attach payments to whichever lead happened to be earliest.
 */
export function findLeadRowNumber(opts: {
  leadIds?: string[];
  phones?: string[];
  emails?: string[];
  leadId?: string;
  phone?: string;
  email?: string;
  placeholderEmail?: string;
}): number | undefined {
  const { leadIds = [], phones = [], emails = [] } = opts;

  const wantLeadId = (opts.leadId ?? "").trim();
  if (wantLeadId) {
    for (let i = 1; i < leadIds.length; i++) {
      if (String(leadIds[i] ?? "").trim() === wantLeadId) return i + 1;
    }
  }

  // Lead ID is unique, so scanning forward for it is unambiguous. Phone and
  // email are not: a woman who comes back a second time has several rows, and
  // scanning forward marked the OLDEST of them. Her payment then landed on a
  // stale row while the row she had just created stayed unpaid — so the
  // reminder cron saw an unpaid lead and asked a woman who had already paid to
  // pay again. Scan backwards: the newest row carrying that number is the one
  // she is transacting on now.
  const wantPhone = last10(opts.phone ?? "");
  if (wantPhone.length === 10) {
    for (let i = phones.length - 1; i >= 1; i--) {
      if (last10(String(phones[i] ?? "")) === wantPhone) return i + 1;
    }
  }

  const wantEmail = norm(opts.email ?? "");
  const placeholder = norm(opts.placeholderEmail ?? "");
  if (wantEmail && wantEmail !== placeholder) {
    for (let i = emails.length - 1; i >= 1; i--) {
      if (norm(String(emails[i] ?? "")) === wantEmail) return i + 1;
    }
  }

  return undefined;
}

/** PURE — resolve (appending if absent) the columns a payment writes.
 *  Never targets a reserved column. */
export function planPaymentColumns(header: string[], titles: string[]): {
  header: string[];
  indexes: Record<string, number>;
  newHeaders: { index: number; title: string }[];
} {
  const out = [...header];
  const index = new Map<string, number>();
  out.forEach((h, i) => index.set(norm(String(h ?? "")), i));

  const indexes: Record<string, number> = {};
  const newHeaders: { index: number; title: string }[] = [];

  for (const title of titles) {
    const found = index.get(norm(title));
    if (found != null && !RESERVED_INDEXES.has(found)) {
      indexes[title] = found;
    } else {
      const i = out.length;
      out.push(title);
      index.set(norm(title), i);
      newHeaders.push({ index: i, title });
      indexes[title] = i;
    }
  }
  return { header: out, indexes, newHeaders };
}

// ── 0-based column index → A1 letters ───────────────────────────────────────────
export function colLetter(index: number): string {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// ── Row 1 (headers): read whole, grow one cell at a time ────────────────────────
// Row 1 is the only map from a header name to a column, so it is never
// rewritten as a whole. Writing the row back re-stamps every cell that was
// read, stray values included, and if the read stopped short of the real width
// it puts new titles on top of live columns. A missing header is added as ONE
// cell, after the last column in use, and no existing header cell is written.

export type SheetsClient = ReturnType<typeof google.sheets>;

/** The range for reading headers: all of row 1, however wide the sheet is. */
export function headerRowRange(sheetName: string): string {
  return `${sheetName}!1:1`;
}

/** The range of ONE header cell, e.g. `Leads!CT1`. Header writes use only this. */
export function headerCellRange(sheetName: string, index: number): string {
  return `${sheetName}!${colLetter(index)}1`;
}

/** PURE: one single-cell write per new header, for values.batchUpdate. */
export function headerCellWrites(
  sheetName: string,
  newHeaders: { index: number; title: string }[],
): { range: string; values: string[][] }[] {
  return newHeaders.map((h) => ({ range: headerCellRange(sheetName, h.index), values: [[h.title]] }));
}

// ── IO wrapper ──────────────────────────────────────────────────────────────────

function getSheets() {
  const client_email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const private_key = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  const spreadsheetId = process.env.GOOGLE_SHEETS_ID;
  if (!client_email || !private_key || !spreadsheetId) {
    throw new Error("Missing Google Sheets env vars (GOOGLE_SERVICE_ACCOUNT_EMAIL / GOOGLE_PRIVATE_KEY / GOOGLE_SHEETS_ID)");
  }
  const auth = new google.auth.GoogleAuth({
    clientOptions: googleClientOptions,
    credentials: { client_email, private_key },
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  return { sheets: google.sheets({ version: "v4", auth }), spreadsheetId };
}

/**
 * Google Sheets refuses any write past the grid's declared width — the Leads
 * tab filled up at 63 columns (A..BK) and the next appended bookkeeping column
 * failed with "Range (Leads!BL1) exceeds grid limits". Every writer that can
 * append a column must widen the grid first.
 *
 * Adds headroom rather than exactly one column, so a run that appends several
 * columns needs one API call, not several. No-ops when the grid is wide enough.
 */
export async function ensureGridColumns(
  sheets: ReturnType<typeof google.sheets>,
  spreadsheetId: string,
  sheetName: string,
  neededIndex: number,
): Promise<void> {
  const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: "sheets.properties" });
  const target = (meta.data.sheets ?? []).find((s) => s.properties?.title === sheetName);
  const sheetId = target?.properties?.sheetId;
  const width = target?.properties?.gridProperties?.columnCount ?? 0;
  if (sheetId == null || width > neededIndex) return;

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          appendDimension: {
            sheetId,
            dimension: "COLUMNS",
            length: neededIndex - width + 10,
          },
        },
      ],
    },
  });
  console.log(`[lead-sheet] widened ${sheetName} from ${width} to ${neededIndex + 10} columns`);
}

export type LeadWriteResult = { action: "append" | "update"; rowNumber?: number; addedHeaders: string[] };

/** Read header + existing email rows, plan, then write. Throws on failure so the
 *  caller can alert (no silent drops). */
export async function writeLeadRow(fields: LeadFields): Promise<LeadWriteResult> {
  const { sheets, spreadsheetId } = getSheets();

  // Header row, all of it: new headers are placed after its last column.
  const headerRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: headerRowRange(SHEET_NAME),
    majorDimension: "ROWS",
  });
  const header = (headerRes.data.values?.[0] ?? []).map((c) => String(c ?? ""));

  // Existing row for this email (match on pinned Email column E).
  const email = norm(fields.email ?? "");
  let existingRowNumber: number | undefined;
  if (email) {
    const colRes = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${SHEET_NAME}!${colLetter(PIN.email)}:${colLetter(PIN.email)}`,
      majorDimension: "COLUMNS",
    });
    const emails = colRes.data.values?.[0] ?? [];
    for (let i = 1; i < emails.length; i++) {
      if (norm(String(emails[i] ?? "")) === email) {
        existingRowNumber = i + 1; // 1-based row number
        break;
      }
    }
  }

  const plan = planLeadWrite({ header, existingRowNumber, fields });

  // Write any appended headers first, each as its own cell after the last
  // column in use. Row 1 is never rewritten as a whole (see headerCellWrites).
  // The grid has a fixed width, so widen it before writing past the end.
  if (plan.newHeaders.length > 0) {
    await ensureGridColumns(sheets, spreadsheetId, SHEET_NAME, Math.max(...plan.newHeaders.map((h) => h.index)));
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: { valueInputOption: "RAW", data: headerCellWrites(SHEET_NAME, plan.newHeaders) },
    });
  }

  if (plan.action === "update" && plan.rowNumber) {
    if (plan.updateCells && plan.updateCells.length > 0) {
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId,
        requestBody: {
          // RAW: a value is stored as the text sent (SEC-05).
          valueInputOption: "RAW",
          data: plan.updateCells.map((c) => ({
            range: `${SHEET_NAME}!${colLetter(c.index)}${plan.rowNumber}`,
            values: [[c.value]],
          })),
        },
      });
    }
    return { action: "update", rowNumber: plan.rowNumber, addedHeaders: plan.newHeaders.map((h) => h.title) };
  }

  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `${SHEET_NAME}!A1`,
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [plan.appendRow ?? []] },
  });
  return { action: "append", addedHeaders: plan.newHeaders.map((h) => h.title) };
}
