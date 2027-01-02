import type { BookKey } from "@/lib/books";

/** The picture of each book, 502 x 754 with a clear background (public/books). */
const PICTURE: Record<BookKey, string> = {
  little: "/books/book-i-eat-so-little.webp",
  back: "/books/book-before-your-weight-comes-back.webp",
  mondays: "/books/book-how-many-more-mondays.webp",
  normal: "/books/book-report-says-normal.webp",
};

/**
 * The picture of a book. Its width is set by the stylesheet of the place it
 * stands in. The title always stands beside it in words, so a screen reader
 * passes over the picture. `now` loads it at once, for a place on the first screen.
 */
export default function BookCover({ book, now = false }: { book: BookKey; now?: boolean }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="cvr" src={PICTURE[book]} alt="" width={502} height={754} loading={now ? "eager" : "lazy"} decoding="async" />;
}
