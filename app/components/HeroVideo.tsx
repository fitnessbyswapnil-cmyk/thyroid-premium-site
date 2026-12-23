"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { trackCtaClick, trackVideoEvent } from "../lib/analytics";

// Hero VSL frame, served from our own Cloudflare R2 bucket `thyroid-media`
// through media.swapnilumbarkarfitness.in (single plain MP4 — no HLS, no
// rendition switching; one file for mobile and desktop).
//
// It lived on Vercel Blob until 20-Sep-2026. The two Vercel website projects
// were deleted that day, which left the top of the ad's landing page as the
// only thing still depending on that account. R2 egress is free and the file
// now sits behind our own domain, cached at the edge like every other asset.
// NEXT_PUBLIC_VSL_URL is still read so a new cut can be pointed at without a
// deploy — but a leftover Vercel Blob value is IGNORED. That env var is set in
// the Workers Builds settings and still held the old Blob URL, which silently
// beat this constant and kept the hero playing off Vercel after the move.
//
// This is a PUBLIC read URL — no token is involved, nothing secret is bundled.
//
// The poster ships from /public (small, edge-cached, loads instantly) and is
// the ONLY video-related byte fetched before the user clicks play.
export const MEDIA_BASE = "https://media.swapnilumbarkarfitness.in";
const VSL_OVERRIDE = (process.env.NEXT_PUBLIC_VSL_URL ?? "").trim();
const VSL_URL = VSL_OVERRIDE && !VSL_OVERRIDE.includes("blob.vercel-storage.com")
  ? VSL_OVERRIDE
  : `${MEDIA_BASE}/videos/vsl.mp4`;

// Two cuts, one player. The homepage keeps the original. /decode plays the
// 26-Nov-2026 cut, which ends on "Your free session". It is the 10-Nov cut
// re-edited, every spoken word kept: restyled subtitles that sit at ~74% of the
// frame (clear of the 44px control bar on a phone), word-synced panels, client
// faces only where her name is spoken, a soft music bed, and a 3s end card.
// The 10-Nov file stays on the media domain as the rollback.
// A new cut is ALWAYS a new file name. The media domain serves every file as
// `immutable` with a one-year max-age, so a new cut uploaded over an old name
// keeps playing the old one from every warm edge and every browser that saw it.
// The decode poster is a frame of the 10-Nov cut (22.5s, between two subtitle
// lines), still a clean frame of the same footage, so the 26-Nov cut keeps it
// with him moved to the right third, the empty left strip mirrored in to fill.
// Centred, the play button sat on his mouth; here it sits on the dark ground.
// NEXT_PUBLIC_VSL_URL above still moves only the original.
const CUTS = {
  original: {
    src: VSL_URL,
    poster: "/videos/posters/vsl-poster.jpg",
    label: "Video: Why your thyroid blocks fat loss",
  },
  decode: {
    // 7-Dec-2026: same 26-Nov cut re-encoded from the 1080p master to a lighter 720p (98.5 MB → 14.9 MB: two-pass x264 ~256 kbps + AAC 64 kbps, faststart).
    // Rollbacks stay on the media domain: vsl-2026-12-07-720p.mp4 (21.9 MB) and vsl-2026-11-26.mp4 (the master).
    src: `${MEDIA_BASE}/videos/vsl-2026-12-07-lite.mp4`,
    poster: "/videos/posters/vsl-2026-11-10.jpg",
    label: "Video: Swapnil Umbarkar, thyroid fat-loss coach",
  },
} as const;
export type VslCut = keyof typeof CUTS;

// Progress milestones — each fires exactly once per mount (Set guard), so
// scrubbing back and forth can never re-fire one.
const MILESTONES = [
  { pct: 0.25, event: "video_progress_25" },
  { pct: 0.5, event: "video_progress_50" },
  { pct: 0.75, event: "video_progress_75" },
  { pct: 0.95, event: "video_progress_95" },
] as const;

