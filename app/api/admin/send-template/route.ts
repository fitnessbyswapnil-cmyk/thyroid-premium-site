/**
 * POST /api/admin/send-template — send one approved template to one person,
 * from the business API number.
 *
 * WHY THIS EXISTS
 * The dashboard's "WA · Nudge" buttons open wa.me links, which send from
 * whichever WhatsApp is installed on the phone — a personal number, not the
 * business one customers see on every automated message. Sending from the API
 * number instead requires either an open 24-hour window (she must message
 * first) or an approved template. This route is the template path, for the
 * common case of a lead who has never written to us.
 *
 * Body: { phone, template, params?: string[], language? }
 *   phone     any Indian format — normalised to E.164 by the sender
 *   params    ordered values for the template's {{1}}, {{2}}, … slots
 *
 * Sends are mirrored into the admin inbox by sendWhatsAppTemplate, so a
 * message sent this way appears in her thread rather than vanishing.
 *
 * STOP (lib/wa-optout): a woman who replied STOP is refused every template
 * that is not on the approved-Utility list (followup_day1/3/7 and any draft
 * included), with 409 opted_out. A Utility template still goes on his click,
 * and the answer says optedOut: true so the screen can show it.
 *
 * THE 24-HOUR HOLD (lib/wa-cap, WA-10): a template that is not on the
 * approved-Utility list is refused with 409 capped_24h while Meta's per-user
 * limit (#131049) blocked a marketing message to her in the last 24 hours. A
 * Utility template is never held. One D1 read, for a marketing template only.
 *
 * ONCE PER BOOKING (confirm_reminder_v1): with `bookingUid` in the body the
 * reminder is claimed in D1 under the same claim the poll's job uses
 * (lib/jobs/confirm-reminder), so his tap and the automatic send never both
 * go: a second one is refused with 409 already_sent. A send Meta refused
 * frees the claim for a retry; a timeout keeps it.
 *
 * Auth: x-admin-key.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { sendWhatsAppTemplate, toWhatsAppNumber } from "@/lib/whatsapp";
import { isOptedOut, isMarketingTemplate } from "@/lib/wa-optout";
import { CAP_HOLD_ERROR, CAP_HOLD_HINT, isCappedNow } from "@/lib/wa-cap";
import { claimKind, releaseKind } from "@/lib/precall-story";
import { sendDidNotGo } from "@/lib/show-up";
import { CONFIRM_REMINDER_KIND, CONFIRM_REMINDER_TEMPLATE } from "@/lib/jobs/confirm-reminder";
import { getLedgerDb } from "@/lib/ledger";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: { phone?: string; template?: string; params?: string[]; language?: string; bookingUid?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const phone = toWhatsAppNumber(String(body.phone ?? ""));
  if (phone.length < 12) {
    return NextResponse.json({ error: "bad_phone", hint: "10-digit Indian number or +91…" }, { status: 400 });
  }

  const template = String(body.template ?? "").trim();
  if (!/^[a-z0-9_]{3,60}$/.test(template)) {
    return NextResponse.json({ error: "bad_template" }, { status: 400 });
  }

  // Template params are substituted into the approved body; anything longer
  // than a short value is a mistake worth catching before Meta rejects it.
  const params = Array.isArray(body.params)
    ? body.params.slice(0, 10).map((v) => String(v ?? "").slice(0, 200))
    : [];

  const language =
    typeof body.language === "string" && /^[a-z]{2}(_[A-Z]{2})?$/.test(body.language)
      ? body.language
      : undefined;

  const optedOut = await isOptedOut(phone);
  if (optedOut !== false && isMarketingTemplate(template)) {
    return NextResponse.json(
      optedOut
        ? { error: "opted_out", hint: "She replied STOP. Only a Utility template (booking confirmation, call reminder) can go to her.", template, phone: `***${phone.slice(-4)}` }
        : { error: "opt_out_list_unreadable", hint: "The STOP list could not be read, so this marketing template was not sent. Try again in a minute.", template },
      { status: optedOut ? 409 : 503 },
    );
  }

  if (isMarketingTemplate(template) && (await isCappedNow(phone))) {
    return NextResponse.json(
      { error: CAP_HOLD_ERROR, hint: CAP_HOLD_HINT, template, phone: `***${phone.slice(-4)}` },
      { status: 409 },
    );
  }

  const bookingUid = String(body.bookingUid ?? "").trim().slice(0, 100);
  const claimDb = template === CONFIRM_REMINDER_TEMPLATE && bookingUid ? await getLedgerDb() : null;
  if (claimDb && (await claimKind(claimDb, bookingUid, CONFIRM_REMINDER_KIND, Date.now())) === "duplicate") {
    return NextResponse.json({ error: "already_sent", hint: "The reminder already went for this booking." }, { status: 409 });
  }

  const result = await sendWhatsAppTemplate(phone, template, params, language);

  if (!result.sent) {
    // Freed only when Meta answered no or nothing was tried; a timeout may
    // still have reached her, so the claim stays (as in the poll's job).
    if (claimDb && sendDidNotGo(result)) await releaseKind(claimDb, bookingUid, CONFIRM_REMINDER_KIND);
    return NextResponse.json(
      { error: result.error || result.skipped || "send_failed", template, phone: `***${phone.slice(-4)}` },
      { status: 502 },
    );
  }

  console.log(`[send-template] ${template} → ***${phone.slice(-4)} id=${result.messageId ?? "(none)"}`);
  return NextResponse.json({
    ok: true,
    template,
    phone: `***${phone.slice(-4)}`,
    messageId: result.messageId,
    ...(optedOut ? { optedOut: true } : {}),
  });
}
