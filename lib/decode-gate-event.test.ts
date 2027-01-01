/**
 * The dataLayer event for a woman the /decode quiz does not offer a call.
 *
 * Two answers lead there: "Not right now" to the budget question, and "Just
 * exploring for now" to the timing question (lib/decode-gate.ts). Both give the one event
 * `decode_gate_nurture`, so the dataLayer says that she was not offered a call
 * and never which answer it was.
 *
 * app/decode/DecodeQuiz.tsx is RUN here, as in lib/decode-quiz-walk.test.ts:
 * TypeScript turns it into JavaScript, its hooks come from the small runtime
 * below, its lib/ imports are the real files, and everything it would send is
 * a stand-in that records.
 *
 * Every number here is made up. Run: `npm test`
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { BUDGET_NOT_NOW } from "./budget-answers.ts";
import { NURTURE_TIMING_ANSWERS } from "./decode-gate.ts";
import { HER_QUESTIONS, herQuestion } from "./her-question.ts";

const root = join(import.meta.dirname, "..");
const SOURCE = readFileSync(join(root, "app/decode/DecodeQuiz.tsx"), "utf8");
type Obj = Record<string, unknown>;
type El = { type: unknown; props: Obj };

// ── The quiz as a module node can load ──────────────────────────────────────

const HOOKS = ["useCallback", "useEffect", "useLayoutEffect", "useRef", "useState", "useSyncExternalStore"];
const STUBS: Record<string, string> = {
  react: HOOKS.map((h) => `export const ${h} = (...x) => globalThis.__gate.${h}(...x);`).join("\n") + "\nexport const useEffectEvent = (fn) => fn;",
  "@/app/lib/analytics":
    "let n = 0; export const generateEventId = (name) => `${name}_${++n}`; export const markOwnerDevice = () => {}; export const trackLead = () => {};" +
    "export const pushDL = (e) => globalThis.__gate.layer.push(e);",
  "@/app/lib/clarity": "export const clarityTag = () => {};",
  "@/app/components/tracking/UserIdentityTracker": "export const persistUserIdentity = () => {};",
  "@/lib/tracking": 'export const getUtmParams = () => ({}); export const getFbclid = () => ""; export const getVisitorId = () => ""; export const getFbc = () => ""; export const getFbp = () => "";',
  "@/app/components/TurnstileWidget":
    "export const useTurnstile = () => globalThis.__gate.bot; export const TurnstileBox = () => null; export const loadTurnstile = async () => null;" +
    "export const postWithBotCheck = async () => Response.json({ ok: true }); export const leadCounted = async () => true;",
  "@/app/components/VideoTestimonial": 'export const STORIES = [{ id: "kshama", src: "https://example.test/k.mp4" }];',
  "./ScoreReport": 'export default function ScoreReport() {} export function BookingPlace() {} export const COACHING_LINE = "";',
  "./AnswerBlock": "export default function AnswerBlock() {}",
  "./TimePicker": "export default function TimePicker() {}",
  "@/app/components/CallOffer": "export default function CallOffer() {}",
  "@/app/schedule/ScheduleClient": "export default function ScheduleClient() {}",
  "./DecodeQuiz.module.css": "export default new Proxy({}, { get: (_, k) => String(k) });",
};

const requireFromRoot = createRequire(join(root, "package.json"));
const urlOf = (spec: string): string =>
  spec in STUBS ? `data:text/javascript,${encodeURIComponent(STUBS[spec])}`
  : spec === "./first-question" ? pathToFileURL(join(root, "app/decode/first-question.ts")).href
  : pathToFileURL(/^@\/(app\/)?lib\//.test(spec) ? join(root, `${spec.slice(2)}.ts`) : requireFromRoot.resolve(spec)).href;
const js = ts
  .transpileModule(SOURCE, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
  .outputText.replace(/(from\s+|import\s+)(["'])([^"'\n]+)\2;/g, (_, kw, q, spec) => `${kw}${q}${urlOf(spec)}${q};`);
const DecodeQuiz: (p: { autostart: boolean }) => unknown = (await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`)).default;

// ── One visit ───────────────────────────────────────────────────────────────

let clock = 10_000;
mock.method(performance, "now", () => clock);

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

/** The one open call time, always ahead of the clock. */
const OPEN_TIME = new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + 2 * 86_400_000).toISOString();

type Effect = { deps?: unknown[]; stop?: unknown };
const same = (x?: unknown[], y?: unknown[]) => !!x && !!y && x.length === y.length && x.every((v, n) => Object.is(v, y[n]));

/** `link` and `row`: she came back on her link, and what her row says.
 *  `device`: the storage of the phone in use. */
type VisitOptions = { link?: string; row?: Obj; device?: ReturnType<typeof memory> };

class Visit {
  layer: Obj[] = [];
  bot = { enabled: false };
  private cells: unknown[] = []; private at = 0; private dirty = false; private due: (() => void)[] = [];
  private timers = new Map<number, () => void>(); private made = 0;
  private tree: unknown = null;

