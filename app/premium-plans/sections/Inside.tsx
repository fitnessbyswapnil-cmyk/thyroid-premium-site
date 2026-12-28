import { SectionHead } from "../ui";
import { INSIDE } from "../copy";

export default function Inside() {
  return (
    <section className="pp-inside px-4 md:px-6" aria-labelledby="pp-inside-heading">
      <SectionHead id="pp-inside-heading" label={INSIDE.label} title={INSIDE.title} />
    </section>
  );
}
