/**
 * lib/free-times.ts: reads Cal.com's list of open call times and writes a time
 * in words, in India time. Pure and imports nothing, so the page, the route and
 * the tests all use this one file.
 */

/** How many open times the score screen offers. */
export const FREE_TIMES_SHOWN = 3;

const INDIA_OFFSET_MS = 330 * 60_000;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A date and time that carries its own zone. Without one the server's own zone would be used. */
const ZONED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The days in a reply from Cal.com's GET /v2/slots, or null for a reply of any other shape. */
const daysOf = (payload: unknown): unknown[] | null =>
  isObject(payload) && payload.status === "success" && isObject(payload.data) ? Object.values(payload.data) : null;

/** True when the reply is Cal.com's list and the list is empty: no time is free. */
export function noneOpen(payload: unknown): boolean {
  return daysOf(payload)?.every((day) => Array.isArray(day) && day.length === 0) ?? false;
}

/**
 * Every start after `nowMs` in a reply from Cal.com's GET /v2/slots
 * ({ status, data: { "2026-12-24": [{ start }] } }), as UTC ISO, earliest
 * first, each once. An entry that is not a real time is left out, and a reply
 * of any other shape gives [].
 */
export function openTimes(payload: unknown, nowMs: number): string[] {
  const found = new Set<number>();
  for (const day of daysOf(payload) ?? []) {
    if (!Array.isArray(day)) continue;
    for (const slot of day) {
      const start = isObject(slot) ? slot.start : null;
      if (typeof start !== "string" || !ZONED.test(start)) continue;
      const ms = Date.parse(start);
      if (ms > nowMs) found.add(ms);
    }
  }
  return [...found].sort((a, b) => a - b).map((ms) => new Date(ms).toISOString());
}

/** True only for the exact text toISOString() writes for a real date. */
export function isSlot(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)) return false;
  const ms = Date.parse(v);
  // 31 February parses as 3 March, so the text is compared with what it became.
  return !Number.isNaN(ms) && new Date(ms).toISOString() === v;
}

/** { day: "Sat, 26 Dec", time: "11:00 am" } in India time. `iso` is an isSlot() value. */
export function timeParts(iso: string): { day: string; time: string } {
  // India is +05:30 all year. Shifted by that, the UTC fields read as India's clock.
  const d = new Date(Date.parse(iso) + INDIA_OFFSET_MS);
  const hour = d.getUTCHours();
  const minute = String(d.getUTCMinutes()).padStart(2, "0");
  return {
    day: `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`,
    time: `${hour % 12 || 12}:${minute} ${hour < 12 ? "am" : "pm"}`,
  };
}

/** "Sat, 26 Dec, 11:00 am" in India time. */
export function timeLabel(iso: string): string {
  const { day, time } = timeParts(iso);
  return `${day}, ${time}`;
}
