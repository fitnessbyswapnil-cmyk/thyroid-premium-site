/**
 * /api/leads
 *
 * Writes a partial lead row to Google Sheets the moment the user
 * completes the qualification form — BEFORE payment. This ensures
 * every lead is recorded even if they abandon at checkout.
 *
 * SHEET SETUP — "Leads" tab, row 1 headers (exact order):
 * Timestamp | Lead ID | Name | Phone | Email | Age | Thyroid Condition |
 * Weight Struggles | Energy Level | Biggest Frustration | Main Goal |
 * UTM Source | UTM Medium | UTM Campaign | FBclid | Visitor ID | Status
 */
import { NextRequest, NextResponse } from "next/server";
import { google } from "@/lib/google";
import { googleClientOptions } from "@/lib/google-fetch";

const SHEET_NAME = "Leads";

type LeadPayload = {
  leadId?: string;
  step1?: {
    name?: string;
    phone?: string;
    email?: string;
    age?: string;
    thyroidCondition?: string;
    thyroidDuration?: string;
    weightStruggles?: string | string[];
    energyLevel?: string;
    biggestFrustration?: string;
    mainGoal?: string;
  };
  attribution?: {
    utm_source?: string;
    utm_medium?: string;
    utm_campaign?: string;
    fbclid?: string;
    visitor_id?: string;
    [key: string]: string | undefined;
  };
};

function arr(v: string | string[] | undefined): string {
  if (!v) return "";
  return Array.isArray(v) ? v.join(", ") : v;
}

function str(v: string | undefined): string {
  return v?.trim() || "";
}

async function appendLeadToSheet(payload: LeadPayload) {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const rawKey = process.env.GOOGLE_PRIVATE_KEY;
  const key = rawKey?.replace(/\\n/g, "\n");
  const sheetId = process.env.GOOGLE_SHEETS_ID;

  console.log("[leads] env check:", {
    hasEmail: !!email,
    hasKey: !!key,
    keyLength: key?.length ?? 0,
    keyValid: key?.startsWith("-----BEGIN") ?? false,
    hasSheetId: !!sheetId,
    sheetName: SHEET_NAME,
  });

  if (!email || !key || !sheetId) {
    console.error("[leads] Missing Google Sheets env vars — aborting sheet write");
    throw new Error("Missing Google Sheets env vars");
  }

  const auth = new google.auth.GoogleAuth({
    clientOptions: googleClientOptions,
    credentials: {
      client_email: email,
      private_key: key,
    },
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });

  const sheets = google.sheets({ version: "v4", auth });

  const { step1 = {}, attribution = {}, leadId = "" } = payload;

  const row = [
    new Date().toISOString(),               // Timestamp
    str(leadId),                             // Lead ID
    str(step1.name),                         // Name
    str(step1.phone),                        // Phone
    str(step1.email),                        // Email
    str(step1.age),                          // Age
    str(step1.thyroidCondition),             // Thyroid Condition
    arr(step1.weightStruggles),              // Weight Struggles
    str(step1.energyLevel),                  // Energy Level
    str(step1.biggestFrustration),           // Biggest Frustration
    str(step1.mainGoal),                     // Main Goal
    str(attribution.utm_source),             // UTM Source
    str(attribution.utm_medium),             // UTM Medium
    str(attribution.utm_campaign),           // UTM Campaign
    str(attribution.fbclid),                 // FBclid
    str(attribution.visitor_id),             // Visitor ID
    "lead_captured",                         // Status
    str(step1.thyroidDuration),              // Thyroid Duration (new column)
  ];

  console.log("[leads] Appending row to sheet, range:", `${SHEET_NAME}!A1`);

  const response = await sheets.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: `${SHEET_NAME}!A1`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [row] },
  });

  console.log("[leads] Append response status:", response.status, response.data?.updates);
}

export async function POST(req: NextRequest) {
  try {
    const payload = (await req.json()) as LeadPayload;
    console.log("[leads] Received payload for:", payload.step1?.name || "unknown", "leadId:", payload.leadId);
    await appendLeadToSheet(payload);
    console.log("[leads] Row appended successfully for:", payload.step1?.name || "unknown", "id:", payload.leadId);
    return NextResponse.json({ ok: true, leadId: payload.leadId ?? "" });
  } catch (err) {
    console.error("[leads] FAILED:", err instanceof Error ? err.message : String(err));
    console.error("[leads] Full error:", err);
    return NextResponse.json({ error: "Failed to save lead" }, { status: 500 });
  }
}
