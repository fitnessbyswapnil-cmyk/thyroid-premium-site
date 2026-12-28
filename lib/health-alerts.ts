/**
 * lib/health-alerts.ts — PURE but for the three D1/reader functions at the
 * bottom. The one dot on the desk: green, or red with the reason.
 *
 * FIVE CHECKS, each "ok", "alert" or "unknown":
 *   ads       yesterday's ad spend (India's calendar day) was ₹0
 *   whatsapp  more than 10% of WhatsApp messages failed over the last 24 hours
 *   fathom    lib/fathom-health's reason: "ingest_stale" (no recording in 7
 *             days) and "silent_after_slot" (a held call with no recording 24
 *             hours after it ended) are alerts; "unknown", "slots_unknown" and
 *             "no_ingest" (nothing ever ingested) are unknown
 *   meta      a Meta event was given up on ('dead') in the last 24 hours, or
 *             is still failing after five tries, the same count GET
 *             /api/health reads (lib/poll-health)
 *   cron      the five-minute job has not reported a run in 20 minutes, the
 *             same rule as Today's red line (lib/poll-health pollStatus)
 * The dot is red when any check is "alert". "unknown" (a store that could not
 * be read, a rate nobody supplied) never turns it red: the check shows as
 * unknown instead.
 *
 * SINCE WHEN. runHealthJobs (lib/jobs/health.ts) stores each check's state
 * and the time it began in D1 (table health_heartbeats, migrations/0036), so
 * the desk can say how long a check has been red. Four rows at most, one per
 * stored check, holding a state and a time: no names, phones, ids or counts.
 * The cron check is not stored: the job runs inside the cron, so it can never
 * see the cron stopped; its time is the last run itself.
 *
 * Nothing here sends a message or a Meta event.
 */
import { deliveryHealth, type StatusRowLike } from "./wa-delivery.ts";
import type { D1Database } from "./ledger.ts";
import type { FathomHealth, FathomHealthReason } from "./fathom-health.ts";
import { readHealthInputs, pollStatus, pollBannerText, type HealthInputs } from "./poll-health.ts";
import { sumSpend } from "./ads-cache.ts";

export const HEALTH_CHECK_KEYS = ["ads", "whatsapp", "fathom", "meta", "cron"] as const;
export type HealthCheckKey = (typeof HEALTH_CHECK_KEYS)[number];
export type CheckState = "ok" | "alert" | "unknown";

/** The checks whose state runHealthJobs stores. */
export const STORED_CHECKS = ["ads", "whatsapp", "fathom", "meta"] as const satisfies readonly HealthCheckKey[];
export type StoredCheckKey = (typeof STORED_CHECKS)[number];

/** Above this share of failed WhatsApp messages over 24 hours, the dot is red. */
export const WA_FAILURE_ALERT_RATE = 0.1;

export type HealthAlertInputs = {
  /** Rupees spent on ads yesterday (IST). null: the cache could not say. */
  yesterdaySpend: number | null;
  /** Failed ÷ sent WhatsApp messages over the last 24 hours, 0..1. null: unknown. */
  waFailureRate: number | null;
  /** lib/fathom-health fathomHealth's reason. null: it could not be asked. */
  fathom: FathomHealthReason | null;
  /** Meta events gone 'dead' in the last 24 hours, or still failing after five tries. null: unreadable. */
  deadMetaEvents24h: number | null;
  /**
   * The five-minute job's last heartbeat, epoch ms. null: no run has ever
   * reported. undefined: the store could not be read.
   */
  pollLastRunAt: number | null | undefined;
};

export type HealthDot = {
  dot: "green" | "red";
  /** One line per check in alert, in HEALTH_CHECK_KEYS order. Empty when green. */
  reasons: string[];
  checks: Record<HealthCheckKey, CheckState>;
};

/** HealthDot plus, for each check in alert, when it went red (ISO). */
export type HealthReport = HealthDot & { since: Partial<Record<HealthCheckKey, string>> };

/** The Fathom reasons that turn the check red, each with its line. Every other reason is unknown. */
const FATHOM_ALERT_LINES: Partial<Record<FathomHealthReason, string>> = {
  ingest_stale: "Fathom: no recording has arrived in 7 days.",
  silent_after_slot: "Fathom: a held call has no recording 24 hours after it ended.",
};

