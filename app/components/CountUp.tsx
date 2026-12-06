"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A number that counts up once, when it first scrolls into view (Number Flow's
 * job on the owner's design doc, without its runtime). The server renders the
 * FINAL value, so the page reads correctly with no JavaScript, in a crawler and
 * in a screenshot; reduced-motion visitors never see it move. The box is sized
 * to the final digit count so nothing around it shifts while it counts.
 *
 * `premium` (/decode premium, critique F16): she must never see the final
 * number, then 0, then the count. The default path can do exactly that: a
 * number already on screen when the script arrives drops to 0 and counts. With
 * `premium` the number counts only if it was still below the screen when the
 * script ran. It goes to 0 while it is out of sight (just before it scrolls
 * in) and counts once she can read it. Anything already on screen, already
 * scrolled past, or under reduced motion keeps the final number and never
 * moves. Default off, so the homepage's numbers behave exactly as before.
 */
export default function CountUp({
  value,
  prefix = "",
  suffix = "",
  duration = 900,
  premium = false,
}: {
  value: number;
  prefix?: string;
  suffix?: string;
  duration?: number;
  premium?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [n, setN] = useState(value);

  useEffect(() => {
    if (premium) return;
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return;
        io.disconnect();
        const t0 = performance.now();
        const tick = (t: number) => {
          const p = Math.min(1, (t - t0) / duration);
          setN(Math.round(value * (1 - Math.pow(1 - p, 3))));
          if (p < 1) raf = requestAnimationFrame(tick);
        };
        setN(0);
        raf = requestAnimationFrame(tick);
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [value, duration, premium]);

  useEffect(() => {
    if (!premium) return;
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // On screen or already passed when the script ran: she may have read it,
    // so it stays the final number.
    if (el.getBoundingClientRect().top < window.innerHeight) return;

    let raf = 0;
    let zeroed = false;
    let done = false;
    const finish = () => {
      done = true;
      near.disconnect();
      seen.disconnect();
    };
    // Scrolled past without being counted (a fast fling): put the final number
    // back, so a 0 is never left behind above her. A box of no height is not
    // "passed": inside a content-visibility: auto section that has not been
    // drawn yet, the observer reports an empty rectangle at 0,0.
    const passed = (e: IntersectionObserverEntry) =>
      !e.isIntersecting && e.boundingClientRect.height > 0 && e.boundingClientRect.bottom <= 0;
    // Out of sight, a little before it arrives: reset to 0 while nobody can
    // see the change.
    const near = new IntersectionObserver(
      ([e]) => {
        if (done || !e) return;
        if (passed(e)) {
          finish();
          setN(value);
        } else if (e.isIntersecting && !zeroed) {
          zeroed = true;
          setN(0);
        }
      },
      { rootMargin: "0px 0px 35% 0px" },
    );
    // In sight, above the bottom fifth of the screen (where the sticky
    // button sits): count.
    const seen = new IntersectionObserver(
      ([e]) => {
        if (done || !e) return;
        if (passed(e)) {
          finish();
          setN(value);
        } else if (e.isIntersecting && e.intersectionRatio >= 0.6) {
          finish();
          if (!zeroed) return; // it arrived without the reset: leave the final number alone
          const t0 = performance.now();
          const tick = (t: number) => {
            const p = Math.min(1, (t - t0) / duration);
            setN(Math.round(value * (1 - Math.pow(1 - p, 3))));
            if (p < 1) raf = requestAnimationFrame(tick);
          };
          raf = requestAnimationFrame(tick);
        }
      },
      { rootMargin: "0px 0px -20% 0px", threshold: [0, 0.6] },
    );
    near.observe(el);
    seen.observe(el);
    return () => {
      near.disconnect();
      seen.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [value, duration, premium]);

  if (premium) {
    // The box is held at the final number's own width by an invisible copy
    // of it in the same grid cell. A `ch` minimum is the width of the "0"
    // glyph, which in Plus Jakarta Sans at 800 is wider than "12" set in
    // tabular figures, and left a visible gap after the minus sign.
    return (
      <span ref={ref} aria-label={`${prefix}${value}${suffix}`}>
        <span aria-hidden="true" style={{ display: "inline-grid", fontVariantNumeric: "tabular-nums" }}>
          <span style={{ gridArea: "1 / 1", visibility: "hidden" }}>{value}</span>
          <span style={{ gridArea: "1 / 1", textAlign: "right" }}>{n}</span>
        </span>
        <span aria-hidden="true">{suffix}</span>
      </span>
    );
  }

  return (
    <span ref={ref} aria-label={`${prefix}${value}${suffix}`}>
      <span
        aria-hidden="true"
        style={{
          display: "inline-block",
          minWidth: `${String(value).length}ch`,
          textAlign: "right",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {n}
      </span>
      <span aria-hidden="true">{suffix}</span>
    </span>
  );
}
