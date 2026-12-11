/**
 * lib/report-read.ts — the numbers on her blood report: Claude copies them,
 * fixed rules decide whether they can be used.
 *
 * TWO HALVES
 *   readReportFile  SERVER ONLY. Sends one file (a photo or a PDF) to the
 *                   Anthropic API with a strict output schema and returns what
 *                   is printed on it: the patient's name, the lab, the date,
 *                   and each test's value, unit and range. The model is told
 *                   to copy, never to explain, judge or advise. The client is
 *                   passed in, so the tests never reach the API.
 *   checkReading    PURE. "verified" or "needs_check" with one short reason.
 *                   Red or green is never taken from the model: its `flag` is
 *                   dropped here, and lib/root-cause statusOf works the colour
 *                   out from the value and the printed range wherever a
 *                   marker is shown.
 *
 * THE RULES (checkReading), in this order; the first that fails is the reason:
 *   not_a_lab_report  no test with a value on the file (a photo, a prescription)
 *   name_mismatch     the printed name does not contain her first name
 *   no_date           no report date, or one that is not a real date or is
 *                     after today
 *   too_old           the report is dated more than 12 months before today
 *   unparsed_value    a value is not a plain number ("<0.1", "6.8 H", "?")
 *   no_range          a value has no usable range (neither limit printed, or
 *                     the low limit above the high one)
 *
 * PRIVACY. The printed name is compared here, in memory, and dropped: nothing
 * checkReading returns carries it, and nothing here logs a name or a value.
 * The file goes to the Anthropic API and nowhere else.
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { EXTRACT_MODEL } from "./call-extract.ts";
import { statusOf, type Marker } from "./root-cause.ts";

// ── What the model returns ──────────────────────────────────────────────────

export const ReportExtractionSchema = z.object({
  patient_name_printed: z.string(),
  lab_name: z.string(),
  report_date: z.string(),
  markers: z.array(
    z.object({
      marker: z.string(),
      value: z.string(),
      unit: z.string(),
      ref_low: z.string(),
      ref_high: z.string(),
      ref_text: z.string(),
      flag: z.enum(["low", "high", "normal", "unknown"]),
    }),
  ),
});

export type ReportExtraction = z.infer<typeof ReportExtractionSchema>;

const SYSTEM = `You copy values from a photo or PDF of a blood test report from an Indian lab.

Copy only what is printed. Do not interpret, explain, diagnose or advise. Do not
correct, round or convert anything. Never guess a character you cannot read.

Return:
- patient_name_printed: the patient's name exactly as printed. "" if none is printed.
- lab_name: the lab's name as printed. "" if none.
- report_date: the date the report was issued (else the date the sample was
  collected) as yyyy-mm-dd. Indian reports print the day first: 12/03/2026 is
  12 March 2026. "" if no date is printed or it cannot be read.
- markers: one entry for each test that has a numeric result. Skip tests whose
  result is only words (Nil, Negative, Reactive, Absent).
  - marker: the test name as printed, for example "TSH".
  - value: the result exactly as printed, for example "6.8" or "<0.1". If any
    character of it cannot be read with certainty, write "?".
  - unit: as printed. "" if none.
  - ref_low and ref_high: the lower and upper limit of the reference range
    printed for this test, as numbers ("0.4", "4.2"). For "< 200" ref_low is ""
    and ref_high is "200". "" for a limit that is not printed. If several ranges
    are printed for the test (by age, sex or pregnancy), give "" for both.
  - ref_text: the whole reference range as printed. "" if none.
  - flag: "low" or "high" only when the report itself marks the value (H, L, an
    arrow); "normal" when it marks it normal; otherwise "unknown".

If the file is not a lab test report, return "" for every text field and an
empty markers list.`;

/** The model: REPORT_READ_MODEL when set, else the one lib/call-extract uses. */
export function reportReadModel(env: Record<string, string | undefined> = process.env): string {
  return String(env.REPORT_READ_MODEL ?? "").trim() || EXTRACT_MODEL;
}

/** The files the API reads: photos as images, PDFs as documents. */
export const READABLE_MIMES = ["image/jpeg", "image/png", "image/gif", "image/webp", "application/pdf"] as const;
export type ReadableMime = (typeof READABLE_MIMES)[number];

export function isReadableMime(mime: string): mime is ReadableMime {
  return (READABLE_MIMES as readonly string[]).includes(mime);
}

/** The slice of the Anthropic client this file uses; the tests pass a fake. */
export type ReportReadClient = { messages: Pick<Anthropic["messages"], "parse"> };

/** The real client. This file is the only place the report reader reaches the API from. */
export function reportReadClient(apiKey: string): ReportReadClient {
  return new Anthropic({ apiKey, timeout: 3 * 60 * 1000 });
}

/** A failed API call in a few words for the log: "api_429", "api_connection", "api_failed". Never its message. */
export function apiFailureLabel(err: unknown): string {
  return err instanceof Anthropic.APIError ? `api_${err.status ?? "connection"}` : "api_failed";
}

export type ReadOutcome =
  | { ok: true; extraction: ReportExtraction }
  /** refused: the API declined. no_output: it answered without the structured result. */
  | { ok: false; error: "refused" | "no_output" };

