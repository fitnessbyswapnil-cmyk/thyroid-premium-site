/**
 * Her lead id leaves the page address before any tracker reads it, and every
 * page that needs it still finds it (lib/lead-link.ts).
 *
 * The first half runs the real inline script against a made-up address and
 * history entry. The second half reads the pages as text.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import {
  LINK_PARAMS,
  bookingLinkParams,
  keepBookingLead,
  keepLeadInPage,
  leadLinkSnippet,
  linkParams,
} from "./lead-link.ts";

/** One history entry: the address she opened, and what the page may do to it. */
function entry(address: string, opts: { state?: unknown; refuses?: boolean } = {}) {
  const url = new URL(address, "https://www.swapnilumbarkarfitness.in");
  const w = {
    location: { pathname: url.pathname, search: url.search, hash: url.hash },
    history: {
      state: (opts.state ?? null) as unknown,
      replaceState(state: unknown, _title: string, to?: string) {
        if (opts.refuses) throw new Error("SecurityError");
        const next = new URL(to ?? w.location.pathname + w.location.search + w.location.hash, url);
        w.history.state = structuredClone(state);
        Object.assign(w.location, { pathname: next.pathname, search: next.search, hash: next.hash });
      },
    },
  };
  return w;
}
type Entry = ReturnType<typeof entry>;
const run = (w: Entry) => vm.runInNewContext(leadLinkSnippet(), w);
const shown = (w: Entry) => w.location.pathname + w.location.search + w.location.hash;

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}
const THROWS = {
  getItem: () => { throw new Error("SecurityError"); },
  setItem: () => { throw new Error("SecurityError"); },
};

test("her lead id, score and order id leave the address, and the page still reads them", () => {
  const w = entry("/decode/quiz?leadId=dq_1_test&s=57");
  run(w);
  assert.equal(shown(w), "/decode/quiz");
  assert.equal(linkParams(w).get("leadId"), "dq_1_test");
  assert.equal(linkParams(w).get("s"), "57");

  for (const name of LINK_PARAMS) {
    const one = entry(`/session-booked?${name}=value_1`);
    run(one);
    assert.equal(shown(one), "/session-booked", name);
    assert.equal(linkParams(one).get(name), "value_1", name);
  }
});

test("everything else in the address stays, byte for byte and in order", () => {
  const w = entry("/decode/quiz?utm_source=ig&fbclid=IwAR1_a-b%2Bc&leadId=dq_1&again=1&stuck=1%20to%203%20years&utm_content=a+b&resume=1#top");
  run(w);
  assert.equal(shown(w), "/decode/quiz?utm_source=ig&fbclid=IwAR1_a-b%2Bc&again=1&stuck=1%20to%203%20years&utm_content=a+b&resume=1#top");
  assert.equal(linkParams(w).get("again"), "1");
  assert.equal(linkParams(w).get("stuck"), "1 to 3 years");
  assert.equal(linkParams(w).get("leadId"), "dq_1");
});

test("a parameter that only looks like one of ours is left alone", () => {
  const w = entry("/decode/quiz?leadIds=1&xleadId=2&utm_s=3&slot=4&leading=5");
  run(w);
  assert.equal(shown(w), "/decode/quiz?leadIds=1&xleadId=2&utm_s=3&slot=4&leading=5");
  assert.equal(w.history.state, null, "nothing moved, nothing rewritten");
});

test("a reload of the clean address still finds her, and keeps what Next put in the entry", () => {
  const w = entry("/decode/quiz?leadId=dq_1&fbclid=F");
  run(w);
  // Next adds its own keys to the entry's state and keeps the rest.
  w.history.state = { ...(w.history.state as object), __NA: true };
  run(w);
  assert.equal(shown(w), "/decode/quiz?fbclid=F");
  assert.equal(linkParams(w).get("leadId"), "dq_1");
  assert.equal((w.history.state as { __NA?: boolean }).__NA, true);
});

test("a new visit to the bare address holds nothing: the quiz starts fresh", () => {
  const w = entry("/decode/quiz");
  run(w);
  assert.equal(linkParams(w).get("leadId"), null);
  assert.equal(shown(w), "/decode/quiz");
});

test("Next keeps the state of the entry a page loads on", () => {
  const next = (p: string) => readFileSync(join(import.meta.dirname, "../node_modules/next/dist/client/components", p), "utf8");
  assert.match(next("router-reducer/create-initial-router-state.js"), /preserveCustomHistoryState: true/);
  assert.match(next("app-router.js"), /\.\.\.pushRef\.preserveCustomHistoryState \? window\.history\.state : \{\}/);
});

test("an address that cannot be rewritten is read as it stands", () => {
  const w = entry("/session-booked?leadId=dq_1&order_id=o_1", { refuses: true });
  assert.doesNotThrow(() => run(w));
  assert.equal(linkParams(w).get("leadId"), "dq_1");
  assert.equal(linkParams(w).get("order_id"), "o_1");
});

