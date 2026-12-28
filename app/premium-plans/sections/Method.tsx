import { METHOD } from "../copy";
import { SectionHead } from "../ui";

/** The method named in the headline, one card per letter. */
export default function Method() {
  return (
    <section className="pp-method px-4 md:px-6" aria-labelledby="pp-method-heading">
      <div className="mx-auto w-full max-w-[1200px]">
        <SectionHead id="pp-method-heading" label={METHOD.label} title={METHOD.title} />
        <ol className="pp-method__steps">
          {METHOD.steps.map((step) => (
            <li key={step.letter} className="pp-method__step">
              <span aria-hidden="true" className="pp-method__letter">
                {step.letter}
              </span>
              <div>
                <h3 className="pp-method__h">{step.h}</h3>
                <p className="pp-method__p">{step.p}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
