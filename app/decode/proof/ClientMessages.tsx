"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import Image from "next/image";
import { ALL_CARDS, MarkedQuote, type ProofCard } from "@/app/components/WhatsappProofSection";

// /decode WhatsApp proof, "Zoom on her message": the owner picked it from three on 7-Dec-2026.
//
// Every card has one template: her line with its one yellow phrase, then a
// lens (the same 4:3 window on every card) holding a close-up of the part of
// her screenshot where she wrote it, then her name and a "See full chat"
// button that opens the whole screenshot in a full-screen dialog. The image
// file is never edited and nothing is drawn on it: the lens is the real
// screenshot, scaled and moved inside a window that clips it.

// Where to look in each screenshot, in the file's own pixels (measured on the
// image files, 7-Dec-2026). `x`, `y` = the top-left corner of the close-up,
// `w` = its width; its height is `w * LENS_RATIO`, so every lens has the same
// shape. Each box starts and ends in the gap between two chat bubbles, so no
// bubble is sliced through, and it holds the bubble she wrote the quote in:
//   Shariya: "Sirrrr" down to "Pehli baar without starving kuch result mila."
//   Pooja:   "Pehle lunch ke baad..." down to the voice note; TSH line centred.
//   Priya:   the "Today" chip and her whole first message.
// Keyed by the image path, never by a list position. A card that is not in
// here still renders: its lens shows the top of the screenshot.
const LENS_RATIO = 3 / 4;
type Focus = { srcW: number; srcH: number; x: number; y: number; w: number; ground: string };
const FOCUS: Record<string, Focus> = {
  "/whatsapp-proof/Shariya-Sultana.jpeg": { srcW: 610, srcH: 1288, x: 18, y: 186, w: 424, ground: "#0b1218" },
  "/whatsapp-proof/Pooja-Sharma.jpeg": { srcW: 665, srcH: 1182, x: 29, y: 262, w: 460, ground: "#f5eee8" },
  "/whatsapp-proof/Priya-Shree.jpeg": { srcW: 724, srcH: 1086, x: 0, y: 103, w: 536, ground: "#f1e8df" },
};

// /decode shows the first three.
const CARDS = ALL_CARDS.slice(0, 3);

// One `sizes` for the lens and the dialog, so the dialog reuses the file the
// lens already downloaded and opens with the picture in place.
const SIZES = "640px";

const pct = (n: number) => `${(n * 100).toFixed(4)}%`;

function lensStyle(f: Focus): CSSProperties {
  const h = f.w * LENS_RATIO;
  return {
    width: pct(f.srcW / f.w),
    left: pct(-f.x / f.w),
    top: pct(-f.y / h),
  };
}

function ExpandIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
      <path
        d="M12 3.5h4.5V8M8 16.5H3.5V12M16.5 3.5l-5.25 5.25M3.5 16.5l5.25-5.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" focusable="false">
      <path
        d="M5 5l10 10M15 5L5 15"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function WaBCard({ card }: { card: ProofCard }) {
  const sheet = useRef<HTMLDialogElement>(null);
  const [name, ...rest] = card.client.split(" · ");
  const role = rest.join(" · ");
  const focus = FOCUS[card.image];
  const words = card.quote ?? card.headline;

  // The page behind the dialog stays put while it is open.
  const unlock = () => {
    document.documentElement.style.removeProperty("overflow");
  };
  useEffect(() => unlock, []);

  const open = () => {
    const d = sheet.current;
    if (!d || d.open) return;
    document.documentElement.style.overflow = "hidden";
    if (typeof d.showModal === "function") d.showModal();
    else d.setAttribute("open", "");
  };
  // A tap anywhere (the picture, the dark ground, the Close button) closes
  // it; Escape closes it natively and fires `close` too.
  const close = () => {
    const d = sheet.current;
    if (!d) return;
    if (typeof d.close === "function") d.close();
    else {
      d.removeAttribute("open");
      unlock();
    }
  };

  return (
    <article className="wa-b-card">
      <blockquote className="wa-b-quote">
        <p>
          &ldquo;
          {card.quote ? <MarkedQuote quote={card.quote} mark={card.mark} /> : card.headline}
          &rdquo;
        </p>
      </blockquote>

      {/* The lens. Tapping it opens the full chat too; the button below is
          the keyboard and screen-reader way in. */}
      <div
        className="wa-b-lens"
        style={focus ? ({ "--wa-b-ground": focus.ground } as CSSProperties) : undefined}
        onClick={open}
      >
        {focus ? (
          <Image
            src={card.image}
            width={focus.srcW}
            height={focus.srcH}
            sizes={SIZES}
            alt={`${name}'s WhatsApp message: ${words}`}
            className="wa-b-lens-img"
            style={lensStyle(focus)}
            draggable={false}
            loading="lazy"
          />
        ) : (
          <Image
            src={card.image}
            fill
            sizes={SIZES}
            alt={`${name}'s WhatsApp message: ${words}`}
            className="wa-b-lens-img wa-b-lens-img-top"
            draggable={false}
            loading="lazy"
          />
        )}
      </div>

      <div className="wa-b-foot">
        <p className="wa-b-who">
          <span className="wa-b-name">{name}</span>
          {role && <span className="wa-b-role">{role}</span>}
        </p>
        <button
          type="button"
          className="wa-b-open"
          onClick={open}
          aria-haspopup="dialog"
          aria-label={`See full chat from ${name}`}
        >
          <ExpandIcon />
          See full chat
        </button>
      </div>

      <dialog
        ref={sheet}
        className="wa-b-sheet"
        aria-label={`Full WhatsApp chat from ${name}`}
        onClick={close}
        onClose={unlock}
      >
        <div className="wa-b-sheet-bar">
          <p className="wa-b-sheet-who">
            <span className="wa-b-sheet-name">{name}</span>
            {role && <span className="wa-b-sheet-role">{role}</span>}
          </p>
          <button type="button" className="wa-b-sheet-close" onClick={close}>
            Close
            <CloseIcon />
          </button>
        </div>
        {/* The whole screenshot, fitted to the space under the bar
            (object-fit contain): never cropped, never squeezed. */}
        <div className="wa-b-sheet-body">
          <Image
            src={card.image}
            fill
            sizes={SIZES}
            alt={`Full WhatsApp chat from ${card.client}`}
            className="wa-b-sheet-img"
            draggable={false}
            loading="lazy"
          />
        </div>
      </dialog>
    </article>
  );
}

export default function ClientMessages() {
  return (
    <section className="wa-b" aria-labelledby="wa-b-heading">
      <div className="wa-b-head container-default">
        <p className="section-label">Client messages</p>
        <h2 id="wa-b-heading" className="section-title">
          What they sent <span className="decode-gold">afterwards</span>.
        </h2>
      </div>
      <div className="container-default">
        <div className="wa-b-grid">
          {CARDS.map((card) => (
            <WaBCard key={card.id} card={card} />
          ))}
        </div>
      </div>
    </section>
  );
}
