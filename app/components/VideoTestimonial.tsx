"use client";

import { useRef, useState, useCallback, useEffect } from "react";
import Reveal from "./Reveal";

// ── Video sources ───────────────────────────────────────────────────────────
// Served from the R2 bucket `thyroid-media` (20-Sep-2026), not from /public:
// these three files were 22 MB of the repo, shipped with every deploy and
// served by the Worker's asset store. The emoji filenames went with them —
// the R2 keys are plain ASCII, so no percent-encoding is needed any more.
// Posters stay local: they are small and must paint before anything streams.

import { MEDIA_BASE } from "./HeroVideo";

const SRCS = {
  kshama: `${MEDIA_BASE}/videos/kshama-handa-2-weeks.mp4`,
  fathima: `${MEDIA_BASE}/videos/fathima-2-weeks.mp4`,
  rashmi: `${MEDIA_BASE}/videos/rashmi-3-weeks.mp4`,
};

// ── Poster images ───────────────────────────────────────────────────────────
// Lightweight first-frame stills extracted from each video (keeps the 9:16
// card looking intentional before play and prevents layout shift with
// preload="none").
const POSTERS = {
  kshama: "/videos/posters/kshama.jpg",
  fathima: "/videos/posters/fathima.jpg",
  rashmi: "/videos/posters/rashmi.jpg",
};

// ── Data ──────────────────────────────────────────────────────────────────────

type Story = {
  id: string;
  src: string;
  poster: string;
  featured?: boolean;
  name: string;
  role: string;
  headline: string;
  subtext: string;
  // `caption` is the ONE line under each card. It replaced a three-cell stats
  // bar — "Age 55 · Client", "2 Wks · To Results", "4.2 kg · Lost" — because
  // chipped metrics on a video thumbnail are an infomercial device, and the
  // video is the evidence. Everything in it was already in `name` and `role`.
  caption: string;
  /** /decode premium only (6-Dec-2026). `headline` with the same words in
   *  sentence case: the premium page sets every heading in sentence case. */
  headlineSentence: string;
  /** /decode premium only. The video's real shape, read from the files with
   *  ffprobe on 6-Dec-2026 (Kshama 720x720, the other two 1280x720). The
   *  homepage's strict 9:16 box letterboxes all three, which is why their
   *  posters looked like black boxes with a strip in the middle (F8). */
  aspect: "1 / 1" | "16 / 9";
};

const STORIES: Story[] = [
  {
    id: "kshama",
    src: SRCS.kshama,
    poster: POSTERS.kshama,
    featured: true,
    name: "Kshama Handa",
    role: "Age 55 · Partial Thyroidectomy",
    headline: "Half My Thyroid Was Removed. Nothing Worked Until This.",
    subtext:
      "After years of failed methods and coaches who didn't understand her condition, Kshama finally started seeing real results.",
    caption: "Kshama Handa · 55 · partial thyroidectomy",
    headlineSentence: "Half my thyroid was removed. Nothing worked until this.",
    aspect: "1 / 1",
  },
  {
    id: "fathima",
    src: SRCS.fathima,
    poster: POSTERS.fathima,
    name: "Fathima P.",
    role: "Thyroid Coaching Client",
    headline: "I Thought My Body Was Just Broken.",
    subtext:
      "Within 2 weeks, her energy returned and confidence shifted for the first time in years.",
    caption: "Fathima P. · thyroid coaching client",
    headlineSentence: "I thought my body was just broken.",
    aspect: "16 / 9",
  },
  {
    id: "rashmi",
    src: SRCS.rashmi,
    poster: POSTERS.rashmi,
    name: "Rashmi D.",
    role: "Hypothyroid Client",
    headline: "I Was Trying Everything. My Weight Wouldn't Move.",
    subtext:
      "Then her specific thyroid blockers were finally identified correctly, and everything changed in 3 weeks.",
    caption: "Rashmi D. · hypothyroid client",
    headlineSentence: "I was trying everything. My weight wouldn't move.",
    aspect: "16 / 9",
  },
];

// Motion variants removed with framer-motion. The fade-up timing they
// described now lives in the .reveal rule in globals.css, and the stagger is
// a per-child transitionDelay passed to <Reveal delay={...}>.

// ── VideoCard ─────────────────────────────────────────────────────────────────

