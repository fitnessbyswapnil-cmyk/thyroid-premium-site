/**
 * lib/report-save.ts — her blood report, from WhatsApp into her Drive folder.
 *
 * The owner, Nov 2026: "if they given blood report then with whatsapp api
 * automation report should be downloaded to one of my drive folder".
 *
 * WHY THE MOMENT IT ARRIVES
 * Cloud API hands the webhook a media id, never the file, and the id stops
 * resolving after about 30 days. The inbox fetched the file on demand, so a
 * report was only ever as durable as Meta's copy, while the call it was sent
 * for can be weeks later. So the webhook copies it, inside after(), into her
 * folder ("<Name> · <10 digits>", lib/drive) beside his notes Doc and her
 * summary PDF. The write goes through his Apps Script, like every file this
 * system puts in his Drive (lib/drive says why the service account cannot).
 *
 * THREE WAYS IN (ReportSavePath)
 *   webhook  the automatic copy, in the webhook's after(). Cloudflare stops an
 *            after() about 30 s after the response, so this path has a 27 s
 *            budget, a bridge timeout of at most 25 s, and takes files up to
 *            8 MB only (a copy holds about 4-5 times the file in memory, on a
 *            128 MB worker). Whatever it cannot finish is left to the retry job.
 *   retry    the retry job: backfillReports, run every 15 minutes from
 *            /api/cron/meta-retry (runReportRetry) and by the backfill button.
 *            Up to 20 MB.
 *   manual   "Save to Drive" in the inbox. He pressed it: no matching, the
 *            name he sees, up to 20 MB.
 *
 * WHOSE REPORTS, AND WHICH FOLDER (owner, Dec 2026: keep every report)
 * Every image or document sent to the number is kept. On the automatic paths
 * the folder's name comes from, in order: her name on the Leads sheet; the
 * attendee name of a Cal.com booking under her number (upcoming bookings, one
 * read kept for a minute); else "Unmatched", so the bridge files it in
 * "Unmatched · <10 digits>". The folder is always found by the digits, never
 * the name (lib/drive), so a woman who already has a folder gets the report
 * there whatever this says, and renaming an Unmatched folder by hand is safe.
 * The Leads check reads two columns, Name and Phone, the way the payment
 * webhook and the Cal.com score lookup do, never the whole grid: whole-sheet
 * reads take 3-9 s on the worker and are what trips the 10 ms CPU limit. An
 * unreadable Leads sheet leaves the report pending rather than filing a lead's
 * report as Unmatched; an unreadable Cal.com simply matches nobody.
 *
 * ONCE
 * D1 drive_files (migrations/0005, 0015) holds one row per media id. Already
 * saved: its link comes back and nothing is downloaded. The script also
 * dedupes on `wa:<mediaId>` in the file's description, so a save whose D1
 * write was lost still never lands in her folder twice.
 *
 * MISSES ARE ROWS, NOT LOG LINES
 * The kind column says where a media id stands:
 *   'image' | 'document'   saved (url set)
 *   'skip:<reason>'        can never be saved (gone from WhatsApp, over 20 MB)
 *   'pending:<reason>'     tried and missed; the retry job tries again
 * The webhook writes 'pending:started' before it downloads anything, so an
 * after() that Cloudflare stops halfway still leaves a row behind.
 *
 * PRIVACY
 * D1 gets the SHA-256 of "p:" + her digits, never the number, and never the
 * file: the bytes go from Meta to his Drive and nowhere else. Nothing here
 * logs her number. file_name is the name the copy has in his Drive.
 *
 * NEVER THROWS
 * Every outcome is a result. The webhook must answer Meta 200, and storing her
 * message must never depend on Drive.
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { hashKey } from "./journey-store.ts";
import { markReportReceived } from "./wa-flow-state.ts";
import { liveBridgeConfig } from "./bridge-settings.ts";
import {
  BridgeError, MAX_FILE_BYTES, SAVE_FILE_TIMEOUT_MS, bridgeHint, digits10, istDate, saveClientFile,
  type ResolvedBridgeConfig,
} from "./drive.ts";
import { downloadMedia, isMediaId, whatsappToken, type MediaDownload } from "./wa-media.ts";
import type { WaMessage } from "./wa-messages.ts";
import type { UpcomingBooking } from "./precall-story.ts";
import { countsAsReport, photoKind } from "./photo-kind.ts";
import { queueReportRead } from "./report-markers.ts";

/** Who is saving. See the header: the webhook's after(), the retry job, or his press. */
export type ReportSavePath = "webhook" | "retry" | "manual";

export type ReportSaveInput = {
  /** WhatsApp Cloud API media id. */
  mediaId: string;
  phone: string;
  name: string;
  messageId?: string;
  mime?: string;
  filename?: string;
  /** "image" | "document" */
  kind?: string;
  /** ISO time the message arrived. */
  ts?: string;
  /**
   * true on the automatic webhook path (app/api/whatsapp-webhook sends it):
   * the same as path "webhook". The name predates saving unmatched numbers.
   */
  requireLead?: boolean;
  /** Which way in. Wins over requireLead; with neither, "manual". */
  path?: ReportSavePath;
  /** Epoch ms by which this save must be over (the cron run's end). */
  deadline?: number;
};

/** How her folder's name was chosen: Leads sheet, Cal.com booking, neither, or his press. */
export type ReportMatch = "lead" | "booking" | "unmatched" | "given";

export type ReportSaveResult =
  | { saved: true; url: string; fileId: string; created: boolean; match?: ReportMatch }
  /** pending: a D1 row now says it waits for the retry job. */
  | { saved: false; reason: string; hint?: string; pending?: boolean };

type Failure = Extract<ReportSaveResult, { saved: false }>;

/** Everything that leaves the process, so the tests can stand in for each. */
export type ReportSaveDeps = {
  /** The two Graph hops and the bridge. */
  fetchImpl: typeof fetch;
  /** D1, or null off Cloudflare (then nothing is remembered, and the script's dedupe still holds). */
  db: () => Promise<D1Database | null>;
  /** Funnel leads: last 10 digits to the newest name on her rows ("" when none). */
  leads: () => Promise<Map<string, string>>;
  /** Cal.com's upcoming bookings, or null when they cannot be read (then nobody matches by booking). */
  calBookings: () => Promise<UpcomingBooking[] | null>;
  config: () => Promise<ResolvedBridgeConfig>;
  token: () => string | undefined;
  now: () => number;
  /** lib/drive saveClientFile: the one bridge call a save makes. */
  saveFile: typeof saveClientFile;
};

const DEFAULT_DEPS: ReportSaveDeps = {
  // Wrapped: Workers throw "Illegal invocation" when fetch is called as a method of another object.
  fetchImpl: (input, init) => fetch(input, init),
  db: getLedgerDb,
  leads: () => readFunnelLeads(),
  calBookings: () => upcomingBookings(),
  config: liveBridgeConfig,
  token: whatsappToken,
  now: () => Date.now(),
  saveFile: saveClientFile,
};

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// ── Limits per path ─────────────────────────────────────────────────────────

