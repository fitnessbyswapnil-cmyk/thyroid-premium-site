"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { STORIES, type Story } from "@/app/components/VideoTestimonial";

// /decode client videos, "One featured story + two": the owner picked it from three on 7-Dec-2026.
// Kshama's story leads as one large card: her square video beside her line,
// her name and a play prompt (stacked on phones). Fathima's and Rashmi's
// follow as a matched pair. Every frame takes its video's own shape from
// `story.aspect` and shows the whole picture (object-fit contain, no zoom),
// so nothing in the video is cut off.

/** The new poster for Kshama: a 720x720 frame of her on the call. The other
 *  two keep `story.poster`. Keyed by id, never by position in the list. */
const POSTER: Partial<Record<string, string>> = {
  kshama: "/videos/posters/kshama-call.jpg",
};

/** Each file's real running time (read from the files, 7-Dec-2026). */
const LENGTH: Partial<Record<string, { label: string; spoken: string }>> = {
  kshama: { label: "1:30", spoken: "1 minute 30 seconds" },
  fathima: { label: "1:44", spoken: "1 minute 44 seconds" },
  rashmi: { label: "2:21", spoken: "2 minutes 21 seconds" },
};

type Register = (id: string, el: HTMLVideoElement | null) => void;
type OnPlay = (id: string) => void;

// ── Playback: VideoCard's behaviour from VideoTestimonial.tsx ───────────────
// The source is only set once the frame is near the viewport (preload none,
// so no network work on first load), play tries sound first and falls back
// to muted, the parent pauses the other stories when one starts, and the
// mute state follows the video's own volumechange event.
function usePlayer(story: Story, register: Register, onPlay: OnPlay) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    if (near) return;
    const el = frameRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  const setVideo = useCallback(
    (el: HTMLVideoElement | null) => {
      videoRef.current = el;
      register(story.id, el);
    },
    [register, story.id],
  );

  const toggle = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (playing) {
      v.pause();
      return;
    }
    // A tap that beats the observer still plays: give it the source now.
    if (!v.getAttribute("src")) {
      v.src = story.src;
      setNear(true);
    }
    const started = () => {
      onPlay(story.id);
      setPlaying(true);
    };
    v.muted = false;
    v.play()
      .then(started)
      .catch(() => {
        const el = videoRef.current;
        if (!el) return;
        el.muted = true;
        el.play().then(started).catch(() => {});
      });
  }, [playing, onPlay, story.id, story.src]);

  const toggleMute = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
  }, []);

  return { videoRef, frameRef, setVideo, near, playing, buffering, muted, setPlaying, setBuffering, setMuted, toggle, toggleMute };
}

type Player = ReturnType<typeof usePlayer>;

function PlayIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M8.5 5.8v12.4a.9.9 0 0 0 1.37.77l10-6.2a.9.9 0 0 0 0-1.54l-10-6.2a.9.9 0 0 0-1.37.77z"
        fill="currentColor"
      />
    </svg>
  );
}

function PauseIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" />
      <rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" />
    </svg>
  );
}

// ── The frame: the video in its own shape, the whole picture ────────────────
function Frame({
  story,
  player,
  size,
}: {
  story: Story;
  player: Player;
  size: "lg" | "md";
}) {
  const { videoRef, frameRef, setVideo, near, playing, buffering, muted } = player;
  const length = LENGTH[story.id];

  return (
    <div
      ref={frameRef}
      className="video-c-frame"
      style={{ aspectRatio: story.aspect }}
      data-size={size}
      data-playing={playing ? "true" : "false"}
      onClick={player.toggle}
      role="button"
      tabIndex={0}
      aria-label={
        playing
          ? `Pause story: ${story.name}`
          : `Play story: ${story.name}${length ? `, ${length.spoken}` : ""}`
      }
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          player.toggle();
        }
      }}
    >
      <video
        ref={setVideo}
        className="video-c-video"
        src={near ? story.src : undefined}
        poster={POSTER[story.id] ?? story.poster}
        preload="none"
        playsInline
        onPause={() => player.setPlaying(false)}
        onEnded={() => {
          player.setPlaying(false);
          if (videoRef.current) videoRef.current.currentTime = 0;
        }}
        onWaiting={() => player.setBuffering(true)}
        onCanPlay={() => player.setBuffering(false)}
        onPlaying={() => player.setBuffering(false)}
        onVolumeChange={() => {
          if (videoRef.current) player.setMuted(videoRef.current.muted);
        }}
        aria-label={`Client story video: ${story.name}`}
      />

      {/* While it waits: one round play button, nothing else on the
          picture. It goes the moment she plays it. */}
      {!playing && !buffering && (
        <span className="video-c-overlay" aria-hidden>
          <span className="video-c-play">
            <PlayIcon size={size === "lg" ? 30 : 24} />
          </span>
        </span>
      )}

      {/* Sound toggle while playing: sound only, never pauses. */}
      {playing && (
        <button
          type="button"
          className="video-c-mute"
          onClick={player.toggleMute}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") e.stopPropagation();
          }}
          aria-label={muted ? "Unmute video" : "Mute video"}
        >
          {muted ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="M11 5 6 9H3v6h3l5 4V5z" fill="currentColor" />
              <path d="m16 9 5 6m0-6-5 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="M11 5 6 9H3v6h3l5 4V5z" fill="currentColor" />
              <path
                d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                fill="none"
              />
            </svg>
          )}
        </button>
      )}

      {buffering && (
        <span className="video-c-buffer" aria-hidden>
          <span className="video-c-spin" />
        </span>
      )}
    </div>
  );
}

