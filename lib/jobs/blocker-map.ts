/**
 * lib/jobs/blocker-map.ts — placeholder until the A3 work lands: does nothing.
 */
import { emptyResult, type JobCtx, type JobResult } from "./types.ts";

export async function runBlockerMapJobs(_ctx: JobCtx): Promise<JobResult> {
  return emptyResult("blocker-map");
}
