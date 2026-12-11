/**
 * Her Blocker Map as it prints: one column, phone first, laid out on one A4
 * sheet by the print rules in map.module.css. Every word comes from
 * lib/blocker-copy (PAGE) or from `view`, which lib/blocker-map buildMapView
 * makes from her answers and her verified report values.
 */
import Image from "next/image";
import { deskFontVariables } from "@/app/fonts/desk";
import { COACH_IMAGE, COACH_NAME } from "@/app/lib/authority";
import { PAGE } from "@/lib/blocker-copy";
import type { MapView } from "@/lib/blocker-map";
import PrintButton from "./PrintButton";
import styles from "./map.module.css";

export default function BlockerMap({ view }: { view: MapView }) {
  return (
    <main className={`${deskFontVariables} ${styles.page}`}>
      <div className={styles.col}>
        <header className={styles.coach}>
          <Image src={COACH_IMAGE} alt="" width={44} height={44} sizes="44px" className={styles.avatar} />
          <p className={styles.coachText}>
            <strong>{COACH_NAME}</strong>
            <span>{PAGE.coachRole}</span>
          </p>
        </header>

        <h1 className={styles.title}>{PAGE.heading(view.first)}</h1>
        {view.call && (
          <p className={styles.call}>
            <span className={styles.callLabel}>{PAGE.callLabel}</span>
            <mark className={styles.mark}>
              {view.call.day}, {view.call.time} {PAGE.ist}
            </mark>
          </p>
        )}
        <p className={styles.intro}>{view.intro}</p>

        {view.signs.length > 0 && (
          <section className={styles.section} aria-labelledby="signs">
            <h2 id="signs" className={styles.h2}>{PAGE.signsHeading}</h2>
            <dl className={styles.signs}>
              {view.signs.map((s) => (
                <div key={s.label} className={styles.sign}>
                  <dt>{s.label}</dt>
                  <dd>&ldquo;{s.words}&rdquo;</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        <section className={styles.section} aria-labelledby="blockers">
          <h2 id="blockers" className={styles.h2}>{PAGE.blockersHeading}</h2>
          <ol className={styles.blockers}>
            {view.named.map((b) => (
              <li key={b.id} className={styles.blocker}>
                <span className={styles.num} aria-hidden="true">{b.n}</span>
                <div>
                  <h3 className={styles.h3}>{b.name}</h3>
                  <p className={styles.line}>{b.line}</p>
                  <p className={b.basis === "check" ? styles.basisQuiet : styles.basis}>
                    {b.basis === "report" ? PAGE.fromReport : b.basis === "answers" ? PAGE.fromAnswers : PAGE.toCheck}
                    {b.flags.length > 0 && <span className={styles.flags}>{b.flags.join(", ")}</span>}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          <div className={styles.sealedBox}>
            <h3 className={styles.sealedHeading}>{PAGE.sealedHeading}</h3>
            <ul className={styles.sealed}>
              {view.sealed.map((n) => (
                <li key={n}>
                  <LockIcon />
                  {PAGE.sealedName(n)}
                </li>
              ))}
            </ul>
            <p className={styles.sealedLine}>{PAGE.sealedLine}</p>
          </div>
        </section>

        {view.report.length > 0 && (
          <section className={styles.section} aria-labelledby="report">
            <h2 id="report" className={styles.h2}>{PAGE.reportHeading}</h2>
            <ul className={styles.report}>
              {view.report.map((r, i) => (
                <li key={`${r.name}-${i}`} className={styles.reportRow}>
                  <span className={styles.marker}>{r.name}</span>
                  <span className={styles.value}>{r.value}</span>
                  <span className={styles.range}>{r.range}</span>
                  {r.status && (
                    <span className={r.status === "ok" ? styles.ok : styles.off}>
                      {r.status === "low" ? PAGE.low : r.status === "high" ? PAGE.high : PAGE.inRange}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <p className={styles.note}>{PAGE.reportNote}</p>
          </section>
        )}

        <aside className={styles.bring}>
          <PenIcon />
          <p>{PAGE.bring}</p>
        </aside>

        <PrintButton label={PAGE.download} />

        <footer className={styles.footer}>{PAGE.footer}</footer>
      </div>
    </main>
  );
}

function LockIcon() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

function PenIcon() {
  return (
    <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
      <path d="m14.5 5.5 3 3" />
    </svg>
  );
}
