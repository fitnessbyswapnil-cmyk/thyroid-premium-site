/**
 * /booking-confirmed: the "bring whoever decides with you" rule, the rows she
 * sees in each case, the footer's qualification wording, and a guard that the
 * page's tracking stayed frozen.
 *
 * The page fires Schedule, the event the ads optimise for. Display edits to it
 * must leave every tracking line byte-identical, so the frozen block is held
 * here as text.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import {
  HAS_REPORT_KEY, MONEY_DECISION_KEY, MONEY_DECISION_MAX_AGE_MS,
  decidesTogether, recallMoneyDecision, recallNoReport, rememberMoneyDecision, rememberReport, showFamilyBlock,
} from "./booked-page-family.ts";
import { BUDGET_ANSWERS, BUDGET_DISCUSS, BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS } from "./budget-answers.ts";
import { BOOKS_LEAD_KEY } from "./book-shelf.ts";
import { partnerAskedAfter } from "./decode-commitment.ts";
import { HER_QUESTIONS, KEPT_KEY } from "./her-question.ts";

const ROOT = join(import.meta.dirname, "..");
const PAGE = readFileSync(join(ROOT, "app/booking-confirmed/page.tsx"), "utf8");
const QUIZ = readFileSync(join(ROOT, "app/decode/DecodeQuiz.tsx"), "utf8");

/** Code and copy only, so a comment explaining the history cannot satisfy or
 *  fail a wording check. */
const code = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const YES = "Yes, I decide on my own";
const SPOUSE = "No, I need to discuss it with my spouse or family";

// ── The decision ─────────────────────────────────────────────────────────────

test("the two answers tested here are the quiz's own wording", () => {
  assert.ok(QUIZ.includes(`"${YES}"`), "quiz yes option changed");
  assert.ok(QUIZ.includes(`"${SPOUSE}"`), "quiz spouse option changed");
});

test("she decides on her own: the family block is hidden", () => {
  assert.equal(showFamilyBlock(YES), false);
});

test("she decides with spouse or family: the family block is shown", () => {
  assert.equal(showFamilyBlock(SPOUSE), true);
});

test("answer unknown (other funnel, direct visit, cleared storage): shown", () => {
  for (const v of [undefined, null, "", "   ", "something else"]) {
    assert.equal(showFamilyBlock(v), true, String(v));
  }
});

// ── The footer ───────────────────────────────────────────────────────────────

test("footer says the certificates are a qualification, not current certification", () => {
  const src = code(PAGE);
  assert.match(src, /"ACE & INFS qualified"/);
  assert.doesNotMatch(src, /INFS certified/);
});

// ── Tracking stays frozen ───────────────────────────────────────────────────

test("tracking imports are unchanged", () => {
  for (const line of [
    'import { claimScheduleOnce, trackSchedule } from "../lib/analytics";',
    'import { clarityTag } from "../lib/clarity";',
    'import { persistUserIdentity } from "../components/tracking/UserIdentityTracker";',
  ]) {
    assert.ok(PAGE.includes(line), line);
  }
});

// 9-Dec-2026 (TRK-02), changed on purpose with the page: the booking now comes
// from the hand-off (lib/booking-handoff), not from the page address, and the
// Schedule block asks scheduleDecision for the id. lib/booking-handoff.test.ts
// runs that block both ways. The id is still schedule_<uid>.
test("an old link's query is still stripped in the first render, and the booking comes from the hand-off", () => {
  assert.ok(PAGE.includes('      history.replaceState(null, "", window.location.pathname);'));
  assert.ok(PAGE.includes("  const [handoff] = useState(readBookingHandoff);"));
  assert.ok(PAGE.includes("  const { uid, name, date, time } = handoff ?? NO_BOOKING;"));
  assert.ok(!PAGE.includes("captureAndScrubParams"), "the address is no longer read");
});

