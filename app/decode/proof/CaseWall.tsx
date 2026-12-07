"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { WALL } from "@/app/components/TransformationWall";

// /decode before/after cards, "Case file" look: the owner picked it from three on 7-Dec-2026.
//
// Editorial: the words lead. Each card opens with a small line (name, age,
// occupation), then the result as a two-line headline ("12 kg lighter / in 90
// days", the loss in green), then the before/after pair at its full native
// shape (501 x 789, so nothing of her is cut), then a slim scale from her
// starting weight (muted, left) to her finishing weight (green, right) with
// one mark per kilo lost, and the condition as a quiet note.
//
// Every number appears once per card: the loss and the 90 days in the
// headline, the two weights on the scale. Tapping the pair opens the
// untouched original composite full-screen.

type Entry = (typeof WALL)[number];

// The heading's count is derived from the wall, never typed.
const NUMBER_WORDS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const COUNT_WORD = NUMBER_WORDS[WALL.length] ?? String(WALL.length);

// Sentence case. Case only: the words are the WALL's own. An acronym ("IT")
// keeps its capitals.
const isAcronym = (w: string) => /^[A-Z]{2,}$/.test(w);
const sentenceCase = (s: string) =>
  s
    .split(" ")
    .map((w, i) => (i === 0 || isAcronym(w) ? w : w.toLowerCase()))
    .join(" ");

/** "12 kg" -> 12, for the scale's marks. Anything else draws no marks. */
const kgNumber = (kg: string) => {
  const m = /^(\d+)\s*kg$/.exec(kg);
  return m ? Number(m[1]) : 0;
};

/** Keeps a figure and its unit on one line ("12 kg", "90 days"). */
const nb = (s: string) => s.replace(/ /g, " ");

/**
 * Quiet entrance, the same contract as TransformationWall's: nothing is
 * hidden in the server HTML. A card is held back only once the script runs,
 * motion is allowed and the card is still below the screen. If the observer
 * never reports, it is shown anyway after WATCHDOG_MS.
 */
const WATCHDOG_MS = 2500;
function useCaseReveal(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (el.getBoundingClientRect().top < window.innerHeight) return;
    el.dataset.wallC = "waiting";
    let heard = false;
    const show = () => {
      el.dataset.wallC = "shown";
      io.disconnect();
    };
    const io = new IntersectionObserver(
      ([e]) => {
        heard = true;
        if (e?.isIntersecting) show();
      },
      { threshold: 0.12 },
    );
    io.observe(el);
    const watchdog = window.setTimeout(() => {
      if (!heard) show();
    }, WATCHDOG_MS);
    return () => {
      io.disconnect();
      window.clearTimeout(watchdog);
      delete el.dataset.wallC;
    };
  }, [ref]);
}

function ExpandIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
      <path
        d="M9.5 2.75h3.75V6.5M6.5 13.25H2.75V9.5M13.25 2.75 9 7M2.75 13.25 7 9"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CaseCard({ entry }: { entry: Entry }) {
  const cardRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [zoom, setZoom] = useState(false);
  useCaseReveal(cardRef);

  useEffect(() => {
    if (!zoom) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoom(false);
    };
    window.addEventListener("keydown", onKey);
    const opener = openerRef.current;
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus();
    };
  }, [zoom]);

  const kilos = kgNumber(entry.kg);
  const occupation = entry.occupation ? sentenceCase(entry.occupation) : null;

  return (
    <article ref={cardRef} className="wall-c-card">
      <p className="wall-c-who">
        <span className="wall-c-name">
          {entry.name}, {entry.age}
        </span>
        {occupation ? (
          <>
            <span className="wall-c-sep" aria-hidden="true" />
            <span className="wall-c-job">{occupation}</span>
          </>
        ) : null}
      </p>

      <h3 className="wall-c-headline">
        <span className="wall-c-hl">
          <span className="wall-c-loss">{nb(entry.kg)}</span> lighter
        </span>{" "}
        <span className="wall-c-hl">in {nb("90 days")}</span>
      </h3>

      <button
        ref={openerRef}
        type="button"
        className="wall-c-photos"
        onClick={() => setZoom(true)}
        aria-label={`View the original photo for ${entry.name}: before ${entry.from}, after ${entry.to}`}
      >
        {([["before", entry.before], ["after", entry.after]] as const).map(([side, img]) => (
          <span key={side} className={`wall-c-photo wall-c-photo-${side}`}>
            <Image
              src={img}
              alt=""
              fill
              sizes="(max-width: 719px) calc(50vw - 44px), 240px"
              className="wall-c-img"
            />
          </span>
        ))}
        <span className="wall-c-expand" aria-hidden="true">
          <ExpandIcon />
        </span>
      </button>

      {/* The scale. Its two ends sit under the two photos, so the weights
          also label them. One mark per kilo lost between the ends. */}
      <p className="wall-c-scale">
        <span className="wall-c-end wall-c-end-from">
          <span className="wall-c-end-label">Before</span>
          <span className="wall-c-end-kg">{nb(entry.from)}</span>
        </span>
        <span className="wall-c-rule" aria-hidden="true">
          <span className="wall-c-line" />
          <span className="wall-c-ticks">
            {Array.from({ length: kilos + 1 }, (_, i) => (
              <span key={i} className="wall-c-tick" />
            ))}
          </span>
          <span className="wall-c-dot wall-c-dot-from" />
          <span className="wall-c-dot wall-c-dot-to" />
        </span>
        <span className="wall-c-end wall-c-end-to">
          <span className="wall-c-end-label">After</span>
          <span className="wall-c-end-kg">{nb(entry.to)}</span>
        </span>
      </p>

      <p className="wall-c-note">
        Despite <span className="wall-c-cond">{entry.condition.toLowerCase()}</span>
      </p>

      {zoom && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${entry.name}: full photo`}
          className="wall-c-zoom"
          onClick={() => setZoom(false)}
        >
          <button ref={closeRef} type="button" className="wall-c-close" onClick={() => setZoom(false)} aria-label="Close photo">
            Close
          </button>
          <span className="wall-c-zoom-frame">
            <Image src={entry.src} alt={entry.alt} fill sizes="(max-width: 560px) 100vw, 520px" className="wall-c-zoom-img" />
          </span>
        </div>
      )}
    </article>
  );
}

export default function CaseWall() {
  return (
    <section className="wall-c" aria-labelledby="wall-c-heading">
      <div className="container-default">
        <header className="section-header">
          <p className="section-label">Real results</p>
          <h2 id="wall-c-heading" className="section-title wall-c-title">
            {COUNT_WORD} women. {COUNT_WORD} <span className="decode-gold">reports</span>.
          </h2>
          {/* Meta Health and Wellness: every card carries a kilogram figure
              and a timeframe, so this qualifier stays wherever they render. */}
          <p className="dp-sub">Each card is one client&apos;s own outcome, not a typical result.</p>
        </header>

        <div className="wall-c-grid">
          {WALL.map((entry) => (
            <CaseCard key={entry.src} entry={entry} />
          ))}
        </div>
      </div>
    </section>
  );
}
