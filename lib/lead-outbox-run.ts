/**
 * lib/lead-outbox-run.ts — SERVER-ONLY. The timed run that writes a kept quiz
 * submission to the Leads sheet (SEC-06). Called from /api/cron/meta-retry,
 * every 15 minutes; the table and its rules are lib/lead-outbox.ts.
 *
 * WHAT IT DOES TO ONE ROW
 *   1. Takes the row for itself with one D1 statement. A second run at the
 *      same moment changes nothing there and skips it.
 *   2. Writes her to the sheet through the same function the route uses
 *      (lib/quiz-lead-row.ts writeQuizLeadRow, in its `replay` mode), with the
 *      click ids stored beside her answers when she submitted. If the sheet
 *      already has this very submission, nothing is written.
 *   3. Marks the row done and erases the stored submission.
 * A failed write records a status code or error name, frees the row, and ends
 * the run: if the sheet is not answering, the other rows would fail the same
 * way and the run's remaining calls belong to the jobs after it.
 *
 * WHAT IT NEVER DOES
 *   - It sends nothing to Meta. Her Lead and QuizComplete went out from her
 *     own request, at the time she submitted, with their usual ids, through
 *     the ledger; a send that failed there is retried by the ledger's own
 *     cron with the same id and time. This run adds no event and resends none.
 *   - It sends no WhatsApp message. Whether her row carries the welcome stamp
 *     is the caller's `queueWelcome` (lib/lead-outbox.ts outboxWelcomeOn); the
 *     five-minute poll is still the only sender, under its own rules.
 *   - It logs no stored value: lead ids, counts and labels only.
 *
 * Never throws.
 */
import type { D1Database } from "./ledger.ts";
import type { SheetsClient } from "./lead-sheet.ts";
import { writeQuizLeadRow } from "./quiz-lead-row.ts";
import {
  claimLead,
  errorLabel,
  failLead,
  markLeadWritten,
  openOutboxRun,
  parseStoredLead,
  retireUnreadableLead,
  OUTBOX_BATCH,
} from "./lead-outbox.ts";

/** Calls to Google one row can cost: header, her row's lookup, two cells, the cells kept, the write. */
export const OUTBOX_CALLS_PER_ROW = 5;

export type LeadOutboxDeps = {
  /** The Sheets client. Asked for once, and only when a row is due. */
  sheets: () => Promise<{ sheets: SheetsClient; sheetId: string }>;
  sheetName: string;
  /** May a late-written lead carry the welcome stamp (LEAD_OUTBOX_WELCOME)? */
  queueWelcome: boolean;
};

export type LeadOutboxRun = {
  /** Rows that were due when the run started. */
  due: number;
  /** Written to the sheet now (a new row, or her existing row updated). */
  written: number;
  /** Already in the sheet: settled without a write. */
  already: number;
  failed: number;
  /** Held by another run, or D1 did not confirm the claim. */
  skipped: number;
  /** Calls to Google this run may have made, for the jobs that share its allowance. */
  externalCalls: number;
};

const NOTHING: LeadOutboxRun = { due: 0, written: 0, already: 0, failed: 0, skipped: 0, externalCalls: 0 };

export async function runLeadOutbox(
  db: D1Database | null,
  deps: LeadOutboxDeps,
  opts: { limit?: number; nowMs?: number } = {},
): Promise<LeadOutboxRun> {
  const run = { ...NOTHING };
  if (!db) return run;
  const nowMs = opts.nowMs ?? Date.now();
  try {
    const due = await openOutboxRun(db, nowMs, opts.limit ?? OUTBOX_BATCH);
    if (!due || due.length === 0) return run;
    run.due = due.length;

    let client: { sheets: SheetsClient; sheetId: string };
    try {
      client = await deps.sheets();
    } catch (err) {
      console.error(`[lead-outbox] no Sheets client (${errorLabel(err)}); ${due.length} lead(s) stay kept`);
      return run;
    }
    // The client's access token is one call, made with the first request.
    run.externalCalls += 1;

    for (const row of due) {
      if (!(await claimLead(db, row.id, nowMs))) {
        run.skipped++;
        continue;
      }
      const stored = parseStoredLead(row.payload_json);
      if (!stored) {
        await retireUnreadableLead(db, row.id);
        run.failed++;
        console.error(`[lead-outbox] stored submission unreadable leadId=${row.lead_id}: given up`);
        continue;
      }
      run.externalCalls += OUTBOX_CALLS_PER_ROW;
      try {
        const out = await writeQuizLeadRow({
          sheets: client.sheets,
          sheetId: client.sheetId,
          sheetName: deps.sheetName,
          payload: stored.payload,
          unverified: stored.unverified,
          at: stored.at,
          clickIds: stored.clickIds,
          replay: { queueWelcome: deps.queueWelcome },
        });
        await markLeadWritten(db, row.id, nowMs);
        if (out.wrote.action === "already") run.already++;
        else run.written++;
        console.log(`[lead-outbox] leadId=${row.lead_id} ${out.wrote.action} welcomeQueued=${out.welcomeQueued}`);
      } catch (err) {
        const label = errorLabel(err);
        await failLead(db, row.id, label);
        run.failed++;
        console.error(`[lead-outbox] sheet write failed (${label}) leadId=${row.lead_id} tries=${row.attempts + 1}: kept, the run stops here`);
        break;
      }
    }
    return run;
  } catch (err) {
    console.error(`[lead-outbox] run failed (${errorLabel(err)})`);
    return run;
  }
}
