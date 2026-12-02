"use client";

/**
 * The /decode qualifier — the owner's eleven Cal.com booking questions, asked
 * one per screen with a tap for every answer, plus the blood-report question
 * that ROUTES rather than filters. Twelve taps, no typing.
 *
 * Two scores come out of the same answers and go to different people:
 *
 *  - The PATTERN score is hers. "6 of 7 markers of a stalled metabolism" is
 *    true from what she just tapped, is defensible from a coach (it is not a
 *    diagnosis and does not sound like one), and is what the session attaches
 *    to: the session reads her report to find which markers already happened.
 *  - The LEAD score is his. lib/lead-scoring's scoreLead() has fed the CRM for
 *    months and expects its own option labels, so the answers are mapped into
 *    those labels before scoring and the result rides to the sheet as
 *    leadScore / leadTier through the existing /api/quiz-lead post.
 *
 * Free-text Cal questions ("in your own words", city, profession) are tap
 * lists here on purpose — typing on a phone at question nine is where quizzes
 * die. The four "what happens" options are the four patterns that appear in
 * the recorded calls, and the first is a booking-form answer verbatim.
 *
 * BOOK, NO PAYMENT (owner decision, 23-Sep-2026). This used to read
 * "pay-then-book, not book-then-pay", and argued that a free slot fires
 * Schedule before any money moves, fills the calendar with people who never
 * pay, and defeats the only reason the fee exists. That reasoning is not wrong,
 * it was outweighed: the Rs 299 was filtering out women who would have come,
 * and the competitor this page is benchmarked against sells the same call with
 * no fee at all. So the fee is off the cold path. The quiz's timing gate does
 * not filter either: since D7 (28-Nov-2026) a "not now" answer changes how the
 * booking is framed and which WhatsApp nudge follows, never whether she may
 * book. See lib/decode-gate.ts.
 *
 * What that means in code: ScheduleClient still captures the lead, still fires
 * Lead, still writes the sheet row and NATIVE_BOOKING_KEY, and then goes
 * straight to /session-booked. No InitiateCheckout, no Cashfree order, no
 * orderId — and because /session-booked only mints a Purchase when it can
 * resolve an order id, a free booking correctly reports no revenue. Schedule
 * and QualifiedSchedule are unchanged; both come from /api/cal-webhook.
 *
 * The payment path is gone, not bypassed: /complete-payment, /schedule and the
 * order route were retired in #216 (code in retired/2026-11/), and on 30-Nov
 * ScheduleClient lost its paid leg and the `free` switch that skipped it. The
 * resume screen no longer has a "your payment is received" branch either: the
 * sheet's Paid flag now means a programme payment (D6), not a call fee.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { generateEventId, pushDL, trackLead } from "@/app/lib/analytics";
import { clarityTag, leadTierTag } from "@/app/lib/clarity";
import { persistUserIdentity } from "@/app/components/tracking/UserIdentityTracker";
import { getUtmParams, getFbclid, getVisitorId, getFbc, getFbp } from "@/lib/tracking";
import ScoreReport, { NextSteps } from "./ScoreReport";
import { useTurnstile, TurnstileBox, postWithBotCheck, leadCounted, loadTurnstile } from "@/app/components/TurnstileWidget";
import { scoreLead } from "@/lib/lead-scoring";
import {
  PARTNER_ON_CALL_OPTIONS,
  PARTNER_ON_CALL_QUESTION,
  needsPartnerQuestion,
  partnerOnCallValue,
} from "@/lib/decode-commitment";
import {
  NURTURE_INSTAGRAM_URL,
  gateOutcome,
  isNurtureGated,
  normalizeGateOutcome,
  type GateOutcome,
} from "@/lib/decode-gate";
import ScheduleClient from "@/app/schedule/ScheduleClient";

type Q = { id: string; q: string; options: string[] };

// ORDER IS DELIBERATE, and it is not the order these were written in.
//
// Question 1 used to be "What is your age?" — the weakest opener available. It
// reads as a form, asks for nothing she has to recognise in herself, and gives
// her nothing back for the first tap. It now opens on how long the weight has
// been stuck: she sees her own story in one tap, and a long plateau is also
// the strongest qualifying signal in the whole set, so it arrives first.
//
// The shape of the rest: easy, self-recognising questions first; the two she
// may not want to answer — budget and who decides about money — in the second
// half, after she has invested nine taps and has something to finish.
//
// NOTHING HERE IS POSITIONAL. Scoring matches on id (lib/lead-score.ts), the
// sheet writes by key (lib/lead-sheet.ts), the timing gate reads a.timing, and
// the partner follow-up tests q.id === "decision". So this array can be
// reordered freely, and the wording and options must NOT be edited to suit an
// order — every option label is a stored value and a scoring weight.
const QUESTIONS: Q[] = [
  // Also offered on /decode as a one-tap start (./first-question.ts). A test
  // holds the two copies identical; change both or neither.
  {
    id: "stuck",
    q: "How long has your weight been stuck?",
    options: ["Less than 6 months", "6 months to 1 year", "1 to 3 years", "More than 3 years"],
  },
  {
    id: "pattern",
    q: "What happens when you try to lose weight?",
    options: [
      "I eat less, and the weight still goes up",
      "A little comes off, then it stops",
      "It comes off, then comes straight back",
      "I lose motivation on my own",
    ],
  },
  {
    id: "diagnosis",
    q: "Has a doctor told you that you have a thyroid problem?",
    options: [
      "Yes, hypothyroid and on medication",
      "Yes, hypothyroid but not on medication",
      "Not tested, but I think so",
      "No",
    ],
  },
  { id: "age", q: "What is your age?", options: ["Under 30", "30 to 35", "36 to 40", "41 to 50", "Over 50"] },
  {
    id: "goal",
    q: "How much weight do you want to lose?",
    options: ["Under 5 kg", "5 to 10 kg", "10 to 15 kg", "15 to 20 kg", "More than 20 kg"],
  },
  {
    id: "report",
    q: "Do you have a blood test report?",
    options: ["Yes, from the last 6 months", "Yes, but it is older", "No, I have not done one"],
  },
  {
    id: "tried",
    q: "Have you ever paid a coach, dietitian or programme for this?",
    options: ["No, never", "Yes, under ₹10,000", "Yes, ₹10,000 to ₹25,000", "Yes, more than ₹25,000"],
  },
  {
    id: "city",
    q: "Which city do you live in?",
    options: ["Delhi NCR", "Mumbai", "Bengaluru", "Hyderabad", "Pune", "Chennai", "Kolkata", "Ahmedabad", "Kerala", "Somewhere else"],
  },
  {
    id: "profession",
    q: "What do you do?",
    options: [
      "Homemaker",
      "Corporate / IT professional",
      "Business owner / entrepreneur",
      "Doctor / healthcare",
      "Teacher / educator",
      "Something else",
    ],
  },
  {
    id: "budget",
    q: "This is a paid programme. How much can you invest to fix this properly?",
    options: ["I can invest ₹50,000", "I can invest ₹30,000", "I can invest ₹15,000", "I'll decide on the call"],
  },
  {
    id: "decision",
    q: "If you decide to go ahead, are you the one who decides about the money?",
    options: ["Yes, I decide on my own", "No, I need to discuss it with my spouse or family"],
  },
  {
    id: "timing",
    q: "If we find your blocker, when would you want to start?",
    options: ["This week", "This month", "In a month or two", "Just exploring for now"],
  },
];

type A = Record<string, string>;

/** Her seven markers. Each is TRUE from a tap she made — nothing inferred. */
function markers(a: A): { label: string; hit: boolean }[] {
  const diagnosed = a.diagnosis?.startsWith("Yes");
  const onMeds = a.diagnosis === "Yes, hypothyroid and on medication";
  const stuckLong = a.stuck === "1 to 3 years" || a.stuck === "More than 3 years";
  const eatLess = a.pattern === "I eat less, and the weight still goes up" || a.pattern === "A little comes off, then it stops";
  const paid = !!a.tried && a.tried !== "No, never";
  const big = a.goal === "10 to 15 kg" || a.goal === "15 to 20 kg" || a.goal === "More than 20 kg";
  const forty = a.age === "41 to 50" || a.age === "Over 50";
  return [
    { label: "A thyroid diagnosis", hit: !!diagnosed },
    { label: "Weight stuck even on the tablet", hit: onMeds },
    { label: "Stuck for more than a year", hit: stuckLong },
    { label: "Eating less did not move it", hit: eatLess },
    { label: "Already paid for help that did not hold", hit: paid },
    { label: "Ten kilos or more to lose", hit: big },
    { label: "In the age band where thyroid and hormones shift together", hit: forty },
  ];
}

