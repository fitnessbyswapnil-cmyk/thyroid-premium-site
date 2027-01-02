"use client";

import { useEffect, useState, useRef, useCallback, type ReactNode } from "react";
import localFont from "next/font/local";
import Cal, { getCalApi } from "@calcom/embed-react";
import { CAL_UI_CONFIG } from "@/lib/cal-theme";
import { readBookingSignals } from "../lib/booking-signals";
import { ownerDevice } from "../lib/analytics";
import { CALL_FEE_TEXT } from "../lib/pricing";
import { persistUserIdentity } from "../components/tracking/UserIdentityTracker";
import BookShelf from "../components/BookShelf";
import { BOOKS_WAIT_MS, booksOn, keepBooksLead } from "@/lib/book-shelf";
import { NATIVE_BOOKING_KEY } from "@/lib/booking-key";
import type { Step1Data } from "@/lib/booking-key";
import { calMetadataConfig } from "@/lib/cal-metadata";
import { handoffStore, readHandoff, writeHandoff } from "@/lib/booking-handoff";
import { parseFeeOrderId } from "@/lib/call-fee";
import { bookingLinkParams, leadLinkSnippet } from "@/lib/lead-link";
import { bookTime } from "@/lib/pay-step";
import { recordingOkLabel } from "@/lib/consent-wording";
import type { FeeState } from "@/lib/fee-state";
import {
  CHECK_EVERY_MS, LOADING, TOGETHER_LINE, afterPick, askAccess, bookedWords, booksUnder, followBooking, idsToAsk, nextView, noTimeText, notBookedLine, pickTimeHeading, savedDetailsAreHers, saysPaid,
  type Ids, type View,
} from "@/lib/session-booked-view";
import FunnelSteps from "@/app/components/FunnelSteps";
import FeeScreen, { ChatLink, Waiting } from "./FeeScreen";
import TimePicker from "./TimePicker";
import "../components/after-pay.css";
import "./session-booked.css";

/** The heading's face: the file and options of app/components/CallOffer.tsx. */
const wide = localFont({
  src: [{ path: "../fonts/archivo-expanded-800.woff2", weight: "800", style: "normal" }],
  display: "swap",
  variable: "--font-dp-wide",
  adjustFontFallback: false,
});

/**
 * Opens his WhatsApp with the sentence that no open time suits her. He gets a
 * card on his desk too.
 */
function NoTime({ leadId, className, children }: { leadId: string; className: string; children: ReactNode }) {
  return (
    <ChatLink
      words={noTimeText(leadId)}
      className={className}
      onTap={() => {
        fetch("/api/call-fee/no-time", {
          method: "POST",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ leadId }),
        }).catch(() => { /* her message in WhatsApp still says it */ });
      }}
    >
      {children}
    </ChatLink>
  );
}

