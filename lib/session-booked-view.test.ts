/**
 * What /session-booked shows for each answer of GET /api/booking-access, and
 * where /payment-success sends a call-fee order.
 *
 * The two pages are RUN here, not read: TypeScript turns them into JavaScript,
 * their hooks come from the small runtime below, and their lib/ imports are the
 * real files, the time picker too. Cal.com's calendar, the pay step and what the
 * site sends to its own server are stand-ins that record.
 *
 * Every id and name here is made up. Run: `npm test`
 */
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import ts from "typescript";
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { HAS_REPORT_KEY, MONEY_DECISION_KEY } from "./booked-page-family.ts";
import { BOOKS_LEAD_KEY, BOOKS_WAIT_MS } from "./book-shelf.ts";
import { NATIVE_BOOKING_KEY } from "./booking-key.ts";
import { isConfirmSentence } from "./business-whatsapp.ts";
import type { FeeState } from "./fee-state.ts";
import { shortTimeLabel } from "./free-times.ts";
import { HER_QUESTIONS, KEPT_KEY } from "./her-question.ts";
import { BOOKING_LEAD_KEY, leadLinkSnippet } from "./lead-link.ts";
import { isPayLinkAsk } from "./pay-link.ts";
import {
  ANSWER_MS, CHECK_EVERY_MS, CHECK_FOR_MS, LOADING,
  bookedTime, bookedWords, expiredText, feeReturnPath, idsToAsk, nextView, noTimeText, payReason, paymentScreen,
} from "./session-booked-view.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
type Obj = Record<string, unknown>;

const LEAD = "dq_1766900000000_aaaaaa";
const OTHER = "dq_1766900000000_bbbbbb";
const ORDER = `fee_${LEAD}_1766990000000`;

// ── The rules ───────────────────────────────────────────────────────────────

test("which ids are asked about: the link's own, and this device's only when the link names nobody", () => {
  const stored = { leadId: OTHER, orderId: "thyroid_old_1" };
  const ask = (query: string, kept: unknown = stored) => idsToAsk(new URLSearchParams(query), kept);
  assert.deepEqual(ask(`leadId=${LEAD}`), { leadId: LEAD, orderId: "" });
  assert.deepEqual(ask(`leadId=${LEAD}&order_id=${ORDER}`), { leadId: LEAD, orderId: ORDER });
  // The order id names her: no other lead id is put beside it.
  assert.deepEqual(ask(`order_id=${ORDER}`), { leadId: "", orderId: ORDER });
  assert.deepEqual(ask(`orderId=${ORDER}`), { leadId: "", orderId: ORDER });
  // An order that is not a call fee names nobody.
  assert.deepEqual(ask("order_id=thyroid_x"), { leadId: OTHER, orderId: "thyroid_x" });
  assert.deepEqual(ask(""), { leadId: OTHER, orderId: "thyroid_old_1" });
  for (const nothing of [null, {}, "x", { leadId: 5 }]) assert.deepEqual(ask("", nothing), { leadId: "", orderId: "" });
});

test("a payment on its way is asked about for two minutes, then the page stops asking", () => {
  let v = nextView(LOADING, { state: "checking" }, 1000);
  assert.deepEqual([v.screen, v.since], ["checking", 1000]);
  v = nextView(v, { state: "checking" }, 1000 + CHECK_FOR_MS - 1);
  assert.deepEqual([v.screen, v.since], ["checking", 1000]);
  // No answer in between is not an end to it.
  assert.equal(nextView(v, null, 1000 + CHECK_FOR_MS - 1).screen, "checking");
  assert.equal(nextView(v, null, 1000 + CHECK_FOR_MS).screen, "still_checking");
  assert.equal(nextView(v, { state: "checking" }, 1000 + CHECK_FOR_MS).screen, "still_checking");
  // A later answer ends it, and a new payment has its own two minutes.
  v = nextView(v, { state: "not_paid", askThyroid: false }, 60_000);
  assert.deepEqual([v.screen, v.since], ["not_paid", null]);
  assert.equal(nextView(v, { state: "checking" }, 900_000).since, 900_000);
});

test("no answer is never the calendar, and an open calendar is not taken away", () => {
  assert.equal(nextView(LOADING, null, 1).screen, "try_again");
  assert.equal(nextView(nextView(LOADING, { state: "pay", askThyroid: false, why: null }, 1), null, 2).screen, "try_again");
  const open = nextView(LOADING, { state: "open" }, 1);
  assert.equal(nextView(open, null, 2), open);
  assert.equal(nextView(open, { state: "checking" }, 2), open);
  // A booking that is being made ends only with an answer that says how.
  const booking = nextView(LOADING, { state: "booking", paid: true }, 1);
  for (const nothing of [null, { state: "try_again" }, { state: "checking" }, { state: "booking" }] as (FeeState | null)[]) assert.equal(nextView(booking, nothing, 2), booking);
  assert.equal(nextView(booking, { state: "open" }, 2).screen, "open");
  assert.equal(nextView(booking, { state: "booked" }, 2).screen, "booked");
});

test("the line above the pay step says how her last call ended, and only then", () => {
  assert.equal(payReason(null), "");
  assert.match(payReason("call_time"), /^Your last call time is over\. .*A new call needs ₹199\.$/);
  assert.match(payReason("late_cancel"), /^Your last call was cancelled less than 12 hours before it\. .*A new call needs ₹199\.$/);
  assert.match(payReason("cancelled_again"), /^You cancelled a second time on the same ₹199\. .*A new call needs ₹199\.$/);
});

test("the ready sentences carry her lead id, and are not read as a request for a payment link or a confirmation", () => {
  assert.match(noTimeText(LEAD), /no open time suits me for the 60-minute call/);
  for (const text of [noTimeText(LEAD), expiredText(LEAD)]) {
    assert.ok(text.endsWith(` Lead: ${LEAD}`), text);
    assert.equal(isPayLinkAsk(text), false, text);
    assert.equal(isConfirmSentence(text), false, text);
  }
});

test("/payment-success hands a call-fee order to /session-booked, and no other order", () => {
  const to = (query: string) => feeReturnPath(new URLSearchParams(query));
  const page = `/session-booked?leadId=${LEAD}&order_id=${ORDER}`;
  assert.equal(to(`order_id=${ORDER}`), page);
  assert.equal(to(`orderId=${ORDER}`), page);
  // Her lead id is the one in the order id.
  assert.equal(to(`leadId=${OTHER}&order_id=${ORDER}`), page);
  for (const query of ["", `leadId=${LEAD}`, "order_id=CFPay_x1", `order_id=thyroid_${LEAD}_1766990000000`, "payment_ref=123"]) assert.equal(to(query), null, query);
});

test("/payment-success says 'received' only when Cashfree says paid", () => {
  assert.equal(paymentScreen({ paid: true, status: "PAID" }, 0), "confirmed");
  // Not paid is said only after it was asked again for a while.
  assert.equal(paymentScreen({ paid: false, status: "ACTIVE" }, 0), "ask_again");
  assert.equal(paymentScreen({ paid: false, status: "ACTIVE" }, 4), "notpaid");
  for (const unsure of [null, { paid: false }, { paid: false, status: "UNKNOWN" }]) assert.equal(paymentScreen(unsure, 4), "unsure");
  const page = read("app/payment-success/page.tsx");
  assert.match(page, /I am checking your payment\. I will message you on WhatsApp\./);
});

test("the heading of the booked page: her time in short form, or nothing when it is not known", () => {
  for (const at of ["2027-01-05T13:30:00.000Z", "2027-01-05T18:30:00.000Z", "2026-12-31T06:35:00.000Z", "2027-09-15T13:30:00.000Z"]) {
    const { date, time } = bookedWords(at);
    assert.equal(bookedTime(date, time), shortTimeLabel(at));
  }
  assert.equal(bookedTime("Tuesday, 5 January 2027", "07:00 pm"), "Tue 5 Jan, 7:00 PM");
  for (const [date, time] of [["", ""], ["x", "y"], ["Tuesday, 5 January 2027", ""], ["", "07:00 pm"]]) assert.equal(bookedTime(date, time), "");
});

// ── A page as a module node can load ────────────────────────────────────────

const HOOKS = ["useCallback", "useEffect", "useEffectEvent", "useRef", "useState"];
/** What each import that is not a lib/ file becomes. */
const STUBS: Record<string, string> = {
  react: [...HOOKS.map((h) => `export const ${h} = (...x) => globalThis.__page.${h}(...x);`), "export const Fragment = ({ children }) => children;"].join("\n"),
  "framer-motion": 'export const motion = { div: "div" }; export const AnimatePresence = ({ children }) => children;',
  "@calcom/embed-react": "export default function Cal() { return null; } export const getCalApi = async () => () => {};",
  "@/lib/tracking": 'export const getFbc = () => ""; export const getFbp = () => ""; export const getVisitorId = () => ""; export const getUtmParams = () => ({});',
  "../lib/booking-signals": 'export const readBookingSignals = () => globalThis.__page.signals;',
  // Nothing else of the analytics file is there, so a page that imports an event from it does not load.
  "../lib/analytics": 'export const getFbc = () => ""; export const ownerDevice = () => globalThis.__page.owner;',
  "../components/tracking/UserIdentityTracker": "export const persistUserIdentity = (x) => globalThis.__page.identities.push(x);",
  "@/app/schedule/PayStep": "export default function PayStep() { return null; }",
  "next/font/local": 'export default () => ({ variable: "face", className: "face" });',
};

/** What only the booked page may import: the one page that sends an event. */
const BOOKED_STUBS: Record<string, string> = {
  react: `${STUBS.react}\nexport const Suspense = ({ children }) => children;`,
  "next/image": "export default function Image() { return null; }",
  "../lib/analytics": "export const claimScheduleOnce = () => true; export const trackSchedule = (...x) => void globalThis.__page.schedules.push(x);",
  "../lib/clarity": "export const clarityTag = () => {};",
  "../components/VideoTestimonial": "export const STORIES = [];",
};