/** The dot from the five inputs. */
export function healthDot(i: HealthAlertInputs, now: number): HealthDot {
  const checks = {} as Record<HealthCheckKey, CheckState>;
  const reasons: string[] = [];
  const set = (key: HealthCheckKey, state: CheckState, reason: string) => {
    checks[key] = state;
    if (state === "alert") reasons.push(reason);
  };

  const spend = i.yesterdaySpend;
  set("ads", spend === null || !Number.isFinite(spend) ? "unknown" : spend <= 0 ? "alert" : "ok",
    "Ads spent ₹0 yesterday.");

  const rate = i.waFailureRate;
  set("whatsapp", rate === null || !Number.isFinite(rate) ? "unknown" : rate > WA_FAILURE_ALERT_RATE ? "alert" : "ok",
    `WhatsApp: ${Math.round((rate ?? 0) * 100)}% of messages failed in the last 24 hours.`);

  const fathomLine = i.fathom === null ? undefined : FATHOM_ALERT_LINES[i.fathom];
  set("fathom", i.fathom === "ok" ? "ok" : fathomLine ? "alert" : "unknown", fathomLine ?? "");

  const dead = i.deadMetaEvents24h;
  set("meta", dead === null || !Number.isFinite(dead) ? "unknown" : dead > 0 ? "alert" : "ok",
    `Meta: ${dead} event${dead === 1 ? "" : "s"} could not be delivered after repeated tries.`);

  const poll = i.pollLastRunAt === undefined ? null : pollStatus(i.pollLastRunAt, now);
  set("cron", poll === null ? "unknown" : poll.stale ? "alert" : "ok", pollBannerText(poll));

  return { dot: reasons.length ? "red" : "green", reasons, checks };
}