/** The webhook copies files up to this size; bigger ones wait for the retry job (up to RETRY_MAX_FILE_BYTES). */
export const WEBHOOK_MAX_FILE_BYTES = 8 * 1024 * 1024;
/**
 * The retry job's ceiling. A copy holds about 4 to 5 times the file in memory
 * on a 128 MB worker that has also loaded the Messages tab, so the cron stays
 * well under the 20 MB the manual button allows. Bigger files become
 * skip:too_large (final for the cron) and stay in the admin list for a manual save.
 */
export const RETRY_MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Cloudflare stops an after() about 30 s after the response; the webhook's save is over by then. */
export const WEBHOOK_BUDGET_MS = 27_000;
/** The longest the webhook waits for the script. */
export const WEBHOOK_BRIDGE_TIMEOUT_MS = 25_000;
/** Less time than this left: do not start a download, leave it to the retry job. */
export const MIN_DOWNLOAD_START_MS = 10_000;
/** Less time than this left: do not start the upload, leave it to the retry job. */
export const MIN_BRIDGE_MS = 5_000;

type Limits = { maxBytes: number; bridgeMs: number; downloadMs: number; budgetMs: number | null };

const LIMITS: Record<ReportSavePath, Limits> = {
  webhook: { maxBytes: WEBHOOK_MAX_FILE_BYTES, bridgeMs: WEBHOOK_BRIDGE_TIMEOUT_MS, downloadMs: 15_000, budgetMs: WEBHOOK_BUDGET_MS },
  // The cron passes a deadline, which cuts these down to what its run has left.
  retry: { maxBytes: RETRY_MAX_FILE_BYTES, bridgeMs: SAVE_FILE_TIMEOUT_MS, downloadMs: 30_000, budgetMs: null },
  manual: { maxBytes: MAX_FILE_BYTES, bridgeMs: SAVE_FILE_TIMEOUT_MS, downloadMs: 30_000, budgetMs: null },
};

export function savePath(input: Pick<ReportSaveInput, "path" | "requireLead">): ReportSavePath {
  if (input.path === "webhook" || input.path === "retry" || input.path === "manual") return input.path;
  return input.requireLead ? "webhook" : "manual";
}

/** PURE. How long a step may take: its own cap, cut to what is left before the deadline. */
export function stepTimeout(capMs: number, now: number, deadline: number): number {
  return Math.max(0, Math.min(capMs, deadline - now));
}

// ── Names ───────────────────────────────────────────────────────────────────

const MIME_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "image/gif": ".gif",
  "application/pdf": ".pdf",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "text/plain": ".txt",
};

const baseMime = (m: string | undefined) => String(m ?? "").split(";")[0].trim().toLowerCase();

/**
 * "Report · <IST date she sent it> · <her file's name, or photo><extension>".
 *
 * WhatsApp photos carry no name, so they are "photo". The extension follows
 * the file's real type, so "scan.jpeg" sent as a JPEG is "scan.jpg" and a PDF
 * she named "TSH" still opens as one. The name is capped so the extension
 * survives the bridge's 120-character limit. No date when the time is unknown:
 * "undated" rather than filed under a day she did not send it (lib/drive).
 */
export function reportFileName(input: { ts?: string; filename?: string; mime?: string }): string {
  const original = String(input.filename ?? "").replace(/[\\/\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  const m = /^(.*?)(\.[A-Za-z0-9]{1,5})?$/.exec(original);
  const stem = (m?.[1] ?? original).trim().slice(0, 80) || "photo";
  const ext = MIME_EXT[baseMime(input.mime)] ?? (m?.[2] ?? "").toLowerCase();
  return `Report · ${istDate(input.ts ?? "")} · ${stem}${ext}`;
}

const MEDIA_KINDS = new Set(["image", "document", "audio", "video", "sticker"]);

function mediaKind(kind: string | undefined, mime: string): string {
  const k = String(kind ?? "").trim().toLowerCase();
  if (MEDIA_KINDS.has(k)) return k;
  return mime.startsWith("image/") ? "image" : "document";
}

/** The WhatsApp message's time in epoch ms, or null when it has none. */
const msOf = (ts: string | undefined): number | null => {
  const at = Date.parse(String(ts ?? ""));
  return Number.isFinite(at) ? at : null;
};

// ── Funnel leads ────────────────────────────────────────────────────────────

/** The sheet hands numbers back as "9876543210.0"; read the way lib/lead-sheet's matcher does. */
const sheetPhone10 = (v: string) => String(v ?? "").replace(/\.0$/, "").replace(/\D/g, "").slice(-10);

/**
 * PURE. The Leads sheet's Name and Phone columns (header at index 0) to a map
 * of last 10 digits to her newest non-empty name. One woman is routinely
 * several rows, written by the quiz, the payment webhook and the Cal.com
 * scenario; the newest row carries the freshest details (as lib/metrics).
 */
export function leadsFromColumns(names: string[], phones: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 1; i < phones.length; i++) {
    const phone = sheetPhone10(phones[i]);
    if (phone.length !== 10) continue;
    out.set(phone, String(names[i] ?? "").trim() || out.get(phone) || "");
  }
  return out;
}

/**
 * Every funnel lead's number and name, from two columns of the Leads sheet.
 * Every writer (quiz, webinar, booking, payment) puts the phone in the column
 * the payment webhook matches on, and the name in the one the welcome email
 * reads, so both come from lib/lead-sheet rather than from a header search.
 * Imported lazily: lib/lead-sheet and the admin Sheets client load googleapis,
 * which the unit tests never need.
 */
export async function readFunnelLeads(): Promise<Map<string, string>> {
  const [{ getSheetsClient }, { LEAD_COLUMNS, MATCH_COLUMNS, SHEET_NAME, colLetter }] = await Promise.all([
    import("@/app/api/admin/_lib"),
    import("@/lib/lead-sheet"),
  ]);
  const nameAt = LEAD_COLUMNS.find((c) => c.key === "name")?.pin;
  if (nameAt == null) throw new Error("lib/lead-sheet no longer pins the Name column");
  const wanted = [nameAt, MATCH_COLUMNS.phone];
  const { sheets, sheetId } = await getSheetsClient();
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: sheetId,
    majorDimension: "COLUMNS",
    ranges: wanted.map((i) => `${SHEET_NAME}!${colLetter(i)}:${colLetter(i)}`),
  });
  // valueRanges come back in the order the ranges were asked for.
  const [names, phones] = wanted.map((_, k) =>
    ((res.data.valueRanges?.[k]?.values?.[0] as unknown[] | undefined) ?? []).map((v) => String(v ?? "")),
  );
  return leadsFromColumns(names, phones);
}

// ── Cal.com ─────────────────────────────────────────────────────────────────

/** One good Cal.com read serves every save for this long: a webhook request, and the pages she sends together. */
export const CAL_CACHE_MS = 60_000;
const CAL_TIMEOUT_MS = 5_000;

/**
 * The resolved list, never a pending promise: a promise one request started
 * must not be awaited by another (Workers ties I/O to the request that made it).
 */
let calCache: { at: number; list: UpcomingBooking[] } | null = null;

