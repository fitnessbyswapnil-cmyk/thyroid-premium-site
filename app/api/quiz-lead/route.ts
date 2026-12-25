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
import { PLACEHOLDER_EMAIL, sendCAPIEvent, buildUserData, getClientIp, getUserAgent, getCookieFromReq } from "@/lib/server-tracking";
import { qualifiedLeadCustomData, quizCompleteCustomData } from "@/lib/meta-custom-data";
import { isOwnerRouting, metaRoutingFor } from "@/lib/owner-filter";
import { quizLeadAnswer } from "@/lib/quiz-lead-answer";
import { getSheetsClient, SHEET_NAME } from "../admin/_lib";
import { sendQuizResult } from "@/lib/whatsapp";
import { checkTurnstile, turnstileConfig, isInternalLeadCall, INTERNAL_LEAD_HEADER, UNVERIFIED } from "@/lib/turnstile";
import { offersBooking } from "@/lib/decode-gate";
import { WELCOME_DELAY_MINUTES } from "@/lib/welcome-plan";
import { saveBookingHint } from "@/lib/booking-hints";
import { pickClickIds } from "@/lib/click-ids";
import { fbcFirstSeen, wholeClickId } from "@/lib/fbc";
import { getLedgerDb } from "@/lib/ledger";
import { consentRow, recordConsent } from "@/lib/consent";
import { isIndianMobile, indianMobileDigits, phoneProblem } from "@/lib/phone-check";
import { CURRENCY, LEAD_VALUE } from '@/app/lib/pricing'
import { leadRowPayload, writeQuizLeadRow } from "@/lib/quiz-lead-row";
import { markLeadWritten, queuedReply, saveQuizLead } from "@/lib/lead-outbox";
import { isLeadIdShape } from "@/lib/lead-lookup";
import { againAnswers, planReopen, type Reopen } from "@/lib/timing-reopen";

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
  profession?: string; // her "What do you do?" answer, for the Profession column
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
   * to the budget question). Eligible sees the free booking; the other two see
   * their score and no booking. Absent for every other entry point.
   *
   * A gated lead is still a lead. She gets her row, her QuizComplete and her
   * WhatsApp score message (only the utility result, never a marketing
   * fallback that asks her to book). The stamp exists so the free-nudge cron
   * sends neither gated lead a nudge (lib/reminder-plan.ts).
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
  /**
   * The quiz gate's one box (lib/consent-wording.ts, kind "quiz_gate"): `true`
   * when she ticked it, with the version of the words her page showed. Only a
   * real `true` is recorded. A post without it is still saved as a lead (a
   * page left open from before the box existed must not lose her); it simply
   * leaves no consent row.
   */
  consent?: unknown;
  consentVersion?: unknown;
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
  // Same reason again: the record of the box she ticked at the quiz gate
  // (lib/consent.ts), written in after(). When she submitted, and the page the
  // form was on (the browser's Referer; the record keeps origin and path only).
  const submittedAt = Date.now();
  const submittedFrom = req.headers.get("referer");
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

  // Her number has to be one WhatsApp can reach: the same rule the quiz gate
  // applies in the browser (lib/phone-check.ts), so the two cannot disagree.
  // A number that fails it stops here: no bot check, no sheet row, no Meta
  // event, no WhatsApp. This only READS the number. What is written to her row
  // and hashed for Meta further down is payload.phone, exactly as before.
  const phoneDigits = indianMobileDigits(payload.phone);
  if (!isIndianMobile(phoneDigits)) {
    console.warn(`[quiz-lead] number refused (${phoneProblem(phoneDigits)}) leadId=${str(payload.leadId) || "(none)"}: nothing written, nothing sent`);
    return NextResponse.json({ error: "invalid_phone" }, { status: 400 });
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
  // What her "FBC" and "FBP" cells are written from (lib/click-ids, TRK-06),
  // decided here too: that one fbc, and the browser id her page sent, else
  // the cookie on this request. The sheet write below and the copy kept in D1
  // both carry this pair, so a row the timed run writes later holds the same
  // strings her events carried. Nothing about them is made again at that time.
  const clickIds = pickClickIds({
    fbc: [fbc],
    fbp: [payload.attribution?.fbp, cookieFbp],
  });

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

  // Her submission is stored in D1 first, then the sheet is tried (SEC-06,
  // lib/lead-outbox.ts). The sheet write itself is lib/quiz-lead-row.ts: the
  // header read, the column placer, her click-id cells and update-or-append
  // of her row, as before.
  //   written  the sheet has her. The D1 row is marked done, and its stored
  //            copy erased, once her answer has gone.
  //   kept     the sheet write failed and D1 has her. She gets her usual
  //            answer with queued: true added, everything below runs as it
  //            does for any saved lead, and the timed run writes her row
  //            (lib/lead-outbox-run.ts).
  //   lost     the sheet write failed and nothing could be stored (no
  //            database, no table, no answer): the same 500 as always.
  const rowAt = new Date();
  const saved = await saveQuizLead({
    db: await getLedgerDb(),
    leadId: str(payload.leadId),
    receivedAt: rowAt.getTime(),
    stored: { v: 1, at: rowAt.toISOString(), unverified, payload: leadRowPayload(payload), clickIds },
    write: async () => {
      const { sheets, sheetId } = await getSheetsClient();
      return writeQuizLeadRow({ sheets, sheetId, sheetName: SHEET_NAME, payload, unverified, at: rowAt.toISOString(), clickIds });
    },
  });
  if (saved.kind !== "written") console.error("[quiz-lead] sheet write failed:", saved.error);
  if (saved.kind === "lost") return NextResponse.json({ error: "sheet_write_failed" }, { status: 500 });
  const kept = saved.kind === "kept";
  if (saved.kind === "written") {
    welcomeQueued = saved.result.welcomeQueued;
    const outboxId = saved.outboxId;
    if (outboxId) {
      after(async () => {
        await markLeadWritten(await getLedgerDb(), outboxId, Date.now());
      });
    }
  } else {
    // Kept: her first message is never sent from here. Whether her row is
    // written with the welcome stamp is the timed run's switch
    // (lib/lead-outbox.ts outboxWelcomeOn); the poll stays the only sender.
    welcomeQueued = true;
    console.warn(`[quiz-lead] lead kept in D1, the timed run writes her row leadId=${str(payload.leadId) || "(none)"}`);
  }

  // The record of the box she ticked at the quiz gate (lib/consent.ts, kind
  // "quiz_gate"): the version of the words she saw, the time in IST and the
  // page, one row in the D1 ledger, beside her Leads row by lead id; her
  // number is kept only as the ledger's phone key. Written only when the post
  // says she ticked it (a real `true`). The quiz shows her no Terms, so no
  // Terms acceptance is written from here.
  //
  // Here, after the sheet write, so a lead that was not saved leaves no
  // record; outside the bot-check fence, because the row exists either way.
  // In after() so it never delays her score, and recordConsent never throws.
  // It reads nothing from Meta or WhatsApp and sends nothing.
  if (payload.consent === true) {
    after(async () => {
      const recorded = await recordConsent(
        await getLedgerDb(),
        await consentRow({
          leadId: str(payload.leadId),
          kind: "quiz_gate",
          granted: true,
          // The version her page showed. A post that names none stores
          // nothing: a tick without the words it was given to proves nothing.
          wordingVersion: payload.consentVersion ?? null,
          phone: str(payload.phone),
          now: submittedAt,
          pageUrl: submittedFrom,
          source: str(payload.source),
        }),
      );
      if (!recorded) console.warn(`[quiz-lead] quiz gate consent NOT recorded leadId=${str(payload.leadId) || "(none)"}`);
    });
  }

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
        // Gated, by budget or timing: her result, or nothing. Both
        // marketing fallbacks ask her to book (lib/decode-gate.ts).
        const { result: r, template: usedTemplate } = await sendQuizResult(
          phone, name, leadId, { score, markers }, Date.now(),
          { resultOnly: !offersBooking(payload.gateOutcome) },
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
  // (lib/quiz-lead-answer.ts); nobody else's reply has that key. A submission
  // kept in D1 for the timed run gets the same reply with queued: true added.
  return NextResponse.json(
    queuedReply(quizLeadAnswer({ botCheck: unverified ? UNVERIFIED : undefined, ownerTest: isOwnerRouting(metaRouting) }), kept),
  );
}

/**
 * PUT { leadId, budget, timing }: the two questions her day 30 message opens
 * again. Answers { outcome }: what the page may show her now.
 *
 * lib/timing-reopen decides. Only a lead stored as nurture_timing is changed:
 * her Budget, Timing and Gate Outcome cells, on every row that is hers. No row
 * is added, no welcome is queued, and no Lead or QuizComplete is sent: she is
 * the lead she already was. Nothing opens unless the write succeeded.
 *
 * If she now passes lib/ideal-client, QualifiedLead goes to Meta once, as
 * qlead_<leadId> through the ledger. It has no browser leg.
 */
export async function PUT(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { leadId?: unknown } | null;
  const leadId = typeof body?.leadId === "string" ? body.leadId.trim() : "";
  const answers = againAnswers(body);
  if (!isLeadIdShape(leadId) || !answers) return NextResponse.json({ error: "invalid_answers" }, { status: 400 });

  let plan: Reopen;
  try {
    const { sheets, sheetId } = await getSheetsClient();
    const read = async () => {
      const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `${SHEET_NAME}!A1:DZ` });
      return planReopen((res.data.values as string[][]) ?? [], leadId, answers, SHEET_NAME);
    };
    const first = await read();
    plan = first;
    if (plan.kind === "unknown") return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (plan.kind === "asis") return NextResponse.json({ outcome: plan.outcome });
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: { valueInputOption: "RAW", data: plan.cells },
    }).catch(async (err) => {
      // The write can land though its answer is lost: her row then holds this
      // outcome already. Anything else is a real failure.
      const now = await read();
      if (now.kind !== "asis" || now.outcome !== (first as { outcome?: string }).outcome) throw err;
    });
  } catch (err) {
    console.error("[quiz-lead] answers not saved:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: "not_saved" }, { status: 500 });
  }

  const { qualified, who, signals, outcome } = plan;
  if (qualified) {
    // Read now: the request is gone by the time after() runs.
    const clientIp = getClientIp(req);
    const userAgent = getUserAgent(req);
    let { fbc, fbp } = signals;
    try {
      fbc = getCookieFromReq(req, "_fbc") || fbc;
      fbp = getCookieFromReq(req, "_fbp") || fbp;
    } catch {
      /* unreadable cookies: the values on her row stay */
    }
    after(async () => {
      try {
        // His own test goes under his test code, or not at all.
        const routing = metaRoutingFor(who);
        if (!routing.send) return console.log(`[quiz-lead] QualifiedLead owner test, not sent leadId=${leadId}`);
        const r = await sendCAPIEvent("QualifiedLead", {
          eventId: `qlead_${leadId}`,
          sourceUrl: "https://www.swapnilumbarkarfitness.in/decode/quiz",
          userData: buildUserData({
            phone: who.phone, firstName: who.name.split(" ")[0] || "",
            email: who.email === PLACEHOLDER_EMAIL ? "" : who.email,
            externalId: signals.externalId, fbc, fbp, clientIp, userAgent, country: "in",
          }),
          customData: qualifiedLeadCustomData(),
          ...(routing.testCode ? { testCode: routing.testCode } : {}),
        });
        console.log(`[quiz-lead] QualifiedLead leadId=${leadId} result=${JSON.stringify(r).slice(0, 160)}`);
      } catch (e) {
        console.error("[quiz-lead] QualifiedLead failed (swallowed):", e instanceof Error ? e.message : String(e));
      }
    });
  }
  return NextResponse.json({ outcome });
}
