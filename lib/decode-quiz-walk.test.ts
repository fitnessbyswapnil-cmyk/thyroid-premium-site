/**
 * A woman walks through the real /decode quiz, tap by tap.
 *
 * app/decode/DecodeQuiz.tsx is RUN here, not read: TypeScript turns it into
 * JavaScript (as lib/score-screen.test.ts does), its hooks come from the small
 * runtime below, and its lib/ imports are the real files. What it would send
 * (the post, Lead, the dataLayer) and the three cards it hands over to
 * (ScoreReport, NextSteps, ScheduleClient) are stand-ins that record.
 *
 * What it holds:
 *  - the gate sends nothing at all without her tick, and says so by the box;
 *  - "Change it" is for the number only: Back is her score, and a second
 *    submission is the same lead, the same answers and no second Lead;
 *  - whatever she can invest, "Can you bring them onto the call?" follows a
 *    shared decision, once, and nothing else; only "Not right now" and a late
 *    start keep the call times from her;
 *  - "Talk at home first." is asked only of a woman who can book and said she
 *    will come alone, and hides the booking until she asks for the times.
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
  "./ScoreReport": 'export default function ScoreReport() {} export function NextSteps() {} export const COACHING_LINE = "";',
  "@/app/schedule/ScheduleClient": "export default function ScheduleClient() {}",
  "./DecodeQuiz.module.css": "export default new Proxy({}, { get: (_, k) => String(k) });",
};

async function loadQuiz(): Promise<(p: { autostart?: boolean }) => El | null> {
  const requireFromRoot = createRequire(join(root, "package.json"));
  const resolve = (spec: string): string => {
    if (spec in STUBS) return `data:text/javascript,${encodeURIComponent(STUBS[spec])}`;
    if (!spec.startsWith("@/lib/")) return pathToFileURL(requireFromRoot.resolve(spec)).href;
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
 *  `times`: the open call times the calendar has. */
type VisitOptions = { bot?: boolean; reduced?: boolean; link?: string; row?: Obj; samePhone?: boolean; times?: string[] };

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
    const g = globalThis as Obj;
    g.__walk = this;
    g.window = {
      location: { search: o.link ? `?leadId=${o.link}` : "", pathname: "/decode/quiz", hash: "" }, history: { state: null, replaceState() {} },
      localStorage: device, sessionStorage: memory(), scrollY: 0,
      matchMedia: () => ({ matches: o.reduced ?? true, addEventListener() {}, removeEventListener() {} }),
      setTimeout: (fn: () => void, ms = 0) => { this.timers.set(++this.made, { fn, at: clock + ms }); return this.made; },
      clearTimeout: (t: number) => { this.timers.delete(t); },
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    };
    g.fetch = async (url: string) => {
      this.fetched.push(url);
      return { ok: true, json: async () => (url === "/api/free-times" ? { times: o.times ?? [] } : url.startsWith("/api/lead-status") ? (o.row ?? {}) : {}) };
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
    // `under` is the line the quiz hands to the score screen ("Change it").
    return [el, ...this.under(el.props.children), ...this.under(el.props.under)];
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
  /** The three cards after the score, by component name. */
  card(name: string): Obj | null {
    return this.all().find((el) => typeof el.type === "function" && el.type.name === name)?.props ?? null;
  }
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
  tap(label: string) {
    const option = this.options.find((el) => this.text(el).includes(label));
    assert.ok(option, `"${label}" is not an answer to "${this.ask}"`);
    this.press(option);
    this.wait();
  }
  /** Answers every question on the way to the gate: her answer, or the first
   *  one. Every answer of hers must have been offered. */
  answerAll(her: string[]) {
    const given = new Set<string>();
    for (let n = 0; n < 20 && this.options.length; n++) {
      const labels = this.options.map((el) => this.text(el));
      const hers = her.find((x) => labels.some((l) => l.includes(x)));
      if (hers) given.add(hers);
      this.asked.push(this.ask);
      this.tap(hers ?? labels[0].replace(/^\d/, ""));
    }
    assert.equal(this.ask, "Where should I send your score?");
    assert.deepEqual(her.filter((x) => !given.has(x)), [], "never offered to her");
  }
  type(id: string, value: string) { (this.id(id).props.onChange as (e: Obj) => void)({ target: { value } }); this.render(); }
  tick(checked: boolean) { (this.id("gate-agree").props.onChange as (e: Obj) => void)({ target: { checked } }); this.render(); }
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
    this.type("gate-name", "Test"); this.type("gate-phone", "9000000001"); this.tick(true);
    await this.submit();
    if (this.o.reduced === false) this.wait();
    assert.ok(this.card("ScoreReport"), "her score is showing");
  }
}

