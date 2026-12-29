import { COST_LINE } from "./cost-line";

/** The line under a Book button, in two halves: a narrow phone puts each on
 *  its own line and leaves the dot out (premium/page.css). */
export default function CostLine() {
  const [call, coaching] = COST_LINE.split(" · ");
  return (
    <p className="cta-cost">
      <span className="cta-sub">
        <span>{call}</span> <span className="cta-sub__dot">&middot;</span> <span>{coaching}</span>
      </span>
    </p>
  );
}