  constructor({ link, row = {}, device = memory() }: VisitOptions = {}) {
    const g = globalThis as Obj;
    g.__gate = this;
    g.window = {
      location: { search: link ? `?leadId=${link}` : "", pathname: "/decode/quiz", hash: "" }, history: { state: null, replaceState() {} },
      localStorage: device, sessionStorage: memory(), scrollY: 0,
      matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
      setTimeout: (fn: () => void) => { this.timers.set(++this.made, fn); return this.made; },
      clearTimeout: (t: number) => { this.timers.delete(t); },
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    };
    g.document = { getElementById: () => this.node() };
    g.fetch = async (url: string) => ({
      ok: true,
      json: async () => (url.startsWith("/api/lead-status") ? row : url === "/api/free-times" ? { times: [OPEN_TIME] } : {}),
    });
    this.render();
  }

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
    const [, cell] = this.cell<Effect>(() => ({}));
    if (cell.deps && same(cell.deps, deps)) return;
    cell.deps = deps;
    this.due.push(() => { if (typeof cell.stop === "function") cell.stop(); cell.stop = fn(); });
  }
  useLayoutEffect(fn: () => unknown, deps?: unknown[]) { this.useEffect(fn, deps); }
  useSyncExternalStore(_: unknown, get: () => unknown) { return get(); }

  private render() {
    let rounds = 0;
    do {
      assert.ok(++rounds < 50, "the quiz never settles");
      this.dirty = false; this.at = 0;
      this.tree = DecodeQuiz({ autostart: true });
      for (const el of this.all()) if (el.props.ref) (el.props.ref as { current: unknown }).current = this.node();
      for (const run of this.due.splice(0)) run();
    } while (this.dirty);
  }
  /** A page element, as far as the quiz touches one. */
  private node(): Obj {
    return {
      getBoundingClientRect: () => ({ top: 0 }), scrollIntoView() {}, focus() {}, replaceChildren() {}, remove() {}, setAttribute() {},
      animate: () => ({}), cloneNode: () => this.node(), querySelectorAll: () => [], querySelector: () => ({ focus() {} }),
    };
  }
  /** Lets everything asynchronous and every timer come in. */
  async settle() {
    for (let n = 0; n < 20; n++) await new Promise((r) => setImmediate(r));
    this.render();
  }

  private all(): El[] { return this.under(this.tree); }
  private under(at: unknown): El[] {
    if (Array.isArray(at)) return at.flatMap((x) => this.under(x));
    if (!at || typeof at !== "object" || !("props" in at)) return [];
    const el = at as El;
    // `below`: the answer and the open times, handed to the score card as a prop.
    return [el, ...this.under(el.props.children), ...this.under(el.props.below)];
  }
  private text(at: unknown): string {
    if (Array.isArray(at)) return at.map((x) => this.text(x)).join("");
    if (typeof at === "string" || typeof at === "number") return String(at);
    return at && typeof at === "object" && "props" in at ? this.text((at as El).props.children) : "";
  }
  private one(ok: (el: El) => boolean, what: string): El {
    const el = this.all().find(ok);
    assert.ok(el, `not on the screen: ${what}`);
    return el;
  }
  shows(name: string): boolean {
    return this.all().some((el) => typeof el.type === "function" && el.type.name === name);
  }

  /** The booking on the screen, as far as she has come. */
  get booking(): string[] { return ["TimePicker", "BookingPlace", "ScheduleClient"].filter((name) => this.shows(name)); }
  /** Taps the open time under her score. */
  async pickTime() {
    const { props } = this.one((el) => typeof el.type === "function" && el.type.name === "TimePicker", "the times");
    assert.deepEqual([props.state, props.times], ["open", [OPEN_TIME]]);
    (props.onPick as (iso: string) => void)(OPEN_TIME);
    await this.settle();
  }

  /** Every question to her score: her answer where she has one, else the first. */
  async toScore(her: readonly string[]) {
    const given = new Set<string>();
    for (let n = 0; n < 20; n++) {
      const options = this.all().filter((el) => "data-opt" in el.props);
      if (!options.length) break;
      const hers = her.find((x) => options.some((el) => this.text(el).includes(x)));
      if (hers) given.add(hers);
      const option = hers ? options.find((el) => this.text(el).includes(hers)) : options[0];
      clock += 1000; // past the guard against a double tap
      (option!.props.onClick as (e: Obj) => void)({ detail: 1, preventDefault() {} });
      this.render();
      clock += 2000;
      for (const [t, fn] of [...this.timers]) if (this.timers.delete(t)) fn();
      this.render();
    }
    assert.deepEqual(her.filter((x) => !given.has(x)), [], "never offered to her");
    const set = (id: string, target: Obj) => {
      (this.one((el) => el.props.id === id, `#${id}`).props.onChange as (e: Obj) => void)({ target });
      this.render();
    };
    set("gate-name", { value: "Test" }); set("gate-phone", { value: "9000000001" });
    (this.one((el) => el.type === "form", "the gate").props.onSubmit as (e: Obj) => void)({ preventDefault() {} });
    await this.settle();
    assert.ok(this.shows("ScoreReport"), "her score is showing");
  }
}

