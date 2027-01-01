/**
 * The call times under the score (app/decode/TimePicker.tsx).
 *
 * The component is RUN with a stand-in for React's hooks, a hand-moved clock and
 * made-up times, so each tap calls what the page would call. Its words are read
 * from what it draws.
 *
 * Run: `npm test`
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";

const root = join(import.meta.dirname, "..");
const SOURCE = readFileSync(join(root, "app/decode/TimePicker.tsx"), "utf8");
const CSS = readFileSync(join(root, "app/decode/premium/time-picker.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

type Props = {
  state: "loading" | "open" | "none"; half: boolean; times: string[]; picked: string; together: boolean; taken: boolean;
  onPick(iso: string): void; onNoneLeft(): void;
};
type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };

const requireFromRoot = createRequire(join(root, "package.json"));
const js = ts
  .transpileModule(SOURCE, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
  .outputText.replace(/^import\s+"[^"]+\.css";$/m, "")
  .replace(/from "([^"]+)"/g, (_, spec: string) => {
    if (spec === "react") return `from "data:text/javascript,${encodeURIComponent('export const useState = (x) => globalThis.__tp.useState(x); export const useRef = (x) => globalThis.__tp.useRef(x); export const useEffect = (f, d) => globalThis.__tp.useEffect(f, d);')}"`;
    return `from "${pathToFileURL(spec.startsWith(".") ? `${join(root, "app/decode", spec)}.ts` : requireFromRoot.resolve(spec)).href}"`;
  });
const TimePicker = (await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`)).default as (p: Props) => ReactNode;

/** Friday, 1 January 2027, 9:00 in India. */
const NINE = Date.parse("2027-01-01T03:30:00.000Z");
const india = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2027, 0, day, hour, minute) - 330 * 60_000).toISOString();
const SAT_11 = india(2, 11); const MON_7PM = india(4, 19); const TUE_10 = india(5, 10); const TUE_7PM = india(5, 19); const WED_10 = india(6, 10);
const TIMES = [SAT_11, MON_7PM, TUE_10, TUE_7PM, WED_10];

