"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import Cal, { getCalApi } from "@calcom/embed-react";
import { CAL_UI_CONFIG } from "@/lib/cal-theme";
import { getFbc as getFbcCookie, getFbp, getVisitorId, getUtmParams } from "@/lib/tracking";
import { trackPurchase, getFbc as getFbcCached } from "../lib/analytics";
import { SESSION_PRICE } from "../lib/pricing";
import { persistUserIdentity } from "../components/tracking/UserIdentityTracker";
import { NATIVE_BOOKING_KEY } from "@/lib/booking-key";
import type { Step1Data } from "@/lib/booking-key";
import { calMetadataConfig, calUtmEntries } from "@/lib/cal-metadata";
import { handoffStore, writeHandoff } from "@/lib/booking-handoff";
import { bookingHeading, bookingLinkParams, leadLinkSnippet, openedFromLink } from "@/lib/lead-link";
import { recordingOkLabel } from "@/lib/consent-wording";
import { isSlot, timeLabel } from "@/lib/free-times";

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
  // Read once, on the client. The cookie is the real _fbc; the cached value is
  // rebuilt from the fbclid she landed with, for the phone that blocks it.
  //
  // utm is the ad link she landed with (DATA-02): the five UTM values, each cut
  // to 200 characters. The booking webhook writes them to her Leads row, and
  // only into cells that are still empty. No Meta event reads them. Read in its
  // own try, so a browser that refuses the UTM read still hands over the three
  // signals above exactly as before.
  const [adSignals] = useState(() => {
    if (typeof window === "undefined") return { fbc: "", fbp: "", visitor_id: "", utm: calUtmEntries({}) };
    let utm = calUtmEntries({});
    try {
      utm = calUtmEntries(getUtmParams());
    } catch {
      /* blocked storage: no UTM on this booking */
    }
    try {
      return { fbc: getFbcCookie() || getFbcCached(), fbp: getFbp(), visitor_id: getVisitorId(), utm };
    } catch {
      return { fbc: "", fbp: "", visitor_id: "", utm };
    }
  });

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

          let dateStr = "";
          let timeStr = "";
          // Formatted in India time, not the device's own zone. These strings
          // are shown on /booking-confirmed under "India Standard Time" and
          // turned into the Google Calendar link there (pinned to
          // Asia/Kolkata). A phone set to another zone used to get them in its
          // own local time.
          if (startTime) {
            const dt = new Date(startTime);
            if (!isNaN(dt.getTime())) {
              dateStr = dt.toLocaleDateString("en-IN", {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
                timeZone: "Asia/Kolkata",
              });
              timeStr = dt.toLocaleTimeString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
                hour12: true,
                timeZone: "Asia/Kolkata",
              });
            }
          }

          // Hand off to the parent, which stores the booking for the booked
          // page (lib/booking-handoff) and opens /booking-confirmed (where
          // Schedule fires on page load). Schedule is NOT fired here.
          onBooked(dateStr, timeStr, uid);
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
      <div className="mb-3.5 text-center">
        <h2
          className="text-[length:var(--fs-xl)] font-bold leading-[var(--lh-heading)] tracking-[var(--ls-heading)] text-[#241f1a]"
          style={{ fontFamily: "var(--font-display), Georgia, serif" }}
        >
          {slot ? "Confirm your time" : "Choose a time that works for you"}
        </h2>
        <p className="mx-auto mt-2.5 max-w-[var(--measure-caption)] text-[length:var(--fs-3xs)] leading-[var(--lh-body)] text-[#6b6157]">
          Swapnil personally reviews your intake before the call. {slot ? "Confirm it below." : "Pick any open slot below."}
        </p>
      </div>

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
  // Entitlement to see the calendar, decided by the server. "checking" holds
  // the calendar back until /api/booking-access answers, and stays up while a
  // gated woman is sent back to her score.
  const [access, setAccess] = useState<"checking" | "granted" | "denied">("checking");
  const [step1Data, setStep1Data] = useState<Step1Data | null>(null);
  // Her answer to the recording question ("yes" / "no"), read from the booking
  // card's stored state. "" when this device holds none.
  const [recordingOk, setRecordingOk] = useState("");
  // leadId + orderId thread into the Cal.com embed as metadata so the
  // BOOKING_CREATED webhook can tie a booking back to the right lead/payment.
  const [leadId, setLeadId] = useState("");
  const [orderId, setOrderId] = useState("");
  // The time she picked under her score, once the calendar says it is still
  // open. "" when there is none to pass, null while that is being asked.
  const [slot, setSlot] = useState<string | null>(null);
  // She came on a link with her lead id (WhatsApp), not from the booking card.
  const [fromLink, setFromLink] = useState(false);
  const submittedRef = useRef(false);     // guards the booking redirect (once)
  const purchaseFiredRef = useRef(false); // guards the page-load Purchase (once)

  // Entrance animation + detect native flow
  useEffect(() => {
    const t = setTimeout(() => setShow(true), 80);

    const p = bookingLinkParams(handoffStore());
    const urlLeadId = p.get("leadId") || "";
    setFromLink(openedFromLink());
    const urlOrderId = p.get("order_id") || p.get("orderId") || "";
    if (urlLeadId) setLeadId(urlLeadId);
    if (urlOrderId) setOrderId(urlOrderId);

    // Primary: localStorage has the full step1 payload
    let foundInStorage = false;
    try {
      const raw = localStorage.getItem(NATIVE_BOOKING_KEY);
      if (raw) {
        const stored = JSON.parse(raw) as { step1: Step1Data; startedAt: string; leadId?: string; orderId?: string };
        if (stored.leadId) setLeadId(stored.leadId);
        setRecordingOk(recordingOkLabel((stored as { recordingOk?: unknown }).recordingOk));
        if (stored.orderId) setOrderId(stored.orderId);
        if (stored.step1) {
          setStep1Data(stored.step1);
          foundInStorage = true;
          // Her number only when the booking card stored one. A woman who
          // came back on her link is not asked for it again (9-Dec-2026,
          // WP-A14), and an empty value here would overwrite a number this
          // device already holds from her quiz.
          persistUserIdentity({ first_name: stored.step1.name, ...(stored.step1.phone && { phone: stored.step1.phone }) });
        }
      }
    } catch { /* non-critical */ }

    // Fallback: localStorage empty but her link carried a leadId (different browser/device).
    // Fetch her first name so the greeting still works. That is all the route
    // returns: a lead id in a link must not unlock her number or email. Phone
    // and email stay empty here, and the Cal.com form asks for both.
    if (!foundInStorage && urlLeadId) {
      fetch(`/api/leads/${encodeURIComponent(urlLeadId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { firstName?: string } | null) => {
          if (data?.firstName) {
            setStep1Data({
              name: data.firstName,
              phone: "",
              email: "",
              thyroidCondition: "",
              thyroidDuration: "",
              mainGoal: "",
            });
            persistUserIdentity({ first_name: data.firstName });
          }
        })
        .catch(() => { /* non-critical */ });
    }

    // Her identity comes from what the quiz stored on this device (above),
    // never from the page address (TRK-02).

    return () => clearTimeout(t);
  }, []);

  // ── Entitlement check ────────────────────────────────────────────────────────
  // Runs once on mount against every identifier we hold: the order id from her
  // link or the localStorage bridge, and the lead id. The server decides; this
  // only renders the answer. No answer in 5 seconds opens the calendar.
  useEffect(() => {
    let cancelled = false;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    (async () => {
      const p = bookingLinkParams(handoffStore());
      let oid = p.get("order_id") || p.get("orderId") || "";
      let lid = p.get("leadId") || "";
      try {
        const raw = localStorage.getItem(NATIVE_BOOKING_KEY);
        if (raw) {
          const stored = JSON.parse(raw) as { orderId?: string; leadId?: string };
          if (!oid && stored.orderId) oid = stored.orderId;
          if (!lid && stored.leadId) lid = stored.leadId;
        }
      } catch { /* non-critical */ }

      if (!oid && !lid) {
        if (!cancelled) setAccess("denied");
        return;
      }

      try {
        const qs = new URLSearchParams();
        if (oid) qs.set("orderId", oid);
        if (lid) qs.set("leadId", lid);
        const res = await fetch(`/api/booking-access?${qs.toString()}`, { cache: "no-store", signal: ctl.signal });
        if (!res.ok) throw new Error(`booking-access ${res.status}`);
        const json = (await res.json()) as { allowed?: boolean; gated?: boolean };
        if (cancelled) return;
        // Her saved answers offer no call: back to her own score, which shows
        // no booking (app/decode/DecodeQuiz.tsx). replace, so Back does not
        // bring her here again.
        if (json.gated && lid) {
          window.location.replace(`/decode/quiz?leadId=${encodeURIComponent(lid)}`);
          return;
        }
        setAccess(json.allowed ? "granted" : "denied");
      } catch {
        // No answer from the route. She holds an order id or a lead id, so the
        // calendar opens, as it does when the server cannot read the sheet.
        if (!cancelled) setAccess("granted");
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      ctl.abort();
    };
  }, []);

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

  // ── A browser Purchase on page load, fired ONLY when an order id is present ──
  // The order id comes from her link (?order_id / ?orderId) or the stored
  // booking. The free booking arrives with a lead id and no order id, so it
  // never fires this. The Rs 299 checkout that used to supply one is retired
  // (30-Nov-2026). The only known source left is /payment-success, and only IF
  // a kept Cashfree programme form or payment link returns there, which has
  // NOT been checked (owner check, audit INVENTORY #810). If one does, this
  // pushes `purchase`, which no live GTM tag listens for (v529).
  // What happens to this block waits on that check.
  //
  // NOT TOUCHED BY THE BOOKING HAND-OFF CHANGE (9-Dec-2026, BK-04 step 7): this
  // block, every order-id read on this page, trackPurchase in
  // app/lib/analytics.ts, app/payment-success/page.tsx and
  // app/api/verify-payment/route.ts are all exactly as they were. Retiring
  // them is one later commit of its own, made only after the owner has read
  // the return URL of every Cashfree payment link and form (OWN-21).
  //
  // As built: guarded so
  // Purchase fires AT MOST once per order, even on refresh / back-forward
  // navigation:
  //   • purchaseFiredRef       → once per mount
  //   • sessionStorage key     → once per order id, across remounts in this tab
  // event_id = Purchase_<orderId> (shared with /api/events AND the Cashfree
  // webhook) so Meta deduplicates the browser Pixel, direct CAPI, and the
  // payment-webhook CAPI into a SINGLE Purchase. value = the REAL charged amount
  // (read dynamically from storage; never hardcoded), falling back to SESSION_PRICE.
  useEffect(() => {
    if (purchaseFiredRef.current) return;

    // Resolve the order id from her link first, then from stored booking.
    const p = bookingLinkParams(handoffStore());
    let oid = p.get("order_id") || p.get("orderId") || "";
    let amount: number | undefined;
    let lead: Step1Data | null = step1Data;

    try {
      const raw = localStorage.getItem(NATIVE_BOOKING_KEY);
      if (raw) {
        const stored = JSON.parse(raw) as { step1?: Step1Data; orderId?: string; amount?: number };
        if (!oid && stored.orderId) oid = stored.orderId;
        if (typeof stored.amount === "number") amount = stored.amount;
        if (!lead && stored.step1) lead = stored.step1;
      }
    } catch { /* non-critical */ }

    // No order id → never mint a fake Purchase.
    if (!oid) return;

    // Once-per-order guard across remounts in this tab.
    const sessionKey = `purchase_fired_${oid}`;
    try {
      if (sessionStorage.getItem(sessionKey)) {
        purchaseFiredRef.current = true;
        return;
      }
    } catch { /* sessionStorage unavailable — fall through, ref still guards mount */ }

    purchaseFiredRef.current = true;
    try { sessionStorage.setItem(sessionKey, "1"); } catch { /* non-critical */ }

    const value = amount ?? SESSION_PRICE;

    // Browser Pixel Purchase — event_id Purchase_<orderId>, real charged amount.
    // The returned id is not bound: nothing downstream reads it any more.
    trackPurchase(
      lead
        ? { first_name: lead.name.split(" ")[0], phone: lead.phone, ...(lead.email && { email: lead.email }) }
        : undefined,
      `Purchase_${oid}`,
      oid,
      value,
    );

    // There is deliberately NO /api/events leg here. It used to POST
    // event_name "Purchase", which is not in that endpoint's ALLOWED_EVENTS, so
    // every call 400'd — it had never sent anything. Nothing is lost by its
    // removal: the `purchase` push above has no live GTM tag, and the paid event that
    // reaches Meta is the programme sale, sent from the server under
    // program_<leadId> (lib/meta-conversion).
  }, [step1Data]);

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

    const name = (stored?.step1?.name || step1Data?.name || "");
    writeHandoff(handoffStore(), { uid, name, date, time }, Date.now());

    window.location.href = "/booking-confirmed";
  }, [step1Data]);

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
        <ProgressStepper activeStep={1} />

        {(access === "checking" || (access === "granted" && slot === null)) && (
          <div className="py-20 text-center">
            <div
              className="mx-auto mb-4 h-10 w-10 rounded-full border-2"
              style={{
                borderColor: "#ddd4c6",
                borderTopColor: "rgba(163, 114, 32,0.85)",
                animation: "sb-spin 0.9s linear infinite",
              }}
            />
            <p className="text-[length:var(--fs-3xs)]" style={{ color: "#6b6157" }}>
              Opening your calendar…
            </p>
            <style>{`@keyframes sb-spin { to { transform: rotate(360deg); } }`}</style>
          </div>
        )}

        {/* No payment on record — the calendar is never rendered, so the URL
            alone cannot buy a consultation. She still gets a way forward
            rather than a dead end. */}
        {access === "denied" && (
          <div
            className="mx-auto max-w-[520px] rounded-2xl border p-7 text-center"
            style={{ borderColor: "rgba(245,158,11,0.30)", background: "rgba(245,158,11,0.06)" }}
          >
            <p className="mb-3 text-[length:var(--fs-xl)]">🔒</p>
            <h2 className="mb-3 text-[length:var(--fs-base)] font-bold" style={{ color: "var(--t1)" }}>
              Your slot isn&apos;t confirmed yet
            </h2>
            {/* This screen used to say the slot was held only after the ₹299
                was paid, and sent her to checkout. The consultation is free
                since 23-Sep, so there is nothing to pay and nothing to refund.
                It is now only reached when we cannot tell WHO she is (no
                leadId), so the way forward is the intake form, not a payment. */}
            <p className="mb-6 text-[length:var(--fs-3xs)] leading-[var(--lh-body)]" style={{ color: "#423b33" }}>
              We could not match this link to your answers, so there is no slot held
              against your name yet. Nothing to pay either way. Take the short intake
              again and your calendar opens at the end.
            </p>
            <a
              href="/decode/quiz"
              className="block rounded-2xl px-5 py-4 text-[length:var(--fs-xs)] font-bold no-underline"
              style={{
                color: "#ffffff",
                background: "linear-gradient(135deg, #96661a, #8a5d12)",
                boxShadow: "0 12px 36px rgba(163, 114, 32,0.35)",
              }}
            >
              Take the intake &amp; pick my time →
            </a>
            <p className="mt-4 text-[length:var(--fs-3xs)]" style={{ color: "#857c6d" }}>
              Already booked? Open the link from your WhatsApp confirmation, or reply
              there and we&apos;ll sort it out immediately.
            </p>
          </div>
        )}

        <AnimatePresence mode="wait">
          {access === "granted" && slot !== null && (
          <motion.div
            key="booking"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
          >
            {/* Place-held confirmation — unmistakable, then the calendar. */}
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
                  {/* Was "Payment received". Nobody pays for this call since
                      23-Sep, so that line told her a transaction happened that
                      did not. */}
                  {bookingHeading(step1Data?.name, { fromLink, slot })}
                </p>
              </div>
              <p data-clarity-mask={slot ? "true" : undefined} className="text-[length:var(--fs-3xs)]" style={{ color: "#96661a" }}>
                {slot ? `Confirm your time below: ${timeLabel(slot)}.` : "Pick your call time below."}
              </p>
              <p className="mt-1.5 text-[length:var(--fs-3xs)]" style={{ color: "#6b6157" }}>
                After booking, send your latest thyroid reports (TSH, T3, T4) on WhatsApp — Swapnil reviews them personally before your call.
              </p>
            </div>

            <CalcomStep
              onBooked={handleBooked}
              prefillName={step1Data?.name || ""}
              prefillEmail={step1Data?.email || ""}
              prefillPhone={step1Data?.phone || ""}
              recordingOk={recordingOk}
              leadId={leadId}
              orderId={orderId}
              slot={slot}
            />
          </motion.div>
          )}
        </AnimatePresence>
      </div>
    </main>
  );
}
