import MoreResultsGroup from "./MoreResultsGroup";
import { visibleGroups } from "./more-results";

// "More results", directly under the results wall (CaseWall): women coached
// under Miracle Veda, thyroid first, then PCOD. The data, and the switch for
// each card, are in more-results.ts.
//
// A server component on purpose: the list is filtered here, so a woman whose
// card is off is not in the page or in its JavaScript.

export default function MoreResults() {
  const groups = visibleGroups();
  if (groups.length === 0) return null;
  return (
    <section className="wall-c more-r" aria-labelledby="more-r-heading">
      <div className="container-default">
        <header className="section-header">
          <p className="section-label">More results</p>
          <h2 id="more-r-heading" className="section-title wall-c-title">
            More women. Thyroid and PCOD.
          </h2>
          {/* Says whose clients they were, because miracleveda.com shows the
              same women. The second sentence is the qualifier that goes
              wherever a kilogram figure and a timeframe show. */}
          <p className="dp-sub">
            Coached under Miracle Veda, now part of Swapnil Umbarkar&apos;s coaching. Each card is one client&apos;s own
            outcome, not a typical result.
          </p>
        </header>
        {groups.map((group) => (
          <MoreResultsGroup key={group.id} group={group} />
        ))}
      </div>
    </section>
  );
}
