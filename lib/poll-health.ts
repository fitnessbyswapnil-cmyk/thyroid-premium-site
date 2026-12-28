/**
 * lib/poll-health.ts — the five-minute poll's run lock, its heartbeat, and the
 * verdict GET /api/health answers with.
 *
 * The poll (/api/cron/payment-reminder) sends every timed WhatsApp. Three
 * things live here so they can be tested without the route:
 *
 *   1. The run lock. One D1 statement decides whether this caller may run, so
 *      two callers inside four minutes can never both send. D1 missing or not
 *      answering: the run goes ahead as it always has, because a reminder
 *      matters more than the lock.
 *   2. The heartbeat. One `settings` row written at the end of every live run
 *      that finished. Four fields, no names, phones, ids or error text.
 *   3. The verdict. Six checks, each "ok" or "fail", and nothing else: the
 *      route that serves it is public.
 *
 * No runtime import, on purpose: the Today screen (a client component) reads
 * the banner sentence from here, and the health route should load next to
 * nothing. The D1 types are erased at build time.
 *
 * Table: settings (key, value, updated_at), migrations/0004_settings.sql.
 * This file only ever touches the two keys below.
 */
import type { D1Database } from "./ledger.ts";

// ── The run lock ────────────────────────────────────────────────────────────

export const POLL_LOCK_KEY = "lock:poll";
/** A claim holds for four minutes. The trigger fires every five. */
export const POLL_LOCK_MS = 240_000;

/** A D1 call that has not answered by now is abandoned. */
const D1_TIMEOUT_MS = 2000;

/**
 * claimed: this caller runs. held: another caller claimed inside the window,
 * this one stops. unavailable: no D1, or it threw or did not answer, and the
 * caller runs exactly as it did before the lock existed.
 */
export type PollLock = "claimed" | "held" | "unavailable";

/** The one rule the route applies to a claim: only "held" stops a run. */
export const lockAllowsRun = (lock: PollLock): boolean => lock !== "held";

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Claim the poll for this run. ONE statement, so two racing callers cannot
 * both win: the INSERT adds the row (claimed), or the conflict clause takes
 * over a claim older than the window (claimed), or it changes nothing because
 * a fresh claim exists (held). Never throws.
 */
