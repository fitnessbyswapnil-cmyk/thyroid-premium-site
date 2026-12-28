import type { CSSProperties } from "react";
import { SectionHead } from "../ui";
import { WHY } from "../copy";

/** One point a week on the drawn chart. */
const POINTS = [[8, 14], [46, 18], [84, 27], [122, 25], [160, 37], [198, 42], [236, 51], [274, 50], [312, 62]] as const;
const LINE = POINTS.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join("");

const order = (i: number) => ({ "--i": i }) as CSSProperties;

/** The same small chart twice: left blank on the old sheet, drawn on the plan. */
function WeekChart({ drawn = false }: { drawn?: boolean }) {
  return (
    <div className="pp-why-chart" data-reveal="self" aria-hidden="true">
      <svg viewBox="0 0 320 78" fill="none" focusable="false">
        <path className="pp-why-grid" d="M0 8.5H320M0 31.5H320M0 54.5H320" />
        <path className="pp-why-axis" d={`M0 77.5H320${POINTS.map(([x]) => `M${x} 77.5V72`).join("")}`} />
        {drawn ? (
          <>
            <path className="pp-why-line" d={LINE} pathLength={1} />
            {POINTS.map(([x, y], i) => (
              <circle key={x} className="pp-why-dot" cx={x} cy={y} r={i === POINTS.length - 1 ? 5.5 : 3} style={order(i)} />
            ))}
          </>
        ) : null}
      </svg>
    </div>
  );
}

export default function WhyPlansFail() {
  return (
    <section className="pp-why px-4 md:px-6" aria-labelledby="pp-why-heading">
      <div className="mx-auto w-full max-w-[1080px]">
        <SectionHead id="pp-why-heading" label={WHY.label} title={WHY.title} />
        <div className="compare-grid">
          <article className="pp-why-old" data-reveal="self">
            <div className="dp-list-card pp-why-sheet">
              <h3 className="dp-list-card__title">{WHY.old.title}</h3>
              <ul className="pp-why-rows">
                {WHY.old.lines.map((line, i) => (
                  <li key={line} data-reveal="self" style={order(i)}>
                    <span className="pp-why-struck" data-line={line}>{line}</span>
                  </li>
                ))}
              </ul>
              <WeekChart />
            </div>
          </article>
          <span className="compare-vs" data-reveal="self">VS</span>
          <article className="dp-list-card pp-why-now" data-good data-reveal="self">
            <h3 className="dp-list-card__title">{WHY.now.title}</h3>
            <ul className="pp-why-rows">
              {WHY.now.lines.map((line, i) => (
                <li key={line} data-reveal="self" style={order(i)}>
                  <span aria-hidden="true" className="dp-mark dp-mark--tick" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
            <WeekChart drawn />
          </article>
        </div>
      </div>
    </section>
  );
}
