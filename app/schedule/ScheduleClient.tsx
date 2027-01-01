"use client";

/**
 * The booking card: the recording question, then the call fee.
 *
 * Its only caller is the /decode quiz result screen (app/decode/DecodeQuiz.tsx),
 * for every result that may book. The last step on the card is the pay step
 * (PayStep.tsx), which asks our server for the order and opens Cashfree.
 *
 * She types nothing here. Her name and WhatsApp number come from the quiz gate
 * and are on her row; Cal.com asks for her email once, when she confirms the
 * time she picks after paying.
 *
 * What it does before she pays, or leaves for Chrome or WhatsApp to pay, in
 * order (save): writes NATIVE_BOOKING_KEY so /session-booked can prefill the
 * Cal.com embed, posts her answer to the recording question to /api/consent,
 * writes the sheet row unless the quiz gate already did (existingLeadId), and
 * keeps her lead id for this tab (lib/lead-link.ts). It sends no Lead of its
 * own: the quiz gate's Lead is the only one, and /api/events relays PageView
 * only. Schedule comes from /api/cal-webhook on the booking.
 *
 * Cashfree sends her back to /session-booked. This card opens that page itself
 * when the server says there is nothing to pay now (onState).
 */

import { useRef, useState, type CSSProperties } from "react";
import { pushDL } from "@/app/lib/analytics";
import { persistUserIdentity } from "@/app/components/tracking/UserIdentityTracker";
import { getUtmParams, getFbclid, getVisitorId } from "@/lib/tracking";
import { NATIVE_BOOKING_KEY } from "@/lib/booking-key";
import { handoffStore } from "@/lib/booking-handoff";
import { keepBookingLead } from "@/lib/lead-link";
import { CONSENT_WORDING } from "@/lib/consent-wording";
import { businessChatHref } from "@/lib/business-whatsapp";
import type { FeeState } from "@/lib/fee-state";
import { TRY_AGAIN_TEXT } from "@/lib/pay-step";
import { indianMobileDigits, isIndianMobile } from "@/lib/phone-check";
import PayStep, { type NoPay } from "./PayStep";

const BG = "#ffffff";
const CARD = "#ffffff";
const GRID = "#ede7dd";
const INK1 = "#241f1a";
const INK2 = "#6b6154";
const TEAL = "#a37220";
const CORAL = "#b8322b";

/**
 * The colours of the card on its own, and of the bare one, which stands on the
 * dark ground of the score or the offer. The offer's stylesheet sets the --pay-*
 * values (app/decode/premium/call-offer.css).
 */
const OWN = { ink: INK1, soft: INK2, wrong: CORAL };
const BARE = { ink: "var(--pay-ink)", soft: "var(--pay-soft)", wrong: "var(--pay-wrong)" };

const CHAT_HREF = businessChatHref(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER);

/** The quiz answer that brings the thyroid line before the pay button. */
const NO_THYROID_ANSWER = "No";

/** Shown in place of the card when the server says her newest answers offer no call. */
const NOT_NOW = {
  nurture_money: {
    title: "Thank you for being honest.",
    text: "The coaching is a paid programme, so I will not take up your time with a call right now.",
  },
  nurture_timing: {
    title: "Come back when you are ready.",
    text: "Your score is yours to keep. When you are ready to start, take the quiz again and book your call.",
  },
} as const;

/**
 * Copy overrides. /decode passes all of them; the defaults are only a safe
 * fallback. `wrapper` exists because /decode already owns a <main> and nesting
 * a second one is invalid.
 */
