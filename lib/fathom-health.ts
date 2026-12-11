/**
 * lib/fathom-health.ts — is the Fathom pipeline alive? Anything that would
 * tell a woman she missed her call asks this first, so a broken pipeline can
 * never send "we missed you" to someone who attended.
 *
 * TWO FACTS, both in D1 (table settings, migrations/0004_settings.sql):
 *  - last_fathom_ingest_at: when /api/fathom-webhook last wrote a recording's
 *    Calls row (epoch ms). Written by recordFathomIngest, from the webhook only:
 *    the desk's catch-up pull proves Fathom recorded, not that deliveries
 *    arrive, so it never writes it.
 *  - fathom_held_slots: the start times of the real, not-cancelled booked
 *    calls of the last week that had begun when the five-minute poll last
 *    looked, and when it looked. Written by lib/jobs/fathom-heartbeat from the
 *    Leads sheet the poll has already read, so it costs no outside call.
 *
 * THE RULE (judgeFathomHealth, pure). Healthy only when all of these hold:
 *  1. a recording was ingested in the last RECENT_INGEST_MS;
 *  2. the slot list was refreshed in the last SLOTS_FRESH_MS;
 *  3. no held slot ended more than INGEST_DUE_MS ago without an ingest since
 *     it began. "Since it began", not "since it ended": a no-show call he
 *     leaves after ten minutes is delivered before the booked hour is over.
 * Anything unknown (no database, a read that failed, a value that does not
 * parse, a time in the future) is unhealthy.
 *
 * WHAT IT CANNOT SEE. One timestamp says the pipeline delivered something,
 * not that every call was recorded. A call he leaves unrecorded is invisible
 * until 24 hours after it, when rule 3 turns the verdict false.
 *
 * Each function takes an optional database for the tests; called without one
 * it uses the worker's binding, getLedgerDb().
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { callEndOf } from "./next-action.ts";

export const FATHOM_INGEST_KEY = "last_fathom_ingest_at";
export const FATHOM_SLOTS_KEY = "fathom_held_slots";

const HOUR = 3_600_000;
/** A held call's recording is due within this long of the call's end. */
export const INGEST_DUE_MS = 24 * HOUR;
/** The last ingest must be at most this old. */
export const RECENT_INGEST_MS = 7 * 24 * HOUR;
/** The poll's slot list must be at most this old (the poll runs every five minutes). */
export const SLOTS_FRESH_MS = HOUR;
/** A stored time this far ahead of `now` is a clock fault, not a fact. */
const FUTURE_SLACK_MS = 5 * 60_000;
/** A D1 call that has not answered by now is abandoned (the same figure as lib/poll-health). */
const D1_TIMEOUT_MS = 2000;

export type FathomHealthInputs = {
  /** When the webhook last wrote a Calls row (epoch ms), or null when never. */
  lastIngestAt: number | null;
  /** Starts (epoch ms) of the held slots the poll saw, or null when unknown. */
  slotStarts: number[] | null;
  /** When the poll stored slotStarts (epoch ms), or null when unknown. */
  slotsAt: number | null;
};

export type FathomHealthReason = "ok" | "unknown" | "no_ingest" | "ingest_stale" | "slots_unknown" | "silent_after_slot";

export type FathomHealth = { healthy: boolean; reason: FathomHealthReason };

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** PURE. The verdict on the two stored facts. `null` inputs: they could not be read. */
export function judgeFathomHealth(inputs: FathomHealthInputs | null, now: number): FathomHealth {
  if (!inputs || !finite(now)) return { healthy: false, reason: "unknown" };
  const { lastIngestAt, slotStarts, slotsAt } = inputs;

  if (!finite(lastIngestAt)) return { healthy: false, reason: "no_ingest" };
  const ingestAge = now - lastIngestAt;
  if (ingestAge < -FUTURE_SLACK_MS) return { healthy: false, reason: "unknown" };
  if (ingestAge > RECENT_INGEST_MS) return { healthy: false, reason: "ingest_stale" };

  if (!finite(slotsAt) || !Array.isArray(slotStarts)) return { healthy: false, reason: "slots_unknown" };
  const slotsAge = now - slotsAt;
  if (slotsAge < -FUTURE_SLACK_MS || slotsAge > SLOTS_FRESH_MS) return { healthy: false, reason: "slots_unknown" };

  for (const start of slotStarts) {
    if (!finite(start)) return { healthy: false, reason: "slots_unknown" };
    if (callEndOf(start) <= now - INGEST_DUE_MS && lastIngestAt < start) {
      return { healthy: false, reason: "silent_after_slot" };
    }
  }
  return { healthy: true, reason: "ok" };
}

