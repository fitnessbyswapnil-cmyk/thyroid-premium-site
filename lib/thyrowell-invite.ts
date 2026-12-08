/**
 * lib/thyrowell-invite.ts — SERVER-ONLY. The desk's "Send ThyroWell invite":
 * the switch, the queue with its 15-minute wait, and the signed call that
 * asks ThyroWell to make her account.
 *
 * WHAT CROSSES TO THYROWELL
 * Five named keys and nothing else: her email, her name, her phone, the word
 * "site", and her lead id. Nothing about her health, her answers, her
 * programme or what she paid. PROVISION_KEYS is that list; the body is built
 * from it key by key, so nothing a caller passes alongside can ride along.
 *
 * THREE THINGS KEEP IT SHUT UNTIL THE OWNER OPENS IT
 *  1. THYROWELL_INVITE: unset or anything but "owner" / "on" is off. Off, the
 *     routes answer 404 and nothing is read, written or sent.
 *  2. THYROWELL_PROVISION_URL and THYROWELL_PROVISION_SECRET: with either one
 *     unset (or the address not https, or the secret shorter than 16
 *     characters, which ThyroWell would refuse anyway) nothing is queued and
 *     nothing is sent. The desk says it is not set up yet.
 *  3. "owner": only a row that is the owner's own test identity
 *     (lib/owner-filter isOwnerTestIdentity) can be queued or sent.
 *
 * WHO IT IS FOR IS CHECKED TWICE
 * When he queues it: the row he is looking at must still hold the lead id and
 * the last four digits of the phone his screen showed. When it is sent, 15
 * minutes later: the row is read again and must still hold that lead id (the
 * sheet may have been sorted in between). A mismatch sends nothing.
 *
 * WHAT IS KEPT
 * One D1 row per invite: an id, her lead id, the sheet row, the email he
 * typed, a status, times, a try count and a reason CODE. Her name and phone
 * are read from her sheet row at send time and never stored here. The log
 * line is the invite id and the status. ThyroWell's answer is read for two
 * words (status, reason) and is never stored or logged.
 *
 * Nothing here sends to Meta or WhatsApp, and no event is added.
 *
 * Everything that talks to the outside (D1, the sheet, fetch, the clock) is
 * handed in, so lib/thyrowell-invite.test.ts runs all of it on fakes.
 */
import type { D1Database } from "./ledger.ts";
import { isOwnerTestIdentity, PLACEHOLDER_EMAIL } from "./owner-filter.ts";
import { looksLikeEmail, type InviteMode, type InviteStatus, type InviteView } from "./thyrowell-invite-words.ts";

type Env = Record<string, string | undefined>;

// ── The switches ────────────────────────────────────────────────────────────

/** Exact words only, after trimming: "owner" or "on". Anything else, or nothing, is off. */
export function inviteMode(env: Env = process.env): InviteMode {
  const raw = String(env.THYROWELL_INVITE ?? "").trim();
  return raw === "owner" || raw === "on" ? raw : "off";
}

/** ThyroWell treats a shorter secret as none at all; so does the desk. */
export const MIN_SECRET_LENGTH = 16;

export type ProvisionConfig = { url: string; secret: string };

/**
 * Where to send and what to sign with, or null when it is not set up: either
 * value missing, the address not an https address, or the secret too short.
 * The host is never written in code; it comes only from the setting.
 */
export function provisionConfig(env: Env = process.env): ProvisionConfig | null {
  const url = String(env.THYROWELL_PROVISION_URL ?? "").trim();
  const secret = String(env.THYROWELL_PROVISION_SECRET ?? "").trim();
  if (!url || secret.length < MIN_SECRET_LENGTH) return null;
  try {
    if (new URL(url).protocol !== "https:") return null;
  } catch {
    return null;
  }
  return { url, secret };
}

// ── The signed request ──────────────────────────────────────────────────────

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * The headers of one call. The signature is "sha256=" and the lower-case hex
 * HMAC-SHA256 of "<timestamp>.<raw body>", keyed with the shared secret.
 * `rawBody` must be the exact text that is sent: the receiver checks the bytes
 * it got. The one place the scheme lives, so changing it is a change here.
 */
