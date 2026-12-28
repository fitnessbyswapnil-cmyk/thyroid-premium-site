/**
 * lib/program-sent.ts — SERVER-ONLY. One programme Purchase per woman, on
 * whichever of her rows it is marked and whenever Meta takes it.
 *
 * A Purchase's event id holds one row's lead id, and a woman who filled the
 * quiz twice has two rows, so the id alone does not say that the two are one
 * sale. Here:
 *   - heldByOtherRow: may a sale go out from this row? Not when another row of
 *     hers is stamped "Meta Sent", or the D1 ledger holds a Purchase under
 *     another row's lead id, whatever became of it;
 *   - stampHerRows, writeStamps: once Meta has the sale, the stamp goes on
 *     every row of hers.
 * lib/record-sale-core sendWinToMeta asks before each send and stamps after
 * it. /api/cron/meta-retry stamps what it delivers (stampRetriedSales).
 *
 * HER ROWS are those with her lead id or her phone, and those with her email
 * that hold no phone (lib/payment-owner whoPaid). A row with her email and
 * another phone can be another woman, so it is not one of them, and then a row
 * with that email and no phone could be either's, so it is not one either.
 *
 * Nothing exported here throws. A sheet or ledger that does not answer leaves
 * the sale to its own row's stamp and its own event id.
 */
import { colLetter, type SheetsClient } from "./lead-sheet.ts";
import { headerIndex } from "./leads-columns.ts";
import { readHeaderRow } from "./leads-header.ts";
import { IDENTITY_TITLES, META_SENT_HEADER, metaSentStamp } from "./leads-mark.ts";
import { getLedgerDb, type MetaEventStatus } from "./ledger.ts";
import { PROGRAM_EVENT_NAME, programEventId } from "./meta-conversion.ts";
import { PURCHASE_ID_PREFIX } from "./pay-asks.ts";
import { whoPaid } from "./payment-owner.ts";
import type { CAPIEvent } from "./server-tracking.ts";

/** The Leads tab, with row 1 as already read. */
export type LeadsTab = { sheets: SheetsClient; spreadsheetId: string; sheetName: string; header: readonly string[] };
/** Whose rows: her lead id, else her phone. */
export type Her = { leadId: string; phone?: string };
export type HerRow = { row: number; leadId: string; metaSent: string };
/** A Purchase Meta has accepted. */
export type SentSale = Her & { eventName: string; eventId: string; amount: number };

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// ── Her rows ────────────────────────────────────────────────────────────────

/** Reads the four columns once, whole. The answer finds any woman's rows in them. */
async function readRows(tab: LeadsTab): Promise<(her: Her) => HerRow[]> {
  const at = [IDENTITY_TITLES.leadId, IDENTITY_TITLES.phone, "Email", META_SENT_HEADER].map((title) => headerIndex(tab.header, title));
  const there = at.filter((i) => i >= 0);
  const res = await tab.sheets.spreadsheets.values.batchGet({
    spreadsheetId: tab.spreadsheetId,
    ranges: there.map((i) => `${tab.sheetName}!${colLetter(i)}:${colLetter(i)}`),
    majorDimension: "COLUMNS",
  });
  const [leadIds, phones, emails, stamps] = at.map((i) =>
    i < 0 ? [] : ((res.data.valueRanges?.[there.indexOf(i)]?.values?.[0] ?? []) as unknown[]).map((v) => String(v ?? "").trim()),
  );
  return (her) => {
    const { rows, own } = whoPaid({ leadIds, phones, emails, statuses: [] }, { leadId: her.leadId, phone: her.phone ?? "", email: "" });
    const emailIsHers = at[1] >= 0 && !rows.some((row) => !own.includes(row) && phones[row - 1]);
    return rows
      .filter((row) => own.includes(row) || (emailIsHers && !phones[row - 1]))
      .map((row) => ({ row, leadId: leadIds[row - 1] ?? "", metaSent: stamps[row - 1] ?? "" }));
  };
}

/** Every row of hers except `row`. null: the sheet did not answer. */
export async function otherRowsOf(tab: LeadsTab, row: number, her: Her): Promise<HerRow[] | null> {
  try {
    return (await readRows(tab))(her).filter((r) => r.row !== row);
  } catch (err) {
    console.error("[program-sent] her other rows not read:", errText(err));
    return null;
  }
}

// ── Before a send ───────────────────────────────────────────────────────────

/** The status of a sale whose Purchase went out under another row's lead id and is no longer retried. Nothing was sent. */
export const GIVEN_UP_STATUS = "given_up_on_other_row";

/**
 * What the sale answers for a Purchase the ledger holds under another row.
 * "already_sent" and "in_flight" are sendWinOnce's own words for the same two
 * facts: Meta has it, and it is still on its way (the retry job is sending it).
 */
const HELD: readonly [MetaEventStatus, string][] = [["sent", "already_sent"], ["failed", "in_flight"], ["dead", GIVEN_UP_STATUS]];

const D1_TIMEOUT_MS = 2000;

type StoredPurchase = { status: string; payload_json: string };

