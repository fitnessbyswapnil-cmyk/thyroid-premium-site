import { SectionHead } from "../ui";
import { WALL } from "../copy";

export default function ResultsWall() {
  return (
    <section className="pp-results px-4 md:px-6" aria-labelledby="pp-results-heading">
      <SectionHead id="pp-results-heading" label={WALL.label} title={WALL.title} />
    </section>
  );
}
