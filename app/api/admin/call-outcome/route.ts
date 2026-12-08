/**
 * POST /api/admin/call-outcome
 *   { bookingUid, attended, checks?: { [key]: boolean }, pricePitched?, occurredAt, name, email, phone }
 *
 * The post-call checklist IS the outcome. One tap records whether she joined,
 * and — when she did — which of the ten checks were done. Both land in the
 * Calls sheet, which is what show-up rate, attendance and "what you fail most
 * on calls" all read (lib/metrics).
 *
 * WHY. Recordings stopped reaching the Calls sheet after 30 Aug, so every call
 * after that had no outcome, and the old "Did she pay?" list only ever filled
 * from recordings — nothing got marked, and the show-up rate was built on
 * three calls.
 *
 * META: CallHeld only (since 2-Dec-2026, owner-approved). When she attended,
 * lib/call-held sends CallHeld after the response, under the same event id
 * Fathom uses (call_<booking uid>). Fathom recording has been off since
 * 1-Oct-2026, so this tap is now how Meta learns a booked woman showed up.
 * Nothing else goes to Meta from here: a payment is still recorded through
 * /api/admin/mark, the one path that sends the programme sale, unchanged.
 *
 * THE THANK-YOU HOOK (additive). When she attended and the outcome was
 * recorded, lib/thank-you's autoThankYou runs after the response. It does
 * nothing at all unless he has turned on thank_you_auto (default off), and it
 * never throws, so every reply below is exactly what it was without it.
 *
 * THE NO-SHOW MARK (additive, lib/show-up). "Did not join" is remembered in
 * D1 after the response, so the poll can offer her a new time two hours after
 * the slot, behind the switch noshow_rebook (starts at only-me). "Joined"
 * forgets it. No message is sent from this route.
 */
import { NextRequest, NextResponse, after } from "next/server";
import { checkAdminKey, getSheetsClient, SHEET_NAME } from "../_lib";
import { writeCall, type CallFields } from "@/lib/crm-calls";
import { SCORECARD_KEYS, type ScorecardKey } from "@/lib/scorecard";
import { autoThankYou } from "@/lib/thank-you";
import { sendCallHeld } from "@/lib/call-held";
import { readLeadSignals } from "@/lib/click-ids";
import { getLedgerDb } from "@/lib/ledger";
import { recordNoShowMark } from "@/lib/show-up";

export const dynamic = "force-dynamic";

type Body = {
  bookingUid?: string;
  attended?: boolean;
  checks?: Partial<Record<ScorecardKey, boolean>>;
  pricePitched?: number;
  occurredAt?: string;
  name?: string;
  email?: string;
  phone?: string;
};

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const uid = String(body.bookingUid ?? "").trim();
  if (!uid) return NextResponse.json({ error: "bookingUid required" }, { status: 400 });
  if (typeof body.attended !== "boolean") return NextResponse.json({ error: "attended must be true or false" }, { status: 400 });

  const fields: CallFields = {
    bookingUid: uid,
    writtenAt: new Date().toISOString(),
    occurredAt: String(body.occurredAt ?? ""),
    name: String(body.name ?? ""),
    email: String(body.email ?? ""),
    phone: String(body.phone ?? ""),
    attended: body.attended ? "Y" : "N",
    extractedBy: "checklist (marked by hand)",
  };

  if (body.attended && body.checks) {
    // Only the ten known checks, and only the ones actually answered. An
    // unanswered check is not a miss.
    const answered = SCORECARD_KEYS.filter((k) => typeof body.checks?.[k] === "boolean");
    if (answered.length) {
      const scorecard = Object.fromEntries(answered.map((k) => [k, { passed: !!body.checks![k], evidence: "marked by hand" }]));
      fields.scorecard = JSON.stringify(scorecard);
      fields.scorecardFailed = String(answered.filter((k) => !body.checks![k]).length);
    }
  }
  if (body.attended && Number.isFinite(body.pricePitched) && (body.pricePitched ?? 0) > 0) {
    fields.pricePitched = String(Math.round(body.pricePitched!));
  }

  try {
    const plan = await writeCall(fields);
    if (plan.action === "skip") {
      return NextResponse.json({ ok: false, reason: plan.skipReason ?? "row already reviewed" }, { status: 409 });
    }
    // The no-show mark (lib/show-up), after the response: "did not join"
    // stores one D1 row for this booking, whose `at` is the SLOT START, not
    // the time of this tap, so the poll can offer her a new time two hours
    // after the call. "Joined" removes it, so a corrected mark cancels that
    // message. It sends nothing itself and never throws.
    const attended = body.attended;
    after(() => recordNoShowMark({ uid, attended, occurredAt: fields.occurredAt }, { db: getLedgerDb }));
    if (body.attended) {
      after(() =>
        autoThankYou({
          trigger: "call-outcome",
          bookingUid: uid,
          name: fields.name ?? "",
          email: fields.email ?? "",
          phone: fields.phone ?? "",
          callStart: fields.occurredAt ?? "",
        }),
      );
      // CallHeld → Meta (lib/call-held), the same event Fathom sends, under
      // the same id (call_<booking uid>), so a recorded AND marked call counts
      // once. In after(), off the request path, and sendCallHeld never
      // throws: the outcome above is saved whatever Meta does.
      // `signals` is her stored fbc, fbp and visitor id, read from her Leads
      // row by her phone or email (lib/click-ids). sendCallHeld runs the
      // lookup only when the event is going out, inside this same after(), so
      // nothing is read before the response. No row, no columns or a failed
      // read: the event goes as it did before.
      after(() =>
        sendCallHeld({
          attended: true,
          bookingUid: uid,
          name: fields.name ?? "",
          email: fields.email ?? "",
          phone: fields.phone ?? "",
          occurredAt: fields.occurredAt ?? "",
          signals: () =>
            getSheetsClient().then(({ sheets, sheetId }) =>
              readLeadSignals({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, who: { phone: fields.phone, email: fields.email } }),
            ),
        }),
      );
    }
    return NextResponse.json({ ok: true, action: plan.action });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
