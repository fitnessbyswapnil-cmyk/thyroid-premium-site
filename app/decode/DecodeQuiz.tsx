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
 * die. The first question is the one she wants answered (lib/her-question.ts):
 * the score screen, the payment page and the call carry on with it.
 *
 * AFTER HER SCORE. Half the answer to her question, then she picks a time
 * (TimePicker) and pays for the 60-minute call on a page of its own (CallOffer,
 * app/lib/pricing.ts). The time is booked once she has paid. Every
 * woman becomes a lead and sees her score. Two answers show her no booking
 * and nothing to pay (lib/decode-gate.ts):
 *  - "Not right now" to the budget question: a thank-you and free help.
 *  - "Just exploring for now" to the timing question: "Come back when you are
 *    ready.", Instagram and the way back to /decode.
 * Her newest answers decide. On her result link they are the ones the server
 * reads from her newest finished quiz. Her score never decides anything.
 *
 * With no free time in the calendar her score stands alone, with "New times
 * open soon".
 *
 * THE LOOK (6-Dec-2026, owner: "I want a clean surface where only the
 * question and the options are there, nothing else"). Each question is ONE
 * screen: a thin red progress line with a small "3 of 12", the question as a
 * large heading, the answers as full-width cards, and a small Back. Her tap
 * turns the card red with a tick, and a moment later the screen slides away
 * the way she is going while the next one slides in. The 5-Dec consultation
 * look (his photo and name in a bar, earlier questions and her answers kept
 * as a thread, his chapter lines) is gone: the owner found the answer moving
 * into the thread confusing and the name bar a distraction. The "Reading
 * your answers" beat before the score stays.
 */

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
import { generateEventId, markOwnerDevice, pushDL, trackLead } from "@/app/lib/analytics";
import { answerSaysOwnerTest } from "@/lib/quiz-lead-answer";
import { clarityTag } from "@/app/lib/clarity";
import { persistUserIdentity } from "@/app/components/tracking/UserIdentityTracker";
import { getUtmParams, getFbclid, getVisitorId, getFbc, getFbp } from "@/lib/tracking";
import AnswerBlock from "./AnswerBlock";
import ScoreReport, { BookingPlace, COACHING_LINE } from "./ScoreReport";
import TimePicker from "./TimePicker";
import { FIRST_QUESTION } from "./first-question";
import { useTurnstile, TurnstileBox, postWithBotCheck, leadCounted, loadTurnstile } from "@/app/components/TurnstileWidget";
import { scoreLead } from "@/lib/lead-scoring";
import {
  PARTNER_ON_CALL_OPTIONS,
  PARTNER_ON_CALL_QUESTION,
  partnerAskedAfter,
  partnerOnCallValue,
  talksAtHomeFirst,
  withAnswer,
} from "@/lib/decode-commitment";
import { BUDGET_ANSWERS } from "@/lib/budget-answers";
import {
  NURTURE_INSTAGRAM_URL,
  NURTURE_MONEY_RETURN_PATH,
  gateOutcome,
  normalizeGateOutcome,
  type GateOutcome,
} from "@/lib/decode-gate";
import { STORIES } from "@/app/components/VideoTestimonial";
import { clearProgress, loadProgress, saveProgress } from "@/lib/decode-quiz-progress";
import { parseResumeScore, pickResumeScore } from "@/lib/decode-resume";
import { leadLinkSnippet, linkParams } from "@/lib/lead-link";
import { clearFirstAnswer, firstAnswerStore, readFirstAnswer } from "@/lib/first-answer";
import { decidesTogether, recallMoneyDecision, recallNoReport, rememberMoneyDecision, rememberReport } from "@/lib/booked-page-family";
import { CONSENT_WORDING, QUIZ_GATE_PRIVACY_LINK, quizGateLabelParts } from "@/lib/consent-wording";
import { NUMBER_CHANGE_WINDOW_MINUTES, indianMobileDigits, isIndianMobile, maskIndianMobile } from "@/lib/phone-check";
import { BOOKS_WAIT_MS, booksOn } from "@/lib/book-shelf";
import { isSlot, longTimeLabel } from "@/lib/free-times";
import { HER_QUESTIONS, herQuestion, recallHer, rememberHer, type Kept } from "@/lib/her-question";
import CallOffer from "@/app/components/CallOffer";
import type { NoPay } from "@/app/schedule/PayStep";
import ScheduleClient from "@/app/schedule/ScheduleClient";
import s from "./DecodeQuiz.module.css";

/** `options` are the stored values. `shown`: the words on the buttons, in the same order, where they differ. */
type Q = { id: string; q: string; options: string[]; shown?: string[] };

// ORDER IS DELIBERATE, and it is not the order these were written in.
//
// It opens on the question she wants answered, which the screens after the quiz
// and the call itself carry on with. Then how long the weight has been stuck:
// her own story in one tap.
//
// The shape of the rest: easy, self-recognising questions first; the two she
// may not want to answer, budget and who decides about money, in the last part.
//
// NOTHING HERE IS POSITIONAL. Scoring matches on id (lib/lead-score.ts), the
// sheet writes by key (lib/lead-sheet.ts), the gate reads a.timing and
// a.budget, and the partner follow-up names its question by id
// (lib/decode-commitment). So this array can be reordered freely, and the
// wording and options must NOT be edited to suit an order — every option label
// is a stored value and a scoring weight.
const QUESTIONS: Q[] = [
  {
    id: "pattern",
    q: "What do you want answered first?",
    options: HER_QUESTIONS.map((h) => h.stored),
    shown: HER_QUESTIONS.map((h) => h.ask),
  },
  // Also offered on /decode as a one-tap start (./first-question.ts). A test
  // holds the two copies identical; change both or neither.
  {
    id: "stuck",
    q: "How long has your weight been stuck?",
    options: ["Less than 6 months", "6 months to 1 year", "1 to 3 years", "More than 3 years"],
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
    q: "If the call gives you a clear roadmap, how much can you invest in your coaching?",
    // The words are in lib/budget-answers, shared with the gate and the
    // scores. The three ranges (28-Dec-2026, owner) are what she can invest,
    // and all of them count as "can pay". "Not right now" is the one budget
    // answer that gates (lib/decode-gate.ts, NURTURE_MONEY_ANSWER): her score,
    // then no booking. None of the four opens the partner follow-up; the
    // decision question below does.
    options: [...BUDGET_ANSWERS],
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

/** The question /decode asks with its one-tap start. */
const ONE_TAP = QUESTIONS.find((x) => x.id === FIRST_QUESTION.id);

/** The quiz's 3 parts, each by the question it starts with. */
const PARTS: Record<string, string> = { pattern: "Your story", goal: "About you", budget: "Your next step" };
const partAt = (i: number) => QUESTIONS.slice(0, i + 1).map((x) => PARTS[x.id]).filter(Boolean).pop() ?? "";
/** One line above a question. */
const NOTES: Record<string, string> = {
  diagnosis: "Noted. That is your first question on the call.",
  budget: "Your answer helps me plan. I tell you the fee on the call.",
  timing: "Last question.",
};
/** One line under a question. */
const HINTS: Record<string, string> = { pattern: "Pick one. We start your call with it." };

type A = Record<string, string>;

const ON_TABLET = "Yes, hypothyroid and on medication";

/** Her seven markers. Each is TRUE from a tap she made — nothing inferred. */
function markers(a: A): { label: string; hit: boolean }[] {
  const diagnosed = a.diagnosis?.startsWith("Yes");
  const onMeds = a.diagnosis === ON_TABLET;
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

/** How many markers there are, counted off the list itself. Her WhatsApp
 *  result quotes this count in approved template text, so a test holds it. */
const MARKER_COUNT = markers({}).length;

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

/** Free help for a woman who cannot invest now: Kshama's story, looked up by
 *  id (never by position in the list), so a reorder of STORIES cannot swap it. */
const KSHAMA_STORY = STORIES.find((st) => st.id === "kshama");

/**
 * Remembering the gate outcome is what keeps browser Back, a reload and the
 * WhatsApp resume link showing a gated woman the same screen she was given
 * (her score with no booking), rather than the one written for a woman
 * starting this week.
 * The live answers decide on the way through. On her link the server's answer
 * decides, and this counts only while there is none.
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

/* ── The look (6-Dec-2026): one clean screen per question ────────────────── */

/** Two columns only where a single column would scroll off a phone: ten
 *  cities. Every other question is one column of full-width cards. */
const GRID = new Set(["city"]);

const GATE_ASK = "Your score is ready. Where should I send it?";
/** Shown when her number fails the rule in lib/phone-check.ts. */
const PHONE_ERROR = "Please check the number. It should be your 10-digit WhatsApp number.";
/** The sentence under the gate's button (lib/consent-wording.ts), cut around its link. */
const GATE_AGREE = quizGateLabelParts();
/** How long "Change it" stays under her score (lib/phone-check.ts). */
const NUMBER_CHANGE_WINDOW_MS = NUMBER_CHANGE_WINDOW_MINUTES * 60_000;
const READING_LINE = "Reading your answers";
/** The one sentence a screen reader hears on the score screen. The dial, its
 *  moving words and the counting number are silent. */
const scoreSentence = (score100: number, signs: number) =>
  `Your score is ${score100} of 100. ${signs === 0 ? "No signs found." : signs === 1 ? "1 sign slows fat loss." : `${signs} signs slow fat loss.`}`;
/** How long the page waits for the open call times before it shows none. */
const FREE_TIMES_TIMEOUT_MS = 6000;
/** A returning woman whose row holds no score: no gauge, no count, these
 *  words instead. The last sentence is said only when a booking follows. */
const welcomeBackLine = (name: string, canBook: boolean) =>
  `${name ? `Welcome back, ${name}.` : "Welcome back."} Your result is saved.${canBook ? " Pick a time for your call." : ""}`;
/** Shown above the booking on a return visit. Her taps are gone by then, so
 *  the page cannot know whether she has a report and must not say either way. */
const RESUME_NOTE =
  "I prepare from your answers before we speak. If you have a blood report, keep it ready to send on WhatsApp.";
/**
 * Timings (normal motion):
 *   her tap  -> the card turns red with a tick and holds 220ms
 *   leave    -> the old screen slides out and fades, 180ms, the way she is
 *               going (left for an answer, right for Back)
 *   arrive   -> 70ms later the new one slides in from the other side, 300ms:
 *               the question first, then the options 30ms apart (the delays
 *               live in DecodeQuiz.module.css)
 *   reading  -> 1.6s, one sign every 190ms
 * Reduced motion: an instant swap and no reading beat; the red still holds
 * 120ms so the tap registers. Transform and opacity only.
 */
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
const CHOSEN_MS = 220;
const CHOSEN_MS_REDUCED = 120;
const LEAVE_MS = 180;
const SLIDE_PX = 32;
/** A double tap must not answer a question she has not seen yet. */
const TAP_GUARD_MS = 200;
const READING_LEAD_MS = 150;
const READING_STEP_MS = 190;
const READING_TOTAL_MS = 1600;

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
type Turn = { key: string; line: string; options: string[]; shown?: string[]; grid: boolean; prev?: string };
/** Which way the screens move: "first" rises in place, "next" arrives from
 *  the right, "back" from the left. */
type Dir = "first" | "next" | "back";

function Tick({ className, fill = "var(--clinic-green)" }: { className?: string; fill?: string }) {
  return (
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" className={className}>
      <circle cx="10" cy="10" r="10" fill={fill} />
      <path d="M5.8 10.3l2.8 2.8 5.6-5.9" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The tick on an answer card. Its colours come from the CSS: a white disc
 *  with a red check on the red card she tapped, ink with white on her earlier
 *  answer. */
function Check({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 22 22" width="22" height="22" aria-hidden="true" className={className}>
      <circle cx="11" cy="11" r="11" />
      <path d="M6.6 11.4l3 3 5.8-6.1" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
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
  // The number her result is going to, shown back under her score so a slip
  // is caught while it can still be put right. Set only when the server saved
  // and counted the submission, so the line is never drawn for a result that
  // is not on its way. `changeOpen`: "Change it" is offered only while her
  // result message has not gone out yet (NUMBER_CHANGE_WINDOW_MINUTES), so a
  // corrected number always gets the one message and no number gets two.
  const [sent, setSent] = useState<{ digits: string; at: number } | null>(null);
  const [changeOpen, setChangeOpen] = useState(false);
  useEffect(() => {
    if (!sent) return;
    const t = window.setTimeout(() => setChangeOpen(false), Math.max(0, sent.at + NUMBER_CHANGE_WINDOW_MS - Date.now()));
    return () => window.clearTimeout(t);
  }, [sent]);
  // The name and number she sent, kept while "Change it" is open, so Back can
  // put them in the fields again.
  const gateSent = useRef(gate);
  const [leadId, setLeadId] = useState("");
  // The Lead event id minted for THIS lead, kept so a resubmit can reuse it
  // rather than mint a second Lead for the same woman.
  const leadEventIdRef = useRef("");
  const [resumeScore, setResumeScore] = useState<number | null>(null);
  // How many signs her row holds, when it holds a count. null = work it out
  // from the score.
  const [resumeHits, setResumeHits] = useState<number | null>(null);
  // `resumed`: she came in on a link with a lead id, so there are no taps on
  // this device. `statusLoaded`: her row has answered (or failed to), so the
  // page knows whether there is a score to show. Until then no number is drawn.
  const [resumed, setResumed] = useState(false);
  const [statusLoaded, setStatusLoaded] = useState(false);
  // First name only: /api/leads/[leadId] hands out nothing else, so a resume
  // link never carries her number or email to whoever holds it. The booking
  // card asks for neither: her row holds them.
  const [resumeInit, setResumeInit] = useState<{ name?: string } | undefined>(undefined);
  // What the resume link needs to know before it offers her a booking again:
  // she may already hold a slot. Paid is not read, and /api/lead-status does
  // not return it: on her row it means coaching money (D6), which says nothing
  // about whether she has booked this call.
  const [already, setAlready] = useState<{ sessionDate: string } | null>(null);
  // Set only when a resume link reopens the page: what this device kept, until
  // the server's answer takes its place. The fresh run derives the same thing
  // from her answers (a.budget, a.timing).
  const [remembered, setRemembered] = useState<GateOutcome | "">("");
  // Her row says "No" to the thyroid question: the pay step asks her once first.
  const [saidNoThyroid, setSaidNoThyroid] = useState(false);
  // The open call times (UTC ISO) from /api/free-times, null until they are in.
  // `noTimes`: the calendar was read and holds no free time. `unread`: it was
  // asked for and gave no answer she can use.
  const [times, setTimes] = useState<string[] | null>(null);
  const [noTimes, setNoTimes] = useState(false);
  const [unread, setUnread] = useState(false);
  // The time she tapped. `paying`: the payment page is open for it, in place of
  // her score. `taken`: the server said that the time she had is not free any more.
  const [picked, setPicked] = useState("");
  const [paying, setPaying] = useState(false);
  // The payment is opening: "Change" waits.
  const [opening, setOpening] = useState(false);
  const [taken, setTaken] = useState(false);
  // Her email for the calendar invite. It goes to the server with her time and nowhere else.
  const [email, setEmail] = useState("");
  // What this device kept of her quiz, for her link (lib/her-question.ts).
  const [kept, setKept] = useState<Kept | null>(null);
  /** Where the next screen change takes her: the payment page or the times. */
  const goTo = useRef<"next-step" | "pick-time" | null>(null);
  // She has asked to book under "Talk at home first."
  // (talksAtHomeFirst). A fresh quiz starts without it.
  const [talked, setTalked] = useState(false);
  const timesAsked = useRef(false);
  // The times the server has called taken: a list read a moment later may still hold them.
  const gone = useRef(new Set<string>());
  // The 4 books on the payment page (CallOffer). `offer`: a
  // clear yes from /api/books that came before she reached the card; it then
  // stays for the visit. `offerOver`: she has no pay button any more.
  // `booksHeard`: /api/books has answered, or its time is up.
  const [offer, setOffer] = useState(false);
  const [booksHeard, setBooksHeard] = useState(false);
  const booksAsked = useRef(false);
  const [offerOver, setOfferOver] = useState(false);
  const formReached = useRef(false);
  const reachForm = useCallback(() => { formReached.current = true; }, []);

  // Resume link from WhatsApp: /decode/quiz?leadId=<id> reopens her result
  // and the booking, nothing asked twice. The link carries her lead id only;
  // the score she saw is read from her row (lib/decode-resume.ts). By now the
  // id is out of the address; linkParams() still has it (lib/lead-link.ts).
  useEffect(() => {
    try {
      const q = linkParams();
      const id = q.get("leadId") || q.get("lead") || "";
      if (!id) return;
      const urlScore = parseResumeScore(q.get("s"));
      setLeadId(id);
      setKept(recallHer(id));
      setResumed(true);
      if (urlScore !== null) setResumeScore(urlScore);
      fetch(`/api/leads/${encodeURIComponent(id)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { firstName?: string } | null) => { if (d?.firstName) setResumeInit({ name: d.firstName }); })
        .catch(() => {});
      // Booked already? Then the booking must not be offered again.
      // Failure is silent on purpose: an unknown state falls through to the
      // normal booking rather than telling her something wrong.
      // Nor does it hold the booking back for longer than the open times do.
      const stop = new AbortController();
      const limit = setTimeout(() => stop.abort(), FREE_TIMES_TIMEOUT_MS);
      fetch(`/api/lead-status?leadId=${encodeURIComponent(id)}`, { signal: stop.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { found?: boolean; booked?: boolean; sessionDate?: string; gate?: string; patternScore?: number | null; markersHit?: number | null; askThyroid?: true } | null) => {
          if (d?.askThyroid) setSaidNoThyroid(true);
          if (d?.booked) setAlready({ sessionDate: d.sessionDate ?? "" });
          // Her own number, from her row. No score there and none in the
          // address leaves it null, and null is never drawn as a number.
          setResumeScore(pickResumeScore(urlScore, typeof d?.patternScore === "number" ? d.patternScore : null));
          if (typeof d?.markersHit === "number") setResumeHits(d.markersHit);
          // Her row was read: its answer takes the place of what this device
          // kept, in either direction. With no row to read, that stands.
          if (d?.found) {
            const fromSheet = normalizeGateOutcome(d.gate) || "eligible";
            setRemembered(fromSheet);
            rememberGateOutcome(id, fromSheet);
          }
        })
        .catch(() => {})
        .finally(() => { clearTimeout(limit); setStatusLoaded(true); });
      // Her answers are gone on a fresh load, so a.timing cannot be consulted.
      // Until the server answers, or when it cannot, this device's copy decides.
      setRemembered(recallGateOutcome(id));
      setI(QUESTIONS.length + 1);
    } catch {
      // No window, or the lookup could not even start: stop waiting for it.
      setStatusLoaded(true);
    }
  }, []);
  // The quiz starts with the page, once per load. Her result link, and a reload
  // of it or Back to it, opens her result instead: no start.
  useEffect(() => {
    const link = linkParams();
    if (autostart && !(link.get("leadId") || link.get("lead"))) {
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
  // Presentation only (the look, further down): which way the screens slide,
  // the answer held red for a beat, the follow-up open in its question's
  // place, and the reading beat before the score.
  const reduced = useSyncExternalStore(subscribeReduced, readReduced, readReducedOnServer);
  const [dir, setDir] = useState<Dir>("first");
  const [chosen, setChosen] = useState<string | null>(null);
  const [partnerOpen, setPartnerOpen] = useState(false);
  const [reading, setReading] = useState(false);
  const topRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const turnRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const timer = useRef(0);
  const busy = useRef(false);
  const readyAt = useRef(0);
  const moved = useRef(false);
  const focusNext = useRef<"option" | "back" | "phone" | null>(null);

  const pick = useCallback(
    (q: Q, value: string) => {
      // If she tapped Back and this changes where the follow-up is asked, or
      // whether it is, withAnswer drops her old follow-up answer. Leaving it
      // behind would record a partner for a question that was not put to her.
      setA((prev) => withAnswer(prev, q.id, value));
      pushDL({ event: "decode_quiz_answer", quiz_step: String(i + 1), quiz_question: q.id });
      // The commitment follow-up arrives as his next line while the question
      // that calls for it (the decision question) holds position, so the
      // progress bar does not jump and the quiz does not get longer for her.
      if (partnerAskedAfter({ ...a, [q.id]: value }) === q.id) {
        setPartnerOpen(true);
        return;
      }
      // The first time she answers a question, one she has answered already (the
      // one-tap start) is not asked again. After Back every question comes.
      const open = a[q.id] ? -1 : QUESTIONS.findIndex((x, n) => n > i && !a[x.id]);
      setI(open > i ? open : i + 1);
    },
    [i, a],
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
    const url = linkParams();
    if (url.get("leadId") || url.get("lead")) return;
    const store = progressStore();
    if (url.get(FIRST_QUESTION.id) || readFirstAnswer(firstAnswerStore(), ONE_TAP)) { clearProgress(store); return; }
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

  // One-tap start from /decode: her tap on the page's question arrives in this
  // tab's sessionStorage (lib/first-answer, QZ-07), with the address bare. It is
  // recorded as the same answer and the same decode_quiz_answer event as a tap
  // here, and she starts at question 1, her own question. An unknown value is
  // ignored. The entry is removed as it is read, so a refresh cannot answer it
  // twice. A link in the older form (?stuck=<option>, also what the page's form
  // submits without script) is still accepted, and that param is dropped from
  // the address.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !autostart || i !== 0) return;
    prefilled.current = true;
    const tapStore = firstAnswerStore();
    const tapped = readFirstAnswer(tapStore, ONE_TAP);
    clearFirstAnswer(tapStore);
    const url = linkParams();
    // A WhatsApp resume link has its own path (the first effect above).
    if (url.get("leadId") || url.get("lead")) return;
    const fromUrl = url.get(FIRST_QUESTION.id);
    const v = tapped ?? fromUrl;
    if (!v || !ONE_TAP?.options.includes(v)) return;
    if (fromUrl) window.history.replaceState(null, "", window.location.pathname);
    pushDL({ event: "decode_quiz_answer", quiz_step: String(QUESTIONS.indexOf(ONE_TAP) + 1), quiz_question: ONE_TAP.id });
    // The tap is in storage, which exists only after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setA((prev) => withAnswer(prev, ONE_TAP.id, v));
  }, [autostart, i]);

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
  // The gate (lib/decode-gate.ts): the answers she just gave, or on her result
  // link what `remembered` holds.
  //  - "Not right now" to the budget question: her score, then a thank-you
  //    and free help, and NO booking anywhere on the screen (moneyGated).
  //  - "Just exploring for now" to the timing question: her score with the
  //    way back to /decode, and NO booking either (gatedOut).
  // Every other answer, including an unanswered question, is eligible. The
  // other budget answers, the decision-maker and her score are deliberately
  // NOT inputs.
  const shownGate: GateOutcome =
    !done ? "eligible"
    : resumed ? remembered || "eligible"
    : gateOutcome({ timing: a.timing, budget: a.budget });
  const moneyGated = shownGate === "nurture_money";
  const gatedOut = shownGate === "nurture_timing";
  useEffect(() => {
    if (done) window.dispatchEvent(new Event("decode-quiz-done"));
  }, [done]);
  // One event for both, so it never says which answer it was. dataLayer only:
  // no GTM tag reads it, and no Meta event is sent from it.
  const nurtured = gatedOut || moneyGated;
  useEffect(() => {
    if (nurtured && !already) pushDL({ event: "decode_gate_nurture" });
  }, [nurtured, already]);

  const hasReport = a.report?.startsWith("Yes");
  const ms = done ? markers(a) : [];
  const hits = ms.filter((m) => m.hit).length;
  // Out of 100, as asked. Equally-weighted markers; the list under the
  // number shows exactly which taps produced it, so it never reads as a
  // black box.
  const score100 = resumeScore ?? Math.round((hits / MARKER_COUNT) * 100);
  const lead = done ? scoreLead(toLeadAnswers(a)) : null;
  // Back from the WhatsApp link she has her score but not her taps, so the
  // count comes from her row, or is read back off the score (equal markers)
  // when the row holds no count.
  const shownHits =
    resumeScore == null ? hits
    : resumeHits != null && resumeHits <= MARKER_COUNT ? resumeHits
    : Math.round((resumeScore / 100) * MARKER_COUNT);
  // A return visit, split three ways: her row has not answered yet (draw no
  // number), it answered with no score (the welcome-back line, no gauge), or
  // the score is known (the report, as on the day).
  const resumeLoading = resumed && !statusLoaded;
  const noScore = resumed && statusLoaded && resumeScore == null;
  const booking = done && !already && !gatedOut && !moneyGated;
  // What sits under the score picture: half the answer to her question and the
  // open call times; the "when you can start within 30 days" line; or nothing.
  const mode = booking ? "book" : gatedOut && !already ? "later" : "plain";
  // The open call times, asked for once: at the gate, so they are ready when her
  // score is, or on a return visit once her row has answered. Only for a woman who
  // is offered the booking. A failure leaves no list: she pays first and picks
  // after. An empty list that is not a failure is a full calendar.
  const wantTimes = atGate
    ? gateOutcome({ timing: a.timing, budget: a.budget }) === "eligible"
    : booking && !resumeLoading;
  /** `again`: the server has just called her time taken. A failed read then changes nothing. */
  const readTimes = useCallback((again = false) => {
    const stop = new AbortController();
    const limit = window.setTimeout(() => stop.abort(), FREE_TIMES_TIMEOUT_MS);
    let answered = false;
    fetch("/api/free-times", { signal: stop.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { times?: unknown; failed?: boolean } | null) => {
        if (!Array.isArray(d?.times) || d.failed) return;
        const open = d.times.filter(isSlot).filter((t) => !gone.current.has(t));
        answered = open.length > 0 || d.times.length === 0 || again;
        if (!answered) return;
        setTimes(open);
        setNoTimes(open.length === 0);
        // Back on her link: the time she had, while it is open.
        const had = recallHer(leadId)?.slot ?? "";
        if (!again && open.includes(had)) setPicked(had);
      })
      .catch(() => {})
      .finally(() => {
        window.clearTimeout(limit);
        if (!again) setUnread(!answered);
      });
  }, [leadId]);
  useEffect(() => {
    if (!wantTimes || timesAsked.current) return;
    timesAsked.current = true;
    readTimes();
  }, [wantTimes, readTimes]);
  // Whether the 4 books are offered, asked for once: with the call times, or as
  // soon as her link opens.
  const wantBooks = wantTimes || resumed;
  useEffect(() => {
    if (!wantBooks || booksAsked.current) return;
    booksAsked.current = true;
    void booksOn(BOOKS_WAIT_MS).then((on) => {
      if (on && !formReached.current) setOffer(true);
      setBooksHeard(true);
    });
  }, [wantBooks]);
  // With no list of times the payment stands under her score at once. On her link
  // it waits for the answer about the books, so it is drawn once.
  const cardWaits = resumed && !booksHeard;
  // With no open time left the payment page goes and her score says so.
  const noPay = useCallback((why: NoPay) => {
    setOfferOver(true);
    if (why !== "no_times") return;
    goTo.current = "pick-time";
    setPaying(false);
    setUnread(false);
    setNoTimes(true);
  }, []);
  /** Her tap on a time: the payment page opens with it. */
  const pickTime = (iso: string) => {
    goTo.current = "next-step";
    setPicked(iso);
    rememberHer(leadId, { slot: iso });
    setTaken(false);
    setOfferOver(false);
    setPaying(true);
  };
  const changeTime = () => {
    goTo.current = "pick-time";
    setPaying(false);
  };
  /** The server found her time passed or taken, before any payment: she picks another. */
  const timeTaken = () => {
    gone.current.add(picked);
    const left = (times ?? []).filter((t) => !gone.current.has(t));
    goTo.current = "pick-time";
    setTimes(left);
    setNoTimes(left.length === 0);
    setPicked("");
    rememberHer(leadId, { slot: "" });
    setTaken(true);
    setPaying(false);
    readTimes(true);
  };
  // The payment page and the times each open at their top, with the keyboard there.
  useLayoutEffect(() => {
    const el = goTo.current && document.getElementById(goTo.current);
    goTo.current = null;
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [paying]);
  // Someone at home decides with her: the score screen asks her to pick a time
  // they can join. A return visit has no taps, so it reads the answer this
  // device kept at the gate. It changes no gate: she can always book.
  const together = partnerAskedAfter(a) !== null || (resumed && decidesTogether(recallMoneyDecision()));
  // She can book and said she will come alone: her score asks her to talk at
  // home first, and everything under it that books waits until she asks to
  // book. A return visit has no taps, so it is never asked there.
  const askTalk = talksAtHomeFirst({ canBook: booking, asked: a, answer: a.partner, talked });
  const submitGate = useCallback(async () => {
    if (gateBusy) return;
    // Her number, read and checked by the one rule the server also applies
    // (lib/phone-check.ts). For a number that passes, phone10 is the same ten
    // digits this always posted.
    const phone10 = indianMobileDigits(gate.phone);
    if (!gate.name.trim()) { setGateErr("Please enter your name"); return; }
    if (!isIndianMobile(phone10)) { setGateErr(PHONE_ERROR); return; }
    setGateErr(""); setGateBusy(true);
    // Before the post: "Change it" is timed from here, so it always closes
    // ahead of the clock the server starts when it saves her row.
    const startedAt = Date.now();
    // She can reach this gate twice: the Back button on the score screen
    // returns here, and so does "Change it" under her score.
    // A second submit must CORRECT the lead she already has,
    // never mint a second one. Reusing the id makes /api/quiz-lead merge her
    // existing row, and makes both QuizComplete (quiz_<leadId>) and Lead
    // reuse event ids the ledger has already marked sent, so the resend is
    // skipped before any network call and Meta still sees exactly one.
    const resubmit = !!leadId;
    const id = leadId || `dq_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const firstName = gate.name.trim().split(/\s+/)[0] || "";
    const msNow = markers(a); const hitsNow = msNow.filter((m) => m.hit).length;
    const scoreNow = Math.round((hitsNow / MARKER_COUNT) * 100);
    const leadNow = scoreLead(toLeadAnswers(a));
    // Decided here, once, from the answers she actually gave, and remembered on
    // the device before anything else can fail. A gated lead still posts,
    // still fires QuizComplete and still gets her WhatsApp score message: the
    // gate decides what SHE is shown next, not whether she is a lead.
    const outcome = gateOutcome({ timing: a.timing, budget: a.budget });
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
    let utms: Record<string, string> = {}; let fbclid = ""; let visitorId = "";
    try {
      utms = getUtmParams(); fbclid = getFbclid(); visitorId = getVisitorId();
    } catch { /* blocked storage: her answers are posted without them */ }
    const fbcCookie = getFbc(); const fbpCookie = getFbp();
    let counted = true;
    // Did the server take the submission? Read only for the "Sent to
    // WhatsApp" line under her score; it decides nothing about Lead.
    let saved = false;
    try {
      // With the bot check off this is the same single fetch, byte for byte.
      const res = await postWithBotCheck(bot, "/api/quiz-lead", {
        leadId: id, name: gate.name.trim(), phone: phone10, email: "", leadEventId,
        city: a.city ?? "", age: a.age ?? "", diagnosis: a.diagnosis ?? "", onMedication: a.diagnosis ?? "",
        struggleDuration: a.stuck ?? "", biggestChallenge: a.pattern ?? "", triedBefore: a.tried ?? "",
        amountSpent: a.tried && a.tried !== "No, never" ? a.tried.replace("Yes, ", "") : "",
        goal: a.goal ?? "", budget: a.budget ?? "", timing: a.timing ?? "", decisionMaker: a.decision ?? "", profession: a.profession ?? "",
        partnerOnCall: partnerOnCallValue(a, a.partner),
        gateOutcome: outcome,
        symptoms: `Report: ${a.report ?? "—"} | Work: ${a.profession ?? "—"} | Pattern score: ${scoreNow}/100 (${hitsNow}/${MARKER_COUNT})`,
        leadScore: leadNow.score, leadTier: leadNow.tier,
        patternScore: scoreNow, markersHit: hitsNow, decidesAlone: a.decision === "Yes, I decide on my own",
        source: "decode_quiz",
        attribution: { ...utms, ...(fbclid && { fbclid }), ...(visitorId && { visitor_id: visitorId }), ...(fbcCookie && { fbc: fbcCookie }), ...(fbpCookie && { fbp: fbpCookie }) },
        // Her tap on the button, and the version of the words under it.
        consent: true, consentVersion: CONSENT_WORDING.quiz_gate.version,
      });
      saved = res.ok;
      if (bot.enabled) counted = await leadCounted(res);
      // The owner's own test, as the server recognised it: remember that on
      // this device. trackLead below then pushes `owner_test`, not `lead`, and
      // the booking page in this browser withholds its Schedule the same way.
      if (await answerSaysOwnerTest(res)) markOwnerDevice();
    } catch { /* score is shown regardless; the row write is best-effort */ }
    if (bot.enabled && counted && !resubmit) trackLead(leadUser, leadEventId);
    // Her money-decision answer, kept on this device for /booking-confirmed,
    // which shows "bring your family" only when someone decides with her
    // (lib/booked-page-family). The budget answer "after I discuss it at
    // home", offered until 28-Dec-2026, was kept in its place; none of
    // today's budget answers is. Display only; never sent anywhere.
    rememberMoneyDecision(partnerAskedAfter(a) === "budget" ? a.budget : a.decision);
    // Whether she has a thyroid report, for the offer on /session-booked.
    if (a.report) rememberReport(a.report.startsWith("Yes"));
    // Her question, for her link, the payment page and the booked page.
    rememberHer(id, { question: a.pattern ?? "", tablet: a.diagnosis === ON_TABLET, noReport: !!a.report && !a.report.startsWith("Yes"), slot: "" });
    setLeadId(id); setGateBusy(false); setI((n) => n + 1);
    // Clarity session tag (app/lib/clarity): the stage only, never her answers.
    clarityTag("funnel_stage", "quiz_completed");
    // Her number, to show back under the score: only when the server saved
    // the submission and counted it, which is when her result is on its way.
    const onItsWay = saved && counted;
    setSent(onItsWay ? { digits: phone10, at: startedAt } : null); setChangeOpen(onItsWay);
  }, [a, gate, gateBusy, bot, leadId]);

  // ── The look ────────────────────────────────────────────────────────────
  // Everything from here down is presentation. It reads the state above and
  // calls pick(), pickPartner() and submitGate() exactly as the old buttons
  // did; it decides nothing about what is tracked, stored or posted.
  const N = QUESTIONS.length;
  const q: Q | null = i >= 0 && i < N ? QUESTIONS[i] : null;
  // WHY THIS QUESTION EXISTS: the point is not the data, it is that reading the
  // question sets the expectation that the decision-maker joins the call. It is
  // asked only of a woman who has just said someone at home has a say, and
  // every one of its three answers continues to the next question.
  const showPartner = !!q && partnerOpen && partnerAskedAfter(a) === q.id;
  const phase: Phase = i < 0 ? "intro" : q ? "ask" : atGate ? "gate" : reading ? "reading" : "score";
  const turn: Turn | null = !q
    ? null
    : showPartner
      ? {
          key: "partner",
          line: PARTNER_ON_CALL_QUESTION,
          options: PARTNER_ON_CALL_OPTIONS.map((o) => o.label as string),
          grid: false,
          prev: a.partner,
        }
      : { key: q.id, line: q.q, options: q.options, shown: q.shown, grid: GRID.has(q.id), prev: a[q.id] };
  const turnKey = `${phase}:${turn?.key ?? ""}`;
  const note = (turn && NOTES[turn.key]) ?? "";
  const hint = (turn && HINTS[turn.key]) ?? "";

  // "3 of 12" (owner, 6-Dec-2026), counted off the list itself, so adding a
  // question can never leave a stale total. The follow-up shares the place of
  // the question before it, so the count never jumps for the woman who gets
  // it. The line has one more step than the count: the gate fills it, with no count.
  const progress = phase === "ask" ? (i + 1) / (N + 1) : 1;
  const count = phase === "ask" ? `${i + 1} of ${N}` : "";

  const announce =
    phase === "ask" && turn
      ? [note, turn.line, hint].filter(Boolean).join(" ")
      : phase === "gate"
        ? GATE_ASK
        : phase === "reading" || resumeLoading
          ? READING_LINE
          : paying
            ? "Step 3 of 3"
            : taken && !noTimes
              ? "That time was just taken. Pick another time."
            : noScore
              ? welcomeBackLine(resumeInit?.name ?? "", booking)
              : (offerOver || taken) && noTimes
                ? "New times open soon."
                : scoreSentence(score100, shownHits);

  /** The screen she is leaving, copied and slid out over the new one so the
   *  two pass each other. A still copy: inert, hidden from screen readers,
   *  no ids, no frames (the bot check's iframe would load a second time). */
  const leave = (to: Dir) => {
    if (reduced) return;
    const from = turnRef.current;
    const host = ghostRef.current;
    if (!from || !host) return;
    const ghost = from.cloneNode(true) as HTMLElement;
    ghost.querySelectorAll("iframe, script").forEach((n) => n.remove());
    ghost.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
    ghost.setAttribute("inert", "");
    host.replaceChildren(ghost);
    const x = to === "back" ? SLIDE_PX : -SLIDE_PX;
    const run = ghost.animate(
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: `translateX(${x}px)` },
      ],
      { duration: LEAVE_MS, easing: EASE_OUT, fill: "forwards" },
    );
    run.onfinish = () => ghost.remove();
  };

  const commit = (label: string) => {
    busy.current = false;
    leave("next");
    moved.current = true;
    readyAt.current = performance.now() + TAP_GUARD_MS;
    setChosen(null);
    setDir("next");
    if (showPartner) {
      pickPartner(label);
      return;
    }
    if (!q) return;
    pick(q, label);
  };

  /** Her tap holds red for a beat, then pick() records it exactly as before.
   *  `moveFocus`: she pressed Enter or Space on a focused option, so focus
   *  follows to the next screen. Taps and number keys leave focus alone. */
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
    // The gate opened by "Change it": Back is her score again, with the name
    // and number she sent. Once she has sent the gate, no question reopens.
    if (atGate && leadId) {
      moved.current = true;
      setGate(gateSent.current);
      setGateErr("");
      setReading(false);
      setI(QUESTIONS.length + 1);
      return;
    }
    const prev = i - 1;
    if (!showPartner && prev < 0) return;
    leave("back");
    moved.current = true;
    setChosen(null);
    setDir("back");
    if (showPartner) {
      setPartnerOpen(false);
      focusNext.current = viaKeyboard ? "back" : null;
      return;
    }
    const toPartner = partnerAskedAfter(a) === QUESTIONS[prev].id && !!a.partner;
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
    moved.current = true;
    setDir("first");
    void submitGate();
  };

  /** "Change it" under her score: back to the gate with her name and number
   *  still in the fields. It is for the number only: Back from there is her
   *  score (goBack). Submitting again corrects the lead she already has
   *  (submitGate reuses her lead id and her Lead event id). Refused once the
   *  window has passed, even if the timer that hides it has not fired yet. */
  const changeNumber = () => {
    if (!sent || Date.now() - sent.at > NUMBER_CHANGE_WINDOW_MS) { setChangeOpen(false); return; }
    gateSent.current = gate;
    moved.current = true;
    focusNext.current = "phone";
    // The pay step starts again with her score, and so does the offer around it.
    setOfferOver(false);
    setPaying(false);
    setReading(false);
    setDir("back");
    setI(QUESTIONS.length);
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

  // A resume link with a stored score: open at the top of the score picture, so
  // the calendar comes into view on a short phone. Not if she has scrolled.
  const showsSavedScore = resumed && statusLoaded && !noScore;
  useLayoutEffect(() => {
    if (showsSavedScore && window.scrollY === 0) stageRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [showsSavedScore]);

  // After each new screen: bring its top into view if she had scrolled down
  // to tap, and put keyboard focus somewhere useful.
  useLayoutEffect(() => {
    if (!moved.current) return; // first paint or a resume link: leave the page where it is
    moved.current = false;
    const behavior: ScrollBehavior = reduced ? "instant" : "smooth";
    const stage = stageRef.current;
    if (phase === "score") {
      stage?.scrollIntoView({ block: "start", behavior });
    } else {
      const top = topRef.current ?? stage;
      if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: "start", behavior });
    }

    const want = focusNext.current;
    focusNext.current = null;
    if (want === "back" && backRef.current) {
      backRef.current.focus({ preventScroll: true });
    } else if (want === "option") {
      turnRef.current?.querySelector<HTMLElement>("[data-opt], input")?.focus({ preventScroll: true });
    } else if (want === "phone") {
      // "Change it": the number is the field she came back to correct.
      turnRef.current?.querySelector<HTMLElement>("#gate-phone")?.focus({ preventScroll: true });
    }
  }, [turnKey, phase, reduced]);

  // ONE back control, under the answers, and it moves with its screen.
  // Clarity, 14 days to 21-Sep: the old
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
        disabled={gateBusy}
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
            <span className="cta-sub">Nothing to fill in.</span>
          </button>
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
        <Shell announce={announce}>
          <div ref={stageRef} className={`${s.stage} ${s.plain}`}>
            <div key={turnKey} className={s.turn}>
              <h2 className={s.ask} data-ask>
                {READING_LINE}
              </h2>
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
    if (resumeLoading) {
      // A return visit, and her row has not answered yet. One quiet line and
      // no number, so the first thing she sees is never a score that is not
      // hers.
      return (
        <Shell announce={announce}>
          <div ref={stageRef} className={`${s.stage} ${s.plain}`}>
            <h2 className={s.ask} data-ask>
              {READING_LINE}
            </h2>
          </div>
        </Shell>
      );
    }
    // Her number, shown back under the score (first two and last two digits
    // only), with a way to correct it while her result has not gone out yet.
    // Only on the visit she typed it: a return link carries no number, and
    // the page never asks the server for one.
    const sentTo = resumed ? "" : maskIndianMobile(sent?.digits ?? "");
    const sentLine = sentTo ? (
      <p className={s.sentTo}>
        Sent to WhatsApp <span data-tabular>{sentTo}</span>.
        {changeOpen && (
          <>
            {" "}Wrong number?{" "}
            <button type="button" className={s.change} onClick={changeNumber}>
              Change it
            </button>
            .
          </>
        )}
      </p>
    ) : null;
    // On a return visit her taps are gone, so the page cannot know whether she
    // has a report. One line that fits both sits above the booking instead.
    const resumeNote = resumed ? (
      <p className={`tp-note mx-auto mb-6 w-full max-w-[560px] text-left leading-[var(--lh-body)] text-[var(--t2)] text-[length:var(--fs-2xs)]`}>
        {RESUME_NOTE}
      </p>
    ) : null;
    // Her quiz answers, for the sheet columns.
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
      // Her work has its own Profession column; the copy in this sentence stays for older readers.
      profession: a.profession ?? "",
      symptoms: `Report: ${a.report ?? "—"} | Work: ${a.profession ?? "—"} | Pattern score: ${score100}/100 (${hits}/${MARKER_COUNT})`,
      leadScore: lead?.score,
      leadTier: lead?.tier,
    };
    // Her question: from her tap, or on her link from what this device kept.
    // Unknown stays unknown: then nothing on the screen speaks of it.
    const hers = herQuestion(resumed ? kept?.question : a.pattern);
    const noReport = a.report ? !hasReport : kept?.question ? kept.noReport : recallNoReport();
    // The payment page: for the time she picked, or with no list of times to pick from.
    const payPlace = (
      <BookingPlace onReach={reachForm}>
        <CallOffer
          heading="h1"
          step={paying}
          time={paying ? longTimeLabel(picked) : undefined}
          onChange={changeTime}
          locked={opening}
          question={hers?.ask}
          first={hers?.book}
          books={offer}
          noReport={noReport}
          over={offerOver}
        >
          <ScheduleClient
            wrapper="div"
            bare
            presetThyroid={a.diagnosis || (saidNoThyroid ? "No" : ON_TABLET)}
            existingLeadId={leadId || undefined}
            initial={resumeInit ?? { name: gate.name, phone: gate.phone }}
            extraAnswers={bookingAnswers}
            slot={paying ? picked : undefined}
            email={email}
            onEmail={setEmail}
            onTimeTaken={timeTaken}
            onBusy={setOpening}
            onNoPay={noPay}
          />
        </CallOffer>
      </BookingPlace>
    );
    if (booking && paying) return <Shell announce={announce}>{payPlace}</Shell>;
    const below = booking ? (
      <>
        {hers && <AnswerBlock question={hers} tablet={resumed ? !!kept?.tablet : a.diagnosis === ON_TABLET} noReport={noReport} />}
        {!askTalk && !unread && (
          <>
            {!noTimes && resumeNote}
            <TimePicker
              half={!!hers}
              state={noTimes ? "none" : times ? "open" : "loading"}
              times={times ?? []}
              picked={picked}
              together={together}
              taken={taken}
              onPick={pickTime}
              onNoneLeft={() => setUnread(true)}
            />
          </>
        )}
      </>
    ) : null;
    return (
      <Shell announce={announce}>
        {/* With a score this is only the point the page scrolls to: the top of
            the score picture. Without one it holds the welcome-back line. */}
        <div ref={stageRef} className={noScore ? `${s.stage} ${s.plain} ${s.scoreLine}` : undefined}>
          {noScore && (
            <h2 className={s.ask} data-ask>
              {welcomeBackLine(resumeInit?.name ?? "", booking)}
            </h2>
          )}
        </div>
        {/* No stored score on a return visit: no picture and no count at all. */}
        {!noScore && (
          <ScoreReport
            score100={score100}
            hits={shownHits}
            total={MARKER_COUNT}
            markers={resumed ? null : ms}
            mode={mode}
            below={below}
            talkFirst={askTalk ? () => setTalked(true) : undefined}
            range={a.budget}
            under={sentLine}
          />
        )}
        {/* The standing line the score card carries, said once on the return
            visit that has no score card (9-Dec-2026, WP-A4). */}
        {noScore && (
          <p className="mx-auto mt-6 w-full max-w-[560px] text-left text-[length:var(--fs-2xs)] leading-[var(--lh-body)] text-[var(--t2)]">
            {COACHING_LINE}
          </p>
        )}

        {noScore && below}

        {already ? (
          // Already booked (her resume link, after she booked). No link to
          // cal.com from here (C6): a bare cal.com page would book a second
          // call with no leadId. Her own reschedule and cancel links are in
          // her Cal.com confirmation email, so that is where this points.
          // White card on cream, no outline (premium look, 6-Dec-2026).
          <div className="mx-auto mt-8 max-w-[560px] p-6 text-left"
               style={{ background: "var(--dp-white)", borderRadius: "var(--dp-radius)" }}>
            {/* Booked is the only "already" state. Paid but not booked is
                answered by the booking card, which opens her calendar. */}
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
        ) : moneyGated ? (
          // "Not right now" to the budget question (lib/decode-gate.ts). The
          // coaching is paid and she has said she cannot invest now, so there
          // is no booking here at all: no scheduler, nothing to pay, and
          // ScoreReport's "plain" mode shows no button. She
          // gets a thank-you, free help, and the way back to /decode for when
          // she is ready. No price.
          // Links carry colour and underline in style (globals.css link reset);
          // the free help opens in a new tab so her score stays where it is.
          <div
            className="mx-auto mt-8 max-w-[560px] p-6 text-left"
            style={{ background: "var(--dp-white)", borderRadius: "var(--dp-radius)" }}
          >
            <p className="text-[length:var(--fs-lg)] font-bold text-[var(--t1)]">
              Thank you for being honest.
            </p>
            <p className="mt-2 text-[length:var(--fs-2xs)] leading-[var(--lh-body)] text-[var(--t2)]">
              The coaching is a paid programme, so I won&rsquo;t take up your time with a call
              right now. Here is some free help in the meantime.
            </p>
            <ul className="mt-3 list-none p-0">
              {KSHAMA_STORY && (
                <li>
                  <a
                    href={KSHAMA_STORY.src}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center text-[length:var(--fs-2xs)] font-bold"
                    style={{ minHeight: 44, color: "var(--p500)", textDecoration: "underline", textUnderlineOffset: "2px" }}
                  >
                    Watch Kshama&rsquo;s story
                  </a>
                </li>
              )}
              <li>
                <a
                  href={NURTURE_INSTAGRAM_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center text-[length:var(--fs-2xs)] font-bold"
                  style={{ minHeight: 44, color: "var(--p500)", textDecoration: "underline", textUnderlineOffset: "2px" }}
                >
                  Follow @heal_thyroid_with_swapnil on Instagram
                </a>
              </li>
            </ul>
            <p className="mt-3 text-[length:var(--fs-2xs)] leading-[var(--lh-body)] text-[var(--t2)]">
              <a
                href={NURTURE_MONEY_RETURN_PATH}
                className="inline-flex items-center"
                style={{ minHeight: 44, color: "var(--p500)", textDecoration: "underline", textUnderlineOffset: "2px" }}
              >
                When you are ready, you can come back and book here.
              </a>
            </p>
          </div>
        ) : gatedOut && !noScore ? (
          // "Not now" with a score: ScoreReport's "later" mode already holds
          // the 30-day line, the way back to /decode and Instagram.
          null
        ) : gatedOut ? (
          // "Not now" on a return visit with no stored score: there is no
          // picture to say it, so this card does. She said she is just
          // exploring. The calls are kept for women who are ready to start, so
          // there is no booking here: no scheduler and nothing to pay. She gets
          // the way back to /decode ("book from this page"), where she takes the
          // quiz again when she is ready, and Instagram, styled as on the money
          // card above.
          <div
            className="mx-auto mt-8 max-w-[560px] p-6 text-left"
            style={{ background: "var(--dp-white)", borderRadius: "var(--dp-radius)" }}
          >
            <p className="text-[length:var(--fs-lg)] font-bold text-[var(--t1)]">
              Come back when you are ready.
            </p>
            <p className="mt-2 text-[length:var(--fs-2xs)] leading-[var(--lh-body)] text-[var(--t2)]">
              I keep my calls for women who can start within 30 days. Your score is yours to keep.
              When you are ready,{" "}
              <a
                href={NURTURE_MONEY_RETURN_PATH}
                style={{ padding: "12px 0", color: "var(--p500)", textDecoration: "underline", textUnderlineOffset: "2px" }}
              >
                book from this page
              </a>
              .
            </p>
            <p className="mt-3">
              <a
                href={NURTURE_INSTAGRAM_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center text-[length:var(--fs-2xs)] font-bold"
                style={{ minHeight: 44, color: "var(--p500)", textDecoration: "underline", textUnderlineOffset: "2px" }}
              >
                Follow @heal_thyroid_with_swapnil on Instagram
              </a>
            </p>
          </div>
        ) : booking && !askTalk && unread && !cardWaits ? payPlace : null}
      </Shell>
    );
  }

  // The questions and the gate share one frame, so the screen she leaves can
  // slide out over the one that arrives (the ghost holds its copy).
  if (!turn && !atGate) return null;
  return (
    <Shell announce={announce}>
      <div ref={topRef} className={s.progress}>
        <div
          className={s.track}
          role="progressbar"
          aria-label="Progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          aria-valuetext={count ? `Question ${count}` : "All questions answered"}
        >
          <span className={s.fill} style={{ transform: `scaleX(${progress})` }} />
        </div>
        {count && (
          <span className={s.count} aria-hidden="true">
            {count}
          </span>
        )}
      </div>
      <div ref={stageRef} className={s.stage} data-dir={dir} style={vars({ "--slide": `${SLIDE_PX}px` })}>
        <div ref={ghostRef} className={s.ghost} aria-hidden="true" />
        <div ref={turnRef} key={turnKey} className={s.turn}>
          {turn ? (
            <>
              <p className={s.part}>{partAt(i)}</p>
              {note && <p className={s.note}>{note}</p>}
              <h2 className={s.ask} data-ask>
                {turn.line}
              </h2>
              {hint && <p className={s.hint}>{hint}</p>}
              <div
                className={turn.grid ? s.grid : s.list}
                role="group"
                aria-label={turn.line}
                data-busy={chosen ? "" : undefined}
                data-clarity-mask={turn.key === "pattern" ? "true" : undefined}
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
                      <span className={s.optText}>{turn.shown?.[n] ?? o}</span>
                      {isPrev && <span className="sr-only">, your earlier answer</span>}
                      <Check className={s.check} />
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <h2 className={s.ask} data-ask>
                {GATE_ASK}
              </h2>
              {/* A form, so Enter submits. The privacy link was taken out of
                  here on 5-Dec-2026 (owner's call). It is back in ONE place,
                  in the sentence under the button (QZ-04, LEG-04): her tap
                  agrees to how her answers are used, so the policy has to be
                  one tap away from it. The line under each Book button stays
                  removed. */}
              <form className={s.form} onSubmit={onGateSubmit} noValidate data-gate>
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
                <button
                  type="submit"
                  disabled={gateBusy}
                  aria-describedby="gate-agree"
                  className={`cta-button w-full ${s.submit}`}
                  style={{ opacity: gateBusy ? 0.7 : 1 }}
                >
                  {gateBusy ? "One moment…" : "Show my score"}
                </button>
                {/* Under the button, not inside it: two lines inside a pill
                    turned the button into an oval on phones. */}
                {/* Her tap is the yes, so it stands right at the button. The
                    words and their version are in lib/consent-wording.ts. The
                    link's colour and underline are inline because globals.css
                    resets every link with a rule no utility class can beat; it
                    opens in a new tab so her answers stay on this one. */}
                <p id="gate-agree" className={s.gateNote}>
                  {GATE_AGREE.before}
                  <a
                    href={QUIZ_GATE_PRIVACY_LINK.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--clinic-red)", textDecoration: "underline", textUnderlineOffset: "2px" }}
                  >
                    {GATE_AGREE.link}
                  </a>
                  {GATE_AGREE.after}
                </p>
              </form>
            </>
          )}
          {backRow}
        </div>
      </div>
    </Shell>
  );
}

/** Cream to the edges (the page is cream too), so the quiz never sits in a
 *  white block. `announce` is the polite live region for screen readers. */
function Shell({ children, announce }: { children: React.ReactNode; announce?: string }) {
  return (
    <section id="quiz" className={s.root} style={{ scrollMarginTop: 12 }}>
      {/* Takes her lead id out of the address while the page is still being
          parsed, before GTM runs (lib/lead-link.ts). */}
      <script dangerouslySetInnerHTML={{ __html: leadLinkSnippet() }} />
      {announce !== undefined && (
        <p className="sr-only" aria-live="polite">
          {announce}
        </p>
      )}
      {children}
    </section>
  );
}