/** The stored slot list: exactly {at, starts}, built field by field. */
export function heldSlotsValue(starts: number[], at: number): string {
  const clean = [...new Set(starts.filter(finite).map(Math.floor))].sort((a, b) => a - b);
  return JSON.stringify({ at: Math.floor(at), starts: clean });
}

/** A stored slot list → its two fields. Nulls for anything that does not parse. */
export function parseHeldSlots(value: unknown): { slotStarts: number[] | null; slotsAt: number | null } {
  try {
    const v = JSON.parse(String(value ?? "")) as { at?: unknown; starts?: unknown };
    const at = finite(v?.at) ? v.at : null;
    const starts = Array.isArray(v?.starts) && v.starts.every(finite) ? (v.starts as number[]) : null;
    return { slotStarts: starts, slotsAt: at };
  } catch {
    return { slotStarts: null, slotsAt: null };
  }
}

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** undefined: the worker's binding. null: no database, as off Cloudflare. */
async function healthDb(db: D1Database | null | undefined): Promise<D1Database | null> {
  return db === undefined ? getLedgerDb() : db;
}

async function writeSetting(key: string, value: string, at: number, db: D1Database | null | undefined): Promise<boolean> {
  try {
    const d = await healthDb(db);
    if (!d) return false;
    await within(
      D1_TIMEOUT_MS,
      d
        .prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        )
        .bind(key, value, at)
        .run(),
    );
    return true;
  } catch (err) {
    console.warn(`[fathom-health] ${key} not written:`, err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** The webhook wrote a recording's Calls row at `at`. False when it did not land. Never throws. */
export async function recordFathomIngest(at: number, db?: D1Database | null): Promise<boolean> {
  if (!finite(at)) return false;
  return writeSetting(FATHOM_INGEST_KEY, String(Math.floor(at)), at, db);
}

/** The poll's list of held slot starts, seen at `at`. False when it did not land. Never throws. */
export async function saveHeldSlots(starts: number[], at: number, db?: D1Database | null): Promise<boolean> {
  if (!finite(at)) return false;
  return writeSetting(FATHOM_SLOTS_KEY, heldSlotsValue(starts, at), at, db);
}

/**
 * Both facts in one D1 read. null when there is no database or it did not
 * answer; a key that was never written reads as null inside the inputs.
 * Never throws.
 */
export async function readFathomHealthInputs(db?: D1Database | null): Promise<FathomHealthInputs | null> {
  try {
    const d = await healthDb(db);
    if (!d) return null;
    const { results } = await within(
      D1_TIMEOUT_MS,
      d
        .prepare("SELECT key, value FROM settings WHERE key IN (?1, ?2)")
        .bind(FATHOM_INGEST_KEY, FATHOM_SLOTS_KEY)
        .all<{ key: string; value: string }>(),
    );
    const byKey = new Map((results ?? []).map((r) => [String(r?.key ?? ""), r?.value]));
    const ingest = Number.parseInt(String(byKey.get(FATHOM_INGEST_KEY) ?? ""), 10);
    return { lastIngestAt: Number.isFinite(ingest) ? ingest : null, ...parseHeldSlots(byKey.get(FATHOM_SLOTS_KEY)) };
  } catch (err) {
    console.warn("[fathom-health] read failed, treated as unhealthy:", err instanceof Error ? err.message : String(err));
    return null;
  }
}

/** The verdict with its reason, for a screen that says why. Never throws. */
export async function fathomHealth(now: number, db?: D1Database | null): Promise<FathomHealth> {
  return judgeFathomHealth(await readFathomHealthInputs(db), now);
}

/** True only when the Fathom pipeline is known to be alive (see the rule above). Never throws. */
export async function fathomHealthy(now: number, db?: D1Database | null): Promise<boolean> {
  return (await fathomHealth(now, db)).healthy;
}
