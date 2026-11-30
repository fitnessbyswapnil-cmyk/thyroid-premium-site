/**
 * The free nudges' one date-bounded Cal.com read (B7, 30-Nov-2026 cleanup).
 *
 * GET /v2/bookings?afterStart=<from> with NO status filter returns upcoming,
 * past and cancelled bookings together (checked live on 30-Nov: 14 = 7 past +
 * 5 cancelled + 2 upcoming, matching the three filtered reads one for one), so
 * one small read gives the whole "did she book lately" picture without leaning
 * on the big undated cancelled page.
 *
 * Kept out of app/api/admin/_lib.ts so the paging, timeout and response-shape
 * rules can be unit-tested with a stub fetch. Never throws: every failure comes
 * back as { error } naming the page and the reason, and anything short of a
 * full, well-formed read comes back as complete: false, which keeps the free
 * nudges' gate closed.
 */
import type { CalBookingForRecentScan, RecentWindowRead } from "./reminder-plan.ts";

export const RECENT_PAGE_SIZE = 100;
export const RECENT_MAX_PAGES = 3;

type FetchLike = (url: string, init: { signal: AbortSignal; cache: "no-store"; headers: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export async function readRecentCalWindow(opts: {
  apiKey: string;
  afterStart: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}): Promise<RecentWindowRead> {
  const { apiKey, afterStart, timeoutMs = 5000 } = opts;
  const fetchImpl: FetchLike = opts.fetchImpl ?? (fetch as unknown as FetchLike);
  const bookings: CalBookingForRecentScan[] = [];
  for (let page = 0; page < RECENT_MAX_PAGES; page++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const url =
        `https://api.cal.com/v2/bookings?afterStart=${encodeURIComponent(afterStart)}` +
        `&take=${RECENT_PAGE_SIZE}&skip=${page * RECENT_PAGE_SIZE}`;
      const res = await fetchImpl(url, {
        signal: controller.signal,
        cache: "no-store",
        headers: { Authorization: `Bearer ${apiKey}`, "cal-api-version": "2024-08-13" },
      });
      if (!res.ok) return { error: `recent bookings page ${page + 1}: HTTP ${res.status}` };
      // Read the body under the same timeout: a stalled body must not hang the cron.
      const json = (await res.json()) as {
        data?: unknown;
        pagination?: { hasNextPage?: unknown; totalItems?: unknown };
      } | null;
      const data = json?.data as { bookings?: unknown } | unknown[] | undefined;
      const list = Array.isArray(data)
        ? data
        : Array.isArray((data as { bookings?: unknown } | undefined)?.bookings)
          ? ((data as { bookings: unknown[] }).bookings)
          : null;
      // A 200 in a shape we do not know is not "nobody booked".
      if (!list) return { error: `recent bookings page ${page + 1}: unexpected response shape` };
      bookings.push(...(list as CalBookingForRecentScan[]));
      const hasNext = json?.pagination?.hasNextPage;
      const more = typeof hasNext === "boolean" ? hasNext : list.length >= RECENT_PAGE_SIZE;
      if (!more) {
        const total = json?.pagination?.totalItems;
        return { bookings, complete: typeof total !== "number" || bookings.length >= total };
      }
    } catch (err) {
      const why = err instanceof Error && err.name === "AbortError" ? "timed out" : "failed";
      return { error: `recent bookings page ${page + 1}: ${why}` };
    } finally {
      clearTimeout(timeout);
    }
  }
  return { bookings, complete: false };
}
