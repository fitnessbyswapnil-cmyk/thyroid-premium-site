/**
 * lib/wa-messages.ts — SERVER-ONLY store for WhatsApp conversations.
 *
 * Cloud API has no inbox. Incoming messages arrive as webhooks and are gone
 * unless something catches them, which is exactly the product a BSP sells for
 * ~Rs1,500/month. This is that inbox, kept in the spreadsheet the funnel
 * already uses so there is no new database to run or pay for.
 *
 * Tab: "Messages", created on first write.
 *   A Timestamp (ISO) · B Phone (E.164 digits) · C Direction (in|out)
 *   D Text · E Message ID · F Name · G Read (Y|"")
 *   H Media ID · I Media Type · J Media MIME · K Media Filename
 *
 * H-K were added later and are absent from older rows, which read back as "".
 * The live tab was created before them, so its row 1 had only A-G and the
 * media columns held data under blank headers. Once per isolate the first
 * write fills any of H1:K1 that is still blank, one cell at a time
 * (missingMediaHeaderCells); it never rewrites row 1 and never touches A-G
 * or a header someone typed.
 * They hold the WhatsApp media id, not the file: /api/admin/media exchanges
 * that id for the bytes on demand. Media ids stay valid for about 30 days, so
 * an old report will eventually stop opening — the id is kept anyway so the
 * thread still records that a document arrived.
 *
 * Phone is the join key back to the Leads tab, so a thread can be shown beside
 * her Thyroid Score, blockers, budget and payment state — context no external
 * inbox could ever have.
 */
import { google } from "./google.ts";
import { googleClientOptions } from "./google-fetch.ts";
import { headerCellWrites, type HeaderCellWrite } from "./header-cells.ts";
import { colLetter } from "./lead-sheet.ts";

export const MESSAGES_SHEET = "Messages";
/**
 * The media columns added after the live tab was created (H..K today). The
 * header repair finds each one by its title in HEADER, never by a position,
 * so a column added or moved in HEADER moves the cells it names with it.
 */
export const MEDIA_HEADERS: readonly string[] = ["Media ID", "Media Type", "Media MIME", "Media Filename"];
export const HEADER = ["Timestamp", "Phone", "Direction", "Text", "Message ID", "Name", "Read", ...MEDIA_HEADERS];
/** Row 1, exactly as wide as HEADER ("Messages!A1:K1" today). */
const HEADER_ROW_RANGE = `${MESSAGES_SHEET}!A1:${colLetter(HEADER.length - 1)}1`;

/**
 * PURE. The single-cell writes that give the media columns their names, for
 * the cells that are still blank. Nothing at all unless A1 reads
 * "Timestamp": a read that came back short or empty is a bad read, not a
 * blank header, and must not be written over. A media title missing from
 * `header` is never written anywhere.
 *
 * `header` is the layout the tab is meant to have; it is HEADER everywhere
 * but the tests.
 */
export function missingMediaHeaderCells(row1: unknown[] | undefined, header: readonly string[] = HEADER): HeaderCellWrite[] {
  const r = (row1 ?? []).map((v) => String(v ?? "").trim());
  if (!header.length || r[0] !== header[0]) return [];
  const missing = header
    .map((title, index) => ({ index, title }))
    .filter((h) => MEDIA_HEADERS.includes(h.title) && !r[h.index]);
  return headerCellWrites(MESSAGES_SHEET, missing);
}

export type WaMessage = {
  ts: string;
  phone: string;
  direction: "in" | "out";
  text: string;
  messageId: string;
  name: string;
  read: boolean;
  /** WhatsApp media id, exchanged for bytes by /api/admin/media. "" for text. */
  mediaId: string;
  /** image | document | audio | video | sticker */
  mediaType: string;
  mediaMime: string;
  /** Original filename, documents only. */
  mediaName: string;
};

