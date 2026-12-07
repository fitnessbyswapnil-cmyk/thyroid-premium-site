"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { WALL } from "@/app/components/TransformationWall";
import { ALL_CARDS, type ProofCard } from "@/app/components/WhatsappProofSection";

// /decode results wall: ONE wall, ONE card template, every published woman's
// result (owner, 7-Dec-2026, after Aakash Varma's ad page: one card style for
// every before/after, right after the video).
//
// It grew out of the "Case file" before/after card the owner picked on
// 7-Dec-2026 (#253) and keeps its language: words lead, then the picture,
// then a quiet footnote. Two kinds of evidence share the one frame:
//
//   photo  WALL (TransformationWall): the before/after pair at its full
//          native shape (501 x 789, so nothing of her is cut), the kg loss
//          and the 90 days as the headline, a slim Before/After scale with
//          one mark per kilo lost, the condition as the footnote. Tapping the
//          pair opens the untouched original composite.
//   chat   ALL_CARDS (WhatsappProofSection): her own line, word for word, as
//          the headline; a close-up of her WhatsApp screenshot where she said
//          it, in a window exactly as tall as the photo pair. Tapping it opens
//          the whole screenshot.
//
// Every card: her name, a segment label, her result, the picture. The
// segment label is her occupation where the data has it ("Bank manager"),
// else the condition the data already gives her ("Hypothyroid client"). No
// ages (7-Dec-2026): the hero speaks to working women 35+, and an age on a
// label would argue with it. Nothing is invented: no age, job, city or kg
// that is not in the shared data.
//
// The data stays in the shared components (the homepage renders them too);
// this file only reshapes it, so a correction there lands here as well.

type Entry = (typeof WALL)[number];

/** Where to look in a screenshot, in the file's own pixels (measured on the
 *  image files, 7-Dec-2026). The box holds the bubble she wrote her line in;
 *  its top and bottom sit in the gap between two bubbles, so no bubble is
 *  sliced through. Pooja's and Priya's are ClientMessages' boxes (the
 *  owner-approved "Zoom on her message" look); Shariya's moved down so the
 *  open-photo mark does not cover her line. Keyed by the image path, never
 *  by a list position. A screenshot with no box still renders: its window
 *  shows the top of the screenshot. */
type Focus = { srcW: number; srcH: number; x: number; y: number; w: number; h: number };
const FOCUS: Record<string, Focus> = {
  // "Aaj morning weight check kiya..." down to "Cravings bhi kaafi control
  // ho gaye ab.": her line sits mid-window, clear of the open-photo mark.
  "/whatsapp-proof/Shariya-Sultana.jpeg": { srcW: 610, srcH: 1288, x: 24, y: 238, w: 436, h: 338 },
  // "Pehle lunch ke baad..." down to the voice note; the TSH line in the middle.
  "/whatsapp-proof/Pooja-Sharma.jpeg": { srcW: 665, srcH: 1182, x: 29, y: 262, w: 460, h: 345 },
  // The "Today" chip and her whole first message.
  "/whatsapp-proof/Priya-Shree.jpeg": { srcW: 724, srcH: 1086, x: 0, y: 103, w: 536, h: 402 },
  // "Medication change kiya kya?" down to "Didn't think thyroid fat loss...".
  "/whatsapp-proof/Ritika-Deshmukh.jpeg": { srcW: 651, srcH: 1208, x: 6, y: 272, w: 510, h: 395 },
  // The photo of her scale (78.8), "itna achha feel ho raha hai coach",
  // "really grateful to you".
  "/whatsapp-proof/Sruthi-Reddy.jpeg": { srcW: 609, srcH: 1290, x: 8, y: 556, w: 560, h: 434 },
  // "Way better! No more constant tiredness..." and the reply under it.
  "/whatsapp-proof/Namarata R9.png": { srcW: 1080, srcH: 1920, x: 180, y: 1296, w: 720, h: 558 },
};

/** Women only. The shared lists are women-only today; this keeps a male
 *  client from reaching this page if one is ever added to them (Rozal and
 *  Nehamia/Nahamia are male composites and chats; the rest are the male
 *  fat-loss clients parked in WhatsappProofSection's REMOVED_FOR_LENGTH). */
const MEN = new Set([
  "Rozal", "Nehamia", "Nahamia", "Ajay", "Amol", "Ashish", "Kishore",
  "Nitin", "Raghu", "Jay", "Nishant", "Rakesh", "Guitar",
]);

/** Cards whose headline would not be her own words. Sima's line in the
 *  shared data is a caption, and the "4kg down" in her screenshot is the
 *  coach's reply, not her message, so on this page (where the headline is
 *  shown in quotation marks as hers) her card stays off (7-Dec-2026). The
 *  shared data is untouched, so the homepage is unchanged. */
const NOT_HER_WORDS = new Set(["Sima"]);

