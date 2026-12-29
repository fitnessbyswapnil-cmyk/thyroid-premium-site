"use client";

import { useEffect, useState } from "react";
import { booksOn, openBook } from "@/lib/book-shelf";
import { BOOKS } from "@/lib/books";
import BookCover from "./BookCover";
import "./book-shelf.css";

/**
 * "Your 4 books": the covers with an Open button each, on /session-booked and
 * /booking-confirmed. The page draws it for a woman whose fee opens the books.
 * It shows once the server says that the books are offered; until then, nothing.
 */
export default function BookShelf({ leadId }: { leadId: string }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    let gone = false;
    void (async () => {
      const on = !!leadId && (await booksOn());
      if (!gone) setShow(on);
    })();
    return () => { gone = true; };
  }, [leadId]);

  if (!show) return null;
  return (
    <section className="shelf" aria-labelledby="shelf-title">
      <h2 id="shelf-title" className="shelf-title">Your 4 books</h2>
      <p className="shelf-line">Start with the first one before our call.</p>
      <ul className="shelf-grid">
        {BOOKS.map((b) => (
          <li key={b.key}>
            <BookCover book={b.key} decorative />
            <span id={`shelf-${b.key}`} className="sr-only">{b.title}</span>
            <button
              type="button" id={`shelf-open-${b.key}`} className="shelf-open"
              aria-labelledby={`shelf-open-${b.key} shelf-${b.key}`}
              onClick={() => openBook(b.key, leadId)}
            >
              Open
            </button>
            {b.note && <p className="shelf-note">{b.note}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