export async function claimPollLock(
  db: D1Database | null,
  now: number,
  timeoutMs: number = D1_TIMEOUT_MS,
): Promise<PollLock> {
  if (!db) return "unavailable";
  try {
    const res = await withTimeout(
      db
        .prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES ('${POLL_LOCK_KEY}', ?1, ?2)
           ON CONFLICT(key) DO UPDATE SET value = ?1, updated_at = ?2
           WHERE settings.updated_at < ?2 - ${POLL_LOCK_MS}`,
        )
        .bind(String(now), now)
        .run(),
      timeoutMs,
    );
    const changes = res?.meta?.changes;
    // Only a clear "nothing changed" stops a run. No count at all is an
    // answer this code cannot read, and that lets the run through too.
    if (typeof changes !== "number") return "unavailable";
    return changes >= 1 ? "claimed" : "held";
  } catch (err) {
    console.warn("[poll-health] run lock unavailable, running without it:", err instanceof Error ? err.message : String(err));
    return "unavailable";
  }
}

// ── The heartbeat ───────────────────────────────────────────────────────────

export const POLL_HEARTBEAT_KEY = "heartbeat:poll";

/** Everything a run records about itself. Counts and flags only. */
export type PollHeartbeat = {
  /** WhatsApp messages this run sent. */
  sent: number;
  /** The header row was read and the columns the run needs were found. */
  sheetOk: boolean;
  /** A welcome is still "due" more than 30 minutes after its quiz. */
  pendingStale: boolean;
  /** A send in this run was refused for the access token. */
  waTokenError: boolean;
};

/** A stored heartbeat with the time it was written (epoch ms). */
export type StoredHeartbeat = PollHeartbeat & { at: number };

/**
 * The stored value: exactly the four fields, built one by one, so nothing a
 * caller happens to pass alongside them can ever be written.
 */
export function heartbeatValue(h: PollHeartbeat): string {
  const sent = Number.isFinite(h.sent) && h.sent > 0 ? Math.floor(h.sent) : 0;
  return JSON.stringify({
    sent,
    sheetOk: h.sheetOk === true,
    pendingStale: h.pendingStale === true,
    waTokenError: h.waTokenError === true,
  });
}

/** Write this run's heartbeat. False when it did not land. Never throws. */
export async function writePollHeartbeat(
  db: D1Database | null,
  h: PollHeartbeat,
  now: number,
  timeoutMs: number = D1_TIMEOUT_MS,
): Promise<boolean> {
  if (!db) return false;
  try {
    await withTimeout(
      db
        .prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES ('${POLL_HEARTBEAT_KEY}', ?1, ?2)
           ON CONFLICT(key) DO UPDATE SET value = ?1, updated_at = ?2`,
        )
        .bind(heartbeatValue(h), now)
        .run(),
      timeoutMs,
    );
    return true;
  } catch (err) {
    console.warn("[poll-health] heartbeat not written:", err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** A settings row → heartbeat. Null for no row, a bad time or unreadable JSON. */
export function parseHeartbeat(row: { value?: unknown; updated_at?: unknown } | null | undefined): StoredHeartbeat | null {
  if (!row) return null;
  const at = Number(row.updated_at);
  if (!Number.isFinite(at) || at <= 0) return null;
  try {
    const v = JSON.parse(String(row.value ?? "")) as Record<string, unknown>;
    if (!v || typeof v !== "object") return null;
    return {
      at,
      sent: Number(v.sent) || 0,
      // Anything but a clear "healthy" reads as not healthy.
      sheetOk: v.sheetOk === true,
      pendingStale: v.pendingStale !== false,
      waTokenError: v.waTokenError !== false,
    };
  } catch {
    return null;
  }
}

/**
 * The last heartbeat, for the Today screen. null: no D1 here, or no run has
 * reported yet. undefined: D1 is there but did not answer, which is "unknown",
 * not "never ran".
 */
export async function readPollHeartbeat(
  db: D1Database | null,
  timeoutMs: number = D1_TIMEOUT_MS,
): Promise<StoredHeartbeat | null | undefined> {
  if (!db) return null;
  try {
    const row = await withTimeout(
      db
        .prepare("SELECT value, updated_at FROM settings WHERE key = ?1")
        .bind(POLL_HEARTBEAT_KEY)
        .first<{ value: string; updated_at: number }>(),
      timeoutMs,
    );
    return parseHeartbeat(row);
  } catch {
    return undefined;
  }
}

// ── What a run measures for its heartbeat ───────────────────────────────────

/** The header titles the poll cannot work without. */
export const POLL_REQUIRED_HEADERS = ["Timestamp", "Lead ID", "Name", "Phone"] as const;

/** The header row was read, and every column the run needs is in it by name. */
export function pollSheetOk(header: readonly unknown[]): boolean {
  if (!Array.isArray(header) || header.length === 0) return false;
  const have = new Set(header.map((h) => String(h ?? "").trim().toLowerCase()));
  return POLL_REQUIRED_HEADERS.every((t) => have.has(t.toLowerCase()));
}

/** A welcome still "due" this long after the quiz is a lead left waiting. */
export const PENDING_STALE_MS = 30 * 60_000;

/**
 * After the welcome stage: is any row still "due" more than 30 minutes after
 * its quiz? `settledRows` are the sheet rows this run stamped (sent, booked,
 * expired and so on), which the rows read at the start of the run still show
 * as "due". The due value and the time parser are passed in, so this file
 * imports nothing.
 */
export function welcomePendingStale(opts: {
  rows: readonly (readonly unknown[])[];
  welcomeCol: number;
  createdAtCol: number;
  dueValue: string;
  parseTime: (raw: string) => number | null;
  settledRows: ReadonlySet<number>;
  now: number;
}): boolean {
  const { rows, welcomeCol, createdAtCol, dueValue, parseTime, settledRows, now } = opts;
  if (welcomeCol < 0 || createdAtCol < 0) return false;
  const due = dueValue.trim().toLowerCase();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? [];
    if (String(row[welcomeCol] ?? "").trim().toLowerCase() !== due) continue;
    // Sheet row numbers: row 1 is the header, so the first data row is 2.
    if (settledRows.has(i + 2)) continue;
    const at = parseTime(String(row[createdAtCol] ?? "").trim());
    if (at !== null && now - at > PENDING_STALE_MS) return true;
  }
  return false;
}

// ── The verdict (GET /api/health) ───────────────────────────────────────────

/** The last run must be newer than this. */
export const POLL_FRESH_MS = 15 * 60_000;
/** The ad-spend cache must be newer than this. The refresh runs hourly. */
export const SPEND_FRESH_MS = 6 * 3_600_000;
/** How far back a dead Meta event counts. */
export const DEAD_EVENT_WINDOW_MS = 24 * 3_600_000;
/**
 * A real event still failing after this many tries counts too, about four
 * hours after its first send. The retry job keeps trying it for days. The
 * same number as lib/ledger MIN_ATTEMPTS (a test holds the two together).
 */
export const STUCK_EVENT_ATTEMPTS = 5;
/**
 * SQL, for meta_events: "given up within the time since ?1", as near as the
 * table can tell. It has no column for that moment, only for when the row was
 * created. An event given up within its first tries was created the same day;
 * one tried for longer was created up to 2 days before (Lead and Schedule) or
 * up to 6 (lib/ledger PAIRED_EVENTS, RETRY_WINDOW_S).
 */
export const GAVE_UP_SINCE_SQL = `(status = 'dead' AND created_at >= ?1 - CASE
  WHEN attempts <= ${STUCK_EVENT_ATTEMPTS} THEN 0
  WHEN event_name IN ('Lead', 'Schedule') THEN ${2 * 24 * 3_600_000}
  ELSE ${6 * 24 * 3_600_000} END)`;

export type HealthInputs = {
  /** The poll's last heartbeat; null when there is none or it cannot be read. */
  heartbeat: StoredHeartbeat | null;
  /** Meta events that went dead inside the window, or are still failing after STUCK_EVENT_ATTEMPTS; null when unreadable. */
  deadMetaEvents: number | null;
  /** When ad spend was last fetched (epoch ms); null when never or unreadable. */
  spendFetchedAt: number | null;
};

export const HEALTH_CHECKS = ["poll", "meta", "leads", "whatsapp", "spend", "sheet"] as const;
export type HealthCheck = (typeof HEALTH_CHECKS)[number];
export type HealthVerdict = { ok: boolean; checks: Record<HealthCheck, "ok" | "fail"> };

/**
 * The checks that decide the HTTP status: the ones that mean timed messages
 * are not going out. The other three still show in the body, and `ok` in the
 * body still means all six. They stay out of the status on purpose: an outside
 * watchdog stops calling an address that keeps failing, and a check that can
 * stay red for most of a day would switch it off while messages still run.
 */
export const HEALTH_ALARM_CHECKS = ["poll", "whatsapp", "sheet"] as const satisfies readonly HealthCheck[];

/** 200 while every alarm check passes, else 503. */
export function healthStatus(verdict: HealthVerdict): 200 | 503 {
  return HEALTH_ALARM_CHECKS.every((key) => verdict.checks[key] === "ok") ? 200 : 503;
}

/**
 * The whole public answer. `inputs` null means nothing could be read (no D1,
 * as in local dev, or the read failed): every check fails.
 */
export function healthVerdict(inputs: HealthInputs | null, now: number): HealthVerdict {
  const beat = inputs?.heartbeat ?? null;
  const spendAt = inputs?.spendFetchedAt ?? null;
  const pass: Record<HealthCheck, boolean> = {
    poll: !!beat && now - beat.at < POLL_FRESH_MS,
    meta: inputs?.deadMetaEvents === 0,
    leads: !!beat && beat.pendingStale === false,
    whatsapp: !!beat && beat.waTokenError === false,
    spend: spendAt !== null && Number.isFinite(spendAt) && spendAt > 0 && now - spendAt < SPEND_FRESH_MS,
    sheet: !!beat && beat.sheetOk === true,
  };
  const checks = {} as Record<HealthCheck, "ok" | "fail">;
  for (const key of HEALTH_CHECKS) checks[key] = pass[key] ? "ok" : "fail";
  return { ok: HEALTH_CHECKS.every((key) => pass[key]), checks };
}

/**
 * Everything the verdict needs, in ONE D1 batch of three reads. No Sheets,
 * Graph or Cal.com call. Null when there is no D1 or the batch failed.
 *
 * The Meta count is the events given up inside the window (GAVE_UP_SINCE_SQL),
 * plus every real event still failing after STUCK_EVENT_ATTEMPTS, whatever its
 * age.
 */
export async function readHealthInputs(
  db: D1Database | null,
  now: number,
  timeoutMs: number = D1_TIMEOUT_MS,
): Promise<HealthInputs | null> {
  if (!db) return null;
  try {
    const res = await withTimeout(
      db.batch([
        db.prepare("SELECT value, updated_at FROM settings WHERE key = ?1").bind(POLL_HEARTBEAT_KEY),
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM meta_events
             WHERE ${GAVE_UP_SINCE_SQL}
                OR (status = 'failed' AND test_code IS NULL AND attempts >= ${STUCK_EVENT_ATTEMPTS})`,
          )
          .bind(now - DEAD_EVENT_WINDOW_MS),
        // Newer of: the newest stored day, or a refresh that came back clean.
        // A quiet ad account returns no days, and that is still a good fetch.
        // Both halves are key lookups (date and kind are the primary keys), so
        // a call reads two rows however long the history is.
        db.prepare(
          `SELECT MAX(t) AS t FROM (
             SELECT fetched_at AS t FROM (SELECT fetched_at FROM ad_spend_daily ORDER BY date DESC LIMIT 1)
             UNION ALL
             SELECT fetched_at AS t FROM ads_snapshot WHERE kind = 'refresh' AND (error IS NULL OR error = '')
           )`,
        ),
      ]),
      timeoutMs,
    );
    const first = (i: number) => (res[i]?.results?.[0] ?? null) as Record<string, unknown> | null;
    const dead = first(1);
    const spend = first(2);
    const n = Number(dead?.n);
    const t = Number(spend?.t);
    return {
      heartbeat: parseHeartbeat(first(0)),
      deadMetaEvents: dead && Number.isFinite(n) ? n : null,
      spendFetchedAt: spend?.t != null && Number.isFinite(t) && t > 0 ? t : null,
    };
  } catch {
    return null;
  }
}

// ── The Today screen ────────────────────────────────────────────────────────

/** Today shows its red line when the last run is older than this. */
export const POLL_STALE_BANNER_MS = 20 * 60_000;

export type PollStatus = { lastRunAt: string | null; stale: boolean };

/** `at` null: no run has ever reported, which is stale. */
export function pollStatus(at: number | null, now: number): PollStatus {
  if (at === null || !Number.isFinite(at) || at <= 0) return { lastRunAt: null, stale: true };
  return { lastRunAt: new Date(at).toISOString(), stale: now - at > POLL_STALE_BANNER_MS };
}

/** "14:07" in India time, the owner's clock. */
function hhmmIST(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(t);
}

/** The red line on Today. "" when the poll is running, or its state is unknown. */
export function pollBannerText(poll: PollStatus | null | undefined): string {
  if (!poll || !poll.stale) return "";
  const at = poll.lastRunAt ? hhmmIST(poll.lastRunAt) : "";
  if (!at) return "Timed messages have never reported a run on this system.";
  return `Timed messages have not run since ${at}. Reminders are not going out. Check cron in Cloudflare.`;
}