/** Map the tap labels onto the labels lib/lead-scoring has always expected. */
function toLeadAnswers(a: A) {
  const diagnosis =
    a.diagnosis?.startsWith("Yes") ? "Yes — hypothyroidism"
    : a.diagnosis === "Not tested, but I think so" ? "Yes — not sure which type" : "No";
  const duration =
    a.stuck === "1 to 3 years" || a.stuck === "More than 3 years" ? "Over a year"
    : a.stuck === "6 months to 1 year" ? "6–12 months" : "Under 6 months";
  const challenge =
    a.pattern === "I eat less, and the weight still goes up" || a.pattern === "A little comes off, then it stops"
      ? "The weight won't move, no matter what I do" : a.pattern ?? "";
  return {
    investment: a.budget ?? "",
    timing: a.timing ?? "",
    diagnosis,
    duration,
    goal: "Lose the stubborn weight",
    challenge,
    tried: a.tried && a.tried !== "No, never" ? ["Paid coach or programme"] : [],
    profession: a.profession ?? "",
    // Scored as metro or not (lib/lead-scoring ICP fit, lib/ideal-client).
    city: a.city ?? "",
  };
}

/**
 * Remembering the gate outcome is what keeps browser Back, a reload and the
 * WhatsApp resume link showing a "not now" woman the same no-rush screen she
 * was given, rather than the version written for a woman starting this week.
 * The live answers decide on the way through; this only has to survive the
 * page going away and coming back.
 *
 * Keyed by leadId so one device can hold more than one, and every access is
 * wrapped: a browser in private mode throws on the accessor itself, and that
 * must cost her nothing.
 */
const GATE_MEMORY_KEY = "decode_gate_outcome";

