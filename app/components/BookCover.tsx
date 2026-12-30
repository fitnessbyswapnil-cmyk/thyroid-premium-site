import type { BookKey } from "@/lib/books";

/** The picture of each book, 502 x 754 with a clear background (public/books). */
const PICTURE: Record<BookKey, string> = {
  report: "/books/book-read-your-thyroid-report.webp",
  stuck: "/books/book-why-your-weight-is-stuck.webp",
  kitchen: "/books/book-roti-rice-and-thyroid.webp",
  diary: "/books/book-7-day-energy-diary.webp",
};

/**
 * The picture of a book. Its width is set by the stylesheet of the place it
 * stands in. The title always stands beside it in words, so a screen reader
 * passes over the picture.
 */
export default function BookCover({ book }: { book: BookKey }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="cvr" src={PICTURE[book]} alt="" width={502} height={754} loading="lazy" decoding="async" />;
}
