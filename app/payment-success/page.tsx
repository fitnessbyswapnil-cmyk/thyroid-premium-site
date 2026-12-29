"use client";

import { useEffect, useRef, useState } from "react";
import { businessChatHref } from "@/lib/business-whatsapp";
import { feeReturnPath, paymentScreen, returnedOrderId } from "@/lib/session-booked-view";

type Status = "verifying" | "confirmed" | "notpaid" | "unsure";

/**
 * The old return page after a payment. An order for the call fee goes on to
 * /session-booked, which asks about it itself. Any other order is checked
 * here and leads nowhere else: thanked for when Cashfree says it is paid,
 * "I am checking" when nobody could say.
 */
export default function PaymentSuccessPage() {
  const [show, setShow] = useState(false);
  const [status, setStatus] = useState<Status>("verifying");
  const confirmedRef = useRef(false);

  // entrance fade — separate effect so it's not tangled with the check
  useEffect(() => {
    const t = setTimeout(() => setShow(true), 60);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const next = feeReturnPath(p);
    if (next) {
      window.location.replace(next);
      return;
    }

    // ── Payment verification ──────────────────────────────────────────────────

    // Cashfree payment links don't include order_id in return URL by default.
    // The param will be present once the Cashfree dashboard return URL is
    // configured as: /payment-success?order_id={order_id}
    const orderId = returnedOrderId(p);

    let verifyAttempts = 0;

    // Mobile checkout full-page-redirects to Cashfree ("_self" for UPI app
    // intent), and Cashfree sends cancels to this same return_url, so an order
    // that is not paid must not be thanked for.
    async function verifyPayment() {
      if (confirmedRef.current) return;

      // No order id to ask about: the webhook records the payment.
      const answer = orderId
        ? await fetch(`/api/verify-payment?orderId=${encodeURIComponent(orderId)}`)
            .then((res) => res.json() as Promise<{ paid: boolean; status?: string }>)
            .catch(() => null)
        : null;
      const next = paymentScreen(answer, verifyAttempts);
      if (next === "ask_again") {
        verifyAttempts += 1;
        setTimeout(verifyPayment, 2000);
        return;
      }
      if (next === "confirmed") confirmedRef.current = true;
      setStatus(next);
    }

    verifyPayment();

    // Mobile UPI safety: user returns from UPI app via visibilitychange
    function onVisibilityChange() {
      if (!document.hidden) {
        verifyAttempts = 0; // fresh round — payment may have settled meanwhile
        verifyPayment();
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  return (
    <main
      style={{
        background: "#07060f",
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "#fff",
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
        position: "relative",
        overflow: "hidden",
      }}
    >
      {/* Background glows */}
      <div aria-hidden style={{ position: "fixed", inset: 0, zIndex: 0, pointerEvents: "none" }}>
        <div
          style={{
            position: "absolute",
            left: "50%",
            top: 0,
            transform: "translateX(-50%)",
            width: "min(100vw, 600px)",
            height: "500px",
            background: "radial-gradient(ellipse, rgba(34,197,94,0.10) 0%, transparent 70%)",
            filter: "blur(80px)",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: "50%",
            top: "45%",
            transform: "translateX(-50%)",
            width: "min(100vw, 400px)",
            height: "300px",
            background: "radial-gradient(ellipse, rgba(124,58,237,0.07) 0%, transparent 70%)",
            filter: "blur(60px)",
          }}
        />
      </div>

      {/* Content */}
      <div
        style={{
          position: "relative",
          zIndex: 10,
          textAlign: "center",
          padding: "40px 24px",
          maxWidth: "400px",
          width: "100%",
          opacity: show ? 1 : 0,
          transform: show ? "translateY(0)" : "translateY(18px)",
          transition: "opacity 0.55s ease, transform 0.55s ease",
        }}
      >
        {status === "notpaid" ? (
          <>
            {/* Amber alert circle */}
            <div style={{ marginBottom: "24px", display: "flex", justifyContent: "center" }}>
              <div
                style={{
                  width: "68px",
                  height: "68px",
                  borderRadius: "50%",
                  background: "rgba(245,158,11,0.10)",
                  border: "1px solid rgba(245,158,11,0.28)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "1.6rem",
                }}
              >
                ⚠️
              </div>
            </div>

            <h1
              style={{
                fontSize: "clamp(1.35rem, 4vw, 1.55rem)",
                fontWeight: 900,
                lineHeight: 1.15,
                letterSpacing: "-0.035em",
                color: "rgba(255,255,255,0.95)",
                margin: "0 0 12px",
              }}
            >
              Payment not completed.
            </h1>

            <p
              style={{
                fontSize: "0.88rem",
                color: "rgba(255,255,255,0.45)",
                lineHeight: 1.65,
                margin: "0 0 26px",
              }}
            >
              Tap below to try again with GPay, PhonePe, Paytm or card.
            </p>

            <button
              type="button"
              onClick={() => {
                if (window.history.length > 1) window.history.back();
                else window.location.href = businessChatHref(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER);
              }}
              style={{
                width: "100%",
                padding: "18px 20px",
                borderRadius: "16px",
                background: "linear-gradient(135deg, #7c3aed, #6d28d9)",
                border: "none",
                color: "#fff",
                fontSize: "1.02rem",
                fontWeight: 800,
                letterSpacing: "-0.015em",
                cursor: "pointer",
                boxShadow: "0 8px 32px rgba(124,58,237,0.38)",
                WebkitTapHighlightColor: "transparent",
                touchAction: "manipulation",
              }}
            >
              Try Payment Again →
            </button>

            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                width: "100%",
                marginTop: "10px",
                padding: "14px 20px",
                borderRadius: "16px",
                background: "rgba(255,255,255,0.05)",
                border: "1px solid rgba(255,255,255,0.10)",
                color: "rgba(255,255,255,0.75)",
                fontSize: "0.88rem",
                fontWeight: 700,
                cursor: "pointer",
                WebkitTapHighlightColor: "transparent",
                touchAction: "manipulation",
              }}
            >
              I already paid. Check again
            </button>

            <p
              style={{
                marginTop: "14px",
                fontSize: "0.66rem",
                color: "rgba(255,255,255,0.55)",
                lineHeight: 1.5,
              }}
            >
              If money left your account, do not worry. I will message you on
              WhatsApp once the payment is through.
            </p>
          </>
        ) : status === "unsure" ? (
          <h1
            style={{
              fontSize: "clamp(1.35rem, 4vw, 1.55rem)",
              fontWeight: 900,
              lineHeight: 1.3,
              letterSpacing: "-0.035em",
              color: "rgba(255,255,255,0.95)",
              margin: 0,
            }}
          >
            I am checking your payment. I will message you on WhatsApp.
          </h1>
        ) : status === "verifying" ? (
          <>
            {/* Spinner */}
            <div style={{ marginBottom: "24px", display: "flex", justifyContent: "center" }}>
              <div
                style={{
                  width: "68px",
                  height: "68px",
                  borderRadius: "50%",
                  border: "2px solid rgba(255,255,255,0.08)",
                  borderTopColor: "rgba(134,239,172,0.7)",
                  animation: "ps-spin 0.9s linear infinite",
                }}
              />
            </div>
            <p
              style={{
                fontSize: "0.95rem",
                color: "rgba(255,255,255,0.5)",
                lineHeight: 1.6,
                margin: 0,
              }}
            >
              Confirming your payment…
            </p>
          </>
        ) : (
          <>
            {/* Checkmark circle */}
            <div style={{ marginBottom: "24px", display: "flex", justifyContent: "center" }}>
              <div
                style={{
                  width: "68px",
                  height: "68px",
                  borderRadius: "50%",
                  background: "rgba(34,197,94,0.12)",
                  border: "1px solid rgba(34,197,94,0.28)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  boxShadow: "0 0 40px rgba(34,197,94,0.15)",
                }}
              >
                <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden>
                  <path
                    d="M5 14l6.5 6.5L23 7"
                    stroke="rgba(134,239,172,0.92)"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
            </div>

            <h1
              style={{
                fontSize: "clamp(1.35rem, 4vw, 1.55rem)",
                fontWeight: 900,
                lineHeight: 1.3,
                letterSpacing: "-0.035em",
                color: "rgba(255,255,255,0.95)",
                margin: 0,
              }}
            >
              Payment received. I will message you on WhatsApp.
            </h1>
          </>
        )}
      </div>

      <style>{`
        @keyframes ps-spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </main>
  );
}
