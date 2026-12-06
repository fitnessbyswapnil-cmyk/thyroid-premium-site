"use client";

/**
 * THE THYROID L.E.A.N. METHOD on /decode, as a path that draws itself
 * (6-Dec-2026, phase 1+2).
 *
 * Owner's brief, 5-Dec: the first version gave the programme away, so an
 * educated reader could do it alone. The full form names the four AREAS the
 * programme works on and says nothing about how: no numbers, no instructions,
 * no claims. Names are the owner's pick (option B): Labs Decoded, Eat for
 * Hormones, Activate Metabolism, Nourish Recovery. Do not add sub-lines.
 *
 * Owner, 6-Dec: "some sort of animations, some sort of flow, some sort of
 * transition, a fiery approach, premium kind of things". So the four letters
 * sit on one path, and a red line with a small glowing head runs along it:
 *   - phone (one column): the path runs down the left and the line follows
 *     her scrolling, its head on a reading line 60% down the screen;
 *   - wide (four across, LeanMethod.module.css decides via --lean-axis): the
 *     path runs left to right and draws itself once 40% of it is in view,
 *     easing a little into each letter.
 * As the head reaches a letter, the wine letter grows in from 0.9 with one
 * soft red glow behind it, and its name slides in. After N, the closing line
 * rises. The line only ever moves forward, so scrolling back up never undoes
 * what she has read.
 *
 * Server-rendered in its FINISHED state. The hook below arms it (data-armed)
 * only after mount, and only when it starts below the fold with motion
 * allowed and IntersectionObserver present. Without JavaScript, with reduced
 * motion, or if the observer never reports, the drawn path is simply there.
 * Only transform and opacity move; nothing changes size, so nothing shifts.
 *
 * Colours come from app/decode/premium/lean.css: wine letters, ink names,
 * the ads' red for the line, its head and "one letter".
 */
import { useEffect, useRef, type CSSProperties, type RefObject } from "react";
import s from "./LeanMethod.module.css";

type Letter = {
  letter: string;
  /** The name, split where it breaks onto two lines on a wide screen. */
  words: readonly string[];
  /** The glyph (Plus Jakarta Sans 800 as outlines) in a 124 x 126 box. */
  d: string;
};

const LEAN: readonly Letter[] = [
  { letter: "L", words: ["Labs", "Decoded"], d: "M24.4 122.6V3.4H49.2V101H99.6V122.6Z" },
  {
    letter: "E",
    words: ["Eat for", "Hormones"],
    d: "M21.9 122.6V3.4H102.1V25H46.7V52H98.9V73.6H46.7V101H102.1V122.6Z",
  },
  {
    letter: "A",
    words: ["Activate", "Metabolism"],
    d: "M5.2 122.6L45.5 3.4H78.5L118.8 122.6H91.8L83.8 98.3H40.1L32.1 122.6ZM47 76.7H76.9L62 30.8Z",
  },
  {
    letter: "N",
    words: ["Nourish", "Recovery"],
    d: "M13.2 122.6V3.4H32.2L86 74.3V3.4H110.8V122.6H91.6L38 50.2V122.6Z",
  },
];

/** Phone: where on the screen the line's head sits while she scrolls. */
const READING_LINE = 0.6;
/** Wide: how much of the path must be on screen before it draws. */
const PLAY_AT = 0.4;
/** Wide: time from one letter to the next. */
const SEGMENT_MS = 700;
/** Hold nothing back if it starts this high (mirrors RevealOnScroll). */
const FOLD = 0.92;
/** If the observer never reports, show the finished path after this. */
const WATCHDOG_MS = 2500;

/** One segment of the wide draw: mostly steady, slowing a little into each letter. */
function segmentEase(t: number, segments: number) {
  if (t >= 1) return 1;
  const x = t * segments;
  const i = Math.floor(x);
  const f = x - i;
  return (i + 0.6 * f + 0.4 * ((1 - Math.cos(Math.PI * f)) / 2)) / segments;
}

type Parts = {
  root: RefObject<HTMLDivElement | null>;
  flow: RefObject<HTMLDivElement | null>;
  rail: RefObject<HTMLSpanElement | null>;
  fill: RefObject<HTMLSpanElement | null>;
  carrier: RefObject<HTMLSpanElement | null>;
};

