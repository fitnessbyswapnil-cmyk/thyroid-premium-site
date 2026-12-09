/**
 * POST /api/quiz-lead
 *
 * Writes a full lead row from the interactive Thyroid Score assessment
 * (/assessment) to the SAME "Leads" sheet the rest of the funnel uses —
 * so the admin dashboard, WhatsApp sequences, and lead scoring all keep
 * working unchanged. Public route (no admin key) — visitors call this.
 *
 * Column positions are resolved by HEADER NAME against the live sheet
 * (same lastIndexOf pattern as /api/admin/dashboard), falling back to the
 * proven positions already used in production. This keeps writer and
 * reader (the admin dashboard) permanently in sync — if a header name
 * isn't found and has no known fallback, that field is simply skipped
 * rather than guessed, so nothing ever gets written to the wrong column.
 */
import { NextRequest, NextResponse, after } from "next/server";
import { sendCAPIEvent, buildUserData, getClientIp, getUserAgent, getCookieFromReq } from "@/lib/server-tracking";
import { quizCompleteCustomData } from "@/lib/meta-custom-data";
import { isOwnerRouting, metaRoutingFor } from "@/lib/owner-filter";
import { quizLeadAnswer } from "@/lib/quiz-lead-answer";
import { getSheetsClient, SHEET_NAME } from "../admin/_lib";
import { sendQuizResult } from "@/lib/whatsapp";
import { checkTurnstile, turnstileConfig, isInternalLeadCall, INTERNAL_LEAD_HEADER, BOT_CHECK_HEADER, UNVERIFIED } from "@/lib/turnstile";
import { readHeaderRow, columnPlacer, THYROID_SCORE_HEADER, BLOCKERS_HEADER } from "@/lib/leads-header";
import { PARTNER_ON_CALL_HEADER, normalizePartnerOnCall } from "@/lib/decode-commitment";
import { GATE_OUTCOME_HEADER, normalizeGateOutcome, isMoneyGated } from "@/lib/decode-gate";
import { QUIZ_TIER_HEADER } from "@/lib/lead-scoring";
import { WELCOME_HEADER, WELCOME_DUE, WELCOME_DELAY_MINUTES } from "@/lib/welcome-plan";
import { saveBookingHint } from "@/lib/booking-hints";
import { clickIdCells } from "@/lib/click-ids";
import { fbcFirstSeen, wholeClickId } from "@/lib/fbc";
import { getLedgerDb } from "@/lib/ledger";
import { recordAcceptance } from "@/lib/legal/acceptance";
import { CURRENCY, LEAD_VALUE } from '@/app/lib/pricing'
import { findLeadRow, writeQuizLead } from "@/lib/quiz-lead-write";
import { LEAD_ID_COLUMN } from "@/lib/lead-row-merge";

export const dynamic = "force-dynamic";
// after() work runs inside the route's budget, so give the WhatsApp + Meta
// calls room to finish rather than inheriting a short default.
export const maxDuration = 30;

