"use client";

import { useEffect, useState } from "react";
import { herBooks, booksOn, openBook } from "@/lib/book-shelf";
import type { Book } from "@/lib/books";
import BookCover from "./BookCover";
import "./book-shelf.css";

/**
 * Her 4 PDF books, the one for her question first. null while the server is
 * asked whether the books are offered; empty when they are not, or without a
 * lead id. A page calls this once, so the server is asked once.
 */
export function useHerBooks(leadId: string): Book[] | null {
  const [books, setBooks] = useState<Book[] | null>(null);
  useEffect(() => {
    let gone = false;
    void (async () => {
      const on = !!leadId && (await booksOn());
      if (!gone) setBooks(on ? herBooks(leadId) : []);
    })();
    return () => { gone = true; };
  }, [leadId]);
  return books;
}

/** One cover with its Open button. The title is in the picture, and in words for a screen reader. */
function ShelfBook({ book, leadId }: { book: Book; leadId: string }) {
  return (
    <li>
      <BookCover book={book.key} />
      <span id={`shelf-${book.key}`} className="sr-only">{book.title}</span>
      <button
        type="button" id={`shelf-open-${book.key}`} className="shelf-open"
        aria-labelledby={`shelf-open-${book.key} shelf-${book.key}`}
        onClick={() => openBook(book.key, leadId)}
      >
        Open
      </button>
      {book.note && <p className="shelf-note">{book.note}</p>}
    </li>
  );
}

/**
 * /session-booked: the 4 covers under one heading. The page draws it for a woman
 * whose fee opens the books.
 */
export default function BookShelf({ leadId }: { leadId: string }) {
  const books = useHerBooks(leadId);
  if (!books?.length) return null;
  return (
    <section className="shelf" aria-labelledby="shelf-title">
      <h2 id="shelf-title" className="shelf-title">Your 4 PDF books</h2>
      <p className="shelf-line">Start with the first one before our call.</p>
      <ul className="shelf-grid">
        {books.map((b) => <ShelfBook key={b.key} book={b} leadId={leadId} />)}
      </ul>
    </section>
  );
}

/** /booking-confirmed: the books after the first one, small. The page asks for them and draws the first one itself. */
export function OtherBooks({ books, leadId }: { books: Book[]; leadId: string }) {
  return (
    <div className="shelf shelf-small">
      <ul className="shelf-grid" aria-label="The other 3 books">
        {books.map((b) => <ShelfBook key={b.key} book={b} leadId={leadId} />)}
      </ul>
    </div>
  );
}
