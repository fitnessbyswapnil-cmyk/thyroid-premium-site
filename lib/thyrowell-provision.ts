/**
 * lib/thyrowell-provision.ts — SERVER-ONLY. Creates her ThyroWell account when
 * the coach records a programme win in /admin ("Closed ₹" with a positive
 * amount, POST /api/admin/mark).
 *
 * WHY: a paying client used to be retyped by hand into ThyroWell (the client
 * portal). Now the win calls ThyroWell's POST /api/provision, which creates her
 * login and emails a magic-link invite. The CRM does the same for Instant Form
 * clients (swapnil-fitness-crm src/provision.js, source 'crm'); this is the
 * quiz route's copy (source 'site').
 *
 * OWNER RULE: an Instant Form client is marked paid only in the CRM, a quiz
 * client only in /admin. Marking the same person in both sends Meta two sales
 * (ThyroWell itself answers "exists" the second time, so she gets one invite).
 *
 * WHAT LEAVES THE SHEET: her email, name and phone. Nothing else, ever: no
 * quiz answers, thyroid status, symptoms, weight or scores. ThyroWell does not
 * need them, and health data must not leave the system it was collected in.
 *
 * ONCE ONLY. A "ThyroWell" column on the Leads tab is the guard, found BY
 * HEADER NAME and added the same safe way as every other admin/mark column
 * (lib/leads-mark openLeadsColumns). It is stamped "invited" or "exists" only
 * after ThyroWell said so, so re-marking the win or fixing the amount never
 * sends a second invite. Anything else (no email, refused, failed, not set up)
 * leaves it empty, so the next mark tries again.
 *
 * BEST-EFFORT. Never throws for an HTTP or network failure and is called after
 * the sheet write and the Meta send, so it can never cost either of them. The
 * route still wraps it, because a Sheets read can throw.
 */
import { writeRowCells, type LeadsColumns } from "./leads-mark.ts";
import { headerIndex } from "./leads-columns.ts";
import type { SheetsClient } from "./lead-sheet.ts";

/** The guard column. A value in it means ThyroWell already has her. */
export const THYROWELL_HEADER = "ThyroWell";

/**
 * What the dashboard is told:
 *   invited        ThyroWell created her account and emailed the invite.
 *   exists         She already had an account; no new invite was sent.
 *   no_email       Her row has no email, so ThyroWell was not called.
 *   invalid        ThyroWell refused her details (e.g. a malformed email).
 *   failed         Network, timeout, auth or a ThyroWell-side error. Retryable.
 *   not_configured THYROWELL_PROVISION_URL / _SECRET are not set on the worker.
 */
export type ThyrowellStatus = "invited" | "exists" | "no_email" | "invalid" | "failed" | "not_configured";

export type ThyrowellResult = {
  status: ThyrowellStatus;
  /** The row was already stamped: nothing was sent this time. */
  earlier?: true;
  /** ThyroWell created her but could not save something (e.g. the phone). */
  warning?: string;
  /** ThyroWell's own words for an `invalid` refusal. */
  error?: string;
  /** Short machine reason for `failed`, for the logs and the tooltip. Never a secret. */
  reason?: string;
  /** ThyroWell has her, but the guard column could not be written. A re-mark is still safe: it answers `exists`. */
  unstamped?: true;
};

/** The body POSTed to ThyroWell. These four or five keys and nothing else. */
export type ProvisionRequest = {
  email: string;
  fullName: string;
  phone?: string;
  source: "site";
  ref: string;
};

export type ThyrowellConfig = { url: string; secret: string };

/**
 * Read at call time, like the rest of the server code (lib/fathom.ts,
 * app/api/admin/_lib.ts): on Cloudflare Workers, OpenNext puts the worker's
 * secrets on process.env per request. Null when either is missing, or when the
 * URL is not https (the secret must never travel in clear text).
 */
export function thyrowellConfig(env: Record<string, string | undefined> = process.env): ThyrowellConfig | null {
  const url = (env.THYROWELL_PROVISION_URL ?? "").trim();
  const secret = (env.THYROWELL_PROVISION_SECRET ?? "").trim();
  if (!url || !secret || !/^https:\/\/\S+$/i.test(url)) return null;
  return { url, secret };
}

/**
 * A sheet phone made safe to send. Sheets can hand back "98xxxxxxxx.0"; that
 * suffix would turn ten digits into eleven, which ThyroWell refuses, and one
 * bad phone must not block her invite. Kept: a leading + and the digits, when
 * there are 10 to 15 of them. Anything else is left out (the coach can add it
 * in ThyroWell), never guessed at.
 */