/** One page with the times on it. */
class Page {
  picks: string[] = []; noneLeft = 0; clock = NINE; props: Props; tree: ReactNode = null;
  private cells: unknown[] = []; private at = 0; private dirty = false; private due: (() => void)[] = [];
  private every = new Set<() => void>(); private wakes = new Set<() => void>();
  constructor(props: Partial<Props> = {}) {
    this.props = { state: "open", half: true, times: TIMES, picked: "", together: false, taken: false, onPick: (t) => { this.picks.push(t); }, onNoneLeft: () => { this.noneLeft++; }, ...props };
    this.draw();
  }
  useState(first: unknown) {
    const n = this.at++;
    if (!(n in this.cells)) this.cells[n] = typeof first === "function" ? first() : first;
    return [this.cells[n], (v: unknown) => { if (!Object.is(v, this.cells[n])) { this.cells[n] = v; this.dirty = true; } }];
  }
  useRef(first: unknown) { const n = this.at++; return (this.cells[n] ??= { current: first }); }
  useEffect(fn: () => unknown, deps: unknown[]) {
    const n = this.at++;
    const had = this.cells[n] as { deps: unknown[]; stop?: unknown } | undefined;
    if (had && deps.every((d, i) => Object.is(d, had.deps[i]))) return;
    this.due.push(() => { if (typeof had?.stop === "function") had.stop(); this.cells[n] = { deps, stop: fn() }; });
  }
  /** Runs `act` and draws until nothing changes, on this page's clock. */
  draw(act: () => void = () => {}) {
    const g = globalThis as Record<string, unknown>;
    const kept = { now: Date.now, setInterval: g.setInterval, clearInterval: g.clearInterval, document: g.document };
    Date.now = () => this.clock;
    g.setInterval = (f: () => void) => { this.every.add(f); return f; };
    g.clearInterval = (f: () => void) => { this.every.delete(f); };
    g.document = { addEventListener: (_: string, f: () => void) => this.wakes.add(f), removeEventListener: (_: string, f: () => void) => this.wakes.delete(f) };
    g.__tp = this;
    try {
      act();
      let turns = 0;
      do {
        assert.ok(++turns < 20, "it draws for ever");
        this.dirty = false; this.at = 0; this.due = [];
        this.tree = TimePicker(this.props);
        for (const run of this.due) run();
      } while (this.dirty);
    } finally {
      Date.now = kept.now; g.setInterval = kept.setInterval; g.clearInterval = kept.clearInterval;
      if (kept.document === undefined) delete g.document; else g.document = kept.document;
    }
  }
  give(props: Partial<Props>) { this.props = { ...this.props, ...props }; this.draw(); }
  /** The page's own timer, or her coming back to the page. */
  tick() { this.draw(() => { for (const f of [...this.every]) f(); }); }
  wake() { this.draw(() => { for (const f of [...this.wakes]) f(); }); }
  get listening() { return this.every.size + this.wakes.size; }
  get html() { return renderToStaticMarkup(this.tree); }
  get words() { return this.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(); }
  all(cls: string): El[] {
    const found: El[] = [];
    const walk = (x: unknown) => {
      if (Array.isArray(x)) return x.forEach(walk);
      if (!x || typeof x !== "object" || !("props" in x)) return;
      const el = x as El;
      if (el.props.className === cls) found.push(el);
      walk(el.props.children);
    };
    walk(this.tree);
    return found;
  }
  text(el: El) { return renderToStaticMarkup(el as ReactNode).replace(/<[^>]+>/g, ""); }
  /** The large buttons, without the calendar's. */
  get near() { const [box] = this.all("tp-near"); return (box?.props.children as El[] | undefined) ?? []; }
  get chips() { const [box] = this.all("tp-times"); return (box?.props.children as El[] | undefined) ?? []; }
  tap(el: El | undefined) { assert.ok(el, "nothing to tap"); assert.ok(!el.props.disabled); this.draw(() => (el.props.onClick as () => void)()); }
}
const labels = (p: Page, els: El[]) => els.map((e) => p.text(e));

/** `half`, and the heading it gives: the first only under half an answer. */
const HEADINGS = [[true, "Pick a time for the rest of the answer"], [false, "Pick your call time"]] as const;