type QuizLeadPayload = {
  // Which entry point wrote this lead. booking-payment sets
  // "calcom_pay_at_end", which selects booking_confirmation over welcome_lead.
  source?: string;
  leadId?: string;
  name?: string;
  phone?: string;
  email?: string;
  city?: string;
  age?: string;
  diagnosis?: string;
  onMedication?: string;
  struggleDuration?: string;
  symptoms?: string; // joined
  biggestChallenge?: string; // MUST match painLine()/PROOF_MAP keywords on the dashboard
  triedBefore?: string; // joined, "Nothing structured yet" when none
  amountSpent?: string;
  goal?: string;
  commitment?: string; // "1".."10"
  timing?: string;
  budget?: string; // what she said she can invest — sales signal, never scored
  decisionMaker?: string; // whether she signs off alone — sales signal, never scored
  /**
   * The commitment follow-up the /decode quiz shows only when decisionMaker is
   * not "I decide on my own": yes / unsure / no, or absent when she decides
   * alone and was never asked. It gates nothing, and never blocks checkout.
   */
  partnerOnCall?: string;
  /**
   * Which side of the /decode gate she landed on (lib/decode-gate.ts):
   * "eligible" (starting this week or month), "nurture_timing" ("not now": a
   * month or two out, or just exploring) or "nurture_money" ("Not right now"
   * to the budget question). Eligible and "not now" see the same free booking,
   * "not now" framed as no rush (D7); "Not right now" sees her score and no
   * booking. Absent for every other entry point.
   *
   * A gated lead is still a lead. She gets her row, her QuizComplete and her
   * WhatsApp score message exactly as before (for "Not right now", only the
   * utility result, never a marketing fallback that asks her to book). The
   * stamp exists so the free-nudge cron sends a "not now" lead only the day-3
   * nudge and a "Not right now" lead none (lib/reminder-plan.ts).
   */
  gateOutcome?: string;
  leadScore?: number;
  leadTier?: string;
  /** Pattern score 0-100 from the /decode quiz. Numeric only — sent to Meta. */
  patternScore?: number;
  /**
   * The event_id the browser used for its own Lead, handed over so the server
   * leg below can be DEDUPLICATED against it rather than counted twice.
   *
   * Its presence is also the switch: the server sends Lead only when a caller
   * explicitly passes an id, which is the one thing that makes double-counting
   * impossible. /decode's quiz gate passes it because it fires the browser Lead
   * in the same breath; /api/booking-payment and /schedule do not, because
   * /schedule already sends its own Lead through /api/events and a second one
   * from here would be a duplicate with a different id — exactly the failure
   * this field exists to prevent.
   */
  leadEventId?: string;
  markersHit?: number;
  decidesAlone?: boolean;
  /** Cloudflare Turnstile token from the browser. Verified, never stored. */
  turnstileToken?: unknown;
  attribution?: {
    utm_source?: string;
    utm_medium?: string;
    utm_campaign?: string;
    utm_content?: string;
    utm_term?: string;
    fbclid?: string;
    fbc?: string;
    fbp?: string;
    visitor_id?: string;
  };
};

// Proven positions from the live sheet (same block /api/admin/dashboard
// reads) — used only when the header name isn't found in the live row.
const FALLBACK: Record<string, number> = {
  Name: 2, Phone: 3, Email: 4, Age: 5, "Thyroid Condition": 6,
  "Weight Struggles": 7, "Main Goal": 10,
  "UTM Source": 11, "UTM Medium": 12, "UTM Campaign": 13, FBclid: 14, "Visitor ID": 15,
  Status: 16, "Lead Tier": 36, City: 37, Goal: 38, "Biggest Challenge": 39,
  Diagnosis: 40, "On Medication": 41, "Struggle Duration": 42, "Tried Before": 44,
  "Amount Spent": 45, "Commitment (1-10)": 46, Timing: 47, "UTM Content": 50,
  "UTM Term": 51, "Lead Score": 52,
};

const str = (v?: string) => (v ?? "").toString().trim().slice(0, 500);

