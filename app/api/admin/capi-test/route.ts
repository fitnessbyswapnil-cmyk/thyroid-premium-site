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
 * channel, hashed event id), for a dummy number. That is the Test Events
 * check the owner runs before the webhook's ReportReceived change ships: if
 * Meta rejects the action_source, the reply here says so.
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
    const e = reportReceivedSend("9000000000", "document", Date.now());
    const eventId = `capitest_${e.eventId}`;
    const result = await sendCAPIEvent("ReportReceived", {
      eventId,
      userData: e.userData,
      customData: e.customData,
      actionSource: e.actionSource,
      messagingChannel: e.messagingChannel,
      testCode: code,
    });
    return NextResponse.json(
      { eventName: "ReportReceived", eventId, actionSource: e.actionSource, testCode: code, ...result },
      { status: result.success ? 200 : 502 },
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
    { status: result.success ? 200 : 502 },
  );
}
