"use client";

import { useEffect, useState } from "react";

/**
 * The score screen, 28-Nov-2026.
 *
 * The owner's brief: the old card (a number, "3 of 7 markers present", a list
 * of dots) looked plain and asked her to decode it herself. This one reads like
 * a short report made for her: a gauge with a word on it (Low / Moderate /
 * High), one sentence that says what the number means, the signs found in HER
 * answers each with one plain line on why it matters, and an honest footnote
 * that a score from answers is not a diagnosis.
 *
 * Below it, NextSteps shows the three things that happen from here, so the
 * booking form reads as step 2 of a path she can see the end of, not a form
 * that appeared under a score.
 *
 * Nothing here is inferred. Every "found" row is a tap she made; the band is a
 * fixed cut of the same seven-marker count the quiz has always produced.
 */

export type Marker = { label: string; hit: boolean };

/** One plain line per sign, shown only for the signs found in her answers.
 *  Coaching language, no medical claims: nothing here says a marker IS the
 *  cause, only why it is worth looking at. */
const WHY: Record<string, string> = {
  "A thyroid diagnosis": "The plan has to be built for the thyroid.",
  "Weight stuck even on the tablet": "The tablet treats the report. It does not always move the weight.",
  "Stuck for more than a year": "A long plateau usually points to the plan.",
  "Eating less did not move it": "Eating even less rarely moves it at this stage.",
  "Already paid for help that did not hold": "Help that was not built around a thyroid tends not to last.",
  "Ten kilos or more to lose": "At this size, a structured plan matters more than willpower.",
  "In the age band where thyroid and hormones shift together": "After 40, thyroid and hormone changes often overlap.",
};

/** The standing line near every result (9-Dec-2026, WP-A4, LEG-03): under the
 *  note on every score screen, and once on the return visit that has no score
 *  to show (DecodeQuiz). Written once, here. */
export const COACHING_LINE = "This is coaching. It does not replace your doctor or your medicine.";

export type Band = { key: "low" | "moderate" | "high"; word: string };

export function bandFor(score100: number): Band {
  if (score100 >= 57) return { key: "high", word: "High" };
  if (score100 >= 40) return { key: "moderate", word: "Moderate" };
  return { key: "low", word: "Low" };
}

const BANDS: Band[] = [
  { key: "low", word: "Low" },
  { key: "moderate", word: "Moderate" },
  { key: "high", word: "High" },
];

function Gauge({ score }: { score: number }) {
  // Starts empty and fills once mounted. Reduced motion: the transition is
  // dropped (globals.css and premium/score-sticky.css), so it simply renders full.
  //
  // 6-Dec-2026: one solid champagne arc on the night head. The yellow
  // gradient it replaced is gone with the rest of the yellow (premium plan:
  // no gradients). The stroke colours below are the fallback; the CSS sets them.
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(score));
    return () => cancelAnimationFrame(id);
  }, [score]);
  return (
    <svg viewBox="0 0 240 132" className="score-gauge" aria-hidden="true">
      <path d="M20 120 A100 100 0 0 1 220 120" pathLength={100} fill="none" className="score-gauge__track"
        stroke="rgba(34,9,15,0.12)" strokeWidth="14" strokeLinecap="round" />
      <path d="M20 120 A100 100 0 0 1 220 120" pathLength={100} fill="none"
        stroke="#b01030" strokeWidth="14" strokeLinecap="round"
        strokeDasharray="100" strokeDashoffset={100 - Math.max(shown, 1)} className="score-arc" />
    </svg>
  );
}

