/**
 * GET /api/cron/thyrowell-invites
 *
 * Sends the ThyroWell invites whose 15 minutes are up (lib/thyrowell-invite
 * runInvites). The worker cron runs it every 15 minutes, straight after
 * /api/cron/meta-retry on the same trigger: "*\/15 * * * *" in wrangler.jsonc,
 * routed by CRON_ROUTES in custom-worker.js. It shares a trigger because the
 * account has no spare one.
 *
 * WHAT ONE RUN DOES
 * At most 5 invites. Each one's sheet row is read again and must still hold
 * her lead id; then one signed call to the address in THYROWELL_PROVISION_URL,
 * with a 10-second limit. Five named keys cross: email, name, phone, the word
 * "site" and her lead id. Nothing about her health. A run with nothing due is
 * one D1 read: no sheet read and no outside call.
 *
 * WHEN IT DOES NOTHING
 *   - THYROWELL_INVITE unset or "off": 200, skipped "off";
 *   - the address or the secret unset: 200, skipped "not_configured";
 *   - no LEDGER binding on this host: 200, skipped "no_ledger".
 *
 * AUTHORIZATION — one of (same as /api/cron/meta-retry):
 *   Authorization: Bearer <CRON_SECRET>   (the worker cron)
 *   x-admin-key: <admin key>              (by hand)
 *
 * The log line is counts, and per invite its id and status. Never an email, a
 * name, a number or ThyroWell's answer. Nothing here reaches Meta or WhatsApp.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, getSheetsClient } from "../../admin/_lib";
import { getLedgerDb } from "@/lib/ledger";
import { inviteMode, provisionConfig, runInvites } from "@/lib/thyrowell-invite";
import { readInviteRows } from "@/lib/thyrowell-invite-sheet";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") || "";
  const isCron = !!cronSecret && auth === `Bearer ${cronSecret}`;
  if (!isCron && !checkAdminKey(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const run = await runInvites({
    mode: inviteMode(),
    config: provisionConfig(),
    db: getLedgerDb,
    readRows: async (rows) => {
      const { sheets, sheetId } = await getSheetsClient();
      return readInviteRows(sheets, sheetId, rows);
    },
    fetch: (url, init) => fetch(url, init),
    now: Date.now,
  });

  if (!run.ran) {
    // "off" is the normal state until the owner switches it on: no log line every 15 minutes.
    if (run.why !== "off") console.log(`[thyrowell-invites] skipped=${run.why}`);
    return NextResponse.json({ ok: true, skipped: run.why });
  }
  if (run.due) {
    console.log(`[thyrowell-invites] due=${run.due} created=${run.created} exists=${run.exists} failed=${run.failed} retry=${run.retry} skipped=${run.skipped}`);
  }
  return NextResponse.json({ ok: true, ...run });
}
