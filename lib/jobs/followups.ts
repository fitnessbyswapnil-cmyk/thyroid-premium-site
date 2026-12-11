/**
 * lib/jobs/followups.ts — placeholder until the A7 work lands: does nothing.
 */
import { emptyResult, type JobCtx, type JobResult } from "./types.ts";

export async function runFollowupsJobs(_ctx: JobCtx): Promise<JobResult> {
  return emptyResult("followups");
}
