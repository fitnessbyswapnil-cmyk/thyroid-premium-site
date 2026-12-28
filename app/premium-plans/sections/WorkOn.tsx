import type { ReactNode } from "react";
import { SectionHead } from "../ui";
import { WORK_ON } from "../copy";

/* Six drawings in one 200 x 150 box, same stroke. Ivory is the thing itself,
   the thin dashed line is where it started, yellow is the part that changes.
   css/work-on.css holds the start state of each moving part. */

/** The waist draws in, and the tape around it gets shorter. */
function Waist() {
  return (
    <>
      <g className="pp-wo-was">
        <path d="M54 10C54 40 33 48 33 74S54 104 54 122" />
        <path d="M146 10C146 40 167 48 167 74S146 104 146 122" />
      </g>
      <path className="pp-wo-px pp-wo-side-l" d="M54 10C54 40 33 48 33 74S54 104 54 122" />
      <path className="pp-wo-px pp-wo-side-r" d="M146 10C146 40 167 48 167 74S146 104 146 122" />
      <path d="M54 122c0 8-1 15-3 22M146 122c0 8 1 15 3 22M54 122c28 9 64 9 92 0" />
      <path d="M100 100v5" />
      <g className="pp-wo-tape pp-wo-gold">
        <path className="pp-wo-px" d="M59 66c18 8 64 8 82 0v14c-18 8-64 8-82 0z" />
        <path className="pp-wo-px" d="M70 70v5M80 71.4v5M90 72v5M100 72.2v5M110 72v5M120 71.4v5M130 70v5" />
      </g>
    </>
  );
}

/** A bent arm: the upper arm fills out from the dashed line. */
function Arm() {
  return (
    <>
      <path className="pp-wo-was" d="M85 88C102 81 128 80 148 86" />
      <path d="M56 47C42 62 32 84 33 106c1 13 9 20 22 21 26 1 44 9 72 9 24 0 42-4 62-10" />
      <path d="M83 47c5 13 6 27 2 41-1 4-4 7-7 9" />
      <path d="M50 22c0-8 5-12 12-12h20c8 0 12 5 12 12v13c0 8-4 12-12 12H60c-7 0-11-4-11-9 0-5 4-8 8-8h20" />
      <path d="M65 10v9M79 10v9" />
      <path d="M148 86c5-20 20-31 41-31" />
      <path className="pp-wo-px pp-wo-gold pp-wo-biceps" d="M85 88C88 60 104 47 119 49c15 2 25 17 29 37" />
    </>
  );
}

/** Plates slide on to both ends, then the bar leaves the floor. */
function Barbell() {
  return (
    <>
      <path className="pp-wo-dim" d="M10 136h180" />
      <g className="pp-wo-lift pp-wo-solid">
        <path d="M8 70h184" />
        <rect x="52" y="22" width="14" height="96" rx="5" />
        <rect x="134" y="22" width="14" height="96" rx="5" />
        <g className="pp-wo-gold">
          <g className="pp-wo-plate pp-wo-plate--l">
            <rect x="35" y="32" width="13" height="76" rx="5" />
          </g>
          <g className="pp-wo-plate pp-wo-plate--r">
            <rect x="152" y="32" width="13" height="76" rx="5" />
          </g>
          <g className="pp-wo-plate pp-wo-plate--l pp-wo-plate--2">
            <rect x="20" y="46" width="11" height="48" rx="4.5" />
          </g>
          <g className="pp-wo-plate pp-wo-plate--r pp-wo-plate--2">
            <rect x="169" y="46" width="11" height="48" rx="4.5" />
          </g>
        </g>
      </g>
    </>
  );
}

/** A heart, and a pulse that starts uneven and settles into even beats. */
function Pulse() {
  return (
    <>
      <path d="M100 138C70 116 44 93 44 58c0-19 13-33 29-33 12 0 22 7 27 19 5-12 15-19 27-19 16 0 29 14 29 33 0 35-26 58-56 80z" />
      <path className="pp-wo-gap" d="M40 80h16M144 80h16" />
      <path className="pp-wo-draw pp-wo-draw--1" pathLength={1} d="M4 80h5l4-9 5 20 6-38 6 36 4-15 4 6h18" />
      <path
        className="pp-wo-draw pp-wo-draw--2 pp-wo-gold"
        pathLength={1}
        d="M56 80h6l5-17 8 32 6-15h13l5-17 8 32 6-15h13l5-17 8 32 6-15h13l5-17 8 32 6-15h10"
      />
    </>
  );
}