type PhotoCard = { kind: "photo"; key: string; name: string; segment: string | null; entry: Entry };
type ChatCard = { kind: "chat"; key: string; name: string; segment: string | null; card: ProofCard };
type Card = PhotoCard | ChatCard;

// Sentence case, as every caption on /decode premium. Case only: the words
// are the data's own. An acronym ("IT") keeps its capitals.
const isAcronym = (w: string) => /^[A-Z]{2,}$/.test(w);
const sentenceCase = (s: string) =>
  s
    .split(" ")
    .map((w, i) => (i === 0 || isAcronym(w) ? w : w.toLowerCase()))
    .join(" ");

const PHOTO_CARDS: Card[] = WALL.map((entry): PhotoCard => ({
  kind: "photo",
  key: `photo:${entry.name}`,
  name: entry.name,
  // "Bank manager": confirmed by the owner for her card. No occupation, no
  // label: a missing label is a gap, an invented one a lie about her.
  segment: entry.occupation ? sentenceCase(entry.occupation) : null,
  entry,
}));

const CHAT_CARDS: Card[] = ALL_CARDS.map((card): ChatCard => {
  // "Pooja Sharma · Hypothyroid client": her name, then what she is.
  const [name, ...rest] = card.client.split(" · ");
  return {
    kind: "chat",
    key: `chat:${name}`,
    name,
    segment: rest.length ? sentenceCase(rest.join(" · ")) : null,
    card,
  };
});

// The order, by card key (never by list position). Working women nearest 35
// first (the ages are in the data, not on the labels): Surekha (36, bank
// manager), Vaidehi (34, IT), Namrata (34, homemaker). Then the chats that
// name a kilo figure, largest first (Priya 5.8, Ritika 5.3), then
// Heenal (26: a measured 15 kg, but the furthest from the 35+ reader). Then
// the results without a kilo figure: Pooja's TSH, Shariya, Sruthi, and
// Namrata's own message last, as far as the list allows from her photo card,
// so her two cards never sit together and read as padding. A card that is
// not listed here still renders, at the end: proof is never cut by omission.
const ORDER = [
  "photo:Surekha",
  "photo:Vaidehi",
  "photo:Namrata",
  "chat:Priya Shree",
  "chat:Ritika Deshmukh",
  "photo:Heenal",
  "chat:Pooja Sharma",
  "chat:Shariya Sultana",
  "chat:Sruthi Reddy",
  "chat:Namrata",
];
const rank = (key: string) => {
  const at = ORDER.indexOf(key);
  return at === -1 ? ORDER.length : at;
};

const CARDS: Card[] = [...PHOTO_CARDS, ...CHAT_CARDS]
  .filter((c) => !MEN.has(c.name.split(" ")[0]) && !NOT_HER_WORDS.has(c.name.split(" ")[0]))
  .sort((a, b) => rank(a.key) - rank(b.key));

// The heading counts WOMEN, not cards, and the count is derived, never typed.
// Namrata has two cards (her before/after and her own message; the homepage
// already treats them as the same client), so she is counted once.
const NUMBER_WORDS = [
  "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen",
  "Nineteen", "Twenty",
];
const WOMEN = new Set(CARDS.map((c) => c.name)).size;
const COUNT_WORD = NUMBER_WORDS[WOMEN] ?? String(WOMEN);

/** "12 kg" -> 12, for the scale's marks. Anything else draws no marks. */
const kgNumber = (kg: string) => {
  const m = /^(\d+)\s*kg$/.exec(kg);
  return m ? Number(m[1]) : 0;
};

/** Keeps a figure and its unit on one line ("12 kg", "90 days"). */
const nb = (s: string) => s.replace(/ /g, " ");

// ── Image widths, for `sizes` ───────────────────────────────────────────────
// The picture frame is the card's inner width: 100vw - 72px on a phone (16px
// page margin and 20px card padding a side), 440px once the one column hits
// its 480px cap, about 50vw - 82px in two columns, at most 308px in three.
const PHOTO_SIZES =
  "(max-width: 511px) calc(50vw - 39px), (max-width: 719px) 217px, (max-width: 1023px) calc(25vw - 44px), 151px";
const ZOOM_SIZES = "(max-width: 560px) 100vw, 520px";
/** The chat window is the frame's width times the zoom. */
const lensSizes = (z: number) => {
  const k = z.toFixed(2);
  return `(max-width: 511px) calc((100vw - 72px) * ${k}), (max-width: 719px) ${Math.ceil(440 * z)}px, (max-width: 1023px) calc((50vw - 82px) * ${k}), ${Math.ceil(308 * z)}px`;
};

/** The box's centre and zoom, handed to CSS (case-wall.css, .wall-c-lens-img):
 *  the picture is `z` frames wide and its box centre sits on the frame's
 *  centre, so the frame shows the box whatever the card's width. */
