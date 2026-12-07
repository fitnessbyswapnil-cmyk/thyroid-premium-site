'use client'

import type { CSSProperties } from 'react'
import Image from 'next/image'
import Reveal from './Reveal'
import SectionCta from './SectionCta'

// ── Types ─────────────────────────────────────────────────────────────────────

export type ProofCard = {
  id: string
  image: string
  headline: string
  // Her own line, word for word from the screenshot under it. Shown instead
  // of `headline` only on /decode (the `verbatim` prop, 5-Dec-2026, Impeccable
  // critique F1): two headlines claimed things the chat never says. The
  // homepage keeps `headline` until the owner asks for it there too.
  quote?: string
  // /decode only (premium, 6-Dec-2026): the ONE phrase of `quote` drawn with
  // the ads' yellow marker. Must be copied out of `quote` exactly; a phrase
  // that is not found there is simply not marked. The homepage never reads it.
  mark?: string
  client: string
}

// ── Featured stories ──────────────────────────────────────────────────────────
// All three live ads cite Heenal's result as headline proof, so she leads this
// section (folded in from the removed "More Than Weight Loss" section, together
// with Surekha). The results-vary line below the block appears once and covers
// every number on the page.

const FEATURED = [
  {
    image: '/MoreThanFatLossSection/heenal.png',
    name: 'Heenal S.',
    meta: 'IT professional, Bengaluru',
    result: '15 kg over her 90-day program, energy and hormone markers stabilized',
    quote: 'Finally lost the weight thyroid stole from me for 4 years.',
  },
  {
    image: '/MoreThanFatLossSection/surekha.png',
    name: 'Surekha M.',
    meta: 'Hypothyroid client',
    result: 'Bloating gone, no more afternoon fatigue',
    quote: 'My clothes fit again. I finally feel like myself.',
  },
] as const

// RESULTS_VARY lived here until 08-Nov-2026. These cards carry no numeric
// claim of their own, and the transformation wall's qualifier — which sits
// beside the cards that DO state kilograms — is two sections above. The page
// had six separate "individual results vary" lines; it now has two, where the
// claims are.

// ── Card data ─────────────────────────────────────────────────────────────────
// Trimmed to the strongest 8 for mobile length (proof-fatigue reduction).
// Women only — this page speaks to hypothyroid women, so the proof does too.
// Image legibility / authenticity was NOT assessed — the screenshots can't be
// seen from here, so verify the 8 visually and swap from REMOVED_FOR_LENGTH if
// a kept one is weak.
//
// Card count drives both views automatically:
//   DESKTOP → split in half into 2 marquee rows (see ROW1/ROW2 below)
//   MOBILE  → single snap-scroll over every card

export const ALL_CARDS: ProofCard[] = [
  {
    id: 'c1',
    image: '/whatsapp-proof/Shariya-Sultana.jpeg',
    headline: 'TSH is Finally in Range.',
    quote: 'Pehli baar without starving kuch result mila.',
    mark: 'without starving',
    client: 'Shariya Sultana · Thyroid client',
  },
  {
    id: 'c3',
    image: '/whatsapp-proof/Pooja-Sharma.jpeg',
    headline: 'Hair Loss Finally Stopped.',
    quote: 'TSH 11.2 se 4.1',
    mark: '11.2 se 4.1',
    client: 'Pooja Sharma · Hypothyroid client',
  },
  {
    id: 'c4',
    image: '/whatsapp-proof/Priya-Shree.jpeg',
    headline: 'Metabolism Feels Alive Again.',
    quote: '6 weeks and I’m already 5.8 kg down.',
    mark: '5.8 kg down',
    client: 'Priya Shree · Thyroid client',
  },
  {
    id: 'c5',
    image: '/whatsapp-proof/Ritika-Deshmukh.jpeg',
    headline: 'No More Morning Exhaustion.',
    quote: '5.3 kg down already.',
    mark: '5.3 kg down',
    client: 'Ritika Deshmukh · Thyroid client',
  },
  {
    id: 'c15',
    image: '/whatsapp-proof/Sima R1.png',
    headline: 'Weight Started Moving. Finally.',
    quote: 'Swapnil helped me lose 4 kg despite my thyroid condition',
    mark: 'lose 4 kg',
    client: 'Sima · Thyroid client',
  },
  {
    id: 'c2',
    image: '/whatsapp-proof/Sruthi-Reddy.jpeg',
    headline: 'Weight Started Moving Again.',
    quote: 'Itna achha feel ho raha hai coach',
    mark: 'achha feel',
    client: 'Sruthi Reddy · Thyroid client',
  },
  {
    id: 'c10',
    image: '/whatsapp-proof/Namarata R9.png',
    headline: 'Finally not Tired all Day.',
    quote: 'No more constant tiredness.',
    mark: 'No more',
    client: 'Namrata · Hypothyroid client',
  },
]

