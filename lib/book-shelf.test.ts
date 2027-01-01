/**
 * What the pages with her 4 books ask the server, and how her lead id reaches
 * /booking-confirmed. The screens and the taps are run in
 * lib/session-booked-view.test.ts. Every id here is made up.
 */
import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { booksLead, booksOn, herBooks, keepBooksLead } from "./book-shelf.ts";
import { BOOKS } from "./books.ts";
import { HER_QUESTIONS, rememberHer } from "./her-question.ts";

const LEAD = "dq_1766900000000_aaaaaa";
const answers = (make: () => Response | Promise<Response>) => mock.method(globalThis, "fetch", async () => make());
afterEach(() => mock.restoreAll());

test("the books are offered only when the server says so in plain words", async () => {
  for (const [make, on] of [
    [() => Response.json({ on: true }), true],
    [() => Response.json({ on: false }), false],
    [() => Response.json({ on: "yes" }), false],
    [() => Response.json(null), false],
    [() => new Response("<html>"), false],
    [() => Response.json({ on: true }, { status: 500 }), false],
    [() => Promise.reject(new TypeError("Failed to fetch")), false],
  ] as [() => Response | Promise<Response>, boolean][]) {
    answers(make);
    assert.equal(await booksOn(), on);
    mock.restoreAll();
  }
});

test("the book for her question stands first, and only the first may say 'Read this first'", () => {
  const order = () => herBooks(LEAD).map((b) => b.key);
  const own = BOOKS.map((b) => b.key);
  assert.deepEqual(order(), own, "no window: nothing is known");
  const m = new Map<string, string>();
  const localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  Object.defineProperty(globalThis, "window", { value: { localStorage }, configurable: true });
  try {
    assert.deepEqual([order(), herBooks(LEAD)[0].note], [own, "Read this first"]);
    for (const h of HER_QUESTIONS) {
      rememberHer(LEAD, { question: h.stored });
      assert.deepEqual(order(), [h.book, ...own.filter((k) => k !== h.book)], h.ask);
      assert.ok(herBooks(LEAD).every((b) => b.note !== "Read this first"), h.ask);
      assert.equal(herBooks(LEAD).find((b) => b.key === "diary")!.note, "Bring this to the call");
      assert.deepEqual(herBooks("dq_1766900000000_bbbbbb").map((b) => b.key), own, "another lead id");
    }
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("her lead id is kept for this tab, and blocked storage only means no books", () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  keepBooksLead(store, "");
  assert.equal(booksLead(store), "");
  keepBooksLead(store, LEAD);
  assert.equal(booksLead(store), LEAD);
  const refuses = () => { throw new Error("SecurityError"); };
  const blocked = { getItem: refuses, setItem: refuses };
  keepBooksLead(blocked, LEAD);
  assert.equal(booksLead(blocked), "");
  assert.equal(booksLead(null), "");
});

test("the booked page takes the lead id from the tab: her first book is a row above Confirm on WhatsApp, the other three stand below it", () => {
  const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
  const page = read("app/booking-confirmed/page.tsx");
  assert.match(page, /const \[booksFor\] = useState\(\(\) => booksLead\(handoffStore\(\)\)\);/);
  assert.match(page, /const books = useHerBooks\(booksFor\);/);
  const at = [
    "<FunnelSteps at={4} />", "<h1", "Add to Google Calendar\n", "We start with your question</p>", 'title="Send your thyroid report"',
    '"Invite your family"', 'title="Read your first book tonight"', "            Confirm on WhatsApp\n",
    "Your Meet link comes on WhatsApp 1 hour before. It is also in your email.\n",
    "<OtherBooks books={otherBooks} leadId={booksFor} />", "Watch before our call</h2>", "100+ thyroid women coached",
  ].map((x) => page.indexOf(x));
  assert.ok(at[0] > 0 && at.every((n, i) => i === 0 || n > at[i - 1]), String(at));
  // One question to the server for a page: the hook asks, and OtherBooks is handed the answer.
  assert.equal(page.split("useHerBooks(").length - 1, 1);
  const shelf = read("app/components/BookShelf.tsx");
  assert.equal(shelf.split("booksOn()").length - 1, 1);
  assert.doesNotMatch(shelf.slice(shelf.indexOf("export function OtherBooks(")), /useHerBooks|booksOn/);
});
