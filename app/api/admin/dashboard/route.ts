/**
 * GET /api/admin/dashboard
 *
 * Read-only feed for the private /admin dashboard. Reads the Leads tab of the
 * intake spreadsheet (same service account as /api/leads) and returns
 * normalized lead rows; all aggregation happens client-side so the range
 * filter is instant. Auth: x-admin-key header must match ADMIN_DASH_KEY.
 *
 * This route only READS the sheet — the funnel write path (/api/leads, Make
 * scenarios) is untouched.
 *
 * Meet links: if CAL_API_KEY is set (Cal.com → Settings → Developer → API
 * Keys), booked leads' meeting links are fetched live from Cal.com and used
 * to fill in any lead that doesn't already have one manually pasted in the
 * sheet. A manually pasted link always wins — this only fills gaps, never
 * overwrites what the coach entered by hand. If the key is unset or the
 * Cal.com call fails for any reason, this is skipped silently and the
 * dashboard falls back to the sheet value / manual "+ meet link" button —
 * it can never break the dashboard.
 */
import { NextRequest, NextResponse } from "next/server";
import { budgetAnswer, scoreBooking } from "@/lib/lead-score";
import { checkAdminKey, getSheetsClient, fetchCalBookingState, SHEET_NAME, type LeadRow } from "../_lib";
import { readMessages } from "@/lib/wa-messages";
import { isTestIdentity, isWonRow } from "@/lib/metrics";
import { QUIZ_TIER_HEADER, codeWrittenTier } from "@/lib/lead-scoring";
import { draftMessage, draftWaLink } from "@/lib/draft-message";
import { readLeads } from "@/lib/leads-read";
import { cellAt } from "@/lib/leads-table";
import { phoneLast4Of } from "@/lib/mark-identity";

export type { CalStatus } from "../_lib";

export const dynamic = "force-dynamic";

