/**
 * lib/jobs/report-read.ts — one saved report per five-minute run: her
 * consent, then Claude reads the file, then the rules in lib/report-read
 * decide. The result goes to D1 (lib/report-markers); nothing is sent to her.
 *
 * ONLY WITH THE KEY. With ANTHROPIC_API_KEY unset the job logs one line and
 * does nothing else: no queue read, no claim, no status written.
 *
 * ONE REPORT A RUN. The oldest queued report no live run holds is claimed in
 * D1 first, so two runs never read the same file. Then, in order:
 *   1. Consent. Her notice (the report-ask sentence) must be on record and
 *      the report must have arrived at or after it. Her consent is then on
 *      record in `consents`, or is recorded now from her Leads row (lib/consent
 *      recordConsent, kind "report_reading", source "whatsapp_report"). No
 *      notice, a report from before it, or no Leads row: needs_check /
 *      no_consent, and the file is never fetched or sent.
 *   2. The file, fetched again from WhatsApp by its media id (lib/wa-media):
 *      the same bytes lib/report-save put in her Drive folder. Up to 5 MB.
 *   3. The Anthropic API (lib/report-read readReportFile), REPORT_READ_MODEL
 *      or lib/call-extract's model.
 *   4. The rules (checkReading), with her first names from her Leads rows.
 * A fetch or API call that fails is tried again on a later run; after
 * MAX_READ_ATTEMPTS runs it is needs_check / unreadable. A file WhatsApp no
 * longer has, one over 5 MB or of a type the API does not read is unreadable
 * at once.
 *
 * DRY RUN: lists the queued reports, reads and writes nothing.
 *
 * LOGS: the last four digits (or the start of the phone key), the status and
 * the reason or marker count. Never a name, a value or the file.
 */
import { emptyResult, maskPhone, type JobCtx, type JobItem, type JobResult } from "./types.ts";
import { hashKey } from "../journey-store.ts";
import { CONSENT_WORDING, consentRow, recordConsent } from "../consent.ts";
import { isLeadIdShape } from "../lead-lookup.ts";
import { downloadMedia, whatsappToken } from "../wa-media.ts";
import {
  apiFailureLabel,
  checkReading,
  isReadableMime,
  readReportFile,
  reportReadClient,
  reportReadModel,
  type ReadOutcome,
  type ReportReadClient,
} from "../report-read.ts";
import {
  MAX_READ_ATTEMPTS,
  claimRead,
  finishRead,
  hasReadingConsent,
  queuedReads,
  readNotice,
  releaseRead,
  type QueuedRead,
  type ReadResult,
} from "../report-markers.ts";
import type { D1Database } from "../ledger.ts";

/** The API takes photos up to 5 MB; one size for PDFs keeps it simple. */
export const MAX_READ_BYTES = 5 * 1024 * 1024;
/** Queued reports a dry run lists. */
const DRY_RUN_LIST = 10;

/** The file's bytes, or why not; `final` when no later run can do better. */
export type Fetched = { ok: true; bytes: Uint8Array; mimeType: string } | { ok: false; final: boolean; why: string };

/** Everything that leaves the process, so the tests can stand in for each. */
export type ReportReadDeps = {
  apiKey: () => string | undefined;
  model: () => string;
  client: (apiKey: string) => ReportReadClient;
  fetchFile: (mediaId: string) => Promise<Fetched>;
  recordConsent: typeof recordConsent;
  log: (line: string) => void;
};

async function fetchFromWhatsApp(mediaId: string): Promise<Fetched> {
  const token = whatsappToken();
  if (!token) return { ok: false, final: false, why: "whatsapp_not_configured" };
  const got = await downloadMedia(mediaId, token, { maxBytes: MAX_READ_BYTES, timeoutMs: 60_000 });
  if (got.ok) return got;
  return { ok: false, final: got.reason === "media_expired" || got.reason === "too_large", why: got.reason };
}

const DEFAULT_DEPS: ReportReadDeps = {
  apiKey: () => process.env.ANTHROPIC_API_KEY,
  model: () => reportReadModel(),
  client: reportReadClient,
  fetchFile: fetchFromWhatsApp,
  recordConsent,
  log: (line) => console.log(line),
};

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const baseMime = (m: string | null | undefined) => String(m ?? "").split(";")[0].trim().toLowerCase();
const digits10 = (v: unknown) => {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};
const keyLabel = (phoneKey: string) => `key ${phoneKey.slice(0, 8)}`;

export type HerRows = { phone: string; leadId: string; firstNames: string[] };

/**
 * Her rows on the Leads sheet, found by her phone key: her 10 digits, the
 * newest Lead ID, and the first word of every Name on her rows. Columns are
 * found by header. Phones are hashed newest row first, each once, until one
 * matches. null when no row carries her number.
 */