function lensStyle(f: Focus): CSSProperties {
  return {
    "--wall-c-z": (f.srcW / f.w).toFixed(4),
    "--wall-c-cx": ((f.x + f.w / 2) / f.srcW).toFixed(4),
    "--wall-c-cy": ((f.y + f.h / 2) / f.srcH).toFixed(4),
  } as CSSProperties;
}

/**
 * Quiet entrance, the same contract as TransformationWall's: nothing is
 * hidden in the server HTML. A card is held back only once the script runs,
 * motion is allowed and the card is still below the screen. If the observer
 * never reports, it is shown anyway after WATCHDOG_MS.
 */
const WATCHDOG_MS = 2500;
function useCaseReveal(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (el.getBoundingClientRect().top < window.innerHeight) return;
    el.dataset.wallC = "waiting";
    let heard = false;
    const show = () => {
      el.dataset.wallC = "shown";
      io.disconnect();
    };
    const io = new IntersectionObserver(
      ([e]) => {
        heard = true;
        if (e?.isIntersecting) show();
      },
      { threshold: 0.12 },
    );
    io.observe(el);
    const watchdog = window.setTimeout(() => {
      if (!heard) show();
    }, WATCHDOG_MS);
    return () => {
      io.disconnect();
      window.clearTimeout(watchdog);
      delete el.dataset.wallC;
    };
  }, [ref]);
}

function ExpandIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
      <path
        d="M9.5 2.75h3.75V6.5M6.5 13.25H2.75V9.5M13.25 2.75 9 7M2.75 13.25 7 9"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Her line with its one marked phrase in green, but only when that phrase
 *  is a measured result (it has a figure in it: "5.8 kg down", "11.2 se
 *  4.1"). Green means a result on this page, as the kilos do on the photo
 *  cards; "without starving" stays ink. */
function QuoteLine({ quote, mark }: { quote: string; mark?: string }) {
  const at = mark && /\d/.test(mark) ? quote.indexOf(mark) : -1;
  if (!mark || at < 0) return <>{quote}</>;
  return (
    <>
      {quote.slice(0, at)}
      <span className="wall-c-loss">{nb(mark)}</span>
      {quote.slice(at + mark.length)}
    </>
  );
}

/** The picture full screen: the untouched original. */
function Zoom({
  src,
  alt,
  label,
  onClose,
}: {
  src: string;
  alt: string;
  label: string;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  return (
    <div role="dialog" aria-modal="true" aria-label={label} className="wall-c-zoom" onClick={onClose}>
      <button ref={closeRef} type="button" className="wall-c-close" onClick={onClose} aria-label="Close">
        Close
      </button>
      <span className="wall-c-zoom-frame">
        <Image src={src} alt={alt} fill sizes={ZOOM_SIZES} className="wall-c-zoom-img" />
      </span>
    </div>
  );
}

function CaseCard({ card }: { card: Card }) {
  const cardRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const [zoom, setZoom] = useState(false);
  useCaseReveal(cardRef);

  useEffect(() => {
    if (!zoom) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoom(false);
    };
    window.addEventListener("keydown", onKey);
    const opener = openerRef.current;
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus();
    };
  }, [zoom]);

  const open = () => setZoom(true);
  const close = () => setZoom(false);

  return (
    <article ref={cardRef} className="wall-c-card" data-kind={card.kind}>
      {/* Her name in ink, her segment as a small sand label. */}
      <p className="wall-c-who">
        <span className="wall-c-name">{card.name}</span>
        {card.segment ? <span className="wall-c-seg">{card.segment}</span> : null}
      </p>

      {card.kind === "photo" ? (
        <PhotoBody card={card} open={open} openerRef={openerRef} />
      ) : (
        <ChatBody card={card} open={open} openerRef={openerRef} />
      )}

      {zoom &&
        (card.kind === "photo" ? (
          <Zoom src={card.entry.src} alt={card.entry.alt} label={`${card.name}: full photo`} onClose={close} />
        ) : (
          <Zoom
            src={card.card.image}
            alt={`${card.name}'s WhatsApp chat: ${card.card.quote ?? card.card.headline}`}
            label={`${card.name}: full WhatsApp chat`}
            onClose={close}
          />
        ))}
    </article>
  );
}

type BodyProps<C> = { card: C; open: () => void; openerRef: React.RefObject<HTMLButtonElement | null> };

