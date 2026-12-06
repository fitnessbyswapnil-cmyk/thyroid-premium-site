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
 *
 * THE LOOK (5-Dec-2026, the owner's pick of three built concepts): the quiz
 * reads as the first minutes of his call. His photo and name stay at the top
 * with a thin progress bar and a time line that walks down; each question
 * arrives as his line after a short typing beat, her tap holds red for a
 * moment and then settles above as her reply, and older turns recede into a
 * faint thread. Two short chapter lines from him mark the way, budget carries
 * one quiet line saying any answer is fine, and a "Reading your answers" beat
 * ticks through her seven signs before the score. Only the presentation
 * changed: the questions, the gate, every event, the score report and the
 * booking screens are the same code as before.
 */

import Image from "next/image";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type FormEvent,
} from "react";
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
import { clearProgress, loadProgress, saveProgress } from "@/lib/decode-quiz-progress";
import ScheduleClient from "@/app/schedule/ScheduleClient";
import ConsentNote from "@/app/components/legal/ConsentNote";
import { COACH_IMAGE, COACH_NAME } from "@/app/lib/authority";
import s from "./DecodeQuiz.module.css";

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

/** localStorage for her saved taps (lib/decode-quiz-progress), or null where
 *  the browser refuses it: private mode throws on the accessor itself. */
