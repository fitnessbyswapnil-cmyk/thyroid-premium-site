"use client";

import type { ReactNode } from "react";
import { planHref, type Plan } from "./plans";

/** A plan button. A plain link, so it opens even when JavaScript fails; the
 *  click only adds one dataLayer event on the way out. */
export default function PlanLink({ plan, location, className, children }: {
  plan: Plan;
  location: string;
  className?: string;
  children: ReactNode;
}) {
  const track = () => {
    const w = window as unknown as { dataLayer?: unknown[] };
    (w.dataLayer ??= []).push({
      event: "premium_plan_click",
      plan: plan.id,
      value: plan.launch,
      currency: "INR",
      button_location: location,
    });
  };
  return (
    <a href={planHref(plan)} onClick={track} className={className} data-plan-button={plan.id} style={{ textDecoration: "none" }}>
      {children}
    </a>
  );
}
