import { SectionHead } from "../ui";
import { COACH } from "../copy";

export default function Coach() {
  return (
    <section className="pp-coach px-4 md:px-6" aria-labelledby="pp-coach-heading">
      <SectionHead id="pp-coach-heading" label={COACH.label} title={COACH.title} />
    </section>
  );
}