const BUDGET = "If the call gives you a clear roadmap, how much can you invest in your coaching?";
const DECISION = "If you decide to go ahead, are you the one who decides about the money?";
const TIMING = "If we find your blocker, when would you want to start?";
const SHARED = "No, I need to discuss it with my spouse or family";
const ALONE = "Yes, I decide on my own";
const COMES_ALONE = "No, I will come alone";
const TICK_ERROR = "Please tick the box above to see your score.";

// ── The gate's box ──────────────────────────────────────────────────────────

test("without her tick the button can be tapped, nothing is sent, and the line by the box says why", async () => {
  for (const bot of [false, true]) {
    const v = new Visit({ bot });
    v.answerAll([]);
    v.type("gate-name", "Test"); v.type("gate-phone", "9000000001");
    assert.deepEqual(v.alerts, [], "no message before she taps");
    const before = v.layer.length;
    await v.submit();
    await v.submit();
    assert.deepEqual([v.posts, v.leads, v.identities], [[], [], []], "no post, no Lead, no identity");
    assert.equal(v.layer.length, before, "no event");
    assert.deepEqual(v.fetched, ["/api/free-times"], "the public call times are the only read");
    assert.equal(device.getItem("decode_gate_outcome"), null);
    assert.equal(v.ask, "Where should I send your score?", "she is still at the gate");
    // The words, their place, and what a screen reader is told.
    assert.deepEqual(v.alerts, [TICK_ERROR]);
    const order = v.all().map((el) => el.props.id ?? el.props.type);
    assert.ok(order.indexOf("gate-agree") < order.indexOf("gate-agree-error") && order.indexOf("gate-agree-error") < order.indexOf("submit"), "under the box, over the button");
    assert.equal(v.id("gate-agree").props["aria-invalid"], true);
    assert.equal(v.id("gate-agree").props["aria-describedby"], "gate-agree-error");
    assert.equal(v.focused, "#gate-agree");
    // Her tick takes the message away, and the same button then sends once.
    v.tick(true);
    assert.deepEqual(v.alerts, []);
    assert.equal(v.id("gate-agree").props["aria-invalid"], undefined);
    assert.equal(v.id("gate-agree").props["aria-describedby"], undefined);
    await v.submit();
    assert.deepEqual([v.posts.length, v.leads.length], [1, 1]);
    assert.equal(v.posts[0].consent, true);
    assert.equal(v.posts[0].leadEventId, v.leads[0].id, "one Lead id, handed to both legs");
  }
});

test("several things wrong: the box is asked for first, then her name, then her number, one message at a time", async () => {
  const v = new Visit();
  v.answerAll([]);
  await v.submit();
  assert.deepEqual(v.alerts, [TICK_ERROR]);
  v.tick(true);
  await v.submit();
  assert.deepEqual(v.alerts, ["Please enter your name"]);
  v.type("gate-name", "Test"); v.type("gate-phone", "90000");
  await v.submit();
  assert.deepEqual(v.alerts, ["Please check the number. It should be your 10-digit WhatsApp number."]);
  v.tick(false);
  await v.submit();
  assert.deepEqual(v.alerts, [TICK_ERROR], "the box's message replaces the number's");
  assert.deepEqual([v.posts, v.leads, v.identities], [[], [], []]);
});

