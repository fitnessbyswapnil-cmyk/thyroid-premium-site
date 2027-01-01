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

test("the booked page takes the lead id from the tab, and shows the books before the report and the call", () => {
  const page = readFileSync(join(import.meta.dirname, "..", "app/booking-confirmed/page.tsx"), "utf8");
  assert.match(page, /const \[booksFor\] = useState\(\(\) => booksLead\(handoffStore\(\)\)\);/);
  const at = ["<h1", "<BookShelf leadId={booksFor} tonight />", "Before the call: send your report on WhatsApp.</h2>", "On the call: we start with your question.</h2>", "Watch before our call</h2>"].map((x) => page.indexOf(x));
  assert.ok(at[0] > 0 && at.every((n, i) => i === 0 || n > at[i - 1]), String(at));
});
