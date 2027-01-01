"use client";

/**
 * The booking card: her email and the recording question, then the call fee.
 *
 * Its only caller is the /decode quiz result screen (app/decode/DecodeQuiz.tsx),
 * once for each result that may book: with a report, and without one. The last
 * step on the card is the pay step (PayStep.tsx), which asks our server for the
 * order and opens Cashfree.
 *
 * It asks only for what is still missing (9-Dec-2026, WP-A14, QZ-06). She has
 * just typed her name and WhatsApp number at the quiz gate, so the card shows
 * them back on one line with a "Change" control and asks for her email alone.
 * A woman who comes back on her link is shown her first name and asked for her
 * email; her number is not asked again, because her row already holds it.
 * lib/booking-fields.ts holds the rule.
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

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { pushDL } from "@/app/lib/analytics";
import { readBookingSignals } from "@/app/lib/booking-signals";
import { persistUserIdentity } from "@/app/components/tracking/UserIdentityTracker";
import { getUtmParams, getFbclid, getVisitorId } from "@/lib/tracking";
import { NATIVE_BOOKING_KEY } from "@/lib/booking-key";
import { handoffStore } from "@/lib/booking-handoff";
import { keepBookingLead } from "@/lib/lead-link";
import { CONSENT_WORDING } from "@/lib/consent-wording";
import { bookingFieldsToAsk } from "@/lib/booking-fields";
import { businessChatHref } from "@/lib/business-whatsapp";
import type { FeeState } from "@/lib/fee-state";
import { isSlot, timeLabel } from "@/lib/free-times";
import { TRY_AGAIN_TEXT } from "@/lib/pay-step";
import { indianMobileDigits, isIndianMobile, maskIndianMobile } from "@/lib/phone-check";
import PayStep, { type NoPay } from "./PayStep";

const BG = "#ffffff";
const CARD = "#ffffff";
const GRID = "#ede7dd";
const INK1 = "#241f1a";
const INK2 = "#6b6154";
const TEAL = "#a37220";
const CORAL = "#b8322b";

/**
 * The colours of the card on its own, and of the bare form, which stands on the
 * dark ground of the offer around it. That offer's stylesheet sets the --pay-*
 * values (app/decode/premium/call-offer.css).
 */
const OWN = { ink: INK1, soft: INK2, label: INK1, line: GRID, field: "#fff", wrong: CORAL };
const BARE = {
  ink: "var(--pay-ink)", soft: "var(--pay-soft)", label: "var(--pay-soft)",
  line: "var(--pay-edge)", field: "var(--pay-field)", wrong: "var(--pay-wrong)",
};

const THYROID_OPTIONS = [
  "Yes, I take thyroid medicine daily",
  "Diagnosed, not on medicine right now",
  "Not diagnosed, but I suspect it",
];

const CHAT_HREF = businessChatHref(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER);

