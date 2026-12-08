/**
 * lib/timed-cache.ts — one value, read through `load`, reused for a set time
 * (SEC-06). Used by GET /api/lead-status so that many page loads inside one
 * minute make one read of the Leads sheet instead of one each.
 *
 * It lives in the memory of one worker isolate: nothing is written anywhere,
 * each isolate keeps its own copy, and the copy is gone when the isolate is.
 * It is not the static page cache, which is read-only on Workers, and there is
 * no `revalidate` anywhere.
 *
 *   - Only a successful read is kept. A read that throws is not remembered:
 *     the caller sees the error and the next call reads again.
 *   - Calls that arrive while a read is in flight share that one read.
 *   - The clock is passed in, so the timing can be tested without waiting.
 */
export type TimedCache<T> = {
  /** The held value if it is younger than the set time, else what `load` returns (and that is held). */
  get(load: () => Promise<T>): Promise<T>;
  /** Forget the held value. */
  clear(): void;
};

export function timedCache<T>(ttlMs: number, now: () => number = Date.now): TimedCache<T> {
  let held: { at: number; value: T } | null = null;
  let flight: Promise<T> | null = null;
  return {
    get(load) {
      const t = now();
      // A clock that went backwards is treated as expired, never as fresh.
      if (held && t >= held.at && t - held.at < ttlMs) return Promise.resolve(held.value);
      if (flight) return flight;
      const mine: Promise<T> = (async () => {
        const value = await load();
        held = { at: now(), value };
        return value;
      })().finally(() => {
        if (flight === mine) flight = null;
      });
      flight = mine;
      return mine;
    },
    clear() {
      held = null;
    },
  };
}
