import { SectionHead } from "../ui";
import { LAST } from "../copy";

export default function LastCall() {
  return (
    <section className="pp-last px-4 md:px-6" aria-labelledby="pp-last-heading">
      <SectionHead id="pp-last-heading" label={LAST.label} title={LAST.title} />
    </section>
  );
}
