import { SectionHead } from "../ui";
import { PLANS_HEAD } from "../copy";

export default function Plans() {
  return (
    <section id="plans" className="pp-plans px-4 md:px-6" aria-labelledby="pp-plans-heading">
      <SectionHead id="pp-plans-heading" label={PLANS_HEAD.label} title={PLANS_HEAD.title} />
    </section>
  );
}