function asModule(file: string, stubs: Record<string, string> = STUBS): string {
  const requireFromRoot = createRequire(join(root, "package.json"));
  const resolve = (spec: string): string => {
    if (spec.endsWith(".css")) return "data:text/javascript,export default {}";
    if (spec in stubs) return `data:text/javascript,${encodeURIComponent(stubs[spec])}`;
    if (!spec.startsWith(".") && !spec.startsWith("@/")) return pathToFileURL(requireFromRoot.resolve(spec)).href;
    const base = spec.startsWith("@/") ? join(root, spec.slice(2)) : join(root, dirname(file), spec);
    const found = [base, `${base}.ts`, `${base}.tsx`].find((f) => /\.tsx?$/.test(f) && existsSync(f));
    assert.ok(found, `${file} imports ${spec}, which this test cannot load`);
    return found.endsWith(".tsx") ? asModule(found.slice(root.length + 1), stubs) : pathToFileURL(found).href;
  };
  const js = ts
    .transpileModule(read(file), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
    .outputText.replace(/(from\s+|import\s+)(["'])([^"'\n]+)\2;/g, (_, kw, q, spec) => `${kw}${q}${resolve(spec)}${q};`);
  return `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`;
}
type Component = (props: Obj) => unknown;
const CALENDAR_PAGE = (await import(asModule("app/session-booked/page.tsx"))).default as Component;
const BOOKED_PAGE = (await import(asModule("app/booking-confirmed/page.tsx", { ...STUBS, ...BOOKED_STUBS }))).default as Component;
const RETURN_PAGE = (await import(asModule("app/payment-success/page.tsx"))).default as Component;

// ── One visit ───────────────────────────────────────────────────────────────

const memory = (kept: Record<string, string> = {}) => {
  const m = new Map(Object.entries(kept));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const put = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

type El = { type: unknown; key: string | null; props: Obj };
type Effect = { fn: () => unknown; deps?: unknown[]; stop?: unknown };
type Instance = { cells: unknown[] };
const same = (x?: unknown[], y?: unknown[]) => !!x && !!y && x.length === y.length && x.every((v, n) => Object.is(v, y[n]));

/** What the site's server says when it is asked. "silent" never answers. */
type Answer = FeeState | "silent" | "down" | 500 | Obj;
/** What GET /api/books says: on, off, or nothing until it is given up. */
type Books = boolean | "silent" | "down";
type VisitOptions = { books?: Books; /** She said in the quiz on this device that she has no report. */ noReport?: boolean; /** The stored value of the question she picked on this device. */ question?: string; /** Her answer about who decides. */ decides?: string; phone?: string; query?: string; device?: Obj | null; tab?: Record<string, string>; blocked?: boolean; answers?: Answer[]; page?: Component; history?: number; /** What POST /api/call-fee/book says, one a request; the last one stays. */ book?: Answer[]; /** The open times GET /api/free-times gives. null: the calendar could not be read. */ times?: string[] | null; /** What POST /api/call-fee/order says, one a tap. */ order?: Answer[]; /** One of the owner's own devices. */ owner?: boolean; signals?: Obj };

/** Thu 31 Dec, 11:00 AM and 7:00 PM, and Fri 1 Jan, 10:00 AM. */
const TIMES = ["2026-12-31T05:30:00.000Z", "2026-12-31T13:30:00.000Z", "2027-01-01T04:30:00.000Z"];
const NO_SIGNALS = { fbc: "", fbp: "", visitor_id: "", utm: {} };

class Visit {
  asked: string[] = []; askedBooks: string[] = []; drawn: string[] = []; posts: { url: string; body: Obj }[] = []; schedules: unknown[][] = []; identities: Obj[] = []; went: string[] = []; opened: string[] = []; backs = 0;
  private els: El[] = []; private words: string[] = [];
  private instances = new Map<string, Instance>(); private now: Instance = { cells: [] }; private at = 0; private dirty = false; private due: Effect[] = [];
  private page: Component;
  tab!: { getItem(k: string): string | null };
  private shown: ((e: { persisted: boolean }) => void)[] = [];
  /** Her phone has no connection: every request fails. */
  offline = false;
  /** Windows the page tried to open and was refused. */
  tried: string[] = [];
  /** Every address the page asked, every element it made, and every address and state it put into the history. */
  urls: string[] = []; made: string[] = []; past: unknown[] = []; dataLayer: unknown[] = [];
  times: string[] | null; owner: boolean; signals: Obj;

  constructor(o: VisitOptions) {
    this.page = o.page ?? CALENDAR_PAGE;
    const answers = [...(o.answers ?? [])], orders = [...(o.order ?? [])];
    this.times = o.times === undefined ? TIMES : o.times;
    this.owner = o.owner ?? false;
    this.signals = o.signals ?? NO_SIGNALS;
    put("__page", this);
    const went = this.went;
    const location = {
      get href() { return "https://example.test/session-booked"; },
      pathname: "/session-booked", search: o.query ? `?${o.query}` : "", hash: "",
      replace: (to: string) => void went.push(to), set href(to: string) { went.push(to); }, reload: () => void went.push("reload"),
    };
    const history = {
      state: null as unknown, length: o.history ?? 2, back: () => void this.backs++,
      pushState: (state: unknown, _: string, to?: string) => void this.past.push([state, to]),
      replaceState: (state: unknown, _: string, to: string) => { this.past.push([state, to]); history.state = state; location.search = new URL(to, "https://example.test").search; },
    };
    // The page's own inline script, which runs before the page does.
    if (this.page === CALENDAR_PAGE) vm.runInNewContext(leadLinkSnippet(), { location, history });
    const refuses = () => { throw new Error("SecurityError"); };
    const store = (kept: Record<string, string>) => (o.blocked ? { getItem: refuses, setItem: refuses, removeItem: refuses } : memory(kept));
    const localStorage = store({
      ...(o.device ? { [NATIVE_BOOKING_KEY]: JSON.stringify(o.device) } : {}),
      ...(o.question ? { [KEPT_KEY]: JSON.stringify({ leadId: LEAD, at: Date.now(), question: o.question }) } : {}),
      ...(o.decides ? { [MONEY_DECISION_KEY]: JSON.stringify({ answer: o.decides, at: Date.now() }) } : {}),
      ...(o.noReport === undefined ? {} : { [HAS_REPORT_KEY]: JSON.stringify({ answer: o.noReport ? "no" : "yes", at: Date.now() }) }),
    });
    const sessionStorage = store(o.tab ?? {});
    put("localStorage", localStorage); put("sessionStorage", sessionStorage);
    this.tab = sessionStorage;
    put("window", {
      location, history, localStorage, sessionStorage, dataLayer: this.dataLayer,
      addEventListener: (name: string, fn: (e: { persisted: boolean }) => void) => { if (name === "pageshow") this.shown.push(fn); },
      removeEventListener: (name: string, fn: unknown) => { if (name === "pageshow") this.shown = this.shown.filter((x) => x !== fn); },
      open: (to: string) => { this.tried.push(to); return null; },
      matchMedia: () => ({ matches: false }),
      setInterval: (fn: () => void, ms: number) => setInterval(fn, ms), clearInterval: (timer: NodeJS.Timeout) => clearInterval(timer),
    });
    put("navigator", { userAgent: o.phone ?? "Mozilla/5.0 (Linux; Android 14) Chrome/130" });
    put("document", {
      hidden: false, addEventListener() {}, removeEventListener() {},
      createElement: (tag: string) => { this.made.push(tag); const link = { href: "", click: () => void this.opened.push(link.href) }; return link; },
    });
    const never = (signal?: AbortSignal) => new Promise((_, no) => signal?.addEventListener("abort", () => no(new Error("aborted"))));
    put("fetch", async (url: string, init: { method?: string; body?: string; signal?: AbortSignal } = {}) => {
      this.urls.push(url);
      if (this.offline) throw new TypeError("Failed to fetch");
      if (url.startsWith("/api/books")) {
        this.askedBooks.push(url);
        if (o.books === "silent") return never(init.signal);
        if (o.books === "down") throw new TypeError("Failed to fetch");
        return Response.json({ on: o.books ?? false });
      }
      if (init.body) {
        this.posts.push({ url, body: JSON.parse(init.body) });
        if (url !== "/api/call-fee/book" && url !== "/api/call-fee/order") return Response.json({ ok: true });
        const b = url === "/api/call-fee/order" ? orders.shift() : (o.book?.length ?? 0) > 1 ? o.book!.shift() : o.book?.[0];
        if (b === "down") throw new TypeError("Failed to fetch");
        if (b === "silent") return never(init.signal);
        return typeof b === "number" ? Response.json({}, { status: b }) : Response.json(b ?? { state: "none" });
      }
      if (url.startsWith("/api/free-times")) return Response.json(this.times ? { times: this.times } : { times: [], failed: true });
      this.asked.push(url);
      const a = answers.length > 1 ? answers.shift() : answers[0];
      if (a === "down") throw new TypeError("Failed to fetch");
      if (a === "silent") return never(init.signal);
      return typeof a === "number" ? Response.json({ state: "open", allowed: true }, { status: a }) : Response.json(a);
    });
    this.render();
  }

  // Hooks.
  private cell<T>(make: () => T): [Instance, number, T] {
    const me = this.now, k = this.at++;
    if (!(k in me.cells)) me.cells[k] = make();
    return [me, k, me.cells[k] as T];
  }
  useState(init: unknown) {
    const [me, k, v] = this.cell(() => (typeof init === "function" ? init() : init));
    return [v, (next: unknown) => {
      const value = typeof next === "function" ? next(me.cells[k]) : next;
      if (Object.is(value, me.cells[k])) return;
      me.cells[k] = value; this.dirty = true;
    }];
  }
  useRef(v: unknown) { return this.cell(() => ({ current: v }))[2]; }
  useCallback(fn: unknown, deps: unknown[]) {
    const [me, k, was] = this.cell(() => ({ fn, deps }));
    if (!same(was.deps, deps)) me.cells[k] = { fn, deps };
    return (me.cells[k] as { fn: unknown }).fn;
  }
  useEffect(fn: () => unknown, deps?: unknown[]) {
    const [me, k, was] = this.cell<Effect>(() => ({ fn }));
    if (was.deps && same(was.deps, deps)) return;
    const next: Effect = { fn, deps, stop: was.stop };
    me.cells[k] = next; this.due.push(next);
  }
  useEffectEvent(fn: (...x: unknown[]) => unknown) {
    const held = this.cell(() => { const h = { fn, call: (...x: unknown[]): unknown => h.fn(...x) }; return h; })[2];
    held.fn = fn;
    return held.call;
  }

  private walk(at: unknown, path: string): void {
    if (Array.isArray(at)) return at.forEach((x, n) => this.walk(x, `${path}/${n}`));
    if (typeof at === "string" || typeof at === "number") return void this.words.push(String(at));
    if (!at || typeof at !== "object" || !("props" in at)) return;
    const el = at as El;
    if (el.type === "script" || el.type === "style") return;
    this.els.push(el);
    if (typeof el.type !== "function") { this.walk(el.props.children, `${path}/${el.key ?? ""}`); return void this.words.push("\n"); }
    const id = `${path}/${el.key ?? ""}:${el.type.name}`;
    if (!this.instances.has(id)) this.instances.set(id, { cells: [] });
    this.there.add(id);
    this.now = this.instances.get(id)!; this.at = 0;
    this.walk((el.type as Component)(el.props), id);
  }
  private there = new Set<string>();
  private stop({ cells }: Instance) { for (const c of cells) { const stop = (c as Effect | null)?.stop; if (typeof stop === "function") stop(); } }
  private render() {
    let rounds = 0;
    do {
      assert.ok(++rounds < 50, "the page never settles");
      this.dirty = false; this.els = []; this.words = []; this.there.clear();
      this.walk({ type: this.page, key: null, props: {} }, "");
      // What left the page is gone: its effects stop and it starts anew when it comes back.
      for (const [id, gone] of this.instances) if (!this.there.has(id)) {
        this.instances.delete(id);
        this.stop(gone);
      }
      for (const e of this.due.splice(0)) {
        if (typeof e.stop === "function") e.stop();
        e.stop = e.fn();
      }
    } while (this.dirty);
    if (this.drawn.at(-1) !== this.text) this.drawn.push(this.text);
  }
  /** Lets every answer that has come in reach the page, and the answers to what it asks then. */
  async settle() {
    for (let round = 0; round < 2; round++) {
      for (let n = 0; n < 10; n++) await new Promise((r) => setImmediate(r));
      this.render();
    }
    return this;
  }
  /** Time goes by on the page. */
  async wait(ms: number) {
    for (let left = ms; left > 0; left -= 500) { mock.timers.tick(Math.min(500, left)); await this.settle(); }
    return this;
  }

  /** She closes the page: what it was still doing stops. */
  close() { for (const i of this.instances.values()) this.stop(i); }
  /** Back to this page: the browser shows it as she left it. */
  async comeBack() { for (const fn of [...this.shown]) fn({ persisted: true }); return this.settle(); }

  // Reading the screen.
  get text() { return this.words.join("").replace(/[^\S\n]+/g, " ").replace(/\s*\n\s*/g, "\n").trim(); }
  /** The page's own elements inside one component. */
  elements(name: string) {
    const at = this.els.findIndex((el) => typeof el.type === "function" && el.type.name === name);
    return this.els.slice(at + 1).filter((el) => typeof el.type === "string").map((el) => ({ type: el.type, ...el.props, children: undefined }));
  }
  named(name: string): Obj | null { return this.els.find((el) => typeof el.type === "function" && el.type.name === name)?.props ?? null; }
  get calendar() { return this.named("Cal") as { config: Record<string, string> } | null; }
  /** Our own time picker. */
  get picker() { return this.named("TimePicker") as { taken: string; email: string } | null; }
  get email() { return this.els.find((el) => el.type === "input")!.props as { value: string; onChange(e: Obj): void }; }
  /** The requests of her taps on "Book". */
  get orders() { return this.posts.filter((p) => p.url === "/api/call-fee/order").map((p) => p.body); }
  async type(email: string) { this.email.onChange({ target: { value: email } }); this.render(); return this; }
  /** She taps a time and then the button that books. */
  async book(time: string) {
    await this.tap(time);
    void (this.els.find((el) => el.type === "form")!.props.onSubmit as (e: Obj) => unknown)({ preventDefault() {} });
    return this.settle();
  }
  get pay() { return this.named("PayStep") as { leadId: string; askThyroid?: boolean; onState(s: FeeState): void; onNoPay?(why: string): void; timePicked: boolean; chosen(): Obj; onTimeTaken(): void } | null; }
  private inner(at: unknown): string {
    if (Array.isArray(at)) return at.map((x) => this.inner(x)).join("");
    if (typeof at === "string" || typeof at === "number") return String(at);
    return at && typeof at === "object" && "props" in at ? this.inner((at as El).props.children) : "";
  }
  /** The words of everything masked in session recordings. */
  get masked() { return this.els.filter((el) => el.props["data-clarity-mask"]).map((el) => this.inner(el)); }
  /** The words of every button and link. */
  get ways() { return this.els.filter((el) => el.type === "button" || el.type === "a").map((el) => this.inner(el)); }
  tappable(words: string): El | undefined { return this.els.find((el) => (el.type === "button" || el.type === "a") && this.inner(el) === words); }
  async tap(words: string) {
    const el = this.tappable(words);
    assert.ok(el, `not on the screen: "${words}"\n${this.text}`);
    (el.props.onClick as (e: Obj) => void)({ preventDefault() {} });
    this.render();
    return this;
  }
  async say(s: FeeState) { this.pay!.onState(s); this.render(); return this; }
}
const visit = (o: VisitOptions) => new Visit(o).settle();

beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_766_991_000_000 }));
afterEach(() => mock.timers.reset());

const FROM_LINK = `leadId=${LEAD}`;
const PAY: FeeState = { state: "pay", askThyroid: false, why: null };
const NO_TIME = "None of these times suit me";
const neither = (v: Visit, why: string) => { assert.equal(v.calendar, null, `${why}: no calendar`); assert.equal(v.picker, null, `${why}: no times`); assert.equal(v.pay, null, `${why}: no pay step`); };

// ── /session-booked, run ────────────────────────────────────────────────────

test("open, from a link with only her lead id and nothing saved: our own times, and no calendar", async () => {
  for (const blocked of [false, true]) {
    const v = await visit({ query: FROM_LINK, blocked, answers: [{ state: "open", firstName: "Test" }], order: [{ state: "try_again" }] });
    assert.deepEqual(v.asked, [`/api/booking-access?leadId=${LEAD}`]);
    assert.match(v.text, /When should we talk\?/);
    assert.ok(v.picker);
    assert.deepEqual([v.calendar, v.pay], [null, null]);
    assert.deepEqual(v.identities, [{ first_name: "Test" }]);
    assert.equal(v.tappable("Pick a time")!.props.disabled, true, "no time is chosen for her");
    await (await v.type("test@example.test")).book("7:00 PM");
    assert.equal(v.orders[0].leadId, LEAD);
    assert.equal((v.orders[0].pick as Obj).name, "", "her full name is on her row");
  }
});

test("the times are on the page only while her fee is open", async () => {
  const states: FeeState[] = [
    { state: "booked" }, PAY, { state: "checking" }, { state: "not_paid", askThyroid: false }, { state: "expired" }, { state: "no_quiz" },
    { state: "try_again" }, { state: "not_now", gate: "nurture_money" }, { state: "booking", paid: true },
  ];
  for (const s of states) {
    const v = await visit({ query: FROM_LINK, answers: [s], book: [{ state: "wait" }] });
    assert.deepEqual([v.picker, v.calendar], [null, null], s.state);
    assert.ok(!v.urls.includes("/api/free-times"), s.state);
    noCalendar(v);
  }
  // noCalendar() sees both of them.
  for (const times of [TIMES, null]) {
    const open = await visit({ query: FROM_LINK, times, answers: [{ state: "open" }] });
    assert.throws(() => noCalendar(open), /a calendar at some moment/);
  }
});

test("open, and the times cannot be read: Cal.com's calendar, with her lead id on the booking", async () => {
  for (const blocked of [false, true]) {
    const v = await visit({ query: FROM_LINK, blocked, times: null, answers: [{ state: "open", firstName: "Test" }] });
    assert.deepEqual(v.asked, [`/api/booking-access?leadId=${LEAD}`]);
    assert.equal(v.calendar?.config["metadata[leadId]"], LEAD);
    assert.equal(v.calendar?.config.name, "Test");
    assert.deepEqual(v.identities, [{ first_name: "Test" }]);
    assert.match(v.text, /When should we talk\?/);
    assert.deepEqual([v.picker, v.pay], [null, null]);
  }
});

test("open, from a link with only the order id: the lead id in the answer goes on the booking", async () => {
  const query = `order_id=${ORDER}`;
  const v = await visit({ query, times: null, answers: [{ state: "open", firstName: "Test", leadId: LEAD }] });
  assert.deepEqual(v.asked, [`/api/booking-access?orderId=${ORDER}`]);
  assert.equal(v.calendar?.config["metadata[leadId]"], LEAD);
  assert.equal(v.calendar?.config["metadata[orderId]"], ORDER);
  // On our own times too. Without it in the answer, it is read from the order id.
  for (const answer of [{ state: "open", leadId: LEAD }, { state: "open" }] as FeeState[]) {
    const own = await (await visit({ query, answers: [answer], order: [{ state: "try_again" }] })).type("test@example.test");
    await own.book("7:00 PM");
    assert.equal(own.orders[0].leadId, LEAD);
  }
  // Nobody's order, and no lead id: nothing can be booked here, so the calendar stands there.
  const nobody = await (await visit({ query: "order_id=thyroid_x", answers: [{ state: "open" }] })).type("test@example.test");
  await nobody.book("7:00 PM");
  assert.deepEqual([nobody.orders, !!nobody.calendar], [[], true]);
});

test("open, back from paying in the same browser: her stored name and number and the same lead id; her email and picked time go into no address", async () => {
  const slot = "2026-12-30T05:30:00.000Z";
  const device = { leadId: LEAD, slot, recordingOk: true, step1: { name: "Test Woman", phone: "9000000001", email: "test@example.test" } };
  const v = await visit({ query: `${FROM_LINK}&order_id=${ORDER}`, times: null, device, answers: [{ state: "open", firstName: "Test" }] });
  const { config } = v.calendar!;
  assert.deepEqual(
    [config.name, config.email, config.attendeePhoneNumber, config.slot, config["metadata[leadId]"], config["metadata[orderId]"], config["metadata[recording_ok]"]],
    ["Test Woman", undefined, "+919000000001", undefined, LEAD, ORDER, "yes"],
  );
  assert.deepEqual(v.identities, [{ first_name: "Test Woman", phone: "9000000001" }]);
});

test("the booking card's bare address asks with the lead id kept for this tab", async () => {
  const v = await visit({ tab: { [BOOKING_LEAD_KEY]: LEAD }, times: null, answers: [{ state: "open" }] });
  assert.deepEqual(v.asked, [`/api/booking-access?leadId=${LEAD}`]);
  assert.equal(v.calendar?.config["metadata[leadId]"], LEAD);
});

test("her link on a phone that holds another woman's details: only her own lead id and name reach the booking", async () => {
  const device = { leadId: OTHER, recordingOk: true, step1: { name: "Other Person", phone: "9000000002", email: "other@example.test" } };
  for (const query of [FROM_LINK, `order_id=${ORDER}`]) {
    const answers: Answer[] = [{ state: "open", firstName: "Test", leadId: LEAD }];
    const { config } = (await visit({ query, times: null, device, answers })).calendar!;
    assert.equal(config["metadata[leadId]"], LEAD);
    assert.equal(config.name, "Test");
    assert.doesNotMatch(JSON.stringify(config), /Other|other@|9000000002|recording_ok/);
    const own = await visit({ query, device, answers, order: [{ state: "try_again" }] });
    assert.equal(own.email.value, "");
    await (await own.type("test@example.test")).book("7:00 PM");
    assert.deepEqual(own.orders, [{ leadId: LEAD, bookOnly: true, pick: { slot: TIMES[1], email: "test@example.test", name: "", phone: "", signals: { fbc: "", fbp: "", visitor_id: "" } } }]);
  }
});

test("under the times, and under the calendar, she can say that none suits her: it is noted, and WhatsApp opens with the sentence", async () => {
  for (const times of [TIMES, null]) {
    const v = await visit({ query: FROM_LINK, times, answers: [{ state: "open" }] });
    const link = v.tappable(NO_TIME)!;
    // The address in the page has no words and no id; she still gets the chat if the tap is not handled.
    assert.match(String(link.props.href), /^https:\/\/wa\.me\/\d+$/);
    assert.equal(link.props.className, "sb-link");
    await v.tap(NO_TIME);
    assert.deepEqual(v.posts, [{ url: "/api/call-fee/no-time", body: { leadId: LEAD } }]);
    assert.equal(v.opened.length, 1);
    assert.equal(new URL(v.opened[0]).searchParams.get("text"), noTimeText(LEAD));
    assert.ok(times ? v.picker : v.calendar, "it stays");
  }
  // globals.css resets links with an unlayered rule: the page's own rule gives the colour and the line.
  const rule = read("app/session-booked/session-booked.css").match(/\.after-pay\.sb \.sb-link \{[^}]*\}/)?.[0] ?? "";
  assert.match(rule, /\bcolor: var\(--ap-soft\);[\s\S]*text-decoration: underline;/);
});

test("no open time at all: no times and no calendar, and his WhatsApp; only a paid fee is spoken of", async () => {
  for (const [paid, line] of [[true, `Message me and I will fix a time with you, or return your ${CALL_FEE_TEXT}.`], [undefined, "Message me and I will fix a time with you."]] as const) {
    const v = await visit({ query: FROM_LINK, times: [], answers: [{ state: "open", paid }] });
    assert.ok(v.text.includes(`\nNo open time right now.\n${line}\nMessage me on WhatsApp`), v.text);
    assert.equal(v.calendar, null);
    assert.deepEqual([v.tappable("Pick a time"), v.tappable(NO_TIME)], [undefined, undefined]);
    await v.tap("Message me on WhatsApp");
    assert.deepEqual(v.posts, [{ url: "/api/call-fee/no-time", body: { leadId: LEAD } }]);
    assert.equal(new URL(v.opened[0]).searchParams.get("text"), noTimeText(LEAD));
  }
});

test("pay: the pay step with her lead id, and no calendar", async () => {
  const v = await visit({ query: FROM_LINK, answers: [{ ...PAY, askThyroid: true }] });
  assert.equal(v.calendar, null);
  assert.deepEqual([v.pay!.leadId, v.pay!.askThyroid], [LEAD, true]);
  assert.equal(v.picker, null);
  assert.doesNotMatch(v.text, /last call/);
  assert.equal(v.tappable(NO_TIME), undefined);
  // From an order-only link the lead id is the one in the answer.
  assert.equal((await visit({ query: `order_id=${ORDER}`, answers: [{ ...PAY, leadId: LEAD }] })).pay!.leadId, LEAD);
});

test("pay after a missed or late-cancelled call: one line says why first", async () => {
  for (const why of ["call_time", "late_cancel", "cancelled_again"] as const) {
    const v = await visit({ query: FROM_LINK, answers: [{ state: "pay", askThyroid: false, why }] });
    assert.ok(v.text.includes(payReason(why)), v.text);
    assert.ok(v.pay);
  }
});

test("what the pay step hears from the server decides the screen", async () => {
  const open = await (await visit({ query: `order_id=${ORDER}`, times: null, answers: [{ ...PAY, leadId: LEAD }] })).say({ state: "open" });
  await open.settle();
  assert.equal(open.calendar?.config["metadata[leadId]"], LEAD);
  const down = await (await visit({ query: FROM_LINK, answers: [PAY] })).say({ state: "try_again" });
  neither(down, "try_again");
  const late = await (await visit({ query: FROM_LINK, answers: [PAY, { state: "open" }] })).say({ state: "checking" });
  neither(late, "checking");
  await late.wait(CHECK_EVERY_MS);
  assert.ok(late.picker, "asked again, and opened by itself");
});

// ── Paid, and the time she picked before it ──────────────────────────────────

const BACK = `${FROM_LINK}&order_id=${ORDER}`;
const START = "2026-12-31T05:30:00.000Z";
const books = (v: Visit) => v.posts.filter((p) => p.url === "/api/call-fee/book");

const BOOKING: FeeState = { state: "booking", paid: true, firstName: "Test" };
const MADE: Answer = { state: "booked", uid: "bk_Test0001", start: START };
const JUST: FeeState = { state: "booked", justMade: true, at: START };
const noCalendar = (v: Visit) => assert.ok(v.drawn.every((t) => !/When should we talk\?|^\d{1,2}:\d\d [AP]M$/m.test(t)), `a calendar at some moment:\n${v.drawn.join("\n--\n")}`);
const HANDOFF = JSON.stringify({ uid: "bk_Test0001", name: "Test", date: "x", time: "y", at: 1_766_991_000_000 - 5_000 });

test("back from paying: her picked time is booked, and she never sees a second calendar", async () => {
  const v = await visit({ query: BACK, answers: [BOOKING], book: [{ state: "wait" }, MADE] });
  assert.match(v.text, /Booking your time…/);
  assert.doesNotMatch(v.text, /When should we talk|Pick a time/, "nothing to pick");
  await v.wait(2500);
  assert.deepEqual(books(v).map((p) => p.body), Array(2).fill({ leadId: LEAD, orderId: ORDER }));
  assert.deepEqual(v.went, ["/booking-confirmed"]);
  const kept = JSON.parse(v.tab.getItem("booking_handoff")!) as Obj;
  assert.deepEqual([kept.uid, kept.name, kept.date, kept.time], ["bk_Test0001", "Test", "Thursday, 31 December 2026", "11:00 am"]);
  noCalendar(v);
});

test("back from paying in a browser that knows only the order: the lead id in the order is enough", async () => {
  const v = await visit({ query: `order_id=${ORDER}`, answers: [{ ...BOOKING, leadId: LEAD }], book: [MADE] });
  assert.deepEqual(books(v)[0].body, { leadId: LEAD, orderId: ORDER });
  assert.deepEqual(v.went, ["/booking-confirmed"]);
});

test("the server says 'booking', not her address: a reload and her plain link follow the same booking", async () => {
  for (const query of [BACK, FROM_LINK, ""]) {
    const v = await visit({ query, device: { leadId: LEAD }, answers: [BOOKING], book: [{ state: "wait" }, MADE] });
    await v.wait(2500);
    assert.deepEqual(v.went, ["/booking-confirmed"], query);
    noCalendar(v);
  }
  // And an order id in the address alone books nothing.
  const open = await visit({ query: BACK, answers: [{ state: "open", paid: true }] });
  assert.equal(books(open).length, 0);
  assert.ok(open.picker);
});

test("the connection drops, the server fails or says nothing while her time is booked: asked again, never the calendar", async () => {
  for (const wrong of ["down", 500, {}, { state: "none" }] as Answer[]) {
    const v = await visit({ query: BACK, answers: [BOOKING], book: [wrong, wrong, wrong, MADE] });
    await v.wait(8_000);
    assert.deepEqual(v.went, ["/booking-confirmed"], JSON.stringify(wrong));
    noCalendar(v);
  }
  const v = await visit({ query: BACK, answers: [BOOKING], book: [{ state: "wait" }, MADE] });
  v.offline = true;
  await v.wait(20_000);
  assert.match(v.text, /Booking your time…/);
  v.offline = false;
  await v.wait(4_500);
  assert.deepEqual(v.went, ["/booking-confirmed"]);
  noCalendar(v);
});

test("it takes long: her payment is received and her time comes on WhatsApp; then the booking, whenever it is known", async () => {
  for (const book of [["silent"], [{ state: "wait" }], ["down"]] as Answer[][]) {
    const v = await visit({ query: BACK, answers: [BOOKING], book });
    await v.wait(29_000);
    assert.match(v.text, /Booking your time…/);
    await v.wait(1_500);
    assert.match(v.text, /^Your payment is received\.\nYour call time will be confirmed on WhatsApp\. Please do not pay or book again\. You can close this page\.$/);
    neither(v, "late");
    await v.wait(5 * 60_000);
    assert.match(v.text, /confirmed on WhatsApp/);
    noCalendar(v);
    const asked = books(v).length;
    v.close();
    await v.wait(60_000);
    assert.equal(books(v).length, asked, "a closed page asks nothing more");
  }
  // The server says so before 30 seconds are over here: this is a reload.
  const v = await visit({ query: FROM_LINK, answers: [BOOKING], book: [{ state: "late" }, { state: "late" }, MADE] });
  assert.match(v.text, /Your payment is received\./);
  await v.wait(21_000);
  assert.deepEqual(v.went, ["/booking-confirmed"]);
  // He let her in without the fee: no word about a payment.
  const waived = await visit({ query: FROM_LINK, answers: [{ state: "booking" }], book: [{ state: "late" }] });
  assert.match(waived.text, /^Your time is being booked\./);
});

test("after 15 minutes the page stops asking, and still shows no calendar", async () => {
  const v = await visit({ query: BACK, answers: [BOOKING], book: [{ state: "late" }] });
  await v.wait(15 * 60_000 + 11_000);
  const asked = books(v).length;
  assert.ok(asked > 80 && asked < 100, `${asked} questions`);
  await v.wait(60_000);
  assert.equal(books(v).length, asked);
  assert.match(v.text, /confirmed on WhatsApp/);
  noCalendar(v);
});

test("Cal.com said no: she picks again, and reads that her payment is safe", async () => {
  const taken = await visit({ query: BACK, times: TIMES.slice(1), answers: [BOOKING, { state: "open", paid: true, notBooked: "taken" }], device: { leadId: LEAD, slot: START }, book: [{ state: "none" }] });
  await taken.settle();
  assert.match(taken.text, /That time was just taken\. Your payment is safe\. Pick another time\./);
  assert.ok(taken.picker);
  assert.equal(taken.calendar, null);
  assert.ok(taken.tappable("Pick a time"), "no time is chosen for her");
  assert.doesNotMatch(taken.text, /11:00 am/i, "the refused time of this device is not shown");
  assert.equal(books(taken).length, 1);
  // A reload of that page says the same.
  const again = await visit({ query: BACK, answers: [{ state: "open", paid: true, notBooked: "taken" }] });
  assert.match(again.text, /That time was just taken\. Your payment is safe\./);
  assert.ok(again.picker);
  // Refused for another reason: Cal.com's own calendar.
  const other = await visit({ query: BACK, answers: [{ state: "open", paid: true, notBooked: "other" }], device: { leadId: LEAD, slot: START } });
  assert.match(other.text, /Your time is not booked yet\. Your payment is safe\. Please pick a time below\./);
  assert.equal(other.picker, null);
  assert.equal(other.calendar!.config.slot, undefined, "the refused time is not offered again");
  assert.equal(other.calendar!.config["metadata[leadId]"], LEAD);
  const waived = await visit({ query: BACK, answers: [{ state: "open", notBooked: "taken" }] });
  assert.match(waived.text, /That time was just taken\. Pick another time\./, "no payment, no word about one");
  const bare = await visit({ query: BACK, answers: [{ state: "open", notBooked: "other" }] });
  assert.match(bare.text, /Your time is not booked yet\. Please pick a time below\./);
});

// ── Her tap on "Book", on our own times ─────────────────────────────────────

const HERS = { leadId: LEAD, recordingOk: false, step1: { name: "Test Woman", phone: "9000000001", email: "test@example.test" } };
const PICKED = { slot: TIMES[1], email: "test@example.test", name: "Test Woman", phone: "9000000001", recordingOk: false };

test("she picks a time and is booked, with the books offered or not: one request, no order and no payment page", async () => {
  for (const books of [true, false]) {
    const v = await visit({ query: FROM_LINK, books, device: HERS, answers: [{ state: "open", paid: true }], order: [BOOKING], book: [{ state: "wait" }, { ...MADE as Obj, start: TIMES[1] }] });
    assert.match(v.text, /Paid\. When should we talk\?/);
    assert.equal(v.email.value, "test@example.test", "the email this device holds");
    await v.book("7:00 PM");
    assert.match(v.text, /Booking your time…/);
    neither(v, "booking");
    await v.wait(2500);
    assert.deepEqual(v.orders, [{ leadId: LEAD, bookOnly: true, pick: { ...PICKED, signals: { fbc: "", fbp: "", visitor_id: "" } } }], "with no ad signal too");
    assert.deepEqual(v.went, ["/booking-confirmed"]);
    const kept = JSON.parse(v.tab.getItem("booking_handoff")!) as Obj;
    assert.deepEqual([kept.uid, kept.name, kept.date, kept.time], ["bk_Test0001", "Test Woman", "Thursday, 31 December 2026", "07:00 pm"]);
    assert.equal(v.tab.getItem(BOOKS_LEAD_KEY), LEAD);
    assert.ok(!v.made.includes("script"), "Cashfree is not loaded");
  }
});

test("her ad click goes with the time, the owner's mark only from his own device, and her recording answer as yes or no", async () => {
  const signals = { fbc: "fb.1.1.test", fbp: "fb.1.2.test", visitor_id: "v_test", utm: { utm_source: "ig", utm_campaign: "c1" } };
  const flat = { fbc: "fb.1.1.test", fbp: "fb.1.2.test", visitor_id: "v_test", utm_source: "ig", utm_campaign: "c1" };
  for (const owner of [true, false]) {
    for (const recordingOk of [true, false, undefined]) {
      const v = await visit({ query: FROM_LINK, owner, signals, device: { ...HERS, recordingOk }, answers: [{ state: "open" }], order: [{ state: "try_again" }] });
      await v.book("7:00 PM");
      const rest: Obj = { ...PICKED, recordingOk };
      if (recordingOk === undefined) delete rest.recordingOk;
      assert.deepEqual(v.orders[0].pick, { ...rest, signals: { ...flat, ...(owner && { owner_device: "1" }) } });
    }
    // The same mark on Cal.com's calendar.
    const { config } = (await visit({ query: FROM_LINK, owner, signals, times: null, answers: [{ state: "open" }] })).calendar!;
    assert.deepEqual([config["metadata[owner_device]"], config["metadata[fbc]"], config["metadata[utm_source]"]], [owner ? "1" : undefined, "fb.1.1.test", "ig"]);
  }
});

test("the time was taken: back on the times without it, with her email and a fresh list; the next one is booked, also after a long wait", async () => {
  const v = await visit({
    query: FROM_LINK, answers: [{ state: "open", paid: true }, { state: "open", paid: true, notBooked: "taken" }],
    order: [BOOKING, BOOKING], book: [{ state: "late" }, { state: "none" }, { state: "wait" }, MADE],
  });
  const reads = () => v.urls.filter((u) => u === "/api/free-times").length;
  await v.type("other@example.test");
  await v.book("7:00 PM");
  assert.match(v.text, /^Your payment is received\./, "it takes long");
  assert.equal(reads(), 1);
  await v.wait(12_000);
  assert.match(v.text, /That time was just taken\. Your payment is safe\. Pick another time\./);
  assert.equal(v.calendar, null);
  assert.equal(reads(), 2);
  assert.equal(v.tappable("7:00 PM"), undefined, "the server's list may still hold it");
  assert.ok(v.tappable("Pick a time"));
  assert.equal(v.email.value, "other@example.test");
  await v.book("11:00 AM");
  assert.match(v.text, /Booking your time…/, "the second booking is not late yet");
  assert.doesNotMatch(v.text, /received/);
  await v.wait(4_000);
  assert.deepEqual(v.orders.map((o) => (o.pick as Obj).slot), [TIMES[1], TIMES[0]]);
  assert.deepEqual(v.went, ["/booking-confirmed"]);
});

test("no answer to her tap: she stays, with her time and email, and can tap again", async () => {
  for (const wrong of ["down", 500, {}, { state: "try_again" }, { state: "ready", orderId: ORDER, sessionId: "session_test" }, { state: "time_taken" }] as Answer[]) {
    const v = await visit({ query: FROM_LINK, device: HERS, answers: [{ state: "open", paid: true }], order: [wrong, BOOKING], book: [MADE] });
    await v.book("7:00 PM");
    assert.match(v.text, /Please try again in a minute/, JSON.stringify(wrong));
    assert.equal(v.email.value, "test@example.test");
    assert.ok(v.tappable("Book Thu 31 Dec, 7:00 PM"));
    assert.deepEqual([v.went, v.calendar, v.made], [[], null, []], "no payment page opens");
    await v.book("7:00 PM");
    assert.deepEqual([v.orders.length, v.went], [2, ["/booking-confirmed"]]);
  }
});

test("the server could not tie her time to her fee: Cal.com's calendar, with her lead id", async () => {
  const v = await visit({ query: FROM_LINK, device: HERS, answers: [{ state: "open", paid: true }], order: [{ state: "open", paid: true }] });
  await v.book("7:00 PM");
  assert.equal(v.picker, null);
  assert.deepEqual([v.calendar!.config["metadata[leadId]"], v.calendar!.config.slot, v.calendar!.config.email], [LEAD, undefined, undefined]);
  assert.ok(v.tappable(NO_TIME));
  assert.match(v.text, /Paid\. When should we talk\?/);
});

test("her fee is not open any more when she taps: that state's own screen, and no order is made here", async () => {
  for (const [answer, words] of [
    [{ state: "expired" }, /was not used within 30 days/], [{ state: "booked" }, /You already have a call booked\./],
    [{ state: "checking" }, /We are checking your payment/], [{ state: "not_paid", askThyroid: false }, /Payment not complete/], [PAY, /We find what to fix first\./],
  ] as [FeeState, RegExp][]) {
    const v = await visit({ query: FROM_LINK, device: HERS, answers: [{ state: "open", paid: true }, answer], order: [answer] });
    await v.book("7:00 PM");
    assert.match(v.text, words);
    assert.deepEqual([v.picker, v.calendar, v.went, v.made], [null, null, [], []], answer.state);
    assert.deepEqual(v.orders.map((o) => o.bookOnly), [true]);
  }
  // Booked minutes ago in another tab: the booked page opens.
  const v = await visit({ query: FROM_LINK, device: HERS, answers: [{ state: "open" }], order: [JUST], book: [MADE] });
  await v.book("7:00 PM");
  assert.deepEqual(v.went, ["/booking-confirmed"]);
});

test("her email, time and question go into no address, no event and no history", async () => {
  const [{ stored, ask }] = HER_QUESTIONS;
  const v = await visit({ query: BACK, device: HERS, question: stored, answers: [{ state: "open", paid: true }], order: [BOOKING], book: [MADE] });
  await v.type("other@example.test");
  await v.book("7:00 PM");
  await v.wait(2500);
  assert.deepEqual(v.went, ["/booking-confirmed"]);
  const seen = JSON.stringify([v.urls, v.went, v.opened, v.past, v.dataLayer, v.identities, (globalThis as unknown as { window: { location: Obj } }).window.location.search]);
  for (const hers of ["example.test", "2026-12-31", "31 Dec", "7:00", "07:00", stored, ask]) assert.ok(!seen.includes(hers) && !seen.includes(encodeURIComponent(hers)), `${hers} in ${seen}`);
  assert.deepEqual([v.dataLayer, v.schedules], [[], []]);
  for (const { body } of v.posts) assert.ok(!JSON.stringify(body).includes(stored) && !JSON.stringify(body).includes(ask), "nor her question into a request");
  for (const f of ["app/session-booked/page.tsx", "app/session-booked/TimePicker.tsx"]) {
    assert.doesNotMatch(read(f), /startPayment|cashfree\.js|dataLayer|pushDL|fbq|(?:push|replace)State/, f);
  }
});

test("Back from the booked page: the browser shows this page as she left it, and it asks the server again", async () => {
  const v = await visit({ query: BACK, answers: [BOOKING, JUST], book: [MADE] });
  assert.deepEqual(v.went, ["/booking-confirmed"]);
  await v.comeBack();
  assert.match(v.text, /^Your call is booked\.\n/);
  assert.match(v.text, /Thursday, 31 December 2026, 11:00 am/);
  await v.wait(60_000);
  assert.deepEqual([v.went.length, books(v).length], [1, 1], "she is not sent forward again, and nothing is booked");
  noCalendar(v);
  // Loaded anew by Back, in the same tab.
  const loaded = await visit({ query: BACK, tab: { booking_handoff: HANDOFF }, answers: [JUST], book: [MADE] });
  assert.match(loaded.text, /^Your call is booked\.\n/);
  assert.deepEqual([loaded.went, books(loaded).length], [[], 0]);
});

test("Back to a page that was still booking, with the answer not known yet: it goes on following", async () => {
  const v = await visit({ query: BACK, answers: [BOOKING], book: ["silent", MADE] });
  await v.comeBack();
  await v.wait(3_000);
  assert.deepEqual(v.went, ["/booking-confirmed"]);
  noCalendar(v);
});

test("booked minutes ago in another tab, or while this one was reloading: the booked page opens here too", async () => {
  const v = await visit({ query: BACK, answers: [{ ...JUST, firstName: "Test" }], book: [MADE] });
  assert.deepEqual(v.went, ["/booking-confirmed"]);
  // Its id cannot be had any more: the card with her time.
  const card = await visit({ query: BACK, answers: [JUST], book: [{ state: "none" }] });
  await card.settle();
  assert.match(card.text, /^Your call is booked\.\nThursday, 31 December 2026, 11:00 am/);
  assert.equal(books(card).length, 1);
});

test("her fee was still open when she tapped the pay button on this page: the time is booked", async () => {
  const v = await visit({ query: FROM_LINK, answers: [{ ...PAY, picked: START }], book: [MADE] });
  await v.say(BOOKING);
  await v.settle();
  assert.deepEqual(books(v).map((p) => p.body), [{ leadId: LEAD, orderId: "" }]);
  assert.deepEqual(v.went, ["/booking-confirmed"]);
});

test("nothing is booked when the server does not say that a time is being booked", async () => {
  for (const o of [
    { query: FROM_LINK, answers: [{ state: "open" }] as Answer[] },
    { query: `${FROM_LINK}&order_id=thyroid_x`, answers: [{ state: "open" }] as Answer[] },
    { query: BACK, answers: [{ state: "not_paid", askThyroid: false }] as Answer[] },
    { query: BACK, answers: [{ state: "booked" }] as Answer[] },
  ]) assert.equal(books(await visit(o)).length, 0, JSON.stringify(o));
});

test("the pay screen shows the time she picked in another browser, and the button does not ask for one", async () => {
  const v = await visit({ query: FROM_LINK, answers: [{ ...PAY, picked: START }] });
  const time = "Thursday, 31 December, 11:00 AM";
  assert.equal(v.named("CallOffer")!.time, time);
  assert.ok(flat(v).includes(`${THIS_TIME} ${time}`), v.text);
  assert.ok(v.masked.includes(time), "masked in session recordings");
  assert.equal(v.pay!.timePicked, true);
  assert.deepEqual(v.pay!.chosen(), { slot: START }, "and that time goes with the order");
  const none = await visit({ query: FROM_LINK, answers: [PAY] });
  assert.deepEqual([none.pay!.timePicked, none.pay!.chosen(), none.named("CallOffer")!.time], [false, { slot: "" }, ""]);
  assert.ok(!flat(none).includes(THIS_TIME), none.text);
});

test("the time was taken before she paid: it leaves the screen and the next tap, and one line says so", async () => {
  const line = "That time was just taken. You pick another after you pay.";
  for (const books of [true, false]) {
    const v = await visit({ query: FROM_LINK, books, answers: [{ ...PAY, picked: START }] });
    assert.ok(!v.text.includes(line));
    assert.ok(v.text.includes("31 December") && v.text.includes(THIS_TIME), v.text);
    v.pay!.onTimeTaken();
    await v.settle();
    assert.ok(v.text.includes(line));
    assert.ok(!v.text.includes("31 December") && !v.text.includes(THIS_TIME), v.text);
    assert.ok(flat(v).includes(OFFER), v.text);
    assert.deepEqual([v.pay!.timePicked, v.pay!.chosen()], [false, { slot: "" }]);
    assert.equal(v.calendar, null);
  }
});

test("the pay screen puts the book for her question first, with the books offered or not; unknown, nothing is guessed", async () => {
  for (const books of [true, false]) {
    for (const h of HER_QUESTIONS) {
      const offer: Obj = (await visit({ query: FROM_LINK, books, question: h.stored, answers: [PAY] })).named("CallOffer")!;
      assert.deepEqual([offer.first, offer.books], [h.book, books]);
    }
    const offer: Obj = (await visit({ query: FROM_LINK, books, answers: [PAY] })).named("CallOffer")!;
    assert.equal(offer.first, undefined);
  }
});

test("the pay screen shows her question when this device knows it, masked, and not otherwise", async () => {
  for (const books of [true, false]) {
    for (const { stored, ask } of HER_QUESTIONS) {
      const v = await visit({ query: FROM_LINK, books, question: stored, answers: [PAY] });
      assert.equal(v.named("CallOffer")!.asked, ask);
      assert.ok(flat(v).includes(`“${ask}” ${ANSWERED}`), v.text);
      assert.ok(!flat(v).includes(OFFER), v.text);
      assert.equal(v.text.split(ask).length, 2, "it stands there once");
      assert.ok(v.masked.includes(`“${ask}”`), ask);
    }
    // Nothing kept, a value that is no question, what was kept for another lead id, and a time kept for her.
    for (const o of [
      { query: FROM_LINK, answers: [PAY] },
      { query: FROM_LINK, question: "Something else", answers: [PAY] },
      { query: `leadId=${OTHER}`, question: HER_QUESTIONS[0].stored, answers: [PAY] },
      { query: FROM_LINK, question: HER_QUESTIONS[0].stored, answers: [{ ...PAY, picked: START }] },
    ] as VisitOptions[]) {
      const v = await visit({ ...o, books });
      assert.ok(v.pay);
      assert.ok(!flat(v).includes(ANSWERED) && !v.text.includes("“"), v.text);
      assert.ok(flat(v).includes((o.answers![0] as Obj).picked ? THIS_TIME : OFFER), v.text);
      for (const { ask } of HER_QUESTIONS) assert.ok(!v.text.includes(ask), ask);
    }
  }
});

test("the booking card stored an email and no name: the name comes from the server and the email goes to no address", async () => {
  const device = { leadId: LEAD, step1: { name: "", phone: "", email: "test@example.test" } };
  const v = await visit({ query: BACK, times: null, device, answers: [{ state: "open", firstName: "Test" }] });
  assert.deepEqual([v.calendar!.config.name, v.calendar!.config.email], ["Test", undefined]);
  assert.deepEqual(v.identities, [{ first_name: "Test" }], "no empty name and no email");
  assert.equal((await visit({ query: BACK, device, answers: [{ state: "open", firstName: "Test" }] })).email.value, "test@example.test", "on our own times it fills the field");
});

test("her time is booked without a calendar: the booked page still knows whose books and question to show", async () => {
  for (const answer of [BOOKING, JUST]) {
    const v = await visit({ query: BACK, answers: [answer], book: [MADE] });
    assert.deepEqual(v.went, ["/booking-confirmed"]);
    assert.equal(v.tab.getItem(BOOKS_LEAD_KEY), LEAD);
  }
});

// ── /booking-confirmed, run ─────────────────────────────────────────────────

const NEXT = { uid: "bk_Test0001", name: "Test Woman", date: "Tuesday, 5 January 2027", time: "07:00 pm", at: 1_766_991_000_000 - 5_000 };
const booked = async (o: VisitOptions = {}) => {
  const v = await visit({ page: BOOKED_PAGE, books: true, tab: { booking_handoff: JSON.stringify(NEXT), [BOOKS_LEAD_KEY]: LEAD }, answers: [{ schedule: "send" }], ...o });
  return v.wait(500);
};
const inOrder = (text: string, parts: string[]) => {
  const at = parts.map((p) => text.indexOf(p));
  assert.ok(at[0] >= 0 && at.every((n, i) => i === 0 || n > at[i - 1]), `${at}\n${text}`);
};

test("the booked page: her time, Confirm, her question, her report, who decides with her, her first book, then the books that wait", async () => {
  for (const h of HER_QUESTIONS) {
    const v = await booked({ question: h.stored });
    const text = flat(v);
    assert.ok(text.startsWith("Quiz, done Pay, done Time, done 4 Talk Booked. Tue 5 Jan, 7:00 PM"), text);
    inOrder(text, [
      "Add to Google Calendar", "Confirm on WhatsApp", "Your Meet link comes on WhatsApp 1 hour before. It is also in your email.",
      "We start with your question", h.ask, "Before our call", "Send your thyroid report", "Does someone at home decide with you?", "Read it tonight, and fill the page “My 3 blockers”.",
      "After our call These 3 books open then. Confirm on WhatsApp to keep the link.", "100+ thyroid women coached",
    ]);
    assert.equal(openButtons(v), 1, "the other three wait for the call");
    assert.deepEqual(v.askedBooks, ["/api/books"], "the server is asked once");
    await v.tap("Open");
    assert.deepEqual(v.opened, [`/api/books/${h.book}?leadId=${LEAD}`], "the button opens the book for her question");
    assert.doesNotMatch(text, /₹|Read this first|!/);
    assert.deepEqual(v.schedules, [["schedule_bk_Test0001", { first_name: "Test" }]], "one Schedule, and nothing of her question in it");
  }
});

test("the booked page masks her time and her question", async () => {
  const [{ stored, ask }] = HER_QUESTIONS;
  const v = await booked({ question: stored });
  assert.deepEqual(v.masked, ["Tue 5 Jan, 7:00 PM", ask]);
});

test("the booked page with her question unknown: the book to read first, and no word about a question", async () => {
  const v = await booked();
  assert.match(v.text, /I Eat So Little\. Nobody Believes Me\.\nRead it tonight, and fill the page “My 3 blockers”\. We use it on the call\.\nOpen\n/);
  await v.tap("Open");
  assert.deepEqual(v.opened, [`/api/books/little?leadId=${LEAD}`]);
  assert.doesNotMatch(v.text, /your question/);
});

test("the booked page without the books, or when they are not hers: no book on it", async () => {
  const [{ stored, ask }] = HER_QUESTIONS;
  for (const books of [false, "down"] as Books[]) {
    const v = await booked({ books, question: stored });
    assert.doesNotMatch(v.text, /tonight|book\b/);
    assert.equal(openButtons(v), 0);
    assert.ok(v.text.includes(ask));
  }
  const other = await booked({ tab: { booking_handoff: JSON.stringify(NEXT) }, question: stored });
  assert.doesNotMatch(other.text, /tonight|book\b|your question/);
  assert.ok(!other.text.includes(ask), "nor the question kept for another lead id");
  assert.match(other.text, /Send your thyroid report\nI read it before we talk\nSend\n/);
});

test("the booked page when she has no report: nothing to send", async () => {
  const v = await booked({ noReport: true });
  assert.match(v.text, /No report yet\? That is fine\.\nI tell you which tests to ask your doctor about/);
  assert.equal(v.tappable("Send"), undefined);
  assert.ok((await booked({ noReport: false })).tappable("Send"));
});

test("the booked page with no hand-off: 'Booked.', no calendar entry, and no Schedule", async () => {
  const v = await booked({ tab: {} });
  assert.match(v.text, /\nBooked\.\nYour time and Google Meet link are in your email\./);
  assert.ok(!v.tappable("Add to Google Calendar"));
  assert.deepEqual([v.schedules, v.asked], [[], []]);
});

test("the booked page: the invite for whoever decides with her, and nothing about it when she decides alone", async () => {
  const together = await booked({ decides: "No, I need to discuss it with my spouse or family" });
  assert.match(together.text, /Invite your family\nFor the last 15 minutes\nInvite\n/);
  assert.ok(together.tappable("Invite"));
  // No time, no invite: the message is the date and the time.
  assert.equal((await booked({ tab: {}, decides: "No, I need to discuss it with my spouse or family" })).tappable("Invite"), undefined);
  const alone = await booked({ decides: "Yes, I decide on my own" });
  assert.doesNotMatch(alone.text, /family|at home|invite/i);
});

test("checking: the words, no pay button, and the times open by themselves when the payment is through", async () => {
  const v = await visit({ query: `${FROM_LINK}&order_id=${ORDER}`, answers: [{ state: "checking" }, { state: "checking" }, "down", { state: "open" }] });
  assert.match(v.text, /We are checking your payment\. This can take a minute\./);
  neither(v, "checking");
  await v.wait(CHECK_EVERY_MS * 2);
  assert.equal(v.asked.length, 3);
  assert.match(v.text, /We are checking your payment/, "no answer in between changes nothing");
  neither(v, "checking");
  await v.wait(CHECK_EVERY_MS);
  assert.ok(v.picker);
  await v.wait(CHECK_FOR_MS);
  assert.equal(v.asked.length, 4, "open times ask no more");
});

test("checking for two minutes: she will get a WhatsApp, the page stops asking and offers no payment", async () => {
  const v = await visit({ query: FROM_LINK, answers: [{ state: "checking" }] });
  await v.wait(CHECK_FOR_MS - CHECK_EVERY_MS);
  assert.match(v.text, /This can take a minute\./);
  await v.wait(CHECK_EVERY_MS * 2);
  assert.match(v.text, /You will get a WhatsApp when it is through\./);
  neither(v, "still checking");
  const asked = v.asked.length;
  await v.wait(CHECK_FOR_MS);
  assert.equal(v.asked.length, asked);
});

test("not paid: the words, then the pay step on Try again", async () => {
  const v = await visit({ query: `${FROM_LINK}&order_id=${ORDER}`, answers: [{ state: "not_paid", askThyroid: true }] });
  assert.match(v.text, /Payment not complete\. No time is booked yet\./);
  neither(v, "not paid");
  await v.tap("Try again");
  assert.deepEqual([v.pay!.leadId, v.pay!.askThyroid, v.calendar], [LEAD, true, null]);
});

test("no answer, a refusal or an answer nobody knows: try again in a minute, never the calendar and never a payment", async () => {
  for (const bad of ["down", 500, {}, { allowed: true }, { state: "granted" }, "silent", { state: "try_again" }] as Answer[]) {
    const v = await visit({ query: FROM_LINK, answers: [bad, { state: "open" }] });
    if (bad === "silent") {
      await v.wait(ANSWER_MS - 500);
      neither(v, "waiting");
      assert.match(v.text, /One moment…/);
      await v.wait(500);
    }
    assert.match(v.text, /Please try again in a minute/, JSON.stringify(bad));
    neither(v, JSON.stringify(bad));
    await (await v.tap("Check again")).settle();
    assert.equal(v.asked.length, 2);
    assert.ok(v.picker, "the button asks again");
  }
  assert.equal(ANSWER_MS, 8000);
});

test("booked, expired and no quiz: a way forward, and neither the calendar nor the pay step", async () => {
  const booked = await visit({ query: FROM_LINK, answers: [{ state: "booked" }] });
  assert.match(booked.text, /You already have a call booked\./);
  assert.match(booked.text, /use the link in your Cal\.com confirmation email/);
  assert.match(String(booked.tappable("Message me on WhatsApp")!.props.href), /^https:\/\/wa\.me\/\d+$/);
  neither(booked, "booked");

  const expired = await visit({ query: FROM_LINK, answers: [{ state: "expired" }] });
  assert.match(expired.text, /30 days/);
  neither(expired, "expired");
  await expired.tap("Message me on WhatsApp");
  assert.equal(new URL(expired.opened[0]).searchParams.get("text"), expiredText(LEAD));

  const unknown = await visit({ query: FROM_LINK, answers: [{ state: "no_quiz" }] });
  assert.equal(unknown.tappable("Take the quiz →")!.props.href, "/decode/quiz");
  neither(unknown, "no quiz");

  const bare = await visit({});
  assert.ok(bare.tappable("Take the quiz →"));
  assert.deepEqual(bare.asked, [], "with no id there is nothing to ask");
});

test("a woman her answers offer no call goes back to her score", async () => {
  const v = await visit({ query: `order_id=${ORDER}`, answers: [{ state: "not_now", gate: "nurture_money", leadId: LEAD }] });
  assert.deepEqual(v.went, [`/decode/quiz?leadId=${LEAD}`]);
  neither(v, "not now");
});

test("the page sends no Purchase, and reads no other event", () => {
  const files = ["app/session-booked/page.tsx", "app/session-booked/FeeScreen.tsx", "app/session-booked/TimePicker.tsx", "app/payment-success/page.tsx", "lib/session-booked-view.ts", "app/components/BookShelf.tsx", "lib/book-shelf.ts"];
  for (const f of files) assert.doesNotMatch(read(f), /trackPurchase|purchase_fired|SESSION_PRICE|dataLayer|pushDL|fbq/, f);
});

// ── The 4 books ─────────────────────────────────────────────────────────────

/** A page's words on one line. */
const flat = (v: Visit) => v.text.replace(/\s+/g, " ");
/** The heading of the offer: her question unknown, known, and a time kept for her. */
const OFFER = "On your 60-minute call We find what to fix first.";
const ANSWERED = "We answer it on your 60-minute call.";
const THIS_TIME = "This time is yours once you pay.";
const OFFER_BOOKS = "4 PDF books come with your call";
/** The pictures of the books that slide by. */
const covers = (v: Visit) => (v.named("BookSlides") ? v.elements("BookSlides").filter((el) => el.type === "img").length : 0);
const SHELF = "Your 4 PDF books are open";
/** The heading over the one book she reads before the call. */
const FIRST = "Before our call";
const openButtons = (v: Visit) => v.ways.filter((w) => w === "Open").length;

test("pay with the books offered: the offer with the pay step in it, drawn once", async () => {
  const v = await visit({ query: FROM_LINK, books: true, answers: [{ state: "pay", askThyroid: true, why: "call_time" }] });
  assert.ok(v.named("CallOffer"));
  assert.deepEqual([v.pay!.leadId, v.pay!.askThyroid], [LEAD, true]);
  assert.ok(flat(v).includes(OFFER) && flat(v).includes(OFFER_BOOKS), v.text);
  assert.ok(v.text.includes(payReason("call_time")));
  assert.equal(covers(v), 4);
  for (const text of v.drawn) assert.equal(text.includes("We find what to fix first."), text.includes(OFFER_BOOKS), "the offer without books was drawn first");
});

test("pay with the books offered, and hers already: the call alone is sold, and her books stand below, or above it once her call is over", async () => {
  for (const answer of [{ ...PAY, books: true }, { state: "pay", askThyroid: false, why: "call_time", books: true }] as FeeState[]) {
    const v = await visit({ query: FROM_LINK, books: true, answers: [answer] });
    assert.equal(v.named("CallOffer")!.books, false);
    assert.ok(flat(v).includes(OFFER) && v.pay);
    assert.ok(!flat(v).includes(OFFER_BOOKS), v.text);
    assert.equal(v.named("BookSlides"), null);
    assert.equal(openButtons(v), 4);
    const over = (answer as { why?: string }).why === "call_time";
    assert.equal(flat(v).indexOf(SHELF) < flat(v).indexOf(OFFER), over);
    assert.equal(v.text.split("Read this next").length, over ? 2 : 1);
    assert.equal(v.text.split("Read this first").length, over ? 1 : 2);
  }
  // The same after a payment that did not go through.
  const again = await visit({ query: FROM_LINK, books: true, answers: [{ state: "not_paid", askThyroid: false, books: true }] });
  assert.equal(openButtons(again), 0);
  await again.tap("Try again");
  await again.settle();
  assert.deepEqual([again.named("CallOffer")!.books, openButtons(again)], [false, 4]);
});

test("pay with the books offered, and no pay button left: nothing is sold any more", async () => {
  for (const why of ["no_times", "not_for_me"]) {
    const v = await visit({ query: FROM_LINK, books: true, answers: [{ state: "pay", askThyroid: true, why: "call_time" }] });
    v.pay!.onNoPay!(why);
    await v.settle();
    assert.equal(v.named("CallOffer")!.over, true);
    assert.ok(v.pay, "the pay step stays: it says why");
    assert.ok(!v.text.includes(CALL_FEE_TEXT) && !flat(v).includes(OFFER) && !flat(v).includes(OFFER_BOOKS) && !v.text.includes("60-minute"), v.text);
    assert.equal(v.named("BookSlides"), null);
  }
});

test("pay with the books not offered, or no answer about them: the call alone", async () => {
  for (const books of [false, "down", "silent"] as Books[]) {
    const v = await visit({ query: FROM_LINK, books, answers: [PAY] });
    if (books === "silent") {
      assert.match(v.text, /One moment…/);
      assert.equal(v.pay, null, "nothing to pay with before the screen is known");
      await v.wait(BOOKS_WAIT_MS);
    }
    assert.ok(flat(v).includes(OFFER) && !v.text.includes("PDF books"), String(books));
    assert.equal(v.named("BookSlides"), null, String(books));
    assert.equal(v.named("CallOffer")!.books, false);
    assert.ok(v.pay);
    await v.wait(ANSWER_MS);
    assert.equal(v.named("CallOffer")!.books, false, "it does not change under her");
    assert.ok(!v.text.includes(SHELF));
  }
});

test("open with the books offered: one heading, the times or the calendar, and no book that takes her away from them", async () => {
  const says = async (answer: Obj, more: VisitOptions = {}) => {
    const v = await visit({ query: FROM_LINK, books: true, answers: [answer], ...more });
    assert.ok(more.times === null ? v.calendar : v.picker);
    assert.equal(openButtons(v), 0);
    assert.ok(v.text.indexOf(NO_TIME) > 0 && !v.text.includes(SHELF) && !v.text.includes(FIRST), v.text);
    assert.equal(v.text.split("When should we talk?").length, 2);
    assert.doesNotMatch(v.text, /Your place is held|your calendar is open|Choose a time that works for you/);
    assert.equal(v.tab.getItem(BOOKS_LEAD_KEY), LEAD, "the booked page shows them");
    return v.text;
  };
  for (const times of [TIMES, null]) {
    assert.match(await says({ state: "open", paid: true }, { times }), /^Paid\. When should we talk\?$/m);
    // Waived, or not said: nothing about a payment.
    for (const answer of [{ state: "open" }, { state: "open", paid: false }, { state: "open", paid: "yes" }]) {
      const text = await says(answer, { times });
      assert.match(text, /^When should we talk\?$/m);
      assert.doesNotMatch(text, /\bPaid\b|received/);
    }
    const device = { leadId: LEAD, slot: "2026-12-30T05:30:00.000Z" };
    assert.doesNotMatch(await says({ state: "open", paid: true }, { times, device }), /confirm your time|30 Dec|Wed/, "a time on the device is not shown when it is not open");
  }
});

test("open with the books not offered: the same words and times, and no book", async () => {
  for (const books of [false, "down", "silent"] as Books[]) {
    for (const paid of [true, false]) {
      const v = await visit({ query: FROM_LINK, books, answers: [{ state: "open", paid, firstName: "Test" }] });
      if (books === "silent") assert.match(v.text, /One moment…/);
      await v.wait(BOOKS_WAIT_MS);
      assert.ok(v.picker);
      assert.match(v.text, paid ? /^Paid\. When should we talk\?$/m : /^When should we talk\?$/m);
      assert.equal(openButtons(v), 0);
      assert.doesNotMatch(v.text, /received|PDF books|place is held|thyroid reports/);
      if (!paid) assert.doesNotMatch(v.text, /\bPaid\b/);
    }
  }
});

test("booked and pay: her books only when the server says that a fee of hers opens them; one before the call, all after it", async () => {
  for (const state of [{ state: "booked" }, PAY, { state: "pay", askThyroid: false, why: "call_time" }] as FeeState[]) {
    for (const hers of [true, false]) {
      const v = await visit({ query: FROM_LINK, books: true, answers: [hers ? { ...state, books: true } : state] });
      assert.deepEqual([...new Set(v.askedBooks)], ["/api/books"], "no book is asked for before her tap");
      assert.equal(openButtons(v), !hers ? 0 : state.state === "booked" ? 1 : 4, `${state.state} ${hers}`);
      if (hers && state.state === "booked") assert.match(flat(v), /Before our call .*Open Read this first After our call These 3 books open then, on this page\./);
      assert.equal(v.tab.getItem(BOOKS_LEAD_KEY), null);
    }
  }
  const off = await visit({ query: FROM_LINK, books: false, answers: [{ state: "booked", books: true }] });
  assert.ok(!off.text.includes(SHELF) && !off.text.includes(FIRST));
});

test("she books another call: the 4 books she had stay open, and no first book is promised", async () => {
  const booked = await visit({ query: FROM_LINK, books: true, answers: [{ state: "booked", books: true, booksAll: true }] });
  assert.equal(openButtons(booked), 4);
  assert.ok(!booked.text.includes("These 3 books open then"));
});

test("an expired fee still opens the books; the other screens never show them", async () => {
  assert.equal(openButtons(await visit({ query: FROM_LINK, books: true, answers: [{ state: "expired" }] })), 4);
  for (const state of ["checking", "not_paid", "no_quiz", "try_again"]) {
    const v = await visit({ query: FROM_LINK, books: true, answers: [{ state, askThyroid: false, books: true }] });
    assert.ok(!v.text.includes(SHELF), state);
  }
});

test("Open: her lead id is in the address only on her tap, and in no element of the page", async () => {
  const shelf = async (phone?: string) => {
    const v = await visit({ query: FROM_LINK, books: true, phone, answers: [{ state: "booked", books: true }] });
    const html = JSON.stringify(v.elements("BookShelf"), (k, value) => (k === "leadId" || typeof value === "function" ? undefined : value));
    assert.ok(html.length > 500 && !html.includes(LEAD), "her id is in an element");
    return v.tap("Open");
  };
  const address = `/api/books/little?leadId=${LEAD}`;
  const browser = await shelf();
  assert.deepEqual([browser.opened, browser.went], [[address], []], "a new tab");
  const android = await shelf("Mozilla/5.0 (Linux; Android 14) Instagram 350.0");
  assert.deepEqual(android.opened, []);
  assert.match(android.went[0], new RegExp(`^intent://example\\.test/api/books/little\\?leadId=${LEAD}#Intent;scheme=https;package=com\\.android\\.chrome;`));
  const iphone = await shelf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Instagram 350.0");
  assert.deepEqual([iphone.tried, iphone.went], [[address], [address]], "no new tab there: the same window");
});

// ── /payment-success, run ───────────────────────────────────────────────────

const RECEIVED = "Payment received. I will message you on WhatsApp.";

test("/payment-success: a call-fee order goes on to /session-booked without a check here", async () => {
  const v = await visit({ page: RETURN_PAGE, query: `order_id=${ORDER}` });
  assert.deepEqual(v.went, [`/session-booked?leadId=${LEAD}&order_id=${ORDER}`]);
  assert.deepEqual(v.asked, []);
  assert.ok(!v.text.includes(RECEIVED));
});

test("/payment-success: any other paid order is thanked for, and goes nowhere", async () => {
  const v = await visit({ page: RETURN_PAGE, query: `order_id=CFPay_test1&leadId=${LEAD}`, device: { leadId: LEAD }, answers: [{ paid: true, status: "PAID" }] });
  assert.deepEqual(v.asked, ["/api/verify-payment?orderId=CFPay_test1"]);
  await v.wait(10_000);
  assert.ok(v.text.includes(RECEIVED), v.text);
  assert.deepEqual(v.went, []);
  assert.deepEqual(v.ways, [], "no button or link away");
});

test("/payment-success: an order Cashfree says is unpaid is not thanked for", async () => {
  const v = await visit({ page: RETURN_PAGE, query: "order_id=CFPay_test1", answers: [{ paid: false, status: "ACTIVE" }] });
  await v.wait(10_000);
  assert.ok(!v.text.includes(RECEIVED));
  assert.match(v.text, /Payment not completed\./);
  assert.doesNotMatch(v.text, /spot|booking|slot/i);
  await v.tap("Try Payment Again →");
  assert.deepEqual([v.backs, v.went], [1, []]);
  // Opened on its own there is nothing behind it: his chat, not the calendar and not the quiz.
  const alone = await visit({ page: RETURN_PAGE, query: "order_id=CFPay_test1", answers: [{ paid: false, status: "ACTIVE" }], history: 1 });
  await alone.wait(10_000);
  await alone.tap("Try Payment Again →");
  assert.match(alone.went[0], /^https:\/\/wa\.me\/\d+$/);
});

// ── Words ───────────────────────────────────────────────────────────────────

test("no screen of either page says that the call costs nothing", async () => {
  const screens: string[] = [];
  const states: FeeState[] = [
    { state: "open", firstName: "Test" }, { state: "booked" }, PAY, { state: "pay", askThyroid: true, why: "call_time" }, { state: "pay", askThyroid: false, why: "late_cancel" },
    { state: "checking" }, { state: "not_paid", askThyroid: false }, { state: "expired" }, { state: "no_quiz" }, { state: "try_again" }, { state: "not_now", gate: "nurture_money" },
  ];
  for (const s of states) screens.push((await visit({ query: FROM_LINK, answers: [s] })).text);
  for (const notBooked of ["taken", "other"] as const) screens.push((await visit({ query: FROM_LINK, answers: [{ state: "open", paid: true, notBooked }] })).text);
  for (const times of [[], null]) screens.push((await visit({ query: FROM_LINK, times, answers: [{ state: "open", paid: true }] })).text);
  screens.push((await (await visit({ query: FROM_LINK, answers: [{ state: "checking" }] })).wait(CHECK_FOR_MS + CHECK_EVERY_MS)).text);
  for (const a of [{ paid: true }, { paid: false, status: "ACTIVE" }]) screens.push((await (await visit({ page: RETURN_PAGE, query: "order_id=x", answers: [a] })).wait(10_000)).text);
  for (const text of screens) {
    // "free for 15 minutes" is about the person at home.
    assert.doesNotMatch(text.replace("they are also free for 15 minutes", ""), /\bfree\b|nothing to pay|no card/i, text);
    assert.doesNotMatch(text, /₹(?!199\b)/, text);
  }
});
