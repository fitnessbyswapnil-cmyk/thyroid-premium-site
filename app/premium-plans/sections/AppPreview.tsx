import { SectionHead } from "../ui";
import { APP } from "../copy";

export default function AppPreview() {
  return (
    <section className="pp-app px-4 md:px-6" aria-labelledby="pp-app-heading">
      <SectionHead id="pp-app-heading" label={APP.label} title={APP.title} />
    </section>
  );
}