function VideoCard({
  story,
  setVideoRef,
  onPlay,
  premium = false,
}: {
  story: Story;
  setVideoRef: (el: HTMLVideoElement | null) => void;
  onPlay: () => void;
  premium?: boolean;
}) {
  const localRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [muted, setMuted] = useState(false);
  // Defer the source until the card is about to scroll into view, so the
  // browser does no network work for this section on initial mobile load.
  const [nearViewport, setNearViewport] = useState(false);

  useEffect(() => {
    if (nearViewport) return;
    const el = containerRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNearViewport(true);
          io.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [nearViewport]);

  const refCallback = useCallback(
    (el: HTMLVideoElement | null) => {
      localRef.current = el;
      setVideoRef(el);
    },
    // setVideoRef is a stable inline arrow — intentionally omitted
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Toggle sound without pausing/restarting playback. The actual `muted`
  // state is driven by the video's volumechange event so it always reflects
  // reality (e.g. when sound-on play is blocked and falls back to muted).
  const toggleMute = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    const v = localRef.current;
    if (!v) return;
    v.muted = !v.muted;
  }, []);

  const handleClick = useCallback(() => {
    const v = localRef.current;
    if (!v) return;

    if (playing) {
      v.pause();
      return;
    }

    // Attempt to play with sound; fall back to muted if browser blocks it
    v.muted = false;
    v
      .play()
      .then(() => {
        onPlay();
        setPlaying(true);
      })
      .catch(() => {
        if (!localRef.current) return;
        localRef.current.muted = true;
        localRef.current
          .play()
          .then(() => {
            onPlay();
            setPlaying(true);
          })
          .catch(() => {});
      });
  }, [playing, onPlay]);

  return (
    <Reveal
      as="article"
      className={
        premium
          ? `vt-p-card relative flex flex-col overflow-hidden${story.featured ? " vt-p-card--featured" : ""}`
          : "vt-card group relative flex flex-col overflow-hidden rounded-2xl"
      }
      // /decode premium: the card is a flat tone step on the night band
      // (proof.css), with no outline, no glow and no resting shadow.
      style={
        premium
          ? undefined
          : {
              background: "var(--bg-elevated)",
              border: story.featured
                ? "1px solid rgba(163, 114, 32,0.4)"
                : "1px solid #ede7dd",
              boxShadow: story.featured
                ? "0 0 0 1px rgba(163, 114, 32,0.08), 0 24px 60px rgba(36, 31, 26,0.12)"
                : "0 1px 2px rgba(36, 31, 26,0.04), 0 16px 48px rgba(36, 31, 26,0.09)",
            }
      }
    >
      {/* Featured badge */}
      {story.featured && (
        <div
          className="absolute left-3 top-3 z-20 hidden"
          aria-hidden
        />
      )}

      {/* The claim, above the video and in the same place on every card — the
          same anatomy as the transformation and WhatsApp cards, so the three
          proof blocks read as one system rather than three components. It is
          her own line, transcribed from the video. */}
      {premium ? (
        <div className="vt-p-head">
          <h3 className="vt-p-headline">{story.headlineSentence}</h3>
        </div>
      ) : (
        <div className="px-5 pb-1 pt-6 text-center">
          <h3 className="mx-auto mb-0 max-w-[var(--measure-caption)] text-[length:var(--fs-lg)] font-bold leading-[var(--lh-heading)] tracking-[var(--ls-heading)] text-[var(--t1)]">
            {story.headline}
          </h3>
        </div>
      )}

      {/* ── Video container — strict 9:16 ── */}
      <div
        ref={containerRef}
        className={
          premium
            ? "vt-p-media relative w-full cursor-pointer overflow-hidden"
            : "relative w-full cursor-pointer overflow-hidden"
        }
        // Premium: the box takes the video's own shape, so the poster fills
        // it edge to edge instead of floating in black.
        style={
          premium
            ? { aspectRatio: story.aspect }
            : { aspectRatio: "9 / 16", background: "#08070f" }
        }
        onClick={handleClick}
        role="button"
        aria-label={`Play story: ${story.name}`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleClick();
          }
        }}
      >
        <video
          ref={refCallback}
          src={nearViewport ? story.src : undefined}
          poster={story.poster}
          preload="none"
          playsInline
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            if (localRef.current) localRef.current.currentTime = 0;
          }}
          onWaiting={() => setBuffering(true)}
          onCanPlay={() => setBuffering(false)}
          onPlaying={() => setBuffering(false)}
          onVolumeChange={() => {
            if (localRef.current) setMuted(localRef.current.muted);
          }}
          className="absolute inset-0 h-full w-full"
          style={{ objectFit: "contain" }}
          aria-label={`Client story video: ${story.name}`}
        />

        {/* Bottom cinematic gradient. Not on /decode premium: nothing sits at
            the bottom of the frame there, and that page uses no gradients. */}
        {!premium && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5"
            style={{
              background:
                "linear-gradient(to top, rgba(8,7,15,0.92) 0%, rgba(8,7,15,0.45) 50%, transparent 100%)",
            }}
            aria-hidden
          />
        )}

        {/* /decode premium: a flat, even scrim while the video waits, and one
            solid pill. The old label was white at 45% over a moving picture,
            about 2:1 (F38); wine on cream is about 15:1 on any frame. */}
        {premium && !playing && !buffering && (
          <div className="vt-p-overlay absolute inset-0 flex items-center justify-center">
            <span className="vt-p-play">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path d="M7 4.5v15l12-7.5L7 4.5z" fill="currentColor" />
              </svg>
              Watch story
            </span>
          </div>
        )}

        {/* Play / pause overlay */}
        {!premium && !playing && !buffering && (
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <div
              className="vt-pop flex h-[68px] w-[68px] items-center justify-center rounded-full transition-transform duration-200 group-hover:scale-110 active:scale-95"
              style={{
                background: "rgba(163, 114, 32,0.35)",
                border: "1.5px solid rgba(255,255,255,0.55)",
                boxShadow: "0 0 48px rgba(163, 114, 32,0.35), inset 0 1px 0 rgba(255,255,255,0.12)",
                backdropFilter: "blur(12px)",
              }}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path d="M7.5 4.5l11 7.5-11 7.5V4.5z" fill="rgba(255,255,255,0.92)" />
              </svg>
            </div>
            <p className="mt-3 text-[length:var(--fs-3xs)] font-semibold uppercase tracking-[var(--ls-caps)] text-white/45">
              Watch Story
            </p>
          </div>
        )}

        {/* Mute / unmute toggle — appears once playing, toggles sound only */}
        {playing && (
          <button
            type="button"
            onClick={toggleMute}
            onKeyDown={(e) => {
              // Prevent Enter/Space from bubbling to the card's play handler
              if (e.key === "Enter" || e.key === " ") e.stopPropagation();
            }}
            aria-label={muted ? "Unmute video" : "Mute video"}
            className={
              premium
                ? "vt-p-mute absolute right-3 top-3 z-20 flex items-center justify-center rounded-full"
                : "absolute right-3 top-3 z-20 flex h-9 w-9 items-center justify-center rounded-full transition-transform duration-200 hover:scale-110 active:scale-95"
            }
            // Premium: 44px, solid, no blur (proof.css).
            style={
              premium
                ? undefined
                : {
                    background: "rgba(0,0,0,0.55)",
                    border: "1px solid rgba(255,255,255,0.3)",
                    backdropFilter: "blur(8px)",
                  }
            }
          >
            {muted ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M11 5 6 9H3v6h3l5 4V5z"
                  fill="rgba(255,255,255,0.92)"
                />
                <path
                  d="m16 9 5 6m0-6-5 6"
                  stroke="rgba(255,255,255,0.92)"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M11 5 6 9H3v6h3l5 4V5z"
                  fill="rgba(255,255,255,0.92)"
                />
                <path
                  d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12"
                  stroke="rgba(255,255,255,0.92)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  fill="none"
                />
              </svg>
            )}
          </button>
        )}

        {/* Buffering spinner */}
        {buffering && (
          <div className="absolute inset-0 flex items-center justify-center" aria-hidden>
            <div
              className="h-10 w-10 rounded-full border-2"
              style={{
                borderColor: "rgba(255,255,255,0.15)",
                borderTopColor: "rgba(163, 114, 32,0.85)",
                animation: "vt-spin 0.8s linear infinite",
              }}
            />
          </div>
        )}

        {/* The "Real Client Story" and "Featured Story" pills that used to
            float over every thumbnail are gone. A label that appears on every
            card distinguishes no card, and both were asserting authenticity
            rather than showing it — which reads as the opposite. */}
      </div>

      {/* ── Caption ──────────────────────────────────────────────────────
          One line. Was a three-cell stats bar plus an initial-in-a-circle
          standing in for a photograph we do not have. */}
      {premium ? (
        <div className="vt-p-foot">
          <p className="vt-p-caption">{story.caption}</p>
        </div>
      ) : (
        <div className="px-5 pb-5 pt-4">
          <p className="m-0 text-[length:var(--fs-2xs)] leading-[var(--lh-tight)]" style={{ color: "var(--t2)" }}>
            {story.caption}
          </p>
        </div>
      )}
    </Reveal>
  );
}

