/**
 * lib/jobs/report-read.ts — placeholder until the A2 work lands: does nothing.
 */
import { emptyResult, type JobCtx, type JobResult } from "./types.ts";

export async function runReportReadJobs(_ctx: JobCtx): Promise<JobResult> {
  return emptyResult("report-read");
}
