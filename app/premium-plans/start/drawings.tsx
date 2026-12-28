import type { CSSProperties } from "react";

/** The small drawings beside the answers. All are hidden from screen readers. */

const vars = (v: Record<string, string | number>) => v as CSSProperties;
const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

/** The mark at the end of an answer row. Its tick is drawn when the row is chosen. */
export function Mark({ square = false }: { square?: boolean }) {
  return (
    <svg className="pp-q__mark" viewBox="0 0 24 24" width="24" height="24" fill="none" aria-hidden="true">
      {square ? <rect x="1" y="1" width="22" height="22" rx="6" /> : <circle cx="12" cy="12" r="11" />}
      <path d="M7 12.4l3.4 3.4L17 8.7" pathLength="1" />
    </svg>
  );
}

const WEEKS: Record<number, readonly number[]> = { 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 3, 4] };

/** One week as seven bars; the training days stand tall. */
export function Week({ days }: { days: number }) {
  const on = WEEKS[days] ?? [];
  return (
    <span className="pp-q__week" aria-hidden="true">
      {Array.from({ length: 7 }, (_, i) => (
        <span key={i} data-on={on.includes(i)} />
      ))}
    </span>
  );
}

const DIAL = { from: 30, to: 250, step: 1.5, r: 270, cx: 160, cy: 286 };
const at = (kg: number, r: number) => {
  const t = ((kg - DIAL.from) * DIAL.step * Math.PI) / 180;
  return [DIAL.cx + r * Math.sin(t), DIAL.cy - r * Math.cos(t)].map((n) => n.toFixed(1)).join(" ");
};
const KILOS = Array.from({ length: DIAL.to - DIAL.from + 1 }, (_, i) => DIAL.from + i);
const ticks = (list: number[], length: number) => list.map((kg) => `M${at(kg, DIAL.r)}L${at(kg, DIAL.r - length)}`).join("");
const SMALL = ticks(KILOS.filter((kg) => kg % 5), 10);
const MIDDLE = ticks(KILOS.filter((kg) => kg % 10 === 5), 15);
const TENS = KILOS.filter((kg) => kg % 10 === 0);
const LARGE = ticks(TENS, 22);

/** The window of a weighing scale: the ring turns until the weight stands under the needle. */
export function Dial({ kg }: { kg?: number }) {
  const shown = clamp(kg ?? 70, DIAL.from, DIAL.to);
  return (
    <svg className="pp-q__dial" viewBox="0 0 320 100" data-on={kg !== undefined} aria-hidden="true">
      <g className="pp-q__ring" style={vars({ "--turn": `${-(shown - DIAL.from) * DIAL.step}deg` })}>
        <path d={SMALL} />
        <path d={MIDDLE} />
        <path className="pp-q__tens" d={LARGE} />
        {TENS.map((n) => (
          <text key={n} transform={`translate(${at(n, DIAL.r - 47)}) rotate(${(n - DIAL.from) * DIAL.step})`}>
            {n}
          </text>
        ))}
      </g>
      <path className="pp-q__needle" d="M160 5V43" />
    </svg>
  );
}

const TALLEST = 220;
const y = (cm: number) => 244 - (cm / TALLEST) * 232;
const FEET = [4, 5, 6, 7].map((f) => ({ cm: f * 30.48, text: `${f} ft` }));
const CENTIMETRES = [120, 140, 160, 180, 200, 220].map((cm) => ({ cm, text: String(cm) }));
const RULE = Array.from({ length: 21 }, (_, i) => 120 + i * 5);

/** A person beside a wall ruler. The person grows to the height typed. */
export function Ruler({ cm, metric }: { cm?: number; metric: boolean }) {
  const shown = clamp(cm ?? 165, 60, 230);
  return (
    <svg className="pp-q__ruler" viewBox="0 0 150 250" data-on={cm !== undefined} aria-hidden="true">
      <path className="pp-q__rule" d={`M112 ${y(220)}V244${RULE.map((v) => `M112 ${y(v).toFixed(1)}h5`).join("")}`} />
      {(metric ? CENTIMETRES : FEET).map(({ cm: v, text }) => (
        <g key={text}>
          <path className="pp-q__rule" d={`M112 ${y(v).toFixed(1)}h10`} />
          <text x="126" y={(y(v) + 4).toFixed(1)}>{text}</text>
        </g>
      ))}
      <g className="pp-q__person" style={vars({ "--tall": shown / TALLEST })}>
        <ellipse cx="52" cy="27" rx="12" ry="15" />
        <path d="M46 40h12v7c0 3 3 5 7 6 10 2 15 7 16 17l3 38c1 9 1 17 0 25-1 5-7 5-8 0l-6-41-2-7c-1 9-1 17 1 26 3 13 3 26 1 40l-4 86c0 4-1 7-6 7s-6-2-6-6l-2-83-2 83c0 4-1 6-6 6s-6-3-6-7l-4-86c-2-14-2-27 1-40 2-9 2-17 1-26l-2 7-6 41c-1 5-7 5-8 0-1-8-1-16 0-25l3-38c1-10 6-15 16-17 4-1 7-3 7-6z" />
      </g>
      <path className="pp-q__ground" d="M4 244.5h108" />
      <path className="pp-q__level" d="M18 0h94" style={vars({ "--level": `${y(shown).toFixed(1)}px` })} />
    </svg>
  );
}

/** A tick that draws itself, for the saved answers. */
export function BigTick() {
  return (
    <svg className="pp-q__done" viewBox="0 0 64 64" width="64" height="64" fill="none" aria-hidden="true">
      <circle cx="32" cy="32" r="30" pathLength="1" />
      <path d="M20 33.2l8.4 8.4L45 24.4" pathLength="1" />
    </svg>
  );
}
