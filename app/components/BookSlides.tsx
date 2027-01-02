"use client";

import { useEffect, useState } from "react";
import type { Book } from "@/lib/books";
import BookCover from "./BookCover";

const EVERY_MS = 2600;
/** Where a cover stands, counted from the one in front. */
const PLACES = ["front", "right", "back", "left"] as const;

/**
 * The 4 covers, one in front and the next one coming forward every 2.6 seconds.
 * The first of `shelf` starts in front. They stand still with reduced motion
 * and while the tab is hidden. The look is in app/decode/premium/call-offer.css.
 */
export default function BookSlides({ shelf }: { shelf: readonly Book[] }) {
  const [front, setFront] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => { if (!document.hidden) setFront((n) => n + 1); }, EVERY_MS);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="co-slides" aria-hidden="true">
      {shelf.map((b, n) => (
        <div key={b.key} className="co-slide" data-at={PLACES[(((n - front) % PLACES.length) + PLACES.length) % PLACES.length]}>
          <BookCover book={b.key} now />
        </div>
      ))}
    </div>
  );
}