// ── Yesterday's spend ───────────────────────────────────────────────────────

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** Midnight IST that starts the Indian day `now` falls on, epoch ms. */
const istDayStart = (now: number) => Math.floor((now + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS;

/** "2026-12-11" for the Indian day before `now`. The ad account reports by India's day. */
export const istYesterday = (now: number): string => new Date(istDayStart(now) - DAY_MS + IST_OFFSET_MS).toISOString().slice(0, 10);

/** The part of lib/ads-cache CachedAds this reads. */
export type AdsCacheView = {
  daily: { date: string; spend: number }[];
  asOf: string | null;
  lastRefresh: { at: string; error: string } | null;
};

/**
 * Yesterday's spend from the ads cache. null when there is no cache, or no
 * clean refresh since yesterday ended: then a missing day is "not fetched
 * yet", not ₹0. After such a refresh, a day with no row spent nothing.
 */
export function yesterdaySpendOf(ads: AdsCacheView | null, now: number): number | null {
  if (!ads) return null;
  const refreshed = Math.max(
    Date.parse(ads.asOf ?? "") || 0,
    ads.lastRefresh && !ads.lastRefresh.error ? Date.parse(ads.lastRefresh.at) || 0 : 0,
  );
  if (refreshed < istDayStart(now)) return null;
  const day = istYesterday(now);
  return sumSpend(ads.daily, day, day);
}

// ── WhatsApp failures ───────────────────────────────────────────────────────

/**
 * Failed ÷ all over the last 24 hours, lib/wa-delivery deliveryHealth over
 * lib/wa-status rows: a failure with any code, the #131049 marketing cap
 * included. null when there are no rows: no message, no rate.
 */
export function waFailureRateOf(rows: readonly StatusRowLike[] | null, now: number): number | null {
  return deliveryHealth(rows, now)?.failureRate ?? null;
}

// ── Since when ──────────────────────────────────────────────────────────────

export type StoredCheck = { state: CheckState; since: number };

/** The rows a run writes: each stored check whose state is new or changed. */
export function heartbeatChanges(
  stored: ReadonlyMap<string, StoredCheck>,
  checks: Record<HealthCheckKey, CheckState>,
  now: number,
): { key: StoredCheckKey; state: CheckState; since: number }[] {
  return STORED_CHECKS.filter((key) => stored.get(key)?.state !== checks[key]).map((key) => ({ key, state: checks[key], since: now }));
}

/**
 * When each check in alert went red: the stored time when the stored state
 * is the same alert. The cron check's time is its last run.
 */
export function sinceOf(
  dot: HealthDot,
  stored: ReadonlyMap<string, StoredCheck>,
  pollLastRunAt: number | null | undefined,
): Partial<Record<HealthCheckKey, string>> {
  const out: Partial<Record<HealthCheckKey, string>> = {};
  for (const key of STORED_CHECKS) {
    const s = stored.get(key);
    if (dot.checks[key] === "alert" && s?.state === "alert") out[key] = new Date(s.since).toISOString();
  }
  if (dot.checks.cron === "alert" && typeof pollLastRunAt === "number") out.cron = new Date(pollLastRunAt).toISOString();
  return out;
}

export const healthReport = (
  dot: HealthDot,
  stored: ReadonlyMap<string, StoredCheck>,
  pollLastRunAt: number | null | undefined,
): HealthReport => ({ ...dot, since: sinceOf(dot, stored, pollLastRunAt) });

// ── D1 and the readers ──────────────────────────────────────────────────────

/** Same schema as migrations/0036_health_heartbeats.sql (a test holds the two together). */
export const HEALTH_HEARTBEATS_DDL = `CREATE TABLE IF NOT EXISTS health_heartbeats (
  check_key  TEXT PRIMARY KEY,
  state      TEXT NOT NULL CHECK (state IN ('ok', 'alert', 'unknown')),
  since      INTEGER NOT NULL
)`;

const CHECK_STATES: ReadonlySet<string> = new Set(["ok", "alert", "unknown"]);

/** Every stored check. Empty for no database, no table or a failed read. Never throws. */
export async function readHealthHeartbeats(db: D1Database | null): Promise<Map<string, StoredCheck>> {
  const out = new Map<string, StoredCheck>();
  if (!db) return out;
  try {
    const res = await db.prepare("SELECT check_key, state, since FROM health_heartbeats").all<{ check_key: string; state: string; since: number }>();
    for (const r of res.results ?? []) {
      const since = Number(r.since);
      if (CHECK_STATES.has(r.state) && Number.isFinite(since)) out.set(String(r.check_key), { state: r.state as CheckState, since });
    }
  } catch {
    /* no table yet: nothing stored */
  }
  return out;
}

/** Write the changed rows, creating the table the first time. False when nothing landed. Never throws. */
export async function writeHealthHeartbeats(
  db: D1Database | null,
  rows: { key: StoredCheckKey; state: CheckState; since: number }[],
): Promise<boolean> {
  if (!db || rows.length === 0) return false;
  try {
    await db.batch([
      db.prepare(HEALTH_HEARTBEATS_DDL),
      ...rows.map((r) =>
        db
          .prepare(
            `INSERT INTO health_heartbeats (check_key, state, since) VALUES (?1, ?2, ?3)
             ON CONFLICT(check_key) DO UPDATE SET state = ?2, since = ?3`,
          )
          .bind(r.key, r.state, r.since),
      ),
    ]);
    return true;
  } catch (err) {
    console.warn("[health-alerts] heartbeats not written:", err instanceof Error ? err.message : String(err));
    return false;
  }
}

export type HealthAlertDeps = {
  db: D1Database | null;
  now: number;
  /** The ad-spend cache as lib/ads-cache readAdsCache returned it (null: none). */
  ads: AdsCacheView | null;
  /** lib/fathom-health fathomHealth, or a fake of it. */
  fathomHealth: (now: number) => Promise<FathomHealth>;
  /** WhatsApp failure rate over the 24 hours before `now`, 0..1. Absent: the check is unknown. */
  waFailureRate?: (now: number) => Promise<number | null>;
};

/** Everything healthDot needs: one D1 batch (lib/poll-health) plus the two injected readers. Never throws. */
export async function readHealthAlertInputs(d: HealthAlertDeps): Promise<HealthAlertInputs> {
  const [base, fathom, rate] = await Promise.all([
    readHealthInputs(d.db, d.now).catch((): HealthInputs | null => null),
    d.fathomHealth(d.now).then((h) => h.reason).catch(() => null),
    d.waFailureRate ? d.waFailureRate(d.now).catch(() => null) : Promise.resolve(null),
  ]);
  return {
    yesterdaySpend: yesterdaySpendOf(d.ads, d.now),
    waFailureRate: typeof rate === "number" ? rate : null,
    fathom,
    deadMetaEvents24h: base ? base.deadMetaEvents : null,
    pollLastRunAt: base ? (base.heartbeat?.at ?? null) : undefined,
  };
}
