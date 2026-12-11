/**
 * lib/jobs/fathom-heartbeat.ts — placeholder until the A1 work lands: does nothing.
 */
import { emptyResult, type JobCtx, type JobResult } from "./types.ts";

export async function runFathomHeartbeatJobs(_ctx: JobCtx): Promise<JobResult> {
  return emptyResult("fathom-heartbeat");
}