export async function signProvision(secret: string, timestamp: string, rawBody: string): Promise<Record<string, string>> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(`${timestamp}.${rawBody}`));
  return {
    "Content-Type": "application/json",
    "X-Provision-Timestamp": timestamp,
    "X-Provision-Signature": `sha256=${hex(mac)}`,
  };
}

/** The only keys a body may hold, in the order they are written. */
export const PROVISION_KEYS = ["email", "fullName", "phone", "source", "ref"] as const;
export const MAX_BODY_BYTES = 4096;
export const MAX_NAME_LENGTH = 80;
/** ThyroWell's rule for `ref`. Every lead id the funnel mints fits it. */
export const REF_SHAPE = /^[A-Za-z0-9_-]{1,64}$/;

/** Control characters out, runs of spaces to one, at most 80 characters. */
export function cleanName(raw: unknown): string {
  return String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
}

/**
 * Her number with its country code, or "" when the sheet holds nothing usable.
 * A 10-digit number is an Indian mobile (the funnel collects nothing else);
 * a longer one is passed with the code it already carries.
 */
export function provisionPhone(raw: unknown): string {
  const d = String(raw ?? "").trim().replace(/\.0$/, "").replace(/\D/g, "");
  if (d.length === 10) return `+91${d}`;
  if (d.length === 11 && d.startsWith("0")) return `+91${d.slice(1)}`;
  if (d.length >= 11 && d.length <= 15) return `+${d}`;
  return "";
}

/**
 * The exact text to send, or null when it cannot be a valid request: no
 * usable email, no name, a `ref` ThyroWell would refuse, or over 4096 bytes.
 */
export function provisionBody(o: { email: string; fullName: string; phone?: string | null; ref: string }): string | null {
  const email = String(o.email ?? "").trim().toLowerCase();
  const fullName = cleanName(o.fullName);
  const phone = String(o.phone ?? "").trim();
  const ref = String(o.ref ?? "");
  if (!looksLikeEmail(email) || !fullName || !REF_SHAPE.test(ref)) return null;
  const all: Record<(typeof PROVISION_KEYS)[number], string> = { email, fullName, phone, source: "site", ref };
  const body: Record<string, string> = {};
  for (const k of PROVISION_KEYS) {
    if (k === "phone" && !phone) continue;
    body[k] = all[k];
  }
  const raw = JSON.stringify(body);
  return new TextEncoder().encode(raw).length <= MAX_BODY_BYTES ? raw : null;
}

// ── What ThyroWell answered ─────────────────────────────────────────────────

export type ProvisionAnswer = { http: number; status: string; reason: string; retryAfter: string | null };

export type SendOutcome =
  /** Done. */
  | { kind: "done"; status: "created" | "exists" }
  /** Stopped. Never retried by itself; he is told why. */
  | { kind: "stop"; reason: string }
  /** Try again later, and not sooner than `waitMs` from now. */
  | { kind: "retry"; reason: "gave_up" | "busy"; waitMs: number };

const REFUSALS = new Set(["invalid", "conflict", "owner_only"]);
const DAY_MS = 24 * 60 * 60 * 1000;

/** Retry-After in whole seconds → ms, at most a day. Anything else is 0. */
function retryAfterMs(raw: string | null): number {
  const s = String(raw ?? "").trim();
  if (!/^\d{1,6}$/.test(s)) return 0;
  return Math.min(Number(s) * 1000, DAY_MS);
}

/**
 * PURE. One answer (or no answer at all) → what happens to the invite.
 *
 *   200 created / exists          done
 *   200 no_email                  stop: he adds her email
 *   401                           stop: the secret or the clock
 *   403 + reason                  stop: correctly signed, and refused
 *   429                           retry, not sooner than Retry-After
 *   5xx, no answer, timeout       retry
 *   anything else                 stop
 */
