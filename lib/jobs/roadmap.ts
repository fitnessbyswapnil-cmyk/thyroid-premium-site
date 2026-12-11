/**
 * lib/jobs/roadmap.ts — placeholder until the A6 work lands: does nothing.
 */
import { emptyResult, type JobCtx, type JobResult } from "./types.ts";

export async function runRoadmapJobs(_ctx: JobCtx): Promise<JobResult> {
  return emptyResult("roadmap");
}
