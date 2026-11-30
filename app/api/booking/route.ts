/**
 * /api/booking
 *
 * Receives the unified booking payload after Cal.com confirmation and
 * writes one row to Google Sheets.
 *
 * ENV VARS REQUIRED:
 *   GOOGLE_SERVICE_ACCOUNT_EMAIL   – service account client_email
 *   GOOGLE_PRIVATE_KEY             – service account private_key (with \n escaped)
 *   GOOGLE_SHEETS_ID               – the spreadsheet ID from the URL
 *
 * OPTIONAL:
 *   WHATSAPP_PARTNER_TEMPLATE      – set to "on" to let a lead who does not
 *                                    decide alone receive the forwardable
 *                                    booking_confirmed_partner_v1 instead of
 *                                    booking_confirmed_free_v2. Unset or any
 *                                    other value is exactly today's behaviour.
 *
 * SHEET SETUP — "Bookings" tab, row 1 headers (exact order):
 *   Timestamp | Name | Phone | Email | Age | Thyroid Condition | Weight Struggles |
 *   Energy Level | Biggest Frustration | Main Goal |
 *   Thyroid Duration | On Medication | Frustrations | Energy Low |
 *   Tried Before | Transformation Goal | Food Relationship | Session Goal |
 *   Booking Date | Booking Time | Booking Status | Submitted At |
 *   Lead ID | UTM Source | UTM Campaign | FBclid | Visitor ID
 */
import { NextRequest, NextResponse } from "next/server";
import { google } from "@/lib/google";
import { googleClientOptions } from "@/lib/google-fetch";
import { after } from "next/server";
import { sendBookingConfirmedSlot, partnerTemplateEnabled, formatBookingWhen } from "@/lib/whatsapp";
import { getSheetsClient } from "../admin/_lib";

const SHEET_NAME = "Leads"; // must match the exact tab name in your spreadsheet

/**
 * The Leads-sheet column that records whether she decides alone.
 *
 * Matched by HEADER NAME, never by position: the column is added to the sheet
 * independently of this route and lands wherever the sheet already ends. A
 * hardcoded index would silently read whatever column happens to sit there.
 * Its absence is normal and not an error — until the column exists, every
 * booking keeps the confirmation it gets today.
 */
const PARTNER_HEADER = "partner on call";

/** Zero-based column index to its A1 letter (0 -> A, 26 -> AA). */
function columnLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

