/**
 * lib/meta-health.ts — SERVER-ONLY. Send-health numbers for the server events
 * this site reports to Meta (TRK-08), read from the D1 ledger (lib/ledger.ts,
 * table meta_events).
 *
 * WHAT IT ANSWERS
 *   - metaSendHealth: in the last 24 hours, how many events went out, how many
 *     are waiting for the retry cron, how many were given up.
 *   - scheduleCoverage: of the calls booked in the last 24 hours, how many
 *     have their Schedule event (schedule_<uid>) recorded as sent.
 *   - healthSnapshot: the two together, as counts. healthLines: the same as
 *     the sentences the nightly owner message prints.
 *
 * COUNTS ONLY. Nothing here returns, logs or stores a name, a phone number,
 * an email, a lead id or an error text. The one list of ids (missingUids, the
 * Cal.com booking uids with no Schedule yet) is for a caller that repairs
 * them; healthSnapshot turns it into a number before anything leaves.
 *
 * READ-ONLY. It never writes the ledger and never sends an event. A Schedule
 * that is missing is repaired only by resending that same event with its own
 * id, never by a new or correcting event. (The route that did that by hand,
 * /api/admin/replay-schedule, was retired on 9-Dec-2026: retired/2026-12/.)
 *
 * NO CALL TO CAL.COM. The caller passes the bookings it already read: the
 * nightly job passes the list its own Cal.com read returned, and
 * /api/admin/health passes one page of lib/cal-bookings.
 *
 * NEVER THROWS. A ledger that cannot be read comes back as null, never as
 * zeros: "0 sent" and "could not count" must not look alike.
 */
import { isLedgerable, type D1Database, type D1PreparedStatement } from './ledger.ts'
import { GAVE_UP_SINCE_SQL } from './poll-health.ts'
import { isOwnerTestIdentity } from './owner-filter.ts'

/** The window every number here covers. */
export const HEALTH_WINDOW_MS = 24 * 60 * 60 * 1000

/** A D1 call that has not answered by now is given up (same figure as lib/ledger.ts). */
const D1_TIMEOUT_MS = 2000

/** D1 takes 100 bound values a statement; the uid lookup stays under it. */
const UIDS_PER_STATEMENT = 90

/** The Schedule event's id for a booking. Minted in /api/cal-webhook; a test holds the two together. */
export const scheduleEventId = (uid: string): string => `schedule_${uid}`

