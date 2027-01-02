"use client";

import { useEffect, useState } from "react";
import { afterCallBooks, booksOn, herBooks, openBook } from "@/lib/book-shelf";
import type { Book } from "@/lib/books";
import type { Shelf } from "@/lib/session-booked-view";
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

/** One cover with its Open button, or without it while the book waits for the call. The title is in the picture, and in words for a screen reader. */
function ShelfBook({ book, leadId, waits = false }: { book: Book; leadId: string; waits?: boolean }) {
  return (
    <li data-waits={waits || undefined}>
      <BookCover book={book.key} />
      <span id={`shelf-${book.key}`} className="sr-only">{book.title}</span>
      {!waits && (
        <button
          type="button" id={`shelf-open-${book.key}`} className="shelf-open"
          aria-labelledby={`shelf-open-${book.key} shelf-${book.key}`}
          onClick={() => openBook(book.key, leadId)}
        >
          Open
        </button>
      )}
      {!waits && book.note && <p className="shelf-note">{book.note}</p>}
    </li>
  );
}

/**
 * /session-booked: her books under one heading. The page draws it for a woman
 * whose fee opens them, and says which (booksUnder in lib/session-booked-view).
 * `offered`: the page has heard that the books are offered, so the shelf is
 * drawn at once and nothing is asked again.
 */
export default function BookShelf({ leadId, shelf, offered }: { leadId: string; shelf: Shelf; offered: boolean }) {
  const asked = useHerBooks(offered ? "" : leadId);
  const books = offered ? herBooks(leadId) : asked;
  if (!books?.length) return null;
  if (shelf === "first") {
    return (
      <>
        <section className="shelf" aria-labelledby="shelf-title">
          <h2 id="shelf-title" className="shelf-title">Before our call</h2>
          <ul className="shelf-grid"><ShelfBook book={books[0]} leadId={leadId} /></ul>
        </section>
        <OtherBooks books={books.slice(1)} leadId={leadId} line="These 3 books open then, on this page." />
      </>
    );
  }
  return (
    <section className="shelf" aria-labelledby="shelf-title">
      <h2 id="shelf-title" className="shelf-title">Your 4 PDF books are open</h2>
      <ul className="shelf-grid">
        {(shelf === "after" ? afterCallBooks(books) : books).map((b) => <ShelfBook key={b.key} book={b} leadId={leadId} />)}
      </ul>
    </section>
  );
}

/**
 * The other 3 books, small: on /booking-confirmed, and on /session-booked while
 * her call is ahead. They wait for the call, and `line` says where they open.
 * `open`: an earlier call of hers opened them already.
 */
export function OtherBooks({ books, leadId, line, open = false }: { books: Book[]; leadId: string; line: string; open?: boolean }) {
  if (open) {
    return (
      <section className="shelf shelf-small" aria-labelledby="shelf-after">
        <h2 id="shelf-after" className="shelf-title">Your other 3 books</h2>
        <ul className="shelf-grid">
          {books.map((b) => <ShelfBook key={b.key} book={b} leadId={leadId} />)}
        </ul>
      </section>
    );
  }
  return (
    <section className="shelf shelf-small" aria-labelledby="shelf-after">
      <h2 id="shelf-after" className="shelf-title">After our call</h2>
      <p className="shelf-line">{line}</p>
      <ul className="shelf-grid">
        {books.map((b) => <ShelfBook key={b.key} book={b} leadId={leadId} waits />)}
      </ul>
    </section>
  );
}
