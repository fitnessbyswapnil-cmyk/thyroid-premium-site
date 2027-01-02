"use client";

/**
 * The booking card: the call fee, and with a picked time one field, her email.
 *
 * Its only caller is the /decode quiz result screen (app/decode/DecodeQuiz.tsx),
 * for every result that may book. The last step on the card is the pay step
 * (PayStep.tsx), which asks our server for the order and opens Cashfree.
 *
 * Her name and WhatsApp number are never asked: they come from the quiz gate
 * and are on her row. With `slot`, the time she picked, she types her email, and
 * the time goes with the order she pays (lib/call-pick.ts). Without it there is
 * no field: she picks after paying, and Cal.com asks for her email there.
 *
 * What it does before she pays, or leaves for Chrome or WhatsApp to pay, in
 * order (save): writes NATIVE_BOOKING_KEY so /session-booked can prefill the
 * Cal.com embed, writes the sheet row unless the quiz gate already did (existingLeadId), and
 * keeps her lead id for this tab (lib/lead-link.ts). It sends no Lead of its
 * own: the quiz gate's Lead is the only one, and /api/events relays PageView
 * only. Schedule comes from /api/cal-webhook on the booking. Her email and her
 * time go into that key, the order and the pick, and into no event.
 *
 * Cashfree sends her back to /session-booked. This card opens that page itself
 * when the server says there is nothing to pay now (onState).
 */

import { useCallback, useRef, useState, type CSSProperties } from "react";
import { pushDL } from "@/app/lib/analytics";
import { readBookingSignals } from "@/app/lib/booking-signals";
import { persistUserIdentity } from "@/app/components/tracking/UserIdentityTracker";
import { getUtmParams, getFbclid, getVisitorId } from "@/lib/tracking";
import { NATIVE_BOOKING_KEY } from "@/lib/booking-key";
import { handoffStore } from "@/lib/booking-handoff";
import { keepBookingLead } from "@/lib/lead-link";
import { businessChatHref } from "@/lib/business-whatsapp";
import type { FeeState } from "@/lib/fee-state";
import { isSlot } from "@/lib/free-times";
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
const OWN = { ink: INK1, soft: INK2, wrong: CORAL, edge: "#928b7e" };
const BARE = { ink: "var(--pay-ink)", soft: "var(--pay-soft)", wrong: "var(--pay-wrong)", edge: "var(--pay-edge, #928b7e)" };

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

/** The woman whose two events and sheet row have gone since this page was loaded. */
let sentFor = "";