/** Her line, word for word, in quotation marks. The opening mark hangs in
 *  the margin so the words keep one straight left edge. */
function Quote({ story }: { story: Story }) {
  return (
    <blockquote className="video-c-quote">
      <p>
        <span className="video-c-q-open" aria-hidden>
          &ldquo;
        </span>
        {story.headlineSentence}
        <span className="video-c-q-close" aria-hidden>
          &rdquo;
        </span>
      </p>
    </blockquote>
  );
}

// ── The featured story ───────────────────────────────────────────────────────
function FeaturedCard({ story, register, onPlay }: { story: Story; register: Register; onPlay: OnPlay }) {
  const player = usePlayer(story, register, onPlay);
  const length = LENGTH[story.id];

  return (
    <article className="video-c-card video-c-feature" aria-label={`${story.name}'s story`}>
      <div className="video-c-feature-media">
        <Frame story={story} player={player} size="lg" />
      </div>
      <div className="video-c-feature-body">
        <Quote story={story} />
        <p className="video-c-feature-by">
          <span className="video-c-name">{story.name}</span>
          <span className="video-c-detail">{story.detail}</span>
        </p>
        <button
          type="button"
          className="video-c-prompt"
          onClick={player.toggle}
          aria-label={
            player.playing
              ? `Pause ${story.name}'s story`
              : `Watch ${story.name}'s story${length ? `, ${length.spoken}` : ""}`
          }
        >
          <span className="video-c-prompt-icon" aria-hidden>
            {player.playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
          </span>
          <span className="video-c-prompt-text" aria-hidden>
            {player.playing ? "Pause her story" : "Watch her story"}
          </span>
          {length && (
            <span className="video-c-prompt-time" aria-hidden>
              {length.label}
            </span>
          )}
        </button>
      </div>
    </article>
  );
}

// ── The two supporting stories ───────────────────────────────────────────────
function PairCard({ story, register, onPlay }: { story: Story; register: Register; onPlay: OnPlay }) {
  const player = usePlayer(story, register, onPlay);
  const length = LENGTH[story.id];

  return (
    <article className="video-c-card video-c-side" aria-label={`${story.name}'s story`}>
      <Frame story={story} player={player} size="md" />
      <div className="video-c-side-body">
        <Quote story={story} />
        {/* Her name on the card's floor, her running time at its right end
            (off the picture, so nothing covers the video). */}
        <div className="video-c-by">
          <p className="video-c-by-text">
            <span className="video-c-name">{story.name}</span>
            <span className="video-c-sep"> · </span>
            <span className="video-c-detail">{story.detail}</span>
          </p>
          {length && (
            <span className="video-c-len" aria-hidden>
              <PlayIcon size={12} />
              {length.label}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}

// ── Section ──────────────────────────────────────────────────────────────────
export default function ClientStories() {
  const videos = useRef<Record<string, HTMLVideoElement | null>>({});

  const register = useCallback<Register>((id, el) => {
    videos.current[id] = el;
  }, []);

  // One story plays at a time: starting one pauses the others.
  const handlePlay = useCallback<OnPlay>((id) => {
    for (const [key, v] of Object.entries(videos.current)) {
      if (v && key !== id) v.pause();
    }
  }, []);

  const featured = STORIES.find((s) => s.featured) ?? STORIES[0];
  const rest = STORIES.filter((s) => s.id !== featured.id);

  return (
    <section className="video-c" aria-labelledby="video-c-heading">
      <div className="container-default">
        <header className="video-c-head">
          <p className="section-label">Client stories</p>
          <h2 id="video-c-heading" className="section-title video-c-title">
            When the method is right, <span className="decode-gold">the results speak.</span>
          </h2>
        </header>

        <div className="video-c-stack">
          <FeaturedCard story={featured} register={register} onPlay={handlePlay} />
          <div className="video-c-pair">
            {rest.map((story) => (
              <PairCard key={story.id} story={story} register={register} onPlay={handlePlay} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
