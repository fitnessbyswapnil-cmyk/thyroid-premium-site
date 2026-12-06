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
 * Premium look (6-Dec-2026, docs/decode-premium-plan-2026-12-06.md): it sits
 * on the sand band, so the boxes are plain white tiles with no outline, the
 * labels Plus Jakarta Sans in ink, the arrows muted ink, and the way out the
 * ads' green. Colours read the --dp-* tokens (app/decode/premium/base.css)
 * with their values as fallbacks; type and motion live in
 * app/decode/premium/lean.css.
 *
 * Plain SVG, no client JavaScript: the arrows draw in one after another when
 * RevealOnScroll lifts `.reveal-wait` off the wrapper (globals.css `.loop-*`,
 * refined in lean.css). A visitor with reduced motion, or one who lands with
 * it already on screen, simply sees the finished loop.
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

/** Clockwise arcs between the four boxes (degrees, 0 = right, 90 = down).
 *  Each leaves its box 8 units clear and its arrowhead stops 8 units short
 *  of the next (boxes W x H below, centred on the ellipse's four points). */
const ARCS: ReadonlyArray<readonly [number, number]> = [
  [-56, -17.4],
  [17.4, 56],
  [124, 162.6],
  [197.4, 236],
];
/** The line stops this many degrees before the arrowhead's tip, so its
 *  square end hides under the head instead of poking past the point. */
const TIP = 2.5;

const NODES = [
  { x: 180, y: 36, lines: ["Eat less"] },
  { x: 296, y: 150, lines: ["Body saves", "energy"] },
  { x: 180, y: 264, lines: ["Scale stops"], pain: true },
  { x: 64, y: 150, lines: ["Cut even", "more"] },
] as const;

const W = 116;
const H = 52;
const LINE = 19; // between the two lines of a label
const STEP = 0.55; // seconds between arrows
/** The way out starts once the four loop arrows have drawn. */
const OUT = 0.5 + ARCS.length * STEP;

const ARROW = "var(--dp-muted, #5b4e48)";
const GREEN = "var(--dp-green, #1b7f52)";
const HEAD = "0,0 -9,-5 -9,5";

export default function StuckLoop() {
  return (
    <figure className="stuck-loop mx-auto mt-10 w-full max-w-[420px]" data-reveal>
      <svg viewBox="0 0 360 400" role="img" aria-labelledby="stuck-loop-title" className="block h-auto w-full">
        <title id="stuck-loop-title">
          The diet loop: eat less, the body saves energy, the scale stops, so she cuts even more, and it starts again.
          The way out: start from the report.
        </title>

        {ARCS.map(([a, b], i) => {
          const [x1, y1] = pt(a);
          const [xe, ye] = pt(b - TIP);
          const [x2, y2] = pt(b);
          const r = (b * Math.PI) / 180;
          const head = (Math.atan2(RY * Math.cos(r), -RX * Math.sin(r)) * 180) / Math.PI;
          const delay = 0.5 + i * STEP;
          return (
            <g key={a}>
              <path
                className="loop-arc"
                d={`M${f(x1)} ${f(y1)} A${RX} ${RY} 0 0 1 ${f(xe)} ${f(ye)}`}
                pathLength={100}
                fill="none"
                stroke={ARROW}
                strokeWidth="2"
                strokeLinecap="butt"
                style={{ transitionDelay: `${delay}s` }}
              />
              <polygon
                className="loop-head"
                points={HEAD}
                fill={ARROW}
                stroke={ARROW}
                strokeWidth="1.5"
                strokeLinejoin="round"
                transform={`translate(${f(x2)} ${f(y2)}) rotate(${f(head)})`}
                style={{ transitionDelay: `${delay + 0.42}s` }}
              />
            </g>
          );
        })}

        {NODES.map((n, i) => {
          const pain = "pain" in n;
          return (
            <g
              key={n.lines[0]}
              className="loop-node"
              style={{ transitionDelay: i === 0 ? "0.3s" : `${0.5 + (i - 1) * STEP + 0.4}s` }}
            >
              <rect x={n.x - W / 2} y={n.y - H / 2} width={W} height={H} rx="16" fill="var(--dp-white, #ffffff)" />
              <text
                x={n.x}
                y={n.y + (n.lines.length === 1 ? 6 : 6 - LINE / 2)}
                textAnchor="middle"
                className={pain ? "loop-label loop-label--pain" : "loop-label"}
                fill={pain ? "var(--dp-red, #b01030)" : "var(--dp-ink, #22090f)"}
              >
                {n.lines.map((line, k) => (
                  <tspan key={line} x={n.x} dy={k === 0 ? 0 : LINE}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}

        {/* The way out: straight down from "Scale stops", in the ad's green. */}
        <path
          className="loop-arc"
          d="M180 298 L180 325"
          pathLength={100}
          fill="none"
          stroke={GREEN}
          strokeWidth="2"
          style={{ transitionDelay: `${OUT}s` }}
        />
        <polygon
          className="loop-head"
          points={HEAD}
          fill={GREEN}
          stroke={GREEN}
          strokeWidth="1.5"
          strokeLinejoin="round"
          transform="translate(180 330) rotate(90)"
          style={{ transitionDelay: `${OUT + 0.35}s` }}
        />
        <g className="loop-node loop-node--out" style={{ transitionDelay: `${OUT + 0.35}s` }}>
          <rect x="60" y="338" width="240" height="58" rx="16" fill="#e1efe6" />
          <text x={CX} y="362" textAnchor="middle" className="loop-label">
            <tspan x={CX} className="loop-label--out" fill="var(--dp-green-ink, #156640)">
              The way out
            </tspan>
            <tspan x={CX} dy={LINE + 2} fill="var(--dp-ink, #22090f)">
              Start from the report
            </tspan>
          </text>
        </g>

        <text x={CX} y={CY - 5} textAnchor="middle" className="loop-centre" fill="var(--dp-ink, #22090f)">
          <tspan x={CX}>The diet</tspan>
          <tspan x={CX} dy="23">
            loop
          </tspan>
        </text>
      </svg>
      <figcaption className="mx-auto mt-4 max-w-[340px] text-center text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t2)]">
        Cutting more food keeps the loop going.
      </figcaption>
    </figure>
  );
}