/**
 * Copy overrides, for the card on its own. /decode draws it `bare`, inside
 * CallOffer, and passes none of them. `wrapper` exists because /decode already owns a <main> and nesting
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
   * for the calendar, and not shown or asked here.
   */
  initial?: { name?: string; phone?: string };
  /**
   * The open time she picked, as UTC ISO. The card then asks for her email, and
   * the time goes with the order. Without it she picks after paying.
   */
  slot?: string;
  /** The value of the email field, held by the parent. */
  email?: string;
  onEmail?: (v: string) => void;
  /** The server says that her time was just taken: nothing was ordered. */
  onTimeTaken?: () => void;
  /** The payment is opening: her time must not change now. */
  onBusy?: (busy: boolean) => void;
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
  slot,
  email = "",
  onEmail,
  onTimeTaken,
  onBusy,
  bare = false,
  onNoPay,
}: ScheduleClientProps = {}) {
  const Wrapper = wrapper;
  // A number counts only when it passes the gate's own rule (lib/phone-check.ts).
  // On her link there is none here: her row has it.
  const name = (initial?.name ?? "").trim();
  const digits = indianMobileDigits(initial?.phone);
  const phone = isIndianMobile(digits) ? digits : "";
  /** The time that goes with the order, or "". */
  const time = isSlot(slot) ? slot : "";
  const mail = time ? email.trim().toLowerCase() : "";
  const [mailErr, setMailErr] = useState("");
  const mailField = useRef<HTMLInputElement>(null);
  const [formErr, setFormErr] = useState("");
  // Her lead id when the caller has none.
  const [ownLeadId] = useState(() => `sched_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const leadId = existingLeadId || ownLeadId;
  // The server's answer, when it was not an order: her calendar page is opening, or no call for now.
  const [opening, setOpening] = useState(false);
  const [notNow, setNotNow] = useState<keyof typeof NOT_NOW | null>(null);
  /** She has a call ahead: said here, in place of the pay step. */
  const [booked, setBooked] = useState(false);
  /** No pay button is left: the email is not asked any more. */
  const [over, setOver] = useState(false);
  const noPay = useCallback((why: NoPay) => {
    setOver(true);
    onNoPay?.(why);
  }, [onNoPay]);
  // The details of the last save, so a second tap does not send them again.
  const saved = useRef("");

  /** Keeps and posts what the calendar and his records need. */
  const save = (): boolean | Promise<boolean> => {
    setFormErr("");
    // /session-booked reads { step1: {name, phone, email}, leadId, slot } from
    // this key and hands it to the Cal.com embed as prefill, so the calendar
    // does not ask again for what she has given.
    try {
      const raw = localStorage.getItem(NATIVE_BOOKING_KEY);
      const prev = raw ? JSON.parse(raw) : {};
      // An order id or amount kept here by an older checkout belongs to another
      // payment, so both are always dropped. The order for this call is known
      // to the server and comes back in Cashfree's return address.
      delete (prev as { orderId?: string }).orderId; delete (prev as { amount?: number }).amount;
      // An older picked time goes too: only the one she has now is kept.
      delete (prev as { slot?: string }).slot;
      // No name on this page: the one kept for this same lead id stays. With none
      // there either, no name is written, and /session-booked takes it from the
      // server's answer.
      const older = (prev as { leadId?: string }).leadId === leadId ? (prev as { step1?: object }).step1 : undefined;
      delete (prev as { step1?: unknown }).step1;
      const step1 = name ? { name, phone, email: mail } : mail ? { ...older, email: mail } : null;
      localStorage.setItem(NATIVE_BOOKING_KEY, JSON.stringify({
        ...prev,
        ...(step1 && { step1 }),
        leadId,
        ...(time && { slot: time }),
        // Her lead score, kept with the booking on this device.
        qscore: extraAnswers?.leadScore,
        startedAt: new Date().toISOString(),
      }));
    } catch { /* non-critical */ }

    // After a changed time or email only the key above is written again: the two
    // events and the row below go once for her.
    const her = JSON.stringify([name, phone, leadId]);
    if (sentFor === her) return true;
    sentFor = her;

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
        email: mail,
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
    if (time && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
      setFormErr("");
      setMailErr("Please enter a valid email");
      mailField.current?.focus();
      return false;
    }
    setMailErr("");
    const now = JSON.stringify([name, phone, leadId, time, mail]);
    if (saved.current === now) {
      setFormErr("");
      return true;
    }
    const ok = save();
    if (ok) saved.current = now;
    return ok;
  };

  /** Her time with what Cal.com needs to book it. An empty name is taken from her row by the server. */
  const pick = () => {
    const { utm, ...adIds } = readBookingSignals();
    return { leadId, slot: time, name, email: mail, phone, signals: { ...adIds, ...utm } };
  };

  /** She pays in Chrome or from her WhatsApp link: the pay screen there shows the time kept here, or none. */
  const keepPick = (body = JSON.stringify(time ? pick() : { leadId, slot: "" }), tries = 3) => {
    const again = () => { if (tries > 1) setTimeout(() => keepPick(body, tries - 1), 1500); };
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
          {time && !over ? (
            <div data-clarity-mask="true" style={{ marginBottom: 18 }}>
              <label htmlFor="sch-email" style={{ display: "block", marginBottom: 6, fontSize: 15, lineHeight: 1.4, color: look.ink }}>
                Your email, for the calendar invite
              </label>
              <input
                ref={mailField} id="sch-email" name="email" type="email" autoComplete="email"
                autoCapitalize="none" spellCheck={false}
                value={email} onChange={(ev) => { onEmail?.(ev.target.value); setMailErr(""); }}
                aria-invalid={!!mailErr} aria-describedby={mailErr ? "sch-email-error" : undefined}
                style={{
                  width: "100%", minHeight: 50, padding: "12px 14px", borderRadius: 10,
                  border: `1px solid ${mailErr ? look.wrong : look.edge}`,
                  fontSize: 17, color: look.ink, background: "transparent",
                }}
              />
              {mailErr ? (
                <p id="sch-email-error" role="alert" style={{ margin: "6px 0 0", fontSize: 15, lineHeight: 1.4, color: look.wrong }}>{mailErr}</p>
              ) : null}
            </div>
          ) : null}

          {formErr && (
            <p style={{ color: look.wrong, fontSize: small(13.5), marginBottom: 12, textAlign: "center" }}>{formErr}</p>
          )}

          {opening ? (
            <p role="status" style={{ fontSize: small(14), color: look.soft, marginBottom: 12, textAlign: "center", lineHeight: 1.5 }}>
              Opening your calendar…
            </p>
          ) : null}

          <div className={bare ? undefined : "call-pay"} style={bare ? undefined : { "--pay-bg": ctaBg ?? CORAL } as CSSProperties}>
            <PayStep
              leadId={leadId}
              askThyroid={presetThyroid === NO_THYROID_ANSWER}
              timePicked={!!time}
              beforePay={beforePay}
              chosen={time ? () => ({ pick: pick() }) : undefined}
              beforeLeave={() => keepPick()}
              onState={onState}
              onTimeTaken={onTimeTaken}
              onBusy={onBusy}
              onNoPay={noPay}
            />
          </div>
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
