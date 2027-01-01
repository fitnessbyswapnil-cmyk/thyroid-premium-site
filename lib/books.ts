/**
 * lib/books.ts: PURE. The 4 PDF books that come with the call fee: their
 * words, their addresses, and which fees open them. Used by the pages and by
 * the server. The files are opened by GET /api/books/[book] (lib/books-access).
 */
import type { FeeStatus } from "./call-fee.ts";

export type BookKey = "little" | "back" | "mondays" | "normal";

export type Book = {
  key: BookKey;
  title: string;
  line: string;
  /** Said under its cover once she has paid: herBooks (lib/book-shelf) gives one to the book that stands first. */
  note?: string;
};

export const BOOKS: readonly Book[] = [
  {
    key: "little",
    title: "I Eat So Little. Nobody Believes Me.",
    line: "3 hidden reasons your weight goes up, and how to find yours.",
  },
  {
    key: "back",
    title: "Before Your Weight Comes Back Again",
    line: "Why it comes back after a diet, and what to do before the next one.",
  },
  {
    key: "mondays",
    title: "How Many More Mondays?",
    line: "Why you stop by Thursday, and one small plan that fits your day.",
  },
  {
    key: "normal",
    title: "Report Says Normal. Body Says No.",
    line: "6 things your thyroid report does not check, and what to ask your doctor.",
  },
];

/** The book with this key, or null. */
export const bookOf = (key: unknown): Book | null => BOOKS.find((b) => b.key === key) ?? null;

/** Where her Open button goes. */
export const bookHref = (key: BookKey, leadId: string): string => `/api/books/${key}?leadId=${encodeURIComponent(leadId)}`;

/**
 * Whether a fee in this state opens the books. Every state but "created" does:
 * the books stay hers after the call, after a late cancel and after a refund.
 * "extra" is a second payment of hers, so it is paid too.
 */
const OPENS: Record<FeeStatus, boolean> = { created: false, paid: true, waived: true, used: true, refunded: true, extra: true };
export const feeOpensBooks = (status: FeeStatus): boolean => OPENS[status] === true;
