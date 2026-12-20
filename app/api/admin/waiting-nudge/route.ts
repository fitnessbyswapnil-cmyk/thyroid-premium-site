/**
 * POST /api/admin/waiting-nudge   { bookingUid, phone? }
 *
 * His "She has not joined" tap on Today, while he waits on a call. It sends
 * her ONE WhatsApp (template call_waiting_v1: her first name, the Google Meet
 * link of this booking, and the buttons "Joining in 5 minutes" and "I need a
 * new time"), and only when every rule in lib/waiting-nudge says yes:
 * the switch waiting_nudge covers her (it starts at only-me), Cal.com shows
 * the booking live, the slot started at most 30 minutes ago, she has not
 * replied STOP and is not on his do-not-message list, the booking has a Meet link, and this booking has not had the
 * message already.
 *
 * With `phone`, the booking's number must be that one (last 10 digits), or
 * nothing is claimed or sent (409 phone_mismatch).
 *
 *   200 { ok: true }                      sent
 *   4xx / 502 { ok: false, reason, hint } not sent, and why, in one plain line
 *   401                                   wrong or missing admin key
 *
 * It reads one booking from Cal.com (one outside call) and never changes one.
 * No Meta event is involved. Her tap on a button is handled by the WhatsApp
 * webhook (lib/waiting-nudge runWaitingReplies).
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { getLedgerDb } from "@/lib/ledger";
import { ownerAlertPhone } from "@/lib/owner-alert";
import { readModes } from "@/lib/send-modes";
import { isOptedOut } from "@/lib/wa-optout";
import { isMessagesOff } from "@/lib/messages-off";
import { readCalBookingByUid, runWaitingNudge, WAITING_REFUSALS } from "@/lib/waiting-nudge";
import { isTemplateConfigError, sendTryingLanguages, sendWhatsAppTemplate } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: { bookingUid?: unknown; phone?: unknown };
  try {
    body = (await req.json()) as { bookingUid?: unknown; phone?: unknown };
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const uid = typeof body?.bookingUid === "string" ? body.bookingUid.trim() : "";

  const r = await runWaitingNudge(uid, {
    ...(body?.phone === undefined ? {} : { phone: String(body.phone) }),
    readModes: () => readModes(),
    readBooking: (bookingUid) => readCalBookingByUid({ apiKey: process.env.CAL_API_KEY, uid: bookingUid }),
    isOptedOut: (phone) => isOptedOut(phone),
    isMessagesOff: (phone) => isMessagesOff(phone),
    db: getLedgerDb,
    send: (to, template, params) => sendTryingLanguages((language) => sendWhatsAppTemplate(to, template, params, language)),
    isConfigError: isTemplateConfigError,
    ownerAlertPhone: () => ownerAlertPhone(),
  });
  if (r.ok) return NextResponse.json({ ok: true });
  const refusal = WAITING_REFUSALS[r.reason];
  return NextResponse.json({ ok: false, reason: r.reason, hint: refusal.hint }, { status: refusal.status });
}
