/**
 * The "Meta test events" card on the desk (app/admin/MetaTestCard.tsx).
 *
 * The card is RUN here, not only read: TypeScript turns it into JavaScript, its
 * hooks come from the small runtime below, and the server's answers are
 * stand-ins. Every code here is made up.
 */
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as tokens from "../app/admin/tokens.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const source = read("app/admin/MetaTestCard.tsx");

// 1 Jan 2027, 12:15 pm in India: a code saved now works until 2 Jan, 12:15 pm.
const NOW = Date.UTC(2027, 0, 1, 6, 45);
const HOUR = 60 * 60 * 1000;
const CODE = "TEST00000";

type Props = Record<string, unknown> & { children?: unknown };
type El = { type: string; props: Props };
type Call = { method: string; key: string; body: unknown };
type Answer = { status?: number; body: unknown };

const isEl = (n: unknown): n is El => typeof n === "object" && n !== null && "type" in n && "props" in n;
const walk = (n: unknown): El[] =>
  Array.isArray(n) ? n.flatMap(walk) : isEl(n) ? [n, ...walk(n.props.children)] : [];
const textOf = (n: unknown): string =>
  Array.isArray(n) ? n.map(textOf).join("") : isEl(n) ? textOf(n.props.children) : typeof n === "string" || typeof n === "number" ? String(n) : "";

/** Mounts the card. `answer` is asked for each request; a promise it returns may be held open. */
function mount(answer: (c: Call) => Answer | Promise<Answer>) {
  const calls: Call[] = [];
  const slots: unknown[] = [];
  let at = 0;
  let dirty = false;
  let tree: unknown = null;
  let effects: (() => void)[] = [];
  const slot = <T,>(first: () => T) => {
    const i = at++;
    if (!(i in slots)) slots[i] = first();
    return { get: () => slots[i] as T, set: (v: T) => { slots[i] = v; } };
  };
  const same = (a: unknown[] | undefined, b: unknown[]) => a !== undefined && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    useState<T>(first: T | (() => T)) {
      const s = slot<T>(() => (typeof first === "function" ? (first as () => T)() : first));
      return [s.get(), (v: T) => { s.set(v); dirty = true; }];
    },
    useRef: <T,>(v: T) => slot(() => ({ current: v })).get(),
    useCallback<T>(fn: T, deps: unknown[]) {
      const s = slot<{ fn: T; deps?: unknown[] }>(() => ({ fn }));
      if (!same(s.get().deps, deps)) s.set({ fn, deps });
      return s.get().fn;
    },
    useEffect(fn: () => void | (() => void), deps: unknown[]) {
      const s = slot<{ deps?: unknown[]; stop?: void | (() => void) }>(() => ({}));
      if (same(s.get().deps, deps)) return;
      effects.push(() => { s.get().stop?.(); s.set({ deps, stop: fn() }); });
    },
  };
  const jsx = (type: string, props: Props): El => ({ type, props });
  const modules: Record<string, unknown> = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "./adminKey": { readAdminKey: () => "stored-key" },
    "./tokens": tokens,
  };
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exported: { MetaTestCard?: (p: unknown) => unknown } = {};
  const listeners = new Set<() => void>();
  new Function("require", "exports", "fetch", "document", js)(
    (name: string) => {
      assert.ok(name in modules, `the card loads ${name}`);
      return modules[name];
    },
    exported,
    async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
      assert.equal(url, "/api/admin/meta-test-code");
      const call = { method: init.method, key: init.headers["x-admin-key"], body: init.body ? JSON.parse(init.body) : undefined };
      calls.push(call);
      const a = await answer(call);
      return { ok: (a.status ?? 200) < 400, status: a.status ?? 200, json: async () => a.body };
    },
    { addEventListener: (_: string, f: () => void) => listeners.add(f), removeEventListener: (_: string, f: () => void) => listeners.delete(f) },
  );

  const render = () => {
    do {
      dirty = false;
      at = 0;
      tree = exported.MetaTestCard!({ t: tokens.LIGHT, apiKey: "made-up-key" });
      const due = effects;
      effects = [];
      due.forEach((f) => f());
    } while (dirty);
  };
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    render();
  };
  const all = (type: string) => walk(tree).filter((e) => e.type === type);
  const button = (label: string) => all("button").find((b) => textOf(b) === label);
  render();
  return {
    calls, settle, button, all, render,
    text: () => textOf(tree),
    type: (value: string) => { (all("input")[0].props.onChange as (e: unknown) => void)({ target: { value } }); render(); },
    enter: () => { (all("form")[0].props.onSubmit as (e: unknown) => void)({ preventDefault() {} }); render(); },
    press: (label: string) => { (button(label)!.props.onClick as () => void)(); render(); },
    lookAgain: () => { listeners.forEach((f) => f()); render(); },
  };
}