/**
 * One file through the API. Throws when the API call itself fails (network,
 * rate limit, a 5xx), so the caller can try again on a later run.
 */
export async function readReportFile(
  client: ReportReadClient,
  file: { base64: string; mime: ReadableMime },
  model: string,
): Promise<ReadOutcome> {
  const source =
    file.mime === "application/pdf"
      ? ({ type: "document", source: { type: "base64", media_type: file.mime, data: file.base64 } } as const)
      : ({ type: "image", source: { type: "base64", media_type: file.mime, data: file.base64 } } as const);
  const response = await client.messages.parse({
    model,
    max_tokens: 16000,
    system: SYSTEM,
    thinking: { type: "adaptive" },
    output_config: { effort: "medium", format: zodOutputFormat(ReportExtractionSchema) },
    messages: [{ role: "user", content: [source, { type: "text", text: "Copy the values printed on this report." }] }],
  });
  if (response.stop_reason === "refusal") return { ok: false, error: "refused" };
  const parsed = response.parsed_output;
  if (!parsed) return { ok: false, error: "no_output" };
  return { ok: true, extraction: parsed };
}

// ── The rules ───────────────────────────────────────────────────────────────

export const NEEDS_CHECK_REASONS = [
  "not_a_lab_report",
  "name_mismatch",
  "no_date",
  "too_old",
  "unparsed_value",
  "no_range",
  // Set by the job, not by checkReading: no consent on record (the file was
  // never sent), or a file that could not be fetched or read.
  "no_consent",
  "unreadable",
] as const;

export type NeedsCheckReason = (typeof NEEDS_CHECK_REASONS)[number];

export type Checked =
  | { status: "verified"; reportDate: string; markers: Marker[] }
  | { status: "needs_check"; reason: NeedsCheckReason };

/**
 * A value as printed, as a number; null unless it is a plain number. Commas
 * are taken only as thousands separators in the Indian or Western grouping
 * ("2,50,000", "1,234"), so "6,8" is not read as 68.
 */
export function parsePrintedNumber(raw: string): number | null {
  let s = String(raw ?? "").trim();
  if (/^\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** A range limit: "" (not printed) is null, anything else must be a plain number. */
function limitOf(raw: string): { ok: true; value: number | null } | { ok: false } {
  if (!String(raw ?? "").trim()) return { ok: true, value: null };
  const n = parsePrintedNumber(raw);
  return n === null ? { ok: false } : { ok: true, value: n };
}

const HONORIFICS = new Set(["mr", "mrs", "ms", "miss", "dr", "smt", "shrimati", "kum", "kumari", "km", "mx"]);

/** Lower-case letter runs, accents and titles dropped: "Mrs. TEST-Lead" → ["test", "lead"]. */
function nameTokens(name: string): string[] {
  return String(name ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z]+/g, " ")
    .trim()
    .split(" ")
    .filter((t) => t && !HONORIFICS.has(t));
}

/**
 * Whether the printed name contains one of her first names: as a word of it,
 * or as two or three of its words written together ("ANN MARIE" for
 * "Annmarie"). Case, dots and spacing do not matter; a part of a word is not
 * a match ("Testina" is not "Test").
 */
export function nameMatches(printed: string, firstNames: readonly string[]): boolean {
  const words = nameTokens(printed);
  if (!words.length) return false;
  const candidates = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    for (let len = 1; len <= 3 && i + len <= words.length; len++) candidates.add(words.slice(i, i + len).join(""));
  }
  return firstNames.some((f) => {
    const want = nameTokens(f).join("");
    return want.length >= 2 && candidates.has(want);
  });
}

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** Today in India as yyyy-mm-dd. */
const istToday = (now: number) => new Date(now + IST_OFFSET_MS).toISOString().slice(0, 10);

/** yyyy-mm-dd that names a real calendar day, or null. */
export function isoDateOf(raw: string): string | null {
  const s = String(raw ?? "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === s ? s : null;
}

/** The rules above, in order. Never reads the model's flag. */
export function checkReading(x: ReportExtraction, her: { firstNames: readonly string[]; now: number }): Checked {
  const needs = (reason: NeedsCheckReason): Checked => ({ status: "needs_check", reason });

  if (!x.markers.length) return needs("not_a_lab_report");
  if (!nameMatches(x.patient_name_printed, her.firstNames)) return needs("name_mismatch");

  const date = isoDateOf(x.report_date);
  const today = istToday(her.now);
  if (!date || date > today) return needs("no_date");
  // The same day one year back; string order is date order for yyyy-mm-dd.
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  if (date < yearAgo) return needs("too_old");

  const markers: Marker[] = [];
  for (const m of x.markers) {
    const value = parsePrintedNumber(m.value);
    if (value === null) return needs("unparsed_value");
    const low = limitOf(m.ref_low);
    const high = limitOf(m.ref_high);
    if (!low.ok || !high.ok) return needs("no_range");
    if (low.value !== null && high.value !== null && low.value > high.value) return needs("no_range");
    const marker: Marker = { name: m.marker.trim(), value, unit: m.unit.trim(), low: low.value, high: high.value };
    if (statusOf(marker) === null) return needs("no_range");
    markers.push(marker);
  }
  return { status: "verified", reportDate: date, markers };
}