export function cleanPhone(raw: string): string {
  const s = String(raw ?? "").trim().replace(/\.0+$/, "");
  const digits = s.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return "";
  return s.startsWith("+") ? `+${digits}` : digits;
}

/** PURE. The request for her row, or null when she has no email (no call is made). */
export function buildProvisionRequest(lead: { leadId: string; name: string; email: string; phone: string }, row: number): ProvisionRequest | null {
  const email = String(lead.email ?? "").trim();
  if (!email) return null;
  const phone = cleanPhone(lead.phone);
  return {
    email,
    fullName: String(lead.name ?? "").trim(),
    ...(phone ? { phone } : {}),
    source: "site",
    // ThyroWell logs it; it is how a provisioning line is traced back to her row.
    ref: String(lead.leadId ?? "").trim() || `row${row}`,
  };
}

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");

/**
 * PURE. ThyroWell's answer → the dashboard status. The contract:
 * 200 {status:'invited', warning?} | 200 {status:'exists'} | 400 {status:'invalid', error}
 * | 401 | 502 {status:'failed'} | 503 (ThyroWell's own secret is not set).
 * A 200 with any other body is treated as a failure, never as done: stamping
 * on a guess would stop every later retry.
 */
export function mapProvisionResponse(httpStatus: number, body: unknown): ThyrowellResult {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (httpStatus === 200) {
    if (b.status === "invited") {
      const warning = str(b.warning);
      return { status: "invited", ...(warning ? { warning } : {}) };
    }
    if (b.status === "exists") return { status: "exists" };
    return { status: "failed", reason: "unexpected_reply" };
  }
  if (httpStatus === 400) return { status: "invalid", error: str(b.error) || "ThyroWell refused her details" };
  if (httpStatus === 401 || httpStatus === 403) return { status: "failed", reason: "unauthorized" };
  if (httpStatus === 503) return { status: "failed", reason: "thyrowell_not_configured" };
  return { status: "failed", reason: `http_${httpStatus}` };
}

/** PURE. What a filled guard cell means. Null for an empty cell (not provisioned yet). */
export function guardStatus(cellValue: string): ThyrowellResult | null {
  const v = String(cellValue ?? "").trim().toLowerCase();
  if (!v) return null;
  return { status: v.startsWith("exists") ? "exists" : "invited", earlier: true };
}

/** PURE. Only a confirmed account is stamped; everything else stays retryable. */
export function stampFor(r: ThyrowellResult): "invited" | "exists" | null {
  if (r.earlier) return null;
  return r.status === "invited" || r.status === "exists" ? r.status : null;
}

