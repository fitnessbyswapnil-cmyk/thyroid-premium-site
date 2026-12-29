/**
 * POST /api/call-fee/no-time
 * Body: { leadId }
 *
 * She tapped "None of these times suit me". It is noted on her fee, which puts
 * a card on the desk, and he gets one alert a day about her after the answer.
 * { ok: false }: no fee of hers is waiting for a time, or it could not be noted.
 */
import { NextRequest, NextResponse, after } from "next/server";
import { feePhoneKey, markNoTime, readFees } from "@/lib/call-fee-store";
import { feeLeadFrom, type FeeLead } from "@/lib/fee-lead";
import { feeRequestBody, feeStateDeps } from "@/lib/fee-state-live";
import { istDayKey } from "@/lib/ist-day";
import { sendOwnerAlert } from "@/lib/owner-alert";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const body = await feeRequestBody(req);
  if (!body) return NextResponse.json({ ok: false, error: "invalid_body" }, { status: 400 });
  const { leadId } = body;
  const deps = feeStateDeps();
  const now = deps.now();
  const readLead = (): Promise<FeeLead | null> =>
    deps.readSheet().then((read) => feeLeadFrom(read, leadId, now), () => null);

  let lead: FeeLead | null = null;
  let ok = false;
  try {
    const db = await deps.db();
    if (!db) throw new Error("no database");
    let phoneKey = (await readFees(db, { leadId, phoneKey: "" })).find((f) => f.phone_key)?.phone_key ?? "";
    if (!phoneKey) {
      // Her fee may stand on an older quiz with the same phone.
      lead = await readLead();
      phoneKey = await feePhoneKey(lead?.phone);
    }
    ok = await markNoTime(db, { leadId, phoneKey, now });
  } catch (err) {
    console.error("[call-fee] no time suits her: not noted:", err instanceof Error ? err.message : String(err));
  }
  if (ok) {
    after(async () => {
      const her = lead ?? (await readLead());
      await sendOwnerAlert(
        "no_time_suits",
        { name: her?.name, phone: her?.phone, email: her?.email },
        { dedupeKey: `${leadId}:no_time_suits:${istDayKey(now)}` },
      );
    });
  }
  return NextResponse.json({ ok });
}