// ── Cal.com Step ────────────────────────────────────
// Cal.com's own calendar. It stands in place of our time picker when that one
// cannot be used: the open times could not be read, or the server could not
// book the time she picked.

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
  prefillPhone = "",
  recordingOk = "",
  leadId = "",
  orderId = "",
}: {
  onBooked: (date: string, time: string, uid: string) => void;
  /** Her answer to the recording question on the booking card: "yes", "no", or "" when unknown. */
  recordingOk?: string;
  prefillName?: string;
  prefillPhone?: string;
  leadId?: string;
  orderId?: string;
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

      // The dark look (lib/cal-theme.ts). month_view = calendar with date picker
      // and time slots side-by-side (the wide container gives it room).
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
    <>
      {/* Shown to every woman alike: it depends on no answer of hers. */}
      <p className="sb-line">{TOGETHER_LINE}</p>

      <div className="sb-cal">
        {prefillPhone ? (
          // Cal.com prefills the number but lets her type over it, and a woman
          // who does gets her confirmation on a phone the funnel has never
          // messaged. The embed has no read-only option, so the next best thing
          // is to make an override deliberate rather than accidental — and
          // lib/booking-state confirms to both numbers when they differ.
          <p className="sb-phone">
            Your confirmation and call reminders go to{" "}
            <strong>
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
            // The embed writes every config key into the iframe's address, so
            // her email and the time she picked are not handed over.
            ...(prefillName ? { name: prefillName } : {}),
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
              // Only on one of the owner's own devices: his test booking
              // (lib/fee-schedule sendSchedule). Dropped on any other.
              owner_device: ownerDevice() ? "1" : "",
            }),
          }}
        />
      </div>
    </>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function SessionBooked() {
  const [show, setShow] = useState(false);
  // What the server says about her call fee, and the screen for it
  // (lib/session-booked-view.ts). Only "open" shows the times.
  const [view, setView] = useState<View>(LOADING);
  // The ids she is asked about by. They also go with her booking, so the
  // BOOKING_CREATED webhook can tie it back to her.
  const [ids, setIds] = useState<Ids>({ leadId: "", orderId: "" });
  const [step1Data, setStep1Data] = useState<Step1Data | null>(null);
  // Her name as this device holds it. The server's answer tells the first name only.
  const [heldName, setHeldName] = useState("");
  // Her answer to the recording question ("yes" / "no"), read from the booking
  // card's stored state. "" when this device holds none.
  const [recordingOk, setRecordingOk] = useState("");
  // Her booking takes long: she is told that her time is confirmed on WhatsApp.
  const [late, setLate] = useState(false);
  // Counts her returns with Back: a booking is followed anew after each.
  const [returns, setReturns] = useState(0);
  // A call booked for her minutes ago opens the booked page once in this tab.
  const [toBookedPage, setToBookedPage] = useState(() => !readHandoff(handoffStore(), Date.now()));
  // What she typed as her email. Until then it is the one this device holds.
  const [typed, setTyped] = useState<string | null>(null);
  // The last time the server began to book for her. Left out of the list when it
  // was taken.
  const [tapped, setTapped] = useState("");
  // Our picker cannot be used: Cal.com's calendar stands in its place.
  const [calendar, setCalendar] = useState(false);
  // Whether the 4 books are offered. null until the server says so or
  // BOOKS_WAIT_MS are over; after that it does not change on this page.
  const [books, setBooks] = useState<boolean | null>(null);
  // All 4 books stood open for her before: an earlier call of hers is over.
  const [hadAll, setHadAll] = useState(false);
  const submittedRef = useRef(false);     // guards the booking redirect (once)
  const namedRef = useRef(false);         // her name is known on this page

  // Who she is, when an answer says it.
  const know = useCallback((answer: FeeState | null) => {
    if (answer?.leadId) {
      const { leadId } = answer;
      setIds((was) => ({ ...was, leadId }));
    }
    if (answer?.books) setHadAll(answer.booksAll === true);
    if (answer?.firstName && !namedRef.current) {
      namedRef.current = true;
      const { firstName } = answer;
      // What the booking card stored beside her name, her email too, stays.
      setStep1Data((was) => ({ phone: "", email: "", thyroidCondition: "", thyroidDuration: "", mainGoal: "", ...was, name: firstName }));
      persistUserIdentity({ first_name: firstName });
    }
  }, []);
  // One answer from the server, asked for here or heard by the pay step.
  const take = useCallback((answer: FeeState | null) => {
    know(answer);
    const now = Date.now();
    setView((was) => nextView(was, answer, now));
  }, [know]);
  const ask = useCallback(async (who: Ids) => take(await askAccess(who)), [take]);

  // Entrance animation + detect native flow
  useEffect(() => {
    const t = setTimeout(() => setShow(true), 80);

    let stored: { step1?: Step1Data; leadId?: string; orderId?: string } = {};
    try {
      stored = JSON.parse(localStorage.getItem(NATIVE_BOOKING_KEY) || "{}") || {};
    } catch { /* blocked storage: her link says who she is */ }

    const asked = idsToAsk(bookingLinkParams(handoffStore()), stored);
    setIds(asked);

    // What this device holds about her goes with her booking and prefills her
    // email. Details saved for another lead id do not. With none, the server
    // takes her name and number from her row, and her first name comes with its
    // answer (know, above).
    if (savedDetailsAreHers(asked, stored.leadId)) {
      setRecordingOk(recordingOkLabel((stored as { recordingOk?: unknown }).recordingOk));
      if (stored.step1) {
        namedRef.current = !!stored.step1.name;
        setStep1Data(stored.step1);
        setHeldName(stored.step1.name || "");
        // Her number only when the booking card stored one. A woman who
        // came back on her link is not asked for it again (9-Dec-2026,
        // WP-A14), and an empty value here would overwrite a number this
        // device already holds from her quiz.
        // The same holds for her name, which comes with the server's answer then.
        if (stored.step1.name) persistUserIdentity({ first_name: stored.step1.name, ...(stored.step1.phone && { phone: stored.step1.phone }) });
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
  // Asked beside her fee, so the pay screen is drawn once, with the books or as
  // it is without them.
  useEffect(() => {
    void booksOn(BOOKS_WAIT_MS).then(setBooks);
  }, []);
  // Her fee has opened the times, or one is booked on it: the booked page
  // shows her books and her question too.
  const toBooked = view.screen === "open" || view.screen === "booking" || (view.answer?.state === "booked" && view.answer.justMade === true);
  useEffect(() => {
    if (toBooked) keepBooksLead(handoffStore(), ids.leadId, hadAll);
  }, [toBooked, ids.leadId, hadAll]);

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

  // ── Her tap on "Book" ────────────────────────────────────────────────────────
  // Books the time on the fee she has. Her ad click travels in `signals`, as it
  // does in Cal.com's metadata above. The screen after the answer is set as it is:
  // nextView() keeps an open calendar open. false: nothing was booked, she stays.
  const book = useCallback(async (slot: string, email: string): Promise<boolean> => {
    const leadId = ids.leadId || parseFeeOrderId(ids.orderId)?.leadId;
    if (!leadId) {
      setCalendar(true);
      return true;
    }
    const { utm, ...adIds } = readBookingSignals();
    const answer = await bookTime(leadId, {
      slot,
      email,
      name: heldName, // none: the server takes her full name from her row
      phone: step1Data?.phone ?? "",
      ...(recordingOk && { recordingOk: recordingOk === "yes" }),
      // owner_device only on one of the owner's own devices, as in the metadata above.
      signals: { ...adIds, ...utm, ...(ownerDevice() && { owner_device: "1" }) },
    });
    if (answer !== "failed") know(answer);
    const next = afterPick(answer, Date.now());
    if (next.calendar) setCalendar(true);
    if (next.view) {
      setTapped(slot);
      setLate(false);
      setToBookedPage(!readHandoff(handoffStore(), Date.now()));
      setView(next.view);
    }
    return next.calendar || !!next.view;
  }, [ids, step1Data, heldName, recordingOk, know]);
  const showCalendar = useCallback(() => setCalendar(true), []);

  // ── Her picked time is booked ────────────────────────────────────────────────
  // While the server says "booking" the page follows it there and shows no
  // times, whatever brought her here: her tap on "Book", the way back from a
  // payment, a reload, a second tab or Back. A call booked for her minutes ago is
  // asked for once, so that the booked page opens, unless this tab has shown it
  // already.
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
  const callOver = books === true && shelf === "after" && view.answer?.state === "pay" && view.answer.why === "call_time";
  const opened = view.screen === "open";
  const notBooked = view.answer?.state === "open" ? view.answer.notBooked : undefined;
  const notBookedWords = notBookedLine(notBooked, { paid });
  const waiting = view.screen === "loading" || view.screen === "not_now" ||
    (view.screen === "pay" && books === null) || (opened && books === null);
  const noneSuits = <p className="sb-none-suits"><NoTime leadId={ids.leadId} className="sb-link">None of these times suit me</NoTime></p>;

  return (
    <main className={`after-pay sb ${wide.variable}`}>
      {/* Takes her lead id and the order id out of the address while the page
          is still being parsed, before GTM runs (lib/lead-link.ts). */}
      <script dangerouslySetInnerHTML={{ __html: leadLinkSnippet() }} />

      <div
        className="sb-in"
        style={{
          opacity: show ? 1 : 0,
          transform: show ? "translateY(0)" : "translateY(18px)",
        }}
      >
        {(opened || justBooked || (view.screen === "booking" && !late)) && <FunnelSteps at={3} />}
        {((view.screen === "pay" && !callOver) || view.screen === "not_paid" || view.screen === "checking") && <FunnelSteps at={2} />}

        {waiting && <Waiting>One moment…</Waiting>}

        {/* After her call she comes for the books: they stand above the offer of a new call. */}
        {shelf && callOver && !waiting && <BookShelf leadId={ids.leadId} shelf={shelf} offered />}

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

        {opened && books !== null && (
          <>
            <h2 className="ap-title">{pickTimeHeading({ paid })}</h2>
            {notBookedWords && <p role="status" className="sb-status">{notBookedWords}</p>}
            {calendar || notBooked === "other" ? (
              <>
                <CalcomStep
                  onBooked={handleBooked}
                  prefillName={step1Data?.name || ""}
                  prefillPhone={step1Data?.phone || ""}
                  recordingOk={recordingOk}
                  leadId={ids.leadId}
                  orderId={ids.orderId}
                />
                {noneSuits}
              </>
            ) : (
              // Gone while a booking is made, so it reads the list again when it comes back.
              <TimePicker
                taken={notBooked === "taken" ? tapped : ""}
                email={typed ?? step1Data?.email ?? ""}
                onEmail={setTyped}
                onBook={book}
                onUnread={showCalendar}
                after={books && !hadAll ? "Next: your first book opens, and you can send me your report." : "Next: you can send me your report."}
                none={
                  <div className="sb-none">
                    <p>No open time right now.</p>
                    <p>{paid ? `Message me and I will fix a time with you, or return your ${CALL_FEE_TEXT}.` : "Message me and I will fix a time with you."}</p>
                    <NoTime leadId={ids.leadId} className="ap-main">Message me on WhatsApp</NoTime>
                  </div>
                }
              >
                {noneSuits}
              </TimePicker>
            )}
          </>
        )}

        {shelf && !callOver && !waiting && <BookShelf leadId={ids.leadId} shelf={shelf} offered={books === true} />}
      </div>
    </main>
  );
}