test("the booking card's id reaches the calendar page through the tab, and a link outranks it", () => {
  const store = memStore();
  assert.equal(keepBookingLead(store, "dq_card"), true);
  assert.equal(bookingLinkParams(store, entry("/session-booked")).get("leadId"), "dq_card");

  const link = entry("/session-booked?leadId=dq_link");
  run(link);
  assert.equal(bookingLinkParams(store, link).get("leadId"), "dq_link");

  // An order id says who this is on its own: no older lead id is added to it.
  const paid = entry("/session-booked?order_id=o_1");
  run(paid);
  assert.equal(bookingLinkParams(store, paid).get("leadId"), null);
  assert.equal(bookingLinkParams(store, paid).get("order_id"), "o_1");

  // The quiz never reads the tab's id: a bare quiz address is a new quiz.
  assert.equal(linkParams(entry("/decode/quiz")).get("leadId"), null);
});

test("blocked storage: the card is told so, and nothing throws", () => {
  assert.equal(keepBookingLead(THROWS, "dq_1"), false);
  assert.equal(keepBookingLead(null, "dq_1"), false);
  assert.equal(keepBookingLead(memStore(), ""), false);
  // A store that accepts the write and keeps nothing counts as blocked.
  assert.equal(keepBookingLead({ getItem: () => null, setItem: () => {} }, "dq_1"), false);
  assert.equal(bookingLinkParams(THROWS, entry("/session-booked")).get("leadId"), null);
  assert.equal(bookingLinkParams(null, entry("/session-booked?leadId=dq_1")).get("leadId"), "dq_1");
});

// ── Source: the pages ───────────────────────────────────────────────────────
const code = (p: string) =>
  readFileSync(join(import.meta.dirname, "..", p), "utf8")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const QUIZ = code("app/decode/DecodeQuiz.tsx");
const CALENDAR = code("app/session-booked/page.tsx");
const CARD = code("app/schedule/ScheduleClient.tsx");
const SCRIPT = "<script dangerouslySetInnerHTML={{ __html: leadLinkSnippet() }} />";

test("both pages carry the inline script as the first thing in their own markup", () => {
  assert.match(QUIZ, new RegExp(`<section id="quiz"[^>]*>\\s*${SCRIPT.replace(/[{}()/]/g, "\\$&")}`));
  assert.match(CALENDAR, new RegExp(`<main[^>]*>\\s*${SCRIPT.replace(/[{}()/]/g, "\\$&")}`));
  // A plain script: next/script would run it after hydration, beside GTM.
  for (const page of [QUIZ, CALENDAR]) assert.doesNotMatch(page, /next\/script/);
});

test("no page reads the address on its own: every reader takes the same parameters", () => {
  for (const page of [QUIZ, CALENDAR]) assert.doesNotMatch(page, /location\.search|useSearchParams|location\.href\)/);
  assert.equal(QUIZ.split("= linkParams();").length - 1, 4, "the result, the quiz start, the saved taps and the one-tap start");
  assert.equal(CALENDAR.split("bookingLinkParams(handoffStore())").length - 1, 1, "the ids it asks the server about");
});

test("the booking card puts her id in the address only when the tab could not keep it", () => {
  assert.match(CARD, /const kept = keepBookingLead\(handoffStore\(\), leadId\);/);
  assert.match(CARD, /window\.location\.href = `\/session-booked\$\{kept \? "" : `\?leadId=\$\{encodeURIComponent\(leadId\)\}`\}`;/);
  assert.equal(CARD.split("window.location").length - 1, 1, "one way out");
});

test("blocked storage stops neither the gate, the booking card nor the booked page", () => {
  // Each of these reads tab or device storage, which throws where it is blocked.
  assert.match(QUIZ, /try \{\s*utms = getUtmParams\(\); fbclid = getFbclid\(\); visitorId = getVisitorId\(\);\s*\} catch \{/);
  assert.match(CARD, /try \{\s*utms = getUtmParams\(\);\s*fbclid = getFbclid\(\);\s*visitorId = getVisitorId\(\);\s*\} catch \{/);
  const booked = CALENDAR.slice(CALENDAR.indexOf("submittedRef.current = true;"), CALENDAR.indexOf('window.location.href = "/booking-confirmed";'));
  assert.match(booked, /try \{\s*const storedRaw = localStorage\.getItem\(NATIVE_BOOKING_KEY\);/);
});

test("a woman who did the quiz here keeps her result when Back from the payment page loads the page again", () => {
  const w = entry("/decode/quiz?utm_source=ig", { state: { __NA: true } });
  keepLeadInPage("dq_1_test", w);
  assert.equal(linkParams(w).get("leadId"), "dq_1_test");
  assert.equal(shown(w), "/decode/quiz?utm_source=ig", "the address stays without her id");
  assert.equal((w.history.state as { __NA?: boolean }).__NA, true, "the state of Next stays");
  // A page that was opened with her id already holds it.
  const opened = entry("/session-booked?leadId=dq_2_test&order_id=fee_x");
  run(opened);
  const before = structuredClone(opened.history.state);
  keepLeadInPage("dq_2_test", opened);
  assert.deepEqual(opened.history.state, before);
  keepLeadInPage("dq_1_test", entry("/decode/quiz", { refuses: true }));
});
