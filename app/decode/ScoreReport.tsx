"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { NURTURE_INSTAGRAM_URL, NURTURE_MONEY_RETURN_PATH } from "../../lib/decode-gate";
import { OFFER_VIDEO } from "../../lib/call-videos";
import { ZONES, chipsOf, zoneOf } from "../../lib/score-card";
import TalkFirst from "./TalkFirst";

/**
 * The score card: her score, the part of the bar it is in, and up to 3 of her
 * signs by their short names (lib/score-card.ts). Everything is there at once;
 * only the "You" marker slides, once.
 *
 * Under the card comes what the quiz hands over: the payment (CallOffer.tsx),
 * or "Talk at home first." (TalkFirst.tsx) until she asks to book. The small
 * print (ScoreFoot, below) is drawn last, after the payment. The look is in
 * premium/score-scale.css.
 *
 * Nothing here is inferred: every sign is a tap she made in the quiz.
 */

export type Marker = { label: string; hit: boolean };

/** The standing line on the desk's snapshot, and on the return visit that has
 *  no score to show (DecodeQuiz). Written once, here. */
export const COACHING_LINE = "This is coaching. It does not replace your doctor or your medicine.";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Props = {
  score100: number;
  hits: number;
  /** null when she came back from the WhatsApp link: the score survives, her taps do not. */
  markers: Marker[] | null;
  /** false: she has no pay button, and the card only counts her signs. */
  canBook: boolean;
  /** "book": she can book a call. "later": the way back for when she
   *  can start. "plain": the card alone. */
  mode: "book" | "later" | "plain";
  /** The calendar holds no free time: one line says so, and no payment follows. */
  noTimes?: boolean;
  /** Set while she is asked to talk at home first ("book" only): that block
   *  stands here, and the payment waits. Called when she asks to book. */
  talkFirst?: () => void;
  /** Her budget answer, for the message that block opens. Not shown here. */
  range?: string;
};

export default function ScoreReport({ score100, hits, markers, canBook, mode, noTimes, talkFirst, range }: Props) {
  const zone = zoneOf(score100);
  const chips = markers ? chipsOf(markers) : [];

  // The payment comes when she asks to book under "Talk at home first.": it gets
  // the focus, and the page glides until it is at the top.
  const asking = mode === "book" && !!talkFirst;
  const wasAsking = useRef(false);
  useEffect(() => {
    if (asking) { wasAsking.current = true; return; }
    if (!wasAsking.current) return;
    wasAsking.current = false;
    if (mode !== "book") return;
    const pay = document.getElementById("next-step");
    pay?.focus({ preventScroll: true });
    pay?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  }, [asking, mode]);

  const line =
    !canBook ? (hits === 0 ? "No signs found" : hits === 1 ? "1 sign found" : `${hits} signs found`)
    : zone === "Low" ? "Few signs, still stuck? We find out why."
    : markers ? "We start with these 3"
    : "We go through it on your call.";

  return (
    <div className="scale-screen" data-mode={mode}>
      <div className="scale-card" data-clarity-mask="true">
        <div className="scale-head">
          <h2>Your thyroid score</h2>
          <p className="scale-num">{score100}<span>/100</span></p>
        </div>
        {/* The quiz's own live region says which part it is, so the bar is silent. */}
        <div aria-hidden="true">
          <div className="scale-bar" style={{ "--at": score100 } as CSSProperties}>
            <span className="scale-you">You</span>
            <div className="scale-parts"><i /><i /><i /></div>
          </div>
          <div className="scale-names">{ZONES.map((z) => (z === zone ? <b key={z}>{z}</b> : <span key={z}>{z}</span>))}</div>
        </div>
        <p className="scale-start">{line}</p>
        {chips.length > 0 && (
          <ul className="scale-chips" data-clarity-mask="true">{chips.map((c) => <li key={c}>{c}</li>)}</ul>
        )}
        <p className="scale-note">Lower is better. Not a diagnosis.</p>
      </div>

      {/* His offer video, when the file exists: one closed row between the
          score and the payment. Nothing loads or plays until she opens it. */}
      {mode === "book" && OFFER_VIDEO && (
        <details className="scale-video">
          <summary>How the 90 days work</summary>
          <video src={OFFER_VIDEO.src} poster={OFFER_VIDEO.poster} preload="none" controls playsInline />
        </details>
      )}

      {mode === "book" && noTimes && !asking && (
        <div className="scale-call">
          <h3>New times open soon.</h3>
        </div>
      )}

      {asking && <TalkFirst range={range} onTimes={talkFirst} />}
      {mode === "later" && (
        <>
          <div className="scale-call">
            <h3>{hits > 1 ? "Which one comes first?" : "What should you do next?"}</h3>
            <p>I answer that on the call, when you can start within 30 days.</p>
          </div>
          <div className="scale-go">
            <a href={NURTURE_MONEY_RETURN_PATH} className="scale-cta scale-cta--quiet">
              <span>Book when I am ready</span>
            </a>
          </div>
          <a
            href={NURTURE_INSTAGRAM_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="scale-follow"
            style={{ color: "var(--p500)", textDecoration: "underline", textUnderlineOffset: "2px" }}
          >
            Follow @heal_thyroid_with_swapnil on Instagram
          </a>
        </>
      )}
    </div>
  );
}

/** The small print, drawn last on the page. The children stand first: where her
 *  score was sent. */
export function ScoreFoot({ canBook, children }: { canBook: boolean; children?: ReactNode }) {
  return (
    <div className="scale-foot">
      {children}
      {canBook && <p>You can change your time up to 12 hours before the call.</p>}
      <p>From your answers, not a diagnosis. Coaching does not replace your doctor or medicine.</p>
    </div>
  );
}

/** Around the payment: where the page moves to for it. Drawn only for a
 *  booking: a gated woman (lib/decode-gate.ts) sees none. */
export function BookingPlace({ children }: { children: ReactNode }) {
  return (
    <div id="next-step" tabIndex={-1} role="group" aria-label="Book your call" className="text-left" style={{ scrollMarginTop: 12, outline: "none" }}>
      {children}
    </div>
  );
}
