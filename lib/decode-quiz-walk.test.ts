/**
 * A woman walks through the real /decode quiz, tap by tap.
 *
 * app/decode/DecodeQuiz.tsx is RUN here, not read: TypeScript turns it into
 * JavaScript (as lib/score-screen.test.ts does), its hooks come from the small
 * runtime below, and its lib/ imports are the real files. What it would send
 * (the post, Lead, the dataLayer) and the cards it hands over to (ScoreReport,
 * AnswerBlock, TimePicker, CallOffer, BookingPlace, ScheduleClient) are
 * stand-ins that record.
 *
 * What it holds:
 *  - her own question comes first. A tap on /decode answers its own question,
 *    found by id, and the quiz does not ask it again;
 *  - her question is on every screen after the gate, and in nothing that is sent
 *    to Meta or the dataLayer;
 *  - she picks a time under her score and pays on the page that opens with it.
 *    With no list of times she pays first;
 *  - the gate asks for her name and number only, and her tap sends once;
 *  - "Change it" is for the number only: Back is her score, and a second
 *    submission is the same lead, the same answers and no second Lead;
 *  - whatever she can invest, "Can you bring them onto the call?" follows a
 *    shared decision, once, and nothing else; only "Not right now" and "Just
 *    exploring for now" keep the call times from her, never her score;
 *  - back on her link, her newest quiz as the server reads it decides, and what
 *    her phone kept only while the server has no answer;
 *  - with no free time in the calendar there is nothing to pay for;
 *  - "Talk at home first." is asked only of a woman who can book and said she
 *    will come alone, and hides the times until she asks to book;
 *  - the 4 books are on the payment page only on a clear yes, and never appear
 *    under her once she has reached the card.
 *
 * Every number here is made up. Run: `npm test`
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { PROGRESS_KEY } from "./decode-quiz-progress.ts";
import { recallMoneyDecision, rememberMoneyDecision } from "./booked-page-family.ts";
import { BUDGET_30_TO_50, BUDGET_ANSWERS, BUDGET_DISCUSS, BUDGET_NOT_NOW, BUDGET_ONE_PAYMENT, BUDGET_RANGES, BUDGET_TWO_PARTS } from "./budget-answers.ts";
import { PARTNER_ON_CALL_QUESTION as BRING_THEM } from "./decode-commitment.ts";
import { FIRST_ANSWER_KEY } from "./first-answer.ts";
import { longTimeLabel } from "./free-times.ts";
import { HER_QUESTIONS, TIRED, herQuestion, recallHer, rememberHer } from "./her-question.ts";
import { FIRST_QUESTION } from "../app/decode/first-question.ts";

const root = join(import.meta.dirname, "..");
type Obj = Record<string, unknown>;
type El = { type: unknown; props: Obj };

// ── The quiz as a module node can load ──────────────────────────────────────

const HOOKS = ["useCallback", "useEffect", "useEffectEvent", "useLayoutEffect", "useRef", "useState", "useSyncExternalStore"];
/** What each import that is not a lib/ file becomes. Functions go to __walk. */
const STUBS: Record<string, string> = {
  react: HOOKS.map((h) => `export const ${h} = (...x) => globalThis.__walk.${h}(...x);`).join("\n"),
  "@/app/lib/analytics": ["generateEventId", "markOwnerDevice", "pushDL", "trackLead"].map((f) => `export const ${f} = (...x) => globalThis.__walk.${f}(...x);`).join("\n"),
  "@/app/lib/clarity": "export const clarityTag = () => {};",
  "@/app/components/tracking/UserIdentityTracker": "export const persistUserIdentity = (x) => globalThis.__walk.identities.push(x);",
  "@/lib/tracking": 'export const getUtmParams = () => ({}); export const getFbclid = () => ""; export const getVisitorId = () => ""; export const getFbc = () => ""; export const getFbp = () => "";',
  "@/app/components/TurnstileWidget":
    "export const useTurnstile = () => globalThis.__walk.bot; export const TurnstileBox = () => null; export const loadTurnstile = async () => null;" +
    "export const postWithBotCheck = (...x) => globalThis.__walk.post(...x); export const leadCounted = async () => true;",
  "@/app/components/VideoTestimonial": 'export const STORIES = [{ id: "kshama", src: "https://example.test/k.mp4" }];',
  "./ScoreReport": 'export default function ScoreReport() {} export function BookingPlace() {} export const COACHING_LINE = "";',
  "./AnswerBlock": "export default function AnswerBlock() {}",
  "./TimePicker": "export default function TimePicker() {}",
  "@/app/components/CallOffer": "export default function CallOffer() {}",
  "@/app/schedule/ScheduleClient": "export default function ScheduleClient() {}",
  "./DecodeQuiz.module.css": "export default new Proxy({}, { get: (_, k) => String(k) });",
};