export type ScheduleClientProps = {
  eyebrow?: string;
  heading?: string;
  subheading?: React.ReactNode;
  /** Colour of the pay step's main button. Defaults to coral; /decode's quiz
   *  passes its own so the button matches the page around it. */
  ctaBg?: string;
  /** The note under the pay step. Not rendered when no title is given. */
  rationaleTitle?: string;
  rationaleBody?: React.ReactNode;
  wrapper?: "main" | "div";
  /**
   * Her thyroid answer, when something upstream already asked for it (the
   * /decode quiz asks it as question 3). "No" brings the thyroid line before
   * the pay button.
   */
  presetThyroid?: string;
  /** Lead already minted upstream (the /decode phone gate). When present this
   *  component posts no second lead row and fires no second Lead event; it
   *  reuses the id for the order and the Cal.com handoff. */
  existingLeadId?: string;
  /**
   * What is already known about her: the name and number she typed at the
   * quiz gate, or her first name alone when she came back on her link. Kept
   * for the calendar after she pays, and not shown or asked here.
   */
  initial?: { name?: string; phone?: string };
  /**
   * The question and the pay step alone, for the inside of the score card or
   * of the offer with the 4 books (CallOffer): no card, no heading, no cost
   * note, and the pay button in the colour of what is around it.
   */
  bare?: boolean;
  /** She has no pay button any more: said by the pay step, or by the server's
   *  answer that offers no call for now. */
  onNoPay?: (why: NoPay) => void;
  /**
   * Answers already collected upstream (the /decode quiz). Merged into the
   * /api/quiz-lead post so they land in the SAME sheet columns the quiz funnel
   * has always written, rather than needing a second lead record or a schema
   * change. Fields not supplied keep posting "" so the mapping cannot shift.
   */
  extraAnswers?: Partial<Record<
    | "age" | "diagnosis" | "onMedication" | "struggleDuration" | "symptoms"
    | "biggestChallenge" | "triedBefore" | "amountSpent" | "goal"
    | "commitment" | "timing" | "budget" | "decisionMaker" | "city" | "profession",
    string
  >> & { leadScore?: number; leadTier?: string };
};

