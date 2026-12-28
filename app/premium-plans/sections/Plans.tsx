import { Arrow, Price, SectionHead } from "../ui";
import { INSIDE, LAST, PLANS_HEAD } from "../copy";
import {
  BASIC,
  EXTRA_FOR_PRO,
  FACILITIES,
  LAUNCH_LINE,
  MONTHS,
  PLANS,
  PRO,
  QUESTION_LINK,
  SALE_NAME,
  perDay,
  planButton,
  planLine,
  rupees,
  saving,
  type Plan,
  type PlanRow,
} from "../plans";
import LaunchOnly from "../LaunchOnly";
import PlanLink from "../PlanLink";

const valueIn = (plan: Plan, facility: PlanRow["facility"]) => plan.rows.find((r) => r.facility === facility)?.value ?? false;
const isPlan = (row: PlanRow) => row.facility === "diet" || row.facility === "workout";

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

/** One facility the plan has: its name, how much of it, and what it means. The
 *  diet and workout plans also draw the 3 months, one bar for each new plan.
 *  On Pro their names say "new every month", and the count stands beside them. */
function Row({ row, plan }: { row: PlanRow; plan: Plan }) {
  const { label, what } = FACILITIES[row.facility];
  const bars = isPlan(row) ? (plan.id === PRO.id ? MONTHS : 1) : 0;
  const [when, count] = bars === MONTHS && row.value ? row.value.split(", ") : [];
  const name = count ? `${label}, ${when.toLowerCase()}` : label;
  const value = count ?? row.value;
  return (
    <li className="pp-fac">
      <span aria-hidden="true" className="dp-mark dp-mark--tick" />
      <div className="pp-fac__text">
        <p className="pp-fac__top">
          <span className="pp-fac__label">{name}</span>{" "}
          {value === "Included" ? null : <span className="pp-fac__value">{value}</span>}
        </p>
        {bars ? (
          <span aria-hidden="true" className="pp-months" data-bars={bars}>
            {Array.from({ length: bars }, (_, i) => (
              <i key={i} />
            ))}
          </span>
        ) : null}
        <p className="pp-fac__what">{what}</p>
      </div>
    </li>
  );
}

/** The facilities in three groups: what sets this plan apart, what both plans
 *  have, and what only the other one has. */
function Facilities({ plan }: { plan: Plan }) {
  const other = plan.id === PRO.id ? BASIC : PRO;
  const has = plan.rows.filter((r) => r.value !== false);
  const own = has.filter((r) => r.value !== valueIn(other, r.facility));
  const both = has.filter((r) => r.value === valueIn(other, r.facility));
  const missing = plan.rows.filter((r) => r.value === false);
  const id = `pp-has-${plan.id}`;
  return (
    <div className="pp-plan__has">
      <div className="pp-own" data-reveal="self">
        {missing.length ? null : (
          <p id={`${id}-own`} className="pp-group">
            What Pro adds
          </p>
        )}
        <ul className="pp-rows" aria-labelledby={missing.length ? undefined : `${id}-own`}>
          {own.map((row) => (
            <Row key={row.facility} row={row} plan={plan} />
          ))}
        </ul>
      </div>
      <div className="pp-both" data-reveal="self">
        <p id={`${id}-both`} className="pp-group">
          {INSIDE.both}
        </p>
        <ul className="pp-rows" aria-labelledby={`${id}-both`}>
          {both.map((row) => (
            <Row key={row.facility} row={row} plan={plan} />
          ))}
        </ul>
      </div>
      {missing.length ? (
        <div className="pp-missing">
          <p id={`${id}-not`} className="pp-group">
            {INSIDE.pro}
          </p>
          <ul aria-labelledby={`${id}-not`}>
            {missing.map(({ facility }) => (
              <li key={facility}>
                <span aria-hidden="true" className="dp-mark dp-mark--cross" />
                <span>
                  <span className="pp-sr">Not included: </span>
                  {FACILITIES[facility].label}{" "}
                  <span className="pp-missing__what">{FACILITIES[facility].what}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function Buy({ plan, location, note }: { plan: Plan; location: string; note?: string }) {
  return (
    <div className="pp-plan__buy">
      <PlanLink plan={plan} location={location} className={`cta-button cta-pill${plan.id === PRO.id ? "" : " pp-outline"}`}>
        {planButton(plan)}
        <Arrow />
      </PlanLink>
      {note ? <p className="pp-plan__next">{note}</p> : null}
    </div>
  );
}

function PlanCard({ plan }: { plan: Plan }) {
  const pro = plan.id === PRO.id;
  const nameId = `pp-plan-${plan.id}`;
  return (
    <article className={`decode-card pp-plan pp-plan--${plan.id}`} aria-labelledby={nameId} data-reveal="self">
      {pro ? (
        <svg className="pp-plan__edge" aria-hidden="true" focusable="false">
          <rect width="100%" height="100%" rx="11" pathLength="1" />
        </svg>
      ) : null}
      <header className="pp-plan__head">
        <h3 id={nameId} className="pp-plan__name">
          {plan.name}
        </h3>
        {pro ? <p className="pp-plan__flag">Recommended</p> : null}
        <p className="pp-plan__what">{plan.what}</p>
        <p className="pp-plan__who">{plan.forWho}</p>
      </header>

      <div className="pp-plan__money" data-reveal="self">
        <LaunchOnly>
          <p className="pp-plan__was">
            <span className="pp-sr">Regular price </span>
            <s>
              <Price amount={plan.regular} />
            </s>
            <span aria-hidden="true" className="pp-tag">
              {SALE_NAME}
            </span>
          </p>
        </LaunchOnly>
        <p className="pp-plan__now">
          <LaunchOnly>
            <span className="pp-sr">{SALE_NAME} price </span>
          </LaunchOnly>
          <Price amount={plan.launch} /> <span className="pp-plan__term">for {MONTHS} months</span>
        </p>
        <p className="pp-plan__facts">
          <LaunchOnly>
            <span className="pp-plan__save">You save {rupees(saving(plan))}</span>{" "}
          </LaunchOnly>
          <span className="pp-plan__day">About {rupees(perDay(plan))} a day</span>
        </p>
      </div>

      <Buy plan={plan} location="plans_section" note={planLine} />
      <Facilities plan={plan} />
      <Buy plan={plan} location="plans_section_foot" />
    </article>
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

/** The two packages. Pro comes first in the HTML and on a phone; on a wide
 *  screen it sits on the right. */
export default function Plans() {
  return (
    <section id="plans" className="pp-plans px-4 md:px-6" aria-labelledby="pp-plans-heading">
      <SectionHead id="pp-plans-heading" label={PLANS_HEAD.label} title={PLANS_HEAD.title} sub={PLANS_HEAD.sub} />
      <SaleTicket />
      <div className="pp-plans__grid">
        <PlanCard plan={PLANS[0]} />
        <Between />
        <PlanCard plan={PLANS[1]} />
      </div>
      <p className="pp-plans__ask">
        <a href={QUESTION_LINK}>{LAST.question}</a>
      </p>
    </section>
  );
}
