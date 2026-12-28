import { SectionHead } from "../ui";
import { WHY } from "../copy";

export default function WhyPlansFail() {
  return (
    <section className="pp-why px-4 md:px-6" aria-labelledby="pp-why-heading">
      <SectionHead id="pp-why-heading" label={WHY.label} title={WHY.title} />
    </section>
  );
}