const off = { active: null, stored: true, events: [] };
const on = { active: { code: CODE, until: NOW + 24 * HOUR }, stored: true, events: [] };

beforeEach(() => mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW }));
afterEach(() => mock.timers.reset());

test("it reads the code with the desk's key, and says it is reading", async () => {
  const c = mount(() => ({ body: off }));
  assert.match(c.text(), /Reading the test code…/);
  await c.settle();
  assert.deepEqual(c.calls, [{ method: "GET", key: "made-up-key", body: undefined }]);
  assert.match(c.text(), /No code is on\. Your own test events are not sent to Meta\./);
  assert.match(c.text(), /No test events yet\./);
  assert.match(c.text(), /Look for the rows marked Server\./);
  assert.equal(c.button("Stop"), undefined);
  assert.equal(c.button("Use for 24 hours")!.props.disabled, true);
});

test("Enter saves the trimmed code, the end is India's time, and Stop removes it", async () => {
  const c = mount(({ method }) => ({ body: method === "POST" ? on : off }));
  await c.settle();
  c.type("   ");
  c.enter();
  assert.equal(c.calls.length, 1, "an empty box sends nothing");
  c.type(`  ${CODE} `);
  c.enter();
  await c.settle();
  assert.deepEqual(c.calls[1], { method: "POST", key: "made-up-key", body: { code: CODE } });
  assert.match(c.text(), new RegExp(`Saved\\. ${CODE} is on\\. Works until 2 Jan, 12:15 pm\\.`));
  assert.equal(c.all("input")[0].props.value, "");
  c.press("Stop");
  await c.settle();
  assert.equal(c.calls[2].method, "DELETE");
  assert.match(c.text(), /Stopped\. No code is on\./);
  assert.equal(c.button("Stop"), undefined);
});

test("one action at a time", async () => {
  let finish: (a: Answer) => void = () => {};
  const c = mount(({ method }) => (method === "POST" ? new Promise<Answer>((r) => { finish = r; }) : { body: on }));
  await c.settle();
  c.type(CODE);
  c.enter();
  c.enter();
  c.press("Stop");
  c.press("Check again");
  assert.deepEqual(c.calls.map((x) => x.method), ["GET", "POST"]);
  for (const label of ["Saving…", "Stop", "Check again"]) assert.equal(c.button(label)!.props.disabled, true, label);
  finish({ body: on });
  await c.settle();
  assert.equal(c.button("Stop")!.props.disabled, false);
});

test("a code whose time passes while the card is open is shown as ended", async () => {
  const c = mount(() => ({ body: on }));
  await c.settle();
  mock.timers.tick(24 * HOUR - 1000);
  c.render();
  assert.match(c.text(), /Works until 2 Jan, 12:15 pm/);
  mock.timers.tick(2000);
  c.render();
  assert.match(c.text(), /The code ended at 2 Jan, 12:15 pm/);
  assert.doesNotMatch(c.text(), /Works until/);
  assert.equal(c.button("Stop"), undefined);
});

test("coming back to the page after its timers were paused shows it as ended too", async () => {
  const c = mount(() => ({ body: on }));
  await c.settle();
  mock.timers.setTime(NOW + 25 * HOUR);
  c.lookAgain();
  assert.match(c.text(), /The code ended at 2 Jan, 12:15 pm/);
});

