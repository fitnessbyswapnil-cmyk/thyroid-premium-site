/**
 * lib/cal-free-times.ts: asks Cal.com which times are open for the 60-minute
 * call. Server side only. The list is public: it needs no key, and it is told
 * nothing about who is asking.
 */
import { isSlot, noneOpen, openTimes } from "./free-times.ts";

const CAL_TIMEOUT_MS = 4_000;
/** How far ahead to look, so a busy week still leaves times to show. */
const LOOK_AHEAD_MS = 30 * 24 * 60 * 60_000;

/**
 * The open times now, UTC ISO, earliest first. [] means that no time is free.
 * Rejects when Cal.com is slow, fails or sends something else.
 */
export async function readOpenTimes(): Promise<string[]> {
  const now = Date.now();
  const query = new URLSearchParams({
    username: "swapnilumbarkarfitness",
    eventTypeSlug: "60min",
    start: new Date(now).toISOString(),
    end: new Date(now + LOOK_AHEAD_MS).toISOString(),
    timeZone: "Asia/Kolkata",
  });
  const res = await fetch(`https://api.cal.com/v2/slots?${query}`, {
    headers: { "cal-api-version": "2024-09-04" },
    cache: "no-store",
    signal: AbortSignal.timeout(CAL_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`cal ${res.status}`);
  const list: unknown = await res.json();
  const times = openTimes(list, Date.now());
  if (!times.length && !noneOpen(list)) throw new Error("cal reply not understood");
  return times;
}

/**
 * Whether `slot` can still be booked, always from a new read: false when it is
 * not a time, has passed, or is not in Cal.com's list; null when Cal.com could
 * not be read.
 */
export async function stillOpen(slot: string, now: number): Promise<boolean | null> {
  if (!isSlot(slot) || Date.parse(slot) <= now) return false;
  return readOpenTimes().then((times) => times.includes(slot), () => null);
}