function progressStore(): Storage | null {
  try { return window.localStorage; } catch { return null; }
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

/* ── The consultation look (5-Dec-2026) ──────────────────────────────────── */

/** His chapter lines, keyed by the question they introduce, never by index.
 *  "Last three" counts the questions from budget to the end of the list, and
 *  lib/decode-quiz-order.test.ts fails if a reorder makes that untrue. */
const CHAPTER: Record<string, string> = {
  goal: "Thank you. Now a few about what you want.",
  budget: "Last three. These help me plan your call.",
};
/** A quiet second line under a question. Budget never decides whether she can book. */
const NOTE: Record<string, string> = {
  budget: "Any answer is fine. The call stays free.",
};
/** Short-option questions sit in two columns, so nothing scrolls off a phone. */
const GRID = new Set(["age", "goal", "city"]);

const PARTNER_NOTE = "Either way you keep your slot. It just helps to have them hear the same answers you do.";
const GATE_ASK = "Where should I send it?";
const GATE_NOTE = "Your score shows here now. I also WhatsApp it to you, with the one thing to do next.";
const READING_LINE = "Reading your answers";
const SCORE_LINE = "Here is what your answers show.";

/**
 * Timings (normal motion), all inside half a second per question:
 *   her tap      -> 180ms "chosen" hold, then the turn moves on
 *   his dots     -> 450ms before the first question, 250ms after
 *   chapter line -> replaces the dots, 120ms in; the question 150ms after it
 *   options      -> 40ms after his line (30ms after a chapter), 30ms apart
 *   travel       -> 420ms, her choice and his line glide into the thread
 *   reading      -> 1.6s, one sign every 190ms
 * Reduced motion: no dots, no travel, no reading beat; the chosen colour still
 * holds for 120ms so the tap registers.
 */
const EASE = "cubic-bezier(.2,.7,.2,1)";
const CHOSEN_MS = 180;
const CHOSEN_MS_REDUCED = 120;
const DOTS_FIRST_MS = 450;
const DOTS_NEXT_MS = 250;
const CHAPTER_AT_MS = 120;
const CHAPTER_BEAT_MS = 150;
const CHAPTER_LAG_MS = 30;
const OPTIONS_LAG_MS = 40;
const TRAVEL_MS = 420;
const READING_LEAD_MS = 150;
const READING_STEP_MS = 190;
const READING_TOTAL_MS = 1600;

/**
 * The remaining-time line beside his name. About 6 seconds a tap and 18 for
 * the name and number, so the first screen honestly reads "About 90 seconds"
 * and the line walks down from there. Never a count of questions: "Question 1
 * of 12" tells a woman at her first tap exactly how much work is left, and
 * twelve is a number people quit at. No step count either: the flow has ONE
 * step model and it starts at the score (NextSteps in ./ScoreReport.tsx, the
 * booking card's "Step 1 of 3", /session-booked).
 */
const SECONDS_PER_TAP = 6;
const GATE_SECONDS = 18;
function remainingLabel(tapsLeft: number): string {
  const sec = tapsLeft * SECONDS_PER_TAP + GATE_SECONDS;
  if (sec >= 75) return "About 90 seconds";
  if (sec >= 50) return "About a minute";
  if (sec >= 30) return "Under a minute";
  return "Nearly done";
}

/* Reduced motion, read without an effect. */
const RM_QUERY = "(prefers-reduced-motion: reduce)";
function subscribeReduced(cb: () => void) {
  const m = window.matchMedia(RM_QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}
const readReduced = () => window.matchMedia(RM_QUERY).matches;
const readReducedOnServer = () => false;

const vars = (v: Record<string, string | number>) => v as CSSProperties;

type Phase = "intro" | "ask" | "gate" | "reading" | "score";
type Turn = { key: string; chapter?: string; line: string; note?: string; options: string[]; grid: boolean; prev?: string };
type Ex = { key: string; chapter?: string; line: string; reply: string };
type Entry = "first" | "next" | "back";
type Flight = { reply: DOMRect | null; line: DOMRect | null; lineSize: number };

/** When each part of a new turn appears, in ms after it mounts. */
function beats(entry: Entry, hasChapter: boolean, reduced: boolean) {
  if (reduced || entry === "back") return { dots: 0, chapterAt: 0, askAt: 0, optAt: 0 };
  if (hasChapter && entry === "next") {
    const askAt = CHAPTER_AT_MS + CHAPTER_BEAT_MS;
    return { dots: 0, chapterAt: CHAPTER_AT_MS, askAt, optAt: askAt + CHAPTER_LAG_MS };
  }
  const d = entry === "first" ? DOTS_FIRST_MS : DOTS_NEXT_MS;
  return { dots: d, chapterAt: d, askAt: d, optAt: d + OPTIONS_LAG_MS };
}

function Dots() {
  return (
    <span className={s.dots} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

function Tick({ className, fill = "var(--clinic-green)" }: { className?: string; fill?: string }) {
  return (
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" className={className}>
      <circle cx="10" cy="10" r="10" fill={fill} />
      <path d="M5.8 10.3l2.8 2.8 5.6-5.9" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ExchangeBody({ ex }: { ex: Ex }) {
  return (
    <>
      {ex.chapter && (
        <p className={s.exChapter} data-ex-chapter>
          {ex.chapter}
        </p>
      )}
      <p className={s.exLine} data-ex-line>
        {ex.line}
      </p>
      <p className={s.reply} data-reply>
        {ex.reply}
      </p>
    </>
  );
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
  // Presentation only (the consultation look, further down): how the next
  // turn enters, the answer held red for a beat, the follow-up open under the
  // decision question, and the reading beat before the score.
  const reduced = useSyncExternalStore(subscribeReduced, readReduced, readReducedOnServer);
  const [entry, setEntry] = useState<Entry>("first");
  const [chosen, setChosen] = useState<string | null>(null);
  const [partnerOpen, setPartnerOpen] = useState(false);
  const [reading, setReading] = useState(false);
  const historyRef = useRef<HTMLDivElement>(null);
  const latestRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const timer = useRef(0);
  const busy = useRef(false);
  const readyAt = useRef(0);
  const flight = useRef<Flight | null>(null);
  const moved = useRef(false);
  const focusNext = useRef<"option" | "back" | null>(null);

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
      // The commitment follow-up arrives as his next line while the decision
      // question holds position, so the progress bar does not jump and the
      // quiz does not get longer for the woman who triggers it.
      if (q.id === "decision" && needsPartnerQuestion(value)) {
        setPartnerOpen(true);
        return;
      }
      setI((n) => n + 1);
    },
    [i],
  );

  // A reload puts her back where she was (5-Dec-2026). The Instagram and
  // Facebook in-app browsers often reload when she switches to WhatsApp and
  // back. lib/decode-quiz-progress decides what is kept and where she resumes.
  // Two cases skip it: a WhatsApp resume link (it has its own path above) and
  // a fresh one-tap start from /decode (she just chose her first answer, so
  // the old taps are dropped). Declared before the one-tap effect below, so
  // that effect runs after this one.
  useEffect(() => {
    if (!autostart) return;
    const url = new URLSearchParams(window.location.search);
    if (url.get("leadId") || url.get("lead")) return;
    const store = progressStore();
    if (url.get(QUESTIONS[0].id)) { clearProgress(store); return; }
    const saved = loadProgress(store, QUESTIONS);
    if (!saved) return;
    // Storage exists only after hydration, so this cannot be initial state.
    /* eslint-disable react-hooks/set-state-in-effect */
    setA(saved.a);
    setPartnerOpen(saved.partnerOpen);
    setI(saved.i);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [autostart]);
  // Saved on every tap. Once the gate has made her a lead, or the score is
  // showing, the taps are cleared: from then on her lead id carries her, and a
  // reload at the gate must not let her mint a second lead.
  useEffect(() => {
    if (!autostart) return;
    const store = progressStore();
    if (leadId || i > QUESTIONS.length) { clearProgress(store); return; }
    if (Object.keys(a).length > 0) saveProgress(store, a);
  }, [autostart, a, i, leadId]);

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
    setPartnerOpen(false);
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

  // ── The consultation look ───────────────────────────────────────────────
  // Everything from here down is presentation. It reads the state above and
  // calls pick(), pickPartner() and submitGate() exactly as the old buttons
  // did; it decides nothing about what is tracked, stored or posted.
  const N = QUESTIONS.length;
  const q: Q | null = i >= 0 && i < N ? QUESTIONS[i] : null;
  // WHY THIS QUESTION EXISTS: the point is not the data, it is that reading the
  // question sets the expectation that the decision-maker joins the call. It is
  // asked only of a woman who has just said the money decision is shared, and
  // every one of its three answers continues to the booking step.
  const showPartner = !!q && q.id === "decision" && partnerOpen && needsPartnerQuestion(a.decision);
  const phase: Phase = i < 0 ? "intro" : q ? "ask" : atGate ? "gate" : reading ? "reading" : "score";
  const turn: Turn | null = !q
    ? null
    : showPartner
      ? {
          key: "partner",
          line: PARTNER_ON_CALL_QUESTION,
          note: PARTNER_NOTE,
          options: PARTNER_ON_CALL_OPTIONS.map((o) => o.label as string),
          grid: false,
          prev: a.partner,
        }
      : { key: q.id, chapter: CHAPTER[q.id], line: q.q, note: NOTE[q.id], options: q.options, grid: GRID.has(q.id), prev: a[q.id] };
  const turnKey = `${phase}:${turn?.key ?? ""}`;

  // Every exchange already answered, in order. The newest stays fully
  // visible; the rest recede into a faint thread she can scroll.
  const exchanges: Ex[] = [];
  if (phase === "ask" || phase === "gate") {
    for (let k = 0; k < Math.min(i, N); k++) {
      const qq = QUESTIONS[k];
      if (a[qq.id]) exchanges.push({ key: qq.id, chapter: CHAPTER[qq.id], line: qq.q, reply: a[qq.id] });
      if (qq.id === "decision" && needsPartnerQuestion(a.decision) && a.partner) {
        exchanges.push({ key: "partner", line: PARTNER_ON_CALL_QUESTION, reply: a.partner });
      }
    }
    if (showPartner && q && a[q.id]) exchanges.push({ key: q.id, chapter: CHAPTER[q.id], line: q.q, reply: a[q.id] });
  }
  const older = exchanges.slice(0, -1);
  const latest = exchanges.at(-1);

  // Questions, then the gate, then the score. The follow-up shares the
  // decision question's place, so it never makes the bar jump.
  const total = N + 2;
  const progress = phase === "ask" ? (i + 1) / total : phase === "gate" ? (N + 1) / total : 1;
  const timeLabel = phase === "ask" ? remainingLabel(N - i) : phase === "gate" ? remainingLabel(0) : null;

  const b = beats(entry, !!turn?.chapter, reduced);
  const turnVars = vars({
    "--dots": `${b.dots}ms`,
    "--chapter-at": `${b.chapterAt}ms`,
    "--ask-at": `${b.askAt}ms`,
    "--opt-at": `${b.optAt}ms`,
  });
  const restVars = vars({ "--ask-at": "0ms" });

  const announce =
    phase === "ask" && turn
      ? [turn.chapter, turn.line, turn.note].filter(Boolean).join(" ")
      : phase === "gate"
        ? `${GATE_ASK} ${GATE_NOTE}`
        : phase === "reading"
          ? READING_LINE
          : SCORE_LINE;

  /** When the next turn's options may take a tap: a double tap must not
   *  answer a question she has not seen yet. */
  const armAfter = (nextI: number, nextIsPartner: boolean) => {
    const chapter = !nextIsPartner && nextI < N && !!CHAPTER[QUESTIONS[nextI].id];
    const { optAt } = beats("next", chapter, reduced);
    readyAt.current = optAt ? performance.now() + optAt : 0;
  };

  const commit = (label: string) => {
    busy.current = false;
    // Where her choice and his line are now, before React moves them.
    const block = stageRef.current;
    if (!reduced && block) {
      const opt = block.querySelector<HTMLElement>("[data-chosen]");
      const ask = block.querySelector<HTMLElement>("[data-ask]");
      flight.current = {
        reply: opt ? opt.getBoundingClientRect() : null,
        line: ask ? ask.getBoundingClientRect() : null,
        lineSize: ask ? parseFloat(getComputedStyle(ask).fontSize) : 0,
      };
    }
    moved.current = true;
    setChosen(null);
    setEntry("next");
    if (showPartner) {
      pickPartner(label);
      armAfter(i + 1, false);
      return;
    }
    if (!q) return;
    const opensPartner = q.id === "decision" && needsPartnerQuestion(label);
    pick(q, label);
    armAfter(opensPartner ? i : i + 1, opensPartner);
  };

  /** Her tap holds red for a beat, then pick() records it exactly as before.
   *  `moveFocus`: she pressed Enter or Space on a focused option, so focus
   *  follows to the next turn. Taps and number keys leave focus alone. */
  const choose = (label: string, moveFocus: boolean) => {
    if (!turn || busy.current || performance.now() < readyAt.current) return;
    busy.current = true;
    focusNext.current = moveFocus ? "option" : null;
    setChosen(label);
    timer.current = window.setTimeout(() => commit(label), reduced ? CHOSEN_MS_REDUCED : CHOSEN_MS);
  };

  const goBack = (viaKeyboard: boolean) => {
    window.clearTimeout(timer.current);
    busy.current = false;
    readyAt.current = 0;
    flight.current = null;
    moved.current = true;
    setChosen(null);
    setEntry("back");
    if (showPartner) {
      setPartnerOpen(false);
      focusNext.current = viaKeyboard ? "back" : null;
      return;
    }
    const prev = i - 1;
    if (prev < 0) return;
    const toPartner = QUESTIONS[prev].id === "decision" && needsPartnerQuestion(a.decision) && !!a.partner;
    setPartnerOpen(toPartner);
    setI(prev);
    // Back keeps focus for the next press, unless it is about to disappear.
    focusNext.current = !viaKeyboard ? null : prev === 0 && !toPartner ? "option" : "back";
  };

  const onGateSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // The reading beat shows only once submitGate has moved her past the
    // gate; a name or number it rejects leaves her here with the message.
    if (!reduced) setReading(true);
    flight.current = null;
    moved.current = true;
    setEntry("next");
    void submitGate();
  };

  // Desktop: number keys 1 to 9 pick an option.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (!turn || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    if (!/^[1-9]$/.test(e.key)) return;
    const label = turn.options[Number(e.key) - 1];
    if (!label) return;
    e.preventDefault();
    choose(label, false);
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // Clear a pending hold if the page goes away mid-tap.
  useEffect(() => {
    const t = timer;
    return () => window.clearTimeout(t.current);
  }, []);

  // "Reading your answers": a fixed beat, then the score.
  useEffect(() => {
    if (phase !== "reading") return;
    const t = window.setTimeout(() => {
      moved.current = true;
      setReading(false);
    }, READING_TOTAL_MS);
    return () => window.clearTimeout(t);
  }, [phase]);

  // After each turn: pin the thread to its newest line, glide her choice and
  // his line into place (FLIP, transform only), keep the new turn in view, and
  // put keyboard focus somewhere useful.
  useLayoutEffect(() => {
    const hist = historyRef.current;
    if (hist) hist.scrollTop = hist.scrollHeight;
    if (!moved.current) return; // first paint or a resume link: leave the page where it is
    moved.current = false;

    const f = flight.current;
    flight.current = null;
    const latestEl = latestRef.current;
    if (latestEl && !reduced) {
      const reply = latestEl.querySelector<HTMLElement>("[data-reply]");
      const line = latestEl.querySelector<HTMLElement>("[data-ex-line]");
      const chapter = latestEl.querySelector<HTMLElement>("[data-ex-chapter]");
      if (f?.reply && reply) {
        const to = reply.getBoundingClientRect();
        reply.animate(
          [
            { transform: `translate(${f.reply.right - to.right}px, ${f.reply.top - to.top}px)`, opacity: 0.7 },
            { transform: "none", opacity: 1 },
          ],
          { duration: TRAVEL_MS, easing: EASE },
        );
      }
      if (f?.line && line) {
        const to = line.getBoundingClientRect();
        const k = f.lineSize / parseFloat(getComputedStyle(line).fontSize) || 1;
        line.animate(
          [
            { transform: `translate(${f.line.left - to.left}px, ${f.line.top - to.top}px) scale(${k})` },
            { transform: "none" },
          ],
          { duration: TRAVEL_MS, easing: EASE },
        );
      }
      const fadeTargets = f ? [chapter] : [latestEl];
      for (const el of fadeTargets) {
        el?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: EASE });
      }
    }

    const stage = stageRef.current;
    stage?.scrollIntoView({ block: phase === "score" ? "start" : "nearest", behavior: reduced ? "instant" : "smooth" });

    const want = focusNext.current;
    focusNext.current = null;
    if (want === "back" && backRef.current) {
      backRef.current.focus({ preventScroll: true });
    } else if (want === "option") {
      stage?.querySelector<HTMLElement>("[data-opt]")?.focus({ preventScroll: true });
    }
  }, [turnKey, phase, reduced]);

  // His photo and name stay at the top the whole way, with a thin bar and
  // a time line that walks down. No "online" dot: he is not live.
  const coachBar = (
    <div className={s.coach} data-static={phase === "score" ? "" : undefined}>
      <div className={s.coachRow}>
        <span className={s.avatar}>
          <Image src={COACH_IMAGE} alt="" width={160} height={160} sizes="76px" loading="eager" className={s.avatarImg} />
        </span>
        <span className={s.who}>
          <span className={s.name}>{COACH_NAME}</span>
          <span className={s.role}>Thyroid fat-loss coach</span>
        </span>
        {timeLabel && (
          <span key={timeLabel} className={s.time} aria-hidden="true">
            {timeLabel}
          </span>
        )}
      </div>
      <div
        className={s.track}
        role="progressbar"
        aria-label="Progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        aria-valuetext={timeLabel ?? undefined}
      >
        <span className={s.fill} style={{ transform: `scaleX(${progress})` }} />
      </div>
    </div>
  );

  const thread = (
    <>
      {older.length > 0 && (
        <div ref={historyRef} className={s.history} role="region" aria-label="Earlier answers" tabIndex={0}>
          {older.map((ex) => (
            <div key={ex.key} className={s.exchange}>
              <ExchangeBody ex={ex} />
            </div>
          ))}
        </div>
      )}
      {latest && (
        <div ref={latestRef} key={latest.key} className={s.latest}>
          <ExchangeBody ex={latest} />
        </div>
      )}
    </>
  );

  // ONE back control, under the answers. Clarity, 14 days to 21-Sep: the old
  // Back was a bare underlined span well under the 44px minimum tap target,
  // so taps around it landed on nothing and one woman tapped it repeatedly.
  // This one is 44px both ways. The page header's link back to /decode is a
  // quiet close now, so there are no longer two "Back"s that do different
  // things.
  const backHidden = phase === "ask" && i === 0 && !showPartner;
  const backRow = (
    <div className={s.backRow}>
      <button
        ref={backRef}
        type="button"
        className={s.back}
        data-hidden={backHidden ? "" : undefined}
        aria-hidden={backHidden || undefined}
        tabIndex={backHidden ? -1 : undefined}
        onClick={(e) => goBack(e.detail === 0)}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M10 3.5L5.5 8l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Back
      </button>
    </div>
  );

  if (i === -1) {
    return (
      <Shell>
        <div className="pt-10 text-center">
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
        </div>
      </Shell>
    );
  }

  if (atGate) {
    return (
      <Shell coach={coachBar} announce={announce}>
        {thread}
        <div ref={stageRef} className={s.stage}>
          <div key={turnKey} className={s.turn} style={turnVars}>
            <div className={s.his}>
              {b.dots > 0 && <Dots />}
              <h2 className={s.ask} data-ask>
                {GATE_ASK}
              </h2>
              <p className={s.note}>{GATE_NOTE}</p>
            </div>
            {/* Her reply, as a composer. A form, so Enter submits. No privacy
                link here since 5-Dec-2026 (owner's call): the policy stays in
                the /decode footer. The consent line under the button is the
                owner's later instruction (6-Dec-2026, legal pages §3.1): Terms
                and No-Refund Policy only, never the privacy link again. */}
            <form className={s.composer} onSubmit={onGateSubmit} noValidate>
              <div className={s.field}>
                <label className={s.label} htmlFor="gate-name">Your name</label>
                <input id="gate-name" className={s.input} value={gate.name} onChange={(e) => setGate((g) => ({ ...g, name: e.target.value }))} placeholder="First name" autoComplete="given-name" />
              </div>
              <div className={s.field}>
                <label className={s.label} htmlFor="gate-phone">WhatsApp number</label>
                <div className={s.phone}>
                  <span className={s.prefix} aria-hidden="true">+91</span>
                  <input id="gate-phone" className={s.input} value={gate.phone} onChange={(e) => setGate((g) => ({ ...g, phone: e.target.value }))} placeholder="10-digit mobile" inputMode="numeric" autoComplete="tel" />
                </div>
              </div>
              {gateErr && <p className={s.err} role="alert">{gateErr}</p>}
              <TurnstileBox bot={bot} hint="One quick check. Tap the box to see your score." hintColor="var(--t2)" />
              <button type="submit" disabled={gateBusy} className={`cta-button w-full ${s.submit}`} style={{ opacity: gateBusy ? 0.7 : 1 }}>
                {gateBusy ? "One moment…" : "Show my score"}
                <span className="cta-sub">I&rsquo;ll WhatsApp your score. No spam, reply stop any time.</span>
              </button>
              <ConsentNote variant="form" />
            </form>
          </div>
          {backRow}
        </div>
      </Shell>
    );
  }

  if (done) {
    if (phase === "reading") {
      // "Reading your answers": her seven signs ticked one by one from her own
      // taps, so the score arrives as something worked out for her. The labels
      // are markers() itself, the same ones the report lists.
      return (
        <Shell coach={coachBar} announce={announce}>
          <div ref={stageRef} className={s.stage}>
            <div key={turnKey} className={s.turn} style={restVars}>
              <div className={s.his}>
                <h2 className={s.ask} data-ask>
                  {READING_LINE}
                </h2>
              </div>
              <ul className={s.signs}>
                {ms.map((m, n) => (
                  <li
                    key={m.label}
                    className={s.sign}
                    data-hit={m.hit ? "" : undefined}
                    style={vars({ "--d": `${READING_LEAD_MS + n * READING_STEP_MS}ms` })}
                  >
                    <span className={s.mark} aria-hidden="true">
                      <span className={s.pending} />
                      {m.hit ? <Tick className={s.tick} /> : <span className={s.dash} />}
                    </span>
                    <span className={s.signText}>{m.label}</span>
                    <span className="sr-only">{m.hit ? ", found in your answers" : ", not in your answers"}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Shell>
      );
    }
    // Every booking on this screen, eligible or "not now", carries the same
    // answers into the same sheet columns. Each booking card is followed by
    // the consultation line (legal pages, 6-Dec-2026), rendered here and not
    // inside ScheduleClient, which stays untouched.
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
    // The button under the report books the session (it scrolls to the
    // booking card), so it carries the consultation line (legal pages §3.2,
    // 6-Dec-2026). ScoreReport ends on that button, so the line rendered
    // straight after it sits directly under it.
    const scoreNext =
      booking ? { href: "#next-step", label: "Book my free session", sub: "Your next step \u00b7 about a minute" }
        : notNow ? { href: "#next-step", label: "Book my free session", sub: "No rush \u00b7 whenever it suits you" }
        : undefined;
    return (
      <Shell coach={coachBar} announce={announce}>
        <div ref={stageRef} className={`${s.stage} ${s.scoreLine}`} style={restVars}>
          <div className={s.his}>
            <h2 className={s.ask} data-ask>
              {SCORE_LINE}
            </h2>
          </div>
        </div>
        <ScoreReport
          name={resumeInit?.name || gate.name}
          score100={score100}
          hits={shownHits}
          markers={resumeScore == null ? ms : null}
          meaning={meaning}
          next={scoreNext}
        />
        {scoreNext && <ConsentNote variant="consultation" />}

        {already ? (
          // Already booked (her resume link, after she booked). No link to
          // cal.com from here (C6): a bare cal.com page would book a second
          // call with no leadId. Her own reschedule and cancel links are in
          // her Cal.com confirmation email, so that is where this points.
          // White card on cream, no outline (premium look, 6-Dec-2026).
          <div className="mx-auto mt-8 max-w-[560px] p-6 text-left"
               style={{ background: "var(--dp-white)", borderRadius: "var(--dp-radius)" }}>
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
                ctaBg="var(--clinic-red)"
                rationaleTitle="Not starting yet?"
                rationaleBody="That is fine. You do not have to be starting this week to book. One free hour tells you what your answers point to and what to do first, so when you do start, you start on the right thing."
                presetThyroid={a.diagnosis || "Yes, hypothyroid and on medication"}
                existingLeadId={leadId || undefined}
                initial={resumeInit ?? { name: gate.name, phone: gate.phone }}
                extraAnswers={bookingAnswers}
              />
              <ConsentNote variant="consultation" />
            </div>
            <div
              className="mx-auto mt-8 max-w-[560px] p-6 text-center"
              style={{ background: "var(--dp-white)", borderRadius: "var(--dp-radius)" }}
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
                ctaBg="var(--clinic-red)"
                rationaleTitle="Why it is free"
                rationaleBody="I would rather the money was never the reason you did not come. Bring your report and turn up on time, that is the whole price. Only a few slots open each week, and I read every report before the call."
                presetThyroid={a.diagnosis || "Yes, hypothyroid and on medication"}
                existingLeadId={leadId || undefined}
                initial={resumeInit ?? { name: gate.name, phone: gate.phone }}
                extraAnswers={bookingAnswers}
              />
              <ConsentNote variant="consultation" />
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
                ctaBg="var(--clinic-red)"
                rationaleTitle="Why it is free"
                rationaleBody="I would rather the money was never the reason you did not come. Turn up on time and come ready to talk, that is the whole price. Only a few slots open each week, and I prepare from your answers before we speak."
                presetThyroid={a.diagnosis || "Yes, hypothyroid and on medication"}
                existingLeadId={leadId || undefined}
                initial={resumeInit ?? { name: gate.name, phone: gate.phone }}
                extraAnswers={bookingAnswers}
              />
              <ConsentNote variant="consultation" />
            </div>

          </>
        )}
      </Shell>
    );
  }

  if (!turn) return null;
  return (
    <Shell coach={coachBar} announce={announce}>
      {thread}
      <div ref={stageRef} className={s.stage}>
        <div key={turnKey} className={s.turn} style={turnVars}>
          <div className={s.his}>
            {b.dots > 0 && <Dots />}
            {turn.chapter && <p className={s.chapter}>{turn.chapter}</p>}
            <h2 className={s.ask} data-ask>
              {turn.line}
            </h2>
            {turn.note && <p className={s.note}>{turn.note}</p>}
          </div>
          <div
            className={turn.grid ? s.grid : s.list}
            role="group"
            aria-label={turn.line}
            data-busy={chosen ? "" : undefined}
          >
            {turn.options.map((o, n) => {
              const isChosen = chosen === o;
              // Back on a question she already answered: her earlier answer, quietly.
              const isPrev = !chosen && turn.prev === o;
              return (
                <button
                  key={o}
                  type="button"
                  className={s.option}
                  style={vars({ "--i": n })}
                  data-opt={n}
                  data-chosen={isChosen ? "" : undefined}
                  data-prev={isPrev ? "" : undefined}
                  onClick={(e) => choose(o, e.detail === 0)}
                >
                  {/* Keys 1 to 9 only: there is no "10" key to press. */}
                  {n < 9 && (
                    <span className={s.key} aria-hidden="true">
                      {n + 1}
                    </span>
                  )}
                  <span className={s.optText}>{o}</span>
                  {isPrev && <span className="sr-only">, your earlier answer</span>}
                  <Tick className={s.check} fill="var(--clinic-red)" />
                </button>
              );
            })}
          </div>
        </div>
        {backRow}
      </div>
    </Shell>
  );
}

/** Cream to the edges (the page is cream too), so the quiz never sits in a
 *  white block. `announce` is the polite live region for screen readers. */
function Shell({ children, coach, announce }: { children: React.ReactNode; coach?: React.ReactNode; announce?: string }) {
  return (
    <section id="quiz" className={s.root} style={{ scrollMarginTop: 12 }}>
      {announce !== undefined && (
        <p className="sr-only" aria-live="polite">
          {announce}
        </p>
      )}
      {coach}
      {children}
    </section>
  );
}
