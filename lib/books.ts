/**
 * lib/books.ts: PURE. The 4 PDF books that come with the call fee: their
 * words, their addresses, and which fees open them. Used by the pages and by
 * the server. The files are opened by GET /api/books/[book] (lib/books-access).
 */
import type { FeeStatus } from "./call-fee.ts";

export type BookKey = "report" | "stuck" | "kitchen" | "diary";

export type Book = {
  key: BookKey;
  title: string;
  line: string;
  /** Said under its cover once she has paid. */
  note?: string;
};

export const BOOKS: readonly Book[] = [
  {
    key: "report",
    title: "Read Your Thyroid Report",
    line: "Know what TSH, T3 and T4 are telling you, and what to ask your doctor.",
    note: "Read this first",
  },
  {
    key: "stuck",
    title: "Why Your Weight Is Stuck",
    line: "7 common reasons, with a 2-minute check to spot yours.",
  },
  {
    key: "kitchen",
    title: "Roti, Rice and Thyroid",
    line: "Which food fears you can drop, in your own kitchen.",
  },
  {
    key: "diary",
    title: "The 7-Day Energy Diary",
    line: "One small change a day. Bring the filled page to your call.",
    note: "Bring this to the call",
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