function useLeanFlow({ root: rootRef, flow: flowRef, rail: railRef, fill: fillRef, carrier: carrierRef }: Parts) {
  useEffect(() => {
    const root = rootRef.current;
    const flow = flowRef.current;
    const rail = railRef.current;
    const fill = fillRef.current;
    const carrier = carrierRef.current;
    if (!root || !flow || !rail || !fill || !carrier) return;

    const nodes = [...flow.querySelectorAll<HTMLElement>("[data-lean-node]")];
    const last = nodes.length - 1;
    if (last < 1) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reduce.matches || !("IntersectionObserver" in window)) return;
    if (root.getBoundingClientRect().top < window.innerHeight * FOLD) return;

    const axisNow = () =>
      getComputedStyle(flow).getPropertyValue("--lean-axis").trim() === "x" ? "X" : "Y";
    const axis = axisNow();

    let reached = Number.NEGATIVE_INFINITY; // furthest point the head has reached, 0..1 along the path
    let done = false;
    let heard = false;
    let frame = 0;
    let listening = false;
    let playing = false;
    let watchdog = 0;

    const paint = () => {
      const p = Math.min(1, Math.max(0, reached));
      fill.style.transform = `scale${axis}(${p})`;
      carrier.style.transform =
        axis === "X" ? `translate3d(${(p - 1) * 100}%, 0, 0)` : `translate3d(0, ${(p - 1) * 100}%, 0)`;
      nodes.forEach((node, i) => {
        if (reached >= i / last - 0.001 && !node.hasAttribute("data-lit")) node.setAttribute("data-lit", "");
      });
    };

    const advance = (to: number) => {
      if (done || to <= reached) return;
      reached = Math.min(1, to);
      paint();
      if (reached >= 1) finish();
    };

    const read = () => {
      frame = 0;
      const box = rail.getBoundingClientRect();
      if (box.height <= 0) return;
      advance((window.innerHeight * READING_LINE - box.top) / box.height);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    const listen = (on: boolean) => {
      if (on === listening) return;
      listening = on;
      if (on) {
        window.addEventListener("scroll", onScroll, { passive: true });
        onScroll();
      } else {
        window.removeEventListener("scroll", onScroll);
      }
    };

    const play = () => {
      if (playing || done) return;
      playing = true;
      const start = performance.now();
      const total = SEGMENT_MS * last;
      const tick = (now: number) => {
        frame = 0;
        advance(segmentEase(Math.min(1, (now - start) / total), last));
        if (!done) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };

    const io = new IntersectionObserver(
      ([entry]) => {
        heard = true;
        if (done || !entry) return;
        // Scrolled clean past it (a fling, or a jump): draw it whole, so it is
        // finished, not waiting, if she scrolls back up.
        if (!entry.isIntersecting && entry.boundingClientRect.top < 0) {
          advance(1);
          return;
        }
        if (axis === "Y") listen(entry.isIntersecting);
        else if (entry.intersectionRatio >= PLAY_AT) play();
      },
      { threshold: [0, PLAY_AT] },
    );

    // Turning a phone sideways can swap the axis mid-draw: finish it instead.
    const onResize = () => {
      if (axisNow() !== axis) advance(1);
    };

    const armWatchdog = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", armWatchdog);
      watchdog = window.setTimeout(() => {
        if (!heard) advance(1);
      }, WATCHDOG_MS);
    };

    const onMotionPref = () => {
      if (reduce.matches) advance(1);
    };

    function stop() {
      listen(false);
      io.disconnect();
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      window.clearTimeout(watchdog);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", armWatchdog);
      reduce.removeEventListener("change", onMotionPref);
    }

    function finish() {
      done = true;
      root!.setAttribute("data-done", "");
      stop();
    }

    // Arm: the path empties, the letters wait. Attributes, not React state, so
    // the server HTML (the finished path) is exactly what hydrates.
    root.setAttribute("data-armed", "");
    paint();
    io.observe(flow);
    window.addEventListener("resize", onResize, { passive: true });
    reduce.addEventListener("change", onMotionPref);
    document.addEventListener("visibilitychange", armWatchdog);
    armWatchdog();

    return () => {
      stop();
      root.removeAttribute("data-armed");
      root.removeAttribute("data-done");
      nodes.forEach((node) => node.removeAttribute("data-lit"));
      fill.style.removeProperty("transform");
      carrier.style.removeProperty("transform");
    };
  }, [rootRef, flowRef, railRef, fillRef, carrierRef]);
}

export default function LeanMethod() {
  const root = useRef<HTMLDivElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLSpanElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const carrier = useRef<HTMLSpanElement>(null);
  useLeanFlow({ root, flow, rail, fill, carrier });

  return (
    <div ref={root} className={`${s.root} lean-method`}>
      <div ref={flow} className={s.flow} style={{ "--lean-n": LEAN.length } as CSSProperties}>
        <span ref={rail} className={`${s.line} ${s.rail}`} aria-hidden="true" />
        <ol className={s.list} role="list" aria-label="The L.E.A.N. method">
          {LEAN.map((l) => (
            <li key={l.letter} className={s.item} data-lean-node>
              <span className={s.node} aria-hidden="true" />
              <span className={s.glyph} aria-hidden="true">
                <span className={s.glow} />
                <svg className={s.mark} viewBox="0 0 124 126" focusable="false">
                  <path d={l.d} />
                </svg>
              </span>
              <span className={s.name}>
                {l.words.map((w, k) => (
                  <span key={w} className={s.word}>
                    {k > 0 ? " " : null}
                    {w}
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ol>
        <span ref={fill} className={`${s.line} ${s.fill}`} aria-hidden="true" />
        <span ref={carrier} className={`${s.line} ${s.carrier}`} aria-hidden="true">
          <span className={s.head} />
        </span>
      </div>

      <p className={s.close}>
        <span className={s.sentence}>
          Most stuck women are blocked at <em className={`${s.em} lean-one`}>one letter</em>.
        </span>{" "}
        <span className={`${s.sentence} ${s.answer}`}>The free call finds which one.</span>
      </p>
    </div>
  );
}
