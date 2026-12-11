/**
 * lib/jobs/health.ts — placeholder until the A10 work lands: does nothing.
 */
import { emptyResult, type JobCtx, type JobResult } from "./types.ts";

export async function runHealthJobs(_ctx: JobCtx): Promise<JobResult> {
  return emptyResult("health");
}
