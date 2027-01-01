"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import Cal, { getCalApi } from "@calcom/embed-react";
import { CAL_UI_CONFIG } from "@/lib/cal-theme";
import { readBookingSignals } from "../lib/booking-signals";
import { persistUserIdentity } from "../components/tracking/UserIdentityTracker";
import BookShelf from "../components/BookShelf";
import { CALL_FEE_TEXT } from "../lib/pricing";
import { BOOKS_WAIT_MS, booksOn, keepBooksLead } from "@/lib/book-shelf";
import { NATIVE_BOOKING_KEY } from "@/lib/booking-key";
import type { Step1Data } from "@/lib/booking-key";
import { calMetadataConfig } from "@/lib/cal-metadata";
import { handoffStore, readHandoff, writeHandoff } from "@/lib/booking-handoff";
import { bookingHeading, bookingLinkParams, leadLinkSnippet, openedFromLink } from "@/lib/lead-link";
import { recordingOkLabel } from "@/lib/consent-wording";
import { isSlot, timeLabel } from "@/lib/free-times";
import type { FeeState } from "@/lib/fee-state";
import {
  CHECK_EVERY_MS, LOADING, askAccess, bookedWords, booksUnder, followBooking, idsToAsk, nextView, noTimeText, notBookedLine, pickTimeHeading, savedDetailsAreHers, saysPaid,
  type Ids, type View,
} from "@/lib/session-booked-view";
import FeeScreen, { ChatLink, Waiting } from "./FeeScreen";

// ── Progress Stepper ──────────────────────────────────────────────────────────

// The three steps from here: this calendar is the first of them, picking her
// time. Until 30-Nov this page showed a four-step bar (profile, details, time,
// confirmed) left over from the paid flow, with her on step 3.
// The booking card before the calendar carries no step counter of its own
// (removed 11-Dec-2026).
const STEPS = [
  { id: 1, label: "Pick your time" },
  { id: 2, label: "Send your report" },
  { id: 3, label: "Get your answer" },
];

