import Image from "next/image";
import { COACH_IMAGE, COACH_NAME } from "@/app/lib/authority";
import { CERT_LINE, COACH_LINE, GOAL_KG, GOAL_NOTE, GOALS_LINE, HERO } from "../copy";
import LaunchOnly from "../LaunchOnly";
import { LAUNCH_LINE } from "../plans";
import { HERO_NOT_TYPICAL, HERO_RESULT } from "../results";
import { SeePlans } from "../ui";

/** The caption, split so "1-to-1" is never broken over two lines. */
const [ownResult, notTypical] = HERO_NOT_TYPICAL.split("1-to-1");

const { name, age, before, after, days, beforeImg, afterImg } = HERO_RESULT;

const shot = (side: "Before" | "After", kg: number, src: string) => (
  <div className={`pp-hero__shot pp-hero__shot--${side.toLowerCase()}`}>
    <Image
      src={src}
      alt={`${name}, ${side.toLowerCase()}, ${kg} kg`}
      width={501}
      height={789}
      sizes="(min-width: 740px) 300px, 50vw"
      preload
    />
    <p className="pp-hero__kg">
      <span>{side}</span> <b>{kg}</b> <i>kg</i>
    </p>
  </div>
);

/** The goal and the button, then one client's before and after side by
 *  side, then the coach. From 740px the words sit left and the photo right. */
export default function Hero() {
  return (
    <section className="decode-hero pp-hero" id="top">
      <div className="pp-hero__inner">
        <div className="pp-hero__copy">
          <p className="pp-hero__label">{HERO.label}</p>
          <h1 className="pp-hero__h1">
            <span className="pp-hero__start">{HERO.titleStart}</span>{" "}
            <span className="pp-hero__goal">{`${GOAL_KG}.`}</span>
          </h1>
          <p className="pp-hero__note">
            <b>{GOALS_LINE}</b> {GOAL_NOTE}
          </p>
          <p className="pp-hero__rest">{HERO.titleRest}</p>
          <p className="pp-hero__line">{HERO.line}</p>
          <SeePlans
            note={
              <>
                {HERO.under}
                <LaunchOnly>
                  <b className="pp-hero__sale">{LAUNCH_LINE}</b>
                </LaunchOnly>
              </>
            }
          >
            {HERO.button}
          </SeePlans>
        </div>

        <figure className="pp-hero__proof">
          <div className="pp-hero__pair">
            {shot("Before", before, beforeImg)}
            {shot("After", after, afterImg)}
          </div>
          <figcaption className="pp-hero__caption">
            <b>
              {name}, {age}. {days} days.
            </b>{" "}
            {ownResult}
            <span className="whitespace-nowrap">1-to-1</span>
            {notTypical}
          </figcaption>
        </figure>

        <div className="pp-hero__coach">
          <div className="pp-hero__face">
            <Image src={COACH_IMAGE} alt="" width={120} height={120} />
          </div>
          <div>
            <p className="pp-hero__who">
              {COACH_NAME}, <span>{COACH_LINE}</span>
            </p>
            <p className="pp-hero__cert">{CERT_LINE}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
