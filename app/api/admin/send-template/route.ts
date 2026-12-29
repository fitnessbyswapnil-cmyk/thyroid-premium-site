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
 * ONCE PER BOOKING (confirm_reminder_v1, noshow_rebook_v1): with `bookingUid`
 * in the body the message is claimed in D1 under the same claim the poll uses
 * (lib/jobs/confirm-reminder, lib/show-up), so his tap and the automatic send
 * never both go: a second one is refused with 409 already_sent. A send Meta
 * refused frees the claim for a retry; a timeout keeps it. noshow_rebook_v1
 * is not sent (503) when its claim could not be written; a claim that was
 * stored after all is taken back, and only his own.
 *
 * HER BOOKING LINK (noshow_rebook_v1): the button ends in her lead id, read
 * here from the Leads tab by her number. With no lead id nothing is sent: 409
 * no_booking_link. Its language is found as the poll finds it. The same for
 * call_nudge_day1_v1, call_nudge_day3_v1, call_fee_received_v1 and
 * booking_cancelled_v3, whose lead id must also have the shape of one (isLeadIdShape).
 *
 * RETIRED: the four free_booking_nudge names are refused with 409 retired_template and the name that replaced them.
 *
 * 409 messages_off: she is on his do-not-message list (lib/messages-off, asked by
 * the sender), so nothing went and the claim is freed.
 *
 * Auth: x-admin-key.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, getSheetsClient } from "../_lib";
import { BOOKING_CANCELLED_V3_TEMPLATE, sendTryingLanguages, sendWhatsAppTemplate, toWhatsAppNumber } from "@/lib/whatsapp";
import { isOptedOut, isMarketingTemplate } from "@/lib/wa-optout";
import { CAP_HOLD_ERROR, CAP_HOLD_HINT, isCappedNow } from "@/lib/wa-cap";
import { claimKind, releaseKind } from "@/lib/precall-story";
import { NOSHOW_REBOOK_KIND, NOSHOW_REBOOK_TEMPLATE, sendDidNotGo } from "@/lib/show-up";
import { CALL_FEE_RECEIVED_TEMPLATE } from "@/lib/jobs/call-fee";
import { CONFIRM_REMINDER_KIND, CONFIRM_REMINDER_TEMPLATE } from "@/lib/jobs/confirm-reminder";
import { getLedgerDb } from "@/lib/ledger";
import { MESSAGES_OFF, MESSAGES_OFF_HINT } from "@/lib/messages-off";
import { leadIdByPhone } from "@/lib/waiting-nudge";
import { isLeadIdShape } from "@/lib/lead-lookup";

export const dynamic = "force-dynamic";

/** The templates that go once per booking: the claim each one takes, and what is said when it already went. */
const ONCE_PER_BOOKING = new Map([
  [CONFIRM_REMINDER_TEMPLATE, { kind: CONFIRM_REMINDER_KIND, went: "The reminder already went for this booking." }],
  [NOSHOW_REBOOK_TEMPLATE, { kind: NOSHOW_REBOOK_KIND, went: "The message to pick a new time already went for this booking." }],
]);

/** Names that are never sent again, each with the one that replaced it. */
const RETIRED = new Map([
  ["free_booking_nudge_v1", "call_nudge_day1_v1"],
  ["free_booking_nudge_v2", "call_nudge_day1_v1"],
  ["free_booking_nudge_day3_v1", "call_nudge_day3_v1"],
  ["free_booking_nudge_day3_v2", "call_nudge_day3_v1"],
]);

/** Besides noshow_rebook_v1, the templates whose URL button ends in her lead id. */
const LEAD_ID_BUTTON: ReadonlySet<string> = new Set([...RETIRED.values(), CALL_FEE_RECEIVED_TEMPLATE, BOOKING_CANCELLED_V3_TEMPLATE]);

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
  const replacedBy = RETIRED.get(template);
  if (replacedBy) {
    return NextResponse.json(
      { error: "retired_template", hint: `This reminder is retired. Use ${replacedBy} once Meta has approved it.` },
      { status: 409 },
    );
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
  const rebook = template === NOSHOW_REBOOK_TEMPLATE;
  if (rebook && !bookingUid) {
    return NextResponse.json({ error: "need_booking", hint: "The booking she missed was not named, so nothing was sent." }, { status: 400 });
  }

  let leadId = "";
  if (rebook || LEAD_ID_BUTTON.has(template)) {
    try {
      leadId = await leadIdByPhone(getSheetsClient, phone);
    } catch (err) {
      console.error("[send-template] lead id not read:", err instanceof Error ? err.message : String(err));
      return NextResponse.json(
        { error: "sheet_read_failed", hint: "Her booking link could not be read from the Google Sheet just now, so nothing was sent. Try again in a minute." },
        { status: 503 },
      );
    }
    if (!leadId) {
      return NextResponse.json(
        { error: "no_booking_link", hint: "Her number is not in the Leads sheet with a lead ID, so the booking button would not work. Nothing was sent. Write to her yourself." },
        { status: 409 },
      );
    }
    if (!rebook && !isLeadIdShape(leadId)) {
      return NextResponse.json(
        { error: "no_booking_link", hint: "Her lead ID in the Leads sheet is not a valid one, so the booking button would not work. Nothing was sent. Write to her yourself." },
        { status: 409 },
      );
    }
  }

  const once = bookingUid ? ONCE_PER_BOOKING.get(template) : undefined;
  const claimDb = once ? await getLedgerDb() : null;
  const claimedAt = Date.now();
  const claim = once ? await claimKind(claimDb, bookingUid, once.kind, claimedAt) : null;
  if (once && claim === "duplicate") {
    return NextResponse.json({ error: "already_sent", hint: once.went }, { status: 409 });
  }
  if (once && rebook && claim === "unclaimed") {
    await releaseKind(claimDb, bookingUid, once.kind, claimedAt);
    return NextResponse.json(
      { error: "claim_failed", hint: "It could not be checked whether this already went to her, so nothing was sent. Try again in a minute." },
      { status: 503 },
    );
  }

  const result = leadId
    ? await sendTryingLanguages((lang) => sendWhatsAppTemplate(phone, template, params, lang, leadId))
    : await sendWhatsAppTemplate(phone, template, params, language);

  if (!result.sent) {
    // Freed only when Meta answered no or nothing was tried; a timeout or a
    // server error may still have reached her, so the claim stays (as in the poll's job).
    if (once && sendDidNotGo(result)) await releaseKind(claimDb, bookingUid, once.kind, claimedAt);
    if (result.skipped === MESSAGES_OFF) {
      return NextResponse.json(
        { error: MESSAGES_OFF, hint: MESSAGES_OFF_HINT, template, phone: `***${phone.slice(-4)}` },
        { status: 409 },
      );
    }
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
