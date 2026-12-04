/**
 * THE DIET LOOP (5-Dec-2026, owner asked for diagrams and chose to ship it).
 * One picture for the objection the comparison below answers in twelve
 * lines: "I have tried five things already". Eat less, the body saves
 * energy, the scale stops, she cuts even more, and it starts again. Then a
 * green arrow leaves the loop to the way out, so the picture ends on the fix
 * rather than on the problem.
 *
 * Written about what happens on a diet, never about the reader's condition
 * (Meta's personal-attributes rule, see app/decode/page.tsx).
 *
 * Plain SVG, no client JavaScript: the arrows draw in one after another when
 * RevealOnScroll lifts `.reveal-wait` off the wrapper (CSS in globals.css,
 * `.loop-*`). A visitor with reduced motion, or one who lands with it already
 * on screen, simply sees the finished loop.
 */

const CX = 180;
const CY = 150;
const RX = 118;
const RY = 114;

const pt = (deg: number) => {
  const r = (deg * Math.PI) / 180;
  return [CX + RX * Math.cos(r), CY + RY * Math.sin(r)] as const;
};
const f = (n: number) => Math.round(n * 10) / 10;

/** Clockwise arcs between the four boxes (degrees, 0 = right, 90 = down). */
const ARCS: ReadonlyArray<readonly [number, number]> = [
  [-60, -13],
  [13, 60],
  [120, 167],
  [193, 240],
];

const NODES = [
  { x: 180, y: 36, lines: ["Eat less"] },
  { x: 296, y: 150, lines: ["Body saves", "energy"] },
  { x: 180, y: 264, lines: ["Scale stops"], pain: true },
  { x: 64, y: 150, lines: ["Cut even more"] },
] as const;

const W = 112;
const H = 44;
const STEP = 0.55; // seconds between arrows
/** The way out starts once the four loop arrows have drawn. */
const OUT = 0.5 + ARCS.length * STEP;

export default function StuckLoop() {
  return (
    <figure className="stuck-loop mx-auto mt-8 w-full max-w-[400px]" data-reveal>
      <svg viewBox="0 0 360 380" role="img" aria-labelledby="stuck-loop-title" className="block h-auto w-full">
        <title id="stuck-loop-title">
          The diet loop: eat less, the body saves energy, the scale stops, so she cuts even more, and it starts again.
          The way out: start from the report.
        </title>

        {ARCS.map(([a, b], i) => {
          const [x1, y1] = pt(a);
          const [x2, y2] = pt(b);
          const r = (b * Math.PI) / 180;
          const head = (Math.atan2(RY * Math.cos(r), -RX * Math.sin(r)) * 180) / Math.PI;
          const delay = 0.5 + i * STEP;
          return (
            <g key={a}>
              <path
                className="loop-arc"
                d={`M${f(x1)} ${f(y1)} A${RX} ${RY} 0 0 1 ${f(x2)} ${f(y2)}`}
                pathLength={100}
                fill="none"
                stroke="var(--clinic-wine)"
                strokeWidth="2"
                strokeLinecap="butt"
                style={{ transitionDelay: `${delay}s` }}
              />
              <polygon
                className="loop-head"
                points="0,0 -9,-5 -9,5"
                fill="var(--clinic-wine)"
                transform={`translate(${f(x2)} ${f(y2)}) rotate(${f(head)})`}
                style={{ transitionDelay: `${delay + 0.42}s` }}
              />
            </g>
          );
        })}

        {NODES.map((n, i) => (
          <g
            key={n.lines[0]}
            className="loop-node"
            style={{ transitionDelay: i === 0 ? "0.3s" : `${0.5 + (i - 1) * STEP + 0.4}s` }}
          >
            <rect
              x={n.x - W / 2}
              y={n.y - H / 2}
              width={W}
              height={H}
              rx="12"
              fill={"pain" in n ? "var(--clinic-red-wash)" : "#ffffff"}
              stroke={"pain" in n ? "var(--clinic-red-line)" : "rgba(34,9,15,0.14)"}
            />
            <text
              x={n.x}
              y={n.y + (n.lines.length === 1 ? 5 : -3)}
              textAnchor="middle"
              className="loop-label"
              fill={"pain" in n ? "var(--clinic-red)" : "var(--clinic-ink)"}
            >
              {n.lines.map((line, k) => (
                <tspan key={line} x={n.x} dy={k === 0 ? 0 : 17}>
                  {line}
                </tspan>
              ))}
            </text>
          </g>
        ))}

        {/* The way out: straight down from "Scale stops", in the ad's green. */}
        <path
          className="loop-arc"
          d="M180 287 L180 318"
          pathLength={100}
          fill="none"
          stroke="var(--clinic-green)"
          strokeWidth="2"
          style={{ transitionDelay: `${OUT}s` }}
        />
        <polygon
          className="loop-head"
          points="0,0 -9,-5 -9,5"
          fill="var(--clinic-green)"
          transform="translate(180 320) rotate(90)"
          style={{ transitionDelay: `${OUT + 0.35}s` }}
        />
        <g className="loop-node" style={{ transitionDelay: `${OUT + 0.35}s` }}>
          <rect x="60" y="322" width="240" height="54" rx="12" fill="#eaf3ee" stroke="rgba(27,127,82,0.45)" />
          <text x={CX} y="344" textAnchor="middle" className="loop-label">
            <tspan x={CX} fill="var(--clinic-green-ink)" fontWeight="600">The way out</tspan>
            <tspan x={CX} dy="19" fill="var(--clinic-ink)">Start from the report</tspan>
          </text>
        </g>

        <text x={CX} y={CY - 4} textAnchor="middle" className="loop-centre" fill="var(--clinic-wine)">
          <tspan x={CX}>The diet</tspan>
          <tspan x={CX} dy="22">loop</tspan>
        </text>
      </svg>
      <figcaption className="mx-auto mt-3 max-w-[340px] text-center text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t2)]">
        Cutting more food keeps the loop going.
      </figcaption>
    </figure>
  );
}
