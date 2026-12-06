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
 * Premium look (6-Dec-2026, phase 2): the four steps are white pills in the
 * page's one card style (hairline border, soft low shadow) sitting on ONE
 * thin ring in muted ink, with a small arrowhead in each gap. "Scale stops"
 * is the pain step, in the ads' red; the way out is a green pill. Colours
 * read the --dp-* tokens (app/decode/premium/base.css) with their values as
 * fallbacks; type and motion live in app/decode/premium/loop.css.
 *
 * Plain SVG, no client JavaScript. When RevealOnScroll lifts `.reveal-wait`
 * the pills settle in, then a small red dot runs the loop once, drawing the
 * ring behind it (the dot turns, the ring's stroke-dashoffset runs on the
 * same clock), and comes to rest under "Eat less", where the loop begins
 * again. Then the way out draws in. A visitor with reduced motion, or one who
 * lands with it already on screen, simply sees the finished loop.
 */

const CX = 180;
const CY = 158;
const R = 114;

const f = (n: number) => Math.round(n * 10) / 10;
const pt = (deg: number) => {
  const r = (deg * Math.PI) / 180;
  return [f(CX + R * Math.cos(r)), f(CY + R * Math.sin(r))] as const;
};

/** The pills sit on the ring's four points (0 = right, 90 = down). */
const NODES = [
  { x: CX, y: CY - R, w: 128, lines: ["Eat less"] },
  { x: CX + R, y: CY, w: 116, lines: ["Body saves", "energy"] },
  { x: CX, y: CY + R, w: 128, lines: ["Scale stops"], pain: true },
  { x: CX - R, y: CY, w: 116, lines: ["Cut even", "more"] },
] as const;
const H1 = 48; // a one-line pill
const H2 = 62; // a two-line pill
const LINE = 19; // between the two lines of a label

/** One arrowhead in the middle of each visible stretch of ring (the pills
 *  hide the rest), pointing clockwise. Worked out from the pill sizes above:
 *  each gap runs from about 16 to 59 degrees past a pill's centre. */
const HEADS = [-37.5, 37.5, 142.5, 217.5];
const HEAD = "4,0 -4,-4.2 -4,4.2";

/** The lap: the dot and the ring's draw share this delay, length and curve
 *  (loop.css), so the ring appears exactly behind the dot. */
const LAP_AT = 0.3;
const LAP = 2.4;
/** When the dot passes each arrowhead, as fractions of the lap on that
 *  curve (a mild ease-in-out, cubic-bezier(0.4, 0.12, 0.6, 0.88), solved
 *  for each arrowhead's angle). */
const HEAD_AT = [0.23, 0.4, 0.6, 0.77].map((p) => LAP_AT + p * LAP);
/** The way out starts as the dot slips back under "Eat less" (84% in). */
const OUT = LAP_AT + LAP * 0.84;

const INK = "var(--dp-ink, #22090f)";
const MUTED = "var(--dp-muted, #5b4e48)";
const RED = "var(--dp-red, #b01030)";
const GREEN = "var(--dp-green, #1b7f52)";
const GREEN_INK = "var(--dp-green-ink, #156640)";

/** The ring as one path from the top, clockwise, so the draw follows the dot. */
const RING = `M${CX} ${CY - R} A${R} ${R} 0 1 1 ${CX} ${CY + R} A${R} ${R} 0 1 1 ${CX} ${CY - R}`;

const OUT_Y = 336; // top of the way-out pill
const OUT_W = 248;
const OUT_H = 60;

