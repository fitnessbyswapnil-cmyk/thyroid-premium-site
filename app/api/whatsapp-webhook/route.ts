/**
 * app/api/whatsapp-webhook/route.ts
 *
 * Catches inbound WhatsApp messages and delivery outcomes. Without this they
 * are simply lost: Cloud API delivers to a webhook and nowhere else, so a lead
 * who replies to our template is invisible — no app shows it, no inbox exists.
 * That gap is what a BSP charges ~Rs1,500/month to fill.
 *
 * META SETUP (developers.facebook.com → app → WhatsApp → Configuration):
 *   Callback URL:  https://www.swapnilumbarkarfitness.in/api/whatsapp-webhook
 *   Verify token:  the WHATSAPP_VERIFY_TOKEN env var, verbatim
 *   Subscribe to:  messages, template_category_update
 *
 * SIGNATURE (lib/wa-signature): with WHATSAPP_APP_SECRET set (the App Secret
 * of the SAME Meta app that holds this subscription, App settings → Basic),
 * a POST whose X-Hub-Signature-256 does not match the raw body is refused
 * with 401 and nothing is stored or sent to Meta. With it unset every POST is
 * answered 503 and nothing is stored, sent or registered with after(): Meta
 * retries, so the deliveries land once the secret is on the worker (WA-07).
 * WHATSAPP_SIGNATURE_MODE=report makes a mismatch log-only (stored, but never
 * trusted to fire a Meta event or record a STOP), for proving the secret on
 * one real message.
 *
 * DELIVERY CONTRACT: the GET handshake, a POST with a bad signature (401) and
 * a POST while the secret is unset (503) are the only non-200 answers. Every
 * POST that passes the signature gate is acknowledged 200
 * no matter what, because Meta retries failures and can disable a webhook that
 * keeps erroring — losing every future conversation to protect one bad row is
 * a terrible trade. What happens to each item is lib/wa-webhook.
 *
 * TEMPLATE CATEGORY NOTICES (lib/wa-template-moves, WA-10): when Meta moves a
 * template to another category, a trusted delivery stores one settings row
 * and, while the "Owner alerts" switch is on, sends one alert to the owner's
 * own number (OWNER_ALERT_PHONE). In after(). Never a message to a lead.
 *
 * PRE-CALL STORY (lib/precall-story, 7-Dec-2026): when PRECALL_STORY_AUTOSEND
 * is exactly "on" (or "owner": his own test identities only), a woman with an
 * upcoming free call who writes to us gets Kshama's story video once per
 * booking, free-form inside the window her message opened. Unset or any other
 * value: nothing is registered, looked up or sent. It runs in after(), after
 * processWebhook has stored her message and any STOP, so it never delays or
 * fails the 200.
 *
 * RESCHEDULE TAP (WA_TEMPLATES_V3, lib/whatsapp + lib/precall-story): when the
 * switch is "on" (or "owner"), a tap of "I need to reschedule" on
 * booking_confirmed_free_v3 gets one free-form reply with her Cal.com
 * reschedule link, in after(). Unset: nothing is registered.
 *
 * CONFIRM TAP, REPORT QUESTION, REPORT THANKS (WA_TEMPLATES_V3, lib/confirm-
 * reply, 7-Dec-2026): for the women the switch covers, every "Confirm my
 * call" tap gets exactly one reply (the first one asks whether she has a
 * thyroid report, with three buttons, and the pre-call story follows it), a
 * tap on one of those buttons gets one line back, and a report photo or PDF
 * that lib/report-save stored gets "Got it" at most once a day. For them the
 * story never goes on typed text. Women the switch does not cover keep the
 * story path above exactly as it was. Every path shares one Cal.com read per
 * request, and all of it runs in after().
 *
 * BOOKED-PAGE SENTENCE AND PARTNER QUESTION (lib/send-modes confirm_text and
 * partner_ask, both "owner" until he turns them on, 9-Dec-2026): the typed
 * "Confirming I will be there." from /booking-confirmed gets the Confirm
 * reply, and a woman who decides with someone is asked once whether they will
 * join; her tap is noted on her Leads row and answered with one line
 * (lib/confirm-reply, lib/partner-ask). Inside the WA_TEMPLATES_V3 block, in
 * after(), with the two switches read at most once per request.
 *
 * "SHE HAS NOT JOINED" TAPS (lib/waiting-nudge, switch waiting_nudge, "owner"
 * until he turns it on, 9-Dec-2026): a tap of "Joining in 5 minutes" or "I
 * need a new time" on call_waiting_v1 alerts the owner, and the second also
 * gets one line with a link to pick a new time. Trusted deliveries only, in
 * after(), once per tapped message.
 *
 * LAST MESSAGE TIME (lib/inbox-last-in): once at least one message from her is
 * in the Messages tab, the time goes into one settings row, in after(). One D1
 * statement per delivery, and a failure is swallowed.
 *
 * RESULT BUTTONS (lib/whatsapp runResultButtonReplies, switch result_reply,
 * "owner" until he turns it on, 12-Dec-2026): a tap of "Book my call" or "I
 * have a question" on assessment_result_v3 gets one line back. Trusted
 * deliveries only, in after(), never to a number that replied STOP or while
 * the STOP list cannot be read, once per tapped message.
 *
 * PAYMENT LINK (lib/pay-link-reply): a typed message that asks for her payment
 * link gets one reply with her own link. She wrote first, so there is no
 * template and no switch. Trusted deliveries only, in after(), once per
 * message. That reply is the one she gets: the pre-call story and the confirm
 * reply are not given such a message.
 */