export function mapAnswer(a: ProvisionAnswer | "network"): SendOutcome {
  if (a === "network") return { kind: "retry", reason: "gave_up", waitMs: 0 };
  if (a.http >= 200 && a.http < 300) {
    if (a.status === "created" || a.status === "exists") return { kind: "done", status: a.status };
    if (a.status === "no_email") return { kind: "stop", reason: "no_email" };
    return { kind: "stop", reason: "unexpected" };
  }
  if (a.http === 401) return { kind: "stop", reason: "unauthorized" };
  if (a.http === 403) return { kind: "stop", reason: REFUSALS.has(a.reason) ? `refused_${a.reason}` : "refused" };
  if (a.http === 429) return { kind: "retry", reason: "busy", waitMs: retryAfterMs(a.retryAfter) };
  if (a.http >= 500) return { kind: "retry", reason: "gave_up", waitMs: 0 };
  return { kind: "stop", reason: "unexpected" };
}

// ── The queue ───────────────────────────────────────────────────────────────

/** The wait between his tap and the earliest send. */
export const INVITE_WAIT_MS = 15 * 60 * 1000;
/** At most this many calls for one invite. */
export const MAX_TRIES = 6;
/** The wait after try 1, 2, 3, 4, 5: six tries inside a day. */
export const RETRY_WAITS_MS = [15, 60, 180, 360, 720].map((m) => m * 60 * 1000);
/** An invite still pending this long after its first send time is stopped, unsent. */
export const GIVE_UP_AFTER_MS = DAY_MS;
/** Invites sent in one run. */
export const RUN_LIMIT = 5;
/** One call may take this long. */
export const POST_TIMEOUT_MS = 10_000;
/** While a call is in flight, another run leaves the invite alone for this long. */
const CLAIM_LEASE_MS = 10 * 60 * 1000;

/**
 * The store. `"row"` is quoted because the word means something to SQLite.
 * The two unique indexes are the "one live invite per email, and per lead"
 * rule, held by the database so two taps in the same second cannot both land.
 */
export const THYROWELL_INVITES_DDL = [
  `CREATE TABLE IF NOT EXISTS thyrowell_invites (
    id          TEXT PRIMARY KEY,
    lead_id     TEXT NOT NULL,
    "row"       INTEGER NOT NULL,
    email       TEXT NOT NULL,
    status      TEXT NOT NULL,
    send_after  INTEGER NOT NULL,
    tries       INTEGER NOT NULL DEFAULT 0,
    last_error  TEXT,
    created_at  INTEGER NOT NULL,
    done_at     INTEGER
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS thyrowell_invites_live_email ON thyrowell_invites (email) WHERE status IN ('pending', 'created', 'exists')`,
  `CREATE UNIQUE INDEX IF NOT EXISTS thyrowell_invites_live_lead ON thyrowell_invites (lead_id) WHERE status IN ('pending', 'created', 'exists')`,
  `CREATE INDEX IF NOT EXISTS thyrowell_invites_due ON thyrowell_invites (status, send_after)`,
];

type InviteRow = {
  id: string;
  lead_id: string;
  row: number;
  email: string;
  status: InviteStatus;
  send_after: number;
  tries: number;
  last_error: string | null;
  created_at: number;
  done_at: number | null;
};

const COLUMNS = `id, lead_id, "row", email, status, send_after, tries, last_error, created_at, done_at`;
const LIVE = `('pending', 'created', 'exists')`;

const toView = (r: InviteRow): InviteView => ({
  id: r.id,
  leadId: r.lead_id,
  status: r.status,
  sendAfter: Number(r.send_after),
  doneAt: r.done_at == null ? null : Number(r.done_at),
  reason: r.status === "failed" ? String(r.last_error ?? "") : "",
});

const tableReady = new WeakSet<D1Database>();

/** Create the table if it is missing, once per isolate and database. */
async function ensureTable(db: D1Database): Promise<void> {
  if (tableReady.has(db)) return;
  await db.batch(THYROWELL_INVITES_DDL.map((sql) => db.prepare(sql)));
  tableReady.add(db);
}

