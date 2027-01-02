"use client";

/**
 * The pay step: the fee for the 60-minute call, paid on Cashfree. Drawn by the
 * booking card (ScheduleClient.tsx) and by /session-booked.
 *
 * What she sees, in this order:
 *  1. "New times open soon" and no button, when the calendar holds no open time.
 *  2. With askThyroid, one line and two taps. "Not for me" ends here. Neither
 *     tap is sent or kept.
 *  3. One main button. It pays here, but inside Instagram, Facebook and apps
 *     like them it opens her own payment link in Chrome (Android) or asks for it
 *     on WhatsApp (iPhone), with one line that says so.
 *  4. When the fee comes back and when it does not, and the Terms line.
 *  5. Inside those apps, "Other ways to pay": closed until she opens it, with the
 *     button that pays here as the last one.
 *
 * beforePay runs before the payment and before every way out; false stops the
 * tap. chosen gives the time she has on her screen, which goes with the order and
 * is the only time that is booked on it. beforeLeave runs when she goes out of
 * this browser to pay. The server makes the order and sets the amount. onState gets each answer
 * of the server that is not an order to pay, but for one: when her time was just
 * taken, onTimeTaken runs, and without it a line says so. onNoPay runs when no
 * pay button is left: no open time, or "Not for me". Her lead id is put into a
 * link only when she taps, so no element of the page holds it.
 *
 * The parent may set the colours of the main button with --pay-bg and --pay-on,
 * and for a dark ground --pay-ink and --pay-soft.
 */

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { CALL_FEE_TEXT } from "@/app/lib/pricing";
import { businessChatHref, openOnTap } from "@/lib/business-whatsapp";
import type { FeeState } from "@/lib/fee-state";
import { chromeIntent, inAppBrowser } from "@/lib/in-app-browser";
import { keepLeadInPage } from "@/lib/lead-link";
import { payLink, payLinkAsk } from "@/lib/pay-link";
import { TRY_AGAIN_TEXT, noOpenTime, startPayment, type Chosen } from "@/lib/pay-step";

const INK1 = "#241f1a";
/** The words outside the buttons, dark on light unless the parent sets them. */
const INK = `var(--pay-ink, ${INK1})`;
const SOFT = "var(--pay-soft, #6b6154)";

const BUTTON: CSSProperties = {
  display: "flex", alignItems: "center", justifyContent: "center", width: "100%",
  marginBottom: 10, padding: "8px 12px", borderRadius: 999, border: "none",
  fontWeight: 700, lineHeight: 1.25, textAlign: "center", textDecoration: "none", cursor: "pointer",
};
const MAIN: CSSProperties = { ...BUTTON, minHeight: 58, fontSize: 19, background: "var(--pay-bg, #b8322b)", color: "var(--pay-on, #fff)" };
const SECOND: CSSProperties = { ...BUTTON, minHeight: 50, fontSize: 16, border: "1.5px solid currentColor", background: "none", color: INK };
const LINE: CSSProperties = { margin: 0, fontSize: 13, lineHeight: 1.5, color: SOFT, textAlign: "center" };
const STRONG: CSSProperties = { ...LINE, margin: "0 0 10px", fontSize: 16, fontWeight: 600, color: INK };
/** One line under the main button, inside an app. */
const WHY: CSSProperties = { ...LINE, margin: "0 0 8px", fontSize: 14, color: INK };
const LINK: CSSProperties = { color: INK, textDecoration: "underline", textUnderlineOffset: 2 };

const CHAT_HREF = businessChatHref(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER);

const never = () => () => {};
const readBrowser = () => inAppBrowser(navigator.userAgent);
const noBrowser = () => null;

/** Why a woman has no pay button. "not_now" and "booked" are the server's answers, passed on by the booking card. */
export type NoPay = "no_times" | "not_for_me" | "not_now" | "booked";

export type PayStepProps = {
  leadId: string;
  /** She answered "No" to the thyroid question. */
  askThyroid?: boolean;
  /** She has picked an open time already: the button books it. */
  timePicked?: boolean;
  /** Checks and saves what the parent holds. false stops the tap. */
  beforePay?: () => boolean | Promise<boolean>;
  /** The time she has now, asked for after beforePay. */
  chosen?: () => Chosen;
  /** She leaves this browser to pay: what the other one must know is kept. */
  beforeLeave?: () => void;
  onState: (s: FeeState) => void;
  /** true from her tap until the payment page opens or an answer comes: her time must not change then. */
  onBusy?: (busy: boolean) => void;
  /** Her time was just taken and nothing was ordered: the parent says so. */
  onTimeTaken?: () => void;
  /** No pay button is left for her, and why. */
  onNoPay?: (why: NoPay) => void;
};