import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { appendMessage } from "@/lib/wa-messages";
import { saveReportFromWhatsApp } from "@/lib/report-save";
import { recordStatuses } from "@/lib/wa-status";
import { isOptedOut, recordOptOut } from "@/lib/wa-optout";
import { isMessagesOff } from "@/lib/messages-off";
import { verifyMetaSignature, signatureGate, signatureModeOf } from "@/lib/wa-signature";
import { processWebhook, type WaWebhook } from "@/lib/wa-webhook";
import { getLedgerDb } from "@/lib/ledger";
import { recordLastIn } from "@/lib/inbox-last-in";
import { recordTemplateMove } from "@/lib/wa-template-moves";
import {
  DECODE_PAGE_URL,
  resultButtonTapsOf,
  runResultButtonReplies,
  sendWhatsAppButtons,
  sendWhatsAppText,
  sendWhatsAppVideo,
  waTemplatesV3Mode,
} from "@/lib/whatsapp";
import { leadIdByPhone, newTimeLink, runWaitingReplies, waitingTapsOf } from "@/lib/waiting-nudge";
import { isPayLinkAskMessage, leadIdOnSheet, payLinkAsksOf, runPayLinkReplies } from "@/lib/pay-link-reply";
import {
  claimKind,
  MAX_PER_REQUEST,
  PRECALL_STORY_ENV,
  precallInboundsOf,
  precallStoryMode,
  readUpcomingCalBookings,
  rescheduleTapsOf,
  runPrecallStory,
  runRescheduleReplies,
  type UpcomingBooking,
} from "@/lib/precall-story";
import {
  confirmTapsOf,
  partnerAnswerTapsOf,
  reportAnswerTapsOf,
  runConfirmReplies,
  runPartnerAnswers,
  runReportAck,
  runReportAnswers,
} from "@/lib/confirm-reply";
import { readModes, type Modes } from "@/lib/send-modes";
import { writePartnerOnCall } from "@/lib/partner-ask";
import { getSheetsClient } from "@/app/api/admin/_lib";
import {
  bookingAlertKey,
  ownerAlertPhone,
  replyAlertCandidatesOf,
  runOwnerAlerts,
  sendOwnerAlert,
} from "@/lib/owner-alert";

export const dynamic = "force-dynamic";