// Trimmed from carousel for mobile length. Re-add the strongest if needed.
// (Removed mostly because each duplicates a result type already covered by a
// kept card, reads as vague, or — Nitin/Rakesh/Nishant/Jay/Guitar — is a male
// fat-loss client on a page speaking to hypothyroid women.) Nothing here is
// deleted — restore by moving an object back up into ALL_CARDS.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept for easy restore
const REMOVED_FOR_LENGTH: ProofCard[] = [
  {
    // Removed per audit: Heenal already appears twice on the page (hero
    // avatar strip + transformation wall) — cap any one client at 2 placements.
    id: 'c7',
    image: '/whatsapp-proof/Heenal R4.png',
    headline: 'TSH Dropped. Energy Came Back.',
    client: 'Heenal · Hypothyroid client',
  },
  {
    id: 'c6',
    image: '/whatsapp-proof/Rozal R2.png',
    headline: 'My Thyroid Finally Responded.',
    client: 'Rozal · Hypothyroid client',
  },
  {
    id: 'c8',
    image: '/whatsapp-proof/Jay R6.png',
    headline: 'Energy Came back Naturally.',
    client: 'Jay · Thyroid client',
  },
  {
    id: 'c9',
    image: '/whatsapp-proof/Nahamia R5.png',
    headline: 'Bloating Reduced Significantly.',
    client: 'Nahamia · Thyroid client',
  },
  {
    id: 'c12',
    image: '/whatsapp-proof/Nitin R10.png',
    headline: 'Focus and Clarity Returned.',
    client: 'Nitin · Fat loss client',
  },
  {
    id: 'c13',
    image: '/whatsapp-proof/Rakesh R3.png',
    headline: 'Old Clothes Fitting Again.',
    client: 'Rakesh · Fat loss client',
  },
  {
    id: 'c11',
    image: '/whatsapp-proof/Nishant R7.png',
    headline: 'Results Without Starving.',
    client: 'Nishant · Fat loss client',
  },
  {
    id: 'c14',
    image: '/whatsapp-proof/Guitar R8.png',
    headline: 'Feeling Like Myself Again.',
    client: 'Guitar · Fat loss client',
  },
]

// Split the active cards in half across the two desktop marquee rows.
// Derived from ALL_CARDS.length so the rows stay balanced if the count changes.
// ROW 1 → marquee moves left (90 s) · ROW 2 → marquee moves right (85 s)
// (Marquee ROW1/ROW2 split removed with the marquee itself — the unified
// snap gallery below renders ALL_CARDS once, no clones.)

// ── Animation variants ────────────────────────────────────────────────────────

// Motion variants removed with framer-motion — the fade-up now lives in the
// .reveal rule in globals.css, the stagger is a per-child transitionDelay.

// ── Violet brand accent constants ─────────────────────────────────────────────
// Reuses the shared design tokens (--p400/--p500/--p600) so this section matches
// the rest of the page's teal system.
const ACCENT = 'var(--p500)'
const ACCENT_LIGHT = 'var(--p300)'
const ACCENT_DIM = 'rgba(163, 114, 32,0.28)'
const ACCENT_GLOW = 'rgba(163, 114, 32,0.1)'