export default function PayStep({ leadId, askThyroid = false, timePicked = false, beforePay, chosen, beforeLeave, onState, onBusy, onTimeTaken, onNoPay }: PayStepProps) {
  const inApp = useSyncExternalStore(never, readBrowser, noBrowser);
  const [thyroid, setThyroid] = useState<"ask" | "yes" | "no">("ask");
  const [noTime, setNoTime] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const tapped = useRef(false);
  const times = useRef<Promise<boolean> | null>(null);
  const part = useRef<HTMLDivElement>(null);

  useEffect(() => {
    times.current ??= noOpenTime();
    void times.current.then(setNoTime);
    // She came Back from Cashfree and the browser shows this page as she left it.
    const back = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      tapped.current = false;
      setBusy(false);
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);

  useEffect(() => onBusy?.(busy), [busy, onBusy]);

  useEffect(() => {
    if (noTime) onNoPay?.("no_times");
  }, [noTime, onNoPay]);

  // The tap that answers the thyroid line takes its own button away, so the
  // keyboard moves to what opened in its place.
  useEffect(() => {
    if (thyroid !== "ask") part.current?.focus({ preventScroll: true });
  }, [thyroid]);

  const pay = async () => {
    if (tapped.current) return;
    tapped.current = true;
    setBusy(true);
    setNote("");
    let got: FeeState | "opened" | "failed" | "time_taken" | null = null;
    try {
      if ((!beforePay || (await beforePay())) && !(await times.current)) {
        keepLeadInPage(leadId);
        got = await startPayment(leadId, chosen?.());
      }
    } catch {
      got = "failed";
    }
    // Cashfree is opening in this window: the button stays busy until it does.
    if (got === "opened") return;
    tapped.current = false;
    setBusy(false);
    if (got === "failed") setNote(TRY_AGAIN_TEXT);
    else if (got === "time_taken") {
      if (onTimeTaken) onTimeTaken();
      else setNote("That time was just taken.");
    } else if (got) onState(got);
  };

  /** Goes once her details are saved: inside her tap when beforePay answers at once. Returns whether it did. */
  const leave = (go: () => void): boolean => {
    setNote("");
    const saved = beforePay ? beforePay() : true;
    const out = () => {
      beforeLeave?.();
      go();
    };
    if (saved === true) {
      out();
      return true;
    }
    if (saved) void saved.then((ok) => { if (ok) out(); }, () => setNote(TRY_AGAIN_TEXT));
    return false;
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(payLink(leadId));
      setNote("Link copied. Open Safari and paste it there.");
    } catch {
      setNote("Copy did not work. Please use the WhatsApp button.");
    }
  };

  if (noTime) return <p role="status" style={STRONG}>New times open soon</p>;

  if (askThyroid && thyroid === "ask") {
    return (
      <div>
        <p data-ask style={STRONG}>This coaching is for women with a thyroid problem. You said no doctor has told you that.</p>
        <button type="button" style={MAIN} onClick={() => setThyroid("yes")}>Continue</button>
        <button type="button" style={SECOND} onClick={() => { setThyroid("no"); onNoPay?.("not_for_me"); }}>Not for me</button>
      </div>
    );
  }

  if (askThyroid && thyroid === "no") {
    return (
      <div ref={part} tabIndex={-1} style={{ outline: "none" }}>
        <p style={STRONG}>Thank you for telling me. I wish you good health.</p>
      </div>
    );
  }

  const payText = timePicked ? `Pay ${CALL_FEE_TEXT} and book my time` : `Book my call, ${CALL_FEE_TEXT}`;
  const whatsApp = (
    <a
      href={CHAT_HREF} target="_blank" rel="noopener noreferrer" style={inApp === "ios" ? MAIN : SECOND}
      onClick={(e) => {
        if (!leave(() => openOnTap(e, `${CHAT_HREF}?text=${encodeURIComponent(payLinkAsk(leadId))}`))) e.preventDefault();
      }}
    >
      Get my payment link on WhatsApp
    </a>
  );
  const payHere = (
    <button
      type="button" aria-busy={busy} onClick={pay}
      style={{ ...(inApp ? SECOND : MAIN), opacity: busy ? 0.6 : 1, cursor: busy ? "default" : "pointer" }}
    >
      {busy ? "Opening the payment page…" : inApp ? "Pay here" : payText}
    </button>
  );

  return (
    <div ref={part} tabIndex={-1} style={{ outline: "none" }}>
      {inApp === "android" ? (
        <>
          <button
            type="button" style={MAIN}
            onClick={() => leave(() => { window.location.href = chromeIntent(payLink(leadId)); })}
          >
            {payText}
          </button>
          <p style={WHY}>Opens in Chrome, so GPay and PhonePe work.</p>
        </>
      ) : inApp === "ios" ? (
        <>
          {whatsApp}
          <p style={WHY}>GPay and PhonePe may not open inside this app.</p>
        </>
      ) : payHere}
      {note ? <p role="status" style={{ ...WHY, fontWeight: 600 }}>{note}</p> : null}
      {timePicked ? null : <p style={LINE}>No time suits you? You get your {CALL_FEE_TEXT} back.</p>}
      <p style={LINE}>No refund if you do not join. Coaching is separate.</p>
      <p style={LINE}>
        By paying you accept the{" "}
        <a href="/terms-of-service" target="_blank" rel="noopener" style={LINK}>Terms</a> and{" "}
        <a href="/refund-policy" target="_blank" rel="noopener" style={LINK}>refund policy</a>.
      </p>
      {inApp ? (
        <details className="pay-more">
          <summary>Other ways to pay</summary>
          {inApp === "android" ? whatsApp : (
            <button type="button" style={SECOND} onClick={() => leave(() => { void copyLink(); })}>Copy link</button>
          )}
          {payHere}
        </details>
      ) : null}
    </div>
  );
}