/** For log lines: "s***@gmail.com". The full address is never logged. */
export function maskEmail(email: string): string {
  const [user, domain] = String(email ?? "").split("@");
  if (!domain) return "***";
  return `${(user ?? "").slice(0, 1)}***@${domain}`;
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** One POST to ThyroWell. Never throws: a timeout or network error is `failed`. */
export async function callThyrowell(
  config: ThyrowellConfig,
  request: ProvisionRequest,
  fetcher: Fetcher = fetch,
  // ThyroWell's own limit is 30 s; the invite email alone can take several.
  // Too short a wait reports "failed" for an invite that went out.
  timeoutMs = 15000,
): Promise<ThyrowellResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetcher(config.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.secret}` },
      body: JSON.stringify(request),
      signal: ctrl.signal,
      // A redirect is never ThyroWell's answer; following one could send the
      // secret elsewhere. It comes back as a failure (http_3xx), retryable.
      redirect: "manual",
    });
    const body = await res.json().catch(() => null);
    return mapProvisionResponse(res.status, body);
  } catch {
    return { status: "failed", reason: ctrl.signal.aborted ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}

const PHONE_ERROR = /phone|number|whatsapp/i;

function cell(row: string[], i: number): string {
  return i >= 0 ? String(row[i] ?? "").trim() : "";
}

/**
 * Provisions her once and stamps the guard. Reads row 1 and her row fresh, in
 * one call, like sendWinOnce: the guard is what stops a second invite, so it
 * does not trust a header read earlier in the request. Only the stamp's column
 * goes through `cols` (added past the last column if the sheet lacks it).
 */
export async function provisionWinOnce(opts: {
  sheets: SheetsClient;
  spreadsheetId: string;
  sheetName: string;
  row: number;
  cols: LeadsColumns;
  config: ThyrowellConfig | null;
  fetcher?: Fetcher;
  timeoutMs?: number;
}): Promise<ThyrowellResult> {
  const { sheets, spreadsheetId, sheetName, row, cols, config } = opts;
  // Not set up: no sheet read, no call, no stamp. Nothing is lost; once the
  // secrets are set, the next mark provisions her.
  if (!config) return { status: "not_configured" };

  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: [`${sheetName}!1:1`, `${sheetName}!${row}:${row}`],
  });
  const header = ((res.data.valueRanges?.[0]?.values?.[0] ?? []) as unknown[]).map((c) => String(c ?? ""));
  const values = ((res.data.valueRanges?.[1]?.values?.[0] ?? []) as unknown[]).map((c) => String(c ?? ""));

  const done = guardStatus(cell(values, headerIndex(header, THYROWELL_HEADER)));
  if (done) return done;

  // Same lookups, same fallbacks as sendWinOnce (C/D/E are Name/Phone/Email).
  const request = buildProvisionRequest(
    {
      leadId: cell(values, headerIndex(header, "Lead ID")),
      name: cell(values, headerIndex(header, "Name")) || cell(values, 2),
      phone: cell(values, headerIndex(header, "Phone")) || cell(values, 3),
      email: cell(values, headerIndex(header, "Email")) || cell(values, 4),
    },
    row,
  );
  if (!request) return { status: "no_email" };

  let result = await callThyrowell(config, request, opts.fetcher, opts.timeoutMs);
  // ThyroWell refused only her phone (a number it cannot message safely): one
  // bad phone must not block her invite. Send once more without it, as the
  // CRM does; the coach can add the number in ThyroWell later.
  if (result.status === "invalid" && request.phone && PHONE_ERROR.test(result.error ?? "")) {
    const { phone: _dropped, ...withoutPhone } = request;
    result = await callThyrowell(config, withoutPhone, opts.fetcher, opts.timeoutMs);
    if (result.status === "invited" && !result.warning) {
      result = { ...result, warning: "Phone number was not accepted; add it in ThyroWell." };
    }
  }
  console.log(`[thyrowell] row=${row} ref=${request.ref} email=${maskEmail(request.email)} status=${result.status}${result.reason ? ` reason=${result.reason}` : ""}`);

  const stamp = stampFor(result);
  if (!stamp) return result;
  try {
    const col = await cols.resolve(THYROWELL_HEADER);
    if (!col.ok) {
      console.warn(`[thyrowell] row=${row} "${THYROWELL_HEADER}" not stamped (${col.reason})`);
      return { ...result, unstamped: true };
    }
    await writeRowCells({ sheets, spreadsheetId, sheetName, row, cells: [{ index: col.index, value: stamp }] });
  } catch (err) {
    // She has her account either way; reporting "failed" here would be a lie.
    console.warn(`[thyrowell] row=${row} stamp write failed:`, err instanceof Error ? err.message : String(err));
    return { ...result, unstamped: true };
  }
  return result;
}

// ── Retry from the dashboard ────────────────────────────────────────────────

/**
 * PURE. The programme amount recorded on her row: "Closed ₹", or "Programme
 * Value" for a win marked while the live sheet had no "Closed ₹" column
 * (before 28-Nov-2026, see app/api/admin/mark). 0 when neither holds a number.
 */
export function closedAmountOf(header: readonly unknown[], values: string[]): number {
  for (const title of ["Closed ₹", "Programme Value"]) {
    const n = parseFloat(cell(values, headerIndex(header, title)).replace(/[,₹\s]/g, ""));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

/**
 * The "Retry" button (POST /api/admin/mark { row, field: "thyrowell" }).
 *
 * WHY its own action: once a win is marked, neither /admin screen offers the
 * win button for that row again, and re-posting "closed" re-stamps Paid At and
 * Programme Closed At with today's date. This writes NOTHING but the ThyroWell
 * stamp and never touches Meta: it is provisionWinOnce, behind one check.
 *
 * Only a paying client may be provisioned, so a row with no positive closed
 * amount is refused (`not_closed`) before anything else is read or sent. The
 * guard column still applies: a row already stamped answers `earlier`.
 */
export async function retryProvision(opts: Parameters<typeof provisionWinOnce>[0]): Promise<ThyrowellResult | { refused: "not_closed" }> {
  const { sheets, spreadsheetId, sheetName, row } = opts;
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: [`${sheetName}!1:1`, `${sheetName}!${row}:${row}`],
  });
  const header = ((res.data.valueRanges?.[0]?.values?.[0] ?? []) as unknown[]).map((c) => String(c ?? ""));
  const values = ((res.data.valueRanges?.[1]?.values?.[0] ?? []) as unknown[]).map((c) => String(c ?? ""));
  if (closedAmountOf(header, values) <= 0) return { refused: "not_closed" };
  return provisionWinOnce(opts);
}
