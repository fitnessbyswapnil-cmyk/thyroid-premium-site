import type { ReactNode, Ref } from "react";
import { LAST } from "../copy";
import LaunchOnly from "../LaunchOnly";
import {
  DOCTOR_LINK, LAUNCH_LINE, MONTHS, PRO, QUESTION_LINK, SALE_NAME, payButton, payHref, payLine, planHref, type Plan,
} from "../plans";
import { Arrow, Price } from "../ui";
import { BigTick } from "./drawings";
import { GOAL_NEEDS, type Answers } from "./quiz";
import { NAV, PAY, REFUND, STOP } from "./words";

/** The regular price, struck, then the price now. */
export function Prices({ plan }: { plan: Plan }) {
  return (
    <>
      <LaunchOnly>
        <span className="pp-sr">{NAV.regular} </span>
        <s className="pp-q__was">
          <Price amount={plan.regular} />
        </s>{" "}
        <span className="pp-sr">{NAV.now} </span>
      </LaunchOnly>
      <span className="pp-q__price">
        <Price amount={plan.launch} />
      </span>
    </>
  );
}

export function Heading({ head, id, children }: { head: Ref<HTMLHeadingElement>; id?: string; children: ReactNode }) {
  return (
    <h1 ref={head} id={id} tabIndex={-1} className="pp-q__ask">
      {children}
    </h1>
  );
}

/** Shown in place of the next question when these plans are not for this visitor now. */
export function StopScreen({ reason, head, onFix }: { reason: "under18" | "doctor"; head: Ref<HTMLHeadingElement>; onFix: () => void }) {
  const words = STOP[reason];
  return (
    <div className="pp-q__stop">
      <Heading head={head}>{words.title}</Heading>
      <p className="pp-q__help">{words.text}</p>
      {reason === "doctor" ? (
        <a className="cta-button cta-pill pp-q__go" href={DOCTOR_LINK} target="_blank" rel="noopener">
          {STOP.doctor.chat}
        </a>
      ) : null}
      <button type="button" className="cta-button cta-pill pp-q__quiet" onClick={onFix}>
        {words.fix}
      </button>
      <p className="pp-q__small">
        <a className="pp-q__link" href="/premium-plans">
          {STOP.plans}
        </a>
      </p>
    </div>
  );
}

/** The last screen. The visitor opens the payment page with the button. */
export function PayScreen({ plan, answers, saved, head, onAgain }: {
  plan: Plan;
  answers: Answers;
  saved: boolean;
  head: Ref<HTMLHeadingElement>;
  /** Given once the answers are saved. It starts the questions from empty. */
  onAgain?: () => void;
}) {
  const first = answers.name?.trim().split(/\s+/)[0];
  const from = saved ? [answers.food, answers.place, answers.days && `${answers.days} a week`].filter(Boolean) : [];
  const needs = GOAL_NEEDS[answers.goal ?? ""];
  const missing = plan.rows.some((row) => row.facility === needs && row.value === false);
  return (
    <div className="pp-q__pay">
      <div className="pp-q__thanks">
        {saved ? <BigTick /> : null}
        <div>
          <Heading head={head}>{first ? `${PAY.thanks}, ${first}` : PAY.thanks}</Heading>
          <p className="pp-q__help">{saved ? PAY.saved : PAY.notSaved}</p>
        </div>
      </div>

      <div className="pp-q__bill">
        <LaunchOnly>
          <p className="pp-q__sale">{SALE_NAME}</p>
        </LaunchOnly>
        <h2 className="pp-q__name">{plan.name}</h2>
        <p className="pp-q__big">
          <Prices plan={plan} /> <span className="pp-q__term">for {MONTHS} months</span>
        </p>
        <LaunchOnly>
          <p className="pp-q__small">{LAUNCH_LINE}</p>
        </LaunchOnly>
        {missing ? (
          <p className="pp-q__only">
            {PAY.proOnly}{" "}
            <a className="pp-q__link pp-q__reach" href={planHref(PRO)}>
              {PAY.seePro}
            </a>
          </p>
        ) : null}
        <a className="cta-button cta-pill pp-q__go" href={payHref(plan)} rel="noopener">
          {payButton(plan)}
          <Arrow />
        </a>
        <p className="pp-q__small pp-q__mid">{payLine(plan)}</p>
      </div>

      {from.length ? (
        <div className="pp-q__from">
          <p>{PAY.from}</p>
          <ul>
            {from.map((answer) => (
              <li key={answer}>{answer}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {saved ? null : (
        <a className="cta-button cta-pill pp-q__quiet" href={QUESTION_LINK} target="_blank" rel="noopener">
          {STOP.doctor.chat}
        </a>
      )}
      <ul className="pp-q__facts">
        <li>{PAY.number}</li>
        <li>{PAY.when}</li>
        <li>
          {REFUND.text}{" "}
          <a className="pp-q__link pp-q__reach" href={REFUND.href} target="_blank" rel="noopener">
            {REFUND.link}
          </a>
        </li>
      </ul>
      {saved ? (
        <p className="pp-q__question">
          <a className="pp-q__link" href={QUESTION_LINK} target="_blank" rel="noopener">
            {LAST.question}
          </a>
        </p>
      ) : null}
      {onAgain ? (
        <button type="button" className="pp-q__link pp-q__again" onClick={onAgain}>
          {PAY.again}
        </button>
      ) : null}
    </div>
  );
}