function Check() {
  return (
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" className="score-report__tick flex-none">
      <circle cx="10" cy="10" r="10" fill="var(--clinic-marker)" />
      <path d="M5.6 10.4l2.9 2.8 5.9-6.2" fill="none" stroke="var(--clinic-ink)" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function ScoreReport({
  name,
  score100,
  hits,
  total,
  markers,
  meaning,
  next,
  under,
}: {
  name: string;
  score100: number;
  hits: number;
  /** How many signs there are in all: the length of the quiz's marker list. */
  total: number;
  /** null when she came back from the WhatsApp link: the score survives, her taps do not. */
  markers: Marker[] | null;
  /** The one line under the signs that says what this means for her. */
  meaning?: React.ReactNode;
  /** Shown under the card when the next step is booking. */
  next?: { href: string; label: string; sub: string };
  /** One line directly under the score, inside the head. The quiz passes it; nothing else does. */
  under?: React.ReactNode;
}) {
  const band = bandFor(score100);
  const found = markers?.filter((m) => m.hit) ?? [];
  const absent = markers?.filter((m) => !m.hit) ?? [];
  const first = name.trim().split(/\s+/)[0];

  return (
    <div className="mx-auto mt-2 w-full max-w-[560px] text-left">
      {/* 6-Dec-2026 premium look: a night head with champagne gold, then a
          white sheet, one 18px card with no outline or shadow. Every colour,
          size and space is in app/decode/premium/score-sticky.css; the words,
          the cut-offs and the data are as they were. */}
      <div className="score-report">
        {/* The dark head: the number and what it means, at a glance. */}
        <div className="score-report__head">
          <p className="score-report__label">Your metabolism score</p>
          {first && <p className="score-report__for">Prepared for {first}</p>}

          <div className="relative mx-auto mt-5 w-full max-w-[280px]">
            <Gauge score={score100} />
            <div className="absolute inset-x-0 bottom-0 text-center">
              <span className="score-report__num" data-tabular>
                {score100}
              </span>
              <span className="score-report__of"> / 100</span>
            </div>
          </div>

          {/* The scale, so the number never has to be interpreted alone. */}
          <div className="score-bands mx-auto mt-4 max-w-[320px]" role="img" aria-label={`Score band: ${band.word}`}>
            {BANDS.map((b) => {
              const on = b.key === band.key;
              return (
                <div key={b.key} className={`score-bands__item${on ? " is-on" : ""}`}>
                  <div className="score-bands__bar" />
                  <div className="score-bands__word">{b.word}</div>
                </div>
              );
            })}
          </div>

          <p className="score-report__summary">
            Your answers show <strong>{hits} of the {total} signs</strong> that keep thyroid weight stuck.
          </p>
          {under}
        </div>

        {/* The light body: which signs, and why each one matters. */}
        <div className="score-report__body">
          {markers && (
            <>
              <div className="score-report__subhead">
                <p className="score-report__kicker">Found in your answers</p>
                <span className="score-report__count" data-tabular>{found.length} of {total}</span>
              </div>
              {found.length > 0 ? (
                <ul className="score-report__found">
                  {found.map((m) => (
                    <li key={m.label} className="score-report__row">
                      <Check />
                      <div>
                        <p className="score-report__sign">{m.label}</p>
                        {WHY[m.label] && <p className="score-report__why">{WHY[m.label]}</p>}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="score-report__none">None of the seven signs showed up in your answers.</p>
              )}

              {absent.length > 0 && (
                <>
                  <p className="score-report__kicker score-report__kicker--quiet">Not in your answers</p>
                  <ul className="score-report__chips">
                    {absent.map((m) => (
                      <li key={m.label} className="score-report__chip">{m.label}</li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}

          {meaning && <p className={`score-report__meaning${markers ? " has-markers" : ""}`}>{meaning}</p>}
          <p className="score-report__note">This score comes from your answers. It is not a diagnosis.</p>
          <p className="score-report__note">{COACHING_LINE}</p>
        </div>
      </div>

      {next && (
        <a
          href={next.href}
          onClick={(e) => {
            const el = document.getElementById(next.href.replace("#", ""));
            if (!el) return;
            e.preventDefault();
            el.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
          }}
          className="cta-button score-report__next mx-auto mt-6"
          style={{ maxWidth: "24rem", textDecoration: "none" }}
        >
          {next.label}
          <span className="cta-sub">{next.sub}</span>
        </a>
      )}
    </div>
  );
}

/**
 * What happens after the score, as three steps she can see the end of. Step 1
 * is the form directly below; the other two are what that booking buys her.
 *
 * `noRush` is the "not now" screen (D7): the same three steps and the same
 * booking, labelled for a woman who said she is not starting yet.
 */
export function NextSteps({ hasReport, noRush = false }: { hasReport: boolean; noRush?: boolean }) {
  const steps = [
    { title: "Pick your time", body: noRush ? "Right below, whenever you are ready. It takes about a minute." : "Right below. It takes about a minute.", now: true },
    hasReport
      ? { title: "Send your report", body: "On WhatsApp, before the call. TSH, T3 and T4 are enough.", now: false }
      : { title: "Ask for the right tests", body: "I tell you which tests are worth asking your doctor about.", now: false },
    hasReport
      ? { title: "Get your answer", body: "60 minutes, one to one. I go through your report with you, in plain words, and show you your blocker.", now: false }
      : { title: "Get your answer", body: "60 minutes, one to one. We work from your answers, and you leave with a plan to start.", now: false },
  ];
  return (
    <div id="next-step" className="mx-auto mt-12 w-full max-w-[560px] text-left" style={{ scrollMarginTop: 16 }}>
      <p className="next-steps__label">{noRush ? "No rush" : "Your next step"}</p>
      {/* The call's one name in the /decode funnel (9-Dec-2026, WP-A5,
          LP-02). It was "Thyroid Root Cause Session" here. */}
      <h2 className="section-title mx-auto mt-2 text-balance text-center">Book your free Thyroid Root Cause Call</h2>
      <ol className="next-steps mt-7 list-none p-0">
        {steps.map((s, n) => (
          <li key={s.title} className={`next-steps__item${s.now ? " is-now" : ""}`}>
            <span className="next-steps__num" aria-hidden="true">{n + 1}</span>
            <div>
              <p className="next-steps__title">
                {s.title}
                {s.now && <span className="next-steps__now">You are here</span>}
              </p>
              <p className="next-steps__body">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
