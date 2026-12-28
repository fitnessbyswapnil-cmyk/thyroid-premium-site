"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";

/** Where the line rests: half before, half after. */
const REST = 50;
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * One frame with a line that can be dragged between two photos. `--p` on the
 * frame is the line's place (0 left, 1 right); hero.css does the rest from it.
 * Once most of the frame is on screen the line crosses the photo one time, the
 * weight counts down with it, and it comes back to the middle. Any touch or key
 * stops that. Without JavaScript the frame stays half and half.
 */
export default function HeroWipe({ before, after, beforeImg, afterImg }: { before: number; after: number; beforeImg: ReactNode; afterImg: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const range = useRef<HTMLInputElement>(null);
  const at = useRef(REST);
  const raf = useRef(0);
  const used = useRef(false);
  const down = useRef<{ x: number; moved: boolean } | null>(null);
  const [kg, setKg] = useState(after);

  const place = useCallback((p: number) => {
    const v = Math.min(100, Math.max(0, p));
    at.current = v;
    frame.current?.style.setProperty("--p", String(v / 100));
    if (range.current) {
      range.current.value = String(v);
      range.current.setAttribute("aria-valuetext", `${Math.round(v)}% before, ${Math.round(100 - v)}% after`);
    }
  }, []);

  const glide = useCallback(
    (to: number, ms: number, wait = 0, each?: (k: number) => void) =>
      new Promise<void>((done) => {
        const from = at.current;
        let t0 = 0;
        const tick = (t: number) => {
          t0 ||= t + wait;
          const k = inOut(Math.min(1, Math.max(0, (t - t0) / ms)));
          place(from + (to - from) * k);
          each?.(k);
          if (k < 1) raf.current = requestAnimationFrame(tick);
          else done();
        };
        raf.current = requestAnimationFrame(tick);
      }),
    [place],
  );

  /** The visitor has the line now. */
  const take = () => {
    used.current = true;
    cancelAnimationFrame(raf.current);
    setKg(after);
  };

  useEffect(() => {
    const el = frame.current;
    if (!el || !("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let gone = false;
    const play = async () => {
      await Promise.all([...el.querySelectorAll("img")].map((i) => i.decode().catch(() => {})));
      if (gone || used.current) return;
      await glide(100, 650, 250);
      setKg(before);
      await glide(0, 1400, 350, (k) => setKg(Math.round(before + (after - before) * k)));
      await glide(REST, 850, 500);
    };
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e || (e.intersectionRatio < 0.8 && e.intersectionRect.height < innerHeight * 0.75)) return;
        io.disconnect();
        void play();
      },
      { threshold: [0.4, 0.5, 0.6, 0.7, 0.8] },
    );
    io.observe(el);
    return () => {
      gone = true;
      io.disconnect();
      cancelAnimationFrame(raf.current);
    };
  }, [before, after, glide]);

  const spot = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return ((e.clientX - r.left) / r.width) * 100;
  };

  return (
    <div
      ref={frame}
      className="pp-hero__pair"
      style={{ "--p": REST / 100 } as CSSProperties}
      onPointerDown={(e) => {
        if (e.button === 0) down.current = { x: e.clientX, moved: false };
      }}
      onPointerMove={(e) => {
        const d = down.current;
        if (!d || (!d.moved && Math.abs(e.clientX - d.x) < 4)) return;
        if (!d.moved) {
          d.moved = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          take();
        }
        place(spot(e));
      }}
      onPointerUp={(e) => {
        const d = down.current;
        down.current = null;
        if (!d || d.moved) return;
        take();
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) place(spot(e));
        else void glide(spot(e), 420);
      }}
      onPointerCancel={() => {
        down.current = null;
      }}
    >
      <div className="pp-hero__shot pp-hero__shot--after">{afterImg}</div>
      <div className="pp-hero__shot pp-hero__shot--before">{beforeImg}</div>
      <span className="pp-hero__fade" aria-hidden="true" />

      <p className="pp-hero__kg pp-hero__kg--before">
        <span>Before</span> <b>{before}</b> <i>kg</i>
      </p>
      <p className="pp-hero__kg pp-hero__kg--after">
        <span>After</span> <span className="pp-sr">{after}</span>
        <b aria-hidden="true">{kg}</b> <i>kg</i>
      </p>

      <input
        ref={range}
        className="pp-hero__range"
        type="range"
        min={0}
        max={100}
        step={5}
        defaultValue={REST}
        aria-label="Move the line between the before and after photo"
        aria-valuetext={`${REST}% before, ${100 - REST}% after`}
        onChange={(e) => {
          const v = Number(e.currentTarget.value);
          take();
          place(v);
        }}
      />
      <span className="pp-hero__wipe" aria-hidden="true">
        <span className="pp-hero__knob">
          <svg width="22" height="12" viewBox="0 0 22 12" fill="none">
            <polyline points="6,1 1,6 6,11" />
            <polyline points="16,1 21,6 16,11" />
          </svg>
        </span>
      </span>
    </div>
  );
}
