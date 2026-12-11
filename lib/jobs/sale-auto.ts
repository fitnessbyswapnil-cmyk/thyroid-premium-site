/**
 * lib/jobs/sale-auto.ts — placeholder until the A8 work lands: does nothing.
 */
import { emptyResult, type JobCtx, type JobResult } from "./types.ts";

export async function runSaleAutoJobs(_ctx: JobCtx): Promise<JobResult> {
  return emptyResult("sale-auto");
}