// ── FeaturedStoryCard ─────────────────────────────────────────────────────────

function FeaturedStoryCard({
  story,
  featured,
}: {
  story: (typeof FEATURED)[number]
  featured?: boolean
}) {
  return (
    <article
      className="overflow-hidden rounded-2xl"
      style={{
        border: featured
          ? '1px solid rgba(163, 114, 32,0.4)'
          : '1px solid #ede7dd',
        background: 'var(--surface-page)',
        boxShadow: featured
          ? '0 0 0 1px rgba(163, 114, 32,0.08), 0 20px 50px rgba(36, 31, 26,0.12)'
          : '0 1px 2px rgba(36, 31, 26,0.04), 0 20px 50px rgba(36, 31, 26,0.08)',
      }}
    >
      <div className="grid sm:grid-cols-[180px_1fr]">
        <div className="relative min-h-[220px] sm:min-h-[240px] overflow-hidden">
          <Image
            src={story.image}
            alt={`${story.name} before and after`}
            fill
            sizes="(max-width: 640px) 90vw, 180px"
            className="object-cover object-top"
            loading="lazy"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                'linear-gradient(to top, rgba(36, 31, 26,0.3) 0%, transparent 40%)',
            }}
          />
        </div>

        <div className="flex flex-col justify-center p-6">
          {featured && (
            <span
              className="mb-3 inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-[5px] text-[length:var(--fs-3xs)] font-bold uppercase tracking-[var(--ls-caps)]"
              style={{
                background: 'var(--p-subtle)',
                border: '1px solid var(--p-border)',
                color: ACCENT_LIGHT,
              }}
            >
              Featured story
            </span>
          )}

          <p className="mb-1 text-[length:var(--fs-2xs)] font-bold tracking-[var(--ls-heading)] text-[var(--t1)]">
            {story.name}{' '}
            <span className="font-medium text-[var(--t3)]">· {story.meta}</span>
          </p>

          <p className="mb-3 text-[length:var(--fs-3xs)] font-medium leading-[var(--lh-tight)]" style={{ color: ACCENT_LIGHT }}>
            {story.result}
          </p>

          <p className="text-[length:var(--fs-3xs)] italic leading-[var(--lh-body)] text-[var(--t2)]">
            &ldquo;{story.quote}&rdquo;
          </p>
        </div>
      </div>
    </article>
  )
}

// ── ProofCard ─────────────────────────────────────────────────────────────────