function getSheets() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  const spreadsheetId = process.env.GOOGLE_SHEETS_ID;
  if (!email || !key || !spreadsheetId) throw new Error("Missing Google Sheets env vars");
  const auth = new google.auth.GoogleAuth({
    clientOptions: googleClientOptions,
    credentials: { client_email: email, private_key: key },
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  return { sheets: google.sheets({ version: "v4", auth }), spreadsheetId };
}

/** Set once the tab is known to exist (and its header checked) in this isolate. */
let tabChecked = false;

/**
 * Create the Messages tab the first time anything is written, and give an
 * existing tab its missing media headers. Idempotent, and once per isolate:
 * after the first success an append costs one Sheets call, not two.
 */
async function ensureTab(sheets: ReturnType<typeof getSheets>["sheets"], spreadsheetId: string) {
  if (tabChecked) return;
  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const exists = (meta.data.sheets ?? []).some((s) => s.properties?.title === MESSAGES_SHEET);
  if (exists) {
    tabChecked = true;
    try {
      const head = await sheets.spreadsheets.values.get({ spreadsheetId, range: HEADER_ROW_RANGE });
      const writes = missingMediaHeaderCells((head.data.values as unknown[][] | undefined)?.[0]);
      if (writes.length) {
        await sheets.spreadsheets.values.batchUpdate({ spreadsheetId, requestBody: { valueInputOption: "RAW", data: writes } });
        console.log(`[wa-messages] named ${writes.length} media header cell(s): ${writes.map((w) => w.range).join(", ")}`);
      }
    } catch (err) {
      // Cosmetic: the readers go by position. Never worth failing a message over.
      console.error("[wa-messages] media header check failed (ignored):", err instanceof Error ? err.message : String(err));
    }
    return;
  }
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: { requests: [{ addSheet: { properties: { title: MESSAGES_SHEET } } }] },
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `${MESSAGES_SHEET}!A1`,
    valueInputOption: "RAW",
    requestBody: { values: [HEADER] },
  });
  tabChecked = true;
}

/**
 * Append one message. Throws on failure so the webhook can log it — a silently
 * dropped inbound message is a lost customer, so it must never fail quietly.
 */
export async function appendMessage(
  m: Omit<WaMessage, "read" | "mediaId" | "mediaType" | "mediaMime" | "mediaName"> &
    Partial<Pick<WaMessage, "read" | "mediaId" | "mediaType" | "mediaMime" | "mediaName">>,
): Promise<void> {
  const { sheets, spreadsheetId } = getSheets();
  await ensureTab(sheets, spreadsheetId);
  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `${MESSAGES_SHEET}!A1`,
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: {
      values: [[
        m.ts,
        m.phone,
        m.direction,
        // Sheets treats a leading = / + / - as a formula; a message starting
        // with one would render as #NAME? or worse, execute.
        /^[=+\-@]/.test(m.text) ? `'${m.text}` : m.text,
        m.messageId,
        m.name,
        m.read ? "Y" : "",
        m.mediaId ?? "",
        m.mediaType ?? "",
        m.mediaMime ?? "",
        m.mediaName ?? "",
      ]],
    },
  });
}

/** Every message, oldest first. The dashboard groups them into threads. */
export async function readMessages(): Promise<WaMessage[]> {
  const { sheets, spreadsheetId } = getSheets();
  let rows: string[][] = [];
  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${MESSAGES_SHEET}!A2:K`,
    });
    rows = (res.data.values as string[][]) ?? [];
  } catch {
    return []; // tab not created yet — no conversations have happened
  }
  return messagesOf(rows);
}

/**
 * Every message, oldest first, or null when the tab cannot be read (no
 * Sheets settings, a failed read, no tab). For a sender that must not take
 * "could not read" for "no messages". Never throws.
 */
export async function readMessagesOrNull(): Promise<WaMessage[] | null> {
  try {
    const { sheets, spreadsheetId } = getSheets();
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${MESSAGES_SHEET}!A2:K`,
    });
    return messagesOf((res.data.values as string[][]) ?? []);
  } catch (err) {
    console.warn("[wa-messages] Messages read failed:", err instanceof Error ? err.message : String(err));
    return null;
  }
}

function messagesOf(rows: string[][]): WaMessage[] {
  return rows
    .filter((r) => r[0] && r[1])
    .map((r) => ({
      ts: String(r[0] ?? ""),
      phone: String(r[1] ?? "").replace(/\D/g, ""),
      direction: String(r[2] ?? "in") === "out" ? "out" : "in",
      text: String(r[3] ?? "").replace(/^'/, ""),
      messageId: String(r[4] ?? ""),
      name: String(r[5] ?? ""),
      read: String(r[6] ?? "").toUpperCase() === "Y",
      mediaId: String(r[7] ?? ""),
      mediaType: String(r[8] ?? ""),
      mediaMime: String(r[9] ?? ""),
      mediaName: String(r[10] ?? ""),
    }));
}

/** Mark every inbound message from one phone as read. Best-effort. */
export async function markThreadRead(phone: string): Promise<void> {
  const digits = phone.replace(/\D/g, "");
  const { sheets, spreadsheetId } = getSheets();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${MESSAGES_SHEET}!A2:G`,
  });
  const rows = (res.data.values as string[][]) ?? [];
  const updates: { range: string; values: string[][] }[] = [];
  rows.forEach((r, i) => {
    if (String(r[1] ?? "").replace(/\D/g, "") === digits && String(r[6] ?? "").toUpperCase() !== "Y") {
      updates.push({ range: `${MESSAGES_SHEET}!G${i + 2}`, values: [["Y"]] });
    }
  });
  if (!updates.length) return;
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: { valueInputOption: "RAW", data: updates },
  });
}
