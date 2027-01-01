import { NO_REPORT_LINE, TABLET_LINE, type HerQuestion } from "../../lib/her-question";
import "./premium/answer-block.css";

/**
 * Under her signs on the score screen: her question, what he can tell her now,
 * and what he cannot tell her yet. The words are in lib/her-question.ts, the
 * look is in premium/answer-block.css. Clarity masks all of it.
 */
export default function AnswerBlock({ question, tablet, noReport }: { question: HerQuestion; tablet: boolean; noReport: boolean }) {
  return (
    <section className="ab" aria-labelledby="ab-ask" data-clarity-mask="true">
      <p className="ab-you">You asked</p>
      <h3 id="ab-ask" className="ab-ask">{question.ask}</h3>
      <div className="ab-part ab-now">
        <h4 className="ab-label">What I can tell you now</h4>
        <p>{question.now}</p>
        {tablet && <p>{TABLET_LINE}</p>}
        {question.care && <p className="ab-care">{question.care}</p>}
      </div>
      <div className="ab-part ab-open">
        <h4 className="ab-label">What I cannot tell you yet</h4>
        <p>{question.notYet}</p>
        {noReport && <p>{NO_REPORT_LINE}</p>}
      </div>
    </section>
  );
}