export default function StuckLoop() {
  return (
    <figure className="stuck-loop mx-auto mt-10 w-full max-w-[420px]" data-reveal="self">
      <svg
        viewBox="0 0 360 404"
        role="img"
        aria-labelledby="stuck-loop-title"
        className="block h-auto w-full overflow-visible"
      >
        <title id="stuck-loop-title">
          The diet loop: eat less, the body saves energy, the scale stops, so she cuts even more, and it starts again.
          The way out: start from the report.
        </title>

        <defs>
          {/* The card shadow (--dp-card-shadow), redrawn for SVG: a 1px
              contact shadow and a soft, low one. */}
          <filter
            id="stuck-loop-lift"
            x="-25%"
            y="-40%"
            width="150%"
            height="200%"
            colorInterpolationFilters="sRGB"
          >
            <feDropShadow dx="0" dy="1" stdDeviation="1" floodColor="#22090f" floodOpacity="0.05" />
            <feDropShadow dx="0" dy="7" stdDeviation="7" floodColor="#22090f" floodOpacity="0.08" />
          </filter>
        </defs>

        {/* The ring, thin and continuous; the pills sit on top of it. */}
        <path
          className="loop-arc loop-ring"
          d={RING}
          pathLength={100}
          fill="none"
          stroke={MUTED}
          strokeWidth="1.5"
          style={{ transitionDelay: `${LAP_AT}s` }}
        />

        {HEADS.map((deg, i) => {
          const [x, y] = pt(deg);
          return (
            <polygon
              key={deg}
              className="loop-head"
              points={HEAD}
              fill={MUTED}
              stroke={MUTED}
              strokeWidth="1"
              strokeLinejoin="round"
              transform={`translate(${x} ${y}) rotate(${deg + 90})`}
              style={{ transitionDelay: `${f(HEAD_AT[i] * 100) / 100}s` }}
            />
          );
        })}

        {/* The dot: drawn at the top and turned about the ring's centre.
            A full turn ends where it began, under "Eat less". */}
        <g className="loop-dot" style={{ transformOrigin: `${CX}px ${CY}px`, transitionDelay: `${LAP_AT}s` }}>
          <circle cx={CX} cy={CY - R} r="4.5" fill={RED} />
        </g>

        {NODES.map((n, i) => {
          const pain = "pain" in n;
          const h = n.lines.length === 1 ? H1 : H2;
          return (
            <g key={n.lines[0]} className="loop-node" style={{ transitionDelay: `${0.06 * i}s` }}>
              <rect
                x={n.x - n.w / 2}
                y={n.y - h / 2}
                width={n.w}
                height={h}
                rx={h / 2}
                fill="var(--dp-white, #ffffff)"
                stroke={pain ? "rgba(176, 16, 48, 0.18)" : "rgba(34, 9, 15, 0.07)"}
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                filter="url(#stuck-loop-lift)"
              />
              <text
                x={n.x}
                y={n.y + (n.lines.length === 1 ? 6 : 6 - LINE / 2)}
                textAnchor="middle"
                className={pain ? "loop-label loop-label--pain" : "loop-label"}
                fill={pain ? RED : INK}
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

        <text
          x={CX}
          y={CY - 5}
          textAnchor="middle"
          className="loop-centre loop-node"
          fill={INK}
          style={{ transitionDelay: "0.2s" }}
        >
          <tspan x={CX}>The diet</tspan>
          <tspan x={CX} dy="24">
            loop
          </tspan>
        </text>

        {/* The way out: straight down from "Scale stops", in the ads' green. */}
        <path
          className="loop-arc loop-exit"
          d={`M${CX} ${CY + R + H1 / 2 + 6} L${CX} ${OUT_Y - 12}`}
          pathLength={100}
          fill="none"
          stroke={GREEN}
          strokeWidth="1.5"
          style={{ transitionDelay: `${f(OUT * 100) / 100}s` }}
        />
        <polygon
          className="loop-head"
          points={HEAD}
          fill={GREEN}
          stroke={GREEN}
          strokeWidth="1"
          strokeLinejoin="round"
          transform={`translate(${CX} ${OUT_Y - 10}) rotate(90)`}
          style={{ transitionDelay: `${f((OUT + 0.25) * 100) / 100}s` }}
        />
        <g className="loop-node loop-node--out" style={{ transitionDelay: `${f((OUT + 0.3) * 100) / 100}s` }}>
          <rect
            x={CX - OUT_W / 2}
            y={OUT_Y}
            width={OUT_W}
            height={OUT_H}
            rx={OUT_H / 2}
            fill="#e8f3ec"
            stroke="rgba(27, 127, 82, 0.3)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
            filter="url(#stuck-loop-lift)"
          />
          <text x={CX} y={OUT_Y + 25} textAnchor="middle" className="loop-label">
            <tspan x={CX} className="loop-label--out" fill={GREEN_INK}>
              The way out
            </tspan>
            <tspan x={CX} dy={LINE + 1} className="loop-label--report" fill={INK}>
              Start from the report
            </tspan>
          </text>
        </g>
      </svg>
      <figcaption className="mx-auto mt-4 max-w-[340px] text-center text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t2)]">
        Cutting more food keeps the loop going.
      </figcaption>
    </figure>
  );
}
