/**
 * GET /api/health — is the automation running? Public, no key.
 *
 * 200 while the three checks that mean "timed messages are not going out"
 * pass (poll, whatsapp, sheet), 503 when any of those fails. The other three
 * (meta, leads, spend) show in the body and do not change the status: see
 * healthStatus in lib/poll-health.ts. `ok` in the body means all six. The body
 * is exactly
 *
 *   { "ok": true, "checks": { "poll": "ok", "meta": "ok", "leads": "ok",
 *                             "whatsapp": "ok", "spend": "ok", "sheet": "ok" } }
 *
 * and nothing more: each value is "ok" or "fail". No count, name, number, id,
 * time, error text or setting ever appears here, because anyone can open this
 * address. The decision is healthVerdict (lib/poll-health.ts), and its test
 * holds the body to those keys.
 *
 * What each check means:
 *   poll      the five-minute job reported a finished run in the last 15 minutes
 *   meta      no Meta event was given up on in the last 24 hours
 *   leads     no first message has been waiting more than 30 minutes
 *   whatsapp  the last run's sends were not refused over the access token
 *   spend     the ad-spend cache was refreshed in the last 6 hours
 *   sheet     the last run read the Leads header with the columns it needs
 *
 * One D1 batch of three reads. No Sheets, Graph or Cal.com call, so an outside
 * watchdog can ask every five minutes for next to nothing. Where there is no
 * D1 (next dev), every check fails and the answer is 503.
 */
import { NextResponse } from "next/server";
import { getLedgerDb } from "@/lib/ledger";
import { healthStatus, healthVerdict, readHealthInputs } from "@/lib/poll-health";

export const dynamic = "force-dynamic";

export async function GET() {
  const now = Date.now();
  const verdict = healthVerdict(await readHealthInputs(await getLedgerDb(), now), now);
  return NextResponse.json(verdict, {
    status: healthStatus(verdict),
    headers: { "Cache-Control": "no-store" },
  });
}
