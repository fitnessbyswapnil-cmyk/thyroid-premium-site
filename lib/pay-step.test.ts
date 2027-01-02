/**
 * The pay step (app/schedule/PayStep.tsx) and the booking card that holds it
 * (app/schedule/ScheduleClient.tsx).
 *
 * Both files are RUN here: TypeScript turns them into JavaScript, their hooks
 * come from the small runtime below, and their lib/ imports are the real files
 * (as in lib/decode-quiz-walk.test.ts). The browser, the server and Cashfree
 * are stand-ins that record what they were asked.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { WHATSAPP_BUSINESS_NUMBER } from "./business-whatsapp.ts";
import { chromeIntent } from "./in-app-browser.ts";
import { payLink, payLinkAsk } from "./pay-link.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
/** Code and copy only: comments may explain what is missing. */
const code = (src: string) =>
  src.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

type Obj = Record<string, unknown>;
type El = { type: unknown; props: Obj };

const LEAD = "dq_1766900000000_aaaaaa";
const ANDROID_IG = "Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36 Instagram 361.0.0.46.88 Android";
const IPHONE_IG = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/22B83 Instagram 361.0.0.35.82";
const CHROME = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36";
const PAY = `Book my call, ${CALL_FEE_TEXT}`;
const BOOK = `Pay ${CALL_FEE_TEXT} and book my time`;
const PAY_HERE = "Pay here";
const WHATSAPP_OUT = "Get my payment link on WhatsApp";
const COPY = "Copy link";
const NO_TIME_SUITS = `No time suits you? You get your ${CALL_FEE_TEXT} back.`;
const NO_REFUND = "No refund if you do not join. Coaching is separate.";
const TERMS = "By paying you accept the Terms and refund policy.";
const TRY_AGAIN = "Please try again in a minute";
const READY = { state: "ready", orderId: `fee_${LEAD}_1766900000000`, sessionId: "session_test" };

// ── The two files as modules node can load ──────────────────────────────────

const HOOKS = ["useCallback", "useEffect", "useRef", "useState", "useSyncExternalStore"];
const STUBS: Record<string, string> = {
  react: HOOKS.map((h) => `export const ${h} = (...x) => globalThis.__screen.${h}(...x);`).join("\n"),
  "@/app/lib/analytics": "export const pushDL = (e) => globalThis.__screen.did.push(`event ${e.event}`);",
  "@/app/lib/booking-signals": 'export const readBookingSignals = () => ({ fbc: "fb.1.1.click", fbp: "", visitor_id: "v_1", utm: { utm_source: "ig" } });',
  "@/app/components/tracking/UserIdentityTracker": "export const persistUserIdentity = (who) => { globalThis.__screen.did.push('identity'); globalThis.__screen.identities.push(who); };",
  "@/lib/tracking": 'export const getUtmParams = () => ({}); export const getFbclid = () => ""; export const getVisitorId = () => "";',
  "./PayStep": "export default function PayStep() {}",
};
let loads = 0;

