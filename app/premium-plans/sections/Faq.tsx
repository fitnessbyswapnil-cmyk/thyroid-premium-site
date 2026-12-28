import { SectionHead } from "../ui";
import { FAQ, LAST } from "../copy";
import { QUESTION_LINK } from "../plans";

/** Native <details>, so every answer opens without JavaScript. The first one
 *  starts open: it shows how the list works, and the goal keeps its note. */
export default function Faq() {
  return (
    <section className="pp-faq px-4 md:px-6" aria-labelledby="pp-faq-heading">
      <div className="mx-auto w-full max-w-[760px]">
        <SectionHead id="pp-faq-heading" label={FAQ.label} title={FAQ.title} />
        <div className="pp-faq__list" data-reveal>
          {FAQ.items.map(({ q, a, link }, i) => (
            <details key={q} className="faq-item decode-card pp-faq__item" open={i === 0}>
              <summary className="pp-faq__q">
                <span>{q}</span>
                <span aria-hidden="true" className="pp-faq__sign">
                  <svg width="14" height="14" viewBox="0 0 10 10" className="faq-chevron">
                    <polyline points="2,3.5 5,6.5 8,3.5" />
                  </svg>
                </span>
              </summary>
              <p className="pp-faq__a">
                {a}
                {link ? (
                  <>
                    {" "}
                    <a href={link.href} target="_blank" rel="noopener" className="pp-faq__link">
                      {link.text}
                    </a>
                    .
                  </>
                ) : null}
              </p>
            </details>
          ))}
        </div>
        <p className="pp-faq__foot">
          <a href={QUESTION_LINK} className="pp-faq__ask">
            {LAST.question}
          </a>
        </p>
      </div>
    </section>
  );
}
