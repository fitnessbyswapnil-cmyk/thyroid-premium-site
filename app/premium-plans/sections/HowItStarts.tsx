import type { ReactNode } from "react";
import { Price, SectionHead } from "../ui";
import { START } from "../copy";
import { FACILITIES, MONTHS, PRO } from "../plans";
import { QUESTIONS } from "../start/quiz";

function Tick() {
  return (
    <svg viewBox="0 0 12 12" fill="none" className="pp-start-tick">
      <path d="M2.5 6.4 5 8.8l4.6-5.3" pathLength={1} />
    </svg>
  );
}

/** One real question from the quiz. The bar has one part for each question. */
function Asking() {
  const at = QUESTIONS.findIndex((q) => q.id === "food");
  const question = QUESTIONS[at];
  const options: readonly string[] = "options" in question ? question.options : [];
  return (
    <div className="pp-ask">
      <div className="pp-ask__bar">
        <span className="pp-ask__fill" style={{ width: `${((at + 1) / QUESTIONS.length) * 100}%` }} />
      </div>
      <p className="pp-ask__q">{question.ask}</p>
      {options.map((option, i) => (
        <p key={option} className="pp-ask__o" data-picked={i === 1}>
          <span>{option}</span>
          {i === 1 ? (
            <span className="pp-ask__on">
              {option}
              <Tick />
            </span>
          ) : null}
        </p>
      ))}
    </div>
  );
}

/** A receipt: the tick draws, then the plan and its price. */
function Paying() {
  return (
    <div className="pp-slip">
      <span className="pp-slip__done">
        <Tick />
      </span>
      <p className="pp-slip__name">{PRO.name}</p>
      <p className="pp-slip__sum">
        <Price amount={PRO.launch} />
      </p>
      <p className="pp-slip__term">{MONTHS} months</p>
    </div>
  );
}

/** A phone: the parts of the plan arrive one by one. */
function Receiving() {
  return (
    <div className="pp-phone">
      <span className="pp-phone__cam" />
      <p className="pp-phone__name">{PRO.name}</p>
      {[FACILITIES.diet, FACILITIES.workout, FACILITIES.grocery].map(({ label }) => (
        <p key={label} className="pp-phone__row">
          <span>{label}</span>
          <Tick />
        </p>
      ))}
    </div>
  );
}

/** Keeps a number and the word after it on one line. */
const joined = (text: string) => text.replace(/(\d) /g, "$1\u00a0");

const PICTURES: readonly ReactNode[] = [<Asking key="ask" />, <Paying key="pay" />, <Receiving key="get" />];

export default function HowItStarts() {
  return (
    <section className="pp-start px-4 md:px-6" aria-labelledby="pp-start-heading">
      <div className="mx-auto w-full max-w-[1080px]">
        <SectionHead id="pp-start-heading" label={START.label} title={START.title} />
        <ol className="pp-start-list">
          {START.steps.map((step, i) => (
            <li key={step.h} className="pp-start-step" data-reveal="self">
              {i < START.steps.length - 1 ? <span aria-hidden="true" className="pp-start-rail" /> : null}
              <span aria-hidden="true" className="pp-start-num">
                {i + 1}
              </span>
              <div className="pp-start-words">
                <h3 className="pp-start-h">{step.h}</h3>
                <p className="pp-start-p">{joined(step.p)}</p>
              </div>
              <div aria-hidden="true" className="pp-start-pic">
                {PICTURES[i]}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
