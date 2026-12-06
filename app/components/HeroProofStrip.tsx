"use client";

import CountUp from "./CountUp";

import Image from "next/image";
import { Fragment } from "react";

// Hero social-proof strip: the 100+ claim + four client claims.
// No headshots exist in the repo (only WhatsApp screenshots and full-body
// composites), so avatars render INITIALS on a --p-tint fill; the img slot is
// wired so a real portrait can be dropped in later without touching layout.
// Never use stock photos here — consent/advertising-standards problem.
type ProofAvatar = { initials: string; name: string; claim: string; img?: string };

// Claims match SocialProof.tsx exactly. Heenal's photo is her REAL portrait
// (cropped from her own story graphic). The other three render initials until
// real client photos land at public/avatars/{priya-r,divya-m,shariya-s}.jpg —
// set `img` and they drop straight in. Never stock faces.
const PROOF: ProofAvatar[] = [
  { initials: "PR", name: "Priya R.", claim: "Lost 4.5 kg in 6 weeks" },
  { initials: "DM", name: "Divya M.", claim: "Lost 6 kg in 10 weeks" },
  { initials: "HS", name: "Heenal S.", claim: "Lost 15 kg in 90 days", img: "/avatars/heenal-s.jpg" },
  { initials: "SS", name: "Shariya S.", claim: "More energy, TSH is in range" },
];

/* The laurel wreath that used to flank this number is gone.
   It was drawn here, not stock, so it was honest — but the laurel is the
   award-badge motif every template funnel reaches for, and a motif that
   appears on ten thousand pages signifies nothing on the eleven-thousandth.
   What is left is the number itself, set in the display face between two
   hairlines: the same claim, carrying the page's own typography instead of
   borrowed iconography. Rules, not leaves. */
function Rule() {
  return (
    <span
      aria-hidden="true"
      className="block h-px w-10 shrink-0 sm:w-12"
      style={{ background: "linear-gradient(90deg, transparent, var(--p-border), transparent)" }}
    />
  );
}

