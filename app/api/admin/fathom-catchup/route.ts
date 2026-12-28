/**
 * /api/admin/fathom-catchup — pull the Fathom recordings the webhook missed
 * into the Calls tab (lib/fathom-backfill). Owner key only, in the
 * x-admin-key header, on both methods (SEC-04).
 *
 *   GET  ?limit=20&force=1                     dry run, always
 *   POST { "limit": 2, "force": false, "live": true }
 *        dry run unless "live" is exactly true
 *
 * The dry run says per recording what would be written and whether CallHeld
 * would go, writing and sending nothing. A live run handles two recordings
 * (the free plan's outside-call budget, lib/fathom-backfill LIVE_BATCH);
 * run it again until summary.remaining is 0.
 *
 * It is the desk's history pull of 9-Dec-2026 (retired/2026-12/), brought
 * back under a new address with the dry run as the default and no AI call.
 * CallHeld goes through the one sender, lib/call-held, under call_<booking
 * uid>: a call older than seven days is written as attendance only.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { listAllMeetings, fetchTranscript } from "@/lib/fathom";
import { fetchAllBookings } from "@/lib/cal-bookings";
import { previewCallHeld, sendCallHeld } from "@/lib/call-held";
import { storedSignals } from "@/lib/call-signals";
import { readCalls, writeCall } from "@/lib/crm-calls";
import { runFathomBackfill, type BackfillDeps } from "@/lib/fathom-backfill";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const deps: BackfillDeps = {
  listMeetings: () => listAllMeetings(),
  listBookings: () => fetchAllBookings(),
  recordedUids: async () => (await readCalls()).map((c) => c.bookingUid),
  fetchTranscript,
  writeCall: (fields, opts) => writeCall(fields, opts),
  sendCallHeld: (input) => sendCallHeld(input),
  previewCallHeld: (input) => previewCallHeld(input),
  readSignals: storedSignals,
  now: Date.now,
};

async function run(opts: { limit: number; force: boolean; live: boolean }) {
  try {
    const out = await runFathomBackfill(opts, deps);
    console.log(`[fathom-catchup] ${JSON.stringify(out.summary)}`);
    return NextResponse.json(out);
  } catch (err) {
    return NextResponse.json({ error: String(err).slice(0, 300) }, { status: 502 });
  }
}

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const q = req.nextUrl.searchParams;
  return run({ limit: Number(q.get("limit")), force: q.get("force") === "1", live: false });
}

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: { limit?: unknown; force?: unknown; live?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    /* an empty body is a dry run */
  }
  return run({ limit: Number(body.limit), force: body.force === true, live: body.live === true });
}
