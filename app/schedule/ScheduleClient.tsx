"use client";

/**
 * The free booking card: her email, then the calendar.
 *
 * Its only caller is the /decode quiz result screen (app/decode/DecodeQuiz.tsx),
 * once for each result that may book: with a report, and without one. The call is
 * free (D1 in audit/intended-flow.md), so there is no checkout here at all.
 *
 * It asks only for what is still missing (9-Dec-2026, WP-A14, QZ-06). She has
 * just typed her name and WhatsApp number at the quiz gate, so the card shows
 * them back on one line with a "Change" control and asks for her email alone.
 * A woman who comes back on her link is shown her first name and asked for her
 * email; her number is not asked again, because her row already holds it.
 * lib/booking-fields.ts holds the rule. Until then the card asked for all
 * three again, thirty seconds after the gate.
 *
 * What it does, in order: writes the sheet row unless the quiz gate already
 * did (existingLeadId), writes NATIVE_BOOKING_KEY so /session-booked can
 * prefill the Cal.com embed, posts her answer to the recording question to
 * /api/consent, then goes to /session-booked, with her lead id kept for this
 * tab (lib/lead-link.ts). It sends no Lead of its own: the quiz gate's Lead is
 * the only one, and /api/events relays PageView only. Schedule comes from
 * /api/cal-webhook on the booking.
 *
 * Until 30-Nov-2026 this was also the pay-first checkout of the retired
 * /schedule page (a Cashfree order, the payment SDK, a checkout event and the
 * hosted payment form as a fallback), bypassed on /decode by a `free` prop.
 * That page and its order route were retired in #216, so the paid leg could
 * only fall through to the hosted payment form. It is removed, along with the
 * prop. The old code is in git history
 * (`git log -p -- app/schedule/ScheduleClient.tsx`).
 */

import { useCallback, useEffect, useState } from "react";
import { pushDL } from "@/app/lib/analytics";
import { persistUserIdentity } from "@/app/components/tracking/UserIdentityTracker";
import { getUtmParams, getFbclid, getVisitorId } from "@/lib/tracking";
import { NATIVE_BOOKING_KEY } from "@/lib/booking-key";
import { handoffStore } from "@/lib/booking-handoff";
import { keepBookingLead } from "@/lib/lead-link";
import { CONSENT_WORDING } from "@/lib/consent-wording";
import { bookingFieldsToAsk } from "@/lib/booking-fields";
import { isSlot, timeLabel } from "@/lib/free-times";
import { indianMobileDigits, isIndianMobile, maskIndianMobile } from "@/lib/phone-check";

const BG = "#ffffff";
const CARD = "#ffffff";
const GRID = "#ede7dd";
const INK1 = "#241f1a";
const INK2 = "#6b6154";
const TEAL = "#a37220";
const CORAL = "#b8322b";

const THYROID_OPTIONS = [
  "Yes, I take thyroid medicine daily",
  "Diagnosed, not on medicine right now",
  "Not diagnosed, but I suspect it",
];

type Form = { name: string; email: string; phone: string; thyroid: string };

/**
 * Copy overrides. /decode passes all of them; the defaults are only a safe
 * fallback and carry no price. `wrapper` exists because /decode already owns a
 * <main> and nesting a second one is invalid.
 */