export default function ScheduleClient({
  eyebrow = "For women 28+ with hypothyroidism",
  heading = "Schedule your 1-1 thyroid fat loss session",
  subheading = "60 minutes, one to one with Swapnil. We find what is actually blocking your fat loss and what to do about it.",
  ctaBg,
  rationaleTitle,
  rationaleBody,
  wrapper = "main",
  extraAnswers,
  presetThyroid,
  existingLeadId,
  initial,
  bare = false,
  onNoPay,
}: ScheduleClientProps = {}) {
  const Wrapper = wrapper;
  // A number counts only when it passes the gate's own rule (lib/phone-check.ts).
  // On her link there is none here: her row has it.
  const name = (initial?.name ?? "").trim();
  const digits = indianMobileDigits(initial?.phone);
  const phone = isIndianMobile(digits) ? digits : "";
  const [formErr, setFormErr] = useState("");
  // Her lead id when the caller has none.
  const [ownLeadId] = useState(() => `sched_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const leadId = existingLeadId || ownLeadId;
  // The server's answer, when it was not an order: her calendar page is opening, or no call for now.
  const [opening, setOpening] = useState(false);
  const [notNow, setNotNow] = useState<keyof typeof NOT_NOW | null>(null);
  /** She has a call ahead: said here, in place of the pay step. */
  const [booked, setBooked] = useState(false);
  // The details of the last save, so a second tap does not send them again.
  const saved = useRef("");
  // The recording question. Optional and never pre-ticked: an empty box is a
  // "no", and it never stops the booking.
  const [recordingOk, setRecordingOk] = useState(false);

  /** Keeps and posts what the calendar and his records need. */
  const save = (): boolean | Promise<boolean> => {
    setFormErr("");
    const firstName = name.split(/\s+/)[0];
    persistUserIdentity({
      ...(firstName && { first_name: firstName }),
      ...(phone && { phone }),
    });

    // No Lead is sent from here. On /decode, the only page that renders this
    // form, the quiz gate has already created the lead and handled its Lead
    // event before this card appears, so existingLeadId is always set. The
    // browser Lead and the /api/events Lead that used to sit here ran only
    // without a lead id, which could no longer happen, and /api/events now
    // relays PageView only.
    pushDL({ event: "schedule_lead_captured" });

    let utms: Record<string, string> = {};
    let fbclid = "";
    let visitorId = "";
    try {
      utms = getUtmParams();
      fbclid = getFbclid();
      visitorId = getVisitorId();
    } catch { /* blocked storage: she books without them */ }

    // /session-booked reads { step1: {name, phone, email}, leadId } from this key
    // and hands it to the Cal.com embed as prefill, so the calendar does not ask
    // for the name and number she has just typed. It asks for her email.
    try {
      const raw = localStorage.getItem(NATIVE_BOOKING_KEY);
      const prev = raw ? JSON.parse(raw) : {};
      // An order id or amount kept here by an older checkout belongs to another
      // payment, so both are always dropped. The order for this call is known
      // to the server and comes back in Cashfree's return address.
      delete (prev as { orderId?: string }).orderId; delete (prev as { amount?: number }).amount;
      // An older picked time goes too: she picks one after paying.
      delete (prev as { slot?: string }).slot;
      // No name on this device: /session-booked takes it from the server's answer.
      delete (prev as { step1?: unknown }).step1;
      localStorage.setItem(NATIVE_BOOKING_KEY, JSON.stringify({
        ...prev,
        ...(name && { step1: { name, phone, email: "" } }),
        leadId,
        // Her lead score, kept with the booking on this device.
        qscore: extraAnswers?.leadScore,
        // Her answer to the recording question, so /session-booked can put it
        // on the Cal.com booking where it is seen before the call.
        recordingOk,
        startedAt: new Date().toISOString(),
      }));
    } catch { /* non-critical */ }

    // Her answer to the recording question, stored yes OR no: "she did not
    // agree" has to be a fact on record, not a missing row. keepalive lets it
    // finish after the page is left; the payment never waits for it.
    fetch("/api/consent", {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leadId, kind: "call_recording", granted: recordingOk, phone }),
    }).catch(() => {});

    // Same sheet contract as the quiz so the dashboard, cron and WhatsApp
    // sequences read identical headers. Unasked fields post as "" rather than
    // being omitted, so the column mapping can never shift. The order is made
    // from this row, so the payment waits for the post.
    const row = existingLeadId ? null : fetch("/api/quiz-lead", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        leadId,
        name,
        phone,
        email: "",
        city: "",
        age: "",
        diagnosis: presetThyroid ?? "",
        onMedication: presetThyroid ?? "",
        struggleDuration: "",
        symptoms: "",
        biggestChallenge: "",
        triedBefore: "",
        amountSpent: "",
        goal: "",
        commitment: "",
        timing: "",
        ...(extraAnswers ?? {}),
        source: extraAnswers ? "decode_quiz" : "schedule_page",
        utm_source: utms.utm_source,
        utm_medium: utms.utm_medium,
        utm_campaign: utms.utm_campaign,
        utm_content: utms.utm_content,
        utm_term: utms.utm_term,
        ...(fbclid && { fbclid }),
        ...(visitorId && { visitor_id: visitorId }),
      }),
    }).catch(() => {});

    // Kept for this tab, so /session-booked knows her by a bare address too.
    keepBookingLead(handoffStore(), leadId);
    pushDL({ event: "schedule_free_booking_started" });
    return row ? row.then(() => true) : true;
  };

  /** Runs on every tap that pays or leaves to pay. Unchanged details are saved once. */
  const beforePay = () => {
    setOpening(false);
    const now = JSON.stringify([name, phone, recordingOk, leadId]);
    if (saved.current === now) {
      setFormErr("");
      return true;
    }
    const ok = save();
    if (ok) saved.current = now;
    return ok;
  };

  /** She pays in Chrome or from her WhatsApp link: an older picked time of hers is not shown on the pay screen there. */
  const forgetPick = (tries = 3) => {
    const body = JSON.stringify({ leadId, slot: "" });
    const again = () => { if (tries > 1) setTimeout(() => forgetPick(tries - 1), 1500); };
    fetch("/api/call-fee/pick", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body })
      .then((r) => { if (!r.ok) again(); }, again);
  };

  /**
   * The server's answer when there is no order to pay. /session-booked shows
   * every other state: the calendar, a payment being checked. Three stay here.
   *
   * Her lead id travels in this tab's storage. Where the browser refuses it,
   * the id goes in the address and /session-booked takes it out on arrival
   * (lib/lead-link.ts).
   */
  const onState = (s: FeeState) => {
    if (s.state === "not_now") {
      setNotNow(s.gate);
      onNoPay?.("not_now");
      return;
    }
    if (s.state === "booked") {
      setBooked(true);
      onNoPay?.("booked");
      return;
    }
    if (s.state === "try_again") {
      setFormErr(TRY_AGAIN_TEXT);
      return;
    }
    setOpening(true);
    const kept = keepBookingLead(handoffStore(), leadId);
    window.location.href = `/session-booked${kept ? "" : `?leadId=${encodeURIComponent(leadId)}`}`;
  };

  const look = bare ? BARE : OWN;
  /** A small line's size. The bare card has none under 15px. */
  const small = (px: number) => (bare ? 15 : px);

  if (booked) {
    return (
      <Wrapper style={bare ? undefined : { background: BG, padding: "28px 18px" }}>
        <div role="alert" style={{ maxWidth: 520, margin: "0 auto" }}>
          <p style={{ margin: "0 0 8px", fontSize: 18, fontWeight: 700, color: look.ink }}>You already have a call booked.</p>
          <p style={{ margin: "0 0 14px", fontSize: 16, lineHeight: 1.55, color: look.soft }}>
            No money was taken now. To change the time, use the link in your Cal.com confirmation email.
          </p>
          <a
            href={CHAT_HREF} target="_blank" rel="noopener noreferrer"
            style={{ fontSize: 16, fontWeight: 700, color: look.ink, textDecoration: "underline", textUnderlineOffset: 3 }}
          >
            Message me on WhatsApp
          </a>
        </div>
      </Wrapper>
    );
  }

  if (notNow) {
    return (
      <Wrapper style={bare ? undefined : { background: BG, padding: "28px 18px" }}>
        <div role="alert" style={{ maxWidth: 520, margin: "0 auto" }}>
          <p style={{ margin: "0 0 8px", fontSize: 18, fontWeight: 700, color: look.ink }}>{NOT_NOW[notNow].title}</p>
          <p style={{ margin: 0, fontSize: 16, lineHeight: 1.55, color: look.soft }}>{NOT_NOW[notNow].text}</p>
        </div>
      </Wrapper>
    );
  }

  return (
    <Wrapper style={bare ? undefined : { background: BG, ...(wrapper === "main" ? { minHeight: "100vh" } : null), padding: "28px 18px 64px" }}>
      <div style={bare ? undefined : { maxWidth: 520, margin: "0 auto" }}>
        {bare ? null : <>
        {eyebrow ? (
          <p style={{
            fontSize: 12, letterSpacing: "0.14em", textTransform: "uppercase",
            color: TEAL, fontWeight: 700, textAlign: "center", marginBottom: 12,
          }}>
            {eyebrow}
          </p>
        ) : null}

        <h1 style={{
          fontFamily: "var(--font-display), Georgia, serif", fontSize: "clamp(27px,6.6vw,38px)",
          lineHeight: 1.16, color: INK1, textAlign: "center", margin: "0 0 14px", fontWeight: 600,
        }}>
          {heading}
        </h1>

        <p style={{
          fontSize: 16, lineHeight: 1.55, color: INK2, textAlign: "center", margin: "0 0 26px",
        }}>
          {subheading}
        </p>
        </>}

        <div style={bare ? undefined : {
          background: CARD, border: `1px solid ${GRID}`, borderRadius: 16,
          padding: "24px 22px 26px",
        }}>
          <label
            className={bare ? undefined : "recording-ok"} htmlFor="sch-recording-ok"
            style={{
              display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 20,
              fontSize: small(14), lineHeight: 1.5, color: look.soft, cursor: "pointer",
            }}
          >
            <input
              id="sch-recording-ok" type="checkbox"
              checked={recordingOk} onChange={(ev) => setRecordingOk(ev.target.checked)}
              style={{ flex: "0 0 auto", width: 22, height: 22, margin: "1px 0 0", accentColor: INK1, cursor: "pointer" }}
            />
            <span>{CONSENT_WORDING.call_recording.text}</span>
          </label>

          <div style={bare ? undefined : { "--pay-bg": ctaBg ?? CORAL } as CSSProperties}>
            <PayStep
              leadId={leadId}
              askThyroid={presetThyroid === NO_THYROID_ANSWER}
              beforePay={beforePay}
              beforeLeave={() => forgetPick()}
              onState={onState}
              onNoPay={onNoPay}
            />
          </div>

          {formErr && (
            <p style={{ color: look.wrong, fontSize: small(13.5), marginTop: 12, textAlign: "center" }}>{formErr}</p>
          )}

          {opening ? (
            <p role="status" style={{ fontSize: small(14), color: look.soft, marginTop: 12, textAlign: "center", lineHeight: 1.5 }}>
              Opening your calendar…
            </p>
          ) : null}
        </div>

        {rationaleTitle && !bare ? (
          <div style={{
            marginTop: 18, padding: "16px 18px", background: "#fdf6e4",
            border: `1px solid ${GRID}`, borderRadius: 12,
          }}>
            <p style={{ fontSize: 14, fontWeight: 700, color: INK1, marginBottom: 6 }}>
              {rationaleTitle}
            </p>
            <p style={{ fontSize: 14, lineHeight: 1.55, color: INK2, margin: 0 }}>
              {rationaleBody}
            </p>
          </div>
        ) : null}
      </div>
    </Wrapper>
  );
}
