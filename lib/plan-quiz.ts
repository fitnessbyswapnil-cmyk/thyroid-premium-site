/**
 * lib/plan-quiz.ts: SERVER-ONLY. The answers a visitor gives on
 * /premium-plans/start/<plan> are checked and saved as one row, before the
 * payment button is shown. POST /api/premium-plans/start is a thin wrapper
 * around handlePlanStart.
 *
 * The rows go to their own tab, "Plan Quiz". No other tab is read or written.
 *
 * The browser posts again after a 5xx or a lost reply (lib/bot-check-post.ts),
 * so the same Id twice is one person sent twice: count people by Id.
 *
 * The columns come from COLUMNS, which is built from QUESTIONS, so a new
 * question brings its own column. The header row is written once, when the tab
 * is made. After changing QUESTIONS on a live page, rename the old tab: the
 * next save makes a new "Plan Quiz" with the new header.
 */
import { PLANS, rupees, type Plan } from "../app/premium-plans/plans.ts";
import { allProblems, CONSENT, QUESTIONS, stopReason, type Answers, type Question } from "../app/premium-plans/start/quiz.ts";
import { indianMobileDigits } from "./phone-check.ts";
import { checkTurnstile, UNVERIFIED, type TurnstileConfig } from "./turnstile.ts";

export const PLAN_QUIZ_TAB = "Plan Quiz";
export const MAX_BODY_BYTES = 8 * 1024;

/* ── Checking what was posted ─────────────────────────────────────────── */

export type Submission = { id: string; plan: Plan; answers: Answers };
export type Checked =
  | { ok: true; submission: Submission }
  | { ok: false; error: "invalid"; field: string }
  | { ok: false; error: "not_eligible" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The answer keys the questions use. The contact question holds four. */
const ANSWER_KEYS: readonly string[] = QUESTIONS.flatMap((q): string[] =>
  q.kind === "contact" ? ["name", "phone", "email", "consent"] : [q.id],
);

/** A new object holding the known answers only. Their values are still unchecked. */
export function knownAnswers(raw: unknown): Answers {
  if (!isRecord(raw)) return {};
  return Object.fromEntries(ANSWER_KEYS.filter((key) => Object.hasOwn(raw, key)).map((key) => [key, raw[key]])) as Answers;
}

export function checkSubmission(body: unknown): Checked {
  const invalid = (field: string): Checked => ({ ok: false, error: "invalid", field });
  if (!isRecord(body)) return invalid("body");
  if (typeof body.id !== "string" || !UUID.test(body.id)) return invalid("id");
  const plan = PLANS.find((p) => p.id === body.plan);
  if (!plan) return invalid("plan");
  if (body.consentVersion !== CONSENT.version) return invalid("consent");
  const answers = knownAnswers(body.answers);
  const [problem] = allProblems(answers);
  if (problem) return invalid(problem.field);
  if (stopReason(answers)) return { ok: false, error: "not_eligible" };
  return { ok: true, submission: { id: body.id.toLowerCase(), plan, answers } };
}

/* ── The row ──────────────────────────────────────────────────────────── */

type Cell = string | number;
type RowInput = Submission & { at: number; unverified: boolean };
type Column = { title: string; cell: (row: RowInput) => Cell };

/** One line of well-formed text that no spreadsheet reads as a formula. Half of a surrogate pair is dropped. */
export function safeText(value: string): string {
  const line = value.replace(/\p{Surrogate}/gu, "").replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();
  return /^[=+\-@]/.test(line) ? `'${line}` : line;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
/** "2026-12-28 19:05:12", India time. */
export const istTime = (ms: number) => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 19).replace("T", " ");

const unitOf = (q: Question) => (q.kind === "number" ? ` (${q.unit})` : q.kind === "height" ? " (cm)" : "");

const questionColumns: Column[] = (QUESTIONS as readonly Question[])
  .filter((q) => q.kind !== "contact")
  .map((q) => ({
    title: q.ask + unitOf(q),
    cell: ({ answers }) => {
      const value = (answers as Record<string, unknown>)[q.id];
      if (typeof value === "number") return value;
      return Array.isArray(value) ? [...new Set(value)].join("; ") : String(value ?? "");
    },
  }));

export const COLUMNS: readonly Column[] = [
  { title: "Time (IST)", cell: (r) => istTime(r.at) },
  { title: "Id", cell: (r) => r.id },
  { title: "Plan", cell: (r) => r.plan.name },
  { title: "Price shown", cell: (r) => rupees(r.plan.launch) },
  ...questionColumns,
  { title: "Name", cell: (r) => r.answers.name ?? "" },
  { title: "Phone", cell: (r) => indianMobileDigits(r.answers.phone) },
  { title: "Email", cell: (r) => r.answers.email ?? "" },
  { title: "Consent version", cell: () => CONSENT.version },
  { title: "Bot check", cell: (r) => (r.unverified ? UNVERIFIED : "") },
];

export const headerRow = (): string[] => COLUMNS.map((c) => c.title);
export const rowOf = (input: RowInput): Cell[] =>
  COLUMNS.map((c) => {
    const value = c.cell(input);
    return typeof value === "string" ? safeText(value) : value;
  });

/* ── The sheet ────────────────────────────────────────────────────────── */

type AppendCall = {
  spreadsheetId: string;
  range: string;
  valueInputOption: string;
  insertDataOption: string;
  requestBody: { values: Cell[][] };
};
type BatchCall = { spreadsheetId: string; requestBody: { requests: object[] } };

/** The two Google Sheets calls used here, so a test can pass its own. */
export type PlanSheets = {
  spreadsheets: {
    values: { append: (call: AppendCall) => Promise<unknown> };
    batchUpdate: (call: BatchCall) => Promise<unknown>;
  };
};

/** Google's answer to a range on a tab that does not exist. */
const isNoTab = (err: unknown) => err instanceof Error && /unable to parse range/i.test(err.message);

/**
 * One append. Only when the tab is missing: make it with its header in one
 * step, then append. Two requests can both find it missing. Google lets one
 * make it and refuses the other, which then appends to the tab that is there.
 */
export async function savePlanQuiz(sheets: PlanSheets, spreadsheetId: string, row: Cell[]): Promise<void> {
  const append = () =>
    sheets.spreadsheets.values.append({
      spreadsheetId,
      range: `'${PLAN_QUIZ_TAB}'!A1`,
      valueInputOption: "RAW",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values: [row] },
    });
  try {
    await append();
    return;
  } catch (err) {
    if (!isNoTab(err)) throw err;
  }

  let notMade: unknown;
  try {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: newTabRequests() } });
  } catch (err) {
    notMade = err;
  }
  try {
    await append();
  } catch (err) {
    throw isNoTab(err) && notMade ? notMade : err;
  }
}