test("a refused code keeps what he typed and shows the server's reason", async () => {
  const c = mount(({ method }) => (method === "POST" ? { status: 400, body: { error: "bad_code", hint: "Made-up reason." } } : { body: off }));
  await c.settle();
  c.type("nope");
  c.enter();
  await c.settle();
  assert.match(c.text(), /Made-up reason\./);
  assert.equal(c.all("input")[0].props.value, "nope");
  assert.equal(c.all("input")[0].props["aria-invalid"], true);
});

test("a read that fails offers Try again; a later one that fails keeps what is on screen", async () => {
  let down = true;
  const c = mount(() => (down ? { status: 500, body: { error: "down" } } : { body: on }));
  await c.settle();
  assert.match(c.text(), /The test code could not be read \(down\)/);
  assert.equal(c.all("input").length, 0);
  down = false;
  c.press("Try again");
  await c.settle();
  assert.match(c.text(), /Works until 2 Jan, 12:15 pm/);
  down = true;
  c.press("Check again");
  await c.settle();
  assert.match(c.text(), /The test code could not be read \(down\)/);
  assert.match(c.text(), /Works until 2 Jan, 12:15 pm/);
});

test("no database: the server's hint, and nothing can be saved", async () => {
  const c = mount(() => ({ body: { ...off, stored: false, hint: "Made-up hint." } }));
  await c.settle();
  assert.match(c.text(), /Made-up hint\./);
  assert.equal(c.all("input")[0].props.disabled, true);
  c.type(CODE);
  c.enter();
  assert.equal(c.calls.length, 1);
});

test("the list: five at most, event, time and outcome only, and null is said as not read", async () => {
  const events = Array.from({ length: 6 }, (_, i) => ({
    event: `Event${i}`, at: NOW - i * HOUR, outcome: i === 1 ? "failed" : "sent",
    name: "A Name", phone: "0000000000", email: "a@example.com", booking_uid: "made-up-booking",
  }));
  let list: unknown = events;
  const c = mount(() => ({ body: { ...on, events: list } }));
  await c.settle();
  assert.deepEqual(c.all("li").map(textOf), [
    "Event01 Jan, 12:15 pmSent", "Event11 Jan, 11:15 amFailed", "Event21 Jan, 10:15 amSent", "Event31 Jan, 9:15 amSent", "Event41 Jan, 8:15 amSent",
  ]);
  assert.doesNotMatch(c.text(), /A Name|0000000000|example|made-up-booking/);
  list = null;
  c.press("Check again");
  await c.settle();
  assert.match(c.text(), /The list of test events could not be read\./);
  assert.doesNotMatch(c.text(), /No test events yet/);
});

test("the source: types only from the store, a labelled 16px box, buttons of 40px or more", () => {
  assert.doesNotMatch(source, /import\s+\{[^}]*\}\s+from\s+"@\/lib\//, "the client may import types only");
  assert.match(source, /import type \{[^}]+\} from "@\/lib\/meta-test-code"/);
  assert.match(source, /<label htmlFor="meta-test-code"/);
  assert.match(source, /<input id="meta-test-code" type="text" inputMode="text" autoCapitalize="characters"/);
  assert.match(source, /fontSize: 16/, "16px input: iOS zooms into anything smaller");
  const heights = [...source.matchAll(/minHeight: (\d+)/g)].map((m) => Number(m[1]));
  assert.ok(heights.length >= 4 && heights.every((h) => h >= 40), heights.join());
  assert.doesNotMatch(source, /—/, "no em dashes in what he reads");
});

test("it is on both settings screens, beside the automation switches", () => {
  assert.match(read("app/admin/page.tsx"), /<AutomationToggles t=\{t\} apiKey=\{adminKey\} \/>\s*<MetaTestCard t=\{t\} apiKey=\{adminKey\} \/>/);
  assert.match(read("app/admin/Today.tsx"), /<AutomationToggles t=\{t\} apiKey=\{adminKey\} \/><\/div>\s*<div style=\{\{ minWidth: 0 \}\}><MetaTestCard t=\{t\} apiKey=\{adminKey\} \/><\/div>/);
});
