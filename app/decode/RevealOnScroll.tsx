"use client";

import { useEffect } from "react";

/**
 * Soft rise-in for [data-reveal] blocks on /decode, about 60 lines instead of
 * a motion runtime. The styles live in app/decode/premium/motion.css.
 *
 * Guarantees, in order of importance:
 * - Without JavaScript nothing is ever hidden: the only thing that hides a
 *   block is the `.reveal-wait` class this effect adds.
 * - Nothing on the first screen moves: only blocks that start below the fold
 *   are held back.
 * - Reduced motion, or a browser without IntersectionObserver (iOS before
 *   12.2), holds nothing back at all.
 * - If the observer never reports (a broken in-app WebView), everything is
 *   shown after WATCHDOG_MS rather than left hidden.
 *
 * Two kinds of block:
 * - Plain blocks get `.reveal-stagger`: the block stays put and its direct
 *   parts (label, heading, then text, picture or list) rise one after another.
 *   The class comes off once the entrance is over, so the parts' own hover
 *   and press transitions are never delayed by the stagger.
 * - Blocks that draw themselves in (the L.E.A.N. monogram, the diet loop:
 *   anything with inline transition delays, or data-reveal="self") only get
 *   `.reveal-wait`, and their own CSS runs the entrance.
 */

const WATCHDOG_MS = 2500;
/** Longest stagger entrance: 550ms rise + 5 x 70ms steps, plus slack. */
const STAGGER_DONE_MS = 1100;

function drawsItself(el: HTMLElement) {
  return el.dataset.reveal === "self" || el.querySelector('[style*="transition-delay"]') !== null;
}

export default function RevealOnScroll() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!("IntersectionObserver" in window)) return;

    const vh = window.innerHeight;
    const pending = [...document.querySelectorAll<HTMLElement>("[data-reveal]")].filter(
      (el) => el.getBoundingClientRect().top > vh * 0.92,
    );
    if (!pending.length) return;

    const timers = new Set<number>();
    const later = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
    };

    const show = (el: HTMLElement) => {
      el.classList.remove("reveal-wait");
      if (el.classList.contains("reveal-stagger")) {
        later(() => el.classList.remove("reveal-stagger"), STAGGER_DONE_MS);
      }
    };

    for (const el of pending) {
      if (!drawsItself(el)) el.classList.add("reveal-stagger");
      el.classList.add("reveal-wait");
    }

    let heard = false;
    const io = new IntersectionObserver(
      (entries) => {
        heard = true;
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          io.unobserve(e.target);
          show(e.target as HTMLElement);
        }
      },
      // threshold 0 with a bottom inset: fires once the top edge is 10% into
      // the screen, however tall the block is.
      { rootMargin: "0px 0px -10% 0px", threshold: 0 },
    );
    pending.forEach((el) => io.observe(el));

    // An observer always reports each target once, at the first frame after
    // observe(). If it has not within WATCHDOG_MS of the page being on screen,
    // it is broken here: show everything, never leave it hidden. (A tab opened
    // in the background renders no frames, so the clock starts when it shows.)
    const armWatchdog = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", armWatchdog);
      later(() => {
        if (heard) return;
        io.disconnect();
        pending.forEach(show);
      }, WATCHDOG_MS);
    };
    document.addEventListener("visibilitychange", armWatchdog);
    armWatchdog();

    return () => {
      document.removeEventListener("visibilitychange", armWatchdog);
      io.disconnect();
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
      pending.forEach((el) => el.classList.remove("reveal-wait", "reveal-stagger"));
    };
  }, []);
  return null;
}
