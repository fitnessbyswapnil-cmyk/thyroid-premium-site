/**
 * GET /api/free-times            { times }  the next open call times, UTC ISO
 * GET /api/free-times?at=<ISO>   { open }   whether that exact time is open now
 *
 * Read from Cal.com's public list for the 60-minute call. The list needs no
 * key, so this route reads no secret. It is told nothing about who is asking.
 *
 * `times` may come from a read up to 30 seconds old, held in the memory of one
 * worker isolate. `open` is always a new read.
 *
 * { times: [] } means that no time is free: the page then offers no payment.
 * When Cal.com is slow, fails or sends something else, the answer is
 * { times: [], failed: true }, or { open: false }, with a 200: the page hides
 * the times, keeps its button, and the normal calendar still works.
 */
import { FREE_TIMES_SHOWN, isSlot, noneOpen, openTimes } from "../../../lib/free-times.ts";

export const dynamic = "force-dynamic";

const CAL_TIMEOUT_MS = 4_000;
const HOLD_MS = 30_000;
/** How far ahead to look, so a busy week still leaves times to show. */
const LOOK_AHEAD_MS = 30 * 24 * 60 * 60_000;

async function readOpenTimes(): Promise<string[]> {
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
 * The last good read. Only its result is kept, never the read in flight: on
 * Workers a read stops with the request that began it, and another request
 * waiting on it would not get an answer.
 */
let held: { at: number; times: string[] } | null = null;

async function nextTimes(): Promise<string[]> {
  const now = Date.now();
  if (!held || now - held.at >= HOLD_MS) held = { times: await readOpenTimes(), at: Date.now() };
  // A held time may have started since it was read.
  return held.times.filter((t) => Date.parse(t) > now).slice(0, FREE_TIMES_SHOWN);
}

const reply = (body: { times: string[]; failed?: true } | { open: boolean }) =>
  Response.json(body, { headers: { "Cache-Control": "no-store" } });

export async function GET(req: Request) {
  const at = new URL(req.url).searchParams.get("at");
  if (at === null) return reply(await nextTimes().then((times) => ({ times }), () => ({ times: [], failed: true as const })));
  // Not a time, or already past: answered without asking Cal.com.
  if (!isSlot(at) || Date.parse(at) <= Date.now()) return reply({ open: false });
  return reply({ open: (await readOpenTimes().catch((): string[] => [])).includes(at) });
}
