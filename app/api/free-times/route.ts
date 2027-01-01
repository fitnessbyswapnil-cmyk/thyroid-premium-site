/**
 * GET /api/free-times   { times }  the open call times, UTC ISO
 *
 * Read from Cal.com's public list for the 60-minute call. The list needs no
 * key, so this route reads no secret. It is told nothing about who is asking.
 *
 * `times` may come from a read up to 30 seconds old, held in the memory of one
 * worker isolate. The order route asks Cal.com again about the one she picked.
 *
 * { times: [] } means that no time is free: the page then offers no payment.
 * When Cal.com is slow, fails or sends something else, the answer is
 * { times: [], failed: true }, with a 200: the page shows
 * no times, and she picks on the calendar after paying.
 */
import { readOpenTimes } from "../../../lib/cal-free-times.ts";

export const dynamic = "force-dynamic";

const HOLD_MS = 30_000;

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
  return held.times.filter((t) => Date.parse(t) > now);
}

export async function GET() {
  const body = await nextTimes().then((times) => ({ times }), () => ({ times: [], failed: true }));
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
