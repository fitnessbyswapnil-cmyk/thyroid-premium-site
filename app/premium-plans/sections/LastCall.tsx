import { Arrow, Price, SectionHead } from "../ui";
import { LAST } from "../copy";
import LaunchOnly from "../LaunchOnly";
import PlanLink from "../PlanLink";
import { LAUNCH_LINE, MONTHS, PLANS, QUESTION_LINK, SALE_NAME, planButton, planLine } from "../plans";

const WEEKS = MONTHS * 4;
/** The top step is two wide, to hold the flag. */
const WIDE = WEEKS + 1;
const FLOOR = 22;
const top = (step: number) => 100 - FLOOR - (step * (100 - FLOOR)) / (WEEKS - 1);
const climb = Array.from({ length: WEEKS }, (_, i) => `${i ? "V" : `M0 `}${top(i)}H${i === WEEKS - 1 ? WIDE : i + 1}`).join("");

function Stairs({ lit }: { lit?: boolean }) {
  return (
    <svg className={`pp-climb__stairs${lit ? " pp-climb__stairs--lit" : ""}`} viewBox={`0 0 ${WIDE} 100`} preserveAspectRatio="none">
      <path className="pp-climb__body" d={`${climb}V100H0Z`} />
      <path className="pp-climb__edge" d={climb} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** One step for each week. A line climbs them and a flag opens at the top. */
function Climb() {
  return (
    <div aria-hidden="true" className="pp-climb" data-reveal="self">
      <Stairs />
      <Stairs lit />
      <p className="pp-climb__word">Week</p>
      <div className="pp-climb__weeks" style={{ gridTemplateColumns: `repeat(${WIDE}, minmax(0, 1fr))` }}>
        {Array.from({ length: WEEKS }, (_, i) => (
          <span key={i} style={i === WEEKS - 1 ? { gridColumn: "span 2" } : undefined}>
            {i + 1}
          </span>
        ))}
      </div>
      <div className="pp-climb__flag" style={{ left: `${((WEEKS - 0.6) / WIDE) * 100}%` }}>
        <svg viewBox="0 0 40 28" className="pp-climb__cloth">
          <path d="M0 0H40L31 14L40 28H0Z" />
        </svg>
      </div>
    </div>
  );
}

export default function LastCall() {
  return (
    <section className="pp-last px-4 md:px-6" aria-labelledby="pp-last-heading">
      <div className="mx-auto w-full max-w-[960px]">
        <SectionHead id="pp-last-heading" label={LAST.label} title={LAST.title} />
        <Climb />
        <LaunchOnly>
          <p className="pp-last__sale">
            <strong>{SALE_NAME}</strong>
            {LAUNCH_LINE.slice(SALE_NAME.length)}
          </p>
        </LaunchOnly>
        <div className="pp-last__plans" data-reveal="self">
          {PLANS.map((plan) => (
            <div key={plan.id} className={`decode-card pp-last__plan pp-last__plan--${plan.id}`}>
              <p className="pp-last__name">{plan.name}</p>
              <LaunchOnly>
                <p className="pp-last__price">
                  <span className="pp-sr">Regular price </span>
                  <s>
                    <Price amount={plan.regular} />
                  </s>{" "}
                  <span className="pp-sr">Sale price </span>
                  <span className="pp-last__now">
                    <Price amount={plan.launch} />
                  </span>
                </p>
              </LaunchOnly>
              <PlanLink
                plan={plan}
                location="last_call"
                className={`cta-button cta-pill pp-last__button${plan.id === "pro" ? "" : " pp-last__button--line"}`}
              >
                {planButton(plan)}
                <Arrow />
              </PlanLink>
            </div>
          ))}
        </div>
        <p className="pp-last__pay">{planLine}</p>
        <div className="pp-last__foot">
          <a href={QUESTION_LINK} className="pp-last__ask">
            {LAST.question}
          </a>
          <p className="pp-last__note">{LAST.note}</p>
        </div>
      </div>
    </section>
  );
}
