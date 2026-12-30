"use client";

/**
 * The /decode sticky bar.
 *
 * Deliberately NOT app/components/StickyBookingBar: that one calls
 * useScarcity().goToCta(), which routes to the FREE consultation flow. On this
 * page that is the wrong destination, and it would quietly leak paid traffic
 * into the free funnel — where it would also fire the wrong conversion event.
 * So this is a small anchor-only twin: same 20% scroll trigger, same body
 * padding handling, no ScarcityProvider dependency.
 *
 * The label is the ad's label, character for character, and so are the other
 * two CTAs on the page. It used to read "Schedule my…  12 quick questions
 * first" — a different verb AND no price, which meant the last thing a
 * visitor saw before deciding disagreed with the creative that brought her.
 * The line under it says what the call costs and that the coaching is separate,
 * in the same words as every other button (CostLine): it qualifies the click.
 */

import { useEffect, useRef, useState } from "react";
import CostLine from "./CostLine";

/** `fromTop`: up from page load, as on the reference page the redesign
 *  follows (docs/decode-redesign-feeldvibes-style.md), EXCEPT while an inline
 *  Book button is on screen and not cut by the bottom edge (see below), so
 *  the first screen has one full button: the hero's own, or the bar's. Default
 *  off keeps the 20% scroll trigger for any other caller. */
export default function DecodeStickyCta({ fromTop = false }: { fromTop?: boolean } = {}) {
  const barRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  // Once she has finished the quiz the bar has nothing left to ask for — the
  // real CTA is on screen — so it retires rather than repeating itself.
  const [retired, setRetired] = useState(false);
  useEffect(() => {
    const off = () => setRetired(true);
    window.addEventListener("decode-quiz-done", off);
    return () => window.removeEventListener("decode-quiz-done", off);
  }, []);

  useEffect(() => {
    const onScroll = () => {
      if (fromTop) return setVisible(true);
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (max <= 0) return;
      setVisible(fromTop || window.scrollY / max >= 0.2);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, [fromTop]);

  // Stand down while a real CTA is on screen.
  //
  // The bar and the inline buttons are the same button with the same words,
  // so two of them at once is the same offer twice. The bar yields to the
  // inline buttons and comes back when they leave. An inline button is any
  // link to the quiz outside the bar, the hero's included.
  //
  // The rule: the bar is down while some inline button has a part on screen
  // AND its bottom edge is at or above the bottom of the screen. So:
  //   - below the screen, or cut by its bottom edge: the bar is up, and it is
  //     taller than a button, so it covers the cut strip;
  //   - whole on screen: the bar is down and never covers it (7-Dec-2026: on
  //     a 390x844 phone the bar sat on the hero's own button);
  //   - leaving past the top edge: the bar stays down until its last pixel
  //     has gone.
  //
  // Two observers, one edge each, so the bar changes once per crossing:
  //   - `part`: any part on screen. The root is the whole screen.
  //   - `clear`: not cut by the bottom edge. The root reaches far above the
  //     screen, so only the bottom edge can cut a button here. 0.99 and not 1:
  //     at a fractional scroll position a whole button can measure 0.9999.
  // Both follow the viewport, so a browser toolbar that slides away or a
  // rotation is one more crossing, with no scroll needed.
  const [inlineOnScreen, setInlineOnScreen] = useState(false);
  // Until both observers have reported the bar stays down, so it never
  // flashes up on load.
  const [inlineKnown, setInlineKnown] = useState(false);
  useEffect(() => {
    const bar = barRef.current;
    const inline = [...document.querySelectorAll<HTMLElement>('a[href^="/decode/quiz"]')].filter(
      (el) => !bar?.contains(el),
    );
    if (!inline.length || !("IntersectionObserver" in window)) {
      setInlineKnown(true);
      return;
    }
    const part = new Map<Element, boolean>();
    const clear = new Map<Element, boolean>();
    const settle = () => {
      if (!part.size || !clear.size) return;
      setInlineOnScreen(inline.some((el) => part.get(el) && clear.get(el)));
      setInlineKnown(true);
    };
    const partIo = new IntersectionObserver(
      (entries) => {
        for (const e of entries) part.set(e.target, e.isIntersecting);
        settle();
      },
      { threshold: 0 },
    );
    const clearIo = new IntersectionObserver(
      (entries) => {
        for (const e of entries) clear.set(e.target, e.intersectionRatio >= 0.99);
        settle();
      },
      { rootMargin: "100000px 0px 0px 0px", threshold: 0.99 },
    );
    for (const el of inline) {
      partIo.observe(el);
      clearIo.observe(el);
    }
    return () => {
      partIo.disconnect();
      clearIo.disconnect();
    };
  }, []);

  const show = visible && !retired && inlineKnown && !inlineOnScreen;

  // Reserve exactly the bar's own height at the bottom of the page.
  //
  // This used to be a hard-coded 84px, which was already ~50px short: at 375px
  // the label wraps to two lines and the sub-line to two more, so the bar is
  // about 134px tall and was sitting on top of the last of the page. A fixed
  // number cannot survive a copy change — the pixel it needs to match is a
  // consequence of the words in it — so it is measured instead, and re-measured
  // when the viewport changes.
  useEffect(() => {
    if (!show) {
      document.body.style.paddingBottom = "";
      return;
    }
    const apply = () => {
      const h = barRef.current?.offsetHeight ?? 0;
      document.body.style.paddingBottom = h ? `${h}px` : "";
    };
    apply();
    const ro = new ResizeObserver(apply);
    if (barRef.current) ro.observe(barRef.current);
    window.addEventListener("resize", apply);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", apply);
      document.body.style.paddingBottom = "";
    };
  }, [show]);

  return (
    // 6-Dec-2026 premium look (docs/decode-premium-plan-2026-12-06.md): a
    // bar that floats over the page with one pill in it, clear of the phone's
    // home bar. Its colours, padding, shadow and motion live in
    // app/decode/premium/score-sticky.css. The
    // bar takes taps only while it is up, so a tap beside the pill never falls
    // through to whatever the bar is covering.
    <div
      ref={barRef}
      aria-hidden={!show}
      className="decode-sticky-bar fixed inset-x-0 bottom-0 z-40"
      style={{
        transform: show ? "translateY(0)" : "translateY(110%)",
        pointerEvents: show ? "auto" : "none",
      }}
    >
      {/* The same pill as the page's own buttons: label and arrow on one
          line, the cost as small text under it. */}
      <div className="book-block">
        <a
          href="/decode/quiz"
          className="cta-button cta-pill cta-sticky mx-auto"
          style={{ textDecoration: "none" }}
          tabIndex={show ? 0 : -1}
        >
          Book my 1-1 Thyroid Consultation
          <svg aria-hidden="true" className="cta-arrow" width="18" height="18" viewBox="0 0 10 10" fill="none">
            <path d="M1 5h7.5" />
            <polyline points="5,1 9,5 5,9" />
          </svg>
        </a>
        <CostLine />
      </div>
    </div>
  );
}
