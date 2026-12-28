"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** The bar is down while any of these is on screen: the hero, the plans, a
 *  plan button, another button to the plans, or the footer. The footer keeps
 *  the page's last lines clear, so no space is added under the page. */
const HIDES = '#top, #plans, [data-plan-button], a[href="#plans"], .legal-footer';

/** Down until the observer's first report, so it never flashes on load. While
 *  down it is inert: no tap, no tab stop, not read out. */
export default function StickyShell({ children }: { children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);

  useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    const onScreen = new Set<Element>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) onScreen.add(e.target);
        else onScreen.delete(e.target);
      }
      setUp(onScreen.size === 0);
    });
    for (const el of document.querySelectorAll(HIDES)) {
      if (!bar.current?.contains(el)) io.observe(el);
    }
    return () => io.disconnect();
  }, []);

  return (
    <div ref={bar} className="pp-sticky" data-up={up} inert={!up}>
      {children}
    </div>
  );
}
