/**
 * GET /api/admin/onboarding/cashfree?ref=<order id or payment link id>
 *
 * Read-only: looks one Cashfree payment up by its reference so the onboarding
 * letter tool can confirm what a client paid (lib/cashfree-lookup). Cashfree
 * cannot be searched by phone, so the reference is required.
 *
 *   200 { ok: true, found }                       paid
 *   200 { ok: false, ref, code, detail }          not_found | not_paid | failed
 *   400 { ok: false, ref, code: "bad_ref", detail }
 *   401 { error: "unauthorized", hint }
 *   503 { ok: false, ref, code: "not_configured", detail, hint }
 *
 * Auth: x-admin-key, like the rest of /api/admin/*. Logs nothing.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../../_lib";
import { lookupCashfreeRef } from "@/lib/cashfree-lookup";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) {
    return NextResponse.json({ error: "unauthorized", hint: "The admin key is missing or wrong." }, { status: 401 });
  }
  const ref = req.nextUrl.searchParams.get("ref") ?? "";
  const result = await lookupCashfreeRef(ref, {
    appId: process.env.CASHFREE_APP_ID,
    secret: process.env.CASHFREE_SECRET_KEY,
  });

  if (!result.ok && result.code === "bad_ref") return NextResponse.json(result, { status: 400 });
  if (!result.ok && result.code === "not_configured") {
    return NextResponse.json({ ...result, hint: "Cashfree keys are not set on the worker." }, { status: 503 });
  }
  return NextResponse.json(result);
}