/** Meta's one-time subscription handshake: echo hub.challenge if the token matches. */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const expected = process.env.WHATSAPP_VERIFY_TOKEN;

  if (!expected) {
    console.error("[wa-webhook] WHATSAPP_VERIFY_TOKEN is not set — cannot verify");
    return new NextResponse("not configured", { status: 500 });
  }
  if (mode === "subscribe" && token === expected && challenge) {
    console.log("[wa-webhook] verification handshake OK");
    return new NextResponse(challenge, { status: 200 });
  }
  console.warn("[wa-webhook] verification failed — token mismatch");
  return new NextResponse("forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  // The raw body, read ONCE: the signature is over these exact bytes, and
  // re-serialised JSON would never match it.
  const raw = await req.text();
  const verdict = verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_SECRET);
  const gate = signatureGate(verdict, signatureModeOf(process.env.WHATSAPP_SIGNATURE_MODE));
  if (gate.log) (gate.reject ? console.warn : console.log)(gate.log);
  if (gate.reject) {
    // 503 while the worker has no App Secret (lib/webhook-gate): Meta retries, so nothing is lost once it is set.
    if (gate.status === 503) return NextResponse.json({ ok: false, error: "not configured" }, { status: gate.status });
    return NextResponse.json({ ok: false, error: "bad signature" }, { status: 401 });
  }

  let body: WaWebhook;
  try {
    body = JSON.parse(raw) as WaWebhook;
  } catch {
    return NextResponse.json({ ok: true, skipped: "invalid json" });
  }

  // Cal.com's upcoming bookings, read at most once per request and only when
  // one of the after() jobs below actually asks.
  let upcoming: Promise<UpcomingBooking[] | null> | null = null;
  const readUpcoming = () => (upcoming ??= readUpcomingCalBookings({ apiKey: process.env.CAL_API_KEY }));

  // The switches confirm_text and partner_ask (lib/send-modes): one D1 read
  // per request at most, made inside an after() job below and only when that
  // job needs it. readModes never throws; unreadable reads as off.
  let modesRead: Promise<Modes> | null = null;
  const sendModes = () => (modesRead ??= readModes());

  // Her saved report gets "Got it" (lib/confirm-reply), only while the
  // WA_TEMPLATES_V3 switch is not off: otherwise nothing is even passed. It
  // runs inside processWebhook's own after() for the Drive save.
  const reportAckMode = waTemplatesV3Mode();
  const reportAckCtx = {
    mode: reportAckMode,
    storyMode: precallStoryMode(process.env[PRECALL_STORY_ENV]),
    trusted: gate.trusted,
  };
  const reportAckDeps = {
    readBookings: readUpcoming,
    isOptedOut: (phone: string) => isOptedOut(phone),
    isMessagesOff: (phone: string) => isMessagesOff(phone),
    db: getLedgerDb,
    sendText: sendWhatsAppText,
    sendVideo: sendWhatsAppVideo,
    appendMessage,
  };

  try {
    const r = await processWebhook(
      body,
      {
        appendMessage,
        recordStatuses: (items) => recordStatuses(items),
        recordOptOut: (phone) => recordOptOut(phone),
        saveReport: (input) => saveReportFromWhatsApp({ ...input, requireLead: true }),
        onTemplateCategory: (u) => recordTemplateMove(u),
        ...(reportAckMode !== "off"
          ? { afterReportSaved: (saved) => runReportAck(saved, reportAckCtx, reportAckDeps) }
          : {}),
        after,
      },
      { trusted: gate.trusted },
    );
    if (r.appendFailed.length) {
      console.error(`[wa-webhook] ${r.appendFailed.length} of ${r.inbound} inbound message(s) not stored: ${r.appendFailed.join(", ")}`);
    }
    // The desk reads the Messages tab again when this time moves: once per
    // delivery, and only after the tab has her message.
    if (r.stored > 0) {
      const savedAt = Date.now();
      after(() => recordLastIn(savedAt));
    }
  } catch (err) {
    // processWebhook catches per item; this is the last net. Logged loudly but
    // still acknowledged, so Meta does not retry-storm or disable the webhook.
    console.error("[wa-webhook] processing threw:", err instanceof Error ? err.message : String(err));
  }

  // The WA_TEMPLATES_V3 switch: the women it covers get the confirm-tap flow
  // below, and the story path leaves them to it.
  const v3Mode = waTemplatesV3Mode(process.env.WA_TEMPLATES_V3);

  // Pre-call client story. OFF unless the switch says "on" or "owner": then,
  // and only then, the work is registered with after() (lib/precall-story).
  const storyMode = precallStoryMode(process.env.PRECALL_STORY_AUTOSEND);
  if (storyMode !== "off") {
    try {
      const inbounds = precallInboundsOf(body).filter((i) => !isPayLinkAskMessage(i.message));
      if (inbounds.length) {
        after(async () => {
          try {
            await runPrecallStory(inbounds, { mode: storyMode, trusted: gate.trusted, v3Mode }, {
              readBookings: readUpcoming,
              isOptedOut: (phone) => isOptedOut(phone),
              isMessagesOff: (phone) => isMessagesOff(phone),
              db: getLedgerDb,
              sendVideo: sendWhatsAppVideo,
              sendText: sendWhatsAppText,
              appendMessage,
            });
          } catch (err) {
            console.error("[precall-story] threw (swallowed):", err instanceof Error ? err.message : String(err));
          }
        });
      }
    } catch (err) {
      console.error("[precall-story] not scheduled:", err instanceof Error ? err.message : String(err));
    }
  }

  // Quick-reply taps (WA_TEMPLATES_V3). OFF unless the switch says "on" or
  // "owner": then, and only then, registered with after().
  if (v3Mode !== "off") {
    try {
      const taps = rescheduleTapsOf(body);
      if (taps.length) {
        after(async () => {
          try {
            await runRescheduleReplies(taps, { mode: v3Mode, trusted: gate.trusted }, {
              readBookings: readUpcoming,
              isOptedOut: (phone) => isOptedOut(phone),
              isMessagesOff: (phone) => isMessagesOff(phone),
              db: getLedgerDb,
              sendText: sendWhatsAppText,
              appendMessage,
              // To the owner's own number, behind its switch (lib/owner-alert).
              onAsked: (tap, booking) =>
                sendOwnerAlert(
                  "reschedule_asked",
                  { name: booking?.name, email: booking?.email, phone: tap.phone },
                  { dedupeKey: bookingAlertKey(String(tap.message?.id ?? ""), "reschedule_asked") },
                ),
            });
          } catch (err) {
            console.error("[reschedule-reply] threw (swallowed):", err instanceof Error ? err.message : String(err));
          }
        });
      }
    } catch (err) {
      console.error("[reschedule-reply] not scheduled:", err instanceof Error ? err.message : String(err));
    }

    // "Confirm my call": one reply per tap, the story after the first. The
    // booked page's typed sentence counts too, while confirm_text covers her.
    try {
      const confirms = confirmTapsOf(body).filter((t) => !isPayLinkAskMessage(t.message));
      if (confirms.length) {
        after(async () => {
          try {
            await runConfirmReplies(confirms, { mode: v3Mode, storyMode, trusted: gate.trusted, modes: sendModes }, {
              readBookings: readUpcoming,
              isOptedOut: (phone) => isOptedOut(phone),
              isMessagesOff: (phone) => isMessagesOff(phone),
              db: getLedgerDb,
              sendText: sendWhatsAppText,
              sendButtons: sendWhatsAppButtons,
              sendVideo: sendWhatsAppVideo,
              bookLink: async (phone) => newTimeLink(await leadIdByPhone(getSheetsClient, phone), DECODE_PAGE_URL),
              appendMessage,
            });
          } catch (err) {
            console.error("[confirm-reply] threw (swallowed):", err instanceof Error ? err.message : String(err));
          }
        });
      }
    } catch (err) {
      console.error("[confirm-reply] not scheduled:", err instanceof Error ? err.message : String(err));
    }

    // Her answer to the report question (interactive button reply).
    try {
      const answers = reportAnswerTapsOf(body);
      if (answers.length) {
        after(async () => {
          try {
            await runReportAnswers(answers, { mode: v3Mode, trusted: gate.trusted }, {
              readBookings: readUpcoming,
              isOptedOut: (phone) => isOptedOut(phone),
              isMessagesOff: (phone) => isMessagesOff(phone),
              db: getLedgerDb,
              sendText: sendWhatsAppText,
              appendMessage,
            });
          } catch (err) {
            console.error("[report-answer] threw (swallowed):", err instanceof Error ? err.message : String(err));
          }
        });
      }
    } catch (err) {
      console.error("[report-answer] not scheduled:", err instanceof Error ? err.message : String(err));
    }

    // Her answer to the partner question (interactive button reply), behind
    // the switch partner_ask: noted on her Leads row, one line back.
    try {
      const partnerAnswers = partnerAnswerTapsOf(body);
      if (partnerAnswers.length) {
        after(async () => {
          try {
            await runPartnerAnswers(partnerAnswers, { mode: v3Mode, trusted: gate.trusted, modes: sendModes }, {
              readBookings: readUpcoming,
              isOptedOut: (phone) => isOptedOut(phone),
              isMessagesOff: (phone) => isMessagesOff(phone),
              db: getLedgerDb,
              sendText: sendWhatsAppText,
              appendMessage,
              writePartnerOnCall: (phone, answer) => writePartnerOnCall(getSheetsClient, phone, answer),
            });
          } catch (err) {
            console.error("[partner-answer] threw (swallowed):", err instanceof Error ? err.message : String(err));
          }
        });
      }
    } catch (err) {
      console.error("[partner-answer] not scheduled:", err instanceof Error ? err.message : String(err));
    }
  }

  // Her tap on the "She has not joined" message (lib/waiting-nudge), behind
  // the switch waiting_nudge, which is read inside the job: "Joining in 5
  // minutes" alerts the owner, "I need a new time" also gets one line with a
  // link. Registered only for a trusted delivery that carries such a tap.
  try {
    const waitingTaps = gate.trusted ? waitingTapsOf(body) : [];
    if (waitingTaps.length) {
      after(async () => {
        try {
          await runWaitingReplies(waitingTaps, { trusted: gate.trusted }, {
            readModes: sendModes,
            db: getLedgerDb,
            isOptedOut: (phone) => isOptedOut(phone),
            isMessagesOff: (phone) => isMessagesOff(phone),
            leadIdFor: (phone) => leadIdByPhone(getSheetsClient, phone),
            fallbackLink: DECODE_PAGE_URL,
            sendText: sendWhatsAppText,
            appendMessage,
            // To the owner's own number, behind its switch (lib/owner-alert).
            alertOwner: (reason, tap) =>
              sendOwnerAlert(reason, { name: tap.name, phone: tap.phone }, { dedupeKey: bookingAlertKey(tap.messageId, reason) }),
          });
        } catch (err) {
          console.error("[waiting-reply] threw (swallowed):", err instanceof Error ? err.message : String(err));
        }
      });
    }
  } catch (err) {
    console.error("[waiting-reply] not scheduled:", err instanceof Error ? err.message : String(err));
  }

  // Her tap on "Book my call" or "I have a question" under her quiz result
  // (assessment_result_v3), behind the switch result_reply, which is read
  // inside the job: one line back, once per tapped message. Registered only
  // for a trusted delivery that carries such a tap.
  try {
    const resultTaps = gate.trusted ? resultButtonTapsOf(body).slice(0, MAX_PER_REQUEST) : [];
    if (resultTaps.length) {
      after(async () => {
        try {
          await runResultButtonReplies(resultTaps, { trusted: gate.trusted }, {
            readModes: sendModes,
            isOptedOut: (phone) => isOptedOut(phone),
            isMessagesOff: (phone) => isMessagesOff(phone),
            claim: async (uid, kind, at) => claimKind(await getLedgerDb(), uid, kind, at),
            bookLink: async (phone) => newTimeLink(await leadIdByPhone(getSheetsClient, phone), DECODE_PAGE_URL),
            sendText: sendWhatsAppText,
            appendMessage,
          });
        } catch (err) {
          console.error("[result-reply] threw (swallowed):", err instanceof Error ? err.message : String(err));
        }
      });
    }
  } catch (err) {
    console.error("[result-reply] not scheduled:", err instanceof Error ? err.message : String(err));
  }

  // Her typed ask for her payment link (lib/pay-link-reply): one reply with
  // her own link, once per message. Registered only for a trusted delivery
  // that carries such a message.
  try {
    const payLinkAsks = gate.trusted ? payLinkAsksOf(body) : [];
    if (payLinkAsks.length) {
      after(async () => {
        try {
          await runPayLinkReplies(payLinkAsks, { trusted: gate.trusted }, {
            isOptedOut: (phone) => isOptedOut(phone),
            isMessagesOff: (phone) => isMessagesOff(phone),
            db: getLedgerDb,
            leadExists: (leadId) => leadIdOnSheet(getSheetsClient, leadId),
            leadIdFor: (phone) => leadIdByPhone(getSheetsClient, phone),
            sendText: sendWhatsAppText,
            appendMessage,
          });
        } catch (err) {
          console.error("[pay-link-reply] threw (swallowed):", err instanceof Error ? err.message : String(err));
        }
      });
    }
  } catch (err) {
    console.error("[pay-link-reply] not scheduled:", err instanceof Error ? err.message : String(err));
  }

  // A booked lead wrote: tell the owner on his own number (lib/owner-alert).
  // Registered only for a trusted delivery that carries a typed or media
  // message, and only while OWNER_ALERT_PHONE is set; the switch (off unless
  // he turned it on) is read inside the job. Never her words: the alert says
  // who, by first name, and nothing else.
  try {
    if (gate.trusted && replyAlertCandidatesOf(body, ownerAlertPhone()).length) {
      after(async () => {
        try {
          await runOwnerAlerts(body, { trusted: gate.trusted }, { readBookings: readUpcoming });
        } catch (err) {
          console.error("[owner-alert] threw (swallowed):", err instanceof Error ? err.message : String(err));
        }
      });
    }
  } catch (err) {
    console.error("[owner-alert] not scheduled:", err instanceof Error ? err.message : String(err));
  }

  return NextResponse.json({ ok: true });
}