type Step1Data = {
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

type Step2_5Data = {
  weightStruggles?: string | string[];
  biggestFrustration?: string;
  energyLevel?: string;
  thyroidDuration?: string;
  onMedication?: string;
  specialistHistory?: string;
  frustrations?: string;
  energyLow?: string;
  triedBefore?: string | string[];
  transformationGoal?: string;
  eatingApproach?: string;
  foodRelationship?: string;
  sessionGoal?: string;
};

type Step3Data = {
  bookingDate?: string;
  bookingTime?: string;
  bookingStatus?: string;
};

type BookingPayload = {
  step1?: Step1Data;
  step2_5?: Step2_5Data;
  step3?: Step3Data;
  submittedAt?: string;
  leadId?: string;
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

async function appendToSheet(payload: BookingPayload) {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const rawKey = process.env.GOOGLE_PRIVATE_KEY;
  const key = rawKey?.replace(/\\n/g, "\n");
  const sheetId = process.env.GOOGLE_SHEETS_ID;

  console.log("[booking] env check:", {
    hasEmail: !!email,
    hasKey: !!key,
    keyLength: key?.length ?? 0,
    keyValid: key?.startsWith("-----BEGIN") ?? false,
    hasSheetId: !!sheetId,
    sheetName: SHEET_NAME,
  });

  if (!email || !key || !sheetId) {
    console.error("[booking] Missing Google Sheets env vars — aborting sheet write");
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

  const { step1 = {}, step2_5 = {}, step3 = {}, attribution = {} } = payload;

  const row = [
    new Date().toISOString(),                                                     // Timestamp
    // Column B is "Lead ID" in the sheet, and this route never wrote it — it put
    // the name there, so every row it appended sat one column left of the header
    // from here down: the name landed under Lead ID, the phone under Name, the
    // email under Phone. The payment-reminder cron reads leadId at 1 and phone at
    // 3, and gates on the id starting "dq_"/"sched_", so those rows were read as
    // free-funnel leads, had their phone blanked, and could never be reminded.
    // (A second, stale Lead ID further down the array is left alone: the tail of
    // this row has diverged from the header independently and correcting it is a
    // separate job from getting Lead ID, Name and Phone into the right columns.)
    str(payload.leadId),                                                          // Lead ID
    str(step1.name),                                                              // Name
    str(step1.phone),                                                             // Phone
    str(step1.email),                                                             // Email
    str(step1.age),                                                               // Age
    str(step1.thyroidCondition),                                                  // Thyroid Condition
    arr(step2_5.weightStruggles || step1.weightStruggles),                       // Weight Struggles
    str(step2_5.energyLevel || step1.energyLevel),                               // Energy Level
    str(step2_5.biggestFrustration || step1.biggestFrustration || step2_5.frustrations), // Biggest Frustration
    str(step1.mainGoal),                                                          // Main Goal
    str(step1.thyroidDuration || step2_5.thyroidDuration),                       // Thyroid Duration
    str(step2_5.onMedication),                                                    // On Medication
    str(step2_5.specialistHistory),                                               // Specialist History
    str(step2_5.energyLow),                                                       // Energy Low
    arr(step2_5.triedBefore),                                                     // Tried Before
    str(step2_5.transformationGoal),                                              // Transformation Goal
    str(step2_5.eatingApproach || step2_5.foodRelationship),                     // Food Relationship
    str(step2_5.sessionGoal),                                                     // Session Goal
    str(step3.bookingDate),                                                       // Booking Date
    str(step3.bookingTime),                                                       // Booking Time
    str(step3.bookingStatus),                                                     // Booking Status
    str(payload.submittedAt),                                                     // Submitted At
    str(payload.leadId),                                                          // Lead ID
    str(attribution.utm_source),                                                  // UTM Source
    str(attribution.utm_campaign),                                                // UTM Campaign
    str(attribution.fbclid),                                                      // FBclid
    str(attribution.visitor_id),                                                  // Visitor ID
  ];

  console.log("[booking] Appending row to sheet, range:", `${SHEET_NAME}!A1`);

  const response = await sheets.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: `${SHEET_NAME}!A1`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [row] },
  });

  console.log("[booking] Append response status:", response.status, response.data?.updates);
}

