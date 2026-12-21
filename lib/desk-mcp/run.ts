/**
 * lib/desk-mcp/run.ts — runs one tool of the desk connection and turns
 * whatever happens into one ToolAnswer.
 *
 * In order: the arguments are checked (validate.ts), the tool says which desk
 * route to call, the no-message list, the STOP list and the send claim have
 * their say (guard.ts, lib/wa-optout), the route is called once, and its answer is shaped. A reply
 * he typed and pressed Send on (send_message with byHand) goes past the
 * no-message list only; STOP, the send claim and the route's rules still stand. Nothing is
 * ever tried twice. The route call is injected (app/api/desk-mcp/handlers.ts),
 * so the tests run every rule with no route and no network.
 *
 * One line is logged per tool that writes: its name and how it ended. Never a
 * number, a name or any text.
 */
import { explainFailure } from "../inbox-thread.ts";
import type { D1Database } from "../ledger.ts";
import { claimSend, listKey, refusalFor, surelyNotSent, tenDigits } from "./guard.ts";
import { CORE_TOOLS, type CoreTool } from "./tools-core.ts";
import type { Args, DeskTool, RouteCall, ToolAnswer } from "./types.ts";
import { problemWith } from "./validate.ts";

export const MAX_ANSWER_CHARS = 140_000;

/** What the double-press check compares: the tool and its arguments, whatever their order. Her number is compared on its own; byHand is not part of the words. */
const pressOf = (tool: DeskTool, args: Args): string =>
  `${tool.name}\n${JSON.stringify(
    Object.entries(args)
      .filter(([k]) => k !== "phone" && k !== "byHand")
      .map(([k, v]) => [k, typeof v === "string" ? v.trim() : v])
      .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)),
  )}`;

/** Sets a price or queues an invite, which he may correct and set back: the same one again goes to the route, whose own rules keep it to one. */
const SAFE_TO_REPEAT: ReadonlySet<string> = new Set(["confirm_roadmap_price", "thyrowell_invite"]);

/** The tools whose byHand: true lets a send he pressed himself, after seeing it, reach a number on the no-message list: his typed reply and her letter by email. */
const BY_HAND_TOOLS: ReadonlySet<string> = new Set(["send_message", "letter_send"]);

export type RouteReply = { status: number; text: string };
export type RunDeps = {
  db: () => Promise<D1Database | null>;
  callRoute: (call: RouteCall) => Promise<RouteReply>;
  /** Did this number reply STOP? Null when the list cannot be read (lib/wa-optout isOptedOut). */
  optedOut: (phone: string) => Promise<boolean | null>;
  now?: () => number;
  log?: (line: string) => void;
};

type Failure = Extract<ToolAnswer, { ok: false }>;
const fail = (status: number, error: string, hint: string): Failure => ({ ok: false, status, error, hint });

const HINTS: Record<string, string> = {
  unauthorized: "The website did not accept its own admin key. Open the website's desk and check that it works there.",
  bad_json: "The website could not read this request. Reload the desk and try again.",
  bad_phone: "This phone number is not right. It needs 10 digits.",
  need_phone: "Her phone number is missing.",
  phone_required: "Her phone number is missing.",
  empty_message: "The message is empty.",
  bad_template: "This template name is not right.",
  no_database: "The website's database is not available, so nothing changed. Try again in a minute.",
  read_failed: "The website could not read this just now. Try again in a minute.",
  already_sent: "This already went to her.",
  already_confirmed: "This was already confirmed.",
  not_found: "This was not found. Reload the desk and try again.",
  window_closed: "Her 24-hour window has closed, so only an approved template can reach her now.",
  whatsapp_not_configured: "WhatsApp is not set up on the website, so nothing was sent.",
  messages_off: "She is on your do-not-message list, so nothing was sent.",
  sheet_read_failed: "The Google Sheet could not be read just now. Try again in a minute.",
  sheet_write_failed: "The Google Sheet did not save this. Check the sheet, then try again.",
};
const SEND_UNCLEAR = "It is not clear whether this reached her. Look at her chat before you press again.";
const WRITE_UNCLEAR = "It is not clear whether this was saved. Reload and check before you press again.";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The route's error as a short code. Its own words for a crash stay on the server. */
function codeOf(raw: string, status: number): string {
  if (/^[a-z0-9_]{1,60}$/i.test(raw)) return raw;
  const meta = /^\s*(\d+):/.exec(raw)?.[1];
  if (meta) return `whatsapp_${meta}`;
  if (raw.startsWith("Her 24-hour reply window has closed")) return "window_closed";
  return status < 500 && raw ? raw.slice(0, 120) : "route_failed";
}

/** What to say when it is not known whether the tool did its work. */
const unclearHint = (tool: DeskTool): string =>
  tool.hints?.no_answer ?? (tool.reaches ? SEND_UNCLEAR : tool.writes ? WRITE_UNCLEAR : "The website could not answer just now. Try again in a minute.");

/** The route's error: `error`, or the `reason` or `code` some routes answer with. */
const errorOf = (d: Record<string, unknown>): string => String(d.error ?? d.reason ?? d.code ?? "");