function ProofCard({
  card,
  isMobile = false,
  ariaHidden = false,
  verbatim = false,
}: {
  card: ProofCard
  isMobile?: boolean
  verbatim?: boolean
  // Marquee clone copies are presentation-only — hide them from the
  // accessibility tree so screen readers announce each client exactly once.
  ariaHidden?: boolean
}) {

  return (
    /* NO `proof-card` CLASS HERE. That class (globals.css) redefines --t1/--t2
       for a card painted WHITE. This article paints itself with
       `--surface-page`, which inside `.band-deep` resolves to #0f0e0c — so the
       class was handing a near-black card the text colours of a white one.
       The headline below rendered #0b1120 on #0f0e0c: a contrast ratio of
       1.02:1, i.e. invisible, on every one of these cards, live, for weeks.
       Without the class the band's own dark-surface tokens apply and --t1 is
       #e8e6e1. If this card is ever given a light background again, add the
       class back in the same commit that does it — not before. */
    <article
      aria-hidden={ariaHidden || undefined}
      className="group flex flex-col overflow-hidden"
      style={{
        width: isMobile ? 'clamp(300px, 90vw, 420px)' : '350px',
        flexShrink: 0,
        borderRadius: 'var(--r-md)',
        border: '1px solid #ede7dd',
        background: 'var(--surface-page)',
        // One shadow, not two stacked 60/120px blurs — blur radius is the
        // single most expensive thing to composite; ~half the paint cost per
        // card. Hover animates transform ONLY (GPU-cheap), never box-shadow.
        boxShadow:
          '0 1px 2px rgba(36, 31, 26,0.04), 0 26px 54px -14px rgba(36, 31, 26,0.12)',
        transition: 'transform 0.45s cubic-bezier(0.16, 1, 0.3, 1)',
      }}
      onMouseEnter={(e) => {
        const el = e.currentTarget as HTMLElement
        el.style.transform = 'translateY(-8px) scale(1.012)'
      }}
      onMouseLeave={(e) => {
        const el = e.currentTarget as HTMLElement
        el.style.transform = 'translateY(0) scale(1)'
      }}
    >
      {/* ── The claim, then the evidence ──────────────────────────────────
          STILL NO BADGES. The pills that used to sit here — "TSH Improved",
          "Metabolism Fixed" — were our own labels printed ON somebody's real
          message, which is what makes real evidence look staged.

          What sits here instead is HER sentence, not ours: `headline` is the
          line she wrote, read straight off the screenshot below it. Saying it
          once in type, above, makes a wall of small screenshots scannable
          without editorialising a single one of them — and it gives all three
          proof blocks the same anatomy: claim, then evidence, then who. */}
      <div className="px-5 pt-6 text-center">
        <h3 className="mx-auto mb-0 max-w-[var(--measure-caption)] text-[length:var(--fs-lg)] font-bold leading-[var(--lh-heading)] tracking-[var(--ls-heading)] text-[var(--t1)]">
          {verbatim && card.quote ? <>&ldquo;{card.quote}&rdquo;</> : card.headline}
        </h3>
      </div>

      {/* ── Screenshot ── */}
      <div
        className="relative overflow-hidden mx-3 mt-5"
        style={{
          aspectRatio: '9 / 15',
          borderRadius: 'var(--r-md)',
          background: '#fdf6e4',
          border: '1px solid #ede7dd',
          boxShadow:
            'inset 0 1px 0 rgba(255,255,255,0.7), 0 6px 20px rgba(36, 31, 26,0.08)',
        }}
      >
        <Image
          src={card.image}
          alt={`WhatsApp screenshot, ${verbatim && card.quote ? card.quote : card.headline} (${card.client})`}
          fill
          sizes="(max-width: 767px) 90vw, 350px"
          className="object-contain z-0"
          draggable={false}
          loading="lazy"
        />
      </div>

      {/* ── Caption ─────────────────────────────────────────────────────────
          One plain line. The coloured circle with her first initial that used
          to sit beside it was a placeholder pretending to be a portrait — the
          single most recognisable template component there is, and on a page
          whose whole claim is that this is real, a fake avatar is an odd thing
          to put next to a real name. */}
      <div className="px-5 pb-5 pt-4 mt-auto">
        <p className="m-0 text-[length:var(--fs-3xs)] leading-[var(--lh-tight)] pt-3" style={{ borderTop: '1px solid #efe8db', color: 'var(--t2)' }}>
          {card.client}
        </p>
      </div>
    </article>
  )
}

// ── PremiumProofCard (/decode only) ───────────────────────────────────────────
// 6-Dec-2026, docs/decode-premium-plan-2026-12-06.md §4.7; phase 2 the same
// day. The same three parts in the same order (her line, the screenshot, who
// sent it), in the page's one card style. Her line keeps every word; one
// phrase of it, copied out of the quote (`mark`), sits on the ads' yellow
// marker. The screenshot sits in a phone drawn in CSS: every phone is the
// same size, and the picture is cropped from the top (object-cover,
// object-top) so the phone shows her first messages. The image file is never
// edited and nothing is printed on it. Every colour and size lives in
// app/decode/premium/whatsapp.css.

/** Her quote with its one marked phrase; the quote alone if `mark` is not in it. */
export function MarkedQuote({ quote, mark }: { quote: string; mark?: string }) {
  const at = mark ? quote.indexOf(mark) : -1
  if (!mark || at < 0) return <>{quote}</>
  return (
    <>
      {quote.slice(0, at)}
      <mark className="wa-card__mark">{mark}</mark>
      {quote.slice(at + mark.length)}
    </>
  )
}

