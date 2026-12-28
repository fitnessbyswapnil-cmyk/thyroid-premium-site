import type { ReactNode } from "react";
import { digits } from "./plans";

/** The opening of every section: a quiet label, a loud title, one short line. */
export function SectionHead({ id, label, title, sub }: { id: string; label: string; title: ReactNode; sub?: ReactNode }) {
  return (
    <header className="section-header dp-head" data-reveal>
      <p className="section-label">{label}</p>
      <h2 id={id} className="section-title mx-auto">
        {title}
      </h2>
      {sub ? <p className="dp-sub">{sub}</p> : null}
    </header>
  );
}

export function Arrow() {
  return (
    <svg aria-hidden="true" className="cta-arrow" width="18" height="18" viewBox="0 0 10 10" fill="none">
      <path d="M1 5h7.5" />
      <polyline points="5,1 9,5 5,9" />
    </svg>
  );
}

/** Scrolls to the plans. A plain link, so it works without JavaScript. */
export function SeePlans({ children = "See the 2 plans", note }: { children?: ReactNode; note?: ReactNode }) {
  return (
    <div className="book-block">
      <a href="#plans" className="cta-button cta-pill" style={{ textDecoration: "none" }}>
        {children}
        <Arrow />
      </a>
      {note ? <p className="cta-cost"><span className="cta-sub">{note}</span></p> : null}
    </div>
  );
}

/** The button straight under a section, in the same band. */
export function ButtonRow() {
  return (
    <section className="button-row px-4 md:px-6">
      <div className="mx-auto w-full max-w-[760px]">
        <SeePlans />
      </div>
    </section>
  );
}

/** A price in the big display face. The face has no rupee sign, so the sign is
 *  set in Poppins and sized to the digits (.pp-rs in premium-plans.css). */
export function Price({ amount }: { amount: number }) {
  return (
    <span className="pp-price">
      <span className="pp-rs">₹</span>
      {digits(amount)}
    </span>
  );
}

export function MarkList({ lines, good }: { lines: readonly string[]; good: boolean }) {
  return (
    <ul className="dp-marks">
      {lines.map((line) => (
        <li key={line}>
          <span aria-hidden="true" className={`dp-mark dp-mark--${good ? "tick" : "cross"}`} />
          <span>{line}</span>
        </li>
      ))}
    </ul>
  );
}
