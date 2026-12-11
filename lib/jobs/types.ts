/**
 * lib/jobs/types.ts — the shape every automatic job shares. Each job runs
 * inside the existing five-minute poll (app/api/cron/payment-reminder), after
 * the jobs that were there before it, with the run's own send budget.
 *
 * A job never throws to its caller: it catches its own errors and reports them
 * in its result, so one failing job cannot stop the others or the heartbeat.
 */
import type { D1Database } from "../ledger.ts";

/** One line a dry run prints: who (masked), what would happen, and why. */
export type JobItem = { who: string; action: string; detail?: string };

export type JobCtx = {
  /** The run's time in ms. In a dry run, ?at= when it is given. */
  now: number;
  /** Plan only: send nothing, write nothing, call no outside service that costs money. */
  dryRun: boolean;
  /** The run's shared send budget. false: out of budget, leave it for the next poll. */
  takeSend: () => boolean;
  /** The worker's ledger database; null off Cloudflare (next dev, node --test). */
  db: () => Promise<D1Database | null>;
  /** The Leads sheet as this run read it: header row and data rows (sheet row = index + 2). */
  sheet: { header: string[]; rows: string[][] };
  /** Phone digits (last 10) of everyone who replied STOP. */
  optedOut: ReadonlySet<string>;
};

export type JobResult = {
  job: string;
  /** In a dry run, what would be done. In a live run, what was done. */
  items: JobItem[];
  sent: number;
  failed: number;
  /** Reason → count of people left out this run. */
  skipped: Record<string, number>;
  /** Set when the job caught an error; the message only, never personal data. */
  error?: string;
};

export const emptyResult = (job: string): JobResult => ({ job, items: [], sent: 0, failed: 0, skipped: {} });

/** The last four digits only, for logs and dry runs. */
export const maskPhone = (phone: string): string => {
  const d = String(phone ?? "").replace(/\D/g, "");
  return d.length >= 4 ? `…${d.slice(-4)}` : "…";
};