test("while it is sending, neither the button nor Back can be pressed", async () => {
  const v = new Visit();
  v.answerAll([]);
  v.type("gate-name", "Test"); v.type("gate-phone", "9000000001"); v.tick(true);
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
    const score = v.card("ScoreReport")!; const card = v.card("ScheduleClient")!;
    v.press(v.button("Change it"));
    assert.equal(v.ask, "Where should I send your score?");
    // A half-typed number she does not send, once refused, once not.
    v.type("gate-name", "Someone"); v.type("gate-phone", "90000");
    await v.submit();
    assert.equal(v.alerts.length, 1);
    v.press(v.button("Back"));
    assert.equal(v.options.length, 0, "no question opened");
    const back = v.card("ScoreReport");
    assert.ok(back, "her score, with no reading beat in between");
    for (const k of ["score100", "hits", "mode"]) assert.equal(back[k], score[k], k);
    assert.deepEqual(v.card("ScheduleClient")!.initial, card.initial, "the booking card holds what she sent");
    assert.deepEqual(card.initial, { name: "Test", phone: "9000000001" });
    assert.equal(v.card("ScheduleClient")!.existingLeadId, v.posts[0].leadId);
    assert.deepEqual([v.posts.length, v.leads.length], [1, 1], "Back sends nothing");
    // And again: the message is gone and the number she sent is in the field.
    v.press(v.button("Change it"));
    assert.deepEqual(v.alerts, []);
    assert.equal(v.id("gate-phone").props.value, "9000000001");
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
      assert.equal(!!v.card("ScheduleClient"), gate === "eligible", "the same screen as before");
    }
  }
});

test("a sent quiz leaves no taps on the phone to reopen; a fresh quiz is allowed, as a new lead", async () => {
  const v = new Visit();
  v.answerAll([]);
  assert.ok(device.getItem(PROGRESS_KEY), "kept while she is answering");
  v.type("gate-name", "Test"); v.type("gate-phone", "9000000001"); v.tick(true);
  await v.submit();
  assert.equal(device.getItem(PROGRESS_KEY), null);
  v.press(v.button("Change it"));
  assert.equal(device.getItem(PROGRESS_KEY), null, "a reload here has nothing to reopen");
  const again = new Visit({ samePhone: true });
  assert.equal(again.ask, "How long has your weight been stuck?");
  await again.toScore([]);
  assert.notEqual(again.posts[0].leadId, v.posts[0].leadId);
});

const talkFirst = (v: Visit) => typeof v.card("ScoreReport")!.talkFirst === "function";
/** Everything under the score that belongs to the booking. */
const bookingShown = (v: Visit) => [!!v.card("NextSteps"), !!v.card("ScheduleClient")];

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
      assert.equal(v.card("ScoreReport")!.together, true);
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
    assert.equal(v.card("ScoreReport")!.together, false);
    assert.equal(recallMoneyDecision(undefined, device), ALONE);
  }
});

test("each range with each start time: only the start time decides whether she sees the call times", async () => {
  const times = ["2027-01-02T05:30:00.000Z"];
  for (const range of BUDGET_RANGES) {
    for (const [start, books] of [["This week", true], ["This month", true], ["In a month or two", false], ["Just exploring for now", false]] as const) {
      const v = new Visit({ times });
      await v.toScore([range, start]);
      const said = `${range}, ${start}`;
      assert.deepEqual([v.posts[0].budget, v.posts[0].timing], [range, start]);
      assert.equal(v.posts[0].gateOutcome, books ? "eligible" : "nurture_timing", said);
      const score = v.card("ScoreReport")!;
      assert.equal(score.mode, books ? "book" : "later", said);
      assert.deepEqual(score.times, books ? times : [], said);
      assert.equal(v.fetched.includes("/api/free-times"), books, said);
      assert.deepEqual(bookingShown(v), [books, books], said);
      assert.deepEqual([v.posts.length, v.leads.length], [1, 1], "one lead, one Lead, either way");
    }
  }
});