// ── Main section ──────────────────────────────────────────────────────────────

/** `compact`: drops the "Video testimonials" line under the heading — the cards
 *  are visibly videos. The stories are never touched. Default off.
 *
 *  `premium`: /decode's premium look (6-Dec-2026, docs/decode-premium-plan-
 *  2026-12-06.md), styled in app/decode/premium/proof.css for the deep wine
 *  band. No glows, sentence-case headings, each video in its own shape with a
 *  real poster, a solid "Watch story" pill. Default off, so the homepage
 *  renders exactly what it did. */
export default function VideoTestimonial({
  compact = false,
  premium = false,
}: { compact?: boolean; premium?: boolean } = {}) {
  const videoRefs = useRef<(HTMLVideoElement | null)[]>([]);

  const handlePlay = useCallback((playedIdx: number) => {
    videoRefs.current.forEach((v, i) => {
      if (v && i !== playedIdx) v.pause();
    });
  }, []);

  return (
    <section
      className={`cv-auto section-pad-tight bg-[var(--bg-page)] relative overflow-hidden${premium ? " vt-premium" : ""}`}
      aria-labelledby="testimonial-heading"
    >
      {/* Ambient glows — warm tints on the one dark band of the page. Not on
          /decode premium, which has no glows (critique F39/F40). */}
      {!premium && (
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <div className="absolute left-1/2 top-0 h-[560px] w-[900px] -translate-x-1/2 rounded-full bg-[#a37220]/[0.04] blur-[150px]" />
          <div className="absolute bottom-0 left-[-5%] h-[380px] w-[440px] rounded-full bg-[#b8322b]/[0.04] blur-[110px]" />
          <div className="absolute bottom-0 right-[-5%] h-[380px] w-[440px] rounded-full bg-[#a37220]/[0.03] blur-[110px]" />
        </div>
      )}

      <div className="container-default relative z-10">

        {/* ── Section header ── */}
        <div className="mb-12 text-center sm:mb-14">
          {/* The eyebrow here read "Don't take my word for it" — the single
              most-used line in this category, and one the benchmarked
              competitor page uses almost verbatim. The heading stands without
              it. */}
          <Reveal
            as="h2"
            id="testimonial-heading"
            delay={0.13}
            className="section-title mx-auto text-balance"
            style={{ maxWidth: "22ch" }}
          >
            {premium ? (
              <>
                When the method is right,{" "}
                <span className="decode-gold">the results speak.</span>
              </>
            ) : (
              <>
                When the Method Is Right,{" "}
                <span className="hl">the Results Speak.</span>
              </>
            )}
          </Reveal>
          {/* Was "🎬 Video testimonials" — the only emoji on the page, under a
              heading written in a practitioner's voice. The cards below are
              visibly videos. */}
          {!compact && (
            <Reveal
              as="p"
              delay={0.2}
              className="mx-auto mt-3 text-[length:var(--fs-2xs)] font-medium tracking-[var(--ls-caps)] text-[var(--t3)]"
            >
              Video testimonials
            </Reveal>
          )}
        </div>

        {/* ── Video grid ── */}
        {/* Premium: one column on phones (each video in its own shape), and
            on desktop the square story large on the left with the two wide
            ones stacked beside it (proof.css). Stacked, never a carousel. */}
        <div
          className={
            premium
              ? "vt-p-rail"
              : "vt-rail grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3"
          }
        >
          {STORIES.map((story, i) => (
            <VideoCard
              key={story.id}
              story={story}
              premium={premium}
              setVideoRef={(el) => {
                videoRefs.current[i] = el;
              }}
              onPlay={() => handlePlay(i)}
            />
          ))}
        </div>

        {/* ── CTA block ── */}

      </div>

      <style>{`@keyframes vt-spin{to{transform:rotate(360deg)}}@keyframes vt-pop{from{transform:scale(.88);opacity:0}to{transform:scale(1);opacity:1}}.vt-pop{animation:vt-pop .35s cubic-bezier(.16,1,.3,1)}.vt-card{transition:transform .3s ease-out}.vt-card:hover{transform:translateY(-4px)}@media(prefers-reduced-motion:reduce){.vt-pop{animation:none}.vt-card:hover{transform:none}}`}</style>
    </section>
  );
}