export async function herRows(sheet: JobCtx["sheet"], phoneKey: string): Promise<HerRows | null> {
  const col = (title: string) => sheet.header.findIndex((h) => String(h ?? "").trim().toLowerCase() === title.toLowerCase());
  const phoneCol = col("Phone");
  const idCol = col("Lead ID");
  const nameCol = col("Name");
  if (phoneCol < 0 || !phoneKey) return null;

  const tried = new Set<string>();
  let phone = "";
  for (let i = sheet.rows.length - 1; i >= 0 && !phone; i--) {
    const p = digits10(sheet.rows[i]?.[phoneCol]);
    if (!p || tried.has(p)) continue;
    tried.add(p);
    if ((await hashKey(`p:${p}`)) === phoneKey) phone = p;
  }
  if (!phone) return null;

  let leadId = "";
  const firstNames: string[] = [];
  for (let i = sheet.rows.length - 1; i >= 0; i--) {
    const row = sheet.rows[i] ?? [];
    if (digits10(row[phoneCol]) !== phone) continue;
    const id = idCol >= 0 ? String(row[idCol] ?? "").trim() : "";
    if (!leadId && isLeadIdShape(id)) leadId = id;
    const first = nameCol >= 0 ? (String(row[nameCol] ?? "").trim().split(/\s+/)[0] ?? "") : "";
    if (first && !firstNames.includes(first)) firstNames.push(first);
  }
  return { phone, leadId, firstNames };
}

/**
 * yes: her consent is on record (found or just recorded). no: it is not and
 * cannot be. retry: it should be recorded but D1 did not take the row.
 */
async function consentFor(db: D1Database, job: QueuedRead, her: HerRows | null, d: ReportReadDeps): Promise<"yes" | "no" | "retry"> {
  const version = CONSENT_WORDING.report_reading.version;
  const notice = await readNotice(db, job.phoneKey);
  if (!notice || notice.version !== version || job.receivedAt === null || job.receivedAt < notice.sentAt) return "no";
  if (await hasReadingConsent(db, job.phoneKey, version)) return "yes";
  const row = await consentRow({
    leadId: her?.leadId,
    kind: "report_reading",
    granted: true,
    phone: her?.phone,
    now: job.receivedAt,
    source: "whatsapp_report",
  });
  if (!row) return "no";
  return (await d.recordConsent(db, row)) ? "yes" : "retry";
}

async function readOne(db: D1Database, job: QueuedRead, ctx: JobCtx, d: ReportReadDeps, apiKey: string): Promise<JobItem> {
  const her = await herRows(ctx.sheet, job.phoneKey);
  const who = her ? maskPhone(her.phone) : keyLabel(job.phoneKey);

  const done = async (result: ReadResult, model: string | null): Promise<JobItem> => {
    await finishRead(db, job.fileId, result, { now: ctx.now, model });
    const detail = result.status === "verified" ? `${result.markers.length} markers` : result.reason;
    d.log(`[report-read] ${who} ${result.status} (${detail})`);
    return { who, action: result.status, detail };
  };
  const unreadable = (model: string | null) => done({ status: "needs_check", reason: "unreadable" }, model);
  // The claim counted this run as an attempt.
  const later = async (why: string): Promise<JobItem> => {
    if (job.attempts + 1 >= MAX_READ_ATTEMPTS) return unreadable(null);
    await releaseRead(db, job.fileId);
    d.log(`[report-read] ${who} not read this run (${why})`);
    return { who, action: "retry_later", detail: why };
  };

  const consent = await consentFor(db, job, her, d);
  if (consent === "retry") return later("consent_not_recorded");
  if (consent === "no") return done({ status: "needs_check", reason: "no_consent" }, null);

  if (job.mime && !isReadableMime(baseMime(job.mime))) return unreadable(null);
  const file = await d.fetchFile(job.mediaId);
  if (!file.ok) return file.final ? unreadable(null) : later(file.why);
  const mime = baseMime(file.mimeType || job.mime);
  if (!isReadableMime(mime)) return unreadable(null);

  const model = d.model();
  let read: ReadOutcome;
  try {
    const base64 = Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength).toString("base64");
    read = await readReportFile(d.client(apiKey), { base64, mime }, model);
  } catch (err) {
    return later(apiFailureLabel(err));
  }
  if (!read.ok) return unreadable(model);
  return done(checkReading(read.extraction, { firstNames: her?.firstNames ?? [], now: ctx.now }), model);
}

export async function runReportReadJobs(ctx: JobCtx, deps: Partial<ReportReadDeps> = {}): Promise<JobResult> {
  const d: ReportReadDeps = { ...DEFAULT_DEPS, ...deps };
  const out = emptyResult("report-read");
  try {
    const apiKey = d.apiKey();
    if (!apiKey) {
      d.log("[report-read] ANTHROPIC_API_KEY is not set: no report read this run");
      return out;
    }
    const db = await ctx.db();
    if (!db) return out;

    if (ctx.dryRun) {
      const queued = await queuedReads(db, ctx.now, DRY_RUN_LIST);
      queued.forEach((q, i) =>
        out.items.push({
          who: keyLabel(q.phoneKey),
          action: i === 0 ? "would read this run" : "would read on a later run",
          detail: `queued ${new Date(q.queuedAt).toISOString()}`,
        }),
      );
      return out;
    }

    const [job] = await queuedReads(db, ctx.now, 1);
    if (!job || !(await claimRead(db, job.fileId, ctx.now))) return out;
    const item = await readOne(db, job, ctx, d, apiKey);
    out.items.push(item);
    if (item.action === "retry_later") out.failed = 1;
  } catch (err) {
    out.error = errText(err);
  }
  return out;
}