function fmt(t: number): string {
  if (!isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function HeroVideo({ cut = "original" }: { cut?: VslCut }) {
  const vsl = CUTS[cut];
  // /decode premium look (6-Dec-2026, docs/decode-premium-plan-2026-12-06.md).
  // Keyed on the cut, which only /decode plays: every `decode ?` below leaves
  // the original cut's markup exactly as it was, so the homepage is unchanged.
  // On the decode cut:
  //  - the poster is ALSO a real <img> over the player until she taps play
  //    (critique F8: the frame read as a black box). A <video poster> is
  //    painted by the media pipeline, and some in-app browsers and every
  //    DOM-to-image capture leave it black; an <img> paints everywhere. Same
  //    URL as the poster attribute, so it is one download, and the attribute
  //    still covers the gap between her tap and the first frame;
  //  - the whole frame is the play button, a cream disc on a flat neutral
  //    scrim, with a press scale;
  //  - no handwritten note (premium rule: no handwritten type), no glow
  //    shadow, no hairline border, no glass blur on the control bar, and the
  //    bar waits until she has started, so the poster carries nothing else.
  // Styling: app/decode/premium/hero-media.css.
  const decode = cut === "decode";
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [muted, setMuted] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  // No Blob URL configured yet → show the "coming soon" frame immediately
  // rather than waiting on a load probe. Build-time inlined, so server and
  // client agree and there is no hydration mismatch.
  const [missing, setMissing] = useState(!vsl.src);
  // Lazy source: null until the first play click, so NOTHING of the video
  // (not even metadata) downloads before the user asks for it. Only the
  // poster image loads up front.
  const [src, setSrc] = useState<string | null>(null);
  const firstPlayTracked = useRef(false);
  const milestonesFired = useRef<Set<string>>(new Set());
  const completeFired = useRef(false);

  // The VSL has BURNED-IN subtitles along the bottom of the frame, so a
  // permanently-visible control bar sits right on top of them. Controls now
  // fade out ~2.5s into playback and come back on tap/hover or pause.
  const [controlsVisible, setControlsVisible] = useState(true);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (videoRef.current && !videoRef.current.paused) {
      hideTimer.current = setTimeout(() => setControlsVisible(false), 2500);
    }
  }, []);

  useEffect(() => {
    if (playing) revealControls();
    else {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      setControlsVisible(true); // always reachable when paused
    }
    return () => { if (hideTimer.current) clearTimeout(hideTimer.current); };
  }, [playing, revealControls]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !src) return;
    const onTime = () => {
      setTime(v.currentTime);
      // Milestones: once each, keyed by name — scrubbing can't re-fire.
      if (v.duration > 0) {
        const pct = v.currentTime / v.duration;
        for (const m of MILESTONES) {
          if (pct >= m.pct && !milestonesFired.current.has(m.event)) {
            milestonesFired.current.add(m.event);
            trackVideoEvent(m.event, v.currentTime, v.duration);
          }
        }
      }
    };
    const onMeta = () => setDuration(v.duration || 0);
    const onEnded = () => {
      setPlaying(false);
      setStarted(false);
      if (!completeFired.current) {
        completeFired.current = true;
        trackVideoEvent("video_complete", v.duration || 0, v.duration || 0);
      }
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("loadedmetadata", onMeta);
    v.addEventListener("ended", onEnded);
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    // Chromium doesn't reliably fire `error` for a 404'd source — probe after
    // the source is attached: no metadata + no source after 4s = missing file.
    const probe = window.setTimeout(() => {
      if (v.readyState === 0 && (v.networkState === 3 || v.networkState === 0)) {
        setMissing(true);
      }
    }, 4000);
    const clearProbe = () => window.clearTimeout(probe);
    v.addEventListener("loadedmetadata", clearProbe, { once: true });
    return () => {
      window.clearTimeout(probe);
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("loadedmetadata", onMeta);
      v.removeEventListener("ended", onEnded);
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onPause);
    };
  }, [src]);

  // Once the source is attached (first play click), start playback.
  useEffect(() => {
    if (!src) return;
    videoRef.current?.play().catch(() => setMissing(true));
  }, [src]);

  const toggle = () => {
    const v = videoRef.current;
    if (!v || missing) return;
    if (!src) {
      if (!firstPlayTracked.current) {
        firstPlayTracked.current = true;
        // Existing engagement event — kept as-is.
        trackCtaClick("hero_video", "vsl_play");
        // video_play: first play only, once per session (survives remounts).
        let already = false;
        try { already = !!sessionStorage.getItem("vsl_play_fired"); } catch { /* unavailable */ }
        if (!already) {
          try { sessionStorage.setItem("vsl_play_fired", "1"); } catch { /* non-critical */ }
          trackVideoEvent("video_play", 0, 0);
        }
      }
      setStarted(true);
      // Single MP4 for every device — attaching the src here is what starts
      // the download. Nothing before this line costs video bandwidth.
      setSrc(vsl.src);
      return;
    }
    if (v.paused) {
      setStarted(true);
      v.play().catch(() => setMissing(true));
    } else {
      v.pause();
    }
  };

  const seek = (val: number) => {
    const v = videoRef.current;
    if (!v || !duration) return;
    v.currentTime = (val / 100) * duration;
    setTime(v.currentTime);
  };

  return (
    <div className={decode ? "hero-video relative mx-auto w-full max-w-[860px]" : "relative mx-auto w-full max-w-[860px]"}>
      <div
        className={decode ? "hero-video__frame relative overflow-hidden rounded-[18px] bg-[#171213]" : "relative overflow-hidden rounded-[var(--r-xl)] border border-[var(--p-border)]"}
        style={decode ? undefined : {
          background: "#111114",
          boxShadow:
            "0 0 0 1px rgba(36, 31, 26,0.05), 0 24px 70px -20px rgba(36, 31, 26,0.28)",
        }}
      >
        <div className="relative aspect-video">
          {missing ? (
            <div className="flex h-full w-full items-center justify-center">
              <p className="text-[length:var(--text-sm)] font-medium text-white/60">Video coming soon</p>
            </div>
          ) : (
            <>
              <video
                ref={videoRef}
                src={src ?? undefined}
                poster={vsl.poster}
                aria-label={vsl.label}
                playsInline
                preload="metadata"
                muted={muted}
                className="h-full w-full object-cover"
                onError={() => setMissing(true)}
              />

              {/* Decode cut: the poster as a real image until she starts. */}
              {decode && !started && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={vsl.poster}
                  alt=""
                  aria-hidden="true"
                  decoding="async"
                  fetchPriority="high"
                  className="hero-video__poster"
                />
              )}

              {/* Decode cut: the whole frame plays; the disc is the target she
                  sees. Same handler and tracking as the button below. */}
              {decode && !playing && (
                <button
                  type="button"
                  onClick={toggle}
                  aria-label="Play the video"
                  className="hero-video__play"
                >
                  <span className="hero-video__disc" aria-hidden="true">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M8 5.5v13l11-6.5-11-6.5z" />
                    </svg>
                  </span>
                </button>
              )}

              {/* Centre play button — hidden once playing */}
              {!decode && !playing && (
                <button
                  type="button"
                  onClick={toggle}
                  aria-label="Play the video"
                  className="absolute left-1/2 top-1/2 flex h-[72px] w-[72px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full outline-offset-4 hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--p400)]"
                  style={{
                    background: "var(--p400)",
                    boxShadow: "0 10px 30px rgba(150, 102, 26,0.45)",
                    transition: "transform 240ms var(--ease-cta)",
                  }}
                >
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="#fff" aria-hidden="true">
                    <path d="M8 5.5v13l11-6.5-11-6.5z" />
                  </svg>
                </button>
              )}

              {/* Handwritten annotation — sm+ only, hidden once started */}
              {!decode && !started && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 top-1/2 hidden translate-x-[52px] translate-y-[34px] items-end gap-1 sm:flex"
                >
                  <svg
                    width="34"
                    height="26"
                    viewBox="0 0 34 26"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    className="text-white/85"
                    style={{ transform: "translateY(-12px)" }}
                  >
                    <path d="M2 22 C 14 20, 26 12, 32 3" />
                    <polyline points="26,3 32,3 31,9" strokeLinejoin="round" fill="none" />
                  </svg>
                  <span className="font-hand text-[length:var(--text-lg)] leading-none text-white/85">
                    Watch the Video
                  </span>
                </div>
              )}

              {/* Tap/hover surface — brings the auto-hidden controls back
                  without toggling playback. Sits under the control bar. */}
              {playing && !controlsVisible && (
                <button
                  type="button"
                  aria-label="Show video controls"
                  onClick={revealControls}
                  onMouseMove={revealControls}
                  className="absolute inset-0 z-[1] cursor-default"
                />
              )}

              {/* Custom control bar — fades out during playback so it never
                  covers the video's burned-in subtitles. */}
              {(!decode || started) && (
              <div
                onMouseEnter={revealControls}
                onMouseMove={revealControls}
                className={decode ? "hero-video__bar absolute inset-x-0 bottom-0 z-[2] flex h-[44px] items-center gap-3 px-4" : "absolute inset-x-0 bottom-0 z-[2] flex h-[44px] items-center gap-3 border-t border-white/10 px-4"}
                style={{
                  background: decode ? "rgba(20,14,15,0.86)" : "rgba(15,16,18,0.72)",
                  ...(decode ? {} : { backdropFilter: "blur(12px)" }),
                  opacity: controlsVisible ? 1 : 0,
                  pointerEvents: controlsVisible ? "auto" : "none",
                  transition: "opacity 320ms ease",
                }}
              >
                <button
                  type="button"
                  onClick={toggle}
                  aria-label={playing ? "Pause video" : "Play video"}
                  className="shrink-0 relative after:absolute after:left-1/2 after:top-1/2 after:h-11 after:w-11 after:-translate-x-1/2 after:-translate-y-1/2 after:content-[''] text-white/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--p500)]"
                >
                  {playing ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg>
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5-11-6.5z" /></svg>
                  )}
                </button>

                <input
                  type="range"
                  min={0}
                  max={100}
                  step={0.1}
                  value={duration ? (time / duration) * 100 : 0}
                  onChange={(e) => seek(Number(e.target.value))}
                  aria-label="Seek video position"
                  className="vsl-seek h-[3px] flex-1"
                />

                <span
                  className={decode ? "hero-video__time shrink-0" : "shrink-0 text-[length:var(--text-2xs)] text-white/55"}
                  style={decode ? undefined : { fontFamily: "var(--font-geist-mono, monospace)" }}
                >
                  {fmt(time)} / {fmt(duration)}
                </span>

                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  aria-label={muted ? "Unmute video" : "Mute video"}
                  className="shrink-0 relative after:absolute after:left-1/2 after:top-1/2 after:h-11 after:w-11 after:-translate-x-1/2 after:-translate-y-1/2 after:content-[''] text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--p500)]"
                >
                  {muted ? (
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5zM22 9l-6 6M16 9l6 6" /></svg>
                  ) : (
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /></svg>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => videoRef.current?.requestFullscreen?.()}
                  aria-label="Enter fullscreen"
                  className="shrink-0 relative after:absolute after:left-1/2 after:top-1/2 after:h-11 after:w-11 after:-translate-x-1/2 after:-translate-y-1/2 after:content-[''] text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--p500)]"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" /></svg>
                </button>
              </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
