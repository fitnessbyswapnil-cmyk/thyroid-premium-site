/**
 * lib/meta-retry-run.ts — SERVER-ONLY. One run of /api/cron/meta-retry,
 * with the database and the Meta call passed in so meta-send-claims.test.ts
 * can run it against real SQLite. The route is the only production caller.
 *
 * Unchanged from the loop that lived in the route: due rows are read, rows it
 * can no longer send are retired, each row is leased for the run (claimRetry)
 * so an overlapping run skips it, and the stored event is resent with its
 * original event_id and event_time, never with a test code.
 *
 * Added with the Meta send claim (lib/ledger.ts claimMetaSend):
 *   - before resending, the run takes the same 'live' claim a live send takes,
 *     and gives it back afterwards. A live resend of the same id (a Cal.com
 *     retry, the owner re-marking a sale) and this run can then no longer both
 *     send. A claim another sender holds means the row is skipped this run and
 *     stays due; a claim that cannot be made (D1 trouble) means "send as
 *     before", like every other ledger call;
 *   - stale claims (older than a day) are purged, best-effort and never on a
 *     dry run, because claims are otherwise only removed after a failed send.
 *
 * The events this run delivered are handed to `onDelivered` after the last
 * send: the route stamps a programme sale among them "Meta Sent" on her rows
 * (lib/program-sent stampRetriedSales).
 */
import type { CAPIEvent, CAPIResult } from './server-tracking.ts'
import {
  claimMetaSend,
  claimRetry,
  listDueRetries,
  markDead,
  MAX_ATTEMPTS,
  parseStoredEvent,
  purgeMetaSendClaims,
  recordRetry,
  releaseMetaSendClaim,
  retryDecision,
  RETRY_BATCH_SIZE,
  type D1Database,
} from './ledger.ts'

export type RetryOutcome = { event_name: string; event_id: string; attempts: number; outcome: string }

export type RetryRun = {
  due: number
  sent: number
  failed: number
  dead: number
  skipped: number
  wouldRetry: number
  /** Stale send claims deleted this run; null on a dry run or when D1 did not answer. */
  purgedClaims: number | null
  results: RetryOutcome[]
}

export async function runMetaRetry(opts: {
  db: D1Database
  send: (events: CAPIEvent[]) => Promise<CAPIResult>
  dryRun: boolean
  /** Given what Meta accepted in this run, once, when that is anything. Never throws. */
  onDelivered?: (events: CAPIEvent[]) => Promise<void>
  now?: () => number
  limit?: number
}): Promise<RetryRun> {
  const { db, send, dryRun } = opts
  const now = opts.now ?? Date.now
  const rows = await listDueRetries(db, now(), opts.limit ?? RETRY_BATCH_SIZE)
  const tally = { sent: 0, failed: 0, dead: 0, skipped: 0, wouldRetry: 0 }
  const results: RetryOutcome[] = []
  const delivered: CAPIEvent[] = []

  for (const row of rows) {
    const base = { event_name: row.event_name, event_id: row.event_id, attempts: row.attempts }
    const event = parseStoredEvent(row.payload_json, row.event_id)
    const decision = event ? retryDecision(row, event.event_time, now()) : 'expire'

    if (!event || decision === 'expire') {
      const reason = !event
        ? 'stored payload unreadable'
        : row.attempts >= MAX_ATTEMPTS
          ? `out of attempts (${row.attempts})`
          : "past Meta's 7-day event_time window"
      if (!dryRun) await markDead(db, row, reason)
      tally.dead++
      results.push({ ...base, outcome: `${dryRun ? 'would_retire' : 'dead'}: ${reason}` })
      continue
    }
    if (decision !== 'retry') {
      tally.skipped++
      results.push({ ...base, outcome: decision })
      continue
    }
    if (dryRun) {
      tally.wouldRetry++
      results.push({ ...base, outcome: 'would_retry' })
      continue
    }

    // The live send claim first: a live send of this id holding it means it
    // is being sent right now. Skipped before the run lease is taken, so the
    // row's retry time is untouched and it is due again next run.
    const claimedAt = now()
    const live = await claimMetaSend(db, row.event_id, 'live', claimedAt)
    if (live === 'held') {
      tally.skipped++
      results.push({ ...base, outcome: 'live_send_in_flight' })
      continue
    }
    // Hold the row for this run, so an overlapping run (the cron plus a manual
    // call) cannot send it twice.
    if (!(await claimRetry(db, row, now()))) {
      if (live === 'claimed') await releaseMetaSendClaim(db, row.event_id, 'live', claimedAt)
      tally.skipped++
      results.push({ ...base, outcome: 'claimed_by_another_run' })
      continue
    }

    // No test code, deliberately: test rows are never selected (see the route).
    const result = await send([event])
    const status = await recordRetry(db, { row, event, result })
    if (live === 'claimed') await releaseMetaSendClaim(db, row.event_id, 'live', claimedAt)
    if (result.success) delivered.push(event)
    if (result.success) tally.sent++
    else if (status === 'dead') tally.dead++
    else tally.failed++
    results.push({
      ...base,
      attempts: row.attempts + 1,
      outcome: result.success ? 'sent' : `${status ?? 'failed'}: ${(result.error || 'unknown error').slice(0, 200)}`,
    })
  }

  // Best-effort housekeeping, after the sends so it can never delay one.
  const purgedClaims = dryRun ? null : await purgeMetaSendClaims(db, now())
  if (delivered.length > 0) await opts.onDelivered?.(delivered)

  return { due: rows.length, ...tally, purgedClaims, results }
}