async function loadQuiz(): Promise<(p: { autostart?: boolean }) => El | null> {
  const requireFromRoot = createRequire(join(root, "package.json"));
  const resolve = (spec: string): string => {
    if (spec in STUBS) return `data:text/javascript,${encodeURIComponent(STUBS[spec])}`;
    if (spec === "./first-question") return pathToFileURL(join(root, "app/decode/first-question.ts")).href;
    if (!/^@\/(app\/)?lib\//.test(spec)) return pathToFileURL(requireFromRoot.resolve(spec)).href;
    const file = join(root, `${spec.slice(2)}.ts`);
    assert.ok(existsSync(file), `DecodeQuiz.tsx imports ${spec}, which this test cannot load`);
    return pathToFileURL(file).href;
  };
  const js = ts
    .transpileModule(readFileSync(join(root, "app/decode/DecodeQuiz.tsx"), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    .outputText.replace(/(from\s+|import\s+)(["'])([^"'\n]+)\2;/g, (_, kw, q, spec) => `${kw}${q}${resolve(spec)}${q};`);
  return (await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`)).default;
}
const DecodeQuiz = await loadQuiz();

// ── One visit ───────────────────────────────────────────────────────────────

let clock = 10_000;
mock.method(performance, "now", () => clock);

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
/** The storage of the phone in use. Each visit is on a new phone unless it says otherwise. */
let device = memory();

type Effect = { fn: () => unknown; deps?: unknown[]; stop?: unknown };
const same = (x?: unknown[], y?: unknown[]) => !!x && !!y && x.length === y.length && x.every((v, n) => Object.is(v, y[n]));

/** `reduced`: her phone asks for less motion, so there is no reading beat.
 *  `link` and `row`: she came back on her link, and what her row says.
 *  `samePhone`: the storage of the visit before is still there.
 *  `tapped`: her tap on /decode, as it waits in the tab. `older`: the same
 *  answer in the address, as the page's form sends it without script.
 *  `calendar`: what /api/free-times answers, two open times unless it says
 *  otherwise. For it and for `row`, "down" is a request that fails.
 *  `books`: what /api/books answers, not on unless it says otherwise. A promise
 *  is an answer that is still on its way. */
type VisitOptions = { bot?: boolean; reduced?: boolean; link?: string; row?: Obj | "down"; samePhone?: boolean; calendar?: Obj | "down"; books?: unknown; tapped?: string; older?: string };
/** Two open times, always ahead of the clock. */
const [OPEN_TIME, LATER_TIME] = [2, 3].map((days) => new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + days * 86_400_000).toISOString());

class Visit {
  // What she would have sent.
  posts: Obj[] = []; leads: { user: Obj; id: string }[] = []; layer: Obj[] = []; identities: Obj[] = []; fetched: string[] = [];
  /** The questions answerAll answered, in order. */
  asked: string[] = [];
  focused = "";
  bot: Obj;
  // The hook runtime: cells by call order, like React's.
  private cells: unknown[] = []; private at = 0; private dirty = false; private due: Effect[] = [];
  private timers = new Map<number, { fn: () => void; at: number }>(); private made = 0;
  private tree: unknown = null;
  /** Set to hold the post open, as a slow network does. */
  answer: Promise<void> = Promise.resolve();

  private o: VisitOptions;
  constructor(o: VisitOptions = {}) {
    this.o = o;
    if (!o.samePhone) device = memory();
    this.bot = { enabled: !!o.bot };
    const tab = memory();
    if (o.tapped) tab.setItem(FIRST_ANSWER_KEY, JSON.stringify({ id: FIRST_QUESTION.id, value: o.tapped }));
    const query = o.link ? { leadId: o.link } : o.older ? { [FIRST_QUESTION.id]: o.older } : null;
    const g = globalThis as Obj;
    g.document = { getElementById: () => this.node() };
    g.__walk = this;
    g.window = {
      location: { search: query ? `?${new URLSearchParams(query)}` : "", pathname: "/decode/quiz", hash: "" }, history: { state: null, replaceState() {} },
      localStorage: device, sessionStorage: tab, scrollY: 0,
      matchMedia: () => ({ matches: o.reduced ?? true, addEventListener() {}, removeEventListener() {} }),
      setTimeout: (fn: () => void, ms = 0) => { this.timers.set(++this.made, { fn, at: clock + ms }); return this.made; },
      clearTimeout: (t: number) => { this.timers.delete(t); },
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    };
    g.fetch = async (url: string) => {
      this.fetched.push(url);
      if (url === "/api/books") {
        const books = await (o.books ?? { on: false });
        if (books === "down") throw new TypeError("Failed to fetch");
        return { ok: books !== 500, json: async () => books };
      }
      const got = url === "/api/free-times" ? (o.calendar ?? { times: [OPEN_TIME, LATER_TIME] }) : url.startsWith("/api/lead-status") ? (o.row ?? {}) : {};
      if (got === "down") throw new TypeError("Failed to fetch");
      return { ok: true, json: async () => got };
    };
    this.render();
  }

  // Hooks.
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
  useRef(v: unknown) { return this.cell(() => ({ current: v }))[1]; }
  useCallback(fn: unknown, deps: unknown[]) {
    const [k, was] = this.cell(() => ({ fn, deps }));
    if (!same(was.deps, deps)) this.cells[k] = { fn, deps };
    return (this.cells[k] as { fn: unknown }).fn;
  }
  useEffect(fn: () => unknown, deps?: unknown[]) {
    const [k, was] = this.cell<Effect>(() => ({ fn }));
    if (was.deps && same(was.deps, deps)) return;
    const next: Effect = { fn, deps, stop: was.stop };
    this.cells[k] = next; this.due.push(next);
  }
  useLayoutEffect(fn: () => unknown, deps?: unknown[]) { this.useEffect(fn, deps); }
  useEffectEvent(fn: unknown) { return fn; }
  useSyncExternalStore(_: unknown, get: () => unknown) { return get(); }

  // What the quiz calls outside itself.
  generateEventId(name: string) { return `${name}_${++this.made}`; }
  markOwnerDevice() {}
  pushDL(e: Obj) { this.layer.push(e); }
  trackLead(user: Obj, id: string) { this.leads.push({ user, id }); }
  async post(_: unknown, url: string, body: Obj) {
    assert.equal(url, "/api/quiz-lead");
    this.posts.push(body);
    await this.answer;
    return Response.json({ ok: true });
  }

  private render() {
    let rounds = 0;
    do {
      assert.ok(++rounds < 50, "the quiz never settles");
      this.dirty = false; this.at = 0;
      this.tree = DecodeQuiz({ autostart: true });
      for (const el of this.all()) if (el.props.ref) (el.props.ref as { current: unknown }).current = this.node();
      for (const e of this.due.splice(0)) {
        if (typeof e.stop === "function") e.stop();
        e.stop = e.fn();
      }
    } while (this.dirty);
  }
  /** A page element, as far as the quiz touches one. */
  private node(): Obj {
    return {
      getBoundingClientRect: () => ({ top: 0 }), scrollIntoView() {}, focus() {}, replaceChildren() {}, remove() {}, setAttribute() {},
      animate: () => ({}), cloneNode: () => this.node(), querySelectorAll: () => [],
      querySelector: (sel: string) => ({ focus: () => { this.focused = sel; } }),
    };
  }
  /** Lets everything asynchronous and every timer that is due come in. */
  async settle() {
    for (let n = 0; n < 20; n++) await Promise.resolve().then(() => new Promise((r) => setImmediate(r)));
    this.render();
  }

  // Reading the screen.
  all(): El[] { return this.under(this.tree); }
  private under(at: unknown): El[] {
    if (Array.isArray(at)) return at.flatMap((x) => this.under(x));
    if (!at || typeof at !== "object" || !("props" in at)) return [];
    const el = at as El;
    // Handed to the score screen: `below`, the answer and the times, and `under`, "Change it".
    return [el, ...this.under(el.props.children), ...this.under(el.props.below), ...this.under(el.props.under)];
  }
  text(at: unknown): string {
    if (Array.isArray(at)) return at.map((x) => this.text(x)).join("");
    if (typeof at === "string" || typeof at === "number") return String(at);
    return at && typeof at === "object" && "props" in at ? this.text((at as El).props.children) : "";
  }
  find(ok: (el: El) => boolean, what: string): El {
    const el = this.all().find(ok);
    assert.ok(el, `not on the screen: ${what}`);
    return el;
  }
  id(id: string): El { return this.find((el) => el.props.id === id, `#${id}`); }
  button(words: string): El { return this.find((el) => el.type === "button" && this.text(el) === words, `"${words}"`); }
  /** A card after the gate, by component name. */
  card(name: string): Obj | null {
    return this.all().find((el) => typeof el.type === "function" && el.type.name === name)?.props ?? null;
  }
  /** Every word on the screen that the quiz itself draws. */
  get words() { return this.text(this.tree); }
  get ask() { return this.text(this.all().find((el) => "data-ask" in el.props)); }
  get options() { return this.all().filter((el) => "data-opt" in el.props); }
  get alerts() { return this.all().filter((el) => el.props.role === "alert").map((el) => this.text(el)); }

  // Her hands.
  press(el: El) {
    assert.ok(!el.props.disabled, `"${this.text(el)}" cannot be pressed`);
    clock += 1000; // past the guard against a double tap
    (el.props.onClick as (e: Obj) => void)({ detail: 1, preventDefault() {} });
    this.render();
  }
  /** Two seconds go by: long enough for the hold after a tap and the reading
   *  beat, far short of the time "Change it" stays. */
  wait() {
    clock += 2000;
    for (const [n, t] of [...this.timers]) if (t.at <= clock && this.timers.delete(n)) t.fn();
    this.render();
  }
  /** Taps an answer, named by its stored value or by the words on the button. */
  tap(answer: string) {
    const label = shown(answer);
    const option = this.options.find((el) => this.text(el).includes(label));
    assert.ok(option, `"${label}" is not an answer to "${this.ask}"`);
    this.press(option);
    this.wait();
  }
  /** Answers every question on the way to the gate: her answer (the stored
   *  value), or the first one. Every answer of hers must have been offered. */
  answerAll(her: string[]) {
    const given = new Set<string>();
    for (let n = 0; n < 20 && this.options.length; n++) {
      const labels = this.options.map((el) => this.text(el));
      const hers = her.find((x) => labels.some((l) => l.includes(shown(x))));
      if (hers) given.add(hers);
      this.asked.push(this.ask);
      this.tap(hers ?? labels[0].replace(/^\d/, ""));
    }
    assert.equal(this.ask, GATE);
    assert.deepEqual(her.filter((x) => !given.has(x)), [], "never offered to her");
  }
  type(id: string, value: string) { (this.id(id).props.onChange as (e: Obj) => void)({ target: { value } }); this.render(); }
  /** The gate's button. A disabled one submits nothing, as in a browser. */
  async submit() {
    assert.ok(!this.find((el) => el.props.type === "submit", "the gate's button").props.disabled, "the button cannot be tapped");
    const form = this.find((el) => el.type === "form", "the gate");
    (form.props.onSubmit as (e: Obj) => void)({ preventDefault() {} });
    this.render();
    await this.settle();
  }
  async toScore(her: string[]) {
    this.answerAll(her);
    this.type("gate-name", "Test"); this.type("gate-phone", "9000000001");
    await this.submit();
    if (this.o.reduced === false) this.wait();
    assert.ok(this.card("ScoreReport"), "her score is showing");
  }
  /** Calls what the quiz handed to a card, as the card does. */
  async call(card: string, prop: string, ...x: unknown[]) {
    const fn = this.card(card)?.[prop];
    assert.equal(typeof fn, "function", `${card} has no ${prop}`);
    (fn as (...x: unknown[]) => void)(...x);
    await this.settle();
  }
  /** Taps the first open time, when there are times to pick from. */
  async pickTime() {
    const picker = this.card("TimePicker");
    if (picker?.state === "open") await this.call("TimePicker", "onPick", (picker.times as string[])[0]);
  }
}

/** The words on the button for a stored value. */
const shown = (answer: string) => herQuestion(answer)?.ask ?? answer;
const GATE = "Your score is ready. Where should I send it?";
const HERS = "What do you want answered first?";
const THYROID = "Has a doctor told you that you have a thyroid problem?";
const BUDGET = "If the call gives you a clear roadmap, how much can you invest in your coaching?";
const DECISION = "If you decide to go ahead, are you the one who decides about the money?";
const TIMING = "If we find your blocker, when would you want to start?";
const SHARED = "No, I need to discuss it with my spouse or family";
const ALONE = "Yes, I decide on my own";
const COMES_ALONE = "No, I will come alone";

// ── Her question first ──────────────────────────────────────────────────────

const START = [HERS, FIRST_QUESTION.q, THYROID, "What is your age?"];
const taps = (v: Visit, id: string) => v.layer.filter((e) => e.event === "decode_quiz_answer" && e.quiz_question === id).length;

test("from the button: her question, how long, thyroid, age, and 12 questions in all", async () => {
  const v = new Visit();
  assert.equal(v.ask, HERS);
  assert.deepEqual(v.options.map((el) => v.text(el).replace(/^\d/, "")), HER_QUESTIONS.map((h) => h.ask), "she reads questions");
  await v.toScore([ALONE]);
  assert.deepEqual(v.asked.slice(0, 4), START);
  assert.deepEqual([v.asked.length, new Set(v.asked).size], [12, 12]);
});

test("her tap on /decode answers its own question: her question is shown first, and that one is not asked again", async () => {
  for (const value of FIRST_QUESTION.options) {
    for (const how of [{ tapped: value }, { older: value }]) {
      const v = new Visit(how);
      assert.equal(v.ask, HERS, JSON.stringify(how));
      assert.equal(taps(v, FIRST_QUESTION.id), 1, "counted once, like a tap in the quiz");
      assert.equal((globalThis as unknown as { window: { sessionStorage: Storage } }).window.sessionStorage.getItem(FIRST_ANSWER_KEY), null, "and removed");
      await v.toScore([TIRED, ALONE]);
      assert.deepEqual(v.asked.slice(0, 2), [HERS, THYROID]);
      assert.equal(v.asked.length, 11);
      assert.deepEqual([v.posts[0].struggleDuration, v.posts[0].biggestChallenge], [value, TIRED]);
      assert.equal(taps(v, FIRST_QUESTION.id), 1);
    }
  }
});

test("a tap that is not one of its options is no answer: she is asked everything", async () => {
  for (const how of [{ tapped: "More than 30 years" }, { older: TIRED }]) {
    const v = new Visit(how);
    await v.toScore([ALONE]);
    assert.deepEqual(v.asked.slice(0, 4), START, JSON.stringify(how));
  }
});

test("a reload after her tap on /decode keeps it, and a new tap drops the older quiz", () => {
  const [first, , third] = FIRST_QUESTION.options;
  new Visit({ tapped: first });
  const reload = new Visit({ samePhone: true });
  assert.equal(reload.ask, HERS);
  reload.tap(TIRED);
  assert.equal(reload.ask, THYROID);
  const again = new Visit({ samePhone: true });
  assert.equal(again.ask, THYROID, "a reload further on opens where she was");
  const fresh = new Visit({ samePhone: true, tapped: third });
  assert.equal(fresh.ask, HERS);
  assert.deepEqual((JSON.parse(device.getItem(PROGRESS_KEY)!) as { a: Obj }).a, { [FIRST_QUESTION.id]: third });
});

test("Back reaches every question, the one from /decode too, and a new answer replaces the old one", async () => {
  const v = new Visit({ tapped: FIRST_QUESTION.options[0] });
  v.tap(TIRED);
  v.press(v.button("Back"));
  assert.equal(v.ask, FIRST_QUESTION.q);
  v.tap(FIRST_QUESTION.options[3]);
  assert.equal(v.ask, THYROID);
  await v.toScore([]);
  assert.equal(v.posts[0].struggleDuration, FIRST_QUESTION.options[3]);
});

test("the 3 parts and the 3 lines above a question", () => {
  const LINES = ["Noted. That is your first question on the call.", "Your answer helps me plan. I tell you the fee on the call.", "Last question."];
  const PARTS = ["Your story", "About you", "Your next step"];
  const v = new Visit();
  const seen: Record<string, string[]> = {};
  const parts: string[] = [];
  while (v.options.length) {
    parts.push(PARTS.filter((p) => v.words.includes(p)).join());
    const line = LINES.filter((l) => v.words.includes(l));
    if (line.length) seen[v.ask] = line;
    if (v.ask === HERS) assert.ok(v.words.includes("Pick one. We start your call with it."));
    v.tap(v.ask === DECISION ? ALONE : v.text(v.options[0]).replace(/^\d/, ""));
  }
  assert.deepEqual(seen, { [THYROID]: [LINES[0]], [BUDGET]: [LINES[1]], [TIMING]: [LINES[2]] });
  assert.deepEqual(parts, [...Array(4).fill(PARTS[0]), ...Array(5).fill(PARTS[1]), ...Array(3).fill(PARTS[2])]);
});

// ── The gate ────────────────────────────────────────────────────────────────

test("her name, her number and one tap: no tick box, and it sends once with her yes", async () => {
  for (const bot of [false, true]) {
    const v = new Visit({ bot });
    v.answerAll([]);
    assert.equal(v.all().filter((el) => el.props.type === "checkbox").length, 0);
    v.type("gate-name", "Test"); v.type("gate-phone", "9000000001");
    assert.deepEqual([v.posts, v.leads], [[], []], "nothing before her tap");
    await v.submit();
    assert.deepEqual([v.posts.length, v.leads.length], [1, 1]);
    assert.equal(v.posts[0].consent, true);
    assert.equal(v.posts[0].leadEventId, v.leads[0].id, "one Lead id, handed to both legs");
  }
});

test("something missing: her name first, then her number, one message at a time, and nothing is sent", async () => {
  const v = new Visit();
  v.answerAll([]);
  const before = v.layer.length;
  await v.submit();
  assert.deepEqual(v.alerts, ["Please enter your name"]);
  v.type("gate-name", "Test"); v.type("gate-phone", "90000");
  await v.submit();
  assert.deepEqual(v.alerts, ["Please check the number. It should be your 10-digit WhatsApp number."]);
  assert.deepEqual([v.posts, v.leads, v.identities], [[], [], []]);
  assert.equal(v.layer.length, before, "no event");
});

test("while it is sending, neither the button nor Back can be pressed", async () => {
  const v = new Visit();
  v.answerAll([]);
  v.type("gate-name", "Test"); v.type("gate-phone", "9000000001");
  let reply = () => {};
  v.answer = new Promise((r) => { reply = r; });
  await v.submit();
  assert.equal(v.find((el) => el.props.type === "submit", "the gate's button").props.disabled, true);
  assert.equal(v.button("Back").props.disabled, true, "her answers are on their way");
  reply();
  await v.settle();
  assert.ok(v.card("ScoreReport"));
  assert.deepEqual([v.posts.length, v.leads.length], [1, 1]);
});

// ── "Change it" ─────────────────────────────────────────────────────────────

test("before she has sent it, Back from the gate still opens the last question", () => {
  const v = new Visit();
  v.answerAll([]);
  v.press(v.button("Back"));
  assert.equal(v.ask, TIMING);
});

test("Change it, then Back: her score as it was, and no question on the way", async () => {
  for (const reduced of [true, false]) {
    const v = new Visit({ reduced });
    await v.toScore([]);
    const score = v.card("ScoreReport")!;
    v.press(v.button("Change it"));
    assert.equal(v.ask, GATE);
    // A half-typed number she does not send, refused once.
    v.type("gate-name", "Someone"); v.type("gate-phone", "90000");
    await v.submit();
    assert.equal(v.alerts.length, 1);
    v.press(v.button("Back"));
    assert.equal(v.options.length, 0, "no question opened");
    const back = v.card("ScoreReport");
    assert.ok(back, "her score, with no reading beat in between");
    for (const k of ["score100", "hits", "mode"]) assert.equal(back[k], score[k], k);
    assert.deepEqual([v.posts.length, v.leads.length], [1, 1], "Back sends nothing");
    // And again: the message is gone and the number she sent is in the field.
    v.press(v.button("Change it"));
    assert.deepEqual(v.alerts, []);
    assert.equal(v.id("gate-phone").props.value, "9000000001");
    v.press(v.button("Back"));
    await v.pickTime();
    const card = v.card("ScheduleClient")!;
    assert.deepEqual(card.initial, { name: "Test", phone: "9000000001" }, "the booking card holds what she sent");
    assert.equal(card.existingLeadId, v.posts[0].leadId);
  }
});

test("Change it, then a new number: the same lead, the same answers, the same gate, and no second Lead", async () => {
  const CASES = [
    ...BUDGET_RANGES.map((range) => ({ her: [range, "This month"], gate: "eligible" })),
    { her: ["Just exploring for now"], gate: "nurture_timing" },
    { her: ["Not right now", "Just exploring for now"], gate: "nurture_money" },
  ];
  for (const bot of [false, true]) {
    for (const { her, gate } of CASES) {
      const v = new Visit({ bot });
      await v.toScore(her);
      v.press(v.button("Change it"));
      v.type("gate-phone", "9000000002");
      await v.submit();
      const [first, second]: Obj[] = v.posts;
      assert.equal(v.posts.length, 2);
      assert.deepEqual({ ...second }, { ...first, phone: "9000000002" }, "only the number differs, ids included");
      assert.equal(second.gateOutcome, gate);
      assert.ok(first.leadId && first.leadEventId);
      assert.equal(v.leads.length, 1, "no second Lead");
      assert.equal(v.leads[0].id, first.leadEventId);
      assert.equal(await canPay(v), gate === "eligible", "the same screen as before");
    }
  }
});

test("a sent quiz leaves no taps on the phone to reopen; a fresh quiz is allowed, as a new lead", async () => {
  const v = new Visit();
  v.answerAll([]);
  assert.ok(device.getItem(PROGRESS_KEY), "kept while she is answering");
  v.type("gate-name", "Test"); v.type("gate-phone", "9000000001");
  await v.submit();
  assert.equal(device.getItem(PROGRESS_KEY), null);
  v.press(v.button("Change it"));
  assert.equal(device.getItem(PROGRESS_KEY), null, "a reload here has nothing to reopen");
  const again = new Visit({ samePhone: true });
  assert.equal(again.ask, HERS);
  await again.toScore([]);
  assert.notEqual(again.posts[0].leadId, v.posts[0].leadId);
});

const talkFirst = (v: Visit) => typeof v.card("ScoreReport")!.talkFirst === "function";
/** What she can book with right now: the times to pick from, and the pay step. */
const bookingShown = (v: Visit) => [v.card("TimePicker")?.state === "open", !!v.card("ScheduleClient")];
const TIMES_ONLY = [true, false], PAY_STEP = [false, true], NEITHER = [false, false];
/** Whether she reaches the pay step, picking the first time where there is one to pick. */
const canPay = async (v: Visit) => { await v.pickTime(); return !!v.card("ScheduleClient"); };
/** Back on her link, with her row and then the calendar read. */
const onLink = async (o: VisitOptions) => {
  const v = new Visit({ link: "dq_1_test", ...o });
  await v.settle();
  await v.settle();
  return v;
};

// ── What she can invest (28-Dec-2026: three ranges and "Not right now") ─────

test("each range, then a shared decision: the follow-up comes straight after the decision question, once", async () => {
  for (const range of BUDGET_RANGES) {
    for (const [answer, stored] of [["Yes, I can bring them", "yes"], ["Not sure, I will try", "unsure"], [COMES_ALONE, "no"]]) {
      const v = new Visit();
      await v.toScore([range, SHARED, answer]);
      assert.deepEqual(v.asked.slice(v.asked.indexOf(BUDGET)), [BUDGET, DECISION, BRING_THEM, TIMING], range);
      assert.equal(v.asked.filter((q) => q === BRING_THEM).length, 1);
      const [post] = v.posts;
      assert.deepEqual([post.budget, post.decisionMaker, post.partnerOnCall, post.gateOutcome], [range, SHARED, stored, "eligible"]);
      assert.equal(v.card("TimePicker")?.together ?? true, true, "said with the times, where they are shown");
      assert.equal(recallMoneyDecision(undefined, device), SHARED, "what the booked page reads");
    }
  }
});

test("each range, then she decides on her own: the follow-up is never asked", async () => {
  for (const range of BUDGET_RANGES) {
    const v = new Visit();
    await v.toScore([range, ALONE]);
    assert.deepEqual(v.asked.slice(v.asked.indexOf(BUDGET)), [BUDGET, DECISION, TIMING], range);
    assert.ok(!v.asked.includes(BRING_THEM));
    const [post] = v.posts;
    assert.deepEqual([post.budget, post.decisionMaker, post.partnerOnCall, post.gateOutcome], [range, ALONE, "", "eligible"]);
    assert.equal(v.card("TimePicker")!.together, false);
    assert.equal(recallMoneyDecision(undefined, device), ALONE);
  }
});

test("each range with each start time: only 'Just exploring for now' keeps the booking from her", async () => {
  for (const range of BUDGET_RANGES) {
    for (const [start, books] of [["This week", true], ["This month", true], ["In a month or two", true], ["Just exploring for now", false]] as const) {
      const v = new Visit();
      await v.toScore([range, start]);
      const said = `${range}, ${start}`;
      assert.deepEqual([v.posts[0].budget, v.posts[0].timing], [range, start]);
      assert.equal(v.posts[0].gateOutcome, books ? "eligible" : "nurture_timing", said);
      const score = v.card("ScoreReport")!;
      assert.equal(score.mode, books ? "book" : "later", said);
      assert.equal(v.fetched.includes("/api/free-times"), books, said);
      assert.deepEqual(bookingShown(v), books ? TIMES_ONLY : NEITHER, said);
      assert.deepEqual([v.posts.length, v.leads.length], [1, 1], "one lead, one Lead, either way");
    }
  }
});

test("Not right now: her score and no booking, whenever she wants to start and whoever decides", async () => {
  for (const start of ["This week", "This month", "In a month or two", "Just exploring for now"]) {
    for (const who of [ALONE, SHARED]) {
      const v = new Visit();
      await v.toScore([BUDGET_NOT_NOW, who, start]);
      const said = `${who}, ${start}`;
      assert.deepEqual([v.posts[0].budget, v.posts[0].gateOutcome], [BUDGET_NOT_NOW, "nurture_money"], said);
      const score = v.card("ScoreReport")!;
      assert.equal(typeof score.score100, "number");
      assert.equal(score.mode, "plain", said);
      assert.ok(!v.fetched.includes("/api/free-times"), "the times are not even asked for");
      assert.deepEqual([talkFirst(v), ...bookingShown(v)], [false, false, false], said);
      assert.equal(v.asked.includes(BRING_THEM), who === SHARED, said);
      assert.deepEqual([v.posts.length, v.leads.length], [1, 1], "still a lead, still one Lead");
    }
  }
});

test("her amount reaches her score screen, her row and nothing that goes to Meta or the dataLayer", async () => {
  for (const budget of BUDGET_ANSWERS) {
    const v = new Visit();
    await v.toScore([budget]);
    assert.equal(v.posts[0].budget, budget);
    assert.equal(v.card("ScoreReport")!.range, budget);
    assert.doesNotMatch(JSON.stringify([v.leads, v.layer, v.identities]), /₹|Not right now/, budget);
  }
});

test("taps saved before 28-Dec-2026: the budget question is asked again, her other answers stay, and the follow-up comes once", async () => {
  for (const [old, decision] of [[BUDGET_ONE_PAYMENT, SHARED], [BUDGET_TWO_PARTS, SHARED], [BUDGET_DISCUSS, SHARED], [BUDGET_DISCUSS, ALONE]]) {
    // Everything answered and the gate not sent, then the budget answer of that time put in.
    new Visit().answerAll(decision === SHARED ? [SHARED, COMES_ALONE] : [ALONE]);
    const saved = JSON.parse(device.getItem(PROGRESS_KEY)!) as { a: Record<string, string> };
    if (old === BUDGET_DISCUSS) saved.a.partner = COMES_ALONE;
    saved.a.budget = old;
    device.setItem(PROGRESS_KEY, JSON.stringify(saved));

    const v = new Visit({ samePhone: true });
    assert.equal(v.ask, BUDGET, old);
    await v.toScore(decision === SHARED ? [BUDGET_30_TO_50, SHARED, "Yes, I can bring them"] : [BUDGET_30_TO_50, ALONE]);
    assert.deepEqual(v.asked, decision === SHARED ? [BUDGET, DECISION, BRING_THEM, TIMING] : [BUDGET, DECISION, TIMING], old);
    const [post] = v.posts;
    assert.deepEqual([post.budget, post.partnerOnCall], [BUDGET_30_TO_50, decision === SHARED ? "yes" : ""], old);
    assert.equal(post.struggleDuration, saved.a.stuck, "an answer from before");
  }
});

// ── Who sees which screen ───────────────────────────────────────────────────

const plain = (card: Obj | null, ...without: string[]) =>
  Object.fromEntries(Object.entries(card ?? {}).filter(([k, x]) => typeof x !== "function" && !without.includes(k)));
/** What she is shown from her score to the pay step, less her score, her
 *  question, her answers for the sheet and her lead id. */
const screens = async (v: Visit) => {
  const seen = {
    score: plain(v.card("ScoreReport"), "score100", "hits", "markers", "under", "below"),
    times: plain(v.card("TimePicker")),
    asksToTalk: talkFirst(v),
  };
  const pays = await canPay(v);
  return { ...seen, pays, offer: plain(v.card("CallOffer"), "children", "question", "first"), card: plain(v.card("ScheduleClient"), "extraAnswers", "existingLeadId") };
};

test("'In a month or two' sees the same screens as a woman who can start this week", async () => {
  for (const who of [[ALONE], [SHARED, "Yes, I can bring them"], [SHARED, COMES_ALONE]]) {
    const seen = [];
    for (const start of ["This week", "In a month or two"]) {
      const v = new Visit();
      await v.toScore([...who, start]);
      seen.push(await screens(v));
    }
    assert.deepEqual(seen[1], seen[0], who.join(", "));
    assert.equal(seen[1].score.mode, "book");
  }
});

test("her score changes no screen: a low and a high score with the same money and timing answers", async () => {
  const same = ["Yes, hypothyroid but not on medication", BUDGET_30_TO_50, ALONE, "This month"];
  const low = ["Less than 6 months", "I lose motivation on my own", "Under 30", "Under 5 kg", "No, never"];
  const high = ["More than 3 years", "I eat less, and the weight still goes up", "Over 50", "More than 20 kg", "Yes, under ₹10,000"];
  for (const report of ["Yes, from the last 6 months", NO_REPORT]) {
    const seen = [];
    for (const [answers, score] of [[low, 14], [high, 86]] as const) {
      const v = new Visit();
      await v.toScore([...same, report, ...answers]);
      assert.equal(v.card("ScoreReport")!.score100, score);
      seen.push(await screens(v));
    }
    assert.deepEqual(seen[0], seen[1], report);
    assert.equal(seen[0].pays, true);
  }
  // Back on her link, with the scores 20 and 90 on her row; and the same for the two who cannot book.
  for (const gate of ["", "nurture_timing", "nurture_money"]) {
    const seen = [];
    for (const n of [20, 90]) {
      const v = await onLink({ row: { found: true, gate, patternScore: n, score: n } });
      assert.equal(v.card("ScoreReport")!.score100, n);
      seen.push(await screens(v));
    }
    assert.deepEqual(seen[0], seen[1], gate);
    assert.equal(seen[0].pays, !gate);
  }
});

test("back on her link: the server's answer replaces what her phone kept, in either direction", async () => {
  for (const [kept, gate, mode] of [
    ["nurture_timing", "", "book"], // an old "In a month or two"
    ["nurture_money", "", "book"], // a fresh quiz with another answer
    ["eligible", "nurture_money", "plain"],
    ["eligible", "nurture_timing", "later"],
    ["nurture_money", "nurture_timing", "later"],
    ["nurture_timing", "nurture_money", "plain"],
    [null, "nurture_money", "plain"],
  ] as const) {
    device = memory();
    if (kept) device.setItem("decode_gate_outcome", JSON.stringify({ leadId: "dq_1_test", outcome: kept }));
    const v = await onLink({ row: { found: true, patternScore: 43, gate }, samePhone: true });
    const said = `${kept} on the phone, "${gate}" from the server`;
    assert.equal(v.card("ScoreReport")!.mode, mode, said);
    assert.equal(await canPay(v), mode === "book", said);
    assert.equal(JSON.parse(device.getItem("decode_gate_outcome")!).outcome, gate || "eligible", `${said}: the phone keeps the newer one`);
  }
});

test("back on her link after 'No' to the thyroid question: the booking card knows it", async () => {
  for (const askThyroid of [true, undefined]) {
    const v = await onLink({ row: { found: true, patternScore: 43, gate: "", ...(askThyroid ? { askThyroid } : {}) } });
    await v.pickTime();
    assert.equal(v.card("ScheduleClient")!.presetThyroid === "No", !!askThyroid);
  }
});

test("back on her link with no answer from the server: what her phone kept stands", async () => {
  // No row yet, a sheet that could not be read (the same reply), and a request that failed.
  for (const row of [{ found: false, booked: false }, "down"] as const) {
    for (const [kept, books] of [["nurture_money", false], ["nurture_timing", false], ["eligible", true], [null, true]] as const) {
      device = memory();
      const memo = JSON.stringify({ leadId: "dq_1_test", outcome: kept });
      if (kept) device.setItem("decode_gate_outcome", memo);
      const v = new Visit({ link: "dq_1_test", row, samePhone: true });
      assert.deepEqual(bookingShown(v), NEITHER, "nothing to book before the server has answered");
      await v.settle();
      await v.settle();
      assert.equal(await canPay(v), books, `${kept}, ${JSON.stringify(row)}`);
      assert.equal(device.getItem("decode_gate_outcome"), kept ? memo : null, "and it is left as it was");
    }
  }
});

// ── Her question, after the gate ────────────────────────────────────────────

const NO_REPORT = "No, I have not done one";

test("each of the 5 questions: its stored value in her row, the answer under her score, and its book on the payment page", async () => {
  for (const h of HER_QUESTIONS) {
    const v = new Visit({ books: ON });
    await v.toScore([h.stored, ALONE]);
    assert.equal(v.posts[0].biggestChallenge, h.stored);
    assert.equal((v.card("AnswerBlock")!.question as typeof h).stored, h.stored);
    assert.equal(v.card("TimePicker")!.half, true, "the times are for the rest of it");
    await v.pickTime();
    const offer = v.card("CallOffer")!;
    assert.deepEqual([offer.question, offer.first], [h.ask, h.book]);
    assert.equal((v.card("ScheduleClient")!.extraAnswers as Obj).biggestChallenge, h.stored);
  }
});

test("the answer knows about her tablet and her report", async () => {
  for (const [thyroid, tablet] of [["Yes, hypothyroid and on medication", true], ["Yes, hypothyroid but not on medication", false], ["Not tested, but I think so", false]] as const) {
    for (const [report, noReport] of [["Yes, from the last 6 months", false], ["Yes, but it is older", false], [NO_REPORT, true]] as const) {
      const v = new Visit();
      await v.toScore([thyroid, report]);
      const { tablet: t, noReport: n } = v.card("AnswerBlock")!;
      assert.deepEqual([t, n], [tablet, noReport], `${thyroid}, ${report}`);
    }
  }
});

test("back on her link on the same phone: her question, tablet and report are still known; on another phone nothing is guessed", async () => {
  const v = new Visit();
  await v.toScore([TIRED, "Yes, hypothyroid and on medication", NO_REPORT, ALONE]);
  const link = v.posts[0].leadId as string;
  const row = { found: true, patternScore: 43 };
  const same = await onLink({ link, row, samePhone: true });
  const { question, tablet, noReport } = same.card("AnswerBlock")!;
  assert.deepEqual([(question as Obj).stored, tablet, noReport], [TIRED, true, true]);
  assert.equal(same.card("TimePicker")!.half, true);
  await same.pickTime();
  assert.equal(same.card("CallOffer")!.question, herQuestion(TIRED)!.ask);

  // Another woman's link on this phone, and her own link on a new phone.
  for (const o of [{ link: "dq_2_test", row, samePhone: true }, { link, row }]) {
    const other = await onLink(o);
    assert.equal(other.card("AnswerBlock"), null);
    assert.equal(other.card("TimePicker")!.half, false, "no half answer above the times");
    await other.pickTime();
    const offer = other.card("CallOffer")!;
    assert.deepEqual([offer.question, offer.first], [undefined, undefined]);
  }
});

test("her question, her time and her email go into no event, no Lead, no identity and no address", async () => {
  for (const h of HER_QUESTIONS) {
    const v = new Visit({ books: ON, tapped: FIRST_QUESTION.options[0] });
    await v.toScore([h.stored, ALONE]);
    await v.pickTime();
    await v.call("ScheduleClient", "onEmail", "test@example.test");
    const sent = JSON.stringify([v.layer, v.leads, v.identities, v.fetched]);
    for (const secret of [h.stored, h.ask, OPEN_TIME, longTimeLabel(OPEN_TIME), "test@example.test"]) assert.ok(!sent.includes(secret), secret);
    assert.ok(!JSON.stringify(v.posts).includes(OPEN_TIME), "the gate was sent before she picked");
  }
});

// ── Her time, then the payment page ─────────────────────────────────────────

test("she picks a time under her score, and the payment page opens with it", async () => {
  const v = new Visit();
  await v.toScore([ALONE]);
  assert.deepEqual(bookingShown(v), TIMES_ONLY, "nothing to pay before she has a time");
  const picker = v.card("TimePicker")!;
  assert.deepEqual([picker.times, picker.picked, picker.taken], [[OPEN_TIME, LATER_TIME], "", false]);
  for (const gone of ["pay", "over", "cardWaits", "together", "noTimes"]) assert.ok(!(gone in v.card("ScoreReport")!), gone);
  const before = v.layer.length;
  await v.call("TimePicker", "onPick", LATER_TIME);
  assert.deepEqual(bookingShown(v), PAY_STEP);
  assert.equal(v.card("ScoreReport"), null, "a page of its own");
  const offer = v.card("CallOffer")!;
  assert.deepEqual([offer.time, offer.step, offer.over], [longTimeLabel(LATER_TIME), true, false]);
  assert.equal((offer.children as El).props, v.card("ScheduleClient"));
  const card = v.card("ScheduleClient")!;
  assert.deepEqual([card.slot, card.email, card.bare], [LATER_TIME, "", true]);
  assert.equal(recallHer(v.posts[0].leadId as string, Date.now(), device)?.slot, LATER_TIME, "kept for her link");
  assert.deepEqual([v.posts.length, v.leads.length, v.layer.length], [1, 1, before], "her tap on a time sends nothing");
});

test("Change: the times again with hers marked, and her email is still there with the new one", async () => {
  const v = new Visit();
  await v.toScore([ALONE]);
  await v.pickTime();
  await v.call("ScheduleClient", "onEmail", "test@example.test");
  await v.call("CallOffer", "onChange");
  assert.deepEqual(bookingShown(v), TIMES_ONLY);
  assert.ok(v.card("ScoreReport"), "under her score");
  assert.deepEqual([v.card("TimePicker")!.picked, v.card("TimePicker")!.taken], [OPEN_TIME, false]);
  await v.call("TimePicker", "onPick", LATER_TIME);
  const card = v.card("ScheduleClient")!;
  assert.deepEqual([card.slot, card.email], [LATER_TIME, "test@example.test"]);
});

/** How often the page has asked for the call times. */
const timesRead = (v: Visit) => v.fetched.filter((u) => u === "/api/free-times").length;
/** Answers that are no list of times. */
const NO_LIST = [{ times: [], failed: true }, { times: [LATER_TIME], failed: true }, "down", {}, { times: "none" }] as const;

test("her time was taken before she paid: the times again without it, a line that says so, and the next pick goes on", async () => {
  // The list is asked for again and may still hold the time that is gone.
  const o: VisitOptions = { calendar: { times: [OPEN_TIME, LATER_TIME] } };
  const v = new Visit(o);
  await v.toScore([ALONE]);
  await v.pickTime();
  assert.equal(timesRead(v), 1);
  await v.call("ScheduleClient", "onTimeTaken");
  assert.equal(timesRead(v), 2, "asked for again, once");
  assert.deepEqual(bookingShown(v), TIMES_ONLY);
  const picker = v.card("TimePicker")!;
  assert.deepEqual([picker.taken, picker.picked, picker.times], [true, "", [LATER_TIME]]);
  assert.equal(recallHer(v.posts[0].leadId as string, Date.now(), device)?.slot, "", "not offered again on her link");
  await v.pickTime();
  assert.equal(v.card("ScheduleClient")!.slot, LATER_TIME);
  // It was the last one: nothing to pay for.
  o.calendar = { times: [LATER_TIME] };
  await v.call("ScheduleClient", "onTimeTaken");
  assert.equal(timesRead(v), 3);
  assert.deepEqual([v.card("TimePicker")!.state, v.card("ScheduleClient")], ["none", null]);
});

test("two times taken in a row: neither comes back, though the list still holds both", async () => {
  const third = new Date(Date.parse(LATER_TIME) + 86_400_000).toISOString();
  const v = new Visit({ calendar: { times: [OPEN_TIME, LATER_TIME, third] } });
  await v.toScore([ALONE]);
  for (const left of [[LATER_TIME, third], [third]]) {
    await v.pickTime();
    await v.call("ScheduleClient", "onTimeTaken");
    assert.deepEqual(v.card("TimePicker")!.times, left);
  }
});

test("while the payment opens her time cannot be changed, and it can again after", async () => {
  const v = new Visit();
  await v.toScore([ALONE]);
  await v.pickTime();
  for (const busy of [false, true, false]) {
    await v.call("ScheduleClient", "onBusy", busy);
    assert.equal(v.card("CallOffer")!.locked, busy);
  }
});

test("after a taken time the new list is the one she sees: a time that opened is in it, one that closed is not", async () => {
  const opened = new Date(Date.parse(LATER_TIME) + 86_400_000).toISOString();
  for (const [times, state] of [[[opened], "open"], [[LATER_TIME, opened], "open"], [[OPEN_TIME, opened], "open"], [[], "none"]] as const) {
    const o: VisitOptions = {};
    const v = new Visit(o);
    await v.toScore([ALONE]);
    await v.pickTime();
    o.calendar = { times };
    await v.call("ScheduleClient", "onTimeTaken");
    const picker = v.card("TimePicker")!;
    assert.deepEqual([picker.state, picker.times, picker.picked, picker.taken], [state, times.filter((t) => t !== OPEN_TIME), "", true], JSON.stringify(times));
    assert.equal(v.card("ScheduleClient"), null);
  }
});

test("after a taken time a failed read changes nothing: the times she had without it, and never a payment without a time", async () => {
  for (const calendar of [...NO_LIST, new Promise(() => {}) as unknown as Obj]) {
    const said = JSON.stringify(calendar);
    for (const [had, left, state] of [[[OPEN_TIME, LATER_TIME], [LATER_TIME], "open"], [[OPEN_TIME], [], "none"]] as const) {
      const o: VisitOptions = { calendar: { times: had } };
      const v = new Visit(o);
      await v.toScore([ALONE]);
      await v.pickTime();
      o.calendar = calendar as Obj | "down";
      await v.call("ScheduleClient", "onTimeTaken");
      assert.equal(timesRead(v), 2, said);
      assert.equal(v.card("ScheduleClient"), null, said);
      const picker = v.card("TimePicker")!;
      assert.deepEqual([picker.state, picker.times, picker.picked, picker.taken], [state, left, "", true], said);
      if (!left.length) continue;
      await v.pickTime();
      assert.equal(v.card("ScheduleClient")!.slot, LATER_TIME, said);
    }
  }
});

test("back on her link: the time she had is marked while it is open, and never used once it is not", async () => {
  for (const patternScore of [43, null]) {
    for (const [had, picked] of [[LATER_TIME, LATER_TIME], ["2026-12-01T05:30:00.000Z", ""], ["not a time", ""]]) {
      device = memory();
      rememberHer("dq_1_test", { slot: had }, Date.now(), device);
      const v = await onLink({ row: { found: true, patternScore }, samePhone: true });
      assert.deepEqual(bookingShown(v), TIMES_ONLY, had);
      assert.equal(v.card("TimePicker")!.picked, picked, had);
    }
  }
});

test("while the times are on their way there is nothing to pay", async () => {
  const v = new Visit({ calendar: new Promise(() => {}) as unknown as Obj });
  await v.toScore([ALONE]);
  assert.deepEqual([v.card("TimePicker")!.state, v.card("ScheduleClient")], ["loading", null]);
});

test("no free time in the calendar: her score and her answer, and nothing to pay", async () => {
  for (const her of [[ALONE], [SHARED, "Yes, I can bring them"], [NO_REPORT]]) {
    const v = new Visit({ calendar: { times: [] } });
    await v.toScore(her);
    assert.deepEqual([v.card("ScoreReport")!.mode, v.card("TimePicker")!.state, v.card("ScheduleClient")], ["book", "none", null], her.join(", "));
    assert.ok(v.card("AnswerBlock"));
    assert.deepEqual([v.posts.length, v.leads.length], [1, 1], "still a lead, still one Lead");
  }
  // On her link too, and after "Talk at home first."
  const back = await onLink({ row: { found: true, patternScore: 43 }, calendar: { times: [] } });
  assert.deepEqual([back.card("TimePicker")!.state, back.card("ScheduleClient")], ["none", null]);
  const alone = new Visit({ calendar: { times: [] } });
  await alone.toScore([SHARED, COMES_ALONE]);
  await alone.call("ScoreReport", "talkFirst");
  assert.deepEqual([alone.card("TimePicker")!.state, alone.card("ScheduleClient")], ["none", null]);
});

test("the times could not be read: no calendar, and she pays first and picks after", async () => {
  for (const calendar of [{ times: [], failed: true }, "down", {}, { times: "none" }, { times: ["not a time"] }] as const) {
    const visits = [new Visit({ calendar: calendar as Obj | "down" })];
    await visits[0].toScore([ALONE]);
    for (const patternScore of [43, null]) visits.push(await onLink({ calendar: calendar as Obj | "down", row: { found: true, patternScore } }));
    for (const v of visits) {
      const said = JSON.stringify(calendar);
      assert.equal(v.card("TimePicker"), null, said);
      assert.deepEqual(bookingShown(v), PAY_STEP, said);
      assert.deepEqual([v.card("ScheduleClient")!.slot, v.card("CallOffer")!.time], [undefined, undefined], said);
    }
  }
});

test("every time passed while the page was open: an old time is never paid for", async () => {
  const v = new Visit();
  await v.toScore([ALONE]);
  await v.call("TimePicker", "onNoneLeft");
  assert.deepEqual(bookingShown(v), PAY_STEP);
  assert.equal(v.card("ScheduleClient")!.slot, undefined);
});

test("paying first, and the calendar turns out full: the payment goes, and no open time is said in its place", async () => {
  // No list could be read, or every time in it has passed.
  for (const calendar of [...NO_LIST, undefined]) {
    const said = JSON.stringify(calendar);
    const v = new Visit({ calendar: calendar as Obj | "down" | undefined });
    await v.toScore([ALONE]);
    if (!calendar) await v.call("TimePicker", "onNoneLeft");
    assert.deepEqual(bookingShown(v), PAY_STEP, said);
    await v.call("ScheduleClient", "onNoPay", "no_times");
    assert.deepEqual([v.card("TimePicker")?.state, count(v, "ScheduleClient"), count(v, "CallOffer")], ["none", 0, 0], said);
    assert.equal(timesRead(v), 1, said);
  }
});

// ── "Talk at home first." ───────────────────────────────────────────────────

test("she can book and will come alone: her answer stands, and the times wait until she asks to book", async () => {
  for (const her of [...BUDGET_RANGES.map((range) => [range, SHARED, COMES_ALONE]), [SHARED, COMES_ALONE, NO_REPORT]]) {
    for (const calendar of [undefined, "down"] as const) {
      const v = new Visit({ calendar });
      await v.toScore(her);
      const shows = calendar ? PAY_STEP : TIMES_ONLY;
      assert.equal(v.posts[0].partnerOnCall, "no");
      assert.equal(v.card("ScoreReport")!.mode, "book");
      assert.ok(v.card("AnswerBlock"));
      assert.deepEqual([talkFirst(v), v.card("TimePicker"), v.card("ScheduleClient")], [true, null, null], her.join(", "));
      // "Change it" and back: still waiting.
      v.press(v.button("Change it"));
      v.press(v.button("Back"));
      assert.deepEqual([talkFirst(v), v.card("TimePicker"), v.card("ScheduleClient")], [true, null, null]);
      // Her press shows the booking, and it stays.
      await v.call("ScoreReport", "talkFirst");
      assert.deepEqual([talkFirst(v), ...bookingShown(v)], [false, ...shows]);
      v.press(v.button("Change it"));
      v.press(v.button("Back"));
      assert.deepEqual([talkFirst(v), ...bookingShown(v)], [false, ...shows]);
      assert.equal(v.leads.length, 1);
    }
  }
});

test("every other woman who can book sees the times straight away", async () => {
  for (const [her, stored] of BUDGET_RANGES.flatMap((range): [string[], string][] => [
    [[range, SHARED, "Yes, I can bring them"], "yes"],
    [[range, SHARED, "Not sure, I will try"], "unsure"],
    [[range, ALONE], ""],
  ])) {
    const v = new Visit();
    await v.toScore(her);
    assert.equal(v.posts[0].partnerOnCall, stored);
    assert.deepEqual([talkFirst(v), ...bookingShown(v)], [false, ...TIMES_ONLY], her.join(", "));
  }
});

test("a woman who cannot book is never asked it, and a fresh quiz asks again", async () => {
  for (const her of [[SHARED, COMES_ALONE, "Not right now"], [SHARED, COMES_ALONE, "Just exploring for now"]]) {
    const v = new Visit();
    await v.toScore(her);
    assert.equal(v.posts[0].partnerOnCall, "no");
    assert.deepEqual([talkFirst(v), v.card("TimePicker"), v.card("ScheduleClient")], [false, null, null], her.join(", "));
  }
  const v = new Visit();
  await v.toScore([SHARED, COMES_ALONE]);
  await v.call("ScoreReport", "talkFirst");
  const again = new Visit({ samePhone: true });
  await again.toScore([SHARED, COMES_ALONE]);
  assert.equal(talkFirst(again), true);
});

test("back on her link: the times straight away, whatever her row says about a partner, and nothing once she is booked", async () => {
  for (const [row, booked] of [[{}, false], [{ partnerOnCall: "no" }, false], [{ booked: true }, true]] as const) {
    const v = await onLink({ row: { found: true, patternScore: 43, ...row } });
    assert.equal(talkFirst(v), false);
    assert.deepEqual(bookingShown(v), booked ? NEITHER : TIMES_ONLY);
    assert.equal(await canPay(v), !booked);
  }
});

test("back on her link: \"You decide together\" follows the answer her phone kept, today's or one from before 28-Dec-2026", async () => {
  for (const [kept, together] of [[SHARED, true], [ALONE, false], [BUDGET_DISCUSS, true]] as const) {
    device = memory();
    rememberMoneyDecision(kept, Date.now(), device);
    const v = await onLink({ row: { found: true, patternScore: 43 }, samePhone: true });
    assert.equal(v.card("TimePicker")!.together, together, kept);
    assert.equal(talkFirst(v), false, kept);
  }
});

// ── The 4 books on the payment page ─────────────────────────────────────────

const ON = { on: true };
const count = (v: Visit, name: string) => v.all().filter((el) => typeof el.type === "function" && el.type.name === name).length;

test("the payment page stands once, with the books only on a clear yes", async () => {
  for (const [books, offered] of [[ON, true], ...[{ on: false }, { on: "true" }, { on: 1 }, {}, null, 500, "down", new Promise(() => {})].map((x) => [x, false])] as [unknown, boolean][]) {
    for (const calendar of [undefined, "down"] as const) {
      const v = new Visit({ books, calendar });
      await v.toScore([]);
      await v.pickTime();
      assert.deepEqual([count(v, "BookingPlace"), count(v, "CallOffer"), count(v, "ScheduleClient")], [1, 1, 1]);
      assert.equal(v.card("CallOffer")!.books, offered);
      assert.equal(v.fetched.filter((u) => u === "/api/books").length, 1);
    }
  }
});

test("the payment page knows whether she has a report, on her link from what this phone kept", async () => {
  for (const [report, noReport] of [["Yes, from the last 6 months", false], ["Yes, but it is older", false], [NO_REPORT, true]] as const) {
    const v = new Visit({ books: ON });
    await v.toScore([report]);
    await v.pickTime();
    assert.equal(v.card("CallOffer")!.noReport, noReport, report);
    const back = await onLink({ row: { found: true, patternScore: 43 }, samePhone: true });
    await back.pickTime();
    assert.equal(back.card("CallOffer")!.noReport, noReport, `${report}: kept on this device at the gate`);
  }
  const back = await onLink({ row: { found: true, patternScore: 43 } });
  await back.pickTime();
  assert.equal(back.card("CallOffer")!.noReport, false, "on her link, with nothing kept on this device");
});

test("no payment page: both not-nows, talk at home first, already booked", async () => {
  for (const her of [[BUDGET_NOT_NOW], ["Just exploring for now"], [SHARED, COMES_ALONE]]) {
    const v = new Visit({ books: ON });
    await v.toScore(her);
    assert.equal(await canPay(v), false, her.join());
    assert.equal(count(v, "CallOffer"), 0, her.join());
    assert.equal(v.fetched.includes("/api/books"), v.fetched.includes("/api/free-times"), "asked exactly when the times are");
  }
  for (const row of [{ booked: true }, { gate: "nurture_money" }, { gate: "nurture_timing" }]) {
    const v = await onLink({ row: { found: true, patternScore: 43, ...row }, books: ON });
    assert.equal(await canPay(v), false, JSON.stringify(row));
    assert.equal(count(v, "CallOffer"), 0, JSON.stringify(row));
  }
});

test("the pay step loses its button: the page stops selling, and with no open time her score says so", async () => {
  for (const why of ["not_for_me", "not_now", "booked", "no_times"]) {
    for (const calendar of [undefined, "down"] as const) {
      const v = new Visit({ books: ON, calendar });
      await v.toScore([]);
      await v.pickTime();
      await v.call("ScheduleClient", "onNoPay", why);
      const said = `${why}, calendar ${calendar}`;
      if (why === "no_times") {
        assert.equal(v.card("ScheduleClient"), null, said);
        assert.ok(v.card("ScoreReport"), said);
        assert.equal(v.card("TimePicker")?.state, "none", said);
        assert.equal(v.card("Shell")!.announce, "New times open soon.", said);
      } else {
        assert.equal(v.card("CallOffer")!.over, true, said);
        assert.equal(count(v, "ScheduleClient"), 1, "what the card says stays");
      }
    }
  }
});

test("a late yes: the books come only while she has not reached the booking card", async () => {
  for (const reached of [false, true]) {
    let say: (x: unknown) => void = () => {};
    const v = new Visit({ books: new Promise((r) => { say = r; }) });
    await v.toScore([]);
    await v.pickTime();
    assert.equal(v.card("CallOffer")!.books, false, "without them until the answer");
    if (reached) await v.call("BookingPlace", "onReach");
    say(ON);
    await v.settle();
    assert.equal(v.card("CallOffer")!.books, !reached);
  }
});

test("back on her link with no list of times: the payment waits for the books answer, and is drawn once", async () => {
  for (const row of [{ found: true, patternScore: 43 }, { found: true, patternScore: null }, "down"] as const) {
    for (const [answer, offered] of [[ON, true], [{ on: false }, false], ["down", false]] as const) {
      let say: (x: unknown) => void = () => {};
      const v = new Visit({ link: "dq_1_test", row, calendar: "down", books: new Promise((r) => { say = r; }) });
      assert.equal(v.fetched.filter((u) => u === "/api/books").length, 1, "asked as the link opens");
      await v.settle();
      await v.settle();
      assert.deepEqual(bookingShown(v), NEITHER, "not drawn before the answer");
      say(answer);
      await v.settle();
      assert.deepEqual([count(v, "ScheduleClient"), v.card("CallOffer")!.books], [1, offered], JSON.stringify([row, answer]));
      assert.equal(v.fetched.filter((u) => u === "/api/books").length, 1);
    }
  }
});

test("a new pick or a new number after the page stopped selling: it sells again", async () => {
  for (const why of ["not_for_me", "not_now"]) {
    const v = new Visit({ books: ON });
    await v.toScore([]);
    await v.pickTime();
    await v.call("ScheduleClient", "onNoPay", why);
    await v.call("CallOffer", "onChange");
    v.press(v.button("Change it"));
    v.type("gate-phone", "9000000002");
    await v.submit();
    assert.equal(await canPay(v), true);
    assert.deepEqual([count(v, "CallOffer"), v.card("CallOffer")!.over], [1, false], why);
  }
});

test("the books send nothing: the same events, Lead and post with them as without them", async () => {
  const sent = [];
  for (const books of [ON, { on: false }]) {
    const v = new Visit({ books });
    await v.toScore([]);
    await v.pickTime();
    assert.doesNotMatch(JSON.stringify([v.layer, v.leads, v.posts]), /book_|books|offer/i);
    sent.push([v.layer.map((e) => e.event), v.leads.length, Object.keys(v.posts[0])]);
  }
  assert.deepEqual(sent[0], sent[1]);
});