/** Cal.com's upcoming bookings (lib/precall-story), or null when they cannot be read. Never throws. */
async function upcomingBookings(): Promise<UpcomingBooking[] | null> {
  if (calCache && Date.now() - calCache.at < CAL_CACHE_MS) return calCache.list;
  try {
    const { readUpcomingCalBookings } = await import("@/lib/precall-story");
    const list = await readUpcomingCalBookings({ apiKey: process.env.CAL_API_KEY, timeoutMs: CAL_TIMEOUT_MS });
    // Only a good read is kept: after a failure the next save asks again.
    if (list) calCache = { at: Date.now(), list };
    return list;
  } catch (err) {
    logged("Cal.com read")(err);
    return null;
  }
}

/**
 * PURE. Her booking among Cal.com's, by the last 10 digits of any phone the
 * booker gave (UpcomingBooking.phones). One with a name wins: it names her folder.
 */
export function bookingFor(bookings: readonly UpcomingBooking[] | null | undefined, phone10: string): UpcomingBooking | null {
  if (!bookings || phone10.length !== 10) return null;
  const hers = bookings.filter((b) => Array.isArray(b.phones) && b.phones.includes(phone10));
  return hers.find((b) => String(b.name ?? "").trim()) ?? hers[0] ?? null;
}

/** The folder name for a number found in neither place: the bridge makes "Unmatched · <10 digits>". */
export const UNMATCHED_NAME = "Unmatched";

type Matched = { name: string; match: ReportMatch } | { failed: "lead_check_failed"; detail: string };

/**
 * Whose report this is, for her folder's name: her Leads name, else her
 * Cal.com attendee name, else "Unmatched". `given` (her WhatsApp profile name)
 * fills in only for a lead or a booking with no name. Cal.com is read only
 * when the Leads sheet has no name for her.
 */
async function matchNumber(phone: string, given: string, d: ReportSaveDeps): Promise<Matched> {
  let leads: Map<string, string> | null = null;
  let detail = "";
  try {
    leads = await d.leads();
  } catch (err) {
    logged("Leads sheet read")(err);
    detail = errText(err);
  }
  const leadName = leads?.get(phone) ?? "";
  if (leadName) return { name: leadName, match: "lead" };

  // Fail open: Cal.com unreadable matches nobody, and the save goes on.
  const bookings = await d.calBookings().catch((err) => logged("Cal.com read")(err));
  const booking = bookingFor(bookings, phone);
  const bookedName = String(booking?.name ?? "").trim();
  if (leads?.has(phone)) return { name: bookedName || given, match: "lead" };
  if (booking) return { name: bookedName || given, match: "booking" };
  // Unconfirmed is not unmatched: a sheet hiccup must not file a lead's
  // report under "Unmatched". It stays pending for the retry job.
  if (!leads) return { failed: "lead_check_failed", detail };
  return { name: UNMATCHED_NAME, match: "unmatched" };
}

// ── D1 ──────────────────────────────────────────────────────────────────────

/**
 * Same schema as migrations/0005_drive_files.sql plus 0015_drive_files_index.sql
 * (a test holds them together). A table 0005 made gets the 0015 columns from
 * ensureTable, one ALTER at a time.
 */
export const DRIVE_FILES_DDL = [
  `CREATE TABLE IF NOT EXISTS drive_files (
    media_id    TEXT PRIMARY KEY,
    phone_key   TEXT NOT NULL,
    kind        TEXT NOT NULL,
    file_id     TEXT NOT NULL,
    url         TEXT NOT NULL,
    saved_at    INTEGER NOT NULL,
    file_name   TEXT,
    mime        TEXT,
    received_at INTEGER,
    message_id  TEXT,
    folder_id   TEXT
  )`,
  "CREATE INDEX IF NOT EXISTS idx_drive_files_phone ON drive_files (phone_key)",
  "CREATE INDEX IF NOT EXISTS idx_drive_files_saved ON drive_files (saved_at)",
];

/** The columns migrations/0015 records (this code adds them; the file must never ALTER), in its order, for a table 0005 made. */
export const DRIVE_FILES_ADDED_COLUMNS: readonly (readonly [string, string])[] = [
  ["file_name", "TEXT"],
  ["mime", "TEXT"],
  ["received_at", "INTEGER"],
  ["message_id", "TEXT"],
  ["folder_id", "TEXT"],
];

const ALL_COLUMNS = "media_id, phone_key, kind, file_id, url, saved_at, file_name, mime, received_at, message_id, folder_id";

/** D1 caps bound parameters per query at 100. */
const IN_CHUNK = 50;

const ready = new WeakSet<D1Database>();

/** SQLite's own words for a column that is already there, however D1 wraps them. */
const isDuplicateColumn = (err: unknown) => /duplicate column/i.test(errText(err));

/**
 * Once per isolate (per binding), so the feature works before either
 * migration is applied. On a table 0005 made, the 0015 columns are added one
 * ALTER at a time; a column another isolate (or the migration) added first is
 * "duplicate column", which is the state wanted, so it is not an error. A
 * failure is not remembered: the next call tries again.
 */