export type ScheduleClientProps = {
  eyebrow?: string;
  heading?: string;
  subheading?: React.ReactNode;
  ctaLabel?: string;
  /** Button colour. Defaults to the coral /schedule has always used; /decode's
   *  quiz passes its own petrol so the button matches the page around it. */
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
   *  reuses the id for the Cal.com handoff. */
  existingLeadId?: string;
  /**
   * What is already known about her: the name and number she typed at the
   * quiz gate, or her first name alone when she came back on her link. A name
   * or a usable number given here is shown back read-only and not asked again
   * (lib/booking-fields.ts).
   */
  initial?: { name?: string; phone?: string; email?: string };
  /**
   * The free time she picked under her score, as UTC ISO, or "" for none. The
   * card then asks her to confirm that time, and stores it on this device for
   * /session-booked, which hands it to the calendar if it is still open.
   */
  slot?: string;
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
  ctaLabel = "Book my free session",
  ctaBg,
  rationaleTitle,
  rationaleBody,
  wrapper = "main",
  extraAnswers,
  presetThyroid,
  existingLeadId,
  initial,
  slot,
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
  const [busy, setBusy] = useState(false);
  // The recording question. Optional and never pre-ticked: an empty box is a
  // "no", and it never stops the booking.
  const [recordingOk, setRecordingOk] = useState(false);

  const set = (k: keyof Form, v: string) => {
    setF((p) => ({ ...p, [k]: v }));
    if (k === "name" || k === "phone") setEditing(true);
    if (errs[k]) setErrs((p) => ({ ...p, [k]: undefined }));
  };

  const submit = useCallback(async () => {
    if (busy) return;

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
      return;
    }
    setErrs({});
    setFormErr("");
    setBusy(true);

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

    const leadId = existingLeadId || `sched_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    // /session-booked reads { step1: {name, phone, email}, leadId } from this key
    // and hands it to the Cal.com embed as prefill. Without it the calendar
    // asked for all three again, thirty seconds after she had typed them.
    try {
      const raw = localStorage.getItem(NATIVE_BOOKING_KEY);
      const prev = raw ? JSON.parse(raw) : {};
      // A booking must not inherit an order id. /session-booked mints
      // Purchase from whatever order id it can find — the URL first, then this
      // key — so a woman who once opened the old paid checkout on this device
      // and books today would report a sale that never happened. Every
      // booking is free now, so the order id is always dropped.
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
    // finish after the navigation below; the booking never waits for it.
    fetch("/api/consent", {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leadId, kind: "call_recording", granted: recordingOk, phone: phoneDigits }),
    }).catch(() => {});

    // Same sheet contract as the quiz so the dashboard, cron and WhatsApp
    // sequences read identical headers. Unasked fields post as "" rather than
    // being omitted, so the column mapping can never shift.
    if (!existingLeadId) fetch("/api/quiz-lead", {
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

    // ── straight to the calendar, no checkout ──
    // The lead is already captured (the quiz gate's Lead event, then
    // NATIVE_BOOKING_KEY and /api/quiz-lead above), so /session-booked
    // receives step1 and leadId and prefills the Cal.com embed from them.
    //
    // No orderId is written, and that is load-bearing rather than incidental:
    // /session-booked mints a Purchase only when it can resolve one ("No order
    // id → never mint a fake Purchase"), so a free booking reports no revenue.
    // InitiateCheckout is not fired either — nothing is being checked out.
    // Schedule comes from /api/cal-webhook on the booking itself.
    //
    // Her lead id travels in this tab's storage. Where the browser refuses it,
    // the id goes in the address and /session-booked takes it out on arrival
    // (lib/lead-link.ts).
    const kept = keepBookingLead(handoffStore(), leadId);
    pushDL({ event: "schedule_free_booking_started" });
    window.location.href = `/session-booked${kept ? "" : `?leadId=${encodeURIComponent(leadId)}`}`;
  }, [f, busy, recordingOk, slot]);

  // The read-only line: whatever she has given that no input is showing. Her
  // number shows as it does under her score, first two and last two digits.
  const heldLine = [
    showName ? "" : f.name.trim(),
    hasPhone && !showPhone ? maskIndianMobile(indianMobileDigits(f.phone)) : "",
  ].filter(Boolean).join(" · ");

  const field: React.CSSProperties = {
    width: "100%", padding: "14px 16px", borderRadius: 10, border: `1px solid ${GRID}`,
    fontSize: 16, color: INK1, background: "#fff", outline: "none",
  };
  const labelCss: React.CSSProperties = {
    display: "block", fontSize: 14, fontWeight: 600, color: INK1, marginBottom: 7,
  };

  return (
    <Wrapper style={{ background: BG, ...(wrapper === "main" ? { minHeight: "100vh" } : null), padding: "28px 18px 64px" }}>
      <div style={{ maxWidth: 520, margin: "0 auto" }}>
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
          {pickedTime ? "Confirm your time" : heading}
        </h1>

        {/* Her picked time is masked in session recordings, like her name. */}
        <p data-clarity-mask={pickedTime ? "true" : undefined} style={{
          fontSize: 16, lineHeight: 1.55, color: INK2, textAlign: "center", margin: "0 0 26px",
        }}>
          {pickedTime
            ? `${pickedTime}. Check your name and number, then confirm on the next screen. Free, no card.`
            : subheading}
        </p>

        <div style={{
          background: CARD, border: `1px solid ${GRID}`, borderRadius: 16,
          padding: "24px 22px 26px",
        }}>
          {/* What she has already given, on one line, with a way to correct
              it. The text is marked to be masked in session recordings
              (data-clarity-mask): it is her name and part of her number. */}
          {heldLine ? (
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
              marginBottom: 18, padding: "4px 8px 4px 16px", borderRadius: 10, border: `1px solid ${GRID}`,
            }}>
              <p data-clarity-mask="true" style={{ margin: 0, minWidth: 0, fontSize: 16, lineHeight: 1.4, color: INK1, overflowWrap: "anywhere" }}>
                {heldLine}
              </p>
              <button
                type="button" onClick={() => setEditing(true)}
                style={{
                  flex: "0 0 auto", minHeight: 44, padding: "0 8px", border: "none", background: "none",
                  color: INK1, fontSize: 14, fontWeight: 600, textDecoration: "underline",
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
                id="sch-name" style={{ ...field, borderColor: errs.name ? CORAL : GRID }}
                value={f.name} onChange={(ev) => set("name", ev.target.value)}
                placeholder="First name" autoComplete="given-name" autoFocus={editing}
              />
              {errs.name && <p style={{ color: CORAL, fontSize: 13, marginTop: 6 }}>{errs.name}</p>}
            </div>
          ) : null}

          <div style={{ marginBottom: 18 }}>
            <label style={labelCss} htmlFor="sch-email">Email for your calendar invite</label>
            <input
              id="sch-email" style={{ ...field, borderColor: errs.email ? CORAL : GRID }}
              value={f.email} onChange={(ev) => set("email", ev.target.value)}
              placeholder="you@example.com" inputMode="email" autoComplete="email"
            />
            {errs.email && <p style={{ color: CORAL, fontSize: 13, marginTop: 6 }}>{errs.email}</p>}
            <p style={{ fontSize: 12.5, color: INK2, marginTop: 6 }}>
              So you only type your details once. The calendar is filled in for you.
            </p>
          </div>

          {showPhone ? (
            <div style={{ marginBottom: 18 }}>
              <label style={labelCss} htmlFor="sch-phone">WhatsApp number</label>
              <div style={{ display: "flex", alignItems: "stretch" }}>
                <span
                  aria-hidden="true"
                  style={{
                    ...field, width: "auto", flex: "0 0 auto", display: "flex", alignItems: "center",
                    borderColor: errs.phone ? CORAL : GRID, borderRight: "none",
                    borderTopRightRadius: 0, borderBottomRightRadius: 0,
                    paddingRight: 10, color: INK2, userSelect: "none",
                  }}
                >
                  +91
                </span>
                <input
                  id="sch-phone"
                  style={{ ...field, flex: 1, minWidth: 0, borderColor: errs.phone ? CORAL : GRID, borderTopLeftRadius: 0, borderBottomLeftRadius: 0 }}
                  value={f.phone} onChange={(ev) => set("phone", ev.target.value)}
                  placeholder="10-digit mobile" inputMode="numeric" autoComplete="tel"
                />
              </div>
              {errs.phone && <p style={{ color: CORAL, fontSize: 13, marginTop: 6 }}>{errs.phone}</p>}
              <p style={{ fontSize: 12.5, color: INK2, marginTop: 6 }}>
                Your session details and reminders come here.
              </p>
            </div>
          ) : null}

          {presetThyroid ? null : (
            <div style={{ marginBottom: 22 }}>
              <label style={labelCss} htmlFor="sch-thyroid">Your thyroid status</label>
              <select
                id="sch-thyroid" style={{ ...field, borderColor: errs.thyroid ? CORAL : GRID }}
                value={f.thyroid} onChange={(ev) => set("thyroid", ev.target.value)}
              >
                <option value="">Select one</option>
                {THYROID_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
              {errs.thyroid && <p style={{ color: CORAL, fontSize: 13, marginTop: 6 }}>{errs.thyroid}</p>}
            </div>
          )}

          <label
            className="recording-ok" htmlFor="sch-recording-ok"
            style={{
              display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 20,
              fontSize: 14, lineHeight: 1.5, color: INK2, cursor: "pointer",
            }}
          >
            <input
              id="sch-recording-ok" type="checkbox"
              checked={recordingOk} onChange={(ev) => setRecordingOk(ev.target.checked)}
              style={{ flex: "0 0 auto", width: 22, height: 22, margin: "1px 0 0", accentColor: INK1, cursor: "pointer" }}
            />
            <span>{CONSENT_WORDING.call_recording.text}</span>
          </label>

          <button
            type="button" onClick={submit} disabled={busy}
            style={{
              width: "100%", padding: "17px 20px", borderRadius: 999, border: "none",
              background: ctaBg ?? CORAL, opacity: busy ? 0.6 : 1, color: "#fff", fontSize: 17,
              fontWeight: 700, cursor: busy ? "default" : "pointer",
            }}
          >
            {busy ? "Opening your calendar…" : ctaLabel}
          </button>

          {formErr && (
            <p style={{ color: CORAL, fontSize: 13.5, marginTop: 12, textAlign: "center" }}>{formErr}</p>
          )}

          <p style={{ fontSize: 13, color: INK2, marginTop: 16, textAlign: "center", lineHeight: 1.5 }}>
            {pickedTime ? "You confirm this time on the next screen." : "You pick your slot on the next screen."}
          </p>
        </div>

        {rationaleTitle ? (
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