/** The live Purchases made from these lead ids. Test Events rows are not read. Empty when there is no ledger or it did not answer. */
async function storedPurchases(leadIds: readonly string[]): Promise<StoredPurchase[]> {
  const db = leadIds.length > 0 ? await getLedgerDb() : null;
  if (!db) return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = db
      .prepare("SELECT status, payload_json FROM meta_events WHERE test_code IS NULL AND event_id IN (SELECT value FROM json_each(?1))")
      .bind(JSON.stringify(leadIds.map(programEventId)))
      .all<StoredPurchase>();
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer in ${D1_TIMEOUT_MS} ms`)), D1_TIMEOUT_MS);
    });
    return (await Promise.race([read, late])).results ?? [];
  } catch (err) {
    console.error("[program-sent] ledger not read:", errText(err));
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** Why a sale is not sent from this row. `stamp`: the "Meta Sent" text of the sale Meta already has. */
export type Held = { status: string; stamp?: string };

/**
 * The status to answer instead of sending, or null: nothing on her other rows
 * holds this sale back. A row that shares `leadId` shares its event id, which
 * the ledger already sends once.
 */
export async function heldByOtherRow(others: readonly HerRow[], leadId: string): Promise<Held | null> {
  const stamped = others.find((r) => r.metaSent);
  if (stamped) return { status: "already_sent", stamp: stamped.metaSent };
  const stored = await storedPurchases([...new Set(others.map((r) => r.leadId))].filter((id) => id && id !== leadId));
  for (const [state, status] of HELD) {
    const hit = stored.find((p) => p.status === state);
    if (hit) return { status, ...(state === "sent" ? { stamp: stampOfStored(hit) } : {}) };
  }
  return null;
}

/** The stamp a stored Purchase would have left on her row. undefined: its payload does not read. */
function stampOfStored(p: StoredPurchase): string | undefined {
  try {
    const sale = saleOfEvent(JSON.parse(p.payload_json) as CAPIEvent);
    return sale ? metaSentStamp(sale, sale.amount) : undefined;
  } catch {
    return undefined;
  }
}

// ── After a send ────────────────────────────────────────────────────────────

/** Writes these "Meta Sent" cells, sheet row to text, in one call; none when there are none or the column is not there. Never throws. */
export async function writeStamps(tab: LeadsTab, stamps: ReadonlyMap<number, string>): Promise<void> {
  try {
    const at = headerIndex(tab.header, META_SENT_HEADER);
    if (at < 0 || stamps.size === 0) return;
    await tab.sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: tab.spreadsheetId,
      requestBody: {
        valueInputOption: "RAW",
        data: [...stamps].map(([row, value]) => ({ range: `${tab.sheetName}!${colLetter(at)}${row}`, values: [[value]] })),
      },
    });
  } catch (err) {
    console.error("[program-sent] her rows not stamped:", errText(err));
  }
}

/** Stamps "Meta Sent" on every row of hers where that cell is empty: one read, and one write when there is one to stamp. */
export async function stampHerRows(tab: LeadsTab, sales: readonly SentSale[]): Promise<void> {
  try {
    if (headerIndex(tab.header, META_SENT_HEADER) < 0) return;
    const rowsOf = await readRows(tab);
    const stamps = new Map<number, string>();
    for (const sale of sales) {
      for (const r of rowsOf(sale)) if (!r.metaSent && !stamps.has(r.row)) stamps.set(r.row, metaSentStamp(sale, sale.amount));
    }
    await writeStamps(tab, stamps);
  } catch (err) {
    console.error("[program-sent] her rows not read for the stamp:", errText(err));
  }
}

/** The programme sale inside a stored event: the lead id its event id holds, and its value. null: another event. */
function saleOfEvent(event: CAPIEvent): SentSale | null {
  if (event.event_name !== PROGRAM_EVENT_NAME || !event.event_id.startsWith(PURCHASE_ID_PREFIX)) return null;
  return {
    eventName: event.event_name,
    eventId: event.event_id,
    amount: Number(event.custom_data?.value) || 0,
    leadId: event.event_id.slice(PURCHASE_ID_PREFIX.length),
  };
}

/** The calls to Google stampRetriedSales makes at most, however many sales there are: the token, row 1, the columns, the write. */
export const RETRY_STAMP_CALLS = 4;

/**
 * Stamps the programme sales among the events a retry run delivered. With none
 * the sheet is not opened. The answer is how many calls to Google to count for
 * it: RETRY_STAMP_CALLS, or 0.
 */
export async function stampRetriedSales(
  events: readonly CAPIEvent[],
  leads: { sheets: () => Promise<{ sheets: SheetsClient; sheetId: string }>; sheetName: string },
): Promise<number> {
  const sales = events.map(saleOfEvent).filter((s) => s !== null);
  if (sales.length === 0) return 0;
  try {
    const { sheets, sheetId } = await leads.sheets();
    const header = await readHeaderRow(sheets, sheetId, leads.sheetName);
    await stampHerRows({ sheets, spreadsheetId: sheetId, sheetName: leads.sheetName, header }, sales);
  } catch (err) {
    console.error("[program-sent] retried sales not stamped:", errText(err));
  }
  return RETRY_STAMP_CALLS;
}
