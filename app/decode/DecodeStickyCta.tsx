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
 * The line under it says the first call is free and what the coaching starts
 * at, in the same words as every other button: it qualifies the click.
 */

import { useEffect, useRef, useState } from "react";

/** `fromTop`: up from page load, as on the reference page the redesign
 *  follows (docs/decode-redesign-feeldvibes-style.md), EXCEPT while an inline
 *  Book button is on screen (see below), so on a phone the hero's own button
 *  shows alone on the first screen. Default off keeps the 20% scroll trigger
 *  for any other caller. */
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
  // The bar and the inline buttons are the same button, in the same red, with
  // the same words — so whenever an inline one scrolled into view the page
  // showed her the identical offer twice at once, one of them pinned over the
  // content she was reading. Two of the same button is not twice the pull; it
  // reads as a page shouting, and it costs the bar the thing that makes a
  // sticky CTA work, which is being the ONLY one.
  //
  // So the bar yields to the inline buttons and comes back when they leave.
  // Nothing about the labels changes: lib/decode-landing.test.ts still holds
  // every CTA to the ad's exact wording, and all of them are still on the page.
  //
  // 7-Dec-2026: an inline button is any link to the quiz outside the bar
  // (the hero's included), and ANY part of one on screen counts. Until then
  // the observer ignored the bottom 140px and wanted a third of a button,
  // so on a 390x844 phone the hero's own button (then y 765-822) sat in the
  // ignored strip: the bar showed on the first screen and covered it. With
  // the whole screen as the root there is one edge per button, so the bar
  // changes once per crossing and cannot flicker on a slow scroll: it slides
  // away as a button's first pixel arrives (from under the bar) and comes
  // back once its last pixel has left. Between buttons (the results wall,
  // the stories) it is up.
  const [inlineOnScreen, setInlineOnScreen] = useState(false);
  // Until the observer's first report the bar stays down: showing it on the
  // first frame and pulling it back one frame later is exactly the flash on
  // load this exists to prevent.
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
    const seen = new Set<Element>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) e.isIntersecting ? seen.add(e.target) : seen.delete(e.target);
        setInlineOnScreen(seen.size > 0);
        setInlineKnown(true);
      },
      { threshold: 0 },
    );
    inline.forEach((el) => io.observe(el));
    return () => io.disconnect();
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
    // cream bar that floats over the page with one red pill in it, clear of
    // the phone's home bar. Its colours, padding, shadow and motion live in
    // app/decode/premium/score-sticky.css; the logic above is unchanged. The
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
        <p className="cta-cost">
          <span className="cta-sub">First call free &middot; 3-month coaching from ₹20,000</span>
        </p>
      </div>
    </div>
  );
}
