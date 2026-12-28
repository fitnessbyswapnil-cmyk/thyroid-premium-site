import type { CSSProperties } from "react";
import Image from "next/image";
import CountUp from "@/app/components/CountUp";
import { WALL } from "../copy";
import { CHATS, NOT_TYPICAL, RESULTS, type Chat, type Result } from "../results";
import { SectionHead } from "../ui";

/** Keeps a figure and its unit on one line. */
const kg = (n: number) => `${n}\u00a0kg`;

/** One photo was saved with a blurred strip on top. It is drawn a little larger,
 *  from the point given, so only the photo itself shows. */
const TRIM: Record<string, { zoom: number; from: string }> = {
  "nehamia-after": { zoom: 1.08, from: "50% 100%" },
};

/** The line under the title, split so "1-to-1" is never broken over two lines. */
const [eachCard, notTypical] = NOT_TYPICAL.split("1-to-1");

/** Client results: before/after cards, then two whole WhatsApp screenshots.
 *  A swipe row on a phone, a grid from 720px. */
export default function ResultsWall() {
  return (
    <section className="pp-results px-4 md:px-6" aria-labelledby="pp-results-heading">
      <SectionHead
        id="pp-results-heading"
        label={WALL.label}
        title={WALL.title}
        sub={
          <>
            {eachCard}
            <span className="whitespace-nowrap">1-to-1</span>
            {notTypical}
          </>
        }
      />

      <div className="pp-wall" role="region" aria-labelledby="pp-results-heading" tabIndex={0} data-reveal>
        {RESULTS.map((r) => (
          <ResultCard key={r.name} r={r} />
        ))}
      </div>

      <h3 id="pp-wall-chats-heading" className="dp-subhead pp-wall-chats-title">
        {WALL.chats.replace(" ", "\u00a0")}
      </h3>
      <div className="pp-wall-chats" role="region" aria-labelledby="pp-wall-chats-heading" tabIndex={0} data-reveal>
        {CHATS.map((c) => (
          <ChatCard key={c.name} c={c} />
        ))}
      </div>
    </section>
  );
}

/** Each card plays once as it is seen: the after photo wipes in, the kilos
 *  count up, and the dot runs from Before to After. The cues are empty
 *  marks that RevealOnScroll watches; css/results.css does the drawing. */
function ResultCard({ r }: { r: Result }) {
  return (
    <article className="pp-wall-card">
      <span className="pp-wall-cue" data-reveal="self" aria-hidden="true" />
      <div className="pp-wall-pair">
        <Photo src={r.beforeImg} alt={`${r.name} before, ${r.before} kg`} />
        <Photo src={r.afterImg} alt={`${r.name} after, ${r.after} kg`} after />
      </div>
      <div className="pp-wall-body">
        <h3 className="pp-wall-who">
          {r.name}
          {r.age ? <span className="pp-wall-age">, {r.age}</span> : null}
        </h3>
        {/* The kilos and the days are set at one size on every card. */}
        <p className="pp-wall-loss">
          <span className="pp-wall-cue" data-reveal="self" aria-hidden="true" />
          <span className="pp-wall-loss-line">
            <span className="pp-wall-num pp-wall-num--kg">
              <CountUp value={r.lost} duration={1100} premium />
            </span> kg lighter in
          </span>{" "}
          <span className="pp-wall-loss-line">
            <span className="pp-wall-num">{r.days}</span> days
          </span>
        </p>
        <p className="pp-wall-scale">
          <span className="pp-wall-cue" data-reveal="self" aria-hidden="true" />
          <span className="pp-wall-end">
            <span className="pp-wall-end-label">Before</span> <span className="pp-wall-end-kg">{kg(r.before)}</span>
          </span>
          <span className="pp-wall-rule" aria-hidden="true">
            <span className="pp-wall-run" />
            <span className="pp-wall-dot" />
          </span>
          <span className="pp-wall-end pp-wall-end--after">
            <span className="pp-wall-end-label">After</span> <span className="pp-wall-end-kg">{kg(r.after)}</span>
          </span>
        </p>
      </div>
    </article>
  );
}

/** No `sizes`, so the browser picks from two files per photo (256 and 384). */
function Photo({ src, alt, after = false }: { src: string; alt: string; after?: boolean }) {
  const trim = TRIM[src.split("/").pop()!.replace(".jpg", "")];
  return (
    <span className={`pp-wall-photo pp-wall-photo--${after ? "after" : "before"}`}>
      <Image
        src={src}
        alt={alt}
        width={192}
        height={302}
        style={trim ? { transform: `scale(${trim.zoom})`, transformOrigin: trim.from } : undefined}
      />
      {after ? <span className="pp-wall-seam" aria-hidden="true" /> : null}
    </span>
  );
}

/** The whole phone screen in its own shape. --pp-shape is width over height:
 *  the CSS gives every screen one height, so the quotes start on one line. */
function ChatCard({ c }: { c: Chat }) {
  return (
    <figure className="pp-wall-chat" style={{ "--pp-shape": c.w / c.h } as CSSProperties}>
      <Image src={c.img} alt={`WhatsApp chat with ${c.name}`} width={360} height={Math.round((360 * c.h) / c.w)} />
      <figcaption>
        <blockquote>
          “<Quote text={c.quote} />”
        </blockquote>
        <span className="pp-wall-chat-name">{c.name}</span>
      </figcaption>
    </figure>
  );
}

/** The quote as typed, with its weight figure marked. */
function Quote({ text }: { text: string }) {
  return text
    .split(/(\d[\d.]*\s?kgs?)/)
    .map((part, i) => (i % 2 ? <span key={i} className="pp-wall-quote-kg">{part.replace(" ", "\u00a0")}</span> : part));
}
