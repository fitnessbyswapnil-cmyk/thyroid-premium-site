/**
 * lib/jobs/fathom-heartbeat.ts — keeps the Fathom health check fed
 * (lib/fathom-health). Sends nothing.
 *
 * Each poll it reads the held slots from the Leads sheet the poll has already
 * read: rows whose Booking Status is not a cancel, whose slot (Session Date
 * and the time cell to its right, as /api/cal-webhook writes them) began in
 * the last RECENT_INGEST_MS, and that are not one of his own test identities.
 * It stores their start times with the time it looked: one D1 read and one D1
 * write per run, no outside call.
 *
 * A dry run stores nothing and says what it would store, with the verdict the
 * check would give. A sheet without a Session Date or Booking Status column
 * stores nothing and reports an error, so the stored list goes stale and the
 * check reads false.
 */
import { emptyResult, type JobCtx, type JobResult } from "./types.ts";
import { BOOKING_STATUS_HEADER, SESSION_DATE_HEADER, bookingStateColumns } from "../booking-state.ts";
import { sessionInstant } from "../reminder-plan.ts";
import { isOwnerTestIdentity } from "../owner-filter.ts";
import { RECENT_INGEST_MS, judgeFathomHealth, readFathomHealthInputs, saveHeldSlots } from "../fathom-health.ts";

/** Case/space-insensitive header lookup; -1 when the column is not there. */
function findCol(header: string[], title: string): number {
  const want = title.trim().toLowerCase();
  return header.findIndex((h) => String(h ?? "").trim().toLowerCase() === want);
}

/**
 * PURE. Start times (epoch ms) of the held slots in the sheet that began in
 * (now - RECENT_INGEST_MS, now], oldest first. null when the sheet has no
 * Session Date or Booking Status column, so nothing can be said.
 */
export function heldSlotStarts(sheet: { header: string[]; rows: string[][] }, now: number): number[] | null {
  const header = sheet?.header ?? [];
  const sessionDate = findCol(header, SESSION_DATE_HEADER);
  const bookingStatus = findCol(header, BOOKING_STATUS_HEADER);
  if (sessionDate < 0 || bookingStatus < 0) return null;
  const { sessionTime } = bookingStateColumns({ header, bookingStatus, sessionDate, readPartner: false });
  const name = findCol(header, "Name");
  const email = findCol(header, "Email");
  const phone = findCol(header, "Phone");
  const cell = (row: string[], i: number) => (i >= 0 ? String(row?.[i] ?? "").trim() : "");

  const starts = new Set<number>();
  for (const row of sheet.rows ?? []) {
    const date = cell(row, sessionDate);
    if (!date || /cancel/i.test(cell(row, bookingStatus))) continue;
    const start = sessionInstant(date, cell(row, sessionTime));
    if (start === null || start > now || start <= now - RECENT_INGEST_MS) continue;
    if (isOwnerTestIdentity({ name: cell(row, name), email: cell(row, email), phone: cell(row, phone) })) continue;
    starts.add(start);
  }
  return [...starts].sort((a, b) => a - b);
}

export async function runFathomHeartbeatJobs(ctx: JobCtx): Promise<JobResult> {
  const out = emptyResult("fathom-heartbeat");
  try {
    const starts = heldSlotStarts(ctx.sheet, ctx.now);
    if (!starts) {
      out.error = "the Leads sheet has no Session Date or Booking Status column; held slots not stored";
      return out;
    }
    const db = await ctx.db();
    const stored = ctx.dryRun ? false : await saveHeldSlots(starts, ctx.now, db);
    // The verdict on the slots just read, whatever was stored before.
    const inputs = await readFathomHealthInputs(db);
    const verdict = judgeFathomHealth(inputs && { ...inputs, slotStarts: starts, slotsAt: ctx.now }, ctx.now);
    out.items.push({
      who: "fathom",
      action: ctx.dryRun ? "would store held slots" : stored ? "stored held slots" : "held slots not stored",
      detail: `${starts.length} held slot(s) in the last ${RECENT_INGEST_MS / 86_400_000} days; Fathom ${verdict.healthy ? "healthy" : `unhealthy (${verdict.reason})`}`,
    });
  } catch (err) {
    out.error = err instanceof Error ? err.message : String(err);
  }
  return out;
}
