import Image from "next/image";
import { COACH_IMAGE, COACH_NAME } from "@/app/lib/authority";
import { CERT_LINE, COACH_LINE, GOAL_KG, GOAL_NOTE, HERO } from "../copy";
import { SeePlans } from "../ui";

/** The headline in ivory, in black on a gold bar, and in ember; then the note,
 *  the button and the coach. */
export default function Hero() {
  return (
    <section className="decode-hero pp-hero" id="top">
      <div className="pp-hero__block">
        <h1 className="pp-hero__head">
          <span className="pp-hero__say">{HERO.say}</span>{" "}
          <span className="pp-hero__bar">
            <span className="pp-hero__barin">
              <span className="pp-hero__fig">{GOAL_KG}</span> <span className="pp-hero__when">{HERO.when}</span>
            </span>
          </span>{" "}
          <span className="pp-hero__by">
            <span className="pp-hero__my">{HERO.by}</span> <span className="pp-hero__method">{HERO.method}</span>
          </span>
        </h1>
        <div className="pp-hero__under">
          <p className="pp-hero__note">
            {GOAL_NOTE} <span>{HERO.whose}</span>
          </p>
          <div className="pp-hero__act">
            <p className="pp-hero__line">{HERO.line}</p>
            <SeePlans />
          </div>
          <div className="pp-hero__coach">
            <div className="pp-hero__face">
              <Image src={COACH_IMAGE} alt="" width={120} height={120} loading="eager" />
            </div>
            <div>
              <p className="pp-hero__who">
                {COACH_NAME}, <span>{COACH_LINE}</span>
              </p>
              <p className="pp-hero__cert">{CERT_LINE}</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
