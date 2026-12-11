/**
 * lib/jobs/confirm-reminder.ts — placeholder until the A5 work lands: does nothing.
 */
import { emptyResult, type JobCtx, type JobResult } from "./types.ts";

export async function runConfirmReminderJobs(_ctx: JobCtx): Promise<JobResult> {
  return emptyResult("confirm-reminder");
}