test("the Schedule block is byte-identical", () => {
  const FROZEN = [
    "    // Keep identity hydrated for the Schedule advanced-matching signals.",
    "    try {",
    '      if (name) persistUserIdentity({ first_name: name.split(" ")[0] });',
    "    } catch { /* non-critical */ }",
    "",
    "    // Clarity session tag: she booked (stage only; app/lib/clarity).",
    '    if (uid) clarityTag("funnel_stage", "booked");',
    "",
    "    // ── Schedule, when the server says it is due ──────────────────────────────",
    "    // Only for a booking the calendar page handed over (uid is empty without",
    "    // a hand-off), and only once per booking: the claim is durable across tabs",
    "    // and restarts, and it is made only when the event fires, so a reload while",
    "    // the page still asks loses nothing. The id is schedule_<uid>, built by",
    "    // scheduleDecision once scheduleIsDue has the server's answer",
    "    // (lib/booking-handoff).",
    "    if (!scheduleFiredRef.current && uid) {",
    "      scheduleFiredRef.current = true;",
    "      void scheduleIsDue(uid).then((due) => {",
    "        if (!due) return;",
    "        const decision = scheduleDecision({ handoff, alreadyClaimed: !claimScheduleOnce(uid) });",
    "        if (decision.fire) {",
    "          trackSchedule(",
    "            decision.eventId,",
    '            name ? { first_name: name.split(" ")[0] } : undefined,',
    "          );",
    "        }",
    "      });",
    "    }",
  ].join("\n");
  assert.ok(PAGE.includes(FROZEN), "the Schedule effect was edited");
  assert.equal(PAGE.split("trackSchedule(").length - 1, 1, "Schedule must fire from exactly one call");
});

test("the page makes no network call of its own", () => {
  assert.doesNotMatch(code(PAGE), /\bfetch\(|sendBeacon|XMLHttpRequest/);
});

// ── The answer reaches the booked page (saved by the quiz, read by the page) ──

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

test("saved answer round-trips; stale, future, garbage or missing reads as unknown", () => {
  const st = memStore(); const now = 1_800_000_000_000;
  rememberMoneyDecision(YES, now, st);
  assert.equal(recallMoneyDecision(now + 60_000, st), YES);
  assert.equal(showFamilyBlock(recallMoneyDecision(now + 60_000, st)), false);
  assert.equal(recallMoneyDecision(now + MONEY_DECISION_MAX_AGE_MS + 1, st), "", "stale");
  assert.equal(recallMoneyDecision(now - 10 * 60_000, st), "", "saved in the future");
  st.setItem(MONEY_DECISION_KEY, "{not json"); assert.equal(recallMoneyDecision(now, st), "");
  assert.equal(recallMoneyDecision(now, memStore()), "");
  assert.equal(recallMoneyDecision(now, null), "");
  rememberMoneyDecision(SPOUSE, now, st);
  assert.equal(showFamilyBlock(recallMoneyDecision(now, st)), true);
});

/** What the booked page reads for these answers, through the line the quiz runs
 *  at the gate (held to these words in a test below). */
function kept(a: { budget: string; decision: string }): string {
  const st = memStore(); const now = 1_800_000_000_000;
  rememberMoneyDecision(partnerAskedAfter(a) === "budget" ? a.budget : a.decision, now, st);
  return recallMoneyDecision(now, st);
}

test("whatever she can invest, the decision answer is what is kept and what decides the block", () => {
  for (const budget of [...BUDGET_ANSWERS, BUDGET_ONE_PAYMENT, BUDGET_TWO_PARTS, ""]) {
    for (const decision of [YES, SPOUSE]) {
      const answer = kept({ budget, decision });
      assert.equal(answer, decision, `${budget} is not kept`);
      assert.equal(showFamilyBlock(answer), decision === SPOUSE, budget);
      assert.equal(decidesTogether(answer), decision === SPOUSE, budget);
    }
  }
});

test("saved before 28-Dec-2026: she will discuss it at home, then says she decides alone, and the block is still shown", () => {
  for (const decision of [YES, SPOUSE]) {
    const answer = kept({ budget: BUDGET_DISCUSS, decision });
    assert.equal(showFamilyBlock(answer), true, decision);
    assert.equal(decidesTogether(answer), true, decision);
  }
});

test("the report answer is kept as yes or no, and only a kept no changes the report row", () => {
  const st = memStore(); const now = 1_800_000_000_000;
  assert.equal(recallNoReport(now, st), false, "nothing kept");
  rememberReport(false, now, st);
  assert.deepEqual([...st.m], [[HAS_REPORT_KEY, JSON.stringify({ answer: "no", at: now })]]);
  assert.equal(recallNoReport(now, st), true);
  assert.equal(recallNoReport(now + MONEY_DECISION_MAX_AGE_MS + 1, st), false, "stale");
  rememberReport(true, now, st);
  assert.equal(recallNoReport(now, st), false);
  assert.equal(recallNoReport(now, null), false);
});

test("a throwing store (private mode) costs nothing", () => {
  const bad = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } };
  assert.doesNotThrow(() => rememberMoneyDecision(YES, 1, bad));
  assert.equal(recallMoneyDecision(1, bad), "");
});