function ProgressStepper({ activeStep }: { activeStep: number }) {
  return (
    <div className="mb-8 flex items-center justify-center gap-0">
      {STEPS.map((step, i) => {
        const done = step.id < activeStep;
        const active = step.id === activeStep;
        return (
          <div key={step.id} className="flex items-center">
            <div className="flex flex-col items-center">
              <div
                className={`relative flex h-7 w-7 items-center justify-center rounded-full border text-[length:var(--fs-3xs)] font-bold transition-all duration-500 ${
                  done
                    ? "border-[#96661a]/60 bg-[#96661a]/20 text-[#96661a]"
                    : active
                    ? "border-[#96661a]/80 bg-[#96661a]/25 text-[#96661a] shadow-[0_0_14px_rgba(163, 114, 32,0.4)]"
                    : "border-[#96661a]/10 bg-white text-[#9c9384]"
                }`}
              >
                {done ? (
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                    <path d="M2 5l2.5 2.5 3.5-4" stroke="#96661a" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  <span>{step.id}</span>
                )}
                {active && (
                  <span className="absolute inset-0 animate-ping rounded-full bg-[#96661a]/20" />
                )}
              </div>
              <span
                className={`mt-1.5 hidden text-[length:var(--fs-3xs)] font-semibold uppercase tracking-[var(--ls-caps)] sm:block ${
                  done ? "text-[#96661a]/60" : active ? "text-[#96661a]/80" : "text-[#c9c0af]"
                }`}
              >
                {step.label}
              </span>
            </div>
            {i < STEPS.length - 1 && (
              <div
                className={`mx-2 h-px w-8 sm:w-12 transition-all duration-700 ${
                  step.id < activeStep ? "bg-[#96661a]/40" : "bg-[#96661a]/30"
                }`}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Cal.com Step (step 1: pick your time) ────────────────────────────────────

// Normalise an Indian mobile number to E.164 (+91XXXXXXXXXX). Handles bare
// 10-digit input, 91-prefixed 12-digit input, and passes anything else
// through untouched rather than corrupting an unusual format.
function toIndianE164(p: string): string {
  const d = p.replace(/\D/g, "");
  const ten = d.length === 12 && d.startsWith("91") ? d.slice(2) : d;
  return ten.length === 10 ? `+91${ten}` : p;
}

function CalcomStep({
  onBooked,
  prefillName = "",
  prefillEmail = "",
  prefillPhone = "",
  recordingOk = "",
  leadId = "",
  orderId = "",
  slot = "",
  headed = true,
}: {
  onBooked: (date: string, time: string, uid: string) => void;
  /** Her answer to the recording question on the booking card: "yes", "no", or "" when unknown. */
  recordingOk?: string;
  prefillName?: string;
  prefillEmail?: string;
  prefillPhone?: string;
  leadId?: string;
  orderId?: string;
  /** The open time she picked under her score, as UTC ISO, or "" for none. */
  slot?: string;
  /** Whether it draws its own heading. */
  headed?: boolean;
}) {
  // Idempotency: redirect fires AT MOST once per mount, even if Cal.com emits
  // bookingSuccessful more than once.
  const bookedRef = useRef(false);

  // Her first-party ad signals, handed to Cal.com so the booking webhook's
  // Schedule can carry them.
  //
  // The webhook has always READ fbc, fbp and visitor_id from booking metadata —
  // its comments describe the embed forwarding them. This page never did. So
  // every /decode booking reached Meta's Schedule, the one event the ads
  // optimise on, with an empty click id and a booking uid standing in for her
  // external id. Events Manager said as much on 13-Sep: "the fbc parameter
  // arrives via the Meta pixel but your server is sending an empty fbc", worth
  // an estimated +0.7 on Schedule's match quality.
  //
  // Read once, on the client (app/lib/booking-signals.ts).
  const [adSignals] = useState(readBookingSignals);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cal = await getCalApi({ namespace: "60min" });
      if (cancelled) return;

      // Premium, on-brand styling. month_view = calendar with date picker and
      // time slots side-by-side (the wide container gives it room). cal-brand
      // (plum-rose) drives the selected day + chosen slot highlight.
      cal("ui", CAL_UI_CONFIG);

      cal("on", {
        action: "bookingSuccessful",
        callback: (e: unknown) => {
          // Real booking only (never fires on page load), and at most once per mount.
          if (bookedRef.current) return;
          bookedRef.current = true;

          const data =
            ((e as { detail?: { data?: Record<string, any> } })?.detail?.data) || {};
          // Defensive extraction — Cal.com payload shape varies by version
          const startTime: string =
            data?.booking?.startTime ||
            data?.startTime ||
            data?.date ||
            data?.booking?.start ||
            data?.confirmedEvent?.startTime ||
            "";
          // Cal.com booking uid — the canonical booking id, IDENTICAL in the
          // BOOKING_CREATED webhook. The /booking-confirmed page keys the
          // Schedule event_id on it (schedule_<uid>) so the browser Pixel and
          // the Cal.com webhook CAPI deduplicate to a single Schedule.
          const uid: string =
            data?.uid ||
            data?.booking?.uid ||
            data?.confirmedEvent?.uid ||
            "";

          // Hand off to the parent, which stores the booking for the booked
          // page (lib/booking-handoff) and opens /booking-confirmed (where
          // Schedule fires on page load). Schedule is NOT fired here.
          const { date, time } = bookedWords(startTime);
          onBooked(date, time, uid);
        },
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [onBooked]);

  return (
    <div className="mx-auto w-full">
      {/* Heading — Fraunces display (site --font-display), Inter subline */}
      {headed && <div className="mb-3.5 text-center">
        <h2
          className="text-[length:var(--fs-xl)] font-bold leading-[var(--lh-heading)] tracking-[var(--ls-heading)] text-[#241f1a]"
          style={{ fontFamily: "var(--font-display), Georgia, serif" }}
        >
          {slot ? "Confirm your time" : "Choose a time that works for you"}
        </h2>
        <p className="mx-auto mt-2.5 max-w-[var(--measure-caption)] text-[length:var(--fs-3xs)] leading-[var(--lh-body)] text-[#6b6157]">
          Swapnil personally reviews your intake before the call. {slot ? "Confirm it below." : "Pick any open slot below."}
        </p>
      </div>}

      {/* The most common reason a good call ends in "let me talk to my husband"
          is that the person she shares the decision with was never on it. The
          fix costs nothing here: ask before the slot is chosen, when moving an
          hour is still free.

          Deliberately calm and shown to EVERYONE — no amber, no clock, no
          "spots left". A warning box would read as a hurdle in front of the
          calendar she has already paid to reach, and a conditional note would
          single out the women who answered one way in the quiz. It asks for
          nothing: no field, no checkbox, no second contact to capture. */}
      <div className="mx-auto mb-4 max-w-[var(--measure-prose)] border-t pt-3" style={{ borderColor: "rgba(36,31,26,0.10)" }}>
        <p className="text-[length:var(--fs-3xs)] font-medium text-[#241f1a]">Choosing your time</p>
        <p className="mt-1 text-[length:var(--fs-3xs)] leading-[var(--lh-tight)] text-[#6b6157]">
          If you make health decisions together with someone at home, please pick a slot
          when they are also free for 15 minutes. I would rather explain it once, to both
          of you, than have you relay it afterwards.
        </p>
      </div>

      {/* Elevated dark card wrapping the embed — blends into the dark page */}
      <div
        className="overflow-hidden rounded-[24px] p-2 sm:p-3"
        style={{
          background: "var(--bg-elevated)",
          boxShadow:
            "0 24px 70px rgba(36, 31, 26,0.14), inset 0 0 0 1px rgba(163, 114, 32,0.09)",
        }}
      >
        {prefillPhone ? (
          // Cal.com prefills the number but lets her type over it, and a woman
          // who does gets her confirmation on a phone the funnel has never
          // messaged. The embed has no read-only option, so the next best thing
          // is to make an override deliberate rather than accidental — and
          // lib/booking-state confirms to both numbers when they differ.
          <p
            className="mb-3 text-center text-[length:var(--fs-3xs)] leading-[var(--lh-body)]"
            style={{ color: "var(--t3)" }}
          >
            Your confirmation and call reminders go to{" "}
            <strong style={{ color: "var(--t2)" }}>
              +91 {String(prefillPhone).replace(/\D/g, "").slice(-10)}
            </strong>
            . Change the number below only if you want them somewhere else.
          </p>
        ) : null}
        <Cal
          namespace="60min"
          calLink="swapnilumbarkarfitness/60min"
          style={{ width: "100%", height: "100%", minHeight: "640px", overflow: "scroll" }}
          config={{
            layout: "month_view",
            // Cal.com opens on the details form for this time. It reads `slot`
            // from the iframe's query string, where the embed writes every
            // config key. The embed reads this config once, on first render.
            ...(slot ? { slot } : {}),
            ...(prefillName ? { name: prefillName } : {}),
            ...(prefillEmail ? { email: prefillEmail } : {}),
            // Cal.com smsReminderNumber / attendeePhoneNumber prefill (WhatsApp).
            // Explicit +91: a bare 10-digit number makes Cal.com GUESS the
            // country for its flag selector; E.164 makes India deterministic.
            ...(prefillPhone ? { attendeePhoneNumber: toIndianE164(prefillPhone), smsReminderNumber: toIndianE164(prefillPhone) } : {}),
            // Additive metadata only — ties the booking (and the BOOKING_CREATED
            // webhook) back to the lead, the payment and her ad click. Does NOT
            // affect the event_id (still schedule_<uid>) or the
            // bookingSuccessful handling.
            //
            // Flattened through calMetadataConfig because Cal.com String()s any
            // nested config value on its way into the iframe query string. This
            // block used to pass `metadata: { fbc, ... }`, which reached the
            // webhook as {"a":"[object Object]"} — every Schedule went to Meta
            // with no click id while Cal.com showed real bookings. Confirmed
            // again on 19-Sep: QuizComplete carried fbc, the Schedule 44
            // seconds later did not. See lib/cal-metadata.ts.
            ...calMetadataConfig({
              leadId,
              orderId,
              fbc: adSignals.fbc,
              fbp: adSignals.fbp,
              visitor_id: adSignals.visitor_id,
              utm_source: adSignals.utm.utm_source,
              utm_medium: adSignals.utm.utm_medium,
              utm_campaign: adSignals.utm.utm_campaign,
              utm_content: adSignals.utm.utm_content,
              utm_term: adSignals.utm.utm_term,
              // Her answer to the recording question, so it shows on the
              // Cal.com booking before the call. Dropped when unknown.
              recording_ok: recordingOk,
            }),
          }}
        />
      </div>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function SessionBooked() {
  const [show, setShow] = useState(false);
  // What the server says about her call fee, and the screen for it
  // (lib/session-booked-view.ts). Only "open" shows the calendar.
  const [view, setView] = useState<View>(LOADING);
  // The ids she is asked about by. They also thread into the Cal.com embed as
  // metadata, so the BOOKING_CREATED webhook can tie a booking back to her.
  const [ids, setIds] = useState<Ids>({ leadId: "", orderId: "" });
  const [step1Data, setStep1Data] = useState<Step1Data | null>(null);
  // Her answer to the recording question ("yes" / "no"), read from the booking
  // card's stored state. "" when this device holds none.
  const [recordingOk, setRecordingOk] = useState("");
  // The time she picked under her score, once the calendar says it is still
  // open. "" when there is none to pass, null while that is being asked.
  const [slot, setSlot] = useState<string | null>(null);
  // Her booking takes long: she is told that her time is confirmed on WhatsApp.
  const [late, setLate] = useState(false);
  // Counts her returns with Back: a booking is followed anew after each.
  const [returns, setReturns] = useState(0);
  // A call booked for her minutes ago opens the booked page once in this tab.
  const [toBookedPage, setToBookedPage] = useState(() => !readHandoff(handoffStore(), Date.now()));
  // She came on a link with her lead id (WhatsApp), not from the booking card.
  const [fromLink, setFromLink] = useState(false);
  // Whether the 4 books are offered. null until the server says so or
  // BOOKS_WAIT_MS are over; after that it does not change on this page.
  const [books, setBooks] = useState<boolean | null>(null);
  const submittedRef = useRef(false);     // guards the booking redirect (once)
  const namedRef = useRef(false);         // her name is known on this page

  // One answer from the server, asked for here or heard by the pay step.
  const take = useCallback((answer: FeeState | null) => {
    if (answer?.leadId) {
      const { leadId } = answer;
      setIds((was) => ({ ...was, leadId }));
    }
    if (answer?.firstName && !namedRef.current) {
      namedRef.current = true;
      setStep1Data({ name: answer.firstName, phone: "", email: "", thyroidCondition: "", thyroidDuration: "", mainGoal: "" });
      persistUserIdentity({ first_name: answer.firstName });
    }
    const now = Date.now();
    setView((was) => nextView(was, answer, now));
  }, []);
  const ask = useCallback(async (who: Ids) => take(await askAccess(who)), [take]);

  // Entrance animation + detect native flow
  useEffect(() => {
    const t = setTimeout(() => setShow(true), 80);

    let stored: { step1?: Step1Data; leadId?: string; orderId?: string } = {};
    try {
      stored = JSON.parse(localStorage.getItem(NATIVE_BOOKING_KEY) || "{}") || {};
    } catch { /* blocked storage: her link says who she is */ }

    setFromLink(openedFromLink());
    const asked = idsToAsk(bookingLinkParams(handoffStore()), stored);
    setIds(asked);

    // What this device holds about her prefills the calendar. Details saved for
    // another lead id do not. With none, Cal.com asks for them, and her first
    // name comes with the server's answer (take, above).
    if (savedDetailsAreHers(asked, stored.leadId)) {
      setRecordingOk(recordingOkLabel((stored as { recordingOk?: unknown }).recordingOk));
      if (stored.step1) {
        namedRef.current = true;
        setStep1Data(stored.step1);
        // Her number only when the booking card stored one. A woman who
        // came back on her link is not asked for it again (9-Dec-2026,
        // WP-A14), and an empty value here would overwrite a number this
        // device already holds from her quiz.
        persistUserIdentity({ first_name: stored.step1.name, ...(stored.step1.phone && { phone: stored.step1.phone }) });
      }
    }
    void ask(asked);

    // Her identity comes from what the quiz stored on this device (above),
    // never from the page address (TRK-02).

    return () => clearTimeout(t);
  }, [ask]);

  // Back from the booked page or from Cashfree, the browser may show this page as
  // she left it. What she sees then comes from the server again.
  useEffect(() => {
    const back = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      submittedRef.current = false;
      setLate(false);
      setToBookedPage(!readHandoff(handoffStore(), Date.now()));
      setReturns((n) => n + 1);
      setView(LOADING);
      void ask(ids);
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, [ids, ask]);

  // ── After the answer ─────────────────────────────────────────────────────────
  // A payment on its way is asked about again until it is settled or two
  // minutes are over. Her saved answers offer no call: back to her own score,
  // which shows no booking (app/decode/DecodeQuiz.tsx). replace, so Back does
  // not bring her here again.
  useEffect(() => {
    if (view.screen === "not_now") window.location.replace(`/decode/quiz?leadId=${encodeURIComponent(ids.leadId)}`);
    if (view.screen !== "checking") return;
    const t = setTimeout(() => void ask(ids), CHECK_EVERY_MS);
    return () => clearTimeout(t);
  }, [view, ids, ask]);

  // ── The 4 books ──────────────────────────────────────────────────────────────
  // Asked beside her fee, so the pay screen and the calendar are drawn once,
  // with the books or as they are without them.
  useEffect(() => {
    void booksOn(BOOKS_WAIT_MS).then(setBooks);
  }, []);
  // Her fee has opened the calendar: the booked page shows her books too.
  useEffect(() => {
    if (view.screen === "open") keepBooksLead(handoffStore(), ids.leadId);
  }, [view.screen, ids.leadId]);

  // ── The time she picked ──────────────────────────────────────────────────────
  // Cal.com does not say on opening that a time is taken, so a stored one is
  // checked first. Taken, past, malformed or no answer in 5 seconds: no time is
  // passed and she sees the normal calendar. With none stored nothing is asked.
  useEffect(() => {
    let cancelled = false;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    (async () => {
      let open = "";
      try {
        const picked: unknown = JSON.parse(localStorage.getItem(NATIVE_BOOKING_KEY) || "{}").slot;
        if (isSlot(picked) && Date.parse(picked) > Date.now()) {
          const res = await fetch(`/api/free-times?at=${encodeURIComponent(picked)}`, { cache: "no-store", signal: ctl.signal });
          const json = (await res.json()) as { open?: boolean };
          if (json.open === true) open = picked;
        }
      } catch { /* no answer: the normal calendar */ }
      if (!cancelled) setSlot(open);
    })();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      ctl.abort();
    };
  }, []);

  // On a confirmed Cal.com booking: store the booking for the booked page
  // (this tab's sessionStorage, lib/booking-handoff), then open
  // /booking-confirmed with a bare address. Schedule fires there on load, keyed
  // schedule_<uid> so it dedupes with the Cal.com webhook CAPI. Schedule is NOT
  // fired here. Her row and her confirmation message are /api/cal-webhook's
  // job, so nothing is posted from this page.
  const handleBooked = useCallback((date: string, time: string, uid: string) => {
    if (submittedRef.current) return;
    submittedRef.current = true;

    let stored: { step1?: Step1Data } | null = null;
    try {
      const storedRaw = localStorage.getItem(NATIVE_BOOKING_KEY);
      stored = storedRaw ? JSON.parse(storedRaw) as { step1?: Step1Data } : null;
    } catch { /* blocked storage: the booked page still opens */ }

    // Clear localStorage now that the booking is captured.
    try { localStorage.removeItem(NATIVE_BOOKING_KEY); } catch { /* non-critical */ }

    const name = (step1Data?.name || stored?.step1?.name || "");
    writeHandoff(handoffStore(), { uid, name, date, time }, Date.now());

    window.location.href = "/booking-confirmed";
  }, [step1Data]);

  // ── Her picked time is booked ────────────────────────────────────────────────
  // While the server says "booking" the page follows it there and shows no
  // calendar, whatever brought her here: the way back from a payment, her tap
  // with a fee still open, a reload, a second tab or Back. A call booked for her
  // minutes ago is asked for once, so that the booked page opens, unless this
  // tab has shown it already.
  const justBooked = view.screen === "booked" && view.answer?.state === "booked" && view.answer.justMade === true && toBookedPage;
  const following = view.screen === "booking" || justBooked;
  useEffect(() => {
    if (!following) return;
    let stopped = false;
    void followBooking(ids, {
      late: () => (justBooked ? setToBookedPage(false) : setLate(true)),
      ended: (answer) => {
        setToBookedPage(false);
        take(answer);
      },
      stopped: () => stopped,
    }).then((booking) => {
      if (!booking || stopped) return;
      const { date, time } = bookedWords(booking.start);
      handleBooked(date, time, booking.uid);
    });
    return () => {
      stopped = true;
    };
  }, [following, justBooked, returns, ids, take, handleBooked]);

  const paid = saysPaid(view.answer);
  const shelf = booksUnder(view);
  const opened = view.screen === "open";
  const notBooked = view.answer?.state === "open" ? view.answer.notBooked : undefined;
  // A time that Cal.com called taken is not offered again.
  const offered = notBooked === "taken" ? "" : slot;
  const notBookedWords = notBookedLine(notBooked, { paid, slot: offered ?? "" });
  const waiting = view.screen === "loading" || view.screen === "not_now" ||
    (view.screen === "pay" && books === null) || (opened && (books === null || slot === null));

  return (
    <main
      className="relative min-h-screen overflow-hidden"
      style={{ background: "var(--bg-page)", color: "var(--t1)" }}
    >
      {/* Takes her lead id and the order id out of the address while the page
          is still being parsed, before GTM runs (lib/lead-link.ts). */}
      <script dangerouslySetInnerHTML={{ __html: leadLinkSnippet() }} />

      {/* Ambient brand tints (plum-rose) */}
      <div aria-hidden className="pointer-events-none fixed inset-0 z-0">
        <div
          className="absolute left-1/2 top-0 h-[500px] w-[700px] -translate-x-1/2 rounded-full blur-[120px]"
          style={{ background: "radial-gradient(ellipse, rgba(163, 114, 32,0.10) 0%, transparent 70%)" }}
        />
        <div className="absolute bottom-0 left-0 h-[300px] w-[300px] rounded-full blur-[110px]" style={{ background: "rgba(163, 114, 32,0.09)" }} />
        <div className="absolute bottom-0 right-0 h-[300px] w-[300px] rounded-full blur-[110px]" style={{ background: "rgba(184,147,74,0.08)" }} />
      </div>

      <div
        className="relative z-10 mx-auto max-w-[920px] px-5 pb-20 pt-12 transition-all duration-700"
        style={{
          opacity: show ? 1 : 0,
          transform: show ? "translateY(0)" : "translateY(18px)",
        }}
      >
        {view.screen !== "booked" && view.screen !== "booking" && <ProgressStepper activeStep={1} />}

        {waiting && <Waiting>Opening your calendar…</Waiting>}

        {justBooked ? <Waiting>Booking your time…</Waiting> : <FeeScreen
          view={view}
          leadId={ids.leadId}
          books={books}
          late={late}
          onState={take}
          onPay={() => setView((was) => ({ ...was, screen: "pay" }))}
          onAskAgain={() => {
            setView(LOADING);
            void ask(ids);
          }}
        />}

        <AnimatePresence mode="wait">
          {opened && books !== null && slot !== null && (
          <motion.div
            key="booking"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
          >
            {notBookedWords && (
              <p role="status" className="mb-5 text-center text-[length:var(--fs-2xs)] font-semibold leading-[var(--lh-body)] text-[#241f1a]">
                {notBookedWords}
              </p>
            )}
            {/* With the books offered: one heading, then the calendar. */}
            {books ? (
              <div className="mb-5 text-center">
                <h2
                  className="text-[length:var(--fs-xl)] font-bold leading-[var(--lh-heading)] tracking-[var(--ls-heading)] text-[#241f1a]"
                  style={{ fontFamily: "var(--font-display), Georgia, serif" }}
                >
                  {pickTimeHeading({ paid, slot: offered ?? "" })}
                </h2>
                {paid && <p className="mt-2 text-[length:var(--fs-base)] text-[#5d544a]">Your {CALL_FEE_TEXT} is received.</p>}
                {offered && <p data-clarity-mask="true" className="mt-2 text-[length:var(--fs-base)] font-semibold text-[#241f1a]">{timeLabel(offered)}</p>}
              </div>
            ) : (
            /* Place-held confirmation — unmistakable, then the calendar. */
            <div
              className="mb-6 rounded-2xl border p-4 text-center"
              style={{ borderColor: "rgba(160,124,51,0.45)", background: "rgba(160,124,51,0.08)" }}
            >
              <div className="mb-1.5 flex items-center justify-center gap-2">
                <div
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border"
                  style={{ borderColor: "rgba(163, 114, 32,0.45)", background: "rgba(163, 114, 32,0.12)" }}
                >
                  <svg width="13" height="13" viewBox="0 0 14 14" fill="none">
                    <path d="M2 7l3 3 7-7" stroke="#96661a" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <p className="text-[length:var(--fs-3xs)] font-bold" style={{ color: "var(--t1)" }}>
                  {bookingHeading(step1Data?.name, { fromLink, slot: offered ?? "" })}
                </p>
              </div>
              <p data-clarity-mask={offered ? "true" : undefined} className="text-[length:var(--fs-3xs)]" style={{ color: "#96661a" }}>
                {offered ? `Confirm your time below: ${timeLabel(offered)}.` : "Pick your call time below."}
              </p>
              <p className="mt-1.5 text-[length:var(--fs-3xs)]" style={{ color: "#6b6157" }}>
                After booking, send your latest thyroid reports (TSH, T3, T4) on WhatsApp — Swapnil reviews them personally before your call.
              </p>
            </div>
            )}

            <CalcomStep
              onBooked={handleBooked}
              prefillName={step1Data?.name || ""}
              prefillEmail={step1Data?.email || ""}
              prefillPhone={step1Data?.phone || ""}
              recordingOk={recordingOk}
              leadId={ids.leadId}
              orderId={ids.orderId}
              slot={offered ?? ""}
              headed={!books}
            />

            {/* He gets a card on his desk and her message in WhatsApp. */}
            <p className="mt-4 text-center text-[length:var(--fs-2xs)]">
              <ChatLink
                words={noTimeText(ids.leadId)}
                style={{ display: "inline-block", padding: "12px 8px", color: "#6b6157", textDecoration: "underline", textUnderlineOffset: 3 }}
                onTap={() => {
                  fetch("/api/call-fee/no-time", {
                    method: "POST",
                    keepalive: true,
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ leadId: ids.leadId }),
                  }).catch(() => { /* her message in WhatsApp still says it */ });
                }}
              >
                None of these times suit me
              </ChatLink>
            </p>
          </motion.div>
          )}
        </AnimatePresence>

        {shelf && !waiting && <BookShelf leadId={ids.leadId} />}
      </div>
    </main>
  );
}