/** Who a sheet row is, as far as an invite needs to know. */
export type RowIdentity = { leadId: string; name: string; phone: string; email: string };

const digits = (v: unknown) => String(v ?? "").trim().replace(/\.0$/, "").replace(/\D/g, "");
const last4Of = (phone: unknown) => digits(phone).slice(-4);

/** The email on her row, or "" when it is the shared placeholder or not an address. */
export function usableEmail(raw: unknown): string {
  const e = String(raw ?? "").trim().toLowerCase();
  return e && e !== PLACEHOLDER_EMAIL && looksLikeEmail(e) ? e : "";
}

export type Reply = { http: number; body: Record<string, unknown> };
const reply = (http: number, body: Record<string, unknown>): Reply => ({ http, body });

/** Off answers 404, as if the route were not there. Not set up answers 503. */
function shut(mode: InviteMode, config: ProvisionConfig | null): Reply | null {
  if (mode === "off") return reply(404, { error: "not_found" });
  if (!config) return reply(503, { error: "not_configured" });
  return null;
}

type OwnerRule = (who: { name: string; email: string; phone: string }) => boolean;
const ownerRow: OwnerRule = (who) => isOwnerTestIdentity(who);

export type InviteDeps = {
  mode: InviteMode;
  config: ProvisionConfig | null;
  db: () => Promise<D1Database | null>;
  /** Her rows, read fresh from the sheet. Throws when the sheet cannot be read. */
  readRows: (rows: number[]) => Promise<Map<number, RowIdentity>>;
  now: number;
  /** Omit for lib/owner-filter's rule. */
  isOwnerRow?: OwnerRule;
  newId?: () => string;
};

async function liveInvite(db: D1Database, email: string, leadId: string): Promise<InviteRow | null> {
  return db
    .prepare(`SELECT ${COLUMNS} FROM thyrowell_invites WHERE status IN ${LIVE} AND (email = ?1 OR lead_id = ?2) ORDER BY created_at DESC LIMIT 1`)
    .bind(email, leadId)
    .first<InviteRow>();
}

/**
 * POST { row, leadId, last4, email }: queue her invite for 15 minutes from now.
 *
 *   404 not_found       the switch is off
 *   503 not_configured  the address or the secret is not set
 *   400 bad_request     the four values are not all there
 *   409 row_mismatch    the row no longer holds that lead id and those four digits
 *   403 owner_only      owner mode, and the row is not his own
 *   422 no_email        the email is not an address
 *   200                 her invite: the one just queued, or the live one she already had
 */
export async function requestInvite(
  input: { row?: unknown; leadId?: unknown; last4?: unknown; email?: unknown },
  deps: InviteDeps,
): Promise<Reply> {
  const closed = shut(deps.mode, deps.config);
  if (closed) return closed;

  const row = Number(input.row);
  const leadId = String(input.leadId ?? "").trim();
  const last4 = String(input.last4 ?? "").trim();
  // Row 1 is the header. A lead id that is not a valid `ref` could never be sent.
  if (!Number.isInteger(row) || row < 2 || row > 100000 || !REF_SHAPE.test(leadId) || !/^\d{4}$/.test(last4)) {
    return reply(400, { error: "bad_request" });
  }

  let who: RowIdentity | undefined;
  try {
    who = (await deps.readRows([row])).get(row);
  } catch {
    return reply(503, { error: "sheet_unavailable" });
  }
  if (!who || who.leadId !== leadId || last4Of(who.phone) !== last4) return reply(409, { error: "row_mismatch" });
  if (deps.mode === "owner" && !(deps.isOwnerRow ?? ownerRow)(who)) return reply(403, { error: "owner_only" });

  // The shared placeholder address is nobody's inbox: it counts as no email.
  const email = usableEmail(input.email);
  if (!email) return reply(422, { error: "no_email" });

  const db = await deps.db();
  if (!db) return reply(503, { error: "no_ledger" });
  try {
    await ensureTable(db);
    const already = await liveInvite(db, email, leadId);
    if (already) return reply(200, { ok: true, existing: true, invite: toView(already) });

    const id = (deps.newId ?? (() => crypto.randomUUID()))();
    // OR IGNORE: a second tap that lost the race lands on the unique index, and
    // the invite that won is read back below.
    await db
      .prepare(
        `INSERT OR IGNORE INTO thyrowell_invites (id, lead_id, "row", email, status, send_after, tries, created_at)
         VALUES (?1, ?2, ?3, ?4, 'pending', ?5, 0, ?6)`,
      )
      .bind(id, leadId, row, email, deps.now + INVITE_WAIT_MS, deps.now)
      .run();
    const made = await liveInvite(db, email, leadId);
    if (!made) return reply(503, { error: "no_ledger" });
    console.log(`[thyrowell-invite] id=${made.id} status=${made.status}`);
    return reply(200, { ok: true, existing: made.id !== id, invite: toView(made) });
  } catch {
    return reply(503, { error: "no_ledger" });
  }
}

