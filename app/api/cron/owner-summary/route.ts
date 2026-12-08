/**
 * GET /api/cron/owner-summary
 *
 * The one message a night to the coach's OWN WhatsApp number (the env var
 * OWNER_ALERT_PHONE): five counts from the day and a button to Today. The
 * rules are lib/owner-summary; this file only binds the real readers.
 *
 * WHEN IT RUNS. It rides on the hourly trigger ("7 * * * *" in wrangler.jsonc,
 * after /api/cron/ads-refresh in CRON_ROUTES, custom-worker.js): no trigger of
 * its own. Twenty-three hours a day it answers { skipped: "not_time" } before
 * reading anything. In hour 21 India time (the run at 16:07 UTC, 21:37 IST)
 * it sends once, and only while the switch "Nightly summary" on the admin
 * screen is on. The switch starts off.
 *
 *   200 { skipped: "not_time" | "no_phone" | "mode_off" | "already_sent" |
 *                  "no_ledger" | "build_failed" | "send_failed" }
 *   200 { sent: true, numbers }
 *   200 { dryRun: true, numbers, metaLine }     ?dryRun=1: sends nothing,
 *                                               claims nothing, any hour
 *
 * WHAT IT READS when it does run: the same dataset Today computes from
 * (lib/metrics-source: Leads, Calls and Messages sheets, Cal.com bookings),
 * and two D1 reads (WhatsApp statuses, Meta send counts). Counts only leave
 * this route: no name, number, answer or score.
 *
 * AUTHORIZATION — one of (same as the other cron routes):
 *   Authorization: Bearer <CRON_SECRET>   (the worker cron)
 *   x-admin-key: <admin key>              (by hand, e.g. ?dryRun=1)
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../../admin/_lib";
import { getLedgerDb } from "@/lib/ledger";
import { loadMetricsDataset } from "@/lib/metrics-source";
import { healthLines, metaSendHealth, HEALTH_WINDOW_MS } from "@/lib/meta-health";
import { ownerAlertPhone } from "@/lib/owner-alert";
import { istMidnightMs, runOwnerSummary, summaryNumbers, SUMMARY_CLAIM_UID } from "@/lib/owner-summary";
import { claimKind, releaseKind } from "@/lib/precall-story";
import { readModes } from "@/lib/send-modes";
import { readStatuses } from "@/lib/wa-status";
import { sendWhatsAppTemplate } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") || "";
  const isCron = !!cronSecret && auth === `Bearer ${cronSecret}`;
  if (!isCron && !checkAdminKey(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const q = req.nextUrl.searchParams;
  const dryRun = q.get("dryRun") === "1" || q.get("dryRun") === "true";

  // Asked for once, and only by a step that needs it: an hour that is not
  // 21 IST returns before any of this runs.
  let dbRead: ReturnType<typeof getLedgerDb> | null = null;
  const db = () => (dbRead ??= getLedgerDb());
  // The Meta send counts as one sentence (lib/meta-health), for the dry run
  // and the log. Counts only.
  let metaLine = "";

  const result = await runOwnerSummary(
    { dryRun },
    {
      ownerPhone: () => ownerAlertPhone(),
      modes: async () => readModes(await db()),
      claim: async (dayKey, now) => claimKind(await db(), SUMMARY_CLAIM_UID, dayKey, now),
      release: async (dayKey) => releaseKind(await db(), SUMMARY_CLAIM_UID, dayKey),
      build: async (now) => {
        const ledger = await db();
        const [loaded, statuses, meta] = await Promise.all([
          loadMetricsDataset(),
          readStatuses(istMidnightMs(now)),
          metaSendHealth(ledger, now),
        ]);
        metaLine = healthLines({
          generatedAt: new Date(now).toISOString(),
          windowHours: HEALTH_WINDOW_MS / 3_600_000,
          meta,
          schedule: null,
        })[0];
        if (statuses === null || meta === null) {
          console.warn(
            `[owner-summary] failures counted from what could be read: whatsapp=${statuses === null ? "unread" : "ok"} meta=${meta === null ? "unread" : "ok"}`,
          );
        }
        return summaryNumbers(
          {
            data: loaded.data,
            waFailed: statuses ? statuses.filter((s) => s.status === "failed").length : null,
            metaDead: meta ? meta.dead : null,
            // The "Confirm this sale" card (its own change) will supply this count.
            paymentsToConfirm: 0,
          },
          now,
        );
      },
      send: (to, template, params) => sendWhatsAppTemplate(to, template, params, undefined, undefined, false),
    },
  );

  if ("skipped" in result) {
    if (result.skipped !== "not_time") console.log(`[owner-summary] skipped: ${result.skipped}`);
    return NextResponse.json(result);
  }
  console.log(`[owner-summary] ${"dryRun" in result ? "dry run" : "sent"} ${JSON.stringify(result.numbers)} ${metaLine}`);
  return NextResponse.json({ ...result, metaLine }, { headers: { "cache-control": "no-store" } });
}