const MONEY = [BUDGET_NOT_NOW];
const CAN_START = "This week";
const names = (v: Visit) => v.layer.map((e) => String(e.event));
const gateEvents = (v: Visit) => v.layer.filter((e) => /nurture/.test(String(e.event)));
/** Words that would say which answer kept the call from her. */
const ANSWER_WORDS = /money|budget|timing|price|afford|invest|pay|month|explor|not_?(right_?)?now/i;

// ── The event ───────────────────────────────────────────────────────────────

test("not now for money and not now for timing give the same dataLayer, event for event", async () => {
  const money = new Visit();
  await money.toScore(MONEY);
  assert.deepEqual(gateEvents(money), [{ event: "decode_gate_nurture" }], "once, with nothing beside the name");
  assert.deepEqual(money.booking, [], "she is not offered the call");
  for (const answer of NURTURE_TIMING_ANSWERS) {
    const timing = new Visit();
    await timing.toScore([answer]);
    assert.deepEqual(timing.layer, money.layer, answer);
    assert.deepEqual(timing.booking, [], answer);
  }
  const both = new Visit();
  await both.toScore([...MONEY, NURTURE_TIMING_ANSWERS[0]]);
  assert.deepEqual(both.layer, money.layer, "both answers");
  assert.deepEqual(both.booking, []);
});

test("a woman who can book gives no gate event, under her score and on the payment page", async () => {
  for (const start of [CAN_START, "In a month or two"]) {
    const v = new Visit();
    await v.toScore([start]);
    assert.deepEqual(v.booking, ["TimePicker"], "she is offered the call");
    assert.deepEqual(gateEvents(v), [], start);
    await v.pickTime();
    assert.deepEqual(v.booking, ["BookingPlace", "ScheduleClient"], "and pays for the time she picked");
    assert.deepEqual(gateEvents(v), [], start);
  }
});

test("her question and her time are in no push, and each question of hers gives the same dataLayer", async () => {
  const layers: Obj[][] = [];
  for (const { stored, ask } of HER_QUESTIONS) {
    const v = new Visit();
    await v.toScore([ask, CAN_START]);
    await v.pickTime();
    const sent = JSON.stringify(v.layer);
    for (const hers of [stored, ask, OPEN_TIME]) assert.ok(!sent.includes(hers), hers);
    assert.equal(herQuestion(stored)?.ask, ask);
    layers.push(v.layer);
  }
  for (const layer of layers) assert.deepEqual(layer, layers[0]);
});

test("back on her link: one event whatever her row and her phone say, and none once she has booked", async () => {
  const back = async (row: Obj, onPhone?: string) => {
    const device = memory();
    if (onPhone) device.setItem("decode_gate_outcome", JSON.stringify({ leadId: "dq_1_a", outcome: onPhone }));
    const v = new Visit({ link: "dq_1_a", row: { found: true, patternScore: 43, ...row }, device });
    await v.settle();
    return v;
  };
  const money = await back({ gate: "nurture_money" });
  assert.deepEqual(money.layer, [{ event: "decode_gate_nurture" }]);
  assert.deepEqual((await back({ gate: "nurture_timing" })).layer, money.layer);
  // The phone kept one reason and her row holds the other.
  assert.deepEqual((await back({ gate: "nurture_money" }, "nurture_timing")).layer, money.layer);
  for (const gate of ["nurture_money", "nurture_timing"]) {
    assert.deepEqual((await back({ gate, booked: true, sessionDate: "2 Dec 2026, 11:00" })).layer, [], `${gate}, already booked`);
  }
  assert.deepEqual((await back({ gate: "eligible" })).layer, []);
});

test("no dataLayer event name in the quiz says money, budget or timing", async () => {
  const written = [...SOURCE.matchAll(/pushDL\(\{\s*event:\s*([^,}]+?)\s*[,}]/g)].map((m) => m[1]);
  assert.equal(written.length, [...SOURCE.matchAll(/\bpushDL\((?!\))/g)].length, "every push names its event first");
  for (const name of written) {
    assert.match(name, /^"[a-z_]+"$/, `${name}: a fixed name, never one built from an answer`);
    assert.doesNotMatch(name, ANSWER_WORDS);
  }
  for (const her of [MONEY, [NURTURE_TIMING_ANSWERS[0]], [CAN_START]]) {
    const v = new Visit();
    await v.toScore(her);
    for (const name of names(v)) assert.doesNotMatch(name, ANSWER_WORDS);
  }
});