export async function POST(req: NextRequest) {
  try {
    const payload = (await req.json()) as BookingPayload;

    console.log("[booking] Received payload for:", payload.step1?.name || "unknown", "leadId:", payload.leadId);

    await appendToSheet(payload);

    console.log("[booking] Row appended successfully for:", payload.step1?.name || "unknown");

    // Confirm the slot on WhatsApp. Nothing did this in the /decode funnel: the
    // only sender was /api/booking-payment, reached from /confirm-session, which
    // belongs to the retired free-booking flow. So a woman who paid Rs 299 and
    // chose a time received a payment receipt and then silence — no confirmation
    // that the slot was hers, and no request for the blood report the call is
    // built around.
    //
    // Cal.com lets her type any number, and she may not type the one the funnel
    // has been messaging. When they differ, both are told: the booking number is
    // where she expects call reminders, and the quiz number is where the rest of
    // the conversation already lives.
    //
    // Which confirmation she gets is decided by planBookingConfirmation: one
    // template per number, never both. A woman who makes health decisions with
    // someone at home gets the forwardable one, because that person is
    // unreachable any other way — we never collect their number.
    after(async () => {
      try {
        const name = String(payload.step1?.name ?? "").trim();
        const bookingPhone = String(payload.step1?.phone ?? "").replace(/\D/g, "").slice(-10);
        const leadId = String(payload.leadId ?? "").trim();
        if (!bookingPhone && !leadId) return;

        const targets = new Set<string>();
        if (bookingPhone.length === 10) targets.add(bookingPhone);

        // Her answer to "is someone else on this decision", read from the sheet
        // below. Empty means sole decider, legacy row, or column not there yet
        // — all three keep today's confirmation.
        let partnerOnCall = "";
        // Everything the partner path costs, including its extra Sheets read,
        // is skipped while the flag is off. Off is exactly today's behaviour.
        const partnerEnabled = partnerTemplateEnabled();

        if (leadId) {
          try {
            const { sheets, sheetId } = await getSheetsClient();

            let partnerCol = -1;
            if (partnerEnabled) {
              try {
                const headerRes = await sheets.spreadsheets.values.get({
                  spreadsheetId: sheetId,
                  range: `${SHEET_NAME}!1:1`,
                });
                const header = ((headerRes.data.values?.[0] as string[]) ?? []).map((h) =>
                  String(h ?? "").trim().toLowerCase(),
                );
                partnerCol = header.indexOf(PARTNER_HEADER);
              } catch (headerErr) {
                console.error(
                  "[booking] partner header read failed (keeping default template):",
                  headerErr instanceof Error ? headerErr.message : String(headerErr),
                );
              }
            }

            // With the column present, one batch fetches the identity columns
            // this route already read plus the partner column; the two ranges
            // come back row-aligned, so index i means the same row in each.
            // Without it — flag off, or column not added yet — this is the
            // single values.get it has always been.
            let rows: string[][] = [];
            let partnerRows: string[][] = [];
            if (partnerCol >= 0) {
              const letter = columnLetter(partnerCol);
              const res = await sheets.spreadsheets.values.batchGet({
                spreadsheetId: sheetId,
                ranges: [`${SHEET_NAME}!A1:E`, `${SHEET_NAME}!${letter}1:${letter}`],
              });
              rows = (res.data.valueRanges?.[0]?.values as string[][]) ?? [];
              partnerRows = (res.data.valueRanges?.[1]?.values as string[][]) ?? [];
            } else {
              const res = await sheets.spreadsheets.values.get({
                spreadsheetId: sheetId,
                range: `${SHEET_NAME}!A1:E`,
              });
              rows = (res.data.values as string[][]) ?? [];
            }

            for (let i = 1; i < rows.length; i++) {
              if (String(rows[i]?.[1] ?? "").trim() !== leadId) continue;
              const p = String(rows[i]?.[3] ?? "").replace(/\D/g, "").slice(-10);
              if (p.length === 10) targets.add(p);
              const answer = String(partnerRows[i]?.[0] ?? "").trim();
              if (answer && !partnerOnCall) partnerOnCall = answer;
            }
          } catch (lookupErr) {
            console.error("[booking] lead phone lookup failed:", lookupErr instanceof Error ? lookupErr.message : String(lookupErr));
          }
        }

        // {{1}} of the partner template is the slot, not the name. Both halves
        // are already display strings by the time they reach this route.
        const sessionWhen = formatBookingWhen(payload.step3?.bookingDate, payload.step3?.bookingTime);

        for (const phone of targets) {
          const r = await sendBookingConfirmedSlot(phone, name, { partnerOnCall, sessionWhen });
          console.log(
            `[booking] ${r.template} → ***${phone.slice(-4)} sent=${r.sent} why=${r.reason}` +
              (r.skipped ? ` skipped=${r.skipped}` : "") +
              (r.error ? ` error=${r.error}` : ""),
          );
        }
        if (targets.size > 1) {
          console.warn(`[booking] leadId=${leadId} booked on a different number than the funnel holds — confirmed to both`);
        }
      } catch (waErr) {
        console.error("[booking] confirmation threw (swallowed):", waErr instanceof Error ? waErr.message : String(waErr));
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[booking] FAILED:", err instanceof Error ? err.message : String(err));
    console.error("[booking] Full error:", err);
    return NextResponse.json({ error: "Failed to save booking" }, { status: 500 });
  }
}