test("screen 5, word for word, in its order, with half the answer above it and without", () => {
  for (const [half, heading] of HEADINGS) {
    const p = new Page({ half });
    assert.equal(
      p.words,
      `Step 2 of 3 ${heading} 60 minutes with me on Google Meet. ${CALL_FEE_TEXT}. ` +
        "Tomorrow, 11:00 AM Monday, 4 January, 7:00 PM Tuesday, 5 January, 10:00 AM See all times",
    );
    assert.match(p.html, /^<section id="pick-time" tabindex="-1" class="tp" aria-labelledby="tp-title"/);
    assert.ok(p.html.includes(`<h3 id="tp-title">${heading}</h3>`), "and it names the section");
  }
  assert.ok(new Page({ together: true }).words.includes("Pick a time when they can join for 15 minutes."));
  assert.doesNotMatch(SOURCE, /₹|\b199\b|\bfree\b(?!-times)|dataLayer|pushDL|clarityTag|localStorage|fetch\(|console\./i);
});

test("one tap on a near time picks it, once, with nothing to confirm", () => {
  const p = new Page();
  p.tap(p.near[1]);
  assert.deepEqual(p.picks, [MON_7PM]);
  for (const b of p.near) assert.deepEqual([b.type, b.props.type, b.props["aria-pressed"]], ["button", "button", false]);
  p.give({ picked: MON_7PM });
  assert.deepEqual(p.near.map((b) => b.props["aria-pressed"]), [false, true, false]);
  assert.equal(p.all("tp-all")[0].props["aria-expanded"], false, "one of the three: the calendar stays shut");
});

test("'See all times' opens the calendar in place, and a time there picks at once", () => {
  const p = new Page();
  const all = () => p.all("tp-all")[0];
  assert.deepEqual([all().props["aria-expanded"], p.all("tp-cal")[0].props.hidden, p.all("tp-day").length], [false, true, 0]);
  p.tap(all());
  assert.deepEqual([all().props["aria-expanded"], p.all("tp-cal")[0].props.hidden], [true, false]);
  assert.equal(p.near.length, 3, "the three stay above it");
  assert.equal(all().props["aria-controls"], p.all("tp-cal")[0].props.id);
  const days = p.all("tp-day");
  assert.equal(days.length, 14, "whole weeks");
  assert.deepEqual(days.filter((d) => !d.props.disabled).map((d) => d.props["aria-label"]), ["Sat, 2 Jan", "Mon, 4 Jan", "Tue, 5 Jan", "Wed, 6 Jan"]);
  assert.deepEqual(labels(p, p.chips), ["11:00 AM"], "the first open day");
  p.tap(days.find((d) => d.props["aria-label"] === "Tue, 5 Jan"));
  assert.deepEqual(p.picks, [], "a day is no time");
  assert.deepEqual(labels(p, p.chips), ["10:00 AM", "7:00 PM"]);
  p.tap(p.chips[1]);
  assert.deepEqual(p.picks, [TUE_7PM]);
  p.tap(all());
  assert.equal(all().props["aria-expanded"], false);
});

test("back with 'Change': a time that is not one of the three opens the calendar on its day", () => {
  const p = new Page({ picked: TUE_7PM });
  assert.equal(p.all("tp-all")[0].props["aria-expanded"], true);
  assert.deepEqual(p.all("tp-day").filter((d) => d.props["aria-pressed"]).map((d) => d.props["aria-label"]), ["Tue, 5 Jan"]);
  assert.deepEqual(p.chips.map((c) => c.props["aria-pressed"]), [false, true]);
  p.tap(p.all("tp-all")[0]);
  assert.equal(p.all("tp-all")[0].props["aria-expanded"], false, "she can shut it");
  // A time that is not open any more is not marked and opens nothing.
  const gone = new Page({ picked: india(3, 10) });
  assert.equal(gone.all("tp-all")[0].props["aria-expanded"], false);
  assert.doesNotMatch(gone.html, /aria-pressed="true"/);
});

test("a time that has passed since the page opened is taken away, and the next one is offered", () => {
  // By her tap, before the page has looked at the clock.
  const p = new Page();
  p.clock = Date.parse(SAT_11);
  p.tap(p.near[0]);
  assert.deepEqual(p.picks, [], "never picked");
  assert.deepEqual(labels(p, p.near), ["Monday, 4 January, 7:00 PM", "Tuesday, 5 January, 10:00 AM", "Tuesday, 5 January, 7:00 PM"]);
  // By the page's own timer, and when she comes back to it. The day's name moves too.
  for (const look of ["tick", "wake"] as const) {
    const q = new Page();
    q.clock = Date.parse(SAT_11) + 1;
    q[look]();
    assert.equal(q.near.length, 3);
    assert.ok(!q.words.includes("11:00 AM"), look);
    q.clock = Date.parse(india(4, 9));
    q[look]();
    assert.equal(labels(q, q.near)[0], "Today, 7:00 PM");
    assert.equal(q.noneLeft, 0);
  }
  // In the calendar.
  const c = new Page();
  c.tap(c.all("tp-all")[0]);
  c.clock = Date.parse(SAT_11);
  c.tap(c.chips[0]);
  assert.deepEqual(c.picks, []);
  assert.deepEqual(c.all("tp-day").filter((d) => !d.props.disabled).map((d) => d.props["aria-label"]), ["Mon, 4 Jan", "Tue, 5 Jan", "Wed, 6 Jan"]);
  assert.deepEqual(labels(c, c.chips), ["7:00 PM"], "and the next open day stands open");
});

test("no time is left: the page is told once, and nothing can be picked", () => {
  const p = new Page({ times: [SAT_11] });
  assert.equal(p.near.length, 1);
  p.clock = Date.parse(SAT_11);
  p.tap(p.near[0]);
  assert.deepEqual([p.picks, p.noneLeft], [[], 1]);
  assert.equal(p.words, "New times open soon.");
  // A new function on the next drawing does not say it again; a new list that runs out does.
  p.give({ onNoneLeft: () => { p.noneLeft++; } });
  p.tick();
  assert.equal(p.noneLeft, 1);
  p.give({ times: [MON_7PM] });
  assert.equal(p.near.length, 1);
  p.clock = Date.parse(MON_7PM);
  p.tick();
  assert.equal(p.noneLeft, 2);
});

test("no free time: one line, no step, no button", () => {
  for (const [times, half] of [[[], true], [TIMES, true], [[], false], [TIMES, false]] as const) {
    const p = new Page({ state: "none", half, times: [...times], together: true, taken: true, picked: SAT_11 });
    assert.equal(p.words, "New times open soon.");
    assert.doesNotMatch(p.html, /<button|<a\b/);
    assert.match(p.html, /^<section id="pick-time" tabindex="-1"/, "the page can still move here");
    assert.deepEqual([p.noneLeft, p.listening], [0, 0]);
  }
});

test("while the times are on their way the heading stands and the place of three buttons is held", () => {
  for (const [half, heading] of HEADINGS) {
    const p = new Page({ state: "loading", half, times: [] });
    assert.equal(p.words, `Step 2 of 3 ${heading} 60 minutes with me on Google Meet. ${CALL_FEE_TEXT}.`);
    assert.match(p.html, /<div class="tp-hold" aria-hidden="true"><span><\/span><span><\/span><span><\/span><\/div>/);
    assert.doesNotMatch(p.html, /<button/);
    assert.equal(p.noneLeft, 0);
  }
  // The held place is as high as what takes it: three buttons, and the one under them.
  const px = (sel: string, prop: string) => Number(CSS.match(new RegExp(`${sel.replace(/[.]/g, "\\.")} \\{[^}]*?\\b${prop}: (\\d+)px`))?.[1]);
  assert.equal(px(".tp .tp-hold span", "height"), px(".tp .tp-time", "min-height"));
  assert.equal(px(".tp .tp-hold", "padding-bottom"), px(".tp .tp-all", "min-height") + px(".tp .tp-all", "margin-top"));
});

test("'that time was just taken' is said in one status line", () => {
  const status = (p: Page) => [...p.html.matchAll(/<p role="status"[^>]*>([^<]*)<\/p>/g)].map((m) => m[1]);
  assert.deepEqual(status(new Page({ taken: true })), ["That time was just taken. Pick another time."]);
  assert.deepEqual(status(new Page()), [""]);
});

test("the times are masked in session recordings, in both places", () => {
  const p = new Page({ picked: TUE_7PM });
  for (const cls of ["tp-near", "tp-cal"]) assert.equal(p.all(cls)[0].props["data-clarity-mask"], "true", cls);
  const outside = p.html.replace(/<div [^>]*class="tp-near"[\s\S]*?<\/div>/, "").replace(/<div id="tp-cal"[\s\S]*<\/div>/, "");
  assert.doesNotMatch(outside, /\d{1,2}:\d{2}|January/);
});

test("the stylesheet: only this block, big enough to tap and to read, still under reduced motion", () => {
  for (const m of CSS.matchAll(/(?:^|[{}])\s*([^{}@]+)\{/g)) {
    for (const sel of m[1].replace(/\([^)]*\)/g, "").split(",")) assert.match(sel.trim(), /^\.theme-clinic\.decode-premium\.look-night [\s\S]*\.tp\b/, sel.trim());
  }
  for (const m of CSS.matchAll(/min-height: (\d+)px/g)) assert.ok(Number(m[1]) >= 44, m[0]);
  for (const m of CSS.matchAll(/font-size: (\d+)px/g)) assert.ok(Number(m[1]) >= 15, m[0]);
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*transition: none !important;/);
  assert.doesNotMatch(CSS, /countdown|filter:|@keyframes/);
});