function Avatar({ a }: { a: ProofAvatar }) {
  if (a.img) {
    return (
      <span className="relative block h-[36px] w-[36px] shrink-0 overflow-hidden rounded-full ring-1 ring-[var(--p-border)] sm:h-[42px] sm:w-[42px]">
        <Image src={a.img} alt={a.name} fill sizes="42px" className="object-cover" />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full text-[length:var(--fs-2xs)] font-medium text-[var(--p300)] ring-1 ring-[var(--p-border)] sm:h-[42px] sm:w-[42px] sm:text-[length:var(--fs-2xs)]"
      style={{ background: "var(--p-tint)" }}
    >
      {a.initials}
    </span>
  );
}

/**
 * `claimsOnly`: /decode renders the 100+ block WITHOUT the four client
 * quotes. Those quotes are four of the twenty-two separate proof units that
 * page was carrying, and they are the weakest four — a name, an initial and a
 * number, above four full transformation composites saying the same thing with
 * faces. The number stays: it is the "100+ thyroid women coached" claim (C16), which
 * is the one proof statement the hero cannot do without. Default false, so the
 * home page is unchanged.
 */
export default function HeroProofStrip({
  claimsOnly = false,
  countUp = false,
  face = "",
  faces = [],
  premium = false,
}: {
  claimsOnly?: boolean;
  countUp?: boolean;
  face?: string;
  faces?: readonly string[];
  /** /decode premium look (docs/decode-premium-plan-2026-12-06.md). Styled
   *  only by app/decode/premium/hero-media.css. Default false: every other
   *  caller renders exactly what it did before. */
  premium?: boolean;
} = {}) {
  if (premium) {
    return (
      <PremiumStrip claimsOnly={claimsOnly} countUp={countUp} face={face} faces={faces} />
    );
  }
  return (
    // All five items visible on a 390px screen with NO horizontal scrolling —
    // the old row overflowed, cutting quotes mid-word ("Lost 4.5 …") unless
    // she swiped, and most visitors never swipe. Mobile: the claim on top,
    // quotes in a compact 2x2 grid (keeps the hero short so the CTA stays
    // reachable). sm+: the original single centred row.
    <div className="container-default mt-[36px] sm:mt-[44px]">
      <div role="list" aria-label="Client results" className="flex flex-col items-center gap-4 sm:flex-row sm:justify-center sm:gap-6">
        {/* The 100+ claim */}
        <div role="listitem" className="flex shrink-0 flex-col items-center">
          <div className="flex items-center gap-3">
            {/* /decode only: the coach's face where the left rule was, same
                height, so the hero button does not move (Cialdini: liking). */}
            {face ? (
              <span className="flex shrink-0 items-center">
                <Image
                  src={face}
                  alt="Coach Swapnil"
                  width={44}
                  height={44}
                  priority
                  className="relative z-10 h-11 w-11 rounded-full object-cover"
                  style={{ boxShadow: "0 0 0 2px #ffffff, 0 0 0 3px var(--p-border)" }}
                />
                {/* Clients he coached, cropped from their own published after
                    photos (TransformationWall), stacked behind him. */}
                {faces.map((src, n) => (
                  <Image
                    key={src}
                    src={src}
                    alt=""
                    width={40}
                    height={40}
                    className="-ml-3 h-10 w-10 rounded-full object-cover"
                    style={{ zIndex: 9 - n, position: "relative", boxShadow: "0 0 0 2px #ffffff" }}
                  />
                ))}
              </span>
            ) : (
              <Rule />
            )}
            <div data-tabular className="text-[length:var(--fs-2xl)] font-bold leading-[var(--lh-display)] tracking-[var(--ls-display)] text-[var(--p300)]" style={{ fontFamily: "var(--font-display), Georgia, serif" }}>
              {countUp ? <CountUp value={100} suffix="+" /> : "100+"}
            </div>
            <Rule />
          </div>
          <div className="mt-2 text-[length:var(--fs-3xs)] uppercase leading-[var(--lh-tight)] tracking-[var(--ls-caps)] text-[var(--t2)] sm:text-[length:var(--fs-2xs)]">
            Thyroid Women Coached
          </div>
        </div>

        {/* Quotes — 2x2 grid on mobile, inline row from sm up */}
        {!claimsOnly && <ProofQuotes />}
      </div>
    </div>
  );
}

function ProofQuotes() {
  return (
    <div className="grid w-full grid-cols-2 gap-x-3 gap-y-3 sm:flex sm:w-auto sm:items-center sm:gap-6">
      {PROOF.map((a) => (
        <Fragment key={a.initials}>
          <span aria-hidden="true" className="hidden h-12 w-px shrink-0 bg-[var(--b-soft)] sm:block" />
          <div role="listitem" className="flex min-w-0 items-center gap-2 sm:shrink-0 sm:gap-3">
            <Avatar a={a} />
            <div className="min-w-0 sm:max-w-[150px]">
              <p className="text-[length:var(--fs-3xs)] leading-[var(--lh-heading)] text-[var(--t1)] sm:text-[length:var(--fs-2xs)] sm:leading-[var(--lh-tight)]">&ldquo;{a.claim}&rdquo;</p>
              <p className="mt-0.5 truncate text-[length:var(--fs-3xs)] font-medium text-[var(--p400)] sm:text-[length:var(--fs-3xs)]">&ndash; {a.name}</p>
            </div>
          </div>
        </Fragment>
      ))}
    </div>
  );
}

/**
 * /decode premium stat tiles (6-Dec-2026, phase 1, from the Fittr study).
 * Three true numbers, each on a white card in the page's one card style, in
 * one full-width row of equal tiles under the hero copy. Every size and colour
 * lives in app/decode/premium/stats.css.
 *
 * - 100+ is the count claim (C16). 5 years and the four certificates (ACE,
 *   INFS, AIHM, AHA BLS) are his own words in the /decode VSL and CoachIntro.
 * - The server renders the final numbers. With `countUp`, CountUp's premium
 *   mode counts only a number that was still below the screen when the script
 *   ran, holds each number's final width while it counts, and never moves
 *   under reduced motion.
 * - His photo and three client faces stay as one small left-aligned row
 *   above the tiles (hero-media.css), so his face is still on the first screen.
 * - Screen readers get one plain phrase per tile (the visual number is hidden
 *   from them, since CountUp's aria-label sits on a plain span).
 */
type HeroStat = { value: number; suffix?: string; unit?: string; label: string };

const HERO_STATS: readonly HeroStat[] = [
  { value: 100, suffix: "+", label: "Thyroid women coached" },
  { value: 5, unit: "years", label: "Coaching thyroid clients" },
  { value: 4, label: "Certifications" },
];

function PremiumStrip({
  claimsOnly,
  countUp,
  face,
  faces,
}: {
  claimsOnly: boolean;
  countUp: boolean;
  face: string;
  faces: readonly string[];
}) {
  return (
    <div className="container-default hero-proof">
      {face ? (
        <span className="hero-proof__faces">
          <span className="hero-proof__avatar hero-proof__avatar--coach">
            <Image
              src={face}
              alt="Coach Swapnil"
              width={192}
              height={192}
              preload
              className="hero-proof__coach-img"
            />
          </span>
          {faces.map((src) => (
            <span key={src} className="hero-proof__avatar hero-proof__avatar--client">
              <Image src={src} alt="" width={40} height={40} loading="eager" />
            </span>
          ))}
        </span>
      ) : null}
      <div role="list" aria-label="Coach's record" className="hero-stats">
        {HERO_STATS.map((s) => (
          <div key={s.label} role="listitem" className="hero-stat decode-card">
            <span className="hero-stat__num" aria-hidden="true">
              {countUp ? <CountUp value={s.value} suffix={s.suffix} premium /> : `${s.value}${s.suffix ?? ""}`}
              {s.unit ? <span className="hero-stat__unit">{s.unit}</span> : null}
            </span>
            <span className="sr-only">{`${s.value}${s.suffix ?? ""}${s.unit ? ` ${s.unit}` : ""}`}</span>
            <span className="hero-stat__label">{s.label}</span>
          </div>
        ))}
      </div>
      {!claimsOnly && <ProofQuotes />}
    </div>
  );
}
