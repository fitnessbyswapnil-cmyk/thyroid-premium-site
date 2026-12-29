/**
 * lib/jobs/types.ts — the shape every automatic job shares. Each job runs
 * inside the existing five-minute poll (app/api/cron/payment-reminder), after
 * the jobs that were there before it, the owner's alert and the heartbeat,
 * and only on a run that sent nothing else, with the run's own send budget.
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
  /**
   * The STOP list for the numbers a job is about to message (lib/wa-optout
   * optedOutSet): the last 10 digits of each that replied STOP, or null when
   * the list cannot be read, and then that job sends nothing. Each job asks
   * once, for its own candidates only.
   */
  optedOut: (phones: readonly string[]) => Promise<ReadonlySet<string> | null>;
  /**
   * His do-not-message list as this run already read it (lib/messages-off
   * messagesOffSet), last 10 digits each: no job sends a WhatsApp message to a
   * number on it. null when the list cannot be read, and then no job sends
   * one. It is not about email: the onboarding letter and invite still go.
   */
  messagesOff: ReadonlySet<string> | null;
  /**
   * Cal.com's live bookings as this run already read them (no extra read):
   * the start (epoch ms) of each, keyed by her lower-case email and by the
   * last ten digits of her phone (lib/reminder-plan CallReminderCalGate).
   * null or absent: Cal.com could not be read this run.
   */
  calBookings?: ReadonlyMap<string, readonly number[]> | null;
  /**
   * The same bookings as Cal.com sent them, upcoming and recent (no extra
   * read). null or absent: Cal.com could not be read this run.
   */
  pollBookings?: readonly unknown[] | null;
  /**
   * Is there a place left for one more message before her call at `startMs`
   * (lib/message-limit)? Asked right before each send to a booked woman.
   * Absent: no limit.
   */
  hasRoom?: (who: { phone: string; name: string; email: string; startMs: number }) => Promise<boolean>;
};

/** For tests: a STOP list that always answers with these numbers. */
export const stopListOf =
  (phones: Iterable<string> = []) =>
  async (): Promise<ReadonlySet<string>> =>
    new Set(phones);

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
