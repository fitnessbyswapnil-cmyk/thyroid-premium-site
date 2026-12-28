import { GOAL_KG, GOAL_NOTE, HERO } from "../copy";
import { SeePlans } from "../ui";

export default function Hero() {
  return (
    <section className="decode-hero pp-hero" id="top">
      <div className="pp-hero__inner">
        <p className="hero-for">{HERO.label}</p>
        <h1>
          {HERO.titleStart} {GOAL_KG}
        </h1>
        <p>{HERO.titleRest}</p>
        <p>{GOAL_NOTE}</p>
        <SeePlans note={HERO.under}>{HERO.button}</SeePlans>
      </div>
    </section>
  );
}
