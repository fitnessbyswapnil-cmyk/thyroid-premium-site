/**
 * POST /api/admin/onboarding/pdf — the Letters tab's form becomes her
 * two-page onboarding letter PDF, saved in her Drive folder.
 *
 * Body: { input: LetterInput } (lib/onboarding-letter.ts).
 *
 *   200 { pdfUrl, fileId, fileName, letterId, warnings[] }
 *   400 { error: "bad_json" | "need_input" }
 *   422 { error: "invalid", errors[] }               what to fix in the form first
 *   429 { error: "renderer_busy", hint }             Browser Run's free allowance, try again
 *   503 { error: "not_configured", hint }            Drive not connected
 *   502 bridge and renderer failures, each with its own error and hint
 *
 * Her folder is found by her phone digits, so a letter without a 10-digit
 * phone number is refused before anything is printed. Saving replaces the
 * earlier letter with the same letterId (her digits and the start date), so
 * pressing it again after a correction leaves one current PDF.
 *
 * Auth: x-admin-key, like the rest of /api/admin/*.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../../_lib";
import { liveBridgeConfig } from "@/lib/bridge-settings";
import { BridgeError, bridgeHint, digits10, saveClientFile } from "@/lib/drive";
import { buildLetter, letterFileName, type LetterInput } from "@/lib/onboarding-letter";
import { onboardingLetterHtml } from "@/lib/onboarding-letter-html";
import { PdfRenderError, pdfHint, renderPdf } from "@/lib/pdf-render";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const fail = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status });

const bridgeFailure = (err: unknown) => {
  const e = err instanceof BridgeError ? err : new BridgeError("failed", err instanceof Error ? err.message : String(err));
  console.error("[admin/onboarding/pdf] bridge:", e.code);
  return fail(e.code === "not_configured" ? 503 : 502, { error: e.code, hint: bridgeHint(e) });
};

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return fail(401, { error: "unauthorized", hint: "The admin key is missing or wrong." });

  let body: { input?: LetterInput };
  try {
    body = await req.json();
  } catch {
    return fail(400, { error: "bad_json", hint: "The request was not JSON." });
  }
  const input = body?.input;
  if (!input || typeof input !== "object" || !input.client || !input.programme) {
    return fail(400, { error: "need_input", hint: "The letter's details were not sent." });
  }

  const built = buildLetter(input);
  const errors = [...built.errors];
  const phone = digits10(String(input.client.phone ?? ""));
  if (phone.length !== 10) errors.push("Her 10-digit phone number is needed: her Drive folder is found by it.");
  if (errors.length) return fail(422, { error: "invalid", errors, warnings: built.warnings });

  // A missing setting is a setup problem, not a bad request: say which one.
  const cfg = await liveBridgeConfig();
  if (cfg.missing.length) {
    return fail(503, { error: "not_configured", hint: bridgeHint(new BridgeError("not_configured", cfg.missing.join(", "))) });
  }

  let pdf: Uint8Array;
  try {
    pdf = await renderPdf(onboardingLetterHtml(built.model));
  } catch (err) {
    const e = err instanceof PdfRenderError ? err : new PdfRenderError("renderer_failed", err instanceof Error ? err.message : String(err));
    console.error("[admin/onboarding/pdf] renderer:", e.code);
    return fail(e.code === "renderer_busy" ? 429 : 502, { error: e.code, hint: pdfHint(e) });
  }

  const fileName = letterFileName(built.model);
  const id = built.model.id;
  let saved: { id: string; url: string };
  try {
    saved = await saveClientFile(
      {
        name: built.model.fullName,
        phone,
        fileName,
        mimeType: "application/pdf",
        base64: Buffer.from(pdf).toString("base64"),
        dedupeKey: id,
        replace: true,
      },
      cfg,
    );
  } catch (err) {
    return bridgeFailure(err);
  }

  return NextResponse.json({ pdfUrl: saved.url, fileId: saved.id, fileName, letterId: id, warnings: built.warnings });
}
