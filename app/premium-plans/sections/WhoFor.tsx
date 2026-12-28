import { SectionHead } from "../ui";
import { WHO } from "../copy";

export default function WhoFor() {
  return (
    <section className="pp-who px-4 md:px-6" aria-labelledby="pp-who-heading">
      <SectionHead id="pp-who-heading" label={WHO.label} title={WHO.title} />
    </section>
  );
}