/** DELETE { id }: cancel, only while it is pending. Otherwise her invite comes back as it is. */
export async function cancelInvite(
  id: unknown,
  deps: { mode: InviteMode; db: () => Promise<D1Database | null>; now: number },
): Promise<Reply> {
  if (deps.mode === "off") return reply(404, { error: "not_found" });
  const key = String(id ?? "").trim();
  if (!key || key.length > 64) return reply(400, { error: "bad_request" });
  const db = await deps.db();
  if (!db) return reply(503, { error: "no_ledger" });
  try {
    await ensureTable(db);
    const done = await db
      .prepare(`UPDATE thyrowell_invites SET status = 'cancelled', done_at = ?2 WHERE id = ?1 AND status = 'pending'`)
      .bind(key, deps.now)
      .run();
    const now = await db.prepare(`SELECT ${COLUMNS} FROM thyrowell_invites WHERE id = ?1`).bind(key).first<InviteRow>();
    if (!now) return reply(404, { error: "invite_not_found" });
    if (done?.meta?.changes === 1) console.log(`[thyrowell-invite] id=${now.id} status=${now.status}`);
    return reply(200, { ok: true, cancelled: done?.meta?.changes === 1, invite: toView(now) });
  } catch {
    return reply(503, { error: "no_ledger" });
  }
}

/** GET: the switch as the desk needs it, and with ?leadId= her latest invite. */
export async function inviteStatus(
  leadId: string | null,
  deps: { mode: InviteMode; config: ProvisionConfig | null; db: () => Promise<D1Database | null> },
): Promise<Reply> {
  if (deps.mode === "off") return reply(404, { error: "not_found" });
  const base = { ok: true, mode: deps.mode, ready: !!deps.config };
  const key = String(leadId ?? "").trim();
  if (!key) return reply(200, base);
  if (!REF_SHAPE.test(key)) return reply(400, { error: "bad_request" });
  const db = await deps.db();
  if (!db) return reply(200, { ...base, invite: null });
  try {
    await ensureTable(db);
    const latest = await db
      .prepare(`SELECT ${COLUMNS} FROM thyrowell_invites WHERE lead_id = ?1 ORDER BY created_at DESC LIMIT 1`)
      .bind(key)
      .first<InviteRow>();
    return reply(200, { ...base, invite: latest ? toView(latest) : null });
  } catch {
    return reply(200, { ...base, invite: null });
  }
}

/**
 * POST { find: { phone } }: her row, for the form. The newest row with that
 * number that carries a lead id; what the queue call then has to match.
 * Reads only. The email is her row's, or "" when it holds none worth showing.
 */