function rememberGateOutcome(leadId: string, outcome: GateOutcome) {
  try {
    window.localStorage.setItem(GATE_MEMORY_KEY, JSON.stringify({ leadId, outcome }));
  } catch { /* private mode, quota, no window */ }
}

function recallGateOutcome(leadId: string): GateOutcome | "" {
  try {
    const raw = window.localStorage.getItem(GATE_MEMORY_KEY);
    if (!raw) return "";
    const v = JSON.parse(raw) as { leadId?: string; outcome?: string };
    if (!v || v.leadId !== leadId) return "";
    return normalizeGateOutcome(v.outcome);
  } catch { return ""; }
}

/** `autostart`: begin at question 1. Used by /decode/quiz, where the CTA she
 *  just tapped WAS the intro — a second "start" screen would be a second ask. */
export default function DecodeQuiz({ autostart = false }: { autostart?: boolean } = {}) {
  const [i, setI] = useState(autostart ? 0 : -1);
  // The gate: name + WhatsApp number after the last question and BEFORE the
  // score. Every completer becomes a lead the WhatsApp sequence can reach and a
  // Lead event Meta can learn from; before this, a woman who saw her score and
  // left was invisible.
  const [gate, setGate] = useState<{ name: string; phone: string }>({ name: "", phone: "" });
  const [gateErr, setGateErr] = useState("");
  const [gateBusy, setGateBusy] = useState(false);
  // The privacy policy opens INSIDE the quiz, never as a navigation. Her
  // answers live only in this component's state until the gate is submitted,
  // and the in-app browsers Meta traffic arrives in (Instagram, Facebook) have
  // no second tab: a new-tab link there can replace this page, and every answer
  // goes with it. The iframe mounts only while the dialog is open, so /privacy,
  // and the PageView its layout fires, loads on a tap and never on every gate
  // view. lib/decode-privacy.test.ts holds both of those in place.
  const privacyRef = useRef<HTMLDialogElement>(null);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [leadId, setLeadId] = useState("");
  // The Lead event id minted for THIS lead, kept so a resubmit can reuse it
  // rather than mint a second Lead for the same woman.
  const leadEventIdRef = useRef("");
  const [resumeScore, setResumeScore] = useState<number | null>(null);
  // First name only: /api/leads/[leadId] hands out nothing else, so a resume
  // link never carries her number or email to whoever holds it. She retypes
  // her number on the booking step.
  const [resumeInit, setResumeInit] = useState<{ name?: string } | undefined>(undefined);
  // What the resume link needs to know before it offers her a booking again:
  // she may already hold a slot. Paid is deliberately NOT read (and
  // /api/lead-status no longer returns it): the call is free, and Paid=Y on
  // her row now means a programme payment (D6), so it says nothing about
  // whether she has booked this call.
  const [already, setAlready] = useState<{ sessionDate: string } | null>(null);
  // Set only when a resume link reopens the page for a lead this device has
  // already seen gated out. The fresh run derives the same thing from a.timing.
  const [remembered, setRemembered] = useState<GateOutcome | "">("");

  // Resume link from WhatsApp: /decode/quiz?leadId=<id>&s=<score> reopens the
  // checkout prefilled with the score shown — nothing asked twice.
  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      const id = q.get("leadId") || q.get("lead") || "";
      if (!id) return;
      const sc = Number(q.get("s"));
      setLeadId(id);
      if (Number.isFinite(sc) && sc >= 0 && sc <= 100) setResumeScore(sc);
      fetch(`/api/leads/${encodeURIComponent(id)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { firstName?: string } | null) => { if (d?.firstName) setResumeInit({ name: d.firstName }); })
        .catch(() => {});
      // Booked already? Then the booking must not be offered again.
      // Failure is silent on purpose: an unknown state falls through to the
      // normal booking rather than telling her something wrong.
      fetch(`/api/lead-status?leadId=${encodeURIComponent(id)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { booked?: boolean; sessionDate?: string; gate?: string } | null) => {
          if (d?.booked) setAlready({ sessionDate: d.sessionDate ?? "" });
          // The sheet outranks this device: a resume link opened on another
          // phone must show her the no-rush screen she was given. Nothing here
          // can turn "not now" back into eligible, only the other way.
          if (d && isNurtureGated(d.gate)) {
            setRemembered("nurture_timing");
            rememberGateOutcome(id, "nurture_timing");
          }
        })
        .catch(() => {});
      setA((prev) => ({ ...prev, report: "Yes, from the last 6 months" }));
      // Her answers are gone on a fresh load, so a.timing cannot be consulted.
      // Without this the resume link would show the "book now" framing to
      // exactly the woman who said she is not starting yet.
      setRemembered(recallGateOutcome(id));
      setI(QUESTIONS.length + 1);
    } catch { /* no window */ }
  }, []);
  useEffect(() => {
    if (autostart) {
      pushDL({ event: "decode_quiz_start" });
      clarityTag("funnel_stage", "quiz_started");
    }
  }, [autostart]);
  // Bot check on the gate. Inert unless NEXT_PUBLIC_TURNSTILE_SITE_KEY was set
  // at build time. The script starts loading with the quiz so the invisible
  // check has finished long before she reaches the gate; the widget itself
  // mounts only on the gate screen.
  const bot = useTurnstile("decode_gate");
  useEffect(() => { void loadTurnstile(); }, []);
  const [a, setA] = useState<A>({});

  const pick = useCallback(
    (q: Q, value: string) => {
      setA((prev) => {
        const next = { ...prev, [q.id]: value };
        // She tapped Back and changed the decision question to "I decide on my
        // own": the follow-up
        // disappears, so its answer has to go with it. Leaving it behind would
        // record a partner for a woman the question was never put to.
        if (q.id === "decision" && !needsPartnerQuestion(value)) delete next.partner;
        return next;
      });
      pushDL({ event: "decode_quiz_answer", quiz_step: String(i + 1), quiz_question: q.id });
      // The commitment follow-up opens UNDERNEATH the decision question rather
      // than on a screen of its own, so the progress bar does not jump and the
      // quiz does not get longer for the woman who triggers it. Holding
      // position here is what makes that inline reveal possible.
      if (q.id === "decision" && needsPartnerQuestion(value)) return;
      setI((n) => n + 1);
    },
    [i],
  );

  // One-tap start from /decode (26-Nov): the page's first-question buttons
  // submit ?stuck=<option>. Recorded through pick() itself, so it is the same
  // state change and the same decode_quiz_answer event as tapping it here; an
  // unknown value is ignored and she simply starts at question 1. The param is
  // then dropped so a refresh cannot answer it twice.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !autostart || i !== 0) return;
    prefilled.current = true;
    const first = QUESTIONS[0];
    const v = new URLSearchParams(window.location.search).get(first.id);
    if (!v || !first.options.includes(v)) return;
    window.history.replaceState(null, "", window.location.pathname);
    pick(first, v);
  }, [autostart, i, pick]);

  /** The follow-up's answer. It gates nothing: all three advance identically.
   *  Deliberately not wrapped in useCallback — the compiler already declines to
   *  optimise this component, and a second unpreservable memo just adds noise. */
  const pickPartner = (label: string) => {
    setA((prev) => ({ ...prev, partner: label }));
    pushDL({ event: "decode_quiz_answer", quiz_step: String(i + 1), quiz_question: "partner_on_call" });
    setI((n) => n + 1);
  };

  const atGate = i === QUESTIONS.length; // answered everything, number not yet given
  const done = i > QUESTIONS.length;      // gate passed, or resumed
  // The timing gate. The two "not now" answers to the timing question reach
  // the SAME free booking as everyone else, framed as no rush (D7); every other
  // answer, including an unanswered timing question, is eligible.
  // Budget and the decision-maker are deliberately NOT inputs here.
  const gatedOut =
    done && (remembered === "nurture_timing" || gateOutcome(a.timing) === "nurture_timing");
  useEffect(() => {
    if (done) window.dispatchEvent(new Event("decode-quiz-done"));
  }, [done]);
  useEffect(() => {
    if (gatedOut && !already) pushDL({ event: "decode_gate_nurture_timing" });
  }, [gatedOut, already]);

  const hasReport = a.report?.startsWith("Yes");
  const ms = done ? markers(a) : [];
  const hits = ms.filter((m) => m.hit).length;
  // Out of 100, as asked. Seven equally-weighted markers; the list under the
  // number shows exactly which taps produced it, so it never reads as a
  // black box.
  const score100 = resumeScore ?? Math.round((hits / 7) * 100);
  const lead = done ? scoreLead(toLeadAnswers(a)) : null;
  // Back from the WhatsApp link she has her score but not her taps, so the
  // count is read back off the score (seven equal markers) rather than shown
  // as "0 of 7" under a number that says otherwise.
  const shownHits = resumeScore != null ? Math.round((resumeScore / 100) * 7) : hits;
  const booking = done && !already && !gatedOut;
  // "Not now": the same booking, offered without the push (D7).
  const notNow = done && !already && gatedOut;
  const meaning = notNow ? (
    <>You said you are starting a little further out, and that is fine. The session is free whenever you book it. If you would like to know what is behind these signs before you start, the booking is right below.</>
  ) : !booking ? undefined : hasReport ? (
    score100 >= 57
      ? <>Most women who score this high have the answer sitting in a report that was read as &ldquo;normal&rdquo;. In 60 minutes I read yours line by line and tell you <strong>which</strong> of these signs are real, and <strong>what to change first</strong>.</>
      : <>Your report will show which of these are real and which are not. That is the whole job of the session. And if the answer is that you do not need me, you will hear that too.</>
  ) : (
    <>You do not have a blood report yet, and that is fine. In the session I tell you <strong>exactly which tests to get</strong> and why, and we work from your answers until the results are in.</>
  );

  const submitGate = useCallback(async () => {
    if (gateBusy) return;
    const digits = gate.phone.replace(/\D/g, "");
    const phone10 = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    if (!gate.name.trim()) { setGateErr("Please enter your name"); return; }
    if (phone10.length !== 10) { setGateErr("Enter a 10-digit WhatsApp number"); return; }
    setGateErr(""); setGateBusy(true);
    // She can reach this gate twice: the Back button on the score screen
    // returns here. A second submit must CORRECT the lead she already has,
    // never mint a second one. Reusing the id makes /api/quiz-lead merge her
    // existing row, and makes both QuizComplete (quiz_<leadId>) and Lead
    // reuse event ids the ledger has already marked sent, so the resend is
    // skipped before any network call and Meta still sees exactly one.
    const resubmit = !!leadId;
    const id = leadId || `dq_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const firstName = gate.name.trim().split(/\s+/)[0] || "";
    const msNow = markers(a); const hitsNow = msNow.filter((m) => m.hit).length;
    const scoreNow = Math.round((hitsNow / 7) * 100);
    const leadNow = scoreLead(toLeadAnswers(a));
    // Decided here, once, from the answers she actually gave, and remembered on
    // the device before anything else can fail. A gated-out lead still posts,
    // still fires QuizComplete and still gets her WhatsApp score message: the
    // gate decides what SHE is shown next, not whether she is a lead.
    const outcome = gateOutcome(a.timing);
    rememberGateOutcome(id, outcome);
    persistUserIdentity({ first_name: firstName, phone: phone10 });
    // Bot check off: Lead fires here, exactly as it always has. Bot check on:
    // Lead waits for the server's verdict below, because a submission the
    // server could not verify must not reach Meta as a Lead.
    const leadUser = { first_name: firstName, phone: phone10, email: "" };
    // Minted HERE, before either leg fires, and handed to both: the pixel below
    // and the server Lead that /api/quiz-lead sends. Same event_name, same
    // event_id, so Meta keeps one. Without a shared id the server leg would be
    // a second Lead rather than a backup for the same one.
    const leadEventId = (resubmit && leadEventIdRef.current) || generateEventId("lead");
    leadEventIdRef.current = leadEventId;
    if (!bot.enabled && !resubmit) trackLead(leadUser, leadEventId);
    pushDL({ event: "decode_gate_submitted" });
    // The real _fbc / _fbp cookies, not just fbclid. QuizComplete scored 4.8
    // on Event Match Quality against Lead's 9.3 because it was reaching Meta
    // with four keys instead of nine — no click id, no browser id, no IP, no
    // user agent. Those last two the server adds; these two only exist here.
    const utms = getUtmParams(); const fbclid = getFbclid(); const visitorId = getVisitorId();
    const fbcCookie = getFbc(); const fbpCookie = getFbp();
    let counted = true;
    try {
      // With the bot check off this is the same single fetch, byte for byte.
      const res = await postWithBotCheck(bot, "/api/quiz-lead", {
        leadId: id, name: gate.name.trim(), phone: phone10, email: "", leadEventId,
        city: a.city ?? "", age: a.age ?? "", diagnosis: a.diagnosis ?? "", onMedication: a.diagnosis ?? "",
        struggleDuration: a.stuck ?? "", biggestChallenge: a.pattern ?? "", triedBefore: a.tried ?? "",
        amountSpent: a.tried && a.tried !== "No, never" ? a.tried.replace("Yes, ", "") : "",
        goal: a.goal ?? "", budget: a.budget ?? "", timing: a.timing ?? "", decisionMaker: a.decision ?? "",
        partnerOnCall: partnerOnCallValue(a.decision, a.partner),
        gateOutcome: outcome,
        symptoms: `Report: ${a.report ?? "—"} | Work: ${a.profession ?? "—"} | Pattern score: ${scoreNow}/100 (${hitsNow}/7)`,
        leadScore: leadNow.score, leadTier: leadNow.tier,
        patternScore: scoreNow, markersHit: hitsNow, decidesAlone: a.decision === "Yes, I decide on my own",
        source: "decode_quiz",
        attribution: { ...utms, ...(fbclid && { fbclid }), ...(visitorId && { visitor_id: visitorId }), ...(fbcCookie && { fbc: fbcCookie }), ...(fbpCookie && { fbp: fbpCookie }) },
      });
      if (bot.enabled) counted = await leadCounted(res);
    } catch { /* score is shown regardless; the row write is best-effort */ }
    if (bot.enabled && counted && !resubmit) trackLead(leadUser, leadEventId);
    setLeadId(id); setGateBusy(false); setI((n) => n + 1);
    // Clarity session tags (app/lib/clarity): the stage and the quality tier
    // only, never her answers, so recordings can be filtered to ideal clients.
    clarityTag("funnel_stage", "quiz_completed");
    const tierTag = leadTierTag(leadNow.tier);
    if (tierTag) clarityTag("lead_tier", tierTag);
  }, [a, gate, gateBusy, bot, leadId]);

  if (i === -1) {
    return (
      <Shell>
        <p className="section-label">Start here</p>
        <h2 className="section-title mx-auto text-balance">Twelve questions. About forty seconds.</h2>
        <p className="mx-auto mt-3 max-w-[540px] text-[length:var(--fs-xs)] leading-[var(--lh-body)] text-[var(--t2)]">
          No typing. Just tap. At the end you get your score, and I tell you what to do next.
        </p>
        <button
          type="button"
          onClick={() => { pushDL({ event: "decode_quiz_start" }); clarityTag("funnel_stage", "quiz_started"); setI(0); }}
          className="cta-button mx-auto mt-7"
          style={{ maxWidth: "24rem" }}
        >
          Get my score
          <span className="cta-sub">Free. Nothing to fill in.</span>
        </button>
      </Shell>
    );
  }

  if (atGate) {
    return (
      <Shell>
        <p className="section-label">Last step before your score</p>
        <h2 className="section-title mx-auto text-balance">Where should I send it?</h2>
        <p className="mx-auto mt-3 max-w-[520px] text-[length:var(--fs-xs)] leading-[var(--lh-body)] text-[var(--t2)]">
          Your score shows here now. I also WhatsApp it to you, with the one thing to do next.
        </p>
        <div className="mx-auto mt-6 w-full max-w-[420px] text-left">
          <label className="block text-[length:var(--fs-3xs)] font-medium text-[var(--t1)]" htmlFor="gate-name">Your name</label>
          <input id="gate-name" value={gate.name} onChange={(e) => setGate((g) => ({ ...g, name: e.target.value }))} placeholder="First name" autoComplete="given-name"
            className="mt-1 w-full rounded-lg bg-white px-4 py-3 text-[length:var(--fs-xs)] text-[var(--t1)]" style={{ border: "1.5px solid var(--border-strong)" }} />
          <label className="mt-4 block text-[length:var(--fs-3xs)] font-medium text-[var(--t1)]" htmlFor="gate-phone">WhatsApp number</label>
          <div className="mt-1 flex">
            <span aria-hidden="true" className="flex items-center rounded-l-lg bg-white px-3 text-[length:var(--fs-2xs)] text-[var(--t2)]" style={{ border: "1.5px solid var(--border-strong)", borderRight: 0 }}>+91</span>
            <input id="gate-phone" value={gate.phone} onChange={(e) => setGate((g) => ({ ...g, phone: e.target.value }))} placeholder="10-digit mobile" inputMode="numeric" autoComplete="tel"
              className="w-full rounded-r-lg bg-white px-4 py-3 text-[length:var(--fs-xs)] text-[var(--t1)]" style={{ border: "1.5px solid var(--border-strong)" }} />
          </div>
          {gateErr && <p className="mt-2 text-[length:var(--fs-3xs)]" style={{ color: "var(--red-cta)" }}>{gateErr}</p>}
          <TurnstileBox bot={bot} hint="One quick check. Tap the box to see your score." hintColor="var(--t2)" />
          <button type="button" onClick={submitGate} disabled={gateBusy} className="cta-button mt-5 w-full" style={{ opacity: gateBusy ? 0.7 : 1 }}>
            {gateBusy ? "One moment…" : "Show my score"}
            <span className="cta-sub">I&rsquo;ll WhatsApp your score. No spam, reply stop any time.</span>
          </button>
          <p className="mt-3 text-center text-[length:var(--fs-3xs)] leading-[var(--lh-body)] text-[var(--t2)]">
            How I use your answers and your number:{" "}
            <a
              href="/privacy"
              target="_blank"
              rel="noopener"
              onClick={(e) => {
                const d = privacyRef.current;
                // No <dialog> support: let the link open the policy in a new tab.
                if (!d || typeof d.showModal !== "function") return;
                e.preventDefault();
                setPrivacyOpen(true);
                d.showModal();
              }}
              /* Colour and underline in style: globals.css resets every link
                 with an unlayered rule that beats any Tailwind utility, which
                 left this link looking exactly like the sentence around it. */
              className="py-2 font-medium"
              style={{ color: "var(--t1)", textDecoration: "underline", textUnderlineOffset: "2px" }}
            >
              Privacy policy
            </a>
          </p>
          <dialog
            ref={privacyRef}
            aria-label="Privacy policy"
            onClose={() => setPrivacyOpen(false)}
            onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
            /* m-auto is what centres a modal <dialog>. Tailwind's preflight
               zeroes every margin, which pins it to the top-left corner. */
            className="m-auto w-[min(40rem,calc(100vw-2rem))] overflow-hidden rounded-2xl bg-white p-0 backdrop:bg-black/60"
          >
            {privacyOpen && <iframe src="/privacy" title="Privacy policy" className="block h-[70vh] w-full border-0" />}
            <form method="dialog" className="p-3">
              <button type="submit" className="w-full rounded-lg bg-white py-3 text-[length:var(--fs-xs)] font-bold text-[var(--t1)]" style={{ border: "1.5px solid var(--border-strong)" }}>
                Close
              </button>
            </form>
          </dialog>
        </div>
      </Shell>
    );
  }

  if (done) {
    // Every booking on this screen, eligible or "not now", carries the same
    // answers into the same sheet columns.
    const bookingAnswers = {
      age: a.age ?? "",
      diagnosis: a.diagnosis ?? "",
      onMedication: a.diagnosis ?? "",
      struggleDuration: a.stuck ?? "",
      goal: a.goal ?? "",
      biggestChallenge: a.pattern ?? "",
      triedBefore: a.tried ?? "",
      amountSpent: a.tried && a.tried !== "No, never" ? a.tried.replace("Yes, ", "") : "",
      budget: a.budget ?? "",
      timing: a.timing ?? "",
      decisionMaker: a.decision ?? "",
      city: a.city ?? "",
      // No Profession column in the sheet; it rides with the report answer.
      symptoms: `Report: ${a.report ?? "—"} | Work: ${a.profession ?? "—"} | Pattern score: ${score100}/100 (${hits}/7)`,
      leadScore: lead?.score,
      leadTier: lead?.tier,
    };
    return (
      <Shell>
        <p className="section-label">Your score</p>
        <ScoreReport
          name={resumeInit?.name || gate.name}
          score100={score100}
          hits={shownHits}
          markers={resumeScore == null ? ms : null}
          meaning={meaning}
          next={
            booking ? { href: "#next-step", label: "Book my free session", sub: "Your next step \u00b7 about a minute" }
              : notNow ? { href: "#next-step", label: "Book my free session", sub: "No rush \u00b7 whenever it suits you" }
              : undefined
          }
        />

        {already ? (
          // Already booked (her resume link, after she booked). No link to
          // cal.com from here (C6): a bare cal.com page would book a second
          // call with no leadId. Her own reschedule and cancel links are in
          // her Cal.com confirmation email, so that is where this points.
          <div className="mx-auto mt-8 max-w-[560px] rounded-2xl p-6 text-left"
               style={{ background: "var(--p-subtle)", border: "1.5px solid var(--p-border)" }}>
            {/* Booked is the only "already" state. The paid-but-not-booked
                branch ("Your payment is already received" plus a raw cal.com
                link) is gone: the call is free (D1), and since #194 Paid = Y
                marks a programme client, so that branch told a programme
                payer her consultation was "already paid". */}
            <p className="text-[length:var(--fs-lg)] font-bold text-[var(--t1)]">
              You are already booked.
            </p>
            <p className="mt-2 text-[length:var(--fs-2xs)] leading-[var(--lh-body)] text-[var(--t2)]">
              Your Thyroid Root Cause Session is confirmed: 60 minutes, one to one with Swapnil.
              {already.sessionDate ? <> Your slot: <strong>{already.sessionDate}</strong>.</> : null}
            </p>
            <p className="mt-3 text-[length:var(--fs-2xs)] leading-[var(--lh-body)] text-[var(--t2)]">
              Nothing more to book. Before we speak, send your latest
              thyroid report (TSH, T3, T4) on WhatsApp. I read every report before the call.
            </p>
            <p className="mt-3 text-[length:var(--fs-3xs)] leading-[var(--lh-body)] text-[var(--t2)]">
              Need to change or cancel it? Use the link in your Cal.com confirmation email.
            </p>
          </div>
        ) : gatedOut ? (
          // "Not now" (D7): she said she is starting a month or two out, or is
          // just exploring. She gets the same free booking as every other
          // woman, framed as no rush, and a way to follow along if she is not
          // booking today. The webinar this used to send her to is retired,
          // and nothing on this screen links to it.
          <>
            <NextSteps hasReport={!!hasReport} noRush />
            <div className="mt-6 text-left">
              <ScheduleClient
                wrapper="div"
                eyebrow="Step 1 of 3"
                heading="Pick your time"
                subheading="Check your name and number. Your calendar opens next, with them already filled in. Free, no card."
                ctaLabel={"Book my free session"}
                ctaBg="var(--clinic-petrol)"
                rationaleTitle="Not starting yet?"
                rationaleBody="That is fine. You do not have to be starting this week to book. One free hour tells you what your answers point to and what to do first, so when you do start, you start on the right thing."
                presetThyroid={a.diagnosis || "Yes, hypothyroid and on medication"}
                existingLeadId={leadId || undefined}
                initial={resumeInit ?? { name: gate.name, phone: gate.phone }}
                extraAnswers={bookingAnswers}
              />
            </div>
            <div
              className="mx-auto mt-8 max-w-[560px] rounded-2xl p-6 text-center"
              style={{ background: "var(--p-subtle)", border: "1.5px solid var(--p-border)" }}
            >
              <p className="text-[length:var(--fs-xs)] font-bold text-[var(--t1)]">Not booking today?</p>
              <p className="mt-2 text-[length:var(--fs-2xs)] leading-[var(--lh-body)] text-[var(--t2)]">
                Follow along on Instagram in the meantime. Your score is on its way to you on
                WhatsApp as well, so you keep it.
              </p>
              {/* Colour and underline in style: globals.css resets every link
                  with an unlayered rule that beats any Tailwind utility. A new
                  tab, so the score and the booking stay where she left them. */}
              <a
                href={NURTURE_INSTAGRAM_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex items-center justify-center px-3 text-[length:var(--fs-2xs)] font-bold"
                style={{ minHeight: 44, color: "var(--p500)", textDecoration: "underline", textUnderlineOffset: "2px" }}
              >
                Follow @heal_thyroid_with_swapnil on Instagram
              </a>
            </div>
          </>
        ) : hasReport ? (
          <>
            <NextSteps hasReport />
            <div className="mt-6 text-left">
              <ScheduleClient
                wrapper="div"
                eyebrow="Step 1 of 3"
                heading="Pick your time"
                subheading="Check your name and number. Your calendar opens next, with them already filled in. Free, no card."
                ctaLabel={"Book my free session"}
                ctaBg="var(--clinic-petrol)"
                rationaleTitle="Why it is free"
                rationaleBody="I would rather the money was never the reason you did not come. Bring your report and turn up on time, that is the whole price. Only a few slots open each week, and I read every report before the call."
                presetThyroid={a.diagnosis || "Yes, hypothyroid and on medication"}
                existingLeadId={leadId || undefined}
                initial={resumeInit ?? { name: gate.name, phone: gate.phone }}
                extraAnswers={bookingAnswers}
              />
            </div>
          </>
        ) : (
          <>
            <NextSteps hasReport={false} />
            <div className="mt-6 text-left">
              <ScheduleClient
                wrapper="div"
                eyebrow="Step 1 of 3"
                heading="Pick your time"
                subheading="Check your name and number. Your calendar opens next, with them already filled in. Free, no card."
                ctaLabel={"Book my free session"}
                ctaBg="var(--clinic-petrol)"
                rationaleTitle="Why it is free"
                rationaleBody="I would rather the money was never the reason you did not come. Turn up on time and come ready to talk, that is the whole price. Only a few slots open each week, and I prepare from your answers before we speak."
                presetThyroid={a.diagnosis || "Yes, hypothyroid and on medication"}
                existingLeadId={leadId || undefined}
                initial={resumeInit ?? { name: gate.name, phone: gate.phone }}
                extraAnswers={bookingAnswers}
              />
            </div>

          </>
        )}
      </Shell>
    );
  }

  const q = QUESTIONS[i];
  // WHY THIS QUESTION EXISTS: the point is not the data, it is that reading the
  // question sets the expectation that the decision-maker joins the call. It is
  // asked only of a woman who has just said the money decision is shared, and
  // every one of its three answers continues to the booking step.
  const showPartner = q.id === "decision" && needsPartnerQuestion(a.decision);
  return (
    <Shell>
      <div className="mx-auto mb-6 w-full max-w-[560px]">
        {/* No count. "Question 1 of 12" tells a woman at her first tap exactly
            how much work is left, and twelve is a number people quit at — the
            bar says the same thing without putting a total in front of her.
            No step count either. The flow has ONE step model, and it starts at
            the score: Pick your time, Send your report, Get your answer
            (NextSteps in ./ScoreReport.tsx). The booking card says "Step 1 of
            3" and /session-booked shows the same three steps. This header
            said "Step 1 of 2" until 30-Nov, so she met three different counts
            on the way to one calendar. */}
        <div className="mb-2 flex items-baseline justify-between">
          <span className="text-[length:var(--fs-3xs)] font-bold uppercase tracking-[var(--ls-caps)] text-[var(--t3)]">
            About 90 seconds
          </span>
          {/* Clarity, 14 days to 21-Sep: this progress header absorbed 2 of the
              6 dead taps on the quiz AND its only rage tap. The Back control was
              a bare underlined span of text at --fs-3xs, well under the 44px
              minimum tap target, so taps around it landed on nothing and one
              woman tapped it repeatedly. Same words, a real target. */}
          {i > 0 && (
            <button
              type="button"
              onClick={() => setI((n) => n - 1)}
              className="-mr-2 flex items-center justify-end rounded px-3 text-[length:var(--fs-2xs)] font-bold text-[var(--t2)] underline"
              style={{ minHeight: 44, minWidth: 64 }}
            >
              Back
            </button>
          )}
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: "var(--border-hairline)" }}>
          <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${((i + 1) / QUESTIONS.length) * 100}%`, background: "var(--p500)" }} />
        </div>
      </div>
      <h2 className="section-title mx-auto max-w-[600px] text-balance">{q.q}</h2>
      <div className="mx-auto mt-7 flex w-full max-w-[560px] flex-col gap-3">
        {q.options.map((o) => {
          // Only the decision question ever stays on screen after a tap, so it
          // is the only one that needs to show which option she chose.
          const chosen = showPartner && a[q.id] === o;
          return (
            <button
              key={o}
              type="button"
              onClick={() => pick(q, o)}
              aria-pressed={showPartner ? chosen : undefined}
              className="w-full rounded-lg px-5 py-4 text-left text-[length:var(--fs-xs)] font-medium leading-[var(--lh-tight)] text-[var(--t1)] transition-colors"
              style={{
                background: chosen ? "var(--p-subtle)" : "#fff",
                border: chosen ? "1.5px solid var(--p500)" : "1.5px solid var(--border-strong)",
              }}
            >
              {o}
            </button>
          );
        })}
      </div>
      {showPartner && (
        <div className="mx-auto mt-8 w-full max-w-[560px] text-left">
          <p className="text-[length:var(--fs-3xs)] font-bold uppercase tracking-[var(--ls-caps)] text-[var(--t3)]">
            One quick follow-up
          </p>
          <h3 className="mt-2 text-[length:var(--fs-lg)] font-bold leading-[var(--lh-tight)] text-[var(--t1)]">
            {PARTNER_ON_CALL_QUESTION}
          </h3>
          <p className="mt-2 text-[length:var(--fs-2xs)] leading-[var(--lh-body)] text-[var(--t2)]">
            Either way you keep your slot. It just helps to have them hear the same answers you do.
          </p>
          <div className="mt-4 flex w-full flex-col gap-3">
            {PARTNER_ON_CALL_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                onClick={() => pickPartner(o.label)}
                className="w-full rounded-lg bg-white px-5 py-4 text-left text-[length:var(--fs-xs)] font-medium leading-[var(--lh-tight)] text-[var(--t1)] transition-colors"
                style={{ border: "1.5px solid var(--border-strong)" }}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <section id="quiz" className="bg-[var(--bg-page)]" style={{ scrollMarginTop: 12 }}>
      <div className="mx-auto w-full max-w-[900px] px-4 py-11 text-center md:px-6 md:py-14">{children}</div>
    </section>
  );
}
