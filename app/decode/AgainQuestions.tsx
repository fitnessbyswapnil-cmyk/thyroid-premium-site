"use client";

/**
 * The money and timing questions, asked again on the link in her day 30
 * message (lib/timing-followup.ts). The quiz's own question screen, with only
 * these two in it. Her answers go to PUT /api/quiz-lead, and what the server
 * answers is what the page shows next (onDone). If they could not be saved she
 * stays here and can send them again. No tracking of any kind.
 */
import { useRef, useState } from "react";
import { normalizeGateOutcome, type GateOutcome } from "@/lib/decode-gate";
import s from "./DecodeQuiz.module.css";

type Q = { id: string; q: string; options: string[] };

/** How long her tap stays red before the next question, as in the quiz. */
const CHOSEN_MS = 220;
/** A new question ignores taps this long, so a double tap cannot answer it. */
const TAP_GUARD_MS = 200;

export default function AgainQuestions({ budget, timing, leadId, name, onDone }: {
  budget: Q;
  timing: Q;
  leadId: string;
  name: string;
  onDone: (outcome: GateOutcome, budget: string) => void;
}) {
  const [money, setMoney] = useState("");
  const [onTiming, setOnTiming] = useState(false);
  const [chosen, setChosen] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const readyAt = useRef(0);
  const q = onTiming ? timing : budget;

  const save = async (when: string) => {
    setSaving(true);
    setFailed(false);
    let outcome: GateOutcome | "" = "";
    try {
      const r = await fetch("/api/quiz-lead", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadId, budget: money, timing: when }),
      });
      if (r.ok) outcome = normalizeGateOutcome(((await r.json()) as { outcome?: string }).outcome);
    } catch { /* shown below */ }
    if (outcome) return onDone(outcome, money);
    setChosen("");
    setSaving(false);
    setFailed(true);
  };

  const choose = (o: string, at: number) => {
    if (chosen || at < readyAt.current) return;
    setChosen(o);
    window.setTimeout(() => {
      if (onTiming) return void save(o);
      setMoney(o);
      setChosen("");
      setOnTiming(true);
      readyAt.current = performance.now() + TAP_GUARD_MS;
    }, CHOSEN_MS);
  };

  return (
    <>
      <p className="sr-only" aria-live="polite">{q.q}</p>
      <div className={s.progress}>
        <div className={s.track} aria-hidden="true">
          <span className={s.fill} style={{ transform: `scaleX(${onTiming ? 1 : 0.5})` }} />
        </div>
        <span className={s.count}>{onTiming ? "2 of 2" : "1 of 2"}</span>
      </div>
      <div className={s.stage}>
        <div key={q.id} className={s.turn}>
          {!onTiming && (
            <p className={s.sentTo} style={{ textAlign: "left", margin: "0 0 12px" }}>{name ? `Welcome back, ${name}.` : "Welcome back."} Two quick questions.</p>
          )}
          <h2 className={s.ask} data-ask>{q.q}</h2>
          <div className={s.list} role="group" aria-label={q.q} data-busy={chosen ? "" : undefined}>
            {q.options.map((o) => (
              <button
                key={o}
                type="button"
                className={s.option}
                disabled={saving}
                data-chosen={chosen === o ? "" : undefined}
                data-prev={!chosen && !onTiming && money === o ? "" : undefined}
                onClick={(e) => choose(o, e.timeStamp)}
              >
                <span className={s.optText}>{o}</span>
                <svg viewBox="0 0 22 22" width="22" height="22" aria-hidden="true" className={s.check}>
                  <circle cx="11" cy="11" r="11" />
                  <path d="M6.6 11.4l3 3 5.8-6.1" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            ))}
          </div>
          {failed && <p className={s.err} role="alert">That did not save. Please tap your answer again.</p>}
          {onTiming && !saving && (
            <div className={s.backRow}>
              <button type="button" className={s.back} onClick={() => { if (!chosen) { setFailed(false); setOnTiming(false); } }}>
                Back
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