/** A refusal in plain words. For a tool that reaches someone, only one that surely did not reach her comes here. */
function failureFrom(tool: DeskTool, status: number, data: unknown): Failure {
  const d = isRecord(data) ? data : {};
  const raw = errorOf(d);
  const error = codeOf(raw, status);
  // Plain facts beside the error (when it was sent, a ready text) go along; nested data was never shaped, so it does not.
  const extra = Object.fromEntries(
    Object.entries(d).filter(([k, v]) => !["ok", "error", "hint", "message", "detail", "stack"].includes(k) && (typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length <= 1000))),
  );
  let hint: string;
  if (tool.hints && Object.hasOwn(tool.hints, raw)) hint = tool.hints[raw];
  // One word is a code for the website's own screen, not a sentence.
  else if (typeof d.hint === "string" && /\s/.test(d.hint.trim())) hint = d.hint;
  else if (Array.isArray(d.errors) && d.errors.length && d.errors.every((e) => typeof e === "string")) hint = d.errors.join(" ");
  else if (HINTS[error]) hint = HINTS[error];
  else if (error.startsWith("whatsapp_")) hint = explainFailure(raw.replace(/^\s*(\d+):/, "(#$1)")).body.slice(0, 300);
  else if (status < 500 || tool.reaches) hint = "The website did not accept this. Reload the desk and try again.";
  else hint = unclearHint(tool);
  return { ok: false, status, error, hint, ...(Object.keys(extra).length ? { data: extra } : {}) };
}

async function runRouteTool(tool: DeskTool, args: Args, deps: RunDeps): Promise<ToolAnswer> {
  const call = tool.to(args);
  if (!("route" in call)) return fail(400, call.error, call.hint);

  // A no-show mark is what the new-time message goes by (lib/show-up), so the list must be readable and saved for it.
  // A number on the list is marked: the mark sends nothing, and the new-time message's sender skips a listed number.
  if (tool.name === "mark_call" && args.attended === false) {
    const no = await refusalFor(await deps.db(), listKey(args.phone));
    // With no number there is nobody to message, so the mark is made.
    if (no && no.error !== "bad_phone" && no.error !== "no_message") {
      const next = no.error === "list_not_set" ? "Open your desk once so it saves the list, then mark it again." : "Try again in a minute.";
      return fail(no.status, no.error, `Your do-not-message list could not be checked, and this mark can send her a new-time message, so nothing was saved. ${next}`);
    }
  }

  let free: (() => Promise<void>) | null = null;
  if (tool.reaches) {
    const db = await deps.db();
    const phone = tool.reaches(args);
    const no = await refusalFor(db, phone);
    if (no && !(no.error === "no_message" && BY_HAND_TOOLS.has(tool.name) && args.byHand === true)) return no;
    const stopped = await deps.optedOut(tenDigits(phone)).catch(() => null);
    if (stopped === null) return fail(503, "stop_list_unreadable", "The STOP list could not be read, so nothing was sent. Try again in a minute.");
    if (stopped) return fail(403, "opted_out", "She replied STOP, so nothing was sent.");
    const claim = await claimSend(db, phone, SAFE_TO_REPEAT.has(tool.name) ? crypto.randomUUID() : pressOf(tool, args), (deps.now ?? Date.now)());
    if (!claim.ok) return claim;
    free = claim.free;
  }

  const unclear = fail(500, "no_answer", unclearHint(tool));
  let reply: RouteReply;
  let data: unknown;
  try {
    reply = await deps.callRoute(call);
    data = JSON.parse(reply.text);
  } catch {
    return unclear;
  }

  if (reply.status < 200 || reply.status > 299 || (isRecord(data) && data.ok === false)) {
    if (!free) return failureFrom(tool, reply.status, data);
    // The desk page reads a 5xx other than 503 as "it may have gone", so the status says what is known here.
    const d = isRecord(data) ? data : {};
    if (!surelyNotSent(reply.status, errorOf(d), typeof d.hint === "string" ? d.hint : "")) return unclear;
    await free();
    return failureFrom(tool, reply.status > 499 && reply.status !== 503 ? 409 : reply.status, data);
  }
  if (!tool.shape) return { ok: true, data };
  try {
    return { ok: true, data: tool.shape(data, args) };
  } catch {
    // The route did its work; only the cutting down failed.
    return tool.writes ? { ok: true, data: {} } : unclear;
  }
}

/** The answer as text, never longer than MAX_ANSWER_CHARS. A write that was done still says so. */
export function answerText(answer: ToolAnswer, writes: boolean): string {
  const text = JSON.stringify(answer);
  if (text.length <= MAX_ANSWER_CHARS) return text;
  return JSON.stringify(answer.ok && writes ? { ok: true, data: { cut: true } } : fail(413, "too_large", "This answer is too big for the desk. Open it on your website instead."));
}

export const findTool = (tools: readonly DeskTool[], name: string): DeskTool | CoreTool | undefined =>
  CORE_TOOLS.find((t) => t.name === name) ?? tools.find((t) => t.name === name);

/** Run one tool. Never throws. */
export async function runTool(tool: DeskTool | CoreTool, args: Args, deps: RunDeps): Promise<string> {
  let answer: ToolAnswer;
  const problem = problemWith(tool.input, args);
  if (problem) {
    answer = fail(400, "bad_arguments", problem);
  } else {
    try {
      if ("run" in tool) {
        const db = await deps.db();
        answer = db ? await tool.run(args, db, (deps.now ?? Date.now)()) : fail(503, "no_database", HINTS.no_database);
      } else {
        answer = await runRouteTool(tool, args, deps);
      }
    } catch {
      answer = fail(500, "failed", tool.writes ? WRITE_UNCLEAR : "The website could not answer just now. Try again in a minute.");
    }
  }
  if (tool.writes) {
    const how = answer.ok ? "ok" : /^[a-z0-9_]{1,60}$/i.test(answer.error) ? answer.error : `failed ${answer.status}`;
    (deps.log ?? console.log)(`[desk-mcp] ${tool.name} ${how}`);
  }
  return answerText(answer, tool.writes);
}