export async function findForInvite(
  phone: unknown,
  deps: {
    mode: InviteMode;
    config: ProvisionConfig | null;
    db: () => Promise<D1Database | null>;
    /** Throws when the sheet cannot be read. */
    findRow: (phone10: string) => Promise<({ row: number } & RowIdentity) | null>;
    isOwnerRow?: OwnerRule;
  },
): Promise<Reply> {
  const closed = shut(deps.mode, deps.config);
  if (closed) return closed;
  const phone10 = digits(phone).slice(-10);
  if (phone10.length !== 10) return reply(400, { error: "bad_request" });
  let found: ({ row: number } & RowIdentity) | null;
  try {
    found = await deps.findRow(phone10);
  } catch {
    return reply(503, { error: "sheet_unavailable" });
  }
  if (!found || !REF_SHAPE.test(found.leadId)) return reply(404, { error: "lead_not_found" });
  if (deps.mode === "owner" && !(deps.isOwnerRow ?? ownerRow)(found)) return reply(403, { error: "owner_only" });
  const latest = await inviteStatus(found.leadId, deps);
  return reply(200, {
    ok: true,
    row: found.row,
    leadId: found.leadId,
    last4: last4Of(found.phone),
    email: usableEmail(found.email),
    invite: latest.body.invite ?? null,
  });
}

// ── The send ────────────────────────────────────────────────────────────────

export type RunDeps = {
  mode: InviteMode;
  config: ProvisionConfig | null;
  db: () => Promise<D1Database | null>;
  readRows: (rows: number[]) => Promise<Map<number, RowIdentity>>;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  now: () => number;
  isOwnerRow?: OwnerRule;
  limit?: number;
};

export type InviteRun =
  | { ran: false; why: "off" | "not_configured" | "no_ledger" | "sheet_unavailable" | "failed" }
  | { ran: true; due: number; created: number; exists: number; failed: number; retry: number; skipped: number };