const num = (v: string): number | null => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const { sheets, sheetId } = await getSheetsClient();
    const [table, cal] = await Promise.all([
      // The one reader (lib/leads-read.ts): A1:DZ, every column by its title.
      readLeads({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME }),
      fetchCalBookingState(),
    ]);
    // The WhatsApp log, once, grouped by number — how the follow-up queue knows
    // whether a message actually went out (the tab's speed-to-touch figure). Degrades to
    // empty, which only makes the queue more cautious, never silent.
    const lastOutbound = new Map<string, string>();
    try {
      for (const m of await readMessages()) {
        if (m.direction !== "out") continue;
        const k = String(m.phone ?? "").replace(/\D/g, "").slice(-10);
        if (k && (lastOutbound.get(k) ?? "") < m.ts) lastOutbound.set(k, m.ts);
      }
    } catch (msgErr) {
      console.error("[admin/dashboard] message log unavailable:", msgErr instanceof Error ? msgErr.message : String(msgErr));
    }
    const calMeetLinks = cal.state.meetLinks;
    if (table.rows.length === 0) return NextResponse.json({ leads: [], calStatus: cal.status });

    // Every column by its title, the rightmost when a title appears twice
    // (lib/leads-table.ts). A title row 1 does not have is -1, which reads as
    // a blank cell: no column is ever read by a typed position.
    const col = table.col;
    const C = {
      ts: col("Timestamp"),
      leadId: col("Lead ID"),
      name: col("Name"),
      phone: col("Phone"),
      email: col("Email"),
      source: col("UTM Source"),
      adId: col("UTM Content"),
      bookingStatus: col("Booking Status"),
      sessionDate: col("Session Date"),
      // Two columns, on purpose: "Quiz Tier" is the quality tier and only the
      // quiz writes it. "Lead Tier" (AK) also holds what a sheet formula put
      // there in June (buildLeadScoring_v1: "⏳ Awaiting ₹299" when AJ is
      // blank, "🟢 GREEN — Hot" and so on), on rows the quiz never wrote. Make
      // never wrote AK. Prefer the clean column; fall back to AK only when it
      // holds a tier the quiz wrote (codeWrittenTier).
      quizTier: col(QUIZ_TIER_HEADER),
      tier: col("Lead Tier"),
      city: col("City"),
      goal: col("Main Goal"),
      // The score SHE saw on screen, out of 100 — not the intent score.
      patternScore: col("Thyroid Score"),
      blockers: col("Blockers"),
      // Rows written before those columns carry both inside the Weight
      // Struggles sentence: "... | Pattern score: 86/100 (6/7)".
      struggles: col("Weight Struggles"),
      challenge: col("Biggest Challenge"),
      triedBefore: col("Tried Before"),
      // Quiz answers the draft message is built from. -1 when the sheet
      // predates the column, which draftMessage degrades around.
      diagnosis: col("Diagnosis"),
      medication: col("On Medication"),
      duration: col("Struggle Duration"),
      amountSpent: col("Amount Spent"),
      commitment: col("Commitment (1-10)"),
      budget: col("Budget"),
      paid: col("Paid"),
      paidAmount: col("Paid Amount"),
      programmeValue: col("Programme Value"),
      // "Lead Score" (current), not the legacy "Lead Score (/100)": two titles.
      score: col("Lead Score"),
      // Absent header → -1 → blank, which is the truth.
      showed: col("Showed"),
      closedAmt: col("Closed ₹"),
      meetLink: col("Meet Link"),
      msg1: col("Msg1 Sent"),
      msg2: col("Msg2 Sent"),
      msg3: col("Msg3 Sent"),
    };

    const cell = (r: readonly unknown[], i: number) => cellAt(r, i);

    /**
     * Compose her first follow-up, but only for women who have not paid.
     * Drafting one for a payer would put a "why hasn't anything worked" opener
     * in front of someone who already said yes.
     */
    const draftFor = (
      r: readonly unknown[],
      cols: typeof C,
      phone: string,
    ): { draftMessage: string; draftWa: string } => {
      const alreadyPaid = cols.paid >= 0 && cell(r, cols.paid).toUpperCase() === "Y";
      if (alreadyPaid) return { draftMessage: "", draftWa: "" };
      const message = draftMessage({
        name: cell(r, cols.name),
        leadId: cell(r, C.leadId),
        score: (() => {
          const direct = cols.patternScore >= 0 ? Number(cell(r, cols.patternScore)) : NaN;
          if (Number.isFinite(direct) && direct > 0) return direct;
          const m = cell(r, cols.struggles).match(/Pattern score:\s*(\d{1,3})\s*\/\s*100/i);
          return m ? Number(m[1]) : null;
        })(),
        markers: (() => {
          const direct = cols.blockers >= 0 ? Number(cell(r, cols.blockers)) : NaN;
          if (Number.isFinite(direct) && direct > 0) return direct;
          const m = cell(r, cols.struggles).match(/\((\d)\s*\/\s*7\)/);
          return m ? Number(m[1]) : null;
        })(),
        goal: cols.goal >= 0 ? cell(r, cols.goal) : "",
        challenge: cell(r, cols.challenge),
        diagnosis: cols.diagnosis >= 0 ? cell(r, cols.diagnosis) : "",
        medication: cols.medication >= 0 ? cell(r, cols.medication) : "",
        duration: cols.duration >= 0 ? cell(r, cols.duration) : "",
        tried: cell(r, cols.triedBefore),
        budget: cols.budget >= 0 ? cell(r, cols.budget) : "",
      });
      return { draftMessage: message, draftWa: draftWaLink(phone, message) };
    };
    // Phones arrive as "9987199173.0" from sheet number formatting.
    const cleanPhone = (v: string) => {
      const digits = v.replace(/\.0$/, "").replace(/\D/g, "");
      return digits.length >= 10 ? digits : "";
    };

    const leads: LeadRow[] = [];
    for (const { row, cells: r } of table.rows) {
      const ts = cell(r, C.ts);
      // Only ISO-timestamped rows are real funnel leads (skips blank/legacy rows)
      if (!/^\d{4}-\d{2}-\d{2}T/.test(ts)) continue;
      const email = cell(r, C.email);
      const sheetMeetLink = cell(r, C.meetLink);
      const emailKey = email.trim().toLowerCase();
      const sheetBooked = cell(r, C.bookingStatus) === "Booked";
      // Cal.com is the source of truth for whether the call still stands. The
      // sheet only ever records "Booked" at creation time and is never updated
      // when the coach cancels, so a cancellation there would otherwise be
      // invisible. Only downgrade a booking we can positively see was
      // cancelled — if Cal.com is unreachable both sets are empty and the sheet
      // value stands unchanged.
      const calCancelled = !!emailKey && cal.state.cancelled.has(emailKey);
      const calActive = !!emailKey && cal.state.active.has(emailKey);
      // Her Cal.com qualifying answers, when she booked through the live
      // funnel. The sheet never receives these, so before this every Cal.com
      // booking showed a blank score and a blank budget.
      const calAnswers = emailKey ? cal.state.answers.get(emailKey) : undefined;
      const intent = calAnswers ? scoreBooking(calAnswers) : null;
      const sheetScore = num(cell(r, C.score));
      leads.push({
        row,
        ts,
        leadId: cell(r, C.leadId),
        name: cell(r, C.name),
        phone: cleanPhone(cell(r, C.phone)),
        phoneLast4: phoneLast4Of(cell(r, C.phone)),
        email,
        source: cell(r, C.source).toLowerCase(),
        adId: cell(r, C.adId),
        booked: calActive || (sheetBooked && !calCancelled),
        cancelled: calCancelled && !calActive,
        sessionDate: cell(r, C.sessionDate),
        tier: cell(r, C.quizTier) || codeWrittenTier(cell(r, C.tier)),
        city: cell(r, C.city),
        commitment: num(cell(r, C.commitment)),
        amountSpent: cell(r, C.amountSpent),
        triedBefore: cell(r, C.triedBefore),
        challenge: cell(r, C.challenge),
        budget: (C.budget >= 0 ? cell(r, C.budget) : "") || (calAnswers ? budgetAnswer(calAnswers) : ""),
        paid: C.paid >= 0 && cell(r, C.paid).toUpperCase() === "Y",
        paidAmount: C.paidAmount >= 0 ? num(cell(r, C.paidAmount)) : null,
        // Intent beats severity: a woman who can pay Rs 50,000 and decides
        // alone is a better call than one with worse symptoms and no budget.
        score: intent?.score ?? sheetScore,
        scoreBasis: intent?.score != null ? "intent" : sheetScore != null ? "severity" : null,
        scoreAnswered: intent?.answered ?? 0,
        showed: cell(r, C.showed).toUpperCase(),
        closedAmt: num(cell(r, C.closedAmt)),
        // Manual sheet value always wins; Cal.com only fills an empty slot.
        // A cancelled call has no live room to join, so no link is offered.
        meetLink: calCancelled && !calActive ? "" : sheetMeetLink || calMeetLinks.get(emailKey) || "",
        ...draftFor(r, C, cleanPhone(cell(r, C.phone))),
        msg1: cell(r, C.msg1).toUpperCase(),
        msg2: cell(r, C.msg2).toUpperCase(),
        msg3: cell(r, C.msg3).toUpperCase(),
        // One test rule and one win rule, from lib/metrics.
        isTest: isTestIdentity({ name: cell(r, C.name), email, phone: cell(r, C.phone) }),
        won: isWonRow({
          closedAmt: num(cell(r, C.closedAmt)),
          programmeValue: C.programmeValue >= 0 ? num(cell(r, C.programmeValue)) : null,
          paidAmount: C.paidAmount >= 0 ? num(cell(r, C.paidAmount)) : null,
        }),
        lastOutboundAt: lastOutbound.get(cleanPhone(cell(r, C.phone)).slice(-10)) ?? "",
      });
    }
    // Newest first; cap the payload — charts only need recent history.
    leads.sort((a, b) => (a.ts < b.ts ? 1 : -1));
    return NextResponse.json({ leads: leads.slice(0, 600), calStatus: cal.status });
  } catch (err) {
    console.error("[admin/dashboard]", err);
    return NextResponse.json({ error: "sheet_read_failed" }, { status: 500 });
  }
}
