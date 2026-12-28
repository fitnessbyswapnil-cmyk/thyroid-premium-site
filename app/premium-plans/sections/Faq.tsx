import { SectionHead } from "../ui";
import { FAQ } from "../copy";

export default function Faq() {
  return (
    <section className="pp-faq px-4 md:px-6" aria-labelledby="pp-faq-heading">
      <SectionHead id="pp-faq-heading" label={FAQ.label} title={FAQ.title} />
    </section>
  );
}
