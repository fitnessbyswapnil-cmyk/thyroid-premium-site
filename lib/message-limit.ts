/**
 * lib/message-limit.ts: at most MAX_BEFORE_CALL automatic WhatsApp messages
 * between a booking and its call. A reply to her own message (her Confirm tap,
 * her report answer, the story after it) and a message he sends by hand are
 * not counted.
 *
 * THREE PLACES ARE ALWAYS KEPT and never asked here: the confirmation and the
 * two messages with the Meet link (1 hour, 10 minutes before). That leaves
 * SPARE_PLACES for the rest, in this order:
 *   1. the morning-of message   2. the 24-hour reminder
 *   3. extras: the confirm reminder, the Blocker Map (quiz, report) and the
 *      report reminder
 * A message goes only when a place is left after the ones above it that may
 * still come and everything below it that already went.
 *
 * WHAT WENT is read from records that exist: booking_claims (confirm_reminder,
 * morning_of), wa_flow_state.report_nudged_at, blocker_maps, and the 24-hour
 * stamp on her Leads row. Not readable: extras wait for the next poll, the
 * reminders go.
 */
import type { D1Database } from "./ledger.ts";
import { hashKey } from "./journey-store.ts";
import { CAL_SAME_SLOT_TOLERANCE_MS, phoneKey } from "./reminder-plan.ts";
import { FRESH_BOOKING_MS, MORNING_OF_FROM_MINUTE, MORNING_OF_MIN_LEAD_MS, MORNING_OF_TO_MINUTE } from "./show-up.ts";

export const MAX_BEFORE_CALL = 5;
/** The confirmation, the 1-hour reminder and the 10-minute message. */
export const KEPT_PLACES = 3;
export const SPARE_PLACES = MAX_BEFORE_CALL - KEPT_PLACES;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const IST_OFFSET_MS = 330 * MIN;
const istMidnight = (t: number) => Math.floor((t + IST_OFFSET_MS) / DAY) * DAY - IST_OFFSET_MS;

export type LimitCall = { startMs: number; /** Unknown: every reminder is taken as still possible. */ createdMs?: number };
export type Sent = { extras: number; morning: boolean };

/** PURE. Can a 24-hour reminder fall between this booking and its call? (On an earlier Indian day, 24 to 2 hours before.) */
export function has24h({ startMs, createdMs = -Infinity }: LimitCall): boolean {
  return Math.max(createdMs + FRESH_BOOKING_MS, startMs - DAY) < Math.min(startMs - 2 * HOUR, istMidnight(startMs));
}

/** PURE. Can a morning-of message fall between this booking and its call? */
export function hasMorning({ startMs, createdMs = -Infinity }: LimitCall): boolean {
  const day = istMidnight(startMs);
  return (
    Math.max(createdMs + FRESH_BOOKING_MS, day + MORNING_OF_FROM_MINUTE * MIN) <=
    Math.min(startMs - MORNING_OF_MIN_LEAD_MS, day + (MORNING_OF_TO_MINUTE + 1) * MIN)
  );
}

/** PURE. May this message go? `morningOn`: the morning-of switch reaches her. `sent` null: not readable. */
export function hasRoom(
  what: "morning" | "h24" | "extra",
  call: LimitCall,
  sent: Sent | null,
  o: { morningOn: boolean; h24Sent?: boolean },
): boolean {
  if (!sent) return what !== "extra";
  if (what === "morning") return sent.extras + (o.h24Sent ? 1 : 0) < SPARE_PLACES;
  const morning = sent.morning || (o.morningOn && hasMorning(call)) ? 1 : 0;
  if (what === "h24") return sent.extras + morning < SPARE_PLACES;
  return sent.extras + morning + (o.h24Sent || has24h(call) ? 1 : 0) < SPARE_PLACES;
}

/** What already went for this booking: one D1 read. Null when it cannot be read. Never throws. */
export async function readSent(
  db: D1Database | null,
  b: LimitCall & { uid?: string; phone: string },
): Promise<Sent | null> {
  const p10 = phoneKey(b.phone);
  if (!db || !p10) return null;
  try {
    const r = await db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM booking_claims WHERE uid = ?1 AND kind = 'confirm_reminder')
              + (SELECT COUNT(*) FROM wa_flow_state WHERE phone_key = ?2 AND report_nudged_at >= ?3)
              + (SELECT COUNT(*) FROM blocker_maps WHERE phone_key = ?2 AND slot_at BETWEEN ?4 AND ?5
                   AND (claimed_at IS NOT NULL OR sent_at IS NOT NULL)) AS extras,
                (SELECT COUNT(*) FROM booking_claims WHERE uid = ?1 AND kind = 'morning_of') AS morning`,
      )
      .bind(b.uid ?? "", await hashKey(`p:${p10}`), b.createdMs ?? 0, b.startMs - CAL_SAME_SLOT_TOLERANCE_MS, b.startMs + CAL_SAME_SLOT_TOLERANCE_MS)
      .first<{ extras: number; morning: number }>();
    return r ? { extras: Number(r.extras), morning: Number(r.morning) > 0 } : null;
  } catch (err) {
    console.warn("[message-limit] record not readable:", err instanceof Error ? err.message : String(err));
    return null;
  }
}
