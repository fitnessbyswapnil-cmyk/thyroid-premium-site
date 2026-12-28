import { Price, SectionHead } from "../ui";
import { GOAL_NOTE, GOALS, LAST, PLANS_HEAD } from "../copy";
import {
  BASIC,
  EXTRA_FOR_PRO,
  FACILITIES,
  LAUNCH_LINE,
  MONTHS,
  PRO,
  QUESTION_LINK,
  SALE_NAME,
  perDay,
  pickButton,
  planLine,
  rupees,
  saving,
  type Plan,
  type PlanRow,
} from "../plans";
import LaunchOnly from "../LaunchOnly";
import PlanLink from "../PlanLink";

const valueIn = (plan: Plan, facility: PlanRow["facility"]) => plan.rows.find((r) => r.facility === facility)?.value ?? false;
/** Left to right. */
const SIDE_BY_SIDE = [BASIC, PRO];

/** The sale as a paper ticket: its name on the stub, its last day on the body. */
function SaleTicket() {
  const [, words, day] = LAUNCH_LINE.slice(SALE_NAME.length).match(/^ (\D+) (.+)$/) ?? [];
  return (
    <LaunchOnly>
      <p className="pp-ticket" data-reveal="self">
        <span className="pp-ticket__stub">{SALE_NAME}</span>{" "}
        <span className="pp-ticket__body">
          <span>{words}</span> <span className="pp-ticket__day">{day}</span>
        </span>
      </p>
    </LaunchOnly>
  );
}

/** The plan's button. On a card its link covers the whole card, so a tap anywhere picks the plan. */
function Pick({ plan, location }: { plan: Plan; location: string }) {
  return (
    <PlanLink plan={plan} location={location} className={`cta-button cta-pill pp-pick__button${plan.id === PRO.id ? "" : " pp-outline"}`}>
      {pickButton(plan)}
    </PlanLink>
  );
}

/** One plan in short: its goal, its price and its button. */
function PlanCard({ plan }: { plan: Plan }) {
  const pro = plan.id === PRO.id;
  const nameId = `pp-plan-${plan.id}`;
  // The figure is set large; its unit goes with the months.
  const [figure, unit] = GOALS[plan.id].split(/ (?=kg$)/);
  return (
    <article className={`decode-card pp-pick pp-pick--${plan.id}`} aria-labelledby={nameId}>
      <h3 id={nameId} className="pp-pick__name">{plan.name}</h3>
      {pro ? <p className="pp-pick__flag">Recommended</p> : null}
      <p className="pp-pick__goal">
        {PLANS_HEAD.goal} <b>{figure}</b> {unit} in {MONTHS} months
      </p>
      <div className="pp-pick__money">
        <LaunchOnly>
          <p className="pp-pick__was">
            <span className="pp-sr">Regular price </span>
            <s>
              <Price amount={plan.regular} />
            </s>
            <span className="pp-sr"> {SALE_NAME} price </span>
          </p>
        </LaunchOnly>
        <p className="pp-pick__now">
          <Price amount={plan.launch} />
        </p>
        <p className="pp-pick__facts">
          <LaunchOnly>
            <b>You save {rupees(saving(plan))}</b>{" "}
          </LaunchOnly>
          <span>About {rupees(perDay(plan))} a day</span>
        </p>
      </div>
      <p className="pp-pick__who">{plan.forWho}</p>
      <Pick plan={plan} location="plans_section" />
    </article>
  );
}

/** What one plan gives for one facility: a tick, a cross, or how much. */
function Cell({ plan, facility }: { plan: Plan; facility: PlanRow["facility"] }) {
  const value = valueIn(plan, facility);
  const mark = value === false ? "cross" : value === "Included" ? "tick" : null;
  return (
    <td className={`pp-table__${plan.id}`}>
      {mark ? (
        <>
          <span aria-hidden="true" className={`dp-mark dp-mark--${mark}`} />
          <span className="pp-sr">{value === false ? "Not included" : value}</span>
        </>
      ) : (
        String(value).split(", ")[0]
      )}
    </td>
  );
}

/** Every facility on its own row, both plans beside it. */
function Compare() {
  return (
    <table className="pp-table">
      <thead>
        <tr>
          <th scope="col">{PLANS_HEAD.compare}</th>
          {SIDE_BY_SIDE.map((plan) => (
            <th key={plan.id} scope="col" className={`pp-table__${plan.id}`}>
              {plan.name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {BASIC.rows.map(({ facility }) => (
          <tr key={facility}>
            <th scope="row">
              {FACILITIES[facility].label}
              <span className="pp-table__what">{FACILITIES[facility].what}</span>
            </th>
            {SIDE_BY_SIDE.map((plan) => (
              <Cell key={plan.id} plan={plan} facility={facility} />
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** What the higher price adds, with its amount set large. */
function Between() {
  const amount = rupees(EXTRA_FOR_PRO);
  const [before, after] = PLANS_HEAD.between.split(amount);
  return (
    <p className="pp-between">
      {before}
      <Price amount={EXTRA_FOR_PRO} />
      <span>{after}</span>
    </p>
  );
}

/** The two plans side by side at every width: a card each, one table that
 *  compares them, and both buttons again under it. */
export default function Plans() {
  return (
    <section id="plans" className="pp-plans px-4 md:px-6" aria-labelledby="pp-plans-heading">
      <SectionHead id="pp-plans-heading" label={PLANS_HEAD.label} title={PLANS_HEAD.title} sub={PLANS_HEAD.sub} />
      <SaleTicket />
      <div className="pp-plans__inner">
        <div className="pp-pair">
          {SIDE_BY_SIDE.map((plan) => (
            <PlanCard key={plan.id} plan={plan} />
          ))}
        </div>
        <p className="pp-plans__note">{GOAL_NOTE}</p>
        <Compare />
        <p className="pp-plans__app">{PLANS_HEAD.app}</p>
        <Between />
        <div className="pp-pair pp-pair--foot">
          {SIDE_BY_SIDE.map((plan) => (
            <Pick key={plan.id} plan={plan} location="plans_section_foot" />
          ))}
        </div>
        <p className="pp-plans__next">{planLine}</p>
      </div>
      <p className="pp-plans__ask">
        <a href={QUESTION_LINK}>{LAST.question}</a>
      </p>
    </section>
  );
}