function PremiumProofCard({
  card,
  verbatim,
  index,
}: {
  card: ProofCard
  verbatim: boolean
  index: number
}) {
  const line = verbatim && card.quote ? card.quote : card.headline
  // "Shariya Sultana · Thyroid client": her name, then what she is, on one line.
  const [name, ...rest] = card.client.split(' · ')
  const role = rest.join(' · ')
  return (
    // Reveal: each card rises as it comes into view (side by side on a wide
    // screen, 90ms apart: --wa-i), then its yellow marker draws across the
    // phrase. Timings live in whatsapp.css. Reduced motion shows the finished
    // card at once.
    <Reveal as="article" className="wa-card" style={{ '--wa-i': index } as CSSProperties}>
      <h3 className="wa-card__quote">
        {verbatim && card.quote ? (
          <>
            &ldquo;
            <MarkedQuote quote={card.quote} mark={card.mark} />
            &rdquo;
          </>
        ) : (
          card.headline
        )}
      </h3>
      <div className="wa-card__phone">
        <div className="wa-card__screen">
          <Image
            src={card.image}
            alt={`WhatsApp screenshot, ${line} (${card.client})`}
            fill
            sizes="(max-width: 767px) min(86vw, 340px), 300px"
            className="wa-card__img"
            draggable={false}
            loading="lazy"
          />
        </div>
      </div>
      <p className="wa-card__client">
        <span className="wa-card__name">{name}</span>
        {role && (
          <>
            {' '}
            <span className="wa-card__role">{role}</span>
          </>
        )}
      </p>
    </Reveal>
  )
}

// ── Section ───────────────────────────────────────────────────────────────────

/**
 * `hideCta`: render the screenshots without the closing SectionCta. /decode
 * reuses this proof block and carries its own buttons to the quiz, so it hides
 * this one. Default false — the home page keeps its button.
 *
 * `premium` (6-Dec-2026, /decode only): the premium look. No ambient glows,
 * the band's own ground shows through, a sentence-case heading (same words,
 * case only), and PremiumProofCard in a stack (one column on phones, one row
 * of three on wide screens; never a carousel). Default false = the home page's
 * output exactly as it was.
 */
