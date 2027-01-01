"use client";

import { useEffect, useState } from "react";
import { herBooks, booksOn, openBook } from "@/lib/book-shelf";
import type { Book } from "@/lib/books";
import BookCover from "./BookCover";
import "./book-shelf.css";

/**
 * Her 4 PDF books: the covers with an Open button each, the one for her question
 * first. The page draws it for a woman whose fee opens the books. It shows once
 * the server says that the books are offered; until then, nothing.
 *
 * On /session-booked they stand in one grid. On /booking-confirmed (tonight) the
 * first one stands large under its own heading, and the other three below it.
 */
export default function BookShelf({ leadId, tonight = false }: { leadId: string; tonight?: boolean }) {
  const [books, setBooks] = useState<Book[] | null>(null);

  useEffect(() => {
    let gone = false;
    void (async () => {
      const on = !!leadId && (await booksOn());
      if (!gone) setBooks(on ? herBooks(leadId) : null);
    })();
    return () => { gone = true; };
  }, [leadId]);

  if (!books) return null;

  const open = (b: Book) => (
    <>
      <button
        type="button" id={`shelf-open-${b.key}`} className="shelf-open"
        aria-labelledby={`shelf-open-${b.key} shelf-${b.key}`}
        onClick={() => openBook(b.key, leadId)}
      >
        Open
      </button>
      {b.note && <p className="shelf-note">{b.note}</p>}
    </>
  );
  const [first, ...others] = books;

  return (
    <section className={tonight ? "shelf shelf-tonight" : "shelf"} aria-labelledby="shelf-title">
      <h2 id="shelf-title" className="shelf-title">{tonight ? "Tonight: open your first book." : "Your 4 PDF books"}</h2>
      {tonight ? (
        <div className="shelf-first">
          <BookCover book={first.key} />
          <div>
            <p id={`shelf-${first.key}`} className="shelf-name">{first.title}</p>
            {open(first)}
          </div>
        </div>
      ) : (
        <p className="shelf-line">Start with the first one before our call.</p>
      )}
      <ul className="shelf-grid">
        {(tonight ? others : books).map((b) => (
          <li key={b.key}>
            <BookCover book={b.key} />
            <span id={`shelf-${b.key}`} className="sr-only">{b.title}</span>
            {open(b)}
          </li>
        ))}
      </ul>
    </section>
  );
}
