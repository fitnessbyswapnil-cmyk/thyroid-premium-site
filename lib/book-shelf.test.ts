/**
 * What the pages with her 4 books ask the server, and how her lead id reaches
 * /booking-confirmed. The screens and the taps are run in
 * lib/session-booked-view.test.ts. Every id here is made up.
 */
import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { booksLead, booksOn, keepBooksLead } from "./book-shelf.ts";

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

test("the booked page takes the lead id from the tab, and shows the books after the list for the call", () => {
  const page = readFileSync(join(import.meta.dirname, "..", "app/booking-confirmed/page.tsx"), "utf8");
  assert.match(page, /const \[booksFor\] = useState\(\(\) => booksLead\(handoffStore\(\)\)\);/);
  const at = page.indexOf("<BookShelf leadId={booksFor} />");
  assert.ok(at > page.indexOf("Before our call</h2>") && at < page.indexOf("Watch before our call</h2>"));
});
