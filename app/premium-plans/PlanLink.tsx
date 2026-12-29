import type { ReactNode } from "react";
import { planHref, type Plan } from "./plans";

/** A plan button. A plain link, so it opens even when JavaScript fails. */
export default function PlanLink({ plan, className, children }: { plan: Plan; className?: string; children: ReactNode }) {
  return (
    <a href={planHref(plan)} className={className} data-plan-button={plan.id} style={{ textDecoration: "none" }}>
      {children}
    </a>
  );
}