async function ensureTable(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  await db.batch(DRIVE_FILES_DDL.map((sql) => db.prepare(sql)));
  let have: Set<string> | null = null;
  try {
    const info = await db.prepare("PRAGMA table_info(drive_files)").all<{ name: string }>();
    have = new Set(info.results.map((c) => String(c.name)));
  } catch {
    have = null; // unknown: try every ALTER and let "duplicate column" answer
  }
  for (const [name, type] of DRIVE_FILES_ADDED_COLUMNS) {
    if (have?.has(name)) continue;
    try {
      await db.prepare(`ALTER TABLE drive_files ADD COLUMN ${name} ${type}`).run();
    } catch (err) {
      if (!isDuplicateColumn(err)) throw err;
    }
  }
  ready.add(db);
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

const params = (n: number) => Array.from({ length: n }, (_, i) => `?${i + 1}`).join(", ");

/** What every row carries about the report, whatever became of it. */
type RowFacts = {
  mediaId: string;
  phoneKey: string;
  fileName: string;
  mime: string | null;
  receivedAt: number | null;
  messageId: string | null;
};

type PriorRow = { kind: string; file_id: string; url: string };

/**
 * The row this media id already has, if any. With `claim`, the same round
 * trip also writes 'pending:started' where there is no row yet: the webhook's
 * marker, so an after() Cloudflare stops halfway is still a row the retry job
 * finds. The read runs first, so it sees the table as it was.
 */
async function priorRow(db: D1Database, f: RowFacts, at: number, claim: boolean): Promise<PriorRow | null> {
  await ensureTable(db);
  const read = db.prepare("SELECT kind, file_id, url FROM drive_files WHERE media_id = ?1").bind(f.mediaId);
  if (!claim) return read.first<PriorRow>();
  const [found] = await db.batch<PriorRow>([
    read,
    db
      .prepare(
        `INSERT INTO drive_files (${ALL_COLUMNS}) VALUES (?1, ?2, 'pending:started', '', '', ?3, ?4, ?5, ?6, ?7, NULL)
         ON CONFLICT(media_id) DO NOTHING`,
      )
      .bind(f.mediaId, f.phoneKey, at, f.fileName, f.mime, f.receivedAt, f.messageId),
  ]);
  return found?.results?.[0] ?? null;
}

/** The index columns, written as given and never erased by a later write that knows less. */
const KEEP_FACTS = `file_name = COALESCE(?7, drive_files.file_name), mime = COALESCE(?8, drive_files.mime),
  received_at = COALESCE(?9, drive_files.received_at), message_id = COALESCE(?10, drive_files.message_id),
  folder_id = COALESCE(?11, drive_files.folder_id)`;

const factParams = (f: RowFacts, folderId: string | null = null) => [f.fileName, f.mime, f.receivedAt, f.messageId, folderId];

async function recordSaved(
  db: D1Database,
  row: RowFacts & { kind: string; fileId: string; url: string; folderId: string | null; at: number },
): Promise<void> {
  await ensureTable(db);
  await db
    .prepare(
      `INSERT INTO drive_files (${ALL_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
       ON CONFLICT(media_id) DO UPDATE SET phone_key = ?2, kind = ?3, file_id = ?4, url = ?5, saved_at = ?6, ${KEEP_FACTS}`,
    )
    .bind(row.mediaId, row.phoneKey, row.kind, row.fileId, row.url, row.at, ...factParams(row, row.folderId))
    .run();
}

/** A media id that can never be saved, so the retry job stops spending a call on it. Never downgrades a saved row. */
async function recordSkip(db: D1Database, row: RowFacts & { reason: string; at: number }): Promise<void> {
  await ensureTable(db);
  await db
    .prepare(
      `INSERT INTO drive_files (${ALL_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
       ON CONFLICT(media_id) DO UPDATE SET kind = ?3, saved_at = ?6, ${KEEP_FACTS} WHERE drive_files.url = ''`,
    )
    // No Drive file: file_id and url are empty, which is what every reader of a saved file checks.
    .bind(row.mediaId, row.phoneKey, `skip:${row.reason}`, "", "", row.at, ...factParams(row))
    .run();
}

/**
 * A save that missed, for the retry job and the admin screens. Never
 * downgrades a saved row, and never reopens a skip (final, like
 * media_expired); a manual press on a skipped one tries again without it.
 */
async function recordPending(db: D1Database, row: RowFacts & { reason: string; at: number }): Promise<void> {
  await ensureTable(db);
  await db
    .prepare(
      `INSERT INTO drive_files (${ALL_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
       ON CONFLICT(media_id) DO UPDATE SET kind = ?3, saved_at = ?6, ${KEEP_FACTS}
       WHERE drive_files.url = '' AND drive_files.kind NOT LIKE 'skip:%'`,
    )
    .bind(row.mediaId, row.phoneKey, `pending:${row.reason}`, "", "", row.at, ...factParams(row))
    .run();
}

/** A 'pending:started' younger than this is a webhook save still running, not a miss. */
export const IN_FLIGHT_MS = 2 * 60 * 1000;

type RowState = "saved" | "skip" | "pending" | "inflight";

function stateOf(r: { kind: string; url: string; saved_at: number }, now: number): RowState {
  if (r.url) return "saved";
  const kind = String(r.kind ?? "");
  if (!kind.startsWith("pending:")) return "skip";
  return kind === "pending:started" && now - Number(r.saved_at) < IN_FLIGHT_MS ? "inflight" : "pending";
}

/** Where each of these media ids stands; one with no row is absent. */
async function rowStates(db: D1Database, mediaIds: string[], now: number): Promise<Map<string, RowState>> {
  const out = new Map<string, RowState>();
  const ids = [...new Set(mediaIds.filter(Boolean))];
  if (!ids.length) return out;
  await ensureTable(db);
  for (const part of chunks(ids, IN_CHUNK)) {
    const res = await db
      .prepare(`SELECT media_id, kind, url, saved_at FROM drive_files WHERE media_id IN (${params(part.length)})`)
      .bind(...part)
      .all<{ media_id: string; kind: string; url: string; saved_at: number }>();
    for (const r of res.results) out.set(r.media_id, stateOf(r, now));
  }
  return out;
}

/** Misses the retry job has to do: pending rows for messages inside the window, not still in flight. */
async function countPending(db: D1Database, from: number, now: number): Promise<number> {
  await ensureTable(db);
  const r = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM drive_files
       WHERE url = '' AND kind LIKE 'pending:%' AND COALESCE(received_at, saved_at) >= ?1
         AND NOT (kind = 'pending:started' AND saved_at > ?2)`,
    )
    .bind(from, now - IN_FLIGHT_MS)
    .first<{ n: number }>();
  return Number(r?.n ?? 0);
}

/** Pending rows older than this whose message is not in the tab are retired. */
const UNREACHABLE_GRACE_MS = 60 * 60 * 1000;

async function retireUnreachable(db: D1Database, reachable: ReadonlySet<string>, now: number): Promise<number> {
  const res = await db
    .prepare(
      `SELECT media_id FROM drive_files
       WHERE url = '' AND kind LIKE 'pending:%' AND COALESCE(received_at, saved_at) >= ?1 AND saved_at < ?2`,
    )
    .bind(now - BACKFILL_WINDOW_MS, now - UNREACHABLE_GRACE_MS)
    .all<{ media_id: string }>();
  let n = 0;
  for (const r of res.results ?? []) {
    if (reachable.has(r.media_id)) continue;
    await db
      .prepare(`UPDATE drive_files SET kind = 'skip:not_in_messages' WHERE media_id = ?1 AND url = '' AND kind LIKE 'pending:%'`)
      .bind(r.media_id)
      .run();
    n++;
  }
  return n;
}

function logged(what: string) {
  return (err: unknown): null => {
    console.error(`[report-save] ${what} failed:`, errText(err));
    return null;
  };
}

// ── Save one ────────────────────────────────────────────────────────────────

/** Final for this media id: recorded as a skip, so the retry job does not try it again. */
const PERMANENT = new Set(["media_expired", "too_large"]);

const HINTS: Record<string, string> = {
  bad_input: "A WhatsApp media id and her 10-digit number are needed.",
  whatsapp_not_configured: "WHATSAPP_TOKEN is not set on the worker, so the file cannot be fetched from WhatsApp.",
  token_rejected: "WhatsApp refused the access token.",
  media_expired: "WhatsApp no longer has this file. It keeps them for about 30 days, so ask her to send it again.",
  media_lookup_failed: "WhatsApp would not look the file up. Press it again.",
  media_download_failed: "The file did not download from WhatsApp. Press it again.",
  media_timeout: "WhatsApp was too slow sending the file. Press it again.",
  deferred_large: "Over 8 MB, too big to copy while answering WhatsApp. The retry job copies it within 15 minutes (up to 10 MB; bigger ones need the Save to Drive button).",
  out_of_time: "There was not enough time left to copy it. The retry job tries again within 15 minutes.",
};

/** Meta's status is worth showing only where the hint cannot already say what went wrong. */
const SHOW_STATUS = new Set(["media_lookup_failed", "media_download_failed"]);

function failed(reason: string, status?: number): Failure {
  if (reason === "too_large") return { saved: false, reason, hint: bridgeHint(new BridgeError("too_large")) };
  const hint = HINTS[reason] ?? reason;
  return { saved: false, reason, hint: status && SHOW_STATUS.has(reason) ? `${hint} (HTTP ${status})` : hint };
}

/**
 * Her report into her Drive folder. `deps` exists for the tests; every caller
 * in the app passes only the input.
 */
export async function saveReportFromWhatsApp(
  input: ReportSaveInput,
  deps: Partial<ReportSaveDeps> = {},
): Promise<ReportSaveResult> {
  const d: ReportSaveDeps = { ...DEFAULT_DEPS, ...deps };
  try {
    return await saveOne(input, d);
  } catch (err) {
    logged("save")(err);
    return { saved: false, reason: "error", hint: `Saving failed: ${errText(err)}` };
  }
}

async function saveOne(input: ReportSaveInput, d: ReportSaveDeps): Promise<ReportSaveResult> {
  const mediaId = String(input.mediaId ?? "").trim();
  const phone = digits10(input.phone);
  if (!isMediaId(mediaId) || phone.length !== 10) return failed("bad_input");

  const path = savePath(input);
  const lim = LIMITS[path];
  const started = d.now();
  const deadline = Math.min(
    typeof input.deadline === "number" && Number.isFinite(input.deadline) ? input.deadline : Infinity,
    lim.budgetMs == null ? Infinity : started + lim.budgetMs,
  );

  const sentMime = baseMime(input.mime);
  let facts: RowFacts = {
    mediaId,
    phoneKey: await hashKey(`p:${phone}`),
    fileName: reportFileName({ ts: input.ts, filename: input.filename, mime: sentMime }),
    mime: sentMime || null,
    receivedAt: msOf(input.ts),
    messageId: String(input.messageId ?? "").trim() || null,
  };

  const db = await d.db();
  // Every miss leaves a row the retry job and the admin screens can see.
  const pend = async (res: Failure): Promise<Failure> => {
    if (!db) return res;
    await recordPending(db, { ...facts, reason: res.reason, at: d.now() }).catch(logged("D1 write"));
    return { ...res, pending: true };
  };
  const skip = async (res: Failure): Promise<Failure> => {
    if (db) await recordSkip(db, { ...facts, reason: res.reason, at: d.now() }).catch(logged("D1 write"));
    return res;
  };

  // Already in her folder: hand back the link and download nothing. Webhook
  // redeliveries and a second press of the button both end here.
  if (db) {
    const prior = await priorRow(db, facts, started, path === "webhook").catch(logged("D1 read"));
    if (prior?.url) return { saved: true, url: prior.url, fileId: prior.file_id, created: false };
    // A skip is final for the automatic paths; his press tries again.
    if (prior && path !== "manual" && String(prior.kind).startsWith("skip:")) return failed(String(prior.kind).slice(5));
  }

  try {
    const cfg = await d.config();
    if (cfg.missing.length) {
      return pend({ saved: false, reason: "not_configured", hint: bridgeHint(new BridgeError("not_configured", cfg.missing.join(", "))) });
    }

    let name = String(input.name ?? "");
    let match: ReportMatch = "given";
    if (path !== "manual") {
      const m = await matchNumber(phone, name, d);
      if ("failed" in m) return pend({ saved: false, reason: m.failed, hint: `Could not read the Leads sheet: ${m.detail}` });
      // When this save creates her folder, it should read as his notes and her summary will.
      name = m.name;
      match = m.match;
    }

    const token = d.token();
    if (!token) return pend(failed("whatsapp_not_configured"));

    if (deadline - d.now() < MIN_DOWNLOAD_START_MS) return pend(failed("out_of_time"));
    let got: MediaDownload | null = await downloadMedia(mediaId, token, {
      maxBytes: lim.maxBytes,
      fetchImpl: d.fetchImpl,
      // Whatever the download leaves, the upload needs at least MIN_BRIDGE_MS of.
      timeoutMs: stepTimeout(lim.downloadMs, d.now(), deadline - MIN_BRIDGE_MS),
    });
    if (!got.ok) {
      if (got.reason === "media_expired") return skip(failed("media_expired"));
      if (got.reason === "too_large") {
        // Over the webhook's 8 MB: the retry job takes up to RETRY_MAX_FILE_BYTES.
        // Over the retry job's own ceiling: final for the cron (the manual
        // button, up to 20 MB, can still save it).
        return lim.maxBytes < RETRY_MAX_FILE_BYTES ? pend(failed("deferred_large")) : skip(failed("too_large"));
      }
      return pend(failed(got.reason, got.status));
    }

    const mimeType = baseMime(got.mimeType) || sentMime || "application/octet-stream";
    facts = { ...facts, fileName: reportFileName({ ts: input.ts, filename: input.filename, mime: mimeType }), mime: mimeType };
    if (deadline - d.now() < MIN_BRIDGE_MS) return pend(failed("out_of_time"));
    // A view of the downloaded bytes, not a copy: a report can be 20 MB. The
    // bytes are let go before the upload builds its own copies of the text.
    const base64 = Buffer.from(got.bytes.buffer, got.bytes.byteOffset, got.bytes.byteLength).toString("base64");
    got = null;

    let file: Awaited<ReturnType<typeof saveClientFile>>;
    try {
      file = await d.saveFile(
        { name, phone, fileName: facts.fileName, mimeType, base64, dedupeKey: `wa:${mediaId}` },
        cfg,
        { fetchImpl: d.fetchImpl, timeoutMs: stepTimeout(lim.bridgeMs, d.now(), deadline) },
      );
    } catch (err) {
      if (!(err instanceof BridgeError)) throw err;
      const res: Failure = { saved: false, reason: err.code, hint: bridgeHint(err) };
      return err.code === "too_large" ? skip(res) : pend(res);
    }

    // The file is in her folder whatever happens next. A lost row costs one
    // repeat download later, never a second file.
    if (db) {
      await recordSaved(db, {
        ...facts, kind: mediaKind(input.kind, mimeType), fileId: file.id, url: file.url, folderId: file.folderId ?? null, at: d.now(),
      }).catch(logged("D1 write"));
      // Queued for the report reader (lib/jobs/report-read), which runs in the five-minute poll.
      await queueReportRead(db, {
        phoneKey: facts.phoneKey, fileId: file.id, mediaId, mime: mimeType, receivedAt: facts.receivedAt, now: d.now(),
      }).catch(logged("D1 queue"));
    }
    return { saved: true, url: file.url, fileId: file.id, created: file.created, match };
  } catch (err) {
    logged("save")(err);
    return pend({ saved: false, reason: "error", hint: `Saving failed: ${errText(err)}` });
  }
}

// ── Read back ───────────────────────────────────────────────────────────────

type DbDeps = { db?: () => Promise<D1Database | null> };

/** Saved files by WhatsApp media id — for the inbox's "In Drive" link. */
export async function savedReportsFor(
  mediaIds: string[],
  deps: DbDeps = {},
): Promise<Map<string, { url: string; savedAt: number }>> {
  const out = new Map<string, { url: string; savedAt: number }>();
  const ids = [...new Set(mediaIds.map((s) => String(s ?? "").trim()).filter(Boolean))];
  if (!ids.length) return out;
  try {
    const db = await (deps.db ?? getLedgerDb)();
    if (!db) return out;
    await ensureTable(db);
    for (const part of chunks(ids, IN_CHUNK)) {
      const res = await db
        .prepare(`SELECT media_id, url, saved_at FROM drive_files WHERE url <> '' AND media_id IN (${params(part.length)})`)
        .bind(...part)
        .all<{ media_id: string; url: string; saved_at: number }>();
      for (const r of res.results) out.set(r.media_id, { url: r.url, savedAt: Number(r.saved_at) });
    }
  } catch (err) {
    logged("D1 read")(err);
  }
  return out;
}

/** Saved reports by phone (key = last 10 digits) — for the "Report" chip on Today. */
export async function savedReportsForPhones(
  phones: string[],
  deps: DbDeps = {},
): Promise<Map<string, { url: string; savedAt: number; count: number; mediaId: string }>> {
  const out = new Map<string, { url: string; savedAt: number; count: number; mediaId: string }>();
  const unique = [...new Set(phones.map(digits10).filter((p) => p.length === 10))];
  if (!unique.length) return out;
  try {
    const db = await (deps.db ?? getLedgerDb)();
    if (!db) return out;
    const byKey = new Map<string, string>();
    for (const p of unique) byKey.set(await hashKey(`p:${p}`), p);
    await ensureTable(db);
    for (const part of chunks([...byKey.keys()], IN_CHUNK)) {
      const res = await db
        .prepare(`SELECT phone_key, media_id, url, saved_at FROM drive_files WHERE url <> '' AND phone_key IN (${params(part.length)})`)
        .bind(...part)
        .all<{ phone_key: string; media_id: string; url: string; saved_at: number }>();
      for (const r of res.results) {
        const phone = byKey.get(r.phone_key);
        if (!phone) continue;
        const savedAt = Number(r.saved_at);
        const prev = out.get(phone);
        // The chip opens her newest report and says how many there are; the
        // newest one's media id is what "Read with Claude" reads.
        if (!prev) out.set(phone, { url: r.url, savedAt, count: 1, mediaId: r.media_id });
        else out.set(phone, savedAt >= prev.savedAt ? { url: r.url, savedAt, count: prev.count + 1, mediaId: r.media_id } : { ...prev, count: prev.count + 1 });
      }
    }
  } catch (err) {
    logged("D1 read")(err);
  }
  return out;
}

/**
 * Reports she sent that are not in Drive yet, by her last 10 digits: rows the
 * retry job is still working on ('pending:<reason>'). The desk opens the newest
 * one straight from WhatsApp through /api/admin/media, so he can read it before
 * the Drive copy lands. Read-only; a D1 failure gives an empty map, as above.
 */
export async function unsavedReportsForPhones(
  phones: string[],
  deps: DbDeps = {},
): Promise<Map<string, { mediaId: string; count: number }>> {
  const out = new Map<string, { mediaId: string; count: number; at: number }>();
  const unique = [...new Set(phones.map(digits10).filter((p) => p.length === 10))];
  if (!unique.length) return out;
  try {
    const db = await (deps.db ?? getLedgerDb)();
    if (!db) return out;
    const byKey = new Map<string, string>();
    for (const p of unique) byKey.set(await hashKey(`p:${p}`), p);
    await ensureTable(db);
    for (const part of chunks([...byKey.keys()], IN_CHUNK)) {
      const res = await db
        .prepare(
          `SELECT phone_key, media_id, COALESCE(received_at, saved_at) AS at FROM drive_files
            WHERE url = '' AND kind LIKE 'pending:%' AND phone_key IN (${params(part.length)})`,
        )
        .bind(...part)
        .all<{ phone_key: string; media_id: string; at: number }>();
      for (const r of res.results) {
        const phone = byKey.get(r.phone_key);
        if (!phone) continue;
        const at = Number(r.at);
        const prev = out.get(phone);
        if (!prev) out.set(phone, { mediaId: r.media_id, count: 1, at });
        else out.set(phone, at >= prev.at ? { mediaId: r.media_id, count: prev.count + 1, at } : { ...prev, count: prev.count + 1 });
      }
    }
  } catch (err) {
    logged("D1 read")(err);
  }
  return out;
}

/** Her newest saved report and the WhatsApp media id it was copied from. */
export type NewestReport = { mediaId: string; url: string; savedAt: number; count: number };

/**
 * Her newest saved report, by the time it was saved, with the media id it came
 * from: the pre-call card hands that id to the report reader
 * slot (app/admin/PrecallTools; empty since 9-Dec-2026), since the bridge
 * only ever writes to his Drive and the media id is how the file is fetched.
 * `count` is how many she has saved, so the card can say this was the newest.
 * Null when she has none, or off Cloudflare. A D1 failure THROWS, unlike the
 * chip readers above: "she sent no report" and "the lookup broke" must not
 * read the same to him.
 */
export async function newestReportFor(phone: string, deps: DbDeps = {}): Promise<NewestReport | null> {
  const p = digits10(phone);
  if (p.length !== 10) return null;
  const db = await (deps.db ?? getLedgerDb)();
  if (!db) return null;
  await ensureTable(db);
  const res = await db
    .prepare("SELECT media_id, url, saved_at FROM drive_files WHERE url <> '' AND phone_key = ?1 ORDER BY saved_at DESC, media_id DESC")
    .bind(await hashKey(`p:${p}`))
    .all<{ media_id: string; url: string; saved_at: number }>();
  const top = res.results[0];
  return top ? { mediaId: top.media_id, url: top.url, savedAt: Number(top.saved_at), count: res.results.length } : null;
}

// ── The index, for the CRM ──────────────────────────────────────────────────

/** One drive_files row as GET /api/admin/reports hands it out. Her number only as its hash. */
export type ReportIndexRow = {
  mediaId: string;
  phoneKey: string;
  fileName: string | null;
  mime: string | null;
  /** The WhatsApp message's time, epoch ms. */
  receivedAt: number | null;
  messageId: string | null;
  driveFileId: string | null;
  driveUrl: string | null;
  folderId: string | null;
  /** "saved", "pending:<reason>" or "skip:<reason>". */
  status: string;
  /** When the row was last written (saved, or last tried), epoch ms. */
  savedAt: number;
};

export const REPORTS_PAGE_DEFAULT = 100;
export const REPORTS_PAGE_MAX = 500;

/**
 * Rows written at or after `since` (savedAt, inclusive), oldest first, at most
 * `limit`. A pending row that is later saved is written again, so a reader
 * that keeps the newest savedAt it has seen picks the change up; the row at
 * that exact millisecond comes back once more, so key on mediaId. Null off
 * Cloudflare. A D1 failure throws, for the route to say so.
 */
export async function listReports(q: { since: number; limit: number }, deps: DbDeps = {}): Promise<ReportIndexRow[] | null> {
  const db = await (deps.db ?? getLedgerDb)();
  if (!db) return null;
  await ensureTable(db);
  const since = Number.isFinite(q.since) ? Math.max(0, Math.floor(q.since)) : 0;
  const limit = Math.min(REPORTS_PAGE_MAX, Math.max(1, Math.floor(Number.isFinite(q.limit) ? q.limit : REPORTS_PAGE_DEFAULT)));
  type Row = {
    media_id: string; phone_key: string; kind: string; file_id: string; url: string; saved_at: number;
    file_name: string | null; mime: string | null; received_at: number | null; message_id: string | null; folder_id: string | null;
  };
  const res = await db
    .prepare(`SELECT ${ALL_COLUMNS} FROM drive_files WHERE saved_at >= ?1 ORDER BY saved_at ASC, media_id ASC LIMIT ?2`)
    .bind(since, limit)
    .all<Row>();
  return res.results.map((r) => ({
    mediaId: r.media_id,
    phoneKey: r.phone_key,
    fileName: r.file_name ?? null,
    mime: r.mime ?? null,
    receivedAt: r.received_at == null ? null : Number(r.received_at),
    messageId: r.message_id ?? null,
    driveFileId: r.file_id || null,
    driveUrl: r.url || null,
    folderId: r.folder_id ?? null,
    status: r.url ? "saved" : String(r.kind),
    savedAt: Number(r.saved_at),
  }));
}

// ── Backfill ────────────────────────────────────────────────────────────────

/** Media ids expire after about 30 days; older than this there is nothing left to fetch. */
export const BACKFILL_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
/** Workers Free allows 50 subrequests per invocation and one save costs about 5. */
export const BACKFILL_BATCH = 8;
/** Stop starting saves after this long; the rest wait for the next press. */
export const BACKFILL_BUDGET_MS = 40_000;

const REPORT_KINDS = new Set(["image", "document"]);

/** The bridge or the token is broken, or time is up: every later save in the batch would fail the same way. */
const STOP = new Set([
  "not_configured", "whatsapp_not_configured", "token_rejected", "unauthorized", "script_not_configured",
  "already_paired", "folder_not_found", "not_json", "unreachable", "timeout", "out_of_time", "lead_check_failed",
]);

export type BackfillMessage = Pick<
  WaMessage,
  "ts" | "phone" | "direction" | "text" | "messageId" | "name" | "mediaId" | "mediaType" | "mediaMime" | "mediaName"
>;
export type BackfillItem = Required<
  Pick<ReportSaveInput, "mediaId" | "phone" | "name" | "messageId" | "mime" | "filename" | "kind" | "ts">
> & {
  /** Her words on the file, "" when none. */
  caption: string;
};

/** PURE. Inbound images and documents inside the window, one per media id, oldest first. */
export function inboundReports(messages: BackfillMessage[], now: number, windowMs = BACKFILL_WINDOW_MS): BackfillItem[] {
  const from = now - windowMs;
  const seen = new Set<string>();
  const rows: { at: number; item: BackfillItem }[] = [];
  for (const m of messages) {
    const mediaId = String(m.mediaId ?? "").trim();
    const at = Date.parse(String(m.ts ?? ""));
    if (m.direction !== "in" || !mediaId || !REPORT_KINDS.has(String(m.mediaType ?? "").toLowerCase())) continue;
    if (!Number.isFinite(at) || at < from) continue;
    // A webhook Meta redelivered is logged twice with the same media id.
    if (seen.has(mediaId)) continue;
    seen.add(mediaId);
    const kind = String(m.mediaType).toLowerCase();
    // With no caption the Messages tab keeps this label (lib/wa-webhook describe).
    const label = `[${m.mediaName || `${kind} attachment`}]`;
    rows.push({
      at,
      item: {
        mediaId, phone: m.phone, name: m.name, messageId: m.messageId,
        mime: m.mediaMime, filename: m.mediaName, kind, ts: m.ts,
        caption: m.text === label ? "" : m.text,
      },
    });
  }
  return rows.sort((a, b) => a.at - b.at).map((r) => r.item);
}

/**
 * PURE. The next batch, oldest first (the closest to expiring), at most `cap`.
 * Not finished in drive_files (saved, skipped, or a webhook save still in
 * flight), and either a miss already recorded (`pending`, whoever sent it) or
 * from a number that is a lead or has a Cal.com booking. A number found in
 * neither place gets a row the moment the webhook sees its file, so its
 * misses come back through `pending`; what it sent before that is left alone.
 * `eligible` counts the whole queue, so the caller can say how many are left.
 */
export function planBackfill(input: {
  messages: BackfillMessage[];
  leads: { has(phone10: string): boolean };
  /** Media ids with a drive_files row that is final or in flight. */
  finished: { has(mediaId: string): boolean };
  /** Media ids with a pending row: a save that was tried and missed. */
  pending?: { has(mediaId: string): boolean };
  /** Numbers (last 10 digits) with a Cal.com booking. */
  booked?: { has(phone10: string): boolean };
  now: number;
  windowMs?: number;
  cap?: number;
  /**
   * The cron: newest first, so one file that keeps failing (it is the oldest
   * every run) can never hold back the reports that came after it.
   */
  newestFirst?: boolean;
}): { batch: BackfillItem[]; eligible: number } {
  const queue = inboundReports(input.messages, input.now, input.windowMs).filter((r) => {
    if (input.finished.has(r.mediaId)) return false;
    const phone = digits10(r.phone);
    return Boolean(input.pending?.has(r.mediaId) || input.leads.has(phone) || input.booked?.has(phone));
  });
  if (input.newestFirst) queue.reverse();
  return { batch: queue.slice(0, input.cap ?? BACKFILL_BATCH), eligible: queue.length };
}

export type BackfillResult = { saved: number; skipped: number; remaining: number; error?: string; hint?: string };
export type BackfillDeps = ReportSaveDeps & { messages: () => Promise<BackfillMessage[]> };
export type BackfillOptions = {
  /** Most saves this call starts. Default BACKFILL_BATCH. */
  cap?: number;
  /**
   * Epoch ms by which the run must be over (the cron's). Saves stop starting
   * once too little is left, and each step's timeout is cut to fit. Without
   * it, saves start for BACKFILL_BUDGET_MS and the bridge may take 60 s.
   */
  deadline?: number;
};

/**
 * One run of the retry job: the next batch saved, in order. `skipped` counts
 * the ones tried that did not save. `remaining` is what is still to do after
 * this call; a report WhatsApp no longer has, or one over 20 MB, is recorded
 * as finished, so the count reaches 0 instead of retrying it forever.
 */
export async function backfillReports(deps: Partial<BackfillDeps> = {}, opts: BackfillOptions = {}): Promise<BackfillResult> {
  const d: BackfillDeps = {
    ...DEFAULT_DEPS,
    messages: async () => (await import("@/lib/wa-messages")).readMessages(),
    ...deps,
  };
  const nothing = (error: string, hint: string): BackfillResult => ({ saved: 0, skipped: 0, remaining: 0, error, hint });
  try {
    const cfg = await d.config();
    if (cfg.missing.length) return nothing("not_configured", bridgeHint(new BridgeError("not_configured", cfg.missing.join(", "))));
    // Without D1 nothing is remembered between runs, so the same batch would come back every time.
    const db = await d.db();
    if (!db) return nothing("no_ledger", "The backfill keeps its place in D1, which only the Cloudflare worker has.");

    const started = d.now();
    const [messages, leads] = await Promise.all([d.messages(), d.leads()]);
    const candidates = inboundReports(messages, started);
    const states = await rowStates(db, candidates.map((r) => r.mediaId), started);
    const finished = new Set<string>();
    const pending = new Set<string>();
    for (const [id, st] of states) (st === "pending" ? pending : finished).add(id);

    // One Cal.com read for the whole run, and only when a report waits on it:
    // to decide whether it is due, or to name a folder.
    let calOnce: Promise<UpcomingBooking[] | null> | null = null;
    const calBookings = () => (calOnce ??= d.calBookings().catch((err) => logged("Cal.com read")(err)));
    const open = candidates.filter((r) => !finished.has(r.mediaId) && !leads.has(digits10(r.phone)));
    const booked = new Set<string>();
    if (open.some((r) => !pending.has(r.mediaId))) {
      for (const b of (await calBookings()) ?? []) for (const p of b.phones ?? []) booked.add(p);
    }
    const plan = planBackfill({ messages, leads, finished, pending, booked, now: started, cap: opts.cap, newestFirst: opts.deadline != null });
    // A pending row whose message is not in the Messages tab can never be
    // retried from here; left pending it would make every 15-minute run read
    // the sheets for nothing. An hour's grace covers a tab write that lags.
    await retireUnreachable(db, new Set(candidates.map((r) => r.mediaId)), started).catch(logged("D1 unreachable sweep"));

    // One read of the sheet, Cal.com and the config for the whole batch, not one per save.
    const each: ReportSaveDeps = { ...d, config: async () => cfg, db: async () => db, leads: async () => leads, calBookings };
    const deadline = opts.deadline;
    let saved = 0;
    let skipped = 0;
    let settled = 0;
    let hint: string | undefined;
    for (const { caption, ...item } of plan.batch) {
      const timeUp = deadline != null ? deadline - d.now() < MIN_DOWNLOAD_START_MS : d.now() - started > BACKFILL_BUDGET_MS;
      if (timeUp) break;
      const r = await saveReportFromWhatsApp({ ...item, path: "retry", ...(deadline != null ? { deadline } : {}) }, each);
      if (r.saved) {
        saved++;
        settled++;
        // Her report is in (lib/wa-flow-state): the 6 h nudge and the 24 h
        // reminder's report line stop asking for it. The webhook stamps the
        // saves that finish there; this covers the ones that finished here.
        // Not every saved file is her report (lib/photo-kind). This job does
        // not check when her call is, so a photo whose caption says nothing
        // counts as her report even after the call. The webhook does check.
        const kind = photoKind({ caption, filename: item.filename, flow: null, booking: null, now: d.now() });
        if (countsAsReport(kind, caption)) await markReportReceived(await d.db().catch(() => null), item.phone, d.now()).catch(() => "unclaimed");
        continue;
      }
      skipped++;
      if (PERMANENT.has(r.reason)) settled++;
      hint = r.hint;
      if (STOP.has(r.reason)) break;
    }
    return { saved, skipped, remaining: plan.eligible - settled, ...(hint ? { hint } : {}) };
  } catch (err) {
    return nothing("backfill_failed", errText(err));
  }
}

// ── The retry job, on the 15-minute cron ────────────────────────────────────

/**
 * The cron run must be over by its start plus this. Its scheduled handler
 * hands the work to ctx.waitUntil, which Cloudflare allows 30 s; a save the
 * run cannot finish stays pending for the next one.
 */
export const REPORT_RETRY_BUDGET_MS = 27_000;
/**
 * With nothing pending the job does not read the sheets, except on the run
 * at the top of every SWEEP_EVERY_HOURS-th hour (UTC): a full sweep for
 * anything no webhook ever got to (an after() that died before its first D1
 * write, or a report from before this job existed). Reading the Messages tab
 * every 15 minutes for nothing would spend the 10 ms CPU budget for nothing.
 */
export const SWEEP_EVERY_HOURS = 6;

/** Workers Free: 50 subrequests to the internet per invocation (D1 has its own, larger allowance). */
const EXTERNAL_SUBREQUESTS = 50;
const EXTERNAL_HEADROOM = 4;
/** A run's own reads: the Messages tab and the Leads columns (each with its token fetch), and Cal.com. */
export const RETRY_FIXED_SUBREQUESTS = 5;
/** Per save: the Graph lookup and download, the bridge POST and the redirect it answers with. */
export const RETRY_SAVE_SUBREQUESTS = 4;

/** PURE. Saves the run can afford after what the cron has already spent of the invocation's 50. */
export function reportRetryCap(externalUsed: number): number {
  const left = EXTERNAL_SUBREQUESTS - EXTERNAL_HEADROOM - Math.max(0, externalUsed) - RETRY_FIXED_SUBREQUESTS;
  return Math.max(0, Math.min(BACKFILL_BATCH, Math.floor(left / RETRY_SAVE_SUBREQUESTS)));
}

/** PURE. The run that also sweeps: the first quarter hour of every SWEEP_EVERY_HOURS-th hour, UTC. */
export function isSweepRun(now: number): boolean {
  const t = new Date(now);
  return t.getUTCHours() % SWEEP_EVERY_HOURS === 0 && t.getUTCMinutes() < 15;
}

export type ReportRetryRun =
  | { ran: false; why: "idle" | "no_ledger" | "no_budget" | "failed"; pending: number; detail?: string }
  | ({ ran: true; why: "pending" | "sweep"; pending: number } & BackfillResult);

/**
 * The retry job, from /api/cron/meta-retry after its own work. Runs the
 * backfill when D1 holds a miss to retry, or on a sweep run; within the
 * cron's subrequests and time. Never throws.
 */
export async function runReportRetry(
  opts: { startedAt: number; externalUsed: number },
  deps: Partial<BackfillDeps> = {},
): Promise<ReportRetryRun> {
  const now = deps.now ?? DEFAULT_DEPS.now;
  let pending = 0;
  try {
    const db = await (deps.db ?? DEFAULT_DEPS.db)();
    if (!db) return { ran: false, why: "no_ledger", pending };
    const at = now();
    pending = await countPending(db, at - BACKFILL_WINDOW_MS, at);
    const sweep = isSweepRun(at);
    if (!pending && !sweep) return { ran: false, why: "idle", pending };
    const cap = reportRetryCap(opts.externalUsed);
    if (!cap) return { ran: false, why: "no_budget", pending };
    const r = await backfillReports({ ...deps, db: async () => db }, { cap, deadline: opts.startedAt + REPORT_RETRY_BUDGET_MS });
    return { ran: true, why: pending ? "pending" : "sweep", pending, ...r };
  } catch (err) {
    return { ran: false, why: "failed", pending, detail: errText(err) };
  }
}