/** Resolve to null instead of throwing or hanging. The label and the error's own text only. */
async function safely<T>(label: string, work: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          console.warn(`[meta-health] ${label} timed out after ${D1_TIMEOUT_MS}ms`)
          resolve(null)
        }, D1_TIMEOUT_MS)
      }),
    ])
  } catch (err) {
    console.error(`[meta-health] ${label} failed:`, (err instanceof Error ? err.message : String(err)).slice(0, 200))
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// ── Sent, waiting, gave up ───────────────────────────────────────────────────

export type MetaSendHealth = {
  /** Real events created in the window that reached Meta. */
  sent: number
  /**
   * Real events waiting for the retry cron right now, WHATEVER their age. The
   * cron tries an event for days, so an old one means the cron is not
   * running or Meta keeps refusing it, which is the case this number exists to
   * show. Cutting it at 24 hours would hide exactly that.
   */
  failed: number
  /** Real events given up in the window, out of attempts or of time (lib/poll-health GAVE_UP_SINCE_SQL). */
  dead: number
  /** Age of the oldest waiting event in whole minutes; null when nothing is waiting. */
  oldestFailedMinutes: number | null
}

/**
 * Counts from meta_events, Meta Test Events rows left out (test_code set):
 * they count nowhere in production. PageView is not in the table at all
 * (sent with ledger: false). One D1 round trip. Null when there is no ledger
 * or it did not answer.
 */
export async function metaSendHealth(db: D1Database | null, nowMs: number): Promise<MetaSendHealth | null> {
  if (!db) return null
  const since = nowMs - HEALTH_WINDOW_MS
  const res = await safely('send counts', () =>
    db.batch([
      db
        .prepare(
          `SELECT status, COUNT(*) AS n FROM meta_events
           WHERE test_code IS NULL AND ((status = 'sent' AND created_at >= ?1) OR ${GAVE_UP_SINCE_SQL})
           GROUP BY status`,
        )
        .bind(since),
      db.prepare(
        `SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM meta_events
         WHERE status = 'failed' AND test_code IS NULL`,
      ),
    ]),
  )
  if (!res) return null

  type Row = Record<string, unknown>
  const byStatus = new Map<string, number>()
  for (const r of (res[0]?.results ?? []) as Row[]) byStatus.set(String(r.status), Number(r.n) || 0)
  const waiting = ((res[1]?.results ?? []) as Row[])[0]
  const failed = Number(waiting?.n) || 0
  const oldest = Number(waiting?.oldest)
  return {
    sent: byStatus.get('sent') ?? 0,
    failed,
    dead: byStatus.get('dead') ?? 0,
    oldestFailedMinutes:
      failed > 0 && Number.isFinite(oldest) && oldest > 0 ? Math.max(0, Math.floor((nowMs - oldest) / 60_000)) : null,
  }
}

// ── Bookings against Schedule ────────────────────────────────────────────────

/** One Cal.com booking, as much of it as the count needs. */
export type CoverageBooking = {
  uid: string
  /** When the booking was MADE (not when the call is): ISO text or epoch ms. */
  createdAt: string | number
  /** Used only to leave the owner's own test bookings out. Never returned or logged. */
  name?: string
  email?: string
  phone?: string
  /**
   * The booking this one replaced, when Cal.com says so. A reschedule gets a
   * new uid and, by design, no Schedule (/api/cal-webhook: a reschedule is not
   * a new booking), so it is not counted as a booking here either.
   */
  rescheduledFromUid?: string
}

export type ScheduleCoverage = {
  /** Real bookings made in the window. */
  bookings: number
  /** How many of them have schedule_<uid> recorded as sent, as a real event. */
  scheduleSent: number
  /** The rest, by Cal.com booking uid. For a repair by hand; never printed. */
  missingUids: string[]
}

const createdMs = (v: string | number): number => (typeof v === 'number' ? v : new Date(String(v ?? '')).getTime())

/**
 * Bookings made in the last 24 hours against the Schedule events recorded as
 * sent. Left out of BOTH sides: the owner's own test bookings
 * (isOwnerTestIdentity, the same rule the Schedule sender uses to hold them
 * back), reschedules, and a booking whose event id the ledger never stores.
 *
 * A Schedule still waiting for the retry cron is counted as missing until it
 * lands; it also shows in metaSendHealth's `failed`.
 *
 * Null when there is no ledger, it did not answer, or the list holds bookings
 * but not one with a readable creation time (Cal.com's shape changed, and a
 * zero would read as "nobody booked").
 */
export async function scheduleCoverage(
  db: D1Database | null,
  bookings: CoverageBooking[],
  nowMs: number,
): Promise<ScheduleCoverage | null> {
  if (!db) return null
  const since = nowMs - HEALTH_WINDOW_MS
  const uids: string[] = []
  const seen = new Set<string>()
  let dated = 0
  for (const b of bookings) {
    const uid = String(b?.uid ?? '').trim()
    if (!uid || seen.has(uid)) continue
    seen.add(uid)
    const created = createdMs(b.createdAt)
    if (!Number.isFinite(created) || created <= 0) continue
    dated++
    if (created < since) continue
    if (String(b.rescheduledFromUid ?? '').trim()) continue
    if (isOwnerTestIdentity({ name: b.name, email: b.email, phone: b.phone })) continue
    if (!isLedgerable(scheduleEventId(uid))) continue
    uids.push(uid)
  }
  if (seen.size > 0 && dated === 0) {
    console.warn('[meta-health] bookings were given but none has a readable creation time; not counted')
    return null
  }
  if (uids.length === 0) return { bookings: 0, scheduleSent: 0, missingUids: [] }

  const statements: D1PreparedStatement[] = []
  for (let i = 0; i < uids.length; i += UIDS_PER_STATEMENT) {
    const chunk = uids.slice(i, i + UIDS_PER_STATEMENT)
    const marks = chunk.map((_, n) => `?${n + 1}`).join(', ')
    statements.push(
      db
        .prepare(
          `SELECT event_id FROM meta_events
           WHERE status = 'sent' AND test_code IS NULL AND event_id IN (${marks})`,
        )
        .bind(...chunk.map(scheduleEventId)),
    )
  }
  const res = await safely('schedule lookup', () => db.batch<{ event_id: string }>(statements))
  if (!res) return null

  const sent = new Set<string>()
  for (const part of res) for (const r of part?.results ?? []) sent.add(String(r.event_id))
  const missingUids = uids.filter((uid) => !sent.has(scheduleEventId(uid)))
  return { bookings: uids.length, scheduleSent: uids.length - missingUids.length, missingUids }
}

// ── One place to read it ─────────────────────────────────────────────────────

/**
 * Counts only: what the nightly owner message and /api/admin/health read.
 * No uid, id, name or error text is in it, by construction.
 */
export type HealthSnapshot = {
  generatedAt: string
  windowHours: number
  /** null: the ledger could not be read. */
  meta: MetaSendHealth | null
  /** null: no bookings list was given, or the ledger could not be read. */
  schedule: { bookings: number; scheduleSent: number; missing: number } | null
}

/**
 * The send counts and the booking coverage, read side by side (two D1 round
 * trips, no other call). `bookings` is the caller's own Cal.com read, or null
 * when it has none or the read failed. Never throws.
 */
export async function healthSnapshot(o: {
  db: D1Database | null
  bookings: CoverageBooking[] | null
  nowMs: number
}): Promise<HealthSnapshot> {
  const [meta, coverage] = await Promise.all([
    metaSendHealth(o.db, o.nowMs),
    o.bookings ? scheduleCoverage(o.db, o.bookings, o.nowMs) : Promise.resolve(null),
  ])
  return {
    generatedAt: new Date(o.nowMs).toISOString(),
    windowHours: HEALTH_WINDOW_MS / 3_600_000,
    meta,
    schedule: coverage
      ? { bookings: coverage.bookings, scheduleSent: coverage.scheduleSent, missing: coverage.missingUids.length }
      : null,
  }
}

/**
 * The snapshot as the nightly message's sentences. A part that could not be
 * read says so in its own line, so a night without numbers never looks like a
 * quiet night.
 */
export function healthLines(s: HealthSnapshot): string[] {
  const lines: string[] = []
  lines.push(
    s.meta
      ? `Meta events, last 24 h: ${s.meta.sent} sent, ${s.meta.failed} waiting, ${s.meta.dead} gave up.`
      : 'Meta events, last 24 h: could not be counted.',
  )
  if (s.schedule) {
    lines.push(`Bookings ${s.schedule.bookings}, Schedule sent ${s.schedule.scheduleSent}.`)
    if (s.schedule.missing > 0) lines.push(`Missing Schedule for ${s.schedule.missing} booking(s).`)
  } else {
    lines.push('Bookings against Schedule: could not be counted.')
  }
  return lines
}
