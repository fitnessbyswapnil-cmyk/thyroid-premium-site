"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { WALL } from "@/app/components/TransformationWall";
import { ALL_CARDS, type ProofCard } from "@/app/components/WhatsappProofSection";
import { FIRST_VIEW, firstView } from "@/lib/decode-proof-cut";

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
//          the headline; under it her WHOLE WhatsApp screenshot, uncropped, in
//          its own shape. Tapping it opens it full screen.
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

/** Each WhatsApp screenshot's own size in pixels (read from the files,
 *  7-Dec-2026), so it is drawn whole, in its own shape, with no layout jump.
 *  Keyed by the image path, never by a list position.
 *
 *  7-Dec-2026 (owner): the wall used to show a zoomed-in window on the
 *  bubble she wrote her line in. Cut out of the phone screen, the bubbles
 *  read as text typed on a blank page, which looks fake. The whole
 *  screenshot shows now, never cropped. A screenshot missing from this list
 *  still renders whole (contained in a phone-shaped box). */
const SHOT: Record<string, { w: number; h: number }> = {
  "/whatsapp-proof/Shariya-Sultana.jpeg": { w: 610, h: 1288 },
  "/whatsapp-proof/Pooja-Sharma.jpeg": { w: 665, h: 1182 },
  "/whatsapp-proof/Priya-Shree.jpeg": { w: 724, h: 1086 },
  "/whatsapp-proof/Ritika-Deshmukh.jpeg": { w: 651, h: 1208 },
  "/whatsapp-proof/Sruthi-Reddy.jpeg": { w: 609, h: 1290 },
  "/whatsapp-proof/Namarata R9.png": { w: 1080, h: 1920 },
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

/** /decode-only replacements for a shared WALL crop, keyed by the shared
 *  crop's own path (never by a list position). The homepage keeps the shared
 *  file; this page swaps in its own.
 *
 *  Namrata's after (7-Dec-2026): her composite's after box holds TWO photos,
 *  hers and, past a white gap at x 923-938, a strip of another (a door and
 *  flowers), and the shared crop takes the whole box, strip included. The
 *  /decode file is cut from "Namrata 5.png" at x 575-921, y 368-1148 (her
 *  photo only, clear of the white gap and of the box's rounded frame line),
 *  scaled by the shared crops' own 789/784, at their vertical place, and set
 *  in the shared crops' 501 x 789 shape. The sides are her photo's own edges
 *  mirrored and blurred, as the composite already fills the sides of her
 *  "before". Nothing of her is cut: head to shoes stay where they were. */
const CROP_OVERRIDE: Record<string, string> = {
  "/transformations/cards/namrata-after.jpg": "/transformations/cards/namrata-after-decode.jpg",
};
const cropFor = (src: string) => CROP_OVERRIDE[src] ?? src;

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

// The order, by card key (never by list position). Every before/after photo
// first, then every WhatsApp chat (owner, 7-Dec-2026: a photo card after the
// chats read as out of place). Photos: working women nearest 35 first (the
// ages are in the data, not on the labels): Surekha (36, bank manager),
// Vaidehi (34, IT), Namrata (34, homemaker), then Heenal (26, IT: a measured
// 15 kg, but the furthest from the 35+ reader). Chats: the ones that name a
// kilo figure, largest first (Priya 5.8, Ritika 5.3), then the results
// without one: Pooja's TSH, Shariya, Sruthi, and Namrata's own message last,
// as far as the list allows from her photo card, so her two cards never sit
// together and read as padding. A card that is not listed here still
// renders, at the end of its kind: proof is never cut by omission.
const ORDER = [
  "photo:Surekha",
  "photo:Vaidehi",
  "photo:Namrata",
  "photo:Heenal",
  "chat:Priya Shree",
  "chat:Ritika Deshmukh",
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
// Two grids, photos then chats, so a row never mixes a short photo card with
// a tall whole screenshot.
const PHOTOS = CARDS.filter((c) => c.kind === "photo");
const CHATS = CARDS.filter((c) => c.kind === "chat");

// THE FIRST VIEW (9-Dec-2026, WP-A5, LP-01; the owner's yes on the cut is
// asked for in the pull request). The wall opens with the first four photo
// cards and the first three chats, in ORDER above, and every other card
// waits behind "See more results": the same card, in the same grid, right
// under the first view, one tap away. Until then every card showed at once,
// which on a phone put about ten screens of proof between the hero and the
// next section. Nothing is cut from the page: a card that is not in the
// first view is in the rest (lib/decode-proof-cut.ts), and every one of them
// is in the page's HTML from the start. Still stacked, never a carousel, and
// every screenshot still whole. Which cards open the wall is ORDER's call:
// move a key up that list to move its card into the first view.
const PHOTO_VIEW = firstView(PHOTOS, FIRST_VIEW.photos);
const CHAT_VIEW = firstView(CHATS, FIRST_VIEW.chats);
const HAS_MORE = PHOTO_VIEW.more.length + CHAT_VIEW.more.length > 0;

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
/** A whole screenshot is the card's inner width (see the column widths above). */
const SHOT_SIZES = "(max-width: 511px) calc(100vw - 72px), (max-width: 719px) 440px, (max-width: 1023px) calc(50vw - 82px), 308px";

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
        {([["before", cropFor(entry.before)], ["after", cropFor(entry.after)]] as const).map(([side, img]) => (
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
  const shot = SHOT[proof.image];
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

      {/* Her whole screenshot, as she sent it: never cropped, never edited,
          nothing drawn on it. */}
      <button
        ref={openerRef}
        type="button"
        className="wall-c-shot"
        onClick={open}
        aria-label={`See ${name}'s WhatsApp chat full screen`}
      >
        {shot ? (
          <Image
            src={proof.image}
            width={shot.w}
            height={shot.h}
            sizes={SHOT_SIZES}
            alt={`${name}'s WhatsApp chat`}
            className="wall-c-shot-img"
            draggable={false}
          />
        ) : (
          <span className="wall-c-shot-box">
            <Image
              src={proof.image}
              alt={`${name}'s WhatsApp chat`}
              fill
              sizes={SHOT_SIZES}
              className="wall-c-shot-fit"
              draggable={false}
            />
          </span>
        )}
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
            three from 1024px (case-wall.css). Photos, then chats. */}
        <div className="wall-c-grid" data-kind="photo">
          {PHOTO_VIEW.top.map((card) => (
            <CaseCard key={card.key} card={card} />
          ))}
        </div>
        <div className="wall-c-grid wall-c-grid-chat" data-kind="chat">
          {CHAT_VIEW.top.map((card) => (
            <CaseCard key={card.key} card={card} />
          ))}
        </div>

        {/* The rest of the wall, one tap away. A native <details>: no script,
            and the cards are in the page from the start. Once open, the
            control leaves (case-wall.css) and the cards carry on the wall in
            the same two grids. */}
        {HAS_MORE && (
          <details className="wall-c-more">
            <summary className="wall-c-more-btn">See more results</summary>
            {PHOTO_VIEW.more.length > 0 && (
              <div className="wall-c-grid" data-kind="photo">
                {PHOTO_VIEW.more.map((card) => (
                  <CaseCard key={card.key} card={card} />
                ))}
              </div>
            )}
            {CHAT_VIEW.more.length > 0 && (
              <div className="wall-c-grid wall-c-grid-chat" data-kind="chat">
                {CHAT_VIEW.more.map((card) => (
                  <CaseCard key={card.key} card={card} />
                ))}
              </div>
            )}
          </details>
        )}
      </div>
    </section>
  );
}
