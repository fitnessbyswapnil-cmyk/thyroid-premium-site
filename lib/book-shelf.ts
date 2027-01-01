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
 * her question they stand in their own order. Only the book that stands first
 * may say "Read this first".
 */
export function herBooks(leadId: string): Book[] {
  const first = herQuestion(recallHer(leadId)?.question)?.book ?? BOOKS[0].key;
  const order = [...BOOKS.filter((b) => b.key === first), ...BOOKS.filter((b) => b.key !== first)];
  return order.map((b, i) => (i > 0 && b.key === BOOKS[0].key ? { ...b, note: undefined } : b));
}

// ── To the booked page ───────────────────────────────────────────────────────

/** This tab's lead id, written once her fee has opened the calendar or her time is booked on it. */
export const BOOKS_LEAD_KEY = "books_lead_id";
type Store = Pick<Storage, "getItem" | "setItem">;

export function keepBooksLead(store: Store | null, leadId: string): void {
  try {
    if (leadId) store?.setItem(BOOKS_LEAD_KEY, leadId);
  } catch { /* blocked storage: the booked page shows no books */ }
}

export function booksLead(store: Store | null): string {
  try {
    return store?.getItem(BOOKS_LEAD_KEY) ?? "";
  } catch {
    return "";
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