type Form = { name: string; email: string; phone: string; thyroid: string };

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
  /** The note under the form. Not rendered when no title is given. */
  rationaleTitle?: string;
  rationaleBody?: React.ReactNode;
  wrapper?: "main" | "div";
  /**
   * Her thyroid answer, when something upstream already asked for it (the
   * /decode quiz asks it as question 3). Supplying it removes the select
   * entirely rather than pre-filling it — a field she has already answered is
   * worse than no field, because re-asking reads as "you were not listening".
   */
  presetThyroid?: string;
  /** Lead already minted upstream (the /decode phone gate). When present this
   *  component posts no second lead row and fires no second Lead event; it
   *  reuses the id for the order and the Cal.com handoff. */
  existingLeadId?: string;
  /**
   * What is already known about her: the name and number she typed at the
   * quiz gate, or her first name alone when she came back on her link. A name
   * or a usable number given here is shown back read-only and not asked again
   * (lib/booking-fields.ts).
   */
  initial?: { name?: string; phone?: string; email?: string };
  /**
   * The open time she picked under her score, as UTC ISO, or "" for none. The
   * card then shows that time, and stores it on this device for
   * /session-booked, which hands it to the calendar if it is still open.
   */
  slot?: string;
  /**
   * The form alone, for the inside of the offer with the 4 books (CallOffer):
   * no card, no heading, no cost note, and the pay button in the offer's own
   * colour. The offer shows her picked time.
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
  bare = false,
  onNoPay,
}: ScheduleClientProps = {}) {
  const Wrapper = wrapper;
  const pickedTime = isSlot(slot) ? timeLabel(slot) : "";
  // What the caller already holds for her. "Known" is read from `initial`,
  // never from what she is typing, so a field cannot fold away mid-word. A
  // number counts only when it passes the gate's own rule (lib/phone-check.ts).
  const knownName = (initial?.name ?? "").trim();
  const hasPhone = isIndianMobile(indianMobileDigits(initial?.phone));
  const ask = bookingFieldsToAsk({ hasName: !!knownName, hasPhone, hasLeadId: !!existingLeadId });
  // The card holds a number when it shows one back or asks for one. On her
  // link it does neither: her row has her number, and the card carries none.
  const phoneOnCard = hasPhone || ask.includes("phone");
  const [f, setF] = useState<Form>({
    name: initial?.name ?? "",
    email: initial?.email ?? "",
    phone: phoneOnCard ? (initial?.phone ?? "") : "",
    thyroid: presetThyroid ?? "",
  });
  // "Change" was tapped, or she typed in a name or number field: the inputs
  // stay open from then on.
  const [editing, setEditing] = useState(false);
  const showName = editing || ask.includes("name");
  const showPhone = ask.includes("phone") || (editing && hasPhone);
  // On her link the first name arrives a moment after the card does. Take it
  // then, unless she has already typed one.
  useEffect(() => {
    if (!knownName) return;
    setF((p) => (p.name.trim() ? p : { ...p, name: knownName }));
  }, [knownName]);
  const [errs, setErrs] = useState<Partial<Record<keyof Form, string>>>({});
  const [formErr, setFormErr] = useState("");
  // Her lead id when the caller has none.
  const [ownLeadId] = useState(() => `sched_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const leadId = existingLeadId || ownLeadId;
  // The server's answer, when it was not an order: her calendar page is opening, or no call for now.
  const [opening, setOpening] = useState(false);
  const [notNow, setNotNow] = useState<keyof typeof NOT_NOW | null>(null);
  /** She has a call ahead: said here, in place of the form. */
  const [booked, setBooked] = useState(false);
  // The details of the last save, so a second tap does not send them again.
  const saved = useRef("");
  // The time she picked, with what Cal.com needs to book it. It goes with the
  // order she pays, so it is booked when her payment is through and she picks it
  // once (lib/call-pick.ts). null: she picks on the calendar after paying.
  const pick = useRef<Record<string, unknown> | null>(null);
  // The recording question. Optional and never pre-ticked: an empty box is a
  // "no", and it never stops the booking.
  const [recordingOk, setRecordingOk] = useState(false);

  const set = (k: keyof Form, v: string) => {
    setF((p) => ({ ...p, [k]: v }));
    if (k === "name" || k === "phone") setEditing(true);
    if (errs[k]) setErrs((p) => ({ ...p, [k]: undefined }));
  };

  /** Checks the form, then keeps and posts it. False when a field is wrong. */
  const save = (): boolean | Promise<boolean> => {
    const e: Partial<Record<keyof Form, string>> = {};
    if (!f.name.trim()) e.name = "Please enter your name";
    // Cal.com requires an email to book. Asking it here, once, is what lets
    // the calendar step arrive with name, email and number already filled.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) e.email = "Please enter a valid email";
    // Her number is checked whenever the card holds one. On her link it holds
    // none (her row has it), so a missing number is not an error there.
    const digits = f.phone.replace(/\D/g, "");
    if (phoneOnCard && digits.length < 10) e.phone = "Enter a 10-digit WhatsApp number";
    if (!f.thyroid) e.thyroid = "Please choose one";
    if (Object.keys(e).length) {
      // A problem in a field that is folded away opens it.
      if (e.name || e.phone) setEditing(true);
      setErrs(e);
      setFormErr("Please check the highlighted fields.");
      return false;
    }
    setErrs({});
    setFormErr("");

    const firstName = f.name.trim().split(/\s+/)[0] || "";
    const phoneDigits = digits.length === 12 ? digits.slice(2) : digits;

    const email = f.email.trim().toLowerCase();
    persistUserIdentity({
      ...(firstName && { first_name: firstName }),
      ...(phoneDigits && { phone: phoneDigits }),
      ...(email && { email }),
    });

    // No Lead is sent from here. On /decode, the only page that renders this
    // form, the quiz gate has already created the lead and handled its Lead
    // event before this form appears, so existingLeadId is always set. The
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
    // and hands it to the Cal.com embed as prefill. Without it the calendar
    // asked for all three again, thirty seconds after she had typed them.
    try {
      const raw = localStorage.getItem(NATIVE_BOOKING_KEY);
      const prev = raw ? JSON.parse(raw) : {};
      // An order id or amount kept here by an older checkout belongs to another
      // payment, so both are always dropped. The order for this call is known
      // to the server and comes back in Cashfree's return address.
      delete (prev as { orderId?: string }).orderId; delete (prev as { amount?: number }).amount;
      // An older picked time goes too: only the one she has now is stored.
      delete (prev as { slot?: string }).slot;
      localStorage.setItem(NATIVE_BOOKING_KEY, JSON.stringify({
        ...prev,
        step1: { name: f.name.trim(), phone: phoneDigits, email },
        leadId,
        // Her lead score, kept with the booking on this device.
        qscore: extraAnswers?.leadScore,
        ...(isSlot(slot) && { slot }),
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
      body: JSON.stringify({ leadId, kind: "call_recording", granted: recordingOk, phone: phoneDigits }),
    }).catch(() => {});

    pick.current = null;
    if (isSlot(slot)) {
      const { utm, ...adIds } = readBookingSignals();
      pick.current = { leadId, slot, name: f.name.trim(), email, phone: phoneDigits, recordingOk, signals: { ...adIds, ...utm } };
    }

    // Same sheet contract as the quiz so the dashboard, cron and WhatsApp
    // sequences read identical headers. Unasked fields post as "" rather than
    // being omitted, so the column mapping can never shift. The order is made
    // from this row, so the payment waits for the post.
    const row = existingLeadId ? null : fetch("/api/quiz-lead", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        leadId,
        name: f.name.trim(),
        phone: phoneDigits,
        email,
        city: "",
        age: "",
        diagnosis: f.thyroid,
        onMedication: f.thyroid,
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
    const now = JSON.stringify([f, recordingOk, slot, leadId]);
    if (saved.current === now) {
      setFormErr("");
      return true;
    }
    const ok = save();
    if (ok) saved.current = now;
    return ok;
  };

  /** She pays in Chrome or from her WhatsApp link: the pay screen there shows the time kept here, or none. */
  const keepPick = (tries = 3) => {
    const body = JSON.stringify(pick.current ?? { leadId, slot: "" });
    const again = () => { if (tries > 1) setTimeout(() => keepPick(tries - 1), 1500); };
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

  // The read-only line: whatever she has given that no input is showing. Her
  // number shows as it does under her score, first two and last two digits.
  const heldLine = [
    showName ? "" : f.name.trim(),
    hasPhone && !showPhone ? maskIndianMobile(indianMobileDigits(f.phone)) : "",
  ].filter(Boolean).join(" · ");

  const look = bare ? BARE : OWN;
  /** A small line's size. The bare form has none under 15px. */
  const small = (px: number) => (bare ? 15 : px);
  const field: React.CSSProperties = {
    width: "100%", padding: bare ? "13px 14px" : "14px 16px", borderRadius: 10, border: `1px solid ${look.line}`,
    fontSize: bare ? 17 : 16, color: look.ink, background: look.field, outline: "none",
  };
  const labelCss: React.CSSProperties = {
    display: "block", fontSize: small(14), fontWeight: bare ? 400 : 600, color: look.label, marginBottom: bare ? 5 : 7,
  };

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

        {/* Her picked time is masked in session recordings, like her name. */}
        <h1 data-clarity-mask={pickedTime ? "true" : undefined} style={{
          fontFamily: "var(--font-display), Georgia, serif", fontSize: "clamp(27px,6.6vw,38px)",
          lineHeight: 1.16, color: INK1, textAlign: "center", margin: "0 0 14px", fontWeight: 600,
        }}>
          {pickedTime || heading}
        </h1>

        <p style={{
          fontSize: 16, lineHeight: 1.55, color: INK2, textAlign: "center", margin: "0 0 26px",
        }}>
          {pickedTime ? "60 minutes, one to one with Swapnil" : subheading}
        </p>
        </>}

        <div style={bare ? undefined : {
          background: CARD, border: `1px solid ${GRID}`, borderRadius: 16,
          padding: "24px 22px 26px",
        }}>
          {/* What she has already given, on one line, with a way to correct
              it. The text is marked to be masked in session recordings
              (data-clarity-mask): it is her name and part of her number. */}
          {heldLine ? (
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
              marginBottom: 18, padding: "4px 8px 4px 16px", borderRadius: 10, border: `1px solid ${look.line}`,
              ...(bare && { background: look.field }),
            }}>
              <p data-clarity-mask="true" style={{ margin: 0, minWidth: 0, fontSize: bare ? 17 : 16, lineHeight: 1.4, color: look.ink, overflowWrap: "anywhere" }}>
                {heldLine}
              </p>
              <button
                type="button" onClick={() => setEditing(true)}
                style={{
                  flex: "0 0 auto", minHeight: 44, padding: "0 8px", border: "none", background: "none",
                  color: look.ink, fontSize: small(14), fontWeight: 600, textDecoration: "underline",
                  textUnderlineOffset: 2, cursor: "pointer",
                }}
              >
                Change
              </button>
            </div>
          ) : null}

          {showName ? (
            <div style={{ marginBottom: 18 }}>
              <label style={labelCss} htmlFor="sch-name">Your name</label>
              {/* autoFocus acts only when this field appears because she
                  tapped "Change": the button she tapped is gone by then, and
                  the keyboard has to land somewhere. A name field that is on
                  the card from the start is never focused for her. */}
              <input
                id="sch-name" style={{ ...field, borderColor: errs.name ? look.wrong : look.line }}
                value={f.name} onChange={(ev) => set("name", ev.target.value)}
                placeholder="First name" autoComplete="given-name" autoFocus={editing}
              />
              {errs.name && <p style={{ color: look.wrong, fontSize: small(13), marginTop: 6 }}>{errs.name}</p>}
            </div>
          ) : null}

          <div style={{ marginBottom: 18 }}>
            <label style={labelCss} htmlFor="sch-email">Email for your calendar invite</label>
            <input
              id="sch-email" style={{ ...field, borderColor: errs.email ? look.wrong : look.line }}
              value={f.email} onChange={(ev) => set("email", ev.target.value)}
              placeholder="you@example.com" inputMode="email" autoComplete="email"
            />
            {errs.email && <p style={{ color: look.wrong, fontSize: small(13), marginTop: 6 }}>{errs.email}</p>}
          </div>

          {showPhone ? (
            <div style={{ marginBottom: 18 }}>
              <label style={labelCss} htmlFor="sch-phone">WhatsApp number</label>
              <div style={{ display: "flex", alignItems: "stretch" }}>
                <span
                  aria-hidden="true"
                  style={{
                    ...field, width: "auto", flex: "0 0 auto", display: "flex", alignItems: "center",
                    borderColor: errs.phone ? look.wrong : look.line, borderRight: "none",
                    borderTopRightRadius: 0, borderBottomRightRadius: 0,
                    paddingRight: 10, color: look.soft, userSelect: "none",
                  }}
                >
                  +91
                </span>
                <input
                  id="sch-phone"
                  style={{ ...field, flex: 1, minWidth: 0, borderColor: errs.phone ? look.wrong : look.line, borderTopLeftRadius: 0, borderBottomLeftRadius: 0 }}
                  value={f.phone} onChange={(ev) => set("phone", ev.target.value)}
                  placeholder="10-digit mobile" inputMode="numeric" autoComplete="tel"
                />
              </div>
              {errs.phone && <p style={{ color: look.wrong, fontSize: small(13), marginTop: 6 }}>{errs.phone}</p>}
              <p style={{ fontSize: small(12.5), color: look.soft, marginTop: 6 }}>
                Your session details and reminders come here.
              </p>
            </div>
          ) : null}

          {presetThyroid ? null : (
            <div style={{ marginBottom: 22 }}>
              <label style={labelCss} htmlFor="sch-thyroid">Your thyroid status</label>
              <select
                id="sch-thyroid" style={{ ...field, borderColor: errs.thyroid ? look.wrong : look.line }}
                value={f.thyroid} onChange={(ev) => set("thyroid", ev.target.value)}
              >
                <option value="">Select one</option>
                {THYROID_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
              {errs.thyroid && <p style={{ color: look.wrong, fontSize: small(13), marginTop: 6 }}>{errs.thyroid}</p>}
            </div>
          )}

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
              timePicked={!!pickedTime}
              beforePay={beforePay}
              chosen={() => (pick.current ? { pick: pick.current } : {})}
              beforeLeave={() => keepPick()}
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
