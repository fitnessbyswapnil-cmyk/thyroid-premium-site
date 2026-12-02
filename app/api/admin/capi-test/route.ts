/**
 * GET /api/admin/capi-test?code=TEST12345
 *
 * Sends ONE event to Meta's Conversions API carrying a Test Events code, so it
 * shows up only in Events Manager → Test Events and never counts toward ads or
 * reporting. It proves this host can reach Meta with the live pixel id and
 * token — the check that matters after moving hosts — without waiting for a
 * real lead or payment.
 *
 * Refuses any code not shaped like TEST<digits>: without a test code the same
 * call would be a real, counted conversion. Admin-key protected.
 *
 * &event=report sends a ReportReceived built EXACTLY as the WhatsApp webhook
 * builds it (lib/wa-webhook reportReceivedSend: action_source, messaging
 * channel, hashed event id), for a dummy number. It exists only once the
 * webhook change is deployed, so it CONFIRMS the change after deploy; the
 * check before merging is a manual send from Events Manager → Test events.
 * If Meta rejects the action_source, the reply here says so.
 *
 * Its id starts with the send time, so every call is a fresh event. The
 * ReportReceived id alone is the same all day for the dummy number, and the
 * ledger answers a repeat test send of an id that already landed with
 * `duplicate: true` and sends nothing, so a second check the same day
 * (even with a new TEST code) would never reach Test Events.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { buildUserData, getClientIp, sendCAPIEvent } from "@/lib/server-tracking";
import { reportReceivedSend } from "@/lib/wa-webhook";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const code = (req.nextUrl.searchParams.get("code") ?? "").trim().toUpperCase();
  if (!/^TEST\d{3,}$/.test(code)) {
    return NextResponse.json({ error: "code must look like TEST12345" }, { status: 400 });
  }

  if (req.nextUrl.searchParams.get("event") === "report") {
    // A dummy number nobody owns: Test Events only, never counted.
    const now = Date.now();
    const e = reportReceivedSend("9000000000", "document", now);
    const eventId = `capitest_${now}_${e.eventId}`;
    const result = await sendCAPIEvent("ReportReceived", {
      eventId,
      userData: e.userData,
      customData: e.customData,
      actionSource: e.actionSource,
      messagingChannel: e.messagingChannel,
      testCode: code,
    });
    return NextResponse.json(
      {
        eventName: "ReportReceived", eventId, actionSource: e.actionSource, testCode: code, ...result,
        ...(result.duplicate ? { hint: "duplicate: this id already reached Meta, nothing was sent. Call again for a fresh id." } : {}),
        ...(result.inFlight ? { hint: "in_flight: another request is sending this id right now, nothing was sent here. Call again for a fresh id." } : {}),
      },
      { status: result.success ? 200 : result.inFlight ? 409 : 502 },
    );
  }

  const eventId = `capitest_${Date.now()}`;
  const result = await sendCAPIEvent("PageView", {
    eventId,
    sourceUrl: "https://www.swapnilumbarkarfitness.in/decode",
    userData: buildUserData({
      clientIp: getClientIp(req),
      userAgent: req.headers.get("user-agent") ?? "capi-test",
      externalId: eventId,
    }),
    testCode: code,
  });

  return NextResponse.json(
    { eventName: "PageView", eventId, testCode: code, ...result },
    { status: result.success ? 200 : result.inFlight ? 409 : 502 },
  );
}