export async function POST(req: NextRequest) {
  // Captured here because after() runs once the response has gone and the
  // request object is no longer safe to read.
  const clientIp = getClientIp(req);
  const userAgent = getUserAgent(req);
  // Same reason: her Meta cookies, for the booking hint saved in after()
  // (lib/booking-hints.ts). A malformed Cookie header must never cost the
  // submission anything, so a failure here just means "no cookie".
  let cookieFbc = "";
  let cookieFbp = "";
  try {
    cookieFbc = getCookieFromReq(req, "_fbc");
    cookieFbp = getCookieFromReq(req, "_fbp");
  } catch {
    /* unreadable cookies: the hint falls back to the page's values only */
  }
  // Same reason again: her record of acceptance (lib/legal/acceptance.ts),
  // written in after(). When she submitted, the page the form was on (the
  // browser's Referer; the record keeps origin and path only) and the IP
  // Cloudflare saw. cf-connecting-ip only: getClientIp falls back to
  // x-forwarded-for, which the client can write itself.
  const submittedAt = Date.now();
  const submittedFrom = req.headers.get("referer");
  const acceptanceIp = req.headers.get("cf-connecting-ip");
  let payload: QuizLeadPayload;
  try {
    payload = (await req.json()) as QuizLeadPayload;
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  // Name and phone are always required. Email is required for the quiz-first
  // paths that collect it, but NOT for the /decode phone gate or the checkout
  // lead — they capture name + WhatsApp first and email only at payment. The
  // old check rejected every one of those posts with 400, silently: no row,
  // no welcome WhatsApp, no QuizComplete, while the page still showed a score.
  const emailOptional = str(payload.source) === "decode_quiz" || str(payload.source) === "schedule_page";
  if (!payload.name || !payload.phone || (!payload.email && !emailOptional)) {
    return NextResponse.json({ error: "missing_contact_fields" }, { status: 400 });
  }

  // Her click id and her fbc, decided ONCE for this request (lib/fbc.ts,
  // TRK-07). The click id is kept whole or not at all: str() would cut a long
  // one, and a shortened click id is a different click id. The fbc is the
  // `_fbc` cookie on her request, else the value her page read, else one built
  // from the click id and the time this request arrived, which is the first
  // time the server sees that click. This one string is what the "FBC" cell,
  // the booking hint, QuizComplete and Lead all carry. "" means none.
  const clickId = wholeClickId(payload.attribution?.fbclid);
  const fbc =
    fbcFirstSeen({ cookieFbc, pageFbc: payload.attribution?.fbc, fbclid: clickId, firstSeenMs: submittedAt }) ?? "";

  // Bot check (Cloudflare Turnstile); the policy lives in lib/turnstile.ts.
  // Off until both keys are set. Then: a refused token writes and sends
  // nothing; a MISSING token still saves her (the widget may not have loaded
  // in her browser) but marks the row and skips every paid or ad-signal side
  // effect. /api/booking-payment calls in from the server, where there is no
  // browser to produce a token, so it signs the call instead.
  const turnstile = turnstileConfig();
  const bot = await checkTurnstile({
    config: turnstile,
    token: payload.turnstileToken,
    remoteIp: clientIp,
    internal:
      turnstile.enabled &&
      isInternalLeadCall(turnstile.secret, str(payload.leadId), req.headers.get(INTERNAL_LEAD_HEADER)),
  });
  if (bot.verdict === "reject") {
    console.warn(`[quiz-lead] bot check REJECTED (${bot.reason}) leadId=${str(payload.leadId) || "(none)"}: nothing written, nothing sent`);
    return NextResponse.json({ error: "bot_check_failed" }, { status: 403 });
  }
  const unverified = bot.verdict === "unverified";
  if (unverified) {
    console.warn(`[quiz-lead] bot check UNVERIFIED (${bot.reason}) leadId=${str(payload.leadId) || "(none)"}: lead saved and marked; WhatsApp and Meta skipped`);
  }

  // Does her welcome WhatsApp wait for the five-minute poll? Set below only
  // when the "due" stamp is actually placed in her row; if it is not, the
  // welcome goes out straight away exactly as before, so no woman loses it.
  let welcomeQueued = false;

  try {
    const { sheets, sheetId } = await getSheetsClient();
    // All of row 1. This used to read A1:BC1, which stops at 55 columns on a
    // sheet that runs to CS. Budget is in BD, so it always looked missing, and
    // "adding" it rewrote the whole of row 1 on almost every completed quiz.
    const hdr = await readHeaderRow(sheets, sheetId, SHEET_NAME);
    const idx = (name: string): number | null => {
      const i = hdr.lastIndexOf(name);
      if (i >= 0) return i;
      return name in FALLBACK ? FALLBACK[name] : null;
    };

    // Find a column by HEADER NAME. If the sheet has never had it, add the
    // header as one cell after the last column in use. Every late-added column
    // goes through this, so none of them is a hardcoded index, a column someone
    // inserted by hand cannot push a value into its neighbour, and no existing
    // header cell is ever written. Returns -1 when the header cannot be added.
    const placeColumn = columnPlacer({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, header: hdr });

    // "Budget" and "Decision Maker" have no FALLBACK position, so idx() would
    // return null if either column were missing and set() would silently drop
    // the answer. Placing them adds the header instead. A header that cannot
    // be written loses that one answer, never the lead.
    let budgetIdx = -1;
    if (str(payload.budget)) {
      budgetIdx = await placeColumn("Budget");
      if (budgetIdx < 0) console.error("[quiz-lead] could not place the Budget column; answer dropped, lead saved");
    }
    let decisionIdx = -1;
    if (str(payload.decisionMaker)) {
      decisionIdx = await placeColumn("Decision Maker");
      if (decisionIdx < 0) console.error("[quiz-lead] could not place the Decision Maker column; answer dropped, lead saved");
    }

    const cells = new Map<number, string>();
    const set = (name: string, value: string) => {
      if (!value) return;
      const i = idx(name);
      if (i !== null) cells.set(i, value);
    };

    // Fixed positions (not header-name-dependent, matches /api/leads convention)
    cells.set(0, new Date().toISOString()); // Timestamp
    cells.set(1, str(payload.leadId)); // Lead ID

    set("Name", str(payload.name));
    set("Phone", str(payload.phone));
    set("Email", str(payload.email));
    set("Age", str(payload.age));
    set("Thyroid Condition", str(payload.diagnosis));
    set("Weight Struggles", str(payload.symptoms));
    set("Main Goal", str(payload.goal));
    set("UTM Source", str(payload.attribution?.utm_source));
    set("UTM Medium", str(payload.attribution?.utm_medium));
    set("UTM Campaign", str(payload.attribution?.utm_campaign));
    set("FBclid", clickId);
    set("Visitor ID", str(payload.attribution?.visitor_id));
    set("Status", "lead_captured");
    set("Lead Tier", str(payload.leadTier));
    set("City", str(payload.city));
    set("Goal", str(payload.goal));
    set("Biggest Challenge", str(payload.biggestChallenge));
    set("Diagnosis", str(payload.diagnosis));
    set("On Medication", str(payload.onMedication));
    set("Struggle Duration", str(payload.struggleDuration));
    set("Tried Before", str(payload.triedBefore));
    set("Amount Spent", str(payload.amountSpent));
    set("Commitment (1-10)", str(payload.commitment));
    set("Timing", str(payload.timing));
    if (budgetIdx >= 0 && str(payload.budget)) cells.set(budgetIdx, str(payload.budget));
    if (decisionIdx >= 0 && str(payload.decisionMaker)) cells.set(decisionIdx, str(payload.decisionMaker));
    set("UTM Content", str(payload.attribution?.utm_content));
    set("UTM Term", str(payload.attribution?.utm_term));
    if (typeof payload.leadScore === "number") set("Lead Score", String(payload.leadScore));
    // The number SHE saw on screen, and how many of the seven blockers her
    // answers flagged. Both existed only inside the Weight Struggles sentence
    // and in the Meta payload, so nothing could read them back as numbers,
    // which is why her follow-up message could not quote her own score.
    // Neither header exists on the live sheet and neither has a FALLBACK, so
    // set() used to drop both values silently. Placing them adds the headers.
    if (typeof payload.patternScore === "number") {
      const scoreIdx = await placeColumn(THYROID_SCORE_HEADER);
      if (scoreIdx >= 0) cells.set(scoreIdx, String(payload.patternScore));
      else console.error("[quiz-lead] could not place the Thyroid Score column; score dropped, lead saved");
    }
    if (typeof payload.markersHit === "number") {
      const blockersIdx = await placeColumn(BLOCKERS_HEADER);
      if (blockersIdx >= 0) cells.set(blockersIdx, String(payload.markersHit));
      else console.error("[quiz-lead] could not place the Blockers column; count dropped, lead saved");
    }

    // Bot check marker. Written ONLY for an unverified submission, so an
    // accepted row is exactly what it was before Turnstile existed. Losing the
    // marker is tolerated — losing the lead is not.
    if (unverified) {
      const botIdx = await placeColumn(BOT_CHECK_HEADER);
      if (botIdx >= 0) cells.set(botIdx, UNVERIFIED);
      else console.error("[quiz-lead] could not place the Bot Check marker; lead saved unmarked");
    }

    // The commitment follow-up from the /decode quiz. Empty means she decides
    // alone and was never shown the question, so nothing is written and the
    // column is not created for a blank. Anything the map does not recognise
    // is dropped rather than guessed at.
    const partnerOnCall = normalizePartnerOnCall(payload.partnerOnCall);
    if (partnerOnCall) {
      const partnerIdx = await placeColumn(PARTNER_ON_CALL_HEADER);
      if (partnerIdx >= 0) cells.set(partnerIdx, partnerOnCall);
      else console.error("[quiz-lead] could not place the Partner On Call column; answer dropped, lead saved");
    }

    // The gate's verdict. Written for EVERY outcome, so the sheet records
    // what the funnel actually decided rather than leaving it to be re-derived
    // from the Timing answer months later, after the option labels have moved.
    // Her quality tier, in a column of its own. set("Lead Tier", …) above still
    // runs, but that column (AK) also carries a sheet formula from June
    // (buildLeadScoring_v1) that shows "⏳ Awaiting ₹299" whenever AJ is blank,
    // on rows the quiz never wrote. Make never wrote AK; the old note blaming
    // it was wrong.
    const quizTier = str(payload.leadTier);
    if (quizTier) {
      const tierIdx = await placeColumn(QUIZ_TIER_HEADER);
      if (tierIdx >= 0) cells.set(tierIdx, quizTier);
      else console.error("[quiz-lead] could not place the Quiz Tier column; tier left to the shared column");
    }

    const gate = normalizeGateOutcome(payload.gateOutcome);
    if (gate) {
      const gateIdx = await placeColumn(GATE_OUTCOME_HEADER);
      if (gateIdx >= 0) cells.set(gateIdx, gate);
      else console.error("[quiz-lead] could not place the Gate Outcome column; lead saved unstamped");
    }

    // Her welcome WhatsApp is queued, not sent (lib/welcome-plan.ts). Sent the
    // instant she submitted, it reached a woman who booked straight away next
    // to her booking confirmation, telling her to book a call she had just
    // booked. The poll sends it WELCOME_DELAY_MINUTES later only if she has not
    // booked by then. Same audience as the old instant send: every verified
    // submission except the Cal.com pay-at-end path, which gets its booking
    // confirmation below instead.
    let welcomeIdx = -1;
    if (str(payload.phone) && !unverified && str(payload.source) !== "calcom_pay_at_end") {
      welcomeIdx = await placeColumn(WELCOME_HEADER);
      if (welcomeIdx >= 0) cells.set(welcomeIdx, WELCOME_DUE);
      else console.error("[quiz-lead] could not place the Welcome column; welcome sent straight away instead");
    }

    // Her Meta click id and browser id (lib/click-ids, TRK-06). The click id
    // is the one fbc decided at the top of POST; the browser id is the value
    // the page sent, else the cookie on this request.
    // Written only when the sheet HAS an "FBC" / "FBP" column, found by name;
    // nothing here adds a header. No column or no value: no cell.
    const clickCells = clickIdCells(hdr, {
      fbc: [fbc],
      fbp: [payload.attribution?.fbp, cookieFbp],
    });
    for (const c of clickCells) cells.set(c.index, c.value);

    // Update the lead's existing row if it has one, and only append when it
    // does not. This route used to append unconditionally, so a second post
    // carrying the same Lead ID — the resume link reopening checkout, the
    // Cal.com pay-at-end path, a retried request — produced a SECOND row for
    // one woman. The payment then marked one row and the reminder cron read
    // the other, which is how a woman who had just paid received "your
    // consultation is still open" eight minutes later.
    const leadId = str(payload.leadId);
    let targetRow = 0;
    if (leadId) {
      try {
        targetRow = await findLeadRow({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, leadIdColumn: LEAD_ID_COLUMN, leadId });
      } catch (lookupErr) {
        console.error("[quiz-lead] lead lookup failed, appending:", lookupErr instanceof Error ? lookupErr.message : String(lookupErr));
      }
    }

    // The write itself is lib/quiz-lead-write.ts (SEC-05). Every value is
    // stored RAW, as the text sent. A new lead is one appended row. A second
    // post for the same lead writes only the cells it sets, one range per
    // cell, never her whole row: a later post carries fewer fields than the
    // gate did and only its non-empty values land, and a welcome that was
    // already sent or settled is not queued again, and a click id her row
    // already holds is kept (keepIfFilled).
    const wrote = await writeQuizLead({
      sheets,
      spreadsheetId: sheetId,
      sheetName: SHEET_NAME,
      cells,
      targetRow,
      // First write only: the click she arrived with is never replaced (TRK-06).
      keepIfFilled: [...(welcomeIdx >= 0 ? [welcomeIdx] : []), ...clickCells.map((c) => c.index)],
    });
    if (wrote.action === "update") console.log(`[quiz-lead] updated ${wrote.written} cell(s) on existing row ${wrote.row} for ${leadId}`);
    welcomeQueued = welcomeIdx >= 0;
  } catch (err) {
    console.error("[quiz-lead] sheet write failed:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: "sheet_write_failed" }, { status: 500 });
  }

  // Her record of acceptance of the Terms of Service and the No-Refund Policy
  // (developer instructions §6): terms version, accepted, the time in IST, the
  // page and her IP, one row per saved submission in the D1 ledger, beside
  // her Leads row by lead id. Here, after the sheet write, so a lead that was
  // not saved leaves no record; for every saved lead, verified or not, because
  // the row exists either way. In after() so it never delays her score, and
  // recordAcceptance never throws. It reads nothing from Meta or WhatsApp and
  // sends nothing.
  after(async () => {
    const recorded = await recordAcceptance(await getLedgerDb(), {
      leadId: str(payload.leadId),
      phone: str(payload.phone),
      source: str(payload.source),
      pageUrl: submittedFrom,
      ip: acceptanceIp,
      at: submittedAt,
    });
    if (!recorded) console.warn(`[quiz-lead] terms acceptance NOT recorded leadId=${str(payload.leadId) || "(none)"}`);
  });

  // Is this the owner testing his own quiz? Decided once, here, from the name,
  // email and phone on the submission (lib/owner-filter metaRoutingFor): his
  // phone, his email, or a name that starts with his. A real woman's QuizComplete and Lead always go out
  // with no test code, even if META_TEST_EVENT_CODE is set. His go out under
  // that code when it is a valid TEST code, and are not sent at all when it is
  // not, so his own run-throughs stop counting as real conversions. Event ids
  // and the ledger are unchanged. The sheet row and WhatsApp are not affected.
  const metaRouting = metaRoutingFor({ name: str(payload.name), email: str(payload.email), phone: str(payload.phone) });
  const metaTestCode = metaRouting.send && metaRouting.testCode ? { testCode: metaRouting.testCode } : {};

  // First-touch WhatsApp. Since 1-Dec-2026 it is queued in her row and sent by
  // the five-minute poll ~10 minutes later, unless she has booked by then
  // (lib/welcome-plan.ts); it is sent from here only if the queue stamp could
  // not be written. The history below is why it must not wait for hours.
  //
  // This is the fix for the funnel's biggest measured leak: leads were
  // sitting 2-9 hours waiting for a manual WhatsApp, by which point the pain
  // that made them fill the form has faded. The WhatsApp senders are no-ops until
  // WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID exist, so this is inert until
  // billing is live on the WABA.
  //
  // Never allowed to reject: a Meta outage must not fail a submission the
  // visitor already completed, and the lead is already safely in the sheet.
  //
  // 2026-08-18: this was a bare un-awaited promise, which made welcome_lead
  // fire only intermittently in production -- a real end-to-end test got no
  // message at all. On Vercel the serverless invocation can be frozen as soon
  // as the response is returned, so a fetch to Meta's Graph API that takes a
  // few hundred ms often never completed. Nothing logged, because the whole
  // execution context was gone. after() keeps the invocation alive until the
  // send finishes, and the result is now logged either way so a silent
  // failure can never look like a success again.
  //
  // Bot check: an unverified submission gets neither the paid WhatsApp nor
  // QuizComplete. Paying Meta per message for a bot, or teaching the ad
  // account that a bot is a customer, is exactly what Turnstile is here to stop.
  if (str(payload.phone) && !unverified) {
    after(async () => {
      try {
        const phone = str(payload.phone);
        const name = str(payload.name);
        const leadId = str(payload.leadId);

        // Her own IP and user agent, for the server Schedule sent when she
        // books. That event comes from Cal.com's server, which cannot see
        // her device, so /api/cal-webhook reads this hint back by her lead id
        // (lib/booking-hints.ts). Verified submissions only: this block never
        // runs for a bot-check failure. Never throws, gives up after 2 s.
        // Her fbc/fbp ride along as a FALLBACK for bookings that reach Cal.com
        // without them. fbc is the one value decided at the top of POST, the
        // same string QuizComplete and Lead carry below; fbp is the page's
        // value, else the cookie read at the top of POST.
        // Nothing here touches the request: after() runs once it has gone.
        if (leadId) {
          const hintAt = payload.attribution ?? {};
          const hintFbp = hintAt.fbp || cookieFbp;
          await saveBookingHint(await getLedgerDb(), { leadId, ip: clientIp, ua: userAgent, fbc, fbp: hintFbp, at: Date.now() });
        }

        // QuizComplete → Meta, server-side: she finished the /decode quiz.
        // custom_data is value and currency ONLY (lib/meta-custom-data.ts). Her
        // pattern score, tier and decides_alone flag used to travel too; they
        // are built from her thyroid answers, this dataset is flagged under
        // Meta's health-data terms (lib/tracking-host.ts), and they stay in the
        // sheet, which is where the CRM reads them. Never a diagnosis,
        // medication or symptom either.
        if (str(payload.source) === "decode_quiz" && typeof payload.patternScore === "number" && leadId) {
          try {
            if (metaRouting.send) {
              const at = payload.attribution ?? {};
              // fbc: the one value decided at the top of POST (lib/fbc.ts).
              const r = await sendCAPIEvent("QuizComplete", {
                eventId: `quiz_${leadId}`,
                sourceUrl: "https://www.swapnilumbarkarfitness.in/decode/quiz",
                userData: buildUserData({ phone, firstName: name.split(" ")[0] || "", email: str(payload.email), externalId: at.visitor_id || undefined, fbc, fbp: at.fbp || undefined, clientIp, userAgent, country: "in" }),
                customData: quizCompleteCustomData(),
                ...metaTestCode,
              });
              console.log(`[quiz-lead] QuizComplete → Meta leadId=${leadId} score=${payload.patternScore} result=${JSON.stringify(r).slice(0, 160)}`);
            } else {
              console.log(`[quiz-lead] QuizComplete owner test, not sent leadId=${leadId}`);
            }
          } catch (e) {
            console.error("[quiz-lead] QuizComplete failed (swallowed):", e instanceof Error ? e.message : String(e));
          }
        }

        // Lead → Meta, server-side. The SECOND leg of a pair whose first leg is
        // the browser pixel; both carry the same event_id, so Meta keeps one.
        //
        // Why this exists: until now Lead had no server leg anywhere on the live
        // funnel. /decode's gate fires trackLead(), which only pushes to the
        // dataLayer, and /schedule's own /api/events Lead is behind
        // `if (!existingLeadId)` — always false here, because the quiz created
        // the lead id first. So every Lead depended on fbq surviving in her
        // browser. The ledger shows the traffic this matters for: a real quiz
        // completion on 18-Sep came through the Instagram in-app webview, which
        // is exactly where an ad blocker, ITP or a locked-down webview drops the
        // pixel and the conversion is simply never counted.
        //
        // Deduplication is the whole risk, so it is made structural rather than
        // careful: the id is MINTED BY THE BROWSER and passed in. No id, no
        // send. A caller that never fired a browser Lead cannot accidentally
        // produce a lone server one, and the browser can never produce an id
        // this leg does not match.
        //
        // The `!unverified` on the enclosing block is what keeps the two legs
        // agreeing under the bot check: the browser withholds Lead until the
        // server says the submission was verified, and an unverified submission
        // never reaches this line either.
        const leadEventId = str(payload.leadEventId);
        if (leadEventId) {
          try {
            if (metaRouting.send) {
              const at = payload.attribution ?? {};
              // fbc: the same one value QuizComplete and the booking hint carry.
              const r = await sendCAPIEvent("Lead", {
                eventId: leadEventId,
                sourceUrl: "https://www.swapnilumbarkarfitness.in/decode/quiz",
                userData: buildUserData({ phone, firstName: name.split(" ")[0] || "", email: str(payload.email), externalId: at.visitor_id || undefined, fbc, fbp: at.fbp || undefined, clientIp, userAgent, country: "in" }),
                // Matches what the browser leg already puts in the dataLayer
                // (PRODUCT carries FREE_CALL_VALUE and "INR"), so the two halves
                // of the dedup pair do not disagree about what a Lead is worth.
                customData: { value: LEAD_VALUE, currency: CURRENCY },
                ...metaTestCode,
              });
              console.log(`[quiz-lead] Lead → Meta event_id=${leadEventId} leadId=${leadId} result=${JSON.stringify(r).slice(0, 160)}`);
            } else {
              console.log(`[quiz-lead] Lead owner test, not sent event_id=${leadEventId} leadId=${leadId}`);
            }
          } catch (e) {
            console.error("[quiz-lead] Lead failed (swallowed):", e instanceof Error ? e.message : String(e));
          }
        }

        // A Cal.com booking is not a quiz completion, and /api/booking-payment
        // routes through here to reuse the sheet contract. Without this branch
        // she receives welcome_lead — a quiz follow-up that congratulates her on
        // a Thyroid Score she never took, with a button pointing at
        // /complete-payment, a route that now redirects away.
        //
        // She has already picked a slot, so the right message is the one that
        // confirms it and asks for her thyroid report. booking_confirmation is
        // UTILITY category, which is both cheaper and more deliverable than
        // marketing because it follows an action she just took.
        if (str(payload.source) === "calcom_pay_at_end") {
          // RETIRED 3-Dec-2026: this branch sends NOTHING now. Its only caller,
          // /api/booking-payment, is retired, and every real booking's
          // confirmation comes from /api/cal-webhook, which holds a once-only
          // claim per Cal.com booking uid. Sending from here needed no booking
          // at all: any POST naming a phone could make the business WhatsApp
          // a stranger "your call is confirmed". The branch stays, and returns,
          // so such a POST can never fall through to the quiz welcome below.
          console.warn("[quiz-lead] calcom_pay_at_end: retired source, no WhatsApp sent");
          return;
        }

        // Queued in her row: /api/cron/payment-reminder sends it after the
        // delay unless she books first (lib/welcome-plan.ts). What follows is
        // the old instant send, kept for the one case where the stamp could
        // not be written.
        if (welcomeQueued) {
          console.log(`[quiz-lead] welcome queued leadId=${leadId || "(none)"}: the poll sends it after ${WELCOME_DELAY_MINUTES} min unless she books first`);
          return;
        }

        // The score is patternScore, the number she just saw on screen
        // (markers out of 7, shown as N/100), and markers is how many of the 7
        // her answers flagged. Never leadScore: that is a separate internal
        // lead-quality number, and sending it made the WhatsApp contradict the
        // page.
        const score = typeof payload.patternScore === "number" ? String(payload.patternScore) : "";
        const markers = typeof payload.markersHit === "number" ? String(payload.markersHit) : "";

        // Her result as the UTILITY template assessment_result_v1 when the
        // lead id, score and markers are all known; the marketing welcomes
        // only as config-error fallbacks. One chain, shared with the poll
        // (sendQuizResult in lib/whatsapp.ts). A transient failure does NOT
        // fall through: that would send a second template for a problem that
        // may be gone by the next attempt.
        // "Not right now" to the budget: her result, or nothing. Both
        // marketing fallbacks ask her to book (lib/decode-gate.ts).
        const { result: r, template: usedTemplate } = await sendQuizResult(
          phone, name, leadId, { score, markers }, Date.now(),
          { resultOnly: isMoneyGated(payload.gateOutcome) },
        );

        console.log(
          `[quiz-lead] ${usedTemplate} sent=${r.sent}` +
            (r.skipped ? ` skipped=${r.skipped}` : "") +
            (r.error ? ` error=${r.error}` : ""),
        );
      } catch (err) {
        console.error("[quiz-lead] welcome_lead threw (swallowed):", err instanceof Error ? err.message : String(err));
      }
    });
  }

  // An accepted submission gets exactly the reply it always got. The browser
  // reads botCheck only to hold back its own Meta Lead event. The owner's own
  // test also carries ownerTest: true, so his browser holds its Lead back too
  // (lib/quiz-lead-answer.ts); nobody else's reply has that key.
  return NextResponse.json(
    quizLeadAnswer({ botCheck: unverified ? UNVERIFIED : undefined, ownerTest: isOwnerRouting(metaRouting) }),
  );
}
