/**
 * /api/admin/thyrowell-invite — the desk's "Send ThyroWell invite".
 *
 *   GET                              { mode, ready }: may the button show, and is it set up
 *   GET  ?leadId=                    the same, and her latest invite
 *   POST { find: { phone } }         her row, for the form: { row, leadId, last4, email, invite }
 *   POST { row, leadId, last4, email }   queue her invite for 15 minutes from now
 *   DELETE { id }                    cancel it, only while it is pending
 *
 * The rules are lib/thyrowell-invite.ts, where they are tested. This file only
 * hands them the request, the sheet and the store.
 *
 * SHUT BY DEFAULT. With THYROWELL_INVITE unset or "off" every method answers
 * 404. With the address or the secret unset, nothing is queued (503
 * not_configured). Queueing sends nothing: the send is the 15-minute job,
 * /api/cron/thyrowell-invites.
 *
 * Her number travels in the POST body, never in the address. Nothing here
 * reaches Meta or WhatsApp. Auth: x-admin-key.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, getSheetsClient } from "../_lib";
import { getLedgerDb } from "@/lib/ledger";
import { cancelInvite, findForInvite, inviteMode, inviteStatus, provisionConfig, requestInvite, type Reply } from "@/lib/thyrowell-invite";
import { findInviteRow, readInviteRows } from "@/lib/thyrowell-invite-sheet";

export const dynamic = "force-dynamic";

const answer = (r: Reply) => NextResponse.json(r.body, { status: r.http, headers: { "cache-control": "no-store" } });
const refused = () => NextResponse.json({ error: "unauthorized" }, { status: 401 });

async function readRows(rows: number[]) {
  const { sheets, sheetId } = await getSheetsClient();
  return readInviteRows(sheets, sheetId, rows);
}

async function findRow(phone10: string) {
  const { sheets, sheetId } = await getSheetsClient();
  return findInviteRow(sheets, sheetId, phone10);
}

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return refused();
  return answer(await inviteStatus(req.nextUrl.searchParams.get("leadId"), { mode: inviteMode(), config: provisionConfig(), db: getLedgerDb }));
}

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return refused();
  let body: { find?: { phone?: unknown }; row?: unknown; leadId?: unknown; last4?: unknown; email?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  const mode = inviteMode();
  const config = provisionConfig();
  if (body && typeof body === "object" && body.find) {
    return answer(await findForInvite(body.find.phone, { mode, config, db: getLedgerDb, findRow }));
  }
  return answer(await requestInvite(body ?? {}, { mode, config, db: getLedgerDb, readRows, now: Date.now() }));
}

export async function DELETE(req: NextRequest) {
  if (!checkAdminKey(req)) return refused();
  let body: { id?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  return answer(await cancelInvite(body?.id, { mode: inviteMode(), db: getLedgerDb, now: Date.now() }));
}
