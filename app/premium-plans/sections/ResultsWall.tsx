import type { CSSProperties } from "react";
import Image from "next/image";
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

/** Client results: framed before/after cards one under the other, then two
 *  whole WhatsApp screenshots. Everything stands still and inside the screen at every width. */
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

      <div className="pp-wall">
        {RESULTS.map((r) => (
          <ResultCard key={r.name} r={r} />
        ))}
      </div>

      <h3 className="dp-subhead pp-wall-chats-title">
        {WALL.chats.replace(" ", "\u00a0")}
      </h3>
      <div className="pp-wall-chats">
        {CHATS.map((c) => (
          <ChatCard key={c.name} c={c} />
        ))}
      </div>
    </section>
  );
}

/** A frame with the two photos, the weight under each, then the kilos and the days. */
function ResultCard({ r }: { r: Result }) {
  return (
    <article className="pp-wall-card">
      <div className="pp-wall-pair">
        <Photo src={r.beforeImg} alt={`${r.name} before, ${r.before} kg`} label="Before" weight={r.before} />
        <Photo src={r.afterImg} alt={`${r.name} after, ${r.after} kg`} label="After" weight={r.after} />
      </div>
      <div className="pp-wall-body">
        <h3 className="pp-wall-who">
          {r.name}
          {r.age ? <span className="pp-wall-age">, {r.age}</span> : null}
        </h3>
        <p className="pp-wall-loss">
          <b>
            <span className="pp-wall-num">{r.lost}</span> kg
          </b>{" "}
          <span>lighter in {r.days} days</span>
        </p>
      </div>
    </article>
  );
}

/** No `sizes`, so the browser picks from two files per photo, one per screen density. */
function Photo({ src, alt, label, weight }: { src: string; alt: string; label: "Before" | "After"; weight: number }) {
  const trim = TRIM[src.split("/").pop()!.replace(".jpg", "")];
  return (
    <div className="pp-wall-side">
      <span className="pp-wall-photo">
        <Image
          src={src}
          alt={alt}
          width={320}
          height={504}
          style={trim ? { transform: `scale(${trim.zoom})`, transformOrigin: trim.from } : undefined}
        />
      </span>
      <p className={`pp-wall-end${label === "After" ? " pp-wall-end--after" : ""}`}>
        <span className="pp-wall-end-label">{label}</span> <span className="pp-wall-end-kg">{kg(weight)}</span>
      </p>
    </div>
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
