/**
 * THE THYROID DIET LOOP. One picture for "I have tried five things already":
 * eat less, T3 (the active thyroid hormone) drops, the burn slows and the
 * scale stops, so she cuts even more, and it starts again. Then the light
 * leaves the loop for the way out, so the picture ends on the fix.
 *
 * Written about what can happen on a diet, never about the reader's condition
 * (Meta's personal-attributes rule, see app/decode/page.tsx).
 *
 * Plain SVG, no client JavaScript. The markup and the base CSS are the
 * FINISHED picture, which is what a visitor with reduced motion or without
 * JavaScript sees. RevealOnScroll adds `.reveal-wait` to the small cue at the
 * top of the figure, which puts everything back to its start, and lifts it
 * when the cue scrolls into view; then each part moves to its finished state
 * once, on its own delay (inline here, movement in premium/loop.css):
 *   0.0 s  the steps arrive one after another
 *   0.7 s  a bright dot goes round, step by step, drawing the ring behind it;
 *          each step lights up as the dot reaches it, and T3 dips
 *   3.7 s  a second, quicker lap round the same ring
 *   5.0 s  the dot leaves at the bottom and runs into the way out, which
 *          lights up and stays lit while the ring dims
 *   5.8 s  still
 * A transition only runs one way, so a light that comes and goes is two
 * nested parts: the outer one fades in, the inner one fades out later.
 *
 * Everything that turns or scales is drawn around 0,0 inside a translated
 * group, so its transform origin is 0 0 in every browser.
 */

const CX = 180;
const CY = 162;
const R = 118;

const f = (n: number) => Math.round(n * 100) / 100;
/** A point on the ring, measured from its centre (0 = right, 90 = down). */
const pt = (deg: number) => {
  const r = (deg * Math.PI) / 180;
  return [f(R * Math.cos(r)), f(R * Math.sin(r))] as const;
};
/** Inline timing: when a part starts and how long it takes, in seconds. */
const at = (delay: number, length: number) => ({
  transitionDelay: `${f(delay)}s`,
  transitionDuration: `${f(length)}s`,
});

/** First lap: one leg per quarter turn, with a beat inside each step. The
 *  beat at T3 is longer, for the dip. */
const LEG = 0.5;
const LEGS = [0.9, 1.7, 2.4, 3.05];
/** The dot slips under the next step this long after its leg starts. */
const REACH = 0.3;
/** Second lap: a full turn and on to the bottom, one and a half turns. */
const RUN_AT = 3.7;
const RUN = 1.35;
/** When the run passes each quarter turn, as fractions of its length on its
 *  curve in loop.css, cubic-bezier(0.35, 0.15, 0.65, 0.85). */
const RUN_PASS = [0.224, 0.37, 0.5, 0.63, 0.776].map((p) => RUN_AT + p * RUN);
/** The dot leaves the ring, and the way out lights as it gets there. */
const EXIT_AT = RUN_AT + RUN;
const EXIT = 0.6;
const LIT_AT = EXIT_AT + 0.36;

/** The four steps, clockwise from the top. `lit` lists when the dot is
 *  inside: [from, until]. */
const STEPS = [
  {
    x: CX,
    y: CY - R,
    w: 116,
    h: 48,
    lines: ["Eat less"],
    lit: [
      [0.7, LEGS[0] + 0.1],
      [LEGS[3] + REACH, RUN_AT + 0.1],
      [RUN_PASS[3] - 0.06, RUN_PASS[3] + 0.08],
    ],
  },
  {
    x: CX + R,
    y: CY,
    w: 124,
    h: 62,
    lines: ["T3 drops", "active hormone"],
    lit: [
      [LEGS[0] + REACH, LEGS[1] + 0.1],
      [RUN_PASS[0] - 0.06, RUN_PASS[0] + 0.08],
      [RUN_PASS[4] - 0.06, RUN_PASS[4] + 0.08],
    ],
  },
  {
    x: CX,
    y: CY + R,
    w: 128,
    h: 62,
    lines: ["Burn slows,", "scale stops"],
    lit: [
      [LEGS[1] + REACH, LEGS[2] + 0.1],
      [RUN_PASS[1] - 0.06, RUN_PASS[1] + 0.08],
      [EXIT_AT - 0.18, EXIT_AT + 0.1],
    ],
  },
  {
    x: CX - R,
    y: CY,
    w: 108,
    h: 62,
    lines: ["Cut even", "more"],
    lit: [
      [LEGS[2] + REACH, LEGS[3] + 0.1],
      [RUN_PASS[2] - 0.06, RUN_PASS[2] + 0.08],
    ],
  },
];
const T3 = 1; // its place in STEPS
const LINE = 19; // between the two lines of a label
const DIP_AT = LEGS[0] + REACH + 0.14;