/** One day from sunrise to night: the old line dips, the new one stays up. */
function Day() {
  return (
    <>
      <path className="pp-wo-was" d="M24 92C44 52 62 44 78 50c22 8 26 44 50 46 20 2 34 2 48 2" />
      <path className="pp-wo-dim" d="M12 108h176" />
      <circle cx="24" cy="129" r="5.5" />
      <path d="M24 116.5v2.5M24 139v2.5M11.5 129H14M34 129h2.5M15.2 120.2l1.7 1.7M31.1 136.1l1.7 1.7M32.8 120.2l-1.7 1.7M16.9 136.1l-1.7 1.7" />
      <path d="M181 133.5a9.5 9.5 0 1 1-8.5-14 7.5 7.5 0 0 0 8.5 14z" />
      <path className="pp-wo-draw pp-wo-gold" pathLength={1} d="M24 92C40 40 62 28 92 28c40 0 58 12 84 48" />
      <circle className="pp-wo-dot pp-wo-gold" cx="176" cy="76" r="5" />
    </>
  );
}

/** A thali seen from above, filled one item at a time. */
function Thali() {
  return (
    <>
      <circle cx="100" cy="75" r="67" />
      <circle className="pp-wo-dim" cx="100" cy="75" r="59" />
      <g className="pp-wo-item">
        <circle cx="78" cy="92" r="24" />
        <path className="pp-wo-gold" d="M66 85c2-2 5-2 7 0M82 81c2-2 5-2 7 0M75 96c2-2 5-2 7 0M90 95c1-1 3-1 4 0M65 102c1-1 3-1 4 0M82 107c2-1 4-1 6 0" />
      </g>
      <g className="pp-wo-item">
        <path d="M112 102c-4-5-1-12 5-13 2-6 10-8 14-4 6-2 12 2 12 8 5 3 5 11 0 14-1 6-8 9-13 6-5 3-12 1-13-4-3-1-5-4-5-7z" />
        <path className="pp-wo-gold" d="M120 97l3-3M129 92l3 3M136 99l-1 4M125 104l4 1M130 99h.01" />
      </g>
      <g className="pp-wo-item">
        <circle cx="70" cy="51" r="15" />
        <circle className="pp-wo-fill" cx="70" cy="51" r="9.5" />
      </g>
      <g className="pp-wo-item">
        <circle cx="101" cy="37" r="15" />
        <path className="pp-wo-gold" d="M93 35c3-3 5-3 8 0s5 3 8 0M94 41c3-3 4-3 7 0s4 3 7 0" />
      </g>
      <g className="pp-wo-item">
        <circle cx="131" cy="54" r="15" />
        <path className="pp-wo-gold" d="M125 59c-2-9 4-13 13-12 1 9-4 15-13 12zM123 62l9-9" />
      </g>
    </>
  );
}

/* In the order of WORK_ON.tiles. */
const ART: ReactNode[] = [
  <Waist key="waist" />,
  <Arm key="arm" />,
  <Barbell key="barbell" />,
  <Pulse key="pulse" />,
  <Day key="day" />,
  <Thali key="thali" />,
];

/** The first word sits on its own quiet line, the rest is set big. */
function TileTitle({ children }: { children: string }) {
  const cut = children.indexOf(" ");
  return (
    <h3 className="pp-work-on__h">
      <span className="pp-work-on__lead">{children.slice(0, cut)}</span> {children.slice(cut + 1)}
    </h3>
  );
}

export default function WorkOn() {
  return (
    <section className="pp-work-on px-4 md:px-6" aria-labelledby="pp-work-on-heading">
      <div className="mx-auto w-full max-w-[1080px]">
        <SectionHead id="pp-work-on-heading" label={WORK_ON.label} title={WORK_ON.title} />
        <ul className="pp-work-on__grid">
          {WORK_ON.tiles.map((tile, i) => (
            <li key={tile.h} className="pp-work-on__tile" data-reveal="self">
              <svg className="pp-wo-art" viewBox="0 0 200 150" aria-hidden="true" focusable="false">
                {ART[i]}
              </svg>
              <div className="pp-work-on__words">
                <TileTitle>{tile.h}</TileTitle>
                <p className="pp-work-on__p">{tile.p}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
