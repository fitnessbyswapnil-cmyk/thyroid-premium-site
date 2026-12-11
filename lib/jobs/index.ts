/**
 * lib/jobs/index.ts — runs the automatic jobs, one after another, inside the
 * five-minute poll. The order is the order of urgency: what is worthless late
 * goes first, so it gets the send budget first.
 *
 * Each job catches its own errors (lib/jobs/types); this runner catches again,
 * so one job that throws cannot stop the next one.
 */
import type { JobCtx, JobResult } from "./types.ts";
import { runFathomHeartbeatJobs } from "./fathom-heartbeat.ts";
import { runReportReadJobs } from "./report-read.ts";
import { runBlockerMapJobs } from "./blocker-map.ts";
import { runConfirmReminderJobs } from "./confirm-reminder.ts";
import { runRoadmapJobs } from "./roadmap.ts";
import { runFollowupsJobs } from "./followups.ts";
import { runSaleAutoJobs } from "./sale-auto.ts";
import { runHealthJobs } from "./health.ts";

export type { JobCtx, JobResult } from "./types.ts";

export const JOBS: ReadonlyArray<[string, (ctx: JobCtx) => Promise<JobResult>]> = [
  ["fathom-heartbeat", runFathomHeartbeatJobs],
  ["sale-auto", runSaleAutoJobs],
  ["roadmap", runRoadmapJobs],
  ["confirm-reminder", runConfirmReminderJobs],
  ["report-read", runReportReadJobs],
  ["blocker-map", runBlockerMapJobs],
  ["followups", runFollowupsJobs],
  ["health", runHealthJobs],
];

export async function runAllJobs(ctx: JobCtx): Promise<JobResult[]> {
  const out: JobResult[] = [];
  for (const [job, run] of JOBS) {
    try {
      out.push(await run(ctx));
    } catch (err) {
      out.push({ job, items: [], sent: 0, failed: 0, skipped: {}, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
}
