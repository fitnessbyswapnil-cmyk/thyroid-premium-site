/**
 * POST /api/premium-plans/start
 *
 * Saves the answers from /premium-plans/start/<plan> before the payment button
 * is shown. The rules, the row and the save are in lib/plan-quiz.ts.
 *
 *   200 { ok: true }                      saved
 *   400 { error: "invalid", field }       an answer, the id, the plan or the consent is wrong
 *   400 { error: "not_eligible" }         the plans are not for this visitor; nothing is saved
 *   400 { error: "bad_json" }, 413 { error: "too_large" }, 415 { error: "not_json" }
 *   403 { error: "bot_check_failed" }     nothing is saved
 *   500 { error: "save_failed" }
 */
import { NextRequest, NextResponse } from "next/server";
import { getSheetsClient } from "@/app/api/admin/_lib";
import { handlePlanStart } from "@/lib/plan-quiz";
import { turnstileConfig } from "@/lib/turnstile";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const { status, body } = await handlePlanStart(req, { getSheets: getSheetsClient, turnstile: turnstileConfig() });
  return NextResponse.json(body, { status });
}
