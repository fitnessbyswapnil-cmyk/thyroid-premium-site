import { SectionHead } from "../ui";
import { WORK_ON } from "../copy";

export default function WorkOn() {
  return (
    <section className="pp-work-on px-4 md:px-6" aria-labelledby="pp-work-on-heading">
      <SectionHead id="pp-work-on-heading" label={WORK_ON.label} title={WORK_ON.title} />
    </section>
  );
}
