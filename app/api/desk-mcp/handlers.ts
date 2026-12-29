/**
 * app/api/desk-mcp/handlers.ts — calls an existing desk route in-process.
 *
 * Each route is loaded on first use, and its own exported method is run with a
 * request that carries the owner key (_lib ownerDeskRequest), so its key
 * check and every other rule of the route apply as they do for the website's
 * desk. The call happens inside this request, so a route's after() work runs.
 */
import type { NextRequest } from "next/server";
import { ownerDeskRequest } from "../admin/_lib";
import type { RouteReply } from "@/lib/desk-mcp/run";
import type { RouteCall, RouteName } from "@/lib/desk-mcp/types";

type Handler = (req: NextRequest) => Promise<Response>;
type RouteModule = { GET?: Handler; POST?: Handler; DELETE?: Handler };

export const HANDLERS: Record<RouteName, () => Promise<RouteModule>> = {
  "messages": () => import("../admin/messages/route"),
  "send-template": () => import("../admin/send-template/route"),
  "tags": () => import("../admin/tags/route"),
  "media-pass": () => import("../admin/media-pass/route"),
  "save-report": () => import("../admin/save-report/route"),
  "thank-you": () => import("../admin/thank-you/route"),
  "waiting-nudge": () => import("../admin/waiting-nudge/route"),
  "journey-mark": () => import("../admin/journey-mark/route"),
  "call-outcome": () => import("../admin/call-outcome/route"),
  "mark": () => import("../admin/mark/route"),
  "confirm-sale": () => import("../admin/confirm-sale/route"),
  "record-sale": () => import("../admin/record-sale/route"),
  "roadmap/confirm": () => import("../admin/roadmap/confirm/route"),
  "roadmap/sent": () => import("../admin/roadmap/sent/route"),
  "today": () => import("../admin/today/route"),
  "crm": () => import("../admin/crm/route"),
  "crm/timeline": () => import("../admin/crm/timeline/route"),
  "lead": () => import("../admin/lead/route"),
  "call-notes": () => import("../admin/call-notes/route"),
  "client-folder": () => import("../admin/client-folder/route"),
  "precall": () => import("../admin/precall/route"),
  "summary": () => import("../admin/summary/route"),
  "report-markers": () => import("../admin/report-markers/route"),
  "call-fee": () => import("../admin/call-fee/route"),
  "onboarding/prefill": () => import("../admin/onboarding/prefill/route"),
  "onboarding/cashfree": () => import("../admin/onboarding/cashfree/route"),
  "onboarding/pdf": () => import("../admin/onboarding/pdf/route"),
  "onboarding/send": () => import("../admin/onboarding/send/route"),
  "thyrowell-invite": () => import("../admin/thyrowell-invite/route"),
  "automation": () => import("../admin/automation/route"),
  "payment-links": () => import("../admin/payment-links/route"),
  "numbers": () => import("../admin/numbers/route"),
  "retention": () => import("../admin/retention/route"),
  "health": () => import("../admin/health/route"),
  "whatsapp-status": () => import("../admin/whatsapp-status/route"),
  "drive-setup": () => import("../admin/drive-setup/route"),
};

/** The route's status and body. Throws when the route does. */
export async function callDeskRoute(call: RouteCall): Promise<RouteReply> {
  const req = ownerDeskRequest(call.route, call);
  if (!req) return { status: 503, text: JSON.stringify({ error: "no_admin_key", hint: "The website has no admin key set, so nothing was done." }) };
  const handler = (await HANDLERS[call.route]())[call.method];
  if (!handler) return { status: 405, text: JSON.stringify({ error: "method_not_allowed" }) };
  const res = await handler(req);
  return { status: res.status, text: await res.text() };
}