test("the quiz saves the answer at the gate and the page gates the block on it", () => {
  assert.match(code(QUIZ), /rememberMoneyDecision\(partnerAskedAfter\(a\) === "budget" \? a\.budget : a\.decision\);/);
  const page = code(PAGE);
  assert.match(page, /setFamilyBlock\(showFamilyBlock\(recallMoneyDecision\(\)\)\)/);
  assert.match(page, /\{familyBlock && \(/);
  assert.match(page, /useState\(true\)/, "unknown must default to shown");
});

// ── She decides with someone: the line above the button, and the invite ───────

test("decidesTogether: only when she said so, never on an unknown answer", () => {
  assert.equal(decidesTogether(SPOUSE), true);
  assert.equal(decidesTogether(BUDGET_DISCUSS), true);
  for (const v of [YES, "", null, undefined, "something else"]) assert.equal(decidesTogether(v), false, String(v));
});

test("/session-booked says it on the picker and above Cal.com's calendar, to every woman alike", () => {
  const read = (p: string) => code(readFileSync(join(ROOT, p), "utf8"));
  assert.ok(read("lib/session-booked-view.ts").includes('"If someone at home decides with you, pick a time when they can join the last 15 minutes."'), "word for word");
  // Each line stands in the markup by itself, under no condition.
  const line = /^\s*<p className="[\w-]+">\{TOGETHER_LINE\}<\/p>$/m;
  const picker = read("app/session-booked/TimePicker.tsx");
  assert.ok(picker.search(line) > 0 && picker.search(line) < picker.indexOf("Email for your Google Meet link"), "above the email");
  const page = read("app/session-booked/page.tsx");
  assert.ok(page.search(line) > 0 && page.search(line) < page.indexOf("<Cal\n"), "above the calendar");
  // It changes no gate: the booking depends on nothing she said about home.
  assert.match(code(QUIZ), /const booking = done && !already && !gatedOut && !moneyGated;/);
});

test("the invite button is hers only, needs a slot, and nothing says he", () => {
  const page = code(PAGE);
  assert.match(page, /setTogether\(decidesTogether\(recallMoneyDecision\(\)\)\)/);
  assert.match(page, /const \[together, setTogether\] = useState\(false\)/, "unknown shows no invite");
  assert.match(page, /const invite = together && !!dispDate && !!dispTime;[\s\S]*\{invite && \(\s*<a id="bk-family-go" [^>]*href=\{WHATSAPP_HREF\} onClick=\{\(e\) => openOnTap\(e, partnerInviteHref\(dispDate, dispTime\)\)\}/);
  assert.doesNotMatch(page, /\b(he|him) can\b|invite to him/i);
});

test("no price word stands on the page, and it does not bring up changing the time", () => {
  const page = code(PAGE);
  assert.doesNotMatch(page, /₹|\brs\b|\brupees?\b|\bprices?\b|\bfees?\b|CALL_FEE|(?<!after-)\bpa(?:y|id|yment)\b|\brefund|\bdiscount|\bfree\b/i);
  assert.doesNotMatch(page, /reschedul|change your time|cannot be (?:moved|changed)/i);
});

// ── The page, run ────────────────────────────────────────────────────────────
// TypeScript turns it into JavaScript. Its hooks are the small ones below, its
// lib/ imports are the real files, and what it would send is recorded.

const STUBS: Record<string, string> = {
  react: [
    ...["useState", "useRef", "useEffect"].map((h) => `export const ${h} = (...x) => globalThis.__bookedRun.${h}(...x);`),
    "export const Suspense = ({ children }) => children; export const Fragment = Suspense;",
  ].join("\n"),
  "next/font/local": 'export default () => ({ variable: "face" });',
  "../lib/analytics": "export const claimScheduleOnce = () => true; export const trackSchedule = () => {};",
  "../lib/clarity": "export const clarityTag = () => {};",
  "../components/tracking/UserIdentityTracker": "export const persistUserIdentity = () => {};",
  "../components/VideoTestimonial": "export const STORIES = [];",
};
function asModule(file: string): string {
  const fromRoot = createRequire(join(ROOT, "package.json"));
  const resolve = (spec: string): string => {
    if (spec.endsWith(".css")) return "data:text/javascript,export default {}";
    if (spec in STUBS) return `data:text/javascript,${encodeURIComponent(STUBS[spec])}`;
    if (!/^(\.|@\/)/.test(spec)) return pathToFileURL(fromRoot.resolve(spec)).href;
    const base = spec.startsWith("@/") ? join(ROOT, spec.slice(2)) : join(ROOT, dirname(file), spec);
    const found = [base, `${base}.ts`, `${base}.tsx`].find((f) => /\.tsx?$/.test(f) && existsSync(f));
    assert.ok(found, `${file} imports ${spec}, which this test cannot load`);
    return found.endsWith(".tsx") ? asModule(found.slice(ROOT.length + 1)) : pathToFileURL(found).href;
  };
  const js = ts
    .transpileModule(readFileSync(join(ROOT, file), "utf8"), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
    .outputText.replace(/(from\s+|import\s+)(["'])([^"'\n]+)\2;/g, (_, kw, q, spec) => `${kw}${q}${resolve(spec)}${q};`);
  return `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`;
}

type Obj = Record<string, unknown>;
type El = { type: string; props: Obj; text: string };
const BOOKED = (await import(asModule("app/booking-confirmed/page.tsx"))).default as (props: Obj) => unknown;
const LEAD = "dq_1766900000000_aaaaaa";
const SLOT = { uid: "bk_Test0001", name: "Test Woman", date: "Monday, 4 January 2027", time: "07:00 pm" };

/** One visit, until nothing changes any more: every element with its words, and every address it asked. */
async function booked(o: { decides?: string; noReport?: boolean; question?: string; slot?: boolean; /** "asked": the server has not answered yet. */ books?: boolean | "asked" } = {}) {
  const at = Date.now();
  const store = (kept: Obj) => {
    const m = new Map(Object.entries(kept).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  const localStorage = store({
    [MONEY_DECISION_KEY]: o.decides && { answer: o.decides, at },
    [HAS_REPORT_KEY]: o.noReport === undefined ? undefined : { answer: o.noReport ? "no" : "yes", at },
    [KEPT_KEY]: o.question && { leadId: LEAD, at, question: o.question },
  });
  const sessionStorage = store({ [BOOKS_LEAD_KEY]: LEAD, booking_handoff: o.slot === false ? undefined : { ...SLOT, at } });
  const asked: string[] = [];
  const all = new Map<string, unknown[]>();
  let cells: unknown[] = []; let n = 0; let dirty = true; let due: (() => unknown)[] = [];
  const cell = (make: () => unknown) => { const k = n++; if (!(k in cells)) cells[k] = make(); return [cells, k] as const; };
  const hooks = {
    useState: (init: unknown) => {
      const [mine, k] = cell(() => (typeof init === "function" ? init() : init));
      return [mine[k], (v: unknown) => { if (!Object.is(mine[k], v)) { mine[k] = v; dirty = true; } }];
    },
    useRef: (v: unknown) => { const [mine, k] = cell(() => ({ current: v })); return mine[k]; },
    // Every effect of this page runs once: what it depends on does not change in a visit.
    useEffect: (fn: () => unknown) => void cell(() => { due.push(fn); return true; }),
  };
  const globals: Obj = {
    __bookedRun: hooks, localStorage, sessionStorage,
    window: { location: { search: "", pathname: "/booking-confirmed" }, localStorage, sessionStorage },
    fetch: async (url: string) => { asked.push(url); if (o.books === "asked" && url.startsWith("/api/books")) return new Promise(() => {}); return Response.json(url.startsWith("/api/books") ? { on: o.books ?? true } : { schedule: "no" }); },
  };
  const was = Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
  for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  let els: El[] = [];
  const walk = (x: unknown, path: string): string => {
    if (Array.isArray(x)) return x.map((y, i) => walk(y, `${path}/${i}`)).join("");
    if (typeof x === "string" || typeof x === "number") return String(x);
    if (!x || typeof x !== "object" || !("props" in x)) return "";
    const el = x as unknown as { type: unknown; key: string | null; props: Obj };
    const id = `${path}/${el.key ?? ""}`;
    if (typeof el.type === "function") {
      const mine = `${id}:${el.type.name}`;
      if (!all.has(mine)) all.set(mine, []);
      cells = all.get(mine)!; n = 0;
      return walk(el.type(el.props), mine);
    }
    const here: El = { type: String(el.type), props: el.props, text: "" };
    els.push(here);
    here.text = walk(el.props.children, id);
    return here.text;
  };
  try {
    for (let quiet = 0; quiet < 2;) {
      while (dirty) {
        dirty = false; els = [];
        walk({ type: BOOKED, key: null, props: {} }, "");
        for (const fn of due.splice(0)) fn();
      }
      await new Promise((r) => setTimeout(r, 100));
      quiet = dirty ? 0 : quiet + 1;
    }
  } finally {
    due = [];
    for (const [k, d] of was) { if (d) Object.defineProperty(globalThis, k, d); else Reflect.deleteProperty(globalThis, k); }
  }
  const byId = (id: string) => els.find((el) => el.props.id === id)?.text ?? "";
  /** Each row: its title, its line, and its button, by the name a screen reader says. */
  const rows = els.filter((el) => el.type === "li" && el.props.className === "bk-row").map((row) => {
    const from = els.indexOf(row);
    const [, title, line, go] = els.slice(from + 1, from + 5);
    const named = go && ["a", "button"].includes(go.type) && go.props.className === "bk-pill";
    return [title.text, line.text, ...(named ? [String(go.props["aria-labelledby"]).split(" ").map(byId).join(" ")] : [])];
  });
  return { els, rows, asked, text: els[0].text, masked: els.filter((el) => el.props["data-clarity-mask"]).map((el) => el.text) };
}

const REPORT = ["Send your thyroid report", "I read it before we talk", "Send Send your thyroid report"];
const READ = "Read it tonight, and fill the page “My 3 blockers”. We use it on the call.";
const BOOK = (title: string) => [title, READ, `Open ${title}`];

test("all three rows, word for word: her report, her family, the book for her question", async () => {
  const [{ stored, ask }] = HER_QUESTIONS;
  const v = await booked({ decides: SPOUSE, question: stored });
  assert.deepEqual(v.rows, [REPORT, ["Invite your family", "For the last 15 minutes", "Invite Invite your family"], BOOK("I Eat So Little. Nobody Believes Me.")]);
  assert.deepEqual(v.masked, ["Mon 4 Jan, 7:00 PM", ask]);
  assert.ok(v.text.includes(`We start with your question${ask}`));
  assert.doesNotMatch(v.text, /₹|!|—|\bfree\b|pen and paper/i);
});

test("the family row: she decides alone, nobody knows, or she decides with someone and the slot is not known", async () => {
  const family = async (o: Parameters<typeof booked>[0]) => (await booked({ books: false, ...o })).rows.slice(1);
  assert.deepEqual(await family({ decides: YES }), [], "no row");
  const open = ["Does someone at home decide with you?", "Bring them for the last 15 minutes"];
  assert.deepEqual(await family({}), [open], "no button");
  assert.deepEqual(await family({ decides: SPOUSE, slot: false }), [open], "the invite needs the day and the time");
});

test("she has no report: the row asks for nothing and has no button", async () => {
  const none = await booked({ noReport: true, decides: YES, books: false });
  assert.deepEqual(none.rows, [["No report yet? That is fine.", "I tell you which tests to ask your doctor about"]]);
  for (const noReport of [false, undefined]) assert.deepEqual((await booked({ noReport, decides: YES, books: false })).rows, [REPORT]);
});

test("the first book is a row and the other three stand lower down, from one question to the server", async () => {
  for (const h of HER_QUESTIONS) {
    const v = await booked({ question: h.stored, decides: YES });
    assert.equal(v.asked.filter((url) => url.startsWith("/api/books")).length, 1, "asked once");
    const covers = v.els.filter((el) => el.type === "img").map((el) => el.props.src);
    assert.equal(new Set(covers).size, 3, "three other books");
    assert.equal(v.els.filter((el) => el.type === "button" && el.text === "Open").length, 1, "the other three wait for the call");
    assert.match(v.text, /After our callThese 3 books open then\. Confirm on WhatsApp to keep the link\./);
    assert.equal(v.rows.at(-1)![1], READ);
    assert.ok(!v.els.some((el) => el.type === "span" && el.text === v.rows.at(-1)![0]), "her first book is not among the three");
    assert.doesNotMatch(v.text, /Read this first/);
  }
  const off = await booked({ books: false });
  assert.doesNotMatch(off.text, /book\b|Open/);
});

test("while the server is asked about the books, the row holds its place unseen, so Confirm on WhatsApp does not move", async () => {
  const v = await booked({ books: "asked", question: HER_QUESTIONS[0].stored });
  const row = v.els.filter((el) => el.type === "li").at(-1)!;
  assert.equal(row.props.className, "bk-row bk-row--wait");
  assert.match(row.text, /^I Eat So Little\. Nobody Believes Me\.Read it tonight/);
  assert.ok(!v.els.some((el) => el.type === "img" && /books\//.test(String(el.props.src))), "no cover yet");
  assert.match(readFileSync(join(import.meta.dirname, "../app/booking-confirmed/booked.css"), "utf8"), /\.bk-row--wait \{\s*visibility: hidden;/);
});

test("no hand-off: 'Booked.' alone, where her time is, no calendar link", async () => {
  const v = await booked({ slot: false });
  assert.equal(v.els.find((el) => el.type === "h1")?.text, "Booked.");
  assert.ok(v.text.includes("Your time and Google Meet link are in your email."));
  assert.doesNotMatch(v.text, /Google Calendar/);
  assert.deepEqual(v.asked, ["/api/books"], "nothing is asked about a booking");
});
