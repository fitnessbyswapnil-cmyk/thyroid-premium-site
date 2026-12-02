/**
 * GET /api/cron/meta-retry
 *
 * Resends Meta Conversions API events whose live send failed, reading them
 * from the D1 ledger (lib/ledger.ts). The worker cron runs it every 15 minutes:
 * "*\/15 * * * *" in wrangler.jsonc, routed by CRON_ROUTES in custom-worker.js.
 *
 * WHAT IT SENDS
 * The stored event object, unchanged. The ORIGINAL event_id, so Meta still
 * dedupes it against the browser Pixel leg. The ORIGINAL event_time, so the
 * conversion is reported for when it happened, not when the retry ran. Never a
 * Test Events send: rows carrying a test code are never selected, because a
 * resend without the code would land in production as a real conversion.
 *
 * WHEN IT GIVES UP (status 'dead')
 *   - after 5 attempts in all, the live one included (waits: 15m, 30m, 1h, 2h);
 *   - when event_time is within an hour of Meta's 7-day limit. Meta rejects
 *     the whole request for an event older than 7 days, so it cannot land.
 *
 * AUTHORIZATION — one of (same as /api/cron/payment-reminder):
 *   Authorization: Bearer <CRON_SECRET>   (the worker cron)
 *   x-admin-key: <admin key>              (you, by hand)
 *
 * ?dryRun=1  reports what would be resent or retired and changes nothing.
 *
 * THE RUN ITSELF is lib/meta-retry-run.ts (runMetaRetry), so it can be tested
 * on real SQLite. It also takes the live send claim before each resend (a live
 * resend of the same id and this run cannot both send) and purges send claims
 * older than a day. Batch size and its subrequest arithmetic: RETRY_BATCH_SIZE.
 *
 * It also deletes booking hints older than 7 days (lib/booking-hints.ts), the
 * purge that keeps that privacy limit when no quiz comes in for a while.
 *
 * Off Cloudflare (the Vercel rollback copy) there is no ledger: 200, skipped.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../../admin/_lib";
import { sendToCAPI } from "@/lib/server-tracking";
import { getLedgerDb } from "@/lib/ledger";
import { runMetaRetry } from "@/lib/meta-retry-run";
import { purgeBookingHints } from "@/lib/booking-hints";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") || "";
  const isCron = !!cronSecret && auth === `Bearer ${cronSecret}`;
  if (!isCron && !checkAdminKey(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const q = new URL(req.url).searchParams;
  const dryRun = q.get("dryRun") === "1" || q.get("dryRun") === "true";

  const db = await getLedgerDb();
  if (!db) {
    return NextResponse.json({
      ok: true,
      skipped: "no_ledger",
      note: "No LEDGER binding on this host. The ledger exists only on the Cloudflare worker.",
    });
  }

  // No test code, deliberately: test rows are never selected (see header).
  const run = await runMetaRetry({ db, send: (events) => sendToCAPI(events), dryRun });

  // PRIVACY: booking hints (her IP, user agent and Meta cookies, kept so the
  // server Schedule can carry them; lib/booking-hints.ts) live at most 7 days.
  // This is the purge that guarantees it, every 15 minutes, whether or not any
  // quiz comes in. Best-effort: it never fails the run, and the retries above
  // have already gone out. Not on a dry run, which changes nothing.
  const hintsPurged = dryRun ? null : await purgeBookingHints(db, Date.now());

  console.log(
    `[meta-retry] due=${run.due} sent=${run.sent} failed=${run.failed} dead=${run.dead} skipped=${run.skipped}` +
      (dryRun
        ? ` dryRun wouldRetry=${run.wouldRetry}`
        : ` purgedClaims=${run.purgedClaims ?? "n/a"} hintsPurged=${hintsPurged ?? "failed"}`),
  );
  return NextResponse.json({ ok: true, dryRun, ...run, hintsPurged });
}