/** A fresh copy each time, so one test's loaded Cashfree script is not there in the next. */
async function load(file: string): Promise<(p: Obj) => unknown> {
  const requireFromRoot = createRequire(join(root, "package.json"));
  const n = ++loads;
  const resolve = (spec: string): string => {
    if (spec in STUBS) return `data:text/javascript,${encodeURIComponent(STUBS[spec])}`;
    if (!spec.startsWith("@/")) return pathToFileURL(requireFromRoot.resolve(spec)).href;
    const path = join(root, `${spec.slice(2)}.ts`);
    assert.ok(existsSync(path), `${file} imports ${spec}, which this test cannot load`);
    return `${pathToFileURL(path).href}?n=${n}`;
  };
  const js = ts
    .transpileModule(read(file), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
    .outputText.replace(/(from\s+|import\s+)(["'])([^"'\n]+)\2;/g, (_, kw, q, spec) => `${kw}${q}${resolve(spec)}${q};`);
  return (await import(`data:text/javascript;base64,${Buffer.from(`${js}\n//${n}`).toString("base64")}`)).default;
}

// ── One screen ──────────────────────────────────────────────────────────────

type Answer = { status?: number; body?: unknown } | "offline";
type Phone = {
  ua?: string;
  /** What GET /api/free-times says. */
  times?: Answer;
  /** What POST /api/call-fee/order says, one a tap; the last one stays. */
  order?: Answer[];
  /** Whether cashfree.js loads, one a try; the last one stays. */
  sdk?: boolean[];
  /** What checkout() gives back. */
  checkout?: unknown;
  clipboard?: boolean;
  /** Holds /api/free-times open until this settles. */
  timesWait?: Promise<void>;
};

const memory = () => {
  const m = new Map<string, string>();
  return { map: m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

class Screen {
  /** Everything that left the page, in order. */
  did: string[] = [];
  posts: { url: string; body: Obj }[] = [];
  scripts: string[] = [];
  checkouts: unknown[] = [];
  opened: string[] = [];
  copied: string[] = [];
  states: Obj[] = [];
  identities: Obj[] = [];
  /** How often an element of the page was given the keyboard. */
  focused = 0;
  local = memory();
  session = memory();
  location = { origin: "https://www.swapnilumbarkarfitness.in", pathname: "/decode/quiz", href: "" };
  private listeners: Record<string, ((e: Obj) => void)[]> = {};
  private cells: unknown[] = []; private at = 0; private dirty = false;
  private due: { fn: () => unknown }[] = [];
  private tree: unknown = null;
  private component: (p: Obj) => unknown;
  private props: Obj;

  constructor(component: (p: Obj) => unknown, props: Obj, phone: Phone) {
    this.component = component; this.props = props;
    const g = globalThis as Obj;
    g.__screen = this;
    const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    const win: Obj = {
      location: this.location,
      addEventListener: (name: string, fn: (e: Obj) => void) => { (this.listeners[name] ??= []).push(fn); },
      removeEventListener() {},
    };
    set("window", win); set("location", this.location);
    set("localStorage", this.local); set("sessionStorage", this.session);
    win.localStorage = this.local; win.sessionStorage = this.session;
    set("navigator", { userAgent: phone.ua ?? CHROME, clipboard: phone.clipboard === false ? undefined : { writeText: async (t: string) => { this.copied.push(t); } } });
    const order = [...(phone.order ?? [{ body: READY }])];
    const sdk = [...(phone.sdk ?? [true])];
    set("document", {
      createElement: (tag: string) => {
        const el: Obj = { tag, remove() {} };
        // The second link openOnTap() makes, which is never added to the page.
        if (tag === "a") el.click = () => { this.opened.push(String(el.href)); };
        return el;
      },
      head: {
        appendChild: (el: Obj) => {
          this.scripts.push(String(el.src));
          const ok = sdk.length > 1 ? sdk.shift() : sdk[0];
          setImmediate(() => {
            if (!ok) return (el.onerror as () => void)();
            win.Cashfree = (o: Obj) => ({ checkout: async (c: Obj) => { this.checkouts.push({ ...o, ...c }); return phone.checkout; } });
            (el.onload as () => void)();
          });
        },
      },
    });
    const reply = (a: Answer) => {
      if (a === "offline") throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200 });
    };
    set("fetch", async (url: string, init?: { method?: string; body?: string }) => {
      this.did.push(`${init?.method ?? "GET"} ${url}`);
      if (init?.body) this.posts.push({ url, body: JSON.parse(init.body) as Obj });
      if (url === "/api/free-times") {
        await phone.timesWait;
        return reply(phone.times ?? { body: { times: ["2026-12-30T05:30:00.000Z"] } });
      }
      if (url === "/api/call-fee/order") return reply((order.length > 1 ? order.shift() : order[0])!);
      return reply({ body: { ok: true } });
    });
    this.render();
  }

  // Hooks: cells by call order, like React's.
  private cell<T>(make: () => T): [number, T] {
    const k = this.at++;
    if (!(k in this.cells)) this.cells[k] = make();
    return [k, this.cells[k] as T];
  }
  useState(init: unknown) {
    const [k, v] = this.cell(() => (typeof init === "function" ? init() : init));
    return [v, (next: unknown) => {
      const now = typeof next === "function" ? next(this.cells[k]) : next;
      if (Object.is(now, this.cells[k])) return;
      this.cells[k] = now; this.dirty = true;
    }];
  }
  useCallback(fn: unknown, deps: unknown[]) {
    const [k, was] = this.cell(() => ({ fn, deps }));
    if (!was.deps.every((d, n) => Object.is(d, deps[n]))) this.cells[k] = { fn, deps };
    return (this.cells[k] as { fn: unknown }).fn;
  }
  useRef(v: unknown) { return this.cell(() => ({ current: v }))[1]; }
  useEffect(fn: () => unknown, deps?: unknown[]) {
    const [k, was] = this.cell<{ deps?: unknown[] }>(() => ({}));
    if (was.deps && deps && was.deps.length === deps.length && was.deps.every((d, n) => Object.is(d, deps[n]))) return;
    this.cells[k] = { deps }; this.due.push({ fn });
  }
  useSyncExternalStore(_: unknown, get: () => unknown) { return get(); }

  render() {
    let rounds = 0;
    do {
      assert.ok(++rounds < 50, "the screen never settles");
      this.dirty = false; this.at = 0;
      this.tree = this.component(this.props);
      for (const el of this.all()) if (el.props.ref) (el.props.ref as { current: unknown }).current = { focus: () => { this.focused++; } };
      for (const e of this.due.splice(0)) e.fn();
    } while (this.dirty);
  }
  /** Taken off the page and drawn again: its state is gone, the page's own is not. */
  remount() { this.cells = []; this.render(); }
  async settle() {
    for (let n = 0; n < 12; n++) await new Promise((r) => setImmediate(r));
    this.render();
  }

  /** The parent draws the card again with other props. */
  give(props: Obj) { this.props = { ...this.props, ...props }; this.render(); }

  // Reading the screen.
  all(): El[] { return this.under(this.tree); }
  private under(at: unknown): El[] {
    if (Array.isArray(at)) return at.flatMap((x) => this.under(x));
    if (!at || typeof at !== "object" || !("props" in at)) return [];
    return [at as El, ...this.under((at as El).props.children)];
  }
  /** Everything drawn inside one element. */
  inside(el: El): El[] { return this.under(el.props.children); }
  /** The words of one element, or of the whole screen. */
  text(el?: El): string { return this.words(el ?? this.tree); }
  private words(at: unknown): string {
    if (Array.isArray(at)) return at.map((x) => this.words(x)).join("");
    if (typeof at === "string" || typeof at === "number") return String(at);
    return at && typeof at === "object" && "props" in at ? this.words((at as El).props.children) : "";
  }
  /** Every button and every link that looks like one, top to bottom. */
  get buttons(): string[] { return this.buttonsOf(this.all()); }
  buttonsOf(els: El[]): string[] {
    return els.filter((el) => el.type === "button" || (el.type === "a" && el.props.onClick)).map((el) => this.text(el));
  }
  find(ok: (el: El) => boolean, what: string): El {
    const el = this.all().find(ok);
    assert.ok(el, `not on the screen: ${what}. It says: ${this.text()}`);
    return el;
  }
  button(words: string): El { return this.find((el) => (el.type === "button" || el.type === "a") && this.text(el) === words, `"${words}"`); }
  id(id: string): El { return this.find((el) => el.props.id === id, `#${id}`); }

  // Her hands.
  /** Returns whether the page's own link was stopped. */
  press(words: string): boolean {
    let stopped = false;
    (this.button(words).props.onClick as (e: Obj) => void)({ preventDefault() { stopped = true; } });
    this.render();
    return stopped;
  }
  async tap(words: string) { const stopped = this.press(words); await this.settle(); return stopped; }
  /** The browser shows the page again as she left it, when she comes Back to it. */
  comeBack() { for (const fn of this.listeners.pageshow ?? []) fn({ persisted: true }); this.render(); }
  get orders() { return this.posts.filter((p) => p.url === "/api/call-fee/order"); }
}

async function payStep(phone: Phone = {}, props: Obj = {}): Promise<Screen> {
  const component = await load("app/schedule/PayStep.tsx");
  const states: Obj[] = [];
  const screen = new Screen(component, { leadId: LEAD, onState: (s: Obj) => states.push(s), ...props }, phone);
  screen.states = states;
  await screen.settle();
  return screen;
}

// ── The words and the button ────────────────────────────────────────────────

/** Every line under a button, top to bottom. */
const under = (v: Screen, button: string) => {
  const all = v.all();
  return all.slice(all.indexOf(v.button(button)) + 1).filter((el) => el.type === "p").map((el) => v.text(el));
};

const styleOf = (v: Screen, button: string) => v.button(button).props.style as Obj;
/** The button in the colour of the main one. */
const mains = (v: Screen) =>
  v.all().filter((el) => String((el.props.style as Obj | undefined)?.background).startsWith("var(--pay-bg")).map((el) => v.text(el));

/**
 * What she reads, by where the page is open: the main button, the line under
 * it, and what "Other ways to pay" holds.
 */
const PLACES = [
  { name: "a normal browser", ua: CHROME, main: (pay: string) => pay, why: [], more: null },
  { name: "Instagram on Android", ua: ANDROID_IG, main: (pay: string) => pay, why: ["Opens in Chrome, so GPay and PhonePe work."], more: [WHATSAPP_OUT, PAY_HERE] },
  { name: "Instagram on iPhone", ua: IPHONE_IG, main: () => WHATSAPP_OUT, why: ["GPay and PhonePe may not open inside this app."], more: [COPY, PAY_HERE] },
] as const;

test("the buttons and the lines, word for word, in every browser, with and without a picked time", async () => {
  for (const { name, ua, main, why, more } of PLACES) for (const timePicked of [false, true]) {
    const at = `${name}, time picked: ${timePicked}`;
    const v = await payStep({ ua }, { timePicked });
    const first = main(timePicked ? BOOK : PAY);
    assert.deepEqual(v.buttons, [first, ...(more ?? [])], at);
    assert.deepEqual(mains(v), [first], `one main button: ${at}`);
    assert.deepEqual(under(v, first), [...why, ...(timePicked ? [] : [NO_TIME_SUITS]), NO_REFUND, TERMS], at);
    for (const [words, href] of [["Terms", "/terms-of-service"], ["refund policy", "/refund-policy"]]) {
      const a = v.button(words).props;
      assert.equal(a.href, href);
      // globals.css resets every link, so its colour and underline have to be inline.
      assert.ok((a.style as Obj).color && (a.style as Obj).textDecoration === "underline", words);
    }
    assert.doesNotMatch(v.text(), /\bfree\b|UPI ID|[!\u2013\u2014\u2018\u2019\u201c\u201d]/i, at);
  }
});

test("Other ways to pay: closed, after the three lines, and only inside an app", async () => {
  for (const { name, ua, more } of PLACES) {
    const v = await payStep({ ua });
    const all = v.all();
    const boxes = all.filter((el) => el.type === "details");
    assert.equal(boxes.length, more ? 1 : 0, name);
    if (!more) continue;
    const [box] = boxes;
    assert.equal(box.props.className, "pay-more");
    assert.ok(!box.props.open, `closed: ${name}`);
    assert.ok(all.indexOf(box) > all.findIndex((el) => el.type === "p" && v.text(el) === TERMS), "after the Terms line");
    assert.equal(v.text(v.inside(box).find((el) => el.type === "summary")), "Other ways to pay");
    assert.deepEqual(v.buttonsOf(v.inside(box)), more, name);
  }
});

test("the main button is 58px high and 19px bold, the lines are 13px; the offer paints them yellow and grey", async () => {
  for (const { ua, main } of PLACES) {
    const v = await payStep({ ua });
    const { minHeight, fontSize, fontWeight, background, color } = styleOf(v, main(PAY));
    assert.deepEqual([minHeight, fontSize, fontWeight], [58, 19, 700]);
    assert.match(`${background} ${color}`, /^var\(--pay-bg, [^)]+\) var\(--pay-on, [^)]+\)$/);
    for (const words of [NO_TIME_SUITS, NO_REFUND, TERMS]) {
      const line = v.find((el) => el.type === "p" && v.text(el) === words, words).props.style as Obj;
      assert.deepEqual([line.fontSize, line.lineHeight], [13, 1.5], words);
      assert.match(String(line.color), /^var\(--pay-soft, /, words);
    }
  }
  const css = read("app/decode/premium/call-offer.css");
  for (const [name, value] of [["--pay-bg", "#ffd75e"], ["--pay-on", "#0b0b0c"], ["--pay-soft", "#b5aea1"]]) {
    assert.equal(css.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1], value, name);
  }
});

test("the fee comes back when no time suits her: said right after the button and its note, and not once a time is picked", async () => {
  const v = await payStep({ order: ["offline"] });
  await v.tap(PAY);
  const [note, ...rest] = under(v, PAY);
  assert.ok(note.includes(TRY_AGAIN), note);
  assert.deepEqual(rest, [NO_TIME_SUITS, NO_REFUND, TERMS]);
  // A payment that fails inside an app says so where she sees it, not in the closed part.
  for (const ua of [ANDROID_IG, IPHONE_IG]) {
    const app = await payStep({ ua, order: ["offline"] });
    await app.tap(PAY_HERE);
    const said = app.find((el) => el.props.role === "status", "the note");
    assert.ok(app.text(said).includes(TRY_AGAIN));
    assert.ok(!app.inside(app.find((el) => el.type === "details", "the other ways")).includes(said));
  }

  const picked = await payStep({}, { timePicked: true });
  assert.doesNotMatch(picked.text(), /No time suits you/);
});

test("every amount on the pay step is CALL_FEE_TEXT", async () => {
  // In the main button, unless that one is WhatsApp, and in the line about no time.
  for (const [ua, times] of [[CHROME, 2], [ANDROID_IG, 2], [IPHONE_IG, 1]] as const) for (const timePicked of [false, true]) {
    const amounts = (await payStep({ ua }, { timePicked })).text().match(/₹[\d,]+/g) ?? [];
    assert.deepEqual(amounts, Array(times - (timePicked ? 1 : 0)).fill(CALL_FEE_TEXT));
  }
});

test("a tap makes one order and opens Cashfree in the same window", async () => {
  const v = await payStep();
  assert.deepEqual(v.scripts, [], "Cashfree is not loaded before she taps");
  await v.tap(PAY);
  assert.deepEqual(v.orders.map((p) => p.body), [
    { leadId: LEAD, termsAccepted: true, pageUrl: "https://www.swapnilumbarkarfitness.in/decode/quiz" },
  ]);
  assert.deepEqual(v.scripts, ["https://sdk.cashfree.com/js/v3/cashfree.js"]);
  assert.deepEqual(v.checkouts, [{ mode: "production", paymentSessionId: "session_test", redirectTarget: "_self" }]);
  assert.deepEqual(v.states, []);
});

test("the browser neither sends nor holds an amount of its own", () => {
  for (const f of ["app/schedule/PayStep.tsx", "lib/pay-step.ts", "app/schedule/ScheduleClient.tsx"]) {
    assert.doesNotMatch(code(read(f)), /\b199\b|₹|amount:/, f);
  }
});

test("a double tap makes one request, and the button and the page around it say it is busy", async () => {
  const said: boolean[] = [];
  const v = await payStep({}, { onBusy: (b: boolean) => { said.push(b); } });
  v.press(PAY);
  const busy = v.find((el) => el.type === "button" && el.props["aria-busy"] === true, "a busy button");
  assert.notEqual(v.text(busy), PAY);
  (busy.props.onClick as (e: Obj) => void)({ preventDefault() {} });
  await v.settle();
  assert.equal(v.orders.length, 1);
  assert.equal(v.checkouts.length, 1);
  assert.deepEqual(said, [false, true], "busy until the payment page is there");
  v.comeBack();
  await v.settle();
  assert.equal(said.at(-1), false, "and not after Back");
});

test("Back from Cashfree: the button works again, in every browser", async () => {
  for (const [ua, pay] of [[CHROME, PAY], [ANDROID_IG, PAY_HERE], [IPHONE_IG, PAY_HERE]]) {
    const v = await payStep({ ua });
    const all = v.buttons;
    await v.tap(pay);
    assert.ok(!v.buttons.includes(pay), "busy while the payment page opens");
    v.comeBack();
    assert.deepEqual(v.buttons, all);
    await v.tap(pay);
    assert.equal(v.orders.length, 2);
    assert.equal(v.checkouts.length, 2);
    assert.equal(v.scripts.length, 1, "Cashfree is loaded once");
  }
});

test("beforePay runs first, and false stops the tap", async () => {
  for (const [answer, orders] of [[false, 0], [Promise.resolve(false), 0], [true, 1], [Promise.resolve(true), 1]] as const) {
    let asked = 0;
    const v = await payStep({}, { beforePay: () => { asked++; assert.equal(v.orders.length, 0); return answer; } });
    await v.tap(PAY);
    assert.deepEqual([asked, v.orders.length], [1, orders]);
    if (!orders) assert.deepEqual(v.buttons, [PAY], "and she can tap again");
  }
});

test("every answer that is not an order goes to onState as it came, and nothing is opened", async () => {
  for (const state of [
    { state: "open", firstName: "Test" }, { state: "booked" }, { state: "checking" }, { state: "not_paid", askThyroid: false },
    { state: "not_now", gate: "nurture_money" }, { state: "expired" }, { state: "no_quiz" }, { state: "try_again" },
  ]) {
    const v = await payStep({ order: [{ body: state }] });
    await v.tap(PAY);
    assert.deepEqual(v.states, [state]);
    assert.deepEqual([v.scripts, v.checkouts], [[], []]);
    assert.deepEqual(v.buttons, [PAY]);
  }
});

test("a request that fails or a Cashfree that does not open says so, and the next tap works", async () => {
  const cases: Phone[] = [
    { order: ["offline", { body: READY }] },
    { order: [{ status: 500 }, { body: READY }] },
    { order: [{ body: {} }, { body: READY }] },
    { sdk: [false, true] },
  ];
  for (const phone of cases) {
    const v = await payStep(phone);
    assert.ok(!v.text().includes(TRY_AGAIN));
    await v.tap(PAY);
    assert.ok(v.text().includes(TRY_AGAIN), JSON.stringify(phone));
    assert.deepEqual([v.states, v.checkouts], [[], []]);
    await v.tap(PAY);
    assert.equal(v.checkouts.length, 1, JSON.stringify(phone));
    assert.ok(!v.text().includes(TRY_AGAIN), "the line is gone");
  }
  const refused = await payStep({ checkout: { error: { message: "x" } } });
  await refused.tap(PAY);
  assert.ok(refused.text().includes(TRY_AGAIN));
  assert.deepEqual(refused.buttons, [PAY]);
});

test("her time was just taken: the button is free again, and the parent or one line says so", async () => {
  let told = 0;
  const v = await payStep({ order: [{ body: { state: "time_taken" } }, { body: READY }] }, { timePicked: true, onTimeTaken: () => { told++; } });
  await v.tap(BOOK);
  assert.deepEqual([told, v.states, v.scripts, v.checkouts], [1, [], [], []]);
  assert.deepEqual(v.buttons, [BOOK]);
  assert.doesNotMatch(v.text(), /taken|try again/i, "no line of its own");
  await v.tap(BOOK);
  assert.deepEqual([told, v.checkouts.length], [1, 1]);

  const alone = await payStep({ order: [{ body: { state: "time_taken" } }] }, { timePicked: true });
  await alone.tap(BOOK);
  assert.ok(alone.text().includes("That time was just taken."));
  assert.deepEqual([alone.states, alone.checkouts, alone.buttons], [[], [], [BOOK]]);
});

// ── No open time ────────────────────────────────────────────────────────────

test("no open time: no pay button and no way out; a calendar that could not be read keeps the button", async () => {
  for (const ua of [CHROME, ANDROID_IG, IPHONE_IG]) {
    const none = await payStep({ ua, times: { body: { times: [] } } }, { askThyroid: true });
    assert.deepEqual(none.buttons, []);
    assert.equal(none.text(), "New times open soon");
  }
  for (const times of [{ body: { times: [], failed: true } }, { status: 500 }, { body: {} }, "offline"] as Answer[]) {
    const v = await payStep({ times });
    assert.deepEqual(v.buttons, [PAY], JSON.stringify(times));
    assert.equal(v.did.filter((d) => d === "GET /api/free-times").length, 1, "read once");
  }
});

test("a tap before the calendar has answered waits for it: no order when no time is open", async () => {
  let answer = () => {};
  const v = await payStep({ times: { body: { times: [] } }, timesWait: new Promise<void>((r) => { answer = r; }) });
  await v.tap(PAY);
  assert.equal(v.orders.length, 0);
  answer();
  await v.settle();
  assert.equal(v.orders.length, 0);
  assert.equal(v.text(), "New times open soon");
});

// ── The thyroid line ────────────────────────────────────────────────────────

const THYROID = "This coaching is for women with a thyroid problem. You said no doctor has told you that.";

test("the thyroid line comes before the pay button: Continue shows it, Not for me never does", async () => {
  const goes = await payStep({}, { askThyroid: true });
  assert.ok(goes.text().startsWith(THYROID));
  assert.deepEqual(goes.buttons, ["Continue", "Not for me"]);
  assert.doesNotMatch(goes.text(), /\bpay\b|Book my call|₹/i);
  // call-offer.css finds the question by this mark and lets the part stand in its own place.
  const marks = (v: Screen) => v.all().filter((el) => "data-ask" in el.props).map((el) => v.text(el));
  assert.deepEqual(marks(goes), [THYROID]);
  assert.match(read("app/decode/premium/call-offer.css"), /\.co-form:has\([^{]*\[data-ask\][^{]*\{\s*position: static;/);
  await goes.tap("Continue");
  assert.deepEqual(goes.buttons, [PAY]);
  assert.deepEqual(marks(goes), []);

  const stops = await payStep({}, { askThyroid: true });
  await stops.tap("Not for me");
  assert.deepEqual(stops.buttons, []);
  assert.ok(stops.text().length > 0 && !stops.text().includes(THYROID));
  assert.deepEqual(marks(stops), []);
  for (const v of [goes, stops]) {
    assert.deepEqual(v.did, ["GET /api/free-times"], "neither tap is sent anywhere");
    assert.deepEqual([v.local.map.size, v.session.map.size], [0, 0], "or kept");
  }
});

// ── Inside Instagram and Facebook ───────────────────────────────────────────

/** Every way out of the app's own browser. */
const WAYS_OUT = [[ANDROID_IG, [PAY, WHATSAPP_OUT]], [IPHONE_IG, [WHATSAPP_OUT, COPY]]] as const;
/** How often she was sent out of this browser, or given her link for it. */
const left = (v: Screen) => v.opened.length + v.copied.length + (v.location.href ? 1 : 0);

test("inside Instagram the main button goes out of the app; Pay here is last, quieter, and makes one order", async () => {
  const look = (v: Screen, words: string) => { const o = styleOf(v, words); return `${o.background} ${o.color} ${o.minHeight}`; };
  const main = look(await payStep(), PAY);
  for (const [ua, [first]] of WAYS_OUT) {
    const v = await payStep({ ua });
    assert.equal(v.buttons[0], first);
    assert.equal(v.buttons.at(-1), PAY_HERE);
    assert.equal(look(v, first), main);
    for (const other of v.buttons.slice(1)) assert.notEqual(look(v, other), main, other);
    const pay = v.button(PAY_HERE).props.onClick as () => void;
    pay(); pay();
    await v.settle();
    assert.deepEqual(v.orders.map((p) => p.body), [
      { leadId: LEAD, termsAccepted: true, pageUrl: "https://www.swapnilumbarkarfitness.in/decode/quiz" },
    ]);
    assert.equal(v.checkouts.length, 1, "it still pays");
    assert.equal(left(v), 0, "and stays in this browser");
  }
});

test("Android: the main button opens her own payment link in Chrome and makes no order, also with a picked time", async () => {
  for (const timePicked of [false, true]) {
    const v = await payStep({ ua: ANDROID_IG }, { timePicked });
    await v.tap(timePicked ? BOOK : PAY);
    assert.equal(v.location.href, chromeIntent(payLink(LEAD)));
    assert.equal(v.orders.length, 0);
    assert.equal(v.buttons[0], timePicked ? BOOK : PAY, "and is ready for another tap");
  }
});

test("WhatsApp opens our chat with the ready sentence, which no element of the page holds", async () => {
  for (const ua of [ANDROID_IG, IPHONE_IG]) {
    const v = await payStep({ ua });
    const link = v.button(WHATSAPP_OUT);
    assert.equal(link.props.href, `https://wa.me/${WHATSAPP_BUSINESS_NUMBER}`);
    assert.equal(await v.tap(WHATSAPP_OUT), true, "the page's own link is stopped");
    assert.deepEqual(v.opened, [`https://wa.me/${WHATSAPP_BUSINESS_NUMBER}?text=${encodeURIComponent(payLinkAsk(LEAD))}`]);
    for (const el of v.all()) if (typeof el.props.href === "string") assert.ok(!el.props.href.includes(LEAD), "her lead id is in no link of the page");
  }
});

test("iPhone: Copy link copies her payment link and says so, also when it cannot", async () => {
  const v = await payStep({ ua: IPHONE_IG });
  assert.doesNotMatch(v.text(), /copied/i);
  await v.tap(COPY);
  assert.deepEqual(v.copied, [payLink(LEAD)]);
  assert.match(v.text(), /Link copied/);
  const old = await payStep({ ua: IPHONE_IG, clipboard: false });
  await old.tap(COPY);
  assert.match(old.text(), /did not work/);
});

test("her details are saved before a way out too, and a refused form stops it", async () => {
  for (const [ua, outs] of WAYS_OUT) {
    for (const words of outs) for (const later of [false, true]) for (const ok of [false, true]) {
      let asked = 0;
      const v = await payStep({ ua }, { beforePay: () => { asked++; return later ? Promise.resolve(ok) : ok; } });
      const stopped = await v.tap(words);
      assert.equal(asked, 1);
      assert.equal(left(v), ok ? 1 : 0, `${words}, saved: ${ok}`);
      if (words === WHATSAPP_OUT) assert.equal(stopped, true);
    }
  }
});

// ── The booking card around it ──────────────────────────────────────────────

const KEY = "thyroid_native_booking";
const SLOT = "2026-12-30T05:30:00.000Z";
const LATER = "2026-12-31T13:30:00.000Z";
const EMAIL = "test@example.test";

async function card(props: Obj = {}, phone: Phone = {}): Promise<Screen & { step(): Obj }> {
  const component = await load("app/schedule/ScheduleClient.tsx");
  const screen = new Screen(component, {
    wrapper: "div", eyebrow: "", existingLeadId: LEAD, presetThyroid: "Yes, hypothyroid and on medication",
    initial: { name: "Test Woman", phone: "9000000001" }, ...props,
  }, phone);
  return Object.assign(screen, {
    /** What the card hands to the pay step. */
    step: () => screen.find((el) => typeof el.type === "function" && el.type.name === "PayStep", "the pay step").props,
  });
}
const before = (v: { step(): Obj; render(): void }) => { const ok = (v.step().beforePay as () => unknown)(); v.render(); return ok; };
const answer = (v: { step(): Obj; render(): void }, s: Obj) => { (v.step().onState as (s: Obj) => void)(s); v.render(); };

test("without a time the card asks for nothing: no field and no tick box, only the pay step with her lead id", async () => {
  for (const props of [{}, { bare: true }, { initial: { name: "Test" } }, { initial: undefined }, { presetThyroid: undefined }]) {
    const v = await card(props);
    const fields = v.all().filter((el) => ["input", "select", "textarea"].includes(String(el.type)));
    assert.deepEqual(fields, [], JSON.stringify(props));
    assert.deepEqual(v.buttons, [], "no Change, and no button before the pay step's own");
    assert.doesNotMatch(v.text(), /Test|90000|email|WhatsApp number/i);
    assert.equal(v.step().leadId, LEAD);
    assert.deepEqual(v.did, [], "nothing is sent before she taps");
    assert.equal(v.local.map.size, 0);
    assert.equal(before(v), true, "nothing missing stops the tap");
  }
});

test("before she pays the card saves what it always saved, in the same order, and opens nothing", async () => {
  const v = await card();
  assert.equal(before(v), true);
  assert.deepEqual(v.did, ["identity", "event schedule_lead_captured", "event schedule_free_booking_started"]);
  assert.deepEqual(v.posts, []);
  const kept = JSON.parse(v.local.map.get(KEY)!) as Obj;
  assert.deepEqual(kept.step1, { name: "Test Woman", phone: "9000000001", email: "" });
  assert.equal(kept.leadId, LEAD);
  assert.ok(!("recordingOk" in kept), "she was not asked, so no answer is kept");
  assert.equal(v.session.map.get("booking_lead_id"), LEAD);
  assert.equal(v.location.href, "", "the calendar opens only on the server's answer");
});

test("with no name known the card keeps none, so the calendar page takes it from the server", async () => {
  const v = await card({ initial: undefined });
  v.local.map.set(KEY, JSON.stringify({ step1: { name: "Older", phone: "", email: "" } }));
  assert.equal(before(v), true);
  const kept = JSON.parse(v.local.map.get(KEY)!) as Obj;
  assert.ok(!("step1" in kept));
  assert.equal(kept.leadId, LEAD);
});

test("on her link the card keeps her first name alone; a number that is not a mobile is not kept", async () => {
  for (const initial of [{ name: " Test " }, { name: "Test", phone: "12345" }]) {
    const v = await card({ initial });
    assert.equal(before(v), true);
    assert.deepEqual((JSON.parse(v.local.map.get(KEY)!) as Obj).step1, { name: "Test", phone: "", email: "" });
  }
});

test("no time goes with the order; an older picked time, order id and amount are dropped", async () => {
  const v = await card();
  v.local.setItem(KEY, JSON.stringify({ slot: SLOT, orderId: "old", amount: 1, other: "stays" }));
  before(v);
  const kept = JSON.parse(v.local.map.get(KEY)!) as Obj;
  assert.deepEqual(["slot", "orderId", "amount"].filter((k) => k in kept), []);
  assert.equal(kept.other, "stays");
  assert.equal(v.step().chosen, undefined);
  // Out of this browser to pay: the server forgets her older time too.
  (v.step().beforeLeave as () => void)();
  assert.deepEqual(v.posts.at(-1), { url: "/api/call-fee/pick", body: { leadId: LEAD, slot: "" } });
});

// ── With the time she picked ────────────────────────────────────────────────

test("with a time the card asks for her email and nothing else, masked; what she types goes to the parent", async () => {
  for (const initial of [{ name: "Test Woman", phone: "9000000001" }, { name: "Test" }, undefined]) for (const bare of [true, false]) {
    const typed: string[] = [];
    const v = await card({ slot: SLOT, bare, initial, email: "a", onEmail: (x: string) => { typed.push(x); } });
    const fields = v.all().filter((el) => ["input", "select", "textarea"].includes(String(el.type)));
    assert.deepEqual(fields.map((el) => el.props.id), ["sch-email"]);
    const { type, autoComplete, value } = fields[0].props;
    assert.deepEqual([type, autoComplete, value], ["email", "email", "a"]);
    assert.equal(v.text(v.find((el) => el.props.htmlFor === "sch-email", "its label")), "Your email, for the calendar invite");
    const masked = v.find((el) => el.props["data-clarity-mask"] === "true", "a masked part");
    assert.ok(JSON.stringify(masked.props.children).includes('"sch-email"'), "the field is inside it");
    (fields[0].props.onChange as (e: Obj) => void)({ target: { value: "ab" } });
    assert.deepEqual(typed, ["ab"]);
    assert.doesNotMatch(v.text(), /Test|90000/);
  }
  const wrong = await card({ slot: "Tuesday" });
  assert.ok(!wrong.all().some((el) => el.type === "input"), "text that is no time counts as none");
  assert.equal(wrong.step().chosen, undefined);
});

test("a missing or wrong email stops the tap: said under the field, which gets the keyboard, and nothing is saved or sent", async () => {
  for (const email of [undefined, "", "  ", "test", "test@example", "te st@example.test"]) {
    const v = await card({ slot: SLOT, email });
    assert.equal(v.id("sch-email").props["aria-invalid"], false);
    const focused = v.focused;
    assert.equal(before(v), false, String(email));
    assert.equal(v.focused, focused + 1);
    assert.equal(v.id("sch-email").props["aria-invalid"], true);
    assert.equal(v.text(v.id(String(v.id("sch-email").props["aria-describedby"]))), "Please enter a valid email");
    assert.deepEqual([v.did, v.local.map.size, v.session.map.size], [[], 0, 0]);
    v.give({ email: EMAIL });
    assert.equal(before(v), true);
    assert.doesNotMatch(v.text(), /valid email/);
  }
});

test("her time and email go with the order, to the server when she leaves, and to this device; into no event", async () => {
  const v = await card({ slot: SLOT, email: ` ${EMAIL.toUpperCase()} ` });
  assert.equal(before(v), true);
  const pick = {
    leadId: LEAD, slot: SLOT, name: "Test Woman", email: EMAIL, phone: "9000000001",
    signals: { fbc: "fb.1.1.click", fbp: "", visitor_id: "v_1", utm_source: "ig" },
  };
  assert.deepEqual((v.step().chosen as () => Obj)(), { pick });
  assert.deepEqual(v.posts, [], "nothing is posted while she stays here");
  (v.step().beforeLeave as () => void)();
  assert.deepEqual(v.posts, [{ url: "/api/call-fee/pick", body: pick }]);
  const kept = JSON.parse(v.local.map.get(KEY)!) as Obj;
  assert.deepEqual([kept.leadId, kept.slot, kept.step1], [LEAD, SLOT, { name: "Test Woman", phone: "9000000001", email: EMAIL }]);
  assert.deepEqual(v.did.slice(0, 3), ["identity", "event schedule_lead_captured", "event schedule_free_booking_started"]);
  assert.deepEqual(v.identities, [{ first_name: "Test", phone: "9000000001" }], "no email");
});

test("a changed time or email is kept and sent; the two events are not pushed again, not even by a new card", async () => {
  const v = await card({ slot: SLOT, email: EMAIL });
  before(v);
  const once = [...v.did];
  for (const [slot, email] of [[LATER, EMAIL], [LATER, "other@example.test"]]) {
    v.give({ slot, email });
    assert.equal(before(v), true);
    const kept = JSON.parse(v.local.map.get(KEY)!) as { slot: string; step1: Obj };
    assert.deepEqual([kept.slot, kept.step1.email], [slot, email]);
    const { pick } = (v.step().chosen as () => { pick: Obj })();
    assert.deepEqual([pick.slot, pick.email], [slot, email]);
  }
  // She went back to the times, so the card was taken away and drawn anew.
  v.remount();
  assert.equal(before(v), true);
  assert.deepEqual(v.did, once);
});

test("no name on this page: her email is kept, never beside an empty name, and a name kept for her stays", async () => {
  const keep = async (older?: Obj) => {
    const v = await card({ initial: undefined, slot: SLOT, email: EMAIL });
    if (older) v.local.setItem(KEY, JSON.stringify(older));
    assert.equal(before(v), true);
    assert.equal(((v.step().chosen as () => { pick: Obj })()).pick.name, "", "the server takes it from her row");
    return (JSON.parse(v.local.map.get(KEY)!) as Obj).step1;
  };
  assert.deepEqual(await keep(), { email: EMAIL });
  const step1 = { name: "Test", phone: "9000000001", email: "" };
  assert.deepEqual(await keep({ leadId: LEAD, step1 }), { ...step1, email: EMAIL });
  assert.deepEqual(await keep({ leadId: "dq_1766900000000_bbbbbb", step1 }), { email: EMAIL }, "another lead's name is not hers");
});

test("the pick that did not reach the server is sent again, twice at most, as it was", async () => {
  const v = await card({ slot: SLOT, email: EMAIL });
  before(v);
  const real = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout };
  const sent: unknown[] = [];
  const waits: number[] = [];
  try {
    globalThis.fetch = (async (_: string, init: { body: string }) => { sent.push(JSON.parse(init.body)); return new Response("", { status: 503 }); }) as unknown as typeof fetch;
    globalThis.setTimeout = ((fn: () => void, ms: number) => { waits.push(ms); fn(); }) as unknown as typeof setTimeout;
    (v.step().beforeLeave as () => void)();
    for (let n = 0; n < 12; n++) await new Promise((r) => setImmediate(r));
  } finally {
    Object.assign(globalThis, real);
  }
  assert.equal(sent.length, 3);
  assert.deepEqual(waits, [1500, 1500]);
  for (const body of sent) assert.deepEqual(body, sent[0]);
});

test("no pay button left: her email is not asked any more, and the parent hears of a taken time", async () => {
  const told: string[] = [];
  const onTimeTaken = () => {};
  const v = await card({ slot: SLOT, onTimeTaken, onNoPay: (why: string) => { told.push(why); } });
  assert.equal(v.step().onTimeTaken, onTimeTaken);
  (v.step().onNoPay as (why: string) => void)("not_for_me");
  v.render();
  assert.ok(!v.all().some((el) => el.type === "input"));
  v.step();
  assert.deepEqual(told, ["not_for_me"]);
});

test("the order request holds the time on her screen, asked for after her details are saved", async () => {
  const did: string[] = [];
  const v = await payStep({}, { beforePay: () => { did.push("saved"); return true; }, chosen: () => { did.push("chosen"); return { slot: SLOT }; } });
  await v.tap(PAY);
  assert.deepEqual(did, ["saved", "chosen"]);
  assert.equal(v.orders[0].body.slot, SLOT);
  const none = await payStep();
  await none.tap(PAY);
  assert.deepEqual(Object.keys(none.orders[0].body).sort(), ["leadId", "pageUrl", "termsAccepted"]);
});

test("what the other browser must know is kept before she leaves, by every way out, and not when the form is refused", async () => {
  for (const [ua, outs] of WAYS_OUT) for (const words of outs) for (const ok of [true, false]) {
    const did: string[] = [];
    const v: Screen = await payStep({ ua }, {
      beforePay: () => { did.push("saved"); return ok; },
      beforeLeave: () => { did.push("kept"); assert.equal(left(v), 0, "before she goes"); },
    });
    await v.tap(words);
    assert.deepEqual(did, ok ? ["saved", "kept"] : ["saved"], words);
  }
  // Paying here is no way out: her time goes with the order.
  for (const [ua, pay] of [[CHROME, PAY], [ANDROID_IG, PAY_HERE], [IPHONE_IG, PAY_HERE]]) {
    const did: string[] = [];
    const v = await payStep({ ua }, { beforePay: () => { did.push("saved"); return true; }, beforeLeave: () => { did.push("kept"); } });
    await v.tap(pay);
    assert.deepEqual([did, v.orders.length], [["saved"], 1]);
  }
});

test("a second tap with the same details saves and sends nothing twice", async () => {
  const v = await card();
  before(v);
  const once = v.did.length;
  assert.equal(before(v), true);
  assert.equal(v.did.length, once);
});

test("without a lead id the card posts her row, and the order waits for it", async () => {
  const v = await card({ existingLeadId: undefined });
  const ok = before(v);
  assert.ok(ok instanceof Promise);
  assert.equal(await ok, true);
  const row = v.posts.find((p) => p.url === "/api/quiz-lead")!.body;
  assert.deepEqual([row.name, row.phone, row.email], ["Test Woman", "9000000001", ""]);
  assert.equal(row.leadId, v.step().leadId, "one lead id for the row and the order");
  assert.match(String(row.leadId), /^sched_\d{13}_[a-z0-9]{1,6}$/);
});

/** The pay step stays at the bottom edge, so a line under it would be off the screen. */
const standsOver = (v: Screen & { step(): Obj }, words: string) => {
  const all = v.all();
  const line = all.findIndex((el) => el.type === "p" && v.text(el).includes(words));
  const step = all.findIndex((el) => el.props === v.step());
  assert.ok(line >= 0 && line < step, `"${words}" stands over the pay step`);
};

test("the server's answer decides where she goes", async () => {
  for (const state of ["open", "checking", "not_paid", "expired", "no_quiz"]) {
    const v = await card();
    answer(v, { state });
    assert.equal(v.location.href, "/session-booked", state);
    standsOver(v, "Opening your calendar");
  }
  const booked = await card();
  answer(booked, { state: "booked" });
  assert.equal(booked.location.href, "", "she stays on this page");
  assert.throws(() => booked.step(), /the pay step/, "no pay button");
  assert.match(booked.text(), /You already have a call booked\.\s*No money was taken now\./);

  const soon = await card();
  answer(soon, { state: "try_again" });
  assert.equal(soon.location.href, "");
  standsOver(soon, TRY_AGAIN);

  for (const gate of ["nurture_money", "nurture_timing"]) {
    const v = await card();
    answer(v, { state: "not_now", gate });
    assert.equal(v.location.href, "");
    assert.throws(() => v.step(), /the pay step/, "no pay button");
    assert.match(v.text(), gate === "nurture_money" ? /Thank you for being honest\./ : /Come back when you are ready\./);
  }
});

test("only the answer No brings the thyroid line, and the card holds no free call", async () => {
  for (const [said, asks] of [["No", true], ["Not tested, but I think so", false], ["Yes, hypothyroid and on medication", false]] as const) {
    assert.equal((await card({ presetThyroid: said })).step().askThyroid, asks, said);
  }
  for (const bare of [false, true]) assert.doesNotMatch((await card({ bare })).text(), /\bfree\b/i);
});

// ── The bare card, inside the score card or the offer with the 4 books ──────

const HEADINGS = { heading: "Pick your time", subheading: "Check your name", ctaBg: "red", rationaleTitle: "What does it cost?", rationaleBody: "The cost" };

test("bare: no card, no heading, no cost note, and the pay button keeps the colour around it", async () => {
  const own = await card(HEADINGS);
  for (const words of ["Pick your time", "Check your name", "What does it cost?", "The cost"]) assert.ok(own.text().includes(words), words);
  assert.ok(own.all().some((el) => (el.props.style as Obj | undefined)?.["--pay-bg"] === "red"));

  const v = await card({ ...HEADINGS, bare: true });
  assert.doesNotMatch(v.text(), /Pick your time|Check your name|What does it cost|The cost/);
  assert.ok(!v.all().some((el) => el.type === "h1" || el.props.className === "call-pay"));
  const styles = v.all().map((el) => el.props.style as Obj | undefined).filter((x) => x !== undefined);
  assert.ok(!styles.some((x) => "--pay-bg" in x));
  for (const x of styles) if (typeof x.fontSize === "number") assert.ok(x.fontSize >= 15, `${x.fontSize}px`);
  assert.doesNotMatch(JSON.stringify(styles.map(({ accentColor, ...x }) => (void accentColor, x))), /#ffffff|#241f1a|#6b6154|#ede7dd/i, "a colour of the light card");
  assert.ok(!v.text().includes("Is that okay?"), "no recording question");
});

test("only a picked time changes the words of the pay button", async () => {
  for (const bare of [true, false]) assert.ok(!(await card({ bare })).step().timePicked);
  assert.deepEqual((await payStep()).buttons, [PAY]);
  for (const bare of [true, false]) assert.equal((await card({ bare, slot: SLOT })).step().timePicked, true);
  assert.deepEqual((await payStep({}, { timePicked: true })).buttons, [BOOK]);
});

test("bare: what she saves and sends before paying is the same", async () => {
  const did = [];
  for (const bare of [true, false]) {
    const v = await card({ bare });
    assert.equal(before(v), true);
    did.push([v.did, v.posts, [...v.local.map.keys()], v.location.href]);
  }
  assert.deepEqual(did[0], did[1]);
});

test("no pay button left: the parent is told why, once each way", async () => {
  const told: string[] = [];
  const onNoPay = (why: string) => { told.push(why); };
  await payStep({ times: { body: { times: [] } } }, { onNoPay });
  assert.deepEqual(told.splice(0), ["no_times"]);
  const her = await payStep({}, { askThyroid: true, onNoPay });
  assert.deepEqual(told, []);
  await her.tap("Not for me");
  assert.deepEqual(told.splice(0), ["not_for_me"]);
  for (const a of [{ body: { times: [], failed: true } }, "offline"] as Answer[]) await payStep({ times: a }, { onNoPay });
  assert.deepEqual(told, [], "a calendar that could not be read keeps the button");
  const v = await card({ onNoPay });
  answer(v, { state: "try_again" });
  assert.deepEqual(told, []);
  answer(v, { state: "not_now", gate: "nurture_money" });
  assert.deepEqual(told.splice(0), ["not_now"]);
  const ahead = await card({ onNoPay });
  answer(ahead, { state: "booked" });
  assert.deepEqual(told, ["booked"]);
});

test("neither file sends an event of its own about the payment", () => {
  for (const f of ["app/schedule/PayStep.tsx", "lib/pay-step.ts", "lib/in-app-browser.ts"]) {
    assert.doesNotMatch(code(read(f)), /pushDL|dataLayer|fbq|track[A-Z]|analytics|\/api\/events|sendBeacon/, f);
  }
});
