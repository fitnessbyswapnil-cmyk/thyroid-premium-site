/**
 * lib/jobs/health.ts — stores when each desk health check changed state
 * (lib/health-alerts, table health_heartbeats, migrations/0036), so the desk
 * can say since when a check has been red.
 *
 * It runs once every half hour, on the poll whose five-minute slot starts the
 * half hour, so its reads (one D1 batch, the ad cache, the Fathom check, the
 * stored states) come out of the poll's outside-call budget twice an hour,
 * not twelve times. It sends nothing, never takes from the send budget, and
 * messages nobody.
 *
 * Dry run: works out the dot on every call and lists the changes it would
 * store; writes nothing.
 */
import { emptyResult, type JobCtx, type JobResult } from "./types.ts";
import {
  healthDot,
  heartbeatChanges,
  istYesterday,
  readHealthAlertInputs,
  readHealthHeartbeats,
  waFailureRateOf,
  writeHealthHeartbeats,
  type AdsCacheView,
} from "../health-alerts.ts";
import { readStatuses } from "../wa-status.ts";
import { readAdsCache } from "../ads-cache.ts";
import { fathomHealth, type FathomHealth } from "../fathom-health.ts";

/** The poll fires every five minutes; this job runs on one slot in six. */
export const POLL_SLOT_MS = 5 * 60_000;
export const HEALTH_EVERY_SLOTS = 6;

/** True on the first five-minute slot of each half hour. */
export const isHealthSlot = (now: number): boolean => Math.floor(now / POLL_SLOT_MS) % HEALTH_EVERY_SLOTS === 0;

export type HealthJobDeps = {
  readAds: (sinceDate: string) => Promise<AdsCacheView | null>;
  fathomHealth: (now: number) => Promise<FathomHealth>;
  /** WhatsApp failure rate over the 24 hours before `now`, 0..1. Absent: unknown. */
  waFailureRate?: (now: number) => Promise<number | null>;
};

const DAY_MS = 86_400_000;

const DEFAULT_DEPS: HealthJobDeps = {
  readAds: readAdsCache,
  fathomHealth,
  waFailureRate: async (now) => waFailureRateOf(await readStatuses(now - DAY_MS), now),
};

export async function runHealthJobs(ctx: JobCtx, deps: HealthJobDeps = DEFAULT_DEPS): Promise<JobResult> {
  const out = emptyResult("health");
  try {
    if (!ctx.dryRun && !isHealthSlot(ctx.now)) {
      out.skipped.not_this_slot = 1;
      return out;
    }
    const db = await ctx.db();
    const ads = await deps.readAds(istYesterday(ctx.now)).catch(() => null);
    const inputs = await readHealthAlertInputs({
      db,
      now: ctx.now,
      ads,
      fathomHealth: deps.fathomHealth,
      waFailureRate: deps.waFailureRate,
    });
    const dot = healthDot(inputs, ctx.now);
    const changes = heartbeatChanges(await readHealthHeartbeats(db), dot.checks, ctx.now);
    out.items.push({ who: "desk", action: `dot ${dot.dot}`, detail: dot.reasons.join(" ") || undefined });
    for (const c of changes) out.items.push({ who: "desk", action: `${c.key} is now ${c.state}` });
    if (!ctx.dryRun && changes.length > 0 && !(await writeHealthHeartbeats(db, changes))) {
      out.error = "heartbeats not written";
    }
  } catch (err) {
    out.error = err instanceof Error ? err.message : String(err);
  }
  return out;
}
