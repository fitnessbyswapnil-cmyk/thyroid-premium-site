/**
 * GET /api/leads/[leadId]
 *
 * Returns her FIRST NAME for a lead id, and nothing else. Two pages greet her
 * by name when this device does not hold it: the WhatsApp resume link on
 * /decode/quiz, and /session-booked opened on a different device.
 *
 * No auth: it is keyed on the lead id, and the lead id travels in WhatsApp
 * links and page URLs (which reach GA4, Meta and Clarity). Until 30-Nov-2026
 * this answered with her full name, phone, email and paid/booked state, so a
 * leaked link was a leaked contact record. She now retypes her number on the
 * booking step instead; email was never asked at the quiz gate.
 *
 * Reads Leads!B:C only (lead id, name), not the whole tab.
 */
import { NextRequest, NextResponse } from "next/server";
import { google } from "@/lib/google";
import { googleClientOptions } from "@/lib/google-fetch";
import { isLeadIdShape, leadFirstName } from "@/lib/lead-lookup";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ leadId: string }> },
) {
  const { leadId } = await params;

  if (!leadId) {
    return NextResponse.json({ error: "Missing leadId" }, { status: 400 });
  }
  // Refused before Sheets is touched, so a junk id costs no read.
  if (!isLeadIdShape(leadId)) {
    return NextResponse.json({ error: "Invalid leadId" }, { status: 400 });
  }

  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const rawKey = process.env.GOOGLE_PRIVATE_KEY;
  const key = rawKey?.replace(/\\n/g, "\n");
  const sheetId = process.env.GOOGLE_SHEETS_ID;

  if (!email || !key || !sheetId) {
    console.error("[leads/[leadId]] Missing Google Sheets env vars");
    return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
  }

  try {
    const auth = new google.auth.GoogleAuth({
      clientOptions: googleClientOptions,
      credentials: { client_email: email, private_key: key },
      scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    });

    const sheets = google.sheets({ version: "v4", auth });

    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: "Leads!B:C",
    });

    const firstName = leadFirstName((response.data.values as string[][]) ?? [], leadId);
    if (firstName === null) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }
    return NextResponse.json({ firstName });
  } catch (err) {
    console.error("[leads/[leadId]] error:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: "Failed to fetch lead" }, { status: 500 });
  }
}