test("Not right now: her score and no call times, whenever she wants to start and whoever decides", async () => {
  for (const start of ["This week", "This month", "In a month or two", "Just exploring for now"]) {
    for (const who of [ALONE, SHARED]) {
      const v = new Visit({ times: ["2027-01-02T05:30:00.000Z"] });
      await v.toScore([BUDGET_NOT_NOW, who, start]);
      const said = `${who}, ${start}`;
      assert.deepEqual([v.posts[0].budget, v.posts[0].gateOutcome], [BUDGET_NOT_NOW, "nurture_money"], said);
      const score = v.card("ScoreReport")!;
      assert.equal(typeof score.score100, "number");
      assert.equal(score.mode, "plain", said);
      assert.deepEqual(score.times, [], said);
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

// ── "Talk at home first." ───────────────────────────────────────────────────

test("she can book and will come alone: the booking waits until she asks for the times", async () => {
  for (const her of [...BUDGET_RANGES.map((range) => [range, SHARED, COMES_ALONE]), [SHARED, COMES_ALONE, "No, I have not done one"]]) {
    const v = new Visit();
    await v.toScore(her);
    assert.equal(v.posts[0].partnerOnCall, "no");
    assert.equal(v.card("ScoreReport")!.mode, "book");
    assert.equal(talkFirst(v), true, her.join(", "));
    assert.deepEqual(bookingShown(v), [false, false]);
    // "Change it" and back: still waiting.
    v.press(v.button("Change it"));
    v.press(v.button("Back"));
    assert.deepEqual([talkFirst(v), ...bookingShown(v)], [true, false, false]);
    // Her press shows the booking, and it stays.
    (v.card("ScoreReport")!.talkFirst as () => void)();
    await v.settle();
    assert.deepEqual([talkFirst(v), ...bookingShown(v)], [false, true, true]);
    v.press(v.button("Change it"));
    v.press(v.button("Back"));
    assert.deepEqual([talkFirst(v), ...bookingShown(v)], [false, true, true]);
    assert.equal(v.leads.length, 1);
  }
});

test("every other woman who can book sees the booking straight away", async () => {
  for (const [her, stored] of BUDGET_RANGES.flatMap((range): [string[], string][] => [
    [[range, SHARED, "Yes, I can bring them"], "yes"],
    [[range, SHARED, "Not sure, I will try"], "unsure"],
    [[range, ALONE], ""],
  ])) {
    const v = new Visit();
    await v.toScore(her);
    assert.equal(v.posts[0].partnerOnCall, stored);
    assert.deepEqual([talkFirst(v), ...bookingShown(v)], [false, true, true], her.join(", "));
  }
});

test("a woman who cannot book is never asked it, and a fresh quiz asks again", async () => {
  for (const her of [[SHARED, COMES_ALONE, "Not right now"], [SHARED, COMES_ALONE, "In a month or two"]]) {
    const v = new Visit();
    await v.toScore(her);
    assert.equal(v.posts[0].partnerOnCall, "no");
    assert.deepEqual([talkFirst(v), ...bookingShown(v)], [false, false, false], her.join(", "));
  }
  const v = new Visit();
  await v.toScore([SHARED, COMES_ALONE]);
  (v.card("ScoreReport")!.talkFirst as () => void)();
  await v.settle();
  const again = new Visit({ samePhone: true });
  await again.toScore([SHARED, COMES_ALONE]);
  assert.equal(talkFirst(again), true);
});

test("back on her link: the booking as today, whatever her row says about a partner", async () => {
  for (const [row, booked] of [[{ patternScore: 43 }, false], [{ patternScore: 43, partnerOnCall: "no" }, false], [{ patternScore: 43, booked: true }, true]] as const) {
    const v = new Visit({ link: "dq_1_test", row });
    await v.settle();
    assert.equal(talkFirst(v), false);
    assert.deepEqual(bookingShown(v), booked ? [false, false] : [true, true]);
  }
});

test("back on her link: \"You decide together\" follows the answer her phone kept, today's or one from before 28-Dec-2026", async () => {
  for (const [kept, together] of [[SHARED, true], [ALONE, false], [BUDGET_DISCUSS, true]] as const) {
    device = memory();
    rememberMoneyDecision(kept, Date.now(), device);
    const v = new Visit({ link: "dq_1_test", row: { patternScore: 43 }, samePhone: true });
    await v.settle();
    assert.equal(v.card("ScoreReport")!.together, together, kept);
    assert.deepEqual([talkFirst(v), ...bookingShown(v)], [false, true, true], kept);
  }
});
