import Image from "next/image";
import { COACH_IMAGE, COACH_NAME } from "@/app/lib/authority";
import { CERT_LINE, COACH_LINE, GOAL_KG, GOAL_NOTE, HERO } from "../copy";
import LaunchOnly from "../LaunchOnly";
import { LAUNCH_LINE } from "../plans";
import { HERO_NOT_TYPICAL, HERO_RESULT } from "../results";
import { SeePlans } from "../ui";
import HeroWipe from "./HeroWipe";

/** The caption, split so "1-to-1" is never broken over two lines. */
const [ownResult, notTypical] = HERO_NOT_TYPICAL.split("1-to-1");

const { name, age, before, after, days, beforeImg, afterImg } = HERO_RESULT;

const shot = (side: string, kg: number, src: string) => (
  <Image
    src={src}
    alt={`${name}, ${side}, ${kg} kg`}
    width={501}
    height={789}
    sizes="(min-width: 1024px) 500px, (min-width: 740px) 46vw, 100vw"
    draggable={false}
    preload
  />
);

/** The goal and the button, then one client's before and after in one frame,
 *  then the coach. From 740px the words sit left and the photo right. */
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
          <p className="pp-hero__note">{GOAL_NOTE}</p>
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
          <HeroWipe
            before={before}
            after={after}
            beforeImg={shot("before", before, beforeImg)}
            afterImg={shot("after", after, afterImg)}
          />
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