function PhotoBody({ card, open, openerRef }: BodyProps<PhotoCard>) {
  const { entry } = card;
  const kilos = kgNumber(entry.kg);
  return (
    <>
      <h3 className="wall-c-headline">
        <span className="wall-c-hl">
          <span className="wall-c-loss">{nb(entry.kg)}</span> lighter
        </span>{" "}
        <span className="wall-c-hl">in {nb("90 days")}</span>
      </h3>

      <button
        ref={openerRef}
        type="button"
        className="wall-c-photos"
        onClick={open}
        aria-label={`View the original photo for ${entry.name}: before ${entry.from}, after ${entry.to}`}
      >
        {([["before", entry.before], ["after", entry.after]] as const).map(([side, img]) => (
          <span key={side} className={`wall-c-photo wall-c-photo-${side}`}>
            <Image src={img} alt="" fill sizes={PHOTO_SIZES} className="wall-c-img" />
          </span>
        ))}
        <span className="wall-c-expand" aria-hidden="true">
          <ExpandIcon />
        </span>
      </button>

      <div className="wall-c-tail">
        {/* The scale. Its two ends sit under the two photos, so the weights
            also label them. One mark per kilo lost between the ends. */}
        <p className="wall-c-scale">
          <span className="wall-c-end wall-c-end-from">
            <span className="wall-c-end-label">Before</span>
            <span className="wall-c-end-kg">{nb(entry.from)}</span>
          </span>
          <span className="wall-c-rule" aria-hidden="true">
            <span className="wall-c-line" />
            <span className="wall-c-ticks">
              {Array.from({ length: kilos + 1 }, (_, i) => (
                <span key={i} className="wall-c-tick" />
              ))}
            </span>
            <span className="wall-c-dot wall-c-dot-from" />
            <span className="wall-c-dot wall-c-dot-to" />
          </span>
          <span className="wall-c-end wall-c-end-to">
            <span className="wall-c-end-label">After</span>
            <span className="wall-c-end-kg">{nb(entry.to)}</span>
          </span>
        </p>

        <p className="wall-c-note">
          Despite <span className="wall-c-cond">{entry.condition.toLowerCase()}</span>
        </p>
      </div>
    </>
  );
}

function ChatBody({ card, open, openerRef }: BodyProps<ChatCard>) {
  const { card: proof, name } = card;
  const focus = FOCUS[proof.image];
  return (
    <>
      {/* Her own words. A card without a verbatim line shows the site's
          headline WITHOUT quotation marks: never words put in her mouth. */}
      <h3 className="wall-c-headline wall-c-headline-quote">
        {proof.quote ? (
          <>
            <span className="wall-c-qmark" aria-hidden="true">
              &ldquo;
            </span>
            <QuoteLine quote={proof.quote} mark={proof.mark} />
            <span aria-hidden="true">&rdquo;</span>
          </>
        ) : (
          proof.headline
        )}
      </h3>

      {/* Same frame as the photo pair: an unseen sizer has the shape of one
          photo, so the window is exactly as tall as the pair on every card.
          The screenshot is never edited and nothing is drawn on it. */}
      <button
        ref={openerRef}
        type="button"
        className="wall-c-photos wall-c-photos-chat"
        onClick={open}
        aria-label={`See ${name}'s full WhatsApp chat`}
      >
        <span className="wall-c-sizer" aria-hidden="true" />
        <span className="wall-c-lens">
          {focus ? (
            <Image
              src={proof.image}
              width={focus.srcW}
              height={focus.srcH}
              sizes={lensSizes(focus.srcW / focus.w)}
              alt=""
              className="wall-c-lens-img"
              style={lensStyle(focus)}
              draggable={false}
            />
          ) : (
            <Image
              src={proof.image}
              alt=""
              fill
              sizes="(max-width: 511px) calc(100vw - 72px), 440px"
              className="wall-c-lens-img wall-c-lens-top"
              draggable={false}
            />
          )}
        </span>
        <span className="wall-c-expand" aria-hidden="true">
          <ExpandIcon />
        </span>
      </button>

      <div className="wall-c-tail">
        <p className="wall-c-note">
          From her <span className="wall-c-cond">WhatsApp chat</span>
        </p>
      </div>
    </>
  );
}

export default function CaseWall() {
  return (
    <section className="wall-c" aria-labelledby="wall-c-heading">
      <div className="container-default">
        <header className="section-header">
          <p className="section-label">Real results</p>
          {/* Named after the method, as the hero names it. */}
          <h2 id="wall-c-heading" className="section-title wall-c-title">
            {COUNT_WORD} women. Their results with the Thyroid <span className="decode-gold">L.E.A.N.</span>&nbsp;Method.
          </h2>
          {/* Meta Health and Wellness: the photo cards carry a kilogram figure
              and a timeframe, so this qualifier stays wherever they render. */}
          <p className="dp-sub">Each card is one client&apos;s own outcome, not a typical result.</p>
        </header>

        {/* Stacked, never a carousel: one column on a phone, two from 720px,
            three from 1024px (case-wall.css). */}
        <div className="wall-c-grid">
          {CARDS.map((card) => (
            <CaseCard key={card.key} card={card} />
          ))}
        </div>
      </div>
    </section>
  );
}