/** One arrowhead in the middle of each visible stretch of ring (the pills
 *  hide the rest), pointing clockwise, in the order the dot meets them. */
const HEADS = [-37, 37, 143, 217];
const HEAD = "4,0 -4,-4.2 -4,4.2";

/** The ring as four quarter turns from the top, clockwise. The joins are
 *  under the pills. */
const QUARTERS = [-90, 0, 90, 180].map((deg) => {
  const [x1, y1] = pt(deg);
  const [x2, y2] = pt(deg + 90);
  return `M${x1} ${y1} A${R} ${R} 0 0 1 ${x2} ${y2}`;
});

const INK = "var(--dp-ink, #22090f)";
const MUTED = "var(--dp-muted, #5b4e48)";

const EXIT_TOP = CY + R + 31 + 5; // just under the bottom step
const OUT_Y = 356; // top of the way-out pill
const OUT_W = 256;
const OUT_H = 62;

export default function StuckLoop() {
  return (
    <figure className="stuck-loop relative mx-auto mt-10 w-full max-w-[420px]">
      {/* The cue: the story starts when this point, part way down the
          drawing, scrolls into view, so she is there for the first step. */}
      <span className="loop-cue" data-reveal="self" aria-hidden="true" />
      <svg
        viewBox="0 0 360 422"
        role="img"
        aria-labelledby="stuck-loop-title"
        className="block h-auto w-full overflow-visible"
      >
        <title id="stuck-loop-title">
          The thyroid diet loop: eating too little can lower T3, the active thyroid hormone. The body then burns less and
          the scale stops, so food is cut even more, and it starts again. The way out: start from your thyroid report.
        </title>

        <g transform={`translate(${CX} ${CY})`}>
          <circle className="loop-track" r={R} fill="none" stroke={MUTED} strokeWidth="1.5" />

          <g className="loop-lap" style={at(EXIT_AT, 0.6)}>
            {QUARTERS.map((d, i) => (
              <path
                key={d}
                className="loop-arc loop-ring"
                d={d}
                pathLength={100}
                fill="none"
                stroke={MUTED}
                strokeWidth="1.5"
                style={at(LEGS[i], LEG)}
              />
            ))}
            {HEADS.map((deg, i) => {
              const [x, y] = pt(deg);
              return (
                <polygon
                  key={deg}
                  className="loop-head loop-on"
                  points={HEAD}
                  fill={MUTED}
                  stroke={MUTED}
                  strokeWidth="1"
                  strokeLinejoin="round"
                  transform={`translate(${x} ${y}) rotate(${deg + 90})`}
                  style={at(LEGS[i] + 0.23, 0.12)}
                />
              );
            })}
          </g>
        </g>

        {/* The way out: straight down from the bottom step. */}
        <path
          className="loop-arc loop-exit"
          d={`M${CX} ${EXIT_TOP} V${OUT_Y - 12}`}
          pathLength={100}
          fill="none"
          stroke={MUTED}
          strokeWidth="1.5"
          style={at(EXIT_AT + 0.23, 0.12)}
        />
        <polygon
          className="loop-head loop-on"
          points={HEAD}
          fill={MUTED}
          stroke={MUTED}
          strokeWidth="1"
          strokeLinejoin="round"
          transform={`translate(${CX} ${OUT_Y - 9}) rotate(90)`}
          style={at(EXIT_AT + 0.36, 0.2)}
        />

        {/* The dot, drawn at the top of the ring. Inside out: four quarter
            turns, the quick run, then the drop into the way out, where it
            rests out of sight behind the pill. */}
        <g transform={`translate(${CX} ${CY})`}>
          <g className="loop-drop" style={at(EXIT_AT, EXIT)}>
            <g className="loop-run" style={at(RUN_AT, RUN)}>
              {LEGS.reduce(
                (inner, start) => (
                  <g className="loop-leg" style={at(start, LEG)}>
                    {inner}
                  </g>
                ),
                <g className="loop-on" style={at(0.7, 0.15)}>
                  <circle className="loop-dot" cy={-R} r="6.5" strokeWidth="2" />
                </g>,
              )}
            </g>
          </g>
        </g>

        {STEPS.map((s, i) => {
          const pill = { x: -s.w / 2, y: -s.h / 2, width: s.w, height: s.h, rx: s.h / 2 };
          const label = (
            <>
              <rect className="loop-pill" {...pill} />
              {s.lit.map(([from, until]) => (
                <g key={from} className="loop-on" style={at(from, 0.12)}>
                  <rect className="loop-lit loop-off" {...pill} style={at(until, 0.4)} />
                </g>
              ))}
              <text textAnchor="middle" y={s.lines.length === 1 ? 6 : 6 - LINE / 2} className="loop-label" fill={INK}>
                <tspan x={i === T3 ? -8 : 0}>{s.lines[0]}</tspan>
                {s.lines[1] && (
                  <tspan x="0" dy={LINE} className={i === T3 ? "loop-label--small" : undefined}>
                    {s.lines[1]}
                  </tspan>
                )}
              </text>
            </>
          );
          return (
            <g key={s.lines[0]} transform={`translate(${s.x} ${s.y})`}>
              <g className="loop-node" style={at(0.15 * i, 0.45)}>
                {i === T3 ? (
                  /* T3 goes down, waits a moment and comes back. */
                  <g className="loop-dip" style={at(DIP_AT, 0.28)}>
                    <g className="loop-rise" style={at(DIP_AT + 0.6, 0.5)}>
                      {label}
                      <g transform="translate(36 -9)">
                        <path
                          className="loop-down"
                          d="M0 -6 V6 M-4.5 1.5 L0 6 L4.5 1.5"
                          fill="none"
                          stroke={INK}
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          style={at(DIP_AT, 0.35)}
                        />
                      </g>
                    </g>
                  </g>
                ) : (
                  label
                )}
              </g>
            </g>
          );
        })}

        <text y={CY - 16} textAnchor="middle" className="loop-centre" fill={INK}>
          <tspan x={CX}>The</tspan>
          <tspan x={CX} dy="22">
            thyroid
          </tspan>
          <tspan x={CX} dy="22">
            diet loop
          </tspan>
        </text>

        <g transform={`translate(${CX} ${OUT_Y + OUT_H / 2})`}>
          <g className="loop-node" style={at(0.6, 0.45)}>
            <rect className="loop-pill" x={-OUT_W / 2} y={-OUT_H / 2} width={OUT_W} height={OUT_H} rx={OUT_H / 2} />
            <g className="loop-on" style={at(LIT_AT, 0.35)}>
              <rect className="loop-out" x={-OUT_W / 2} y={-OUT_H / 2} width={OUT_W} height={OUT_H} rx={OUT_H / 2} />
            </g>
            <text textAnchor="middle" y="-6" className="loop-label loop-label--out" fill={INK} style={at(LIT_AT, 0.35)}>
              <tspan x="0" className="loop-label--small">
                The way out
              </tspan>
              <tspan x="0" dy={LINE + 1} className="loop-label--report">
                Start from your thyroid report
              </tspan>
            </text>
          </g>
        </g>
      </svg>
      <figcaption className="mx-auto mt-4 max-w-[340px] text-center text-[length:var(--fs-sm)] leading-[var(--lh-body)] text-[var(--t2)]">
        Eating too little can lower T3, the thyroid hormone that sets how much you burn.
      </figcaption>
    </figure>
  );
}
