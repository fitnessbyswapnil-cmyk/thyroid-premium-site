import type { CSSProperties } from "react";
import { MarkList, SectionHead } from "../ui";
import { WHO } from "../copy";

/** A week with three days filled and two more ringed: 3 to 5 days. The number
 *  is the order in which the day lights. */
const WEEK: { d: string; lit?: "full" | "ring"; i?: number }[] = [
  { d: "M", lit: "full", i: 0 },
  { d: "T", lit: "ring", i: 3 },
  { d: "W", lit: "full", i: 1 },
  { d: "T" },
  { d: "F", lit: "full", i: 2 },
  { d: "S", lit: "ring", i: 4 },
  { d: "S" },
];

function Week() {
  return (
    <div className="pp-who-week" data-reveal="self" aria-hidden="true">
      {WEEK.map(({ d, lit, i = 0 }, n) => (
        <span key={n} className="pp-who-day" data-lit={lit} style={{ "--i": i } as CSSProperties}>
          <span className="pp-who-disc">
            {lit ? (
              <span className="pp-who-on">
                <svg viewBox="0 0 12 12" fill="none" focusable="false">
                  <path d="M2.4 6.4l2.4 2.4L9.6 3.4" pathLength={1} />
                </svg>
              </span>
            ) : null}
          </span>
          {d}
        </span>
      ))}
    </div>
  );
}

export default function WhoFor() {
  return (
    <section className="pp-who px-4 md:px-6" aria-labelledby="pp-who-heading">
      <div className="pp-who-wrap">
        <SectionHead id="pp-who-heading" label={WHO.label} title={WHO.title} />
        <article className="dp-list-card pp-who-yes" data-good data-reveal="self">
          <div>
            <h3 className="dp-list-card__title">{WHO.yes.title}</h3>
            <MarkList lines={WHO.yes.lines} good />
          </div>
          <div className="pp-who-side">
            <Week />
            <p className="pp-who-cap">3 days, up to 5</p>
          </div>
        </article>
        <article className="dp-list-card pp-who-no" data-reveal="self">
          <h3 className="dp-list-card__title">{WHO.no.title}</h3>
          <MarkList lines={WHO.no.lines} good={false} />
        </article>
        <p className="pp-who-doctor">{WHO.doctor}</p>
      </div>
    </section>
  );
}