/** One call, with its 10-second limit. Two words are read from the answer and nothing else. */
async function post(deps: RunDeps, url: string, headers: Record<string, string>, body: string): Promise<ProvisionAnswer | "network"> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POST_TIMEOUT_MS);
  try {
    // redirect "manual": the signed body goes to the configured address and nowhere it points on to.
    const res = await deps.fetch(url, { method: "POST", headers, body, signal: controller.signal, redirect: "manual" });
    let status = "";
    let reason = "";
    try {
      const j = JSON.parse((await res.text()).slice(0, 2000)) as { status?: unknown; reason?: unknown } | null;
      if (j && typeof j === "object") {
        if (typeof j.status === "string") status = j.status;
        if (typeof j.reason === "string") reason = j.reason;
      }
    } catch {
      // Not JSON: the HTTP code alone decides.
    }
    return { http: res.status, status, reason, retryAfter: res.headers.get("retry-after") };
  } catch {
    return "network";
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One run: every pending invite whose time has come, at most RUN_LIMIT.
 *
 * For each one, in this order:
 *  - still pending a day after its first send time: stopped, nothing sent;
 *  - her row read again: another lead id there now means "Row moved", nothing sent;
 *  - owner mode and the row is not his own: left as it is, nothing sent;
 *  - claimed (try count + 1, and held for ten minutes so an overlapping run
 *    leaves it alone), then signed and sent;
 *  - the answer decides: done, stopped with its reason, or pending again with
 *    its next time. After MAX_TRIES calls, or when the next time would fall
 *    past the day, it is stopped.
 *
 * A cancelled invite is never selected. Never throws.
 */
export async function runInvites(deps: RunDeps): Promise<InviteRun> {
  if (deps.mode === "off") return { ran: false, why: "off" };
  if (!deps.config) return { ran: false, why: "not_configured" };
  const config = deps.config;
  const db = await deps.db();
  if (!db) return { ran: false, why: "no_ledger" };

  const tally = { due: 0, created: 0, exists: 0, failed: 0, retry: 0, skipped: 0 };
  const log = (id: string, status: string) => console.log(`[thyrowell-invite] id=${id} status=${status}`);
  /** End an invite. Only a pending one, so a cancel that landed first is kept. */
  const finish = async (id: string, status: InviteStatus, reason: string | null, from = `('pending')`) => {
    const r = await db
      .prepare(`UPDATE thyrowell_invites SET status = ?2, done_at = ?3, last_error = ?4 WHERE id = ?1 AND status IN ${from}`)
      .bind(id, status, deps.now(), reason)
      .run();
    if (r?.meta?.changes === 1) log(id, status);
  };

  try {
    await ensureTable(db);
    const due = (
      await db
        .prepare(`SELECT ${COLUMNS} FROM thyrowell_invites WHERE status = 'pending' AND send_after <= ?1 ORDER BY send_after LIMIT ?2`)
        .bind(deps.now(), deps.limit ?? RUN_LIMIT)
        .all<InviteRow>()
    ).results;
    tally.due = due.length;
    if (!due.length) return { ran: true, ...tally };

    const fresh: InviteRow[] = [];
    for (const inv of due) {
      if (deps.now() > Number(inv.created_at) + INVITE_WAIT_MS + GIVE_UP_AFTER_MS) {
        await finish(inv.id, "failed", "timed_out");
        tally.failed++;
      } else fresh.push(inv);
    }
    if (!fresh.length) return { ran: true, ...tally };

    let rows: Map<number, RowIdentity>;
    try {
      rows = await deps.readRows([...new Set(fresh.map((i) => Number(i.row)))]);
    } catch {
      // Nothing was sent and nothing is counted against her invite.
      return { ran: false, why: "sheet_unavailable" };
    }

    /** One invite, start to finish. Answers with the count it belongs in. */
    const sendOne = async (inv: InviteRow): Promise<"created" | "exists" | "failed" | "retry" | "skipped"> => {
      const who = rows.get(Number(inv.row));
      if (!who || who.leadId !== inv.lead_id) {
        await finish(inv.id, "failed", "row_moved");
        return "failed";
      }
      if (deps.mode === "owner" && !(deps.isOwnerRow ?? ownerRow)(who)) return "skipped";
      const body = provisionBody({ email: inv.email, fullName: who.name, phone: provisionPhone(who.phone), ref: inv.lead_id });
      if (!body) {
        await finish(inv.id, "failed", cleanName(who.name) ? "no_email" : "no_name");
        return "failed";
      }

      const tries = Number(inv.tries) + 1;
      const claim = await db
        .prepare(`UPDATE thyrowell_invites SET tries = ?2, send_after = ?3 WHERE id = ?1 AND status = 'pending' AND tries = ?4`)
        .bind(inv.id, tries, deps.now() + CLAIM_LEASE_MS, Number(inv.tries))
        .run();
      if (claim?.meta?.changes !== 1) return "skipped";

      const timestamp = String(Math.floor(deps.now() / 1000));
      const outcome = mapAnswer(await post(deps, config.url, await signProvision(config.secret, timestamp, body), body));

      if (outcome.kind === "done") {
        // Also over a cancel that landed while the call was in flight: the
        // account exists, and the desk must say so.
        await finish(inv.id, outcome.status, null, `('pending', 'cancelled')`);
        return outcome.status;
      }
      if (outcome.kind === "stop") {
        await finish(inv.id, "failed", outcome.reason);
        return "failed";
      }
      const giveUpAt = Number(inv.created_at) + INVITE_WAIT_MS + GIVE_UP_AFTER_MS;
      const next = deps.now() + Math.max(RETRY_WAITS_MS[tries - 1] ?? 0, outcome.waitMs);
      if (tries >= MAX_TRIES || next > giveUpAt) {
        await finish(inv.id, "failed", outcome.reason);
        return "failed";
      }
      await db
        .prepare(`UPDATE thyrowell_invites SET send_after = ?2, last_error = ?3 WHERE id = ?1 AND status = 'pending'`)
        .bind(inv.id, next, outcome.reason)
        .run();
      log(inv.id, "pending");
      return "retry";
    };

    for (const inv of fresh) {
      try {
        tally[await sendOne(inv)]++;
      } catch {
        // One invite's trouble never stops the next one. It stays as it is.
        tally.skipped++;
      }
    }
    return { ran: true, ...tally };
  } catch {
    return { ran: false, why: "failed" };
  }
}
