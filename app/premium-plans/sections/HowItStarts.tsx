import { SectionHead } from "../ui";
import { START } from "../copy";

export default function HowItStarts() {
  return (
    <section className="pp-start px-4 md:px-6" aria-labelledby="pp-start-heading">
      <SectionHead id="pp-start-heading" label={START.label} title={START.title} />
    </section>
  );
}