export default function WhatsappProofSection({
  hideCta = false,
  limit,
  verbatim = false,
  premium = false,
}: { hideCta?: boolean; limit?: number; verbatim?: boolean; premium?: boolean } = {}) {
  // `limit`: /decode shows three screenshots, not eight. Proof works by
  // accumulation up to a point and then stops — a woman deciding whether to
  // book the call is convinced by six proof units or she is gone, and the page was
  // carrying twenty-two. Cutting the count is what shortens the page; cutting
  // the ARGUMENT would cost a sale. Default undefined = all of them, so the
  // home page is unchanged.
  const cards = typeof limit === "number" ? ALL_CARDS.slice(0, limit) : ALL_CARDS
  if (premium) {
    // No `cv-auto` here: content-visibility skipped painting these cards in
    // full-page captures, and with three cards it saves next to nothing.
    return (
      <section className="wa-proof" aria-labelledby="whatsapp-proof-heading">
        <div className="wa-proof__head container-default">
          {/* The page's section system (base.css): a two-word pill, then the
              title with one red word. The homepage keeps its own label. */}
          <Reveal as="p" className="section-label">
            Client messages
          </Reveal>
          <Reveal
            as="h2"
            id="whatsapp-proof-heading"
            delay={0.08}
            className="section-title mx-auto text-balance"
          >
            What they sent <span className="decode-gold">afterwards</span>.
          </Reveal>
        </div>
        <div className="wa-proof__grid">
          {cards.map((card, i) => (
            <PremiumProofCard key={card.id} card={card} verbatim={verbatim} index={i} />
          ))}
        </div>
        {!hideCta && (
          <div className="container-default">
            <SectionCta
              variant="primary"
              className="mx-auto mt-12 max-w-sm"
              buttonClassName=""
              label="Schedule My 1-1 Thyroid Consultation"
              sublabel="Free · 60 minutes · one to one"
              ariaLabel="Schedule my 1-1 thyroid fat loss session"
              location="transformations"
            />
          </div>
        )}
      </section>
    )
  }
  return (
    // White is mandatory here: WhatsApp green against a yellow wash plus a red
    // CTA makes a red-yellow-green traffic light, on the calmest section of the
    // page. Keep yellow at least 32px clear of every screenshot.
    <section
      className="cv-auto section-pad-tight relative overflow-hidden"
      style={{ background: 'var(--bg-page)' }}
      aria-labelledby="whatsapp-proof-heading"
    >
      {/* ── Ambient background glows ──────────────────────────────────────── */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute left-1/2 top-[-6%] h-[min(70vw,420px)] w-[min(70vw,420px)] -translate-x-1/2 rounded-full"
          style={{
            background: `radial-gradient(circle, rgba(163, 114, 32,0.05) 0%, transparent 70%)`,
            filter: 'blur(100px)',
          }}
        />
        <div
          className="absolute left-[8%] top-[30%] h-[260px] w-[260px] rounded-full"
          style={{
            background: `radial-gradient(circle, rgba(184, 50, 43,0.04) 0%, transparent 70%)`,
            filter: 'blur(80px)',
          }}
        />
        <div
          className="absolute right-[6%] bottom-[14%] h-[240px] w-[240px] rounded-full"
          style={{
            background: `radial-gradient(circle, rgba(163, 114, 32,0.04) 0%, transparent 70%)`,
            filter: 'blur(70px)',
          }}
        />
      </div>

      <div className="relative z-10">

        {/* ── Section header ──────────────────────────────────────────────── */}
        <div className="container-default mb-12 text-center">
          <Reveal as="p" className="section-label">
            Unedited screenshots
          </Reveal>
          <Reveal
            as="h2"
            id="whatsapp-proof-heading"
            delay={0.12}
            className="section-title mx-auto text-balance"
            style={{ maxWidth: "20ch" }}
          >
            What They Sent Afterwards.
          </Reveal>
        </div>


        {/* ── ALL BREAKPOINTS: one curated snap gallery ─────────────────────
            Replaces the desktop double-marquee. The marquee animated ~28
            image cards (originals + seamless-loop clones) with stacked
            60/120px blur shadows FOREVER — the single biggest source of
            scroll jank on the page. A draggable snap rail renders each
            client once, only paints on interaction, and matches the
            approved design's "screenshots casually laid down" look. */}
        {/* The two edge fades that used to sit here were scroll hints for the
            rail. There is no horizontal scroll any more, and they painted
            --bg-section (lemon wash) across a section that is deliberately
            white, so they are gone rather than recoloured. */}
        <div className="relative">
          <div
            className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6"
            style={{ padding: '14px 1.25rem 22px' }}
          >
            {cards.map((card) => (
              // Straight, not tilted (owner call): these cards contain real
              // screenshots of readable chat text, and rotation makes that
              // text visibly crooked. The tilt suited empty placeholders in
              // the prototype; it fights legibility with actual content.
              <div key={card.id}>
                <ProofCard card={card} isMobile verbatim={verbatim} />
              </div>
            ))}
          </div>
        </div>
        {cards.length === ALL_CARDS.length && (
          <p
            className="mt-3 text-center text-[length:var(--fs-3xs)] font-semibold uppercase tracking-[var(--ls-caps)]"
            style={{ color: 'var(--t5)' }}
          >
            Swipe to see more ›
          </p>
        )}

        {/* THE single stack CTA — the one conversion point after the whole
            proof stack (moved here from the removed More Than Fat Loss
            section; hero + sticky bar are the other two touchpoints). */}
        <div className="container-default">
          {!hideCta && (
            <SectionCta
              variant="primary"
              className="mx-auto mt-12 max-w-sm"
              buttonClassName=""
              label="Schedule My 1-1 Thyroid Consultation"
              sublabel="Free · 60 minutes · one to one"
              ariaLabel="Schedule my 1-1 thyroid fat loss session"
              location="transformations"
            />
          )}
        </div>

      </div>
    </section>
  )
}
