"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { VisibleGroup } from "./more-results";

// One group of the "More results" section: its heading, its cards and the
// "Show N more" button. MoreResults.tsx hands it the approved women only.
//
// The card is CaseWall's photo card: it uses the same wall-c-* classes
// (premium/case-wall.css), so the two sections look the same.
// premium/more-results.css adds only what is new here.

type Woman = VisibleGroup["women"][number];

const SIDES = ["before", "after"] as const;

/** Keeps a figure and its unit on one line ("6 kg", "45 days"). */
const nb = (s: string) => s.replace(/ /g, "\u00a0");
const kgOf = (r: Woman, side: "before" | "after") => `${side === "before" ? r.fromKg : r.toKg} kg`;

// The same frame widths as CaseWall's photo card.
const PHOTO_SIZES =
  "(max-width: 511px) calc(50vw - 39px), (max-width: 719px) 217px, (max-width: 1023px) calc(25vw - 44px), 151px";
const ZOOM_SIZES = "(max-width: 533px) calc(100vw - 32px), 501px";

/** Both photos, larger. A modal <dialog>, so Escape closes it and Tab stays
 *  inside it. */
function Zoom({ woman, onClose }: { woman: Woman; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d || d.open) return;
    // An old in-app browser without showModal still shows it, over the page.
    if (typeof d.showModal === "function") d.showModal();
    else d.setAttribute("open", "");
  }, []);
  return (
    <dialog ref={ref} className="more-r-zoom" aria-label={`${woman.name}: before and after photos`} onClose={onClose}>
      <button type="button" className="wall-c-close" onClick={onClose}>
        Close
      </button>
      <div className="more-r-zoom-scroll" onClick={onClose}>
        {SIDES.map((side) => (
          <figure key={side} className="more-r-zoom-fig">
            <Image
              src={woman[side]}
              width={501}
              height={789}
              sizes={ZOOM_SIZES}
              alt={`${woman.name}, ${side}`}
              className="more-r-zoom-img"
            />
            <figcaption className="more-r-zoom-cap">
              {side === "before" ? "Before" : "After"}: {nb(kgOf(woman, side))}
            </figcaption>
          </figure>
        ))}
      </div>
    </dialog>
  );
}

function MoreCard({ woman }: { woman: Woman }) {
  const openerRef = useRef<HTMLButtonElement>(null);
  const [zoom, setZoom] = useState(false);

  // Focus goes back to the photos when the larger view closes.
  useEffect(() => {
    if (!zoom) return;
    const opener = openerRef.current;
    return () => opener?.focus({ preventScroll: true });
  }, [zoom]);

  return (
    <article className="wall-c-card">
      <p className="wall-c-who">
        <span className="wall-c-name">{woman.name}</span>
        <span className="wall-c-seg">{woman.state}</span>
      </p>

      <h4 className="wall-c-headline">
        <span className="wall-c-hl">
          <span className="wall-c-loss">{nb(`${woman.lossKg} kg`)}</span> lighter
        </span>{" "}
        <span className="wall-c-hl">in {nb(`${woman.days} days`)}</span>
      </h4>

      <button
        ref={openerRef}
        type="button"
        className="wall-c-photos"
        onClick={() => setZoom(true)}
        aria-label={`See ${woman.name}'s photos larger: before ${kgOf(woman, "before")}, after ${kgOf(woman, "after")}`}
      >
        {SIDES.map((side) => (
          <span key={side} className="wall-c-photo">
            <Image src={woman[side]} alt="" fill sizes={PHOTO_SIZES} className="more-r-img" />
          </span>
        ))}
        <span className="wall-c-expand" aria-hidden="true">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none">
            <path
              d="M9.5 2.75h3.75V6.5M6.5 13.25H2.75V9.5M13.25 2.75 9 7M2.75 13.25 7 9"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </button>

      <div className="wall-c-tail">
        <p className="wall-c-scale">
          <span className="wall-c-end wall-c-end-from">
            <span className="wall-c-end-label">Before</span>
            <span className="wall-c-end-kg">{nb(kgOf(woman, "before"))}</span>
          </span>
          <span className="wall-c-rule" aria-hidden="true">
            <span className="wall-c-line" />
            <span className="wall-c-ticks">
              {Array.from({ length: woman.lossKg + 1 }, (_, i) => (
                <span key={i} className="wall-c-tick" />
              ))}
            </span>
            <span className="wall-c-dot wall-c-dot-from" />
            <span className="wall-c-dot wall-c-dot-to" />
          </span>
          <span className="wall-c-end wall-c-end-to">
            <span className="wall-c-end-label">After</span>
            <span className="wall-c-end-kg">{nb(kgOf(woman, "after"))}</span>
          </span>
        </p>
        <p className="wall-c-note">
          With <span className="wall-c-cond">{woman.condition}</span>
        </p>
      </div>

      {zoom ? <Zoom woman={woman} onClose={() => setZoom(false)} /> : null}
    </article>
  );
}

export default function MoreResultsGroup({ group }: { group: VisibleGroup }) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const shown = all ? group.women : group.women.slice(0, group.limit);
  const hidden = group.women.length - shown.length;

  // The button is gone once the rest open, so focus moves to the first new
  // card, in the place the button was.
  useEffect(() => {
    if (!all) return;
    gridRef.current?.children[group.limit]?.querySelector("button")?.focus({ preventScroll: true });
  }, [all, group.limit]);

  return (
    <div role="group" aria-labelledby={`more-r-${group.id}`} className="more-r-group">
      <h3 id={`more-r-${group.id}`} className="more-r-group-title">
        {group.title}
      </h3>
      <div ref={gridRef} className="wall-c-grid">
        {shown.map((woman) => (
          <MoreCard key={woman.slug} woman={woman} />
        ))}
      </div>
      {hidden > 0 ? (
        <button type="button" className="more-r-show" onClick={() => setAll(true)}>
          Show {hidden} more
        </button>
      ) : null}
    </div>
  );
}