/** Google applies the requests of one batch together or not at all, so the tab is never seen without its header. */
function newTabRequests(): object[] {
  const header = headerRow();
  const sheetId = 1 + Math.floor(Math.random() * 2_000_000_000);
  return [
    { addSheet: { properties: { sheetId, title: PLAN_QUIZ_TAB, gridProperties: { rowCount: 1000, columnCount: header.length, frozenRowCount: 1 } } } },
    {
      updateCells: {
        start: { sheetId, rowIndex: 0, columnIndex: 0 },
        rows: [{ values: header.map((stringValue) => ({ userEnteredValue: { stringValue } })) }],
        fields: "userEnteredValue",
      },
    },
  ];
}

/* ── The request ──────────────────────────────────────────────────────── */

/** The body as text, or null once it passes the limit. The rest is not read. */
export async function readCapped(req: Request, max = MAX_BODY_BYTES): Promise<string | null> {
  if (Number(req.headers.get("content-length")) > max) return null;
  const reader = req.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export type PlanStartDeps = {
  getSheets: () => Promise<{ sheets: PlanSheets; sheetId: string }>;
  turnstile: TurnstileConfig;
  fetchImpl?: NonNullable<Parameters<typeof checkTurnstile>[0]["fetchImpl"]>;
  now?: () => number;
  log?: (line: string) => void;
};
export type PlanStartReply = { status: number; body: { ok: true } | { error: string; field?: string } };

/** An error as a short word for the log. A Google message can repeat the values sent, so it is left out. */
function errorCode(err: unknown): string {
  const e = err as { code?: unknown; status?: unknown } | null;
  const code = e?.status ?? e?.code;
  return /^[\w-]{1,40}$/.test(String(code ?? "")) ? String(code) : "unknown";
}

/** Log lines hold the id and the reason only. */
export async function handlePlanStart(req: Request, deps: PlanStartDeps): Promise<PlanStartReply> {
  const log = deps.log ?? ((line: string) => console.warn(line));
  const refuse = (status: number, error: string, id = "(none)", why = error): PlanStartReply => {
    log(`[plan-start] ${why} id=${id}`);
    return { status, body: { error } };
  };

  if (!/^application\/json\b/i.test(req.headers.get("content-type") ?? "")) return refuse(415, "not_json");
  let body: unknown;
  try {
    const text = await readCapped(req);
    if (text === null) return refuse(413, "too_large");
    body = JSON.parse(text);
  } catch {
    return refuse(400, "bad_json");
  }

  const postedId = isRecord(body) && typeof body.id === "string" && UUID.test(body.id) ? body.id.toLowerCase() : "(none)";
  const checked = checkSubmission(body);
  if (!checked.ok) {
    if (checked.error === "not_eligible") return refuse(400, "not_eligible", postedId);
    log(`[plan-start] invalid field=${checked.field} id=${postedId}`);
    return { status: 400, body: { error: "invalid", field: checked.field } };
  }

  const { id } = checked.submission;
  const bot = await checkTurnstile({
    config: deps.turnstile,
    token: (body as Record<string, unknown>).turnstileToken,
    remoteIp: req.headers.get("cf-connecting-ip") ?? undefined,
    fetchImpl: deps.fetchImpl,
  });
  if (bot.verdict === "reject") return refuse(403, "bot_check_failed", id, `bot check refused (${bot.reason})`);
  const unverified = bot.verdict === "unverified";
  if (unverified) log(`[plan-start] bot check unverified (${bot.reason}), saved and marked id=${id}`);

  const row = rowOf({ ...checked.submission, at: (deps.now ?? Date.now)(), unverified });
  let client: Awaited<ReturnType<PlanStartDeps["getSheets"]>>;
  try {
    client = await deps.getSheets();
  } catch {
    return refuse(500, "save_failed", id, "save failed (no sheets client)");
  }
  try {
    await savePlanQuiz(client.sheets, client.sheetId, row);
  } catch (err) {
    return refuse(500, "save_failed", id, `save failed (google ${errorCode(err)})`);
  }
  return { status: 200, body: { ok: true } };
}
