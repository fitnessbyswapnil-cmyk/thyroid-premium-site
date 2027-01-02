/**
 * lib/book-shelf.ts: runs in the browser. What the pages with her 4 books ask
 * the server, how her lead id reaches the booked page, and what a tap on Open
 * does (app/components/BookShelf.tsx).
 *
 * No element of a page holds her lead id. It goes into the address of a book
 * only on her tap, on a link that is never added to the page (openOnTap).
 */
import { BOOKS, bookHref, type Book, type BookKey } from "./books.ts";
import { openOnTap } from "./business-whatsapp.ts";
import { herQuestion, recallHer } from "./her-question.ts";
import { chromeIntent, inAppBrowser } from "./in-app-browser.ts";
import { payLink } from "./pay-link.ts";

/** How long the question may take. */
const ASK_MS = 8_000;
/** The quiz and /session-booked wait this long at most to hear whether the books are offered. */
export const BOOKS_WAIT_MS = 2_500;

/** Whether the books are offered now. A refusal, no answer, or one that took longer than waitMs is a no. */
export async function booksOn(waitMs = ASK_MS): Promise<boolean> {
  const stop = new AbortController();
  const limit = setTimeout(() => stop.abort(), waitMs);
  try {
    const res = await fetch("/api/books", { cache: "no-store", signal: stop.signal });
    const answer = res.ok ? ((await res.json()) as { on?: unknown } | null) : null;
    return answer?.on === true;
  } catch {
    return false;
  } finally {
    clearTimeout(limit);
  }
}

/**
 * Her 4 books, the one for her question first. When this device does not hold
 * her question they stand in their own order. The book that stands first says
 * "Read this first", and no other does.
 */
export function herBooks(leadId: string): Book[] {
  const first = herQuestion(recallHer(leadId)?.question)?.book ?? BOOKS[0].key;
  const order = [...BOOKS.filter((b) => b.key === first), ...BOOKS.filter((b) => b.key !== first)];
  return order.map((b, i) => (i === 0 ? { ...b, note: "Read this first" } : b));
}

/**
 * The order after the call: the book about weight that comes back first, then
 * the other two she has not had, and the one she read before the call last. If
 * she read that one before the call, the other three come first.
 */
export function afterCallBooks(books: readonly Book[]): Book[] {
  const [read, ...rest] = books;
  const next = [...rest.filter((b) => b.key === "back"), ...rest.filter((b) => b.key !== "back")];
  return [...next, read].map((b, i) => ({ ...b, note: i === 0 ? "Read this next" : undefined }));
}

/** /session-booked on her own link: all 4 books are open there after the call. */
export const booksPageLink = payLink;

// ── To the booked page ───────────────────────────────────────────────────────

/** This tab's lead id, written once her fee has opened the calendar or her time is booked on it. */
export const BOOKS_LEAD_KEY = "books_lead_id";
/** "1" when the server said that all 4 were open for her before. */
const BOOKS_ALL_KEY = "books_all";
type Store = Pick<Storage, "getItem" | "setItem">;

export function keepBooksLead(store: Store | null, leadId: string, all = false): void {
  if (!leadId) return;
  try {
    store?.setItem(BOOKS_LEAD_KEY, leadId);
    store?.setItem(BOOKS_ALL_KEY, all ? "1" : "");
  } catch { /* blocked storage: the booked page shows no books */ }
}

export function booksLead(store: Store | null): string {
  try {
    return store?.getItem(BOOKS_LEAD_KEY) ?? "";
  } catch {
    return "";
  }
}

export function booksWereOpen(store: Store | null): boolean {
  try {
    return store?.getItem(BOOKS_ALL_KEY) === "1";
  } catch {
    return false;
  }
}

// ── Her tap ──────────────────────────────────────────────────────────────────

/**
 * Opens one book from her tap: in a new tab, or in this window where a new tab
 * is refused. The browser inside Instagram on Android shows no PDF, so there
 * the book opens in Chrome.
 */
export function openBook(key: BookKey, leadId: string): void {
  const href = bookHref(key, leadId);
  const inApp = inAppBrowser(navigator.userAgent);
  if (inApp === "android") {
    window.location.href = chromeIntent(new URL(href, window.location.href).href);
    return;
  }
  let opened = false;
  if (inApp === "ios") {
    const tab = window.open(href, "_blank");
    if (tab) tab.opener = null;
    opened = !!tab;
  } else {
    openOnTap({ preventDefault: () => { opened = true; } }, href);
  }
  if (!opened) window.location.href = href;
}
