/**
 * lib/ist-day.ts — PURE. The calendar day in India for an instant.
 *
 * new Date().toISOString() is a UTC day, which rolls over at 05:30 IST: a
 * report sent at 02:00 IST counted as "yesterday", and a call at 10:00 IST
 * looked like "tomorrow" to anything comparing UTC dates. IST has no daylight
 * saving, so a fixed +05:30 is exact.
 *
 * This file only makes the compact day KEY that goes inside an event id. To
 * ask whether two instants share an Indian day, use lib/next-action
 * sameIstDay (pure, client-safe, NaN-safe); lib/drive istDate makes the
 * yyyy-mm-dd shown in Drive file names.
 */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** "20261130" for any instant on 30-Nov-2026 in India. */
export function istDayKey(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10).replace(/-/g, "");
}
