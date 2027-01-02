/**
 * The open call times of /session-booked (app/session-booked/TimePicker.tsx).
 *
 * The component is RUN with a stand-in for React's hooks, a hand-moved clock,
 * made-up times and a made-up list request, so each tap calls what the page
 * would call. Its words are read from what it draws.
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
import { FREE_CHANGE_MS, HOUR_MS } from "./call-fee.ts";
import { TRY_AGAIN_TEXT } from "./pay-step.ts";
import { TOGETHER_LINE } from "./session-booked-view.ts";

const root = join(import.meta.dirname, "..");
const SOURCE = readFileSync(join(root, "app/session-booked/TimePicker.tsx"), "utf8");
const CSS = readFileSync(join(root, "app/session-booked/time-picker.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

type Props = {
  taken: string; email: string; onEmail(e: string): void; onBook(slot: string, email: string): Promise<boolean>;
  onUnread(): void; after?: string; children?: ReactNode; none: ReactNode;
};
type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };

const HOOKS = ["useState", "useRef", "useEffect", "useEffectEvent"];
const requireFromRoot = createRequire(join(root, "package.json"));
const js = ts
  .transpileModule(SOURCE, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
  .outputText.replace(/^import\s+"[^"]+\.css";$/m, "")
  .replace(/from "([^"]+)"/g, (_, spec: string) => {
    if (spec === "react") return `from "data:text/javascript,${encodeURIComponent(HOOKS.map((h) => `export const ${h} = (...a) => globalThis.__tp.${h}(...a);`).join(""))}"`;
    return `from "${pathToFileURL(spec.startsWith(".") ? `${join(root, "app/session-booked", spec)}.ts` : requireFromRoot.resolve(spec)).href}"`;
  });
const TimePicker = (await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`)).default as (p: Props) => ReactNode;

/** Friday, 1 January 2027, 9:00 in India. */
const NINE = Date.parse("2027-01-01T03:30:00.000Z");
const india = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2027, 0, day, hour, minute) - 330 * 60_000).toISOString();
const SAT_11 = india(2, 11); const MON_8 = india(4, 8); const MON_1PM = india(4, 13); const MON_7PM = india(4, 19); const TUE_10 = india(5, 10);
const TIMES = [SAT_11, MON_8, MON_1PM, MON_7PM, TUE_10];
const EMAIL = "test@example.com";

/** One page with the picker on it. `list` is what the next read gives; null is a read that fails. */
class Page {
  booked: [string, string][] = []; unread = 0; reads = 0; clock = NINE; props: Props; tree: ReactNode = null; list: string[] | null;
  focused = 0; hidden = false; setsAfterEnd = 0;
  /** Her request on its way: `answer(false)` ends it. */
  answer: (done: boolean) => void = () => {};
  private cells: unknown[] = []; private at = 0; private dirty = false; private due: (() => void)[] = []; private gone = false;
  private every = new Set<() => void>(); private on = new Map<string, Set<(e: unknown) => void>>();
  private constructor(list: string[] | null, props: Partial<Props>) {
    this.list = list;
    this.props = {
      taken: "", email: "", none: "NO TIME",
      onEmail: (email) => { this.props = { ...this.props, email }; this.dirty = true; },
      onBook: (slot, email) => { this.booked.push([slot, email]); return new Promise((done) => { this.answer = done; }); },
      onUnread: () => { this.unread++; },
      ...props,
    };
  }
  static async open(list: string[] | null = TIMES, props: Partial<Props> = {}) {
    const p = new Page(list, props);
    await p.draw();
    return p;
  }
  useState(first: unknown) {
    const n = this.at++;
    if (!(n in this.cells)) this.cells[n] = typeof first === "function" ? first() : first;
    return [this.cells[n], (v: unknown) => {
      if (this.gone) this.setsAfterEnd++;
      const next = typeof v === "function" ? v(this.cells[n]) : v;
      if (!Object.is(next, this.cells[n])) { this.cells[n] = next; this.dirty = true; }
    }];
  }
  useRef(first: unknown) { const n = this.at++; return (this.cells[n] ??= { current: first }); }
  useEffectEvent(fn: (...a: unknown[]) => unknown) {
    const n = this.at++;
    const cell = (this.cells[n] ??= { fn }) as { fn: typeof fn };
    cell.fn = fn;
    return (...a: unknown[]) => cell.fn(...a);
  }
  useEffect(fn: () => unknown, deps: unknown[]) {
    const n = this.at++;
    const had = this.cells[n] as { deps: unknown[]; stop?: unknown } | undefined;
    if (had && deps.every((d, i) => Object.is(d, had.deps[i]))) return;
    this.due.push(() => { if (typeof had?.stop === "function") had.stop(); this.cells[n] = { deps, stop: fn() }; });
  }
  /** Runs `act` and draws until nothing changes, on this page's clock. */
  async draw(act: () => void = () => {}) {
    const g = globalThis as Record<string, unknown>;
    const names = ["setInterval", "clearInterval", "document", "window", "fetch", "__tp"];
    const kept = names.map((k) => [k, g[k]] as const);
    const realNow = Date.now;
    const target = {
      addEventListener: (k: string, f: (e: unknown) => void) => { this.on.set(k, (this.on.get(k) ?? new Set()).add(f)); },
      removeEventListener: (k: string, f: (e: unknown) => void) => { this.on.get(k)?.delete(f); },
    };
    Date.now = () => this.clock;
    g.setInterval = (f: () => void) => { this.every.add(f); return f; };
    g.clearInterval = (f: () => void) => { this.every.delete(f); };
    g.document = { ...target, visibilityState: this.hidden ? "hidden" : "visible" };
    g.window = target;
    g.fetch = async (url: string) => {
      assert.equal(url, "/api/free-times");
      this.reads++;
      return new Response(JSON.stringify(this.list ? { times: this.list } : { times: [], failed: true }));
    };
    g.__tp = this;
    try {
      act();
      for (let turns = 0, quiet = 0; quiet < 2; turns++) {
        assert.ok(turns < 30, "it draws for ever");
        if (!this.gone) {
          this.dirty = false; this.at = 0; this.due = [];
          this.tree = TimePicker(this.props);
          this.link(this.tree);
          for (const run of this.due) run();
        }
        await new Promise((r) => setImmediate(r));
        quiet = this.dirty ? 0 : quiet + 1;
      }
    } finally {
      Date.now = realNow;
      for (const [k, v] of kept) if (v === undefined) delete g[k]; else g[k] = v;
    }
  }
  /** Gives each drawn ref something that can take the focus. */
  private link(tree: unknown) {
    for (const el of this.find(() => true, tree)) {
      const ref = el.props.ref as { current: unknown } | undefined;
      if (ref) ref.current = { focus: () => { this.focused++; } };
    }
  }
  give(props: Partial<Props>) { this.props = { ...this.props, ...props }; return this.draw(); }
  tick() { return this.draw(() => { for (const f of [...this.every]) f(); }); }
  private fire(kind: string, e: unknown) { return this.draw(() => { for (const f of [...(this.on.get(kind) ?? [])]) f(e); }); }
  wake() { return this.fire("visibilitychange", {}); }
  pageshow(persisted: boolean) { return this.fire("pageshow", { persisted }); }
  end() { this.gone = true; return this.draw(() => { for (const c of this.cells) { const stop = (c as { stop?: unknown } | null)?.stop; if (typeof stop === "function") stop(); } }); }
  get listening() { return this.every.size + [...this.on.values()].reduce((n, s) => n + s.size, 0); }
  get html() { return renderToStaticMarkup(this.tree).replace(/&#x27;/g, "'"); }
  get words() { return this.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(); }
  find(want: (el: El) => boolean, from: unknown = this.tree): El[] {
    const found: El[] = [];
    const walk = (x: unknown) => {
      if (Array.isArray(x)) return x.forEach(walk);
      if (!x || typeof x !== "object" || !("props" in x)) return;
      if (want(x as El)) found.push(x as El);
      walk((x as El).props.children);
    };
    walk(from);
    return found;
  }
  all(cls: string) { return this.find((el) => el.props.className === cls); }
  text(el: El) { return renderToStaticMarkup(el as ReactNode).replace(/<[^>]+>/g, ""); }
  get days() { return this.all("tp-day").map((d) => this.text(d)); }
  get times() { return this.all("tp-time").map((t) => this.text(t)); }
  get day() { return this.all("tp-day").filter((d) => d.props["aria-pressed"]).map((d) => this.text(d)); }
  get time() { return this.all("tp-time").filter((t) => t.props["aria-pressed"]).map((t) => this.text(t)); }
  get button() { return this.all("ap-main")[0]; }
  get status() { return this.text(this.all("tp-error")[0]); }
  tap(el: El | undefined) { assert.ok(el, "nothing to tap"); assert.ok(!el.props.disabled); return this.draw(() => { (el.props.onClick as () => void)(); }); }
  tapDay(name: string) { return this.tap(this.all("tp-day").find((d) => this.text(d) === name)); }
  tapTime(name: string) { return this.tap(this.all("tp-time").find((t) => this.text(t) === name)); }
  type(value: string) { return this.draw(() => (this.all("tp-email")[0].props.onChange as (e: unknown) => void)({ target: { value } })); }
  submit(taps = 1) {
    assert.ok(!this.button.props.disabled, "the button is off");
    const form = this.find((el) => el.type === "form")[0];
    return this.draw(() => { for (let n = 0; n < taps; n++) (form.props.onSubmit as (e: unknown) => void)({ preventDefault() {} }); });
  }
}
/** The hours are the ones the fee rule uses. */
const CHANGE_LINE = `You can change your time up to ${FREE_CHANGE_MS / HOUR_MS} hours before the call.`;

/** A page on which Monday, 7:00 PM and an email stand. */
async function ready(props: Partial<Props> = {}) {
  const p = await Page.open(TIMES, { email: EMAIL, ...props });
  await p.tapDay("Mon 4 Jan");
  await p.tapTime("7:00 PM");
  return p;
}

test("the first open day is chosen, no time is, and the words are the spec's", async () => {
  const p = await Page.open(TIMES, { children: "UNDER" });
  assert.deepEqual([p.days, p.day, p.times, p.time], [["Sat 2 Jan", "Mon 4 Jan", "Tue 5 Jan"], ["Sat 2 Jan"], ["11:00 AM"], []]);
  assert.equal(p.words, `1 Pick a day Sat 2 Jan Mon 4 Jan Tue 5 Jan 2 Pick a time Morning 11:00 AM ${TOGETHER_LINE} 3 Email for your Google Meet link Pick a time ${CHANGE_LINE} UNDER`);
  assert.equal(p.button.props.disabled, true);
  await p.tapDay("Mon 4 Jan");
  assert.deepEqual(p.all("tp-part").map((x) => p.text(x)), ["Morning", "Afternoon", "Evening"]);
  assert.deepEqual(p.times, ["8:00 AM", "1:00 PM", "7:00 PM"]);
  await p.tapTime("7:00 PM");
  assert.deepEqual([p.time, p.text(p.button), p.button.props.disabled], [["7:00 PM"], "Book Mon 4 Jan, 7:00 PM", false]);
  assert.equal(p.reads, 1);
});

test("under the button: until when she can change her time, once, then the page's own line when it has one", async () => {
  const under = (p: Page) => p.all("tp-after").map((x) => p.text(x));
  assert.deepEqual(under(await Page.open(TIMES)), [CHANGE_LINE]);
  assert.deepEqual(under(await Page.open(TIMES, { after: "Next: this." })), [CHANGE_LINE, "Next: this."]);
  // It stays when a time is chosen, and it is not there when there is no time to pick.
  const p = await ready();
  assert.deepEqual(under(p), [CHANGE_LINE]);
  assert.ok(p.words.indexOf("Book Mon 4 Jan, 7:00 PM") < p.words.indexOf(CHANGE_LINE), p.words);
  assert.ok(!(await Page.open([])).words.includes(CHANGE_LINE));
});

test("another day clears the time of the old one, her own day does not", async () => {
  const p = await ready();
  await p.tapDay("Mon 4 Jan");
  assert.deepEqual(p.time, ["7:00 PM"]);
  await p.tapDay("Tue 5 Jan");
  assert.equal(p.text(p.button), "Pick a time");
  await p.tapDay("Mon 4 Jan");
  assert.deepEqual(p.time, []);
});

test("more than 8 days: 'More days' shows the rest and the focus goes to the first of them", async () => {
  const many = Array.from({ length: 10 }, (_, n) => india(2 + n, 11));
  const p = await Page.open(many);
  assert.equal(p.days.length, 8);
  await p.tap(p.all("tp-more")[0]);
  assert.deepEqual([p.days.length, p.all("tp-more").length, p.focused], [10, 0, 1]);
  await p.tapDay("Mon 11 Jan");
  assert.deepEqual(p.day, ["Mon 11 Jan"]);
  assert.equal((await Page.open(many.slice(0, 8))).all("tp-more").length, 0);
});

test("a time that passes goes away and is not chosen any more", async () => {
  for (const look of ["tick", "wake"] as const) {
    const p = await Page.open(TIMES, { email: EMAIL });
    await p.tapTime("11:00 AM");
    p.clock = Date.parse(SAT_11);
    await p[look]();
    assert.deepEqual([p.days, p.day, p.time, p.text(p.button)], [["Mon 4 Jan", "Tue 5 Jan"], ["Mon 4 Jan"], [], "Pick a time"], look);
  }
  // Her tap comes before the page has looked at the clock.
  const late = await Page.open(TIMES, { email: EMAIL });
  late.clock = Date.parse(SAT_11);
  await late.tapTime("11:00 AM");
  assert.deepEqual([late.time, late.day], [[], ["Mon 4 Jan"]]);
  const booking = await Page.open(TIMES, { email: EMAIL });
  await booking.tapTime("11:00 AM");
  booking.clock = Date.parse(SAT_11);
  await booking.submit();
  assert.deepEqual([booking.booked, booking.text(booking.button)], [[], "Pick a time"]);
});

test("one tap books once; while it is sent nothing can be changed", async () => {
  const p = await ready({ email: "  Test@Example.com " });
  await p.submit(2);
  assert.deepEqual(p.booked, [[MON_7PM, EMAIL]]);
  assert.deepEqual([p.text(p.button), p.button.props["aria-busy"]], ["Booking your time…", true]);
  for (const b of [...p.all("tp-day"), ...p.all("tp-time")]) assert.equal(b.props.disabled, true);
  assert.equal(p.all("tp-email")[0].props.readOnly, true);
  // The list and the clock leave her time where it is meanwhile.
  p.list = [TUE_10];
  p.clock += 120_000;
  await p.wake();
  assert.deepEqual([p.reads, p.time], [1, ["7:00 PM"]]);
  await p.submit();
  assert.equal(p.booked.length, 1);
});

test("not booked: she is told to try again, her time and email stay, and she can", async () => {
  const p = await ready();
  await p.submit();
  await p.draw(() => p.answer(false));
  assert.deepEqual([p.status, p.time, p.props.email, p.text(p.button)], [TRY_AGAIN_TEXT, ["7:00 PM"], EMAIL, "Book Mon 4 Jan, 7:00 PM"]);
  assert.equal(p.all("tp-email")[0].props["aria-invalid"], false);
  await p.submit();
  assert.deepEqual([p.booked.length, p.status], [2, ""]);
  await p.draw(() => p.answer(true));
  assert.equal(p.text(p.button), "Booking your time…", "the page shows what comes now");
});

test("a bad email sends nothing, and typing takes the error away", async () => {
  for (const email of ["", "a", "a@b", "a b@c.in"]) {
    const p = await ready({ email });
    await p.submit();
    const field = p.all("tp-email")[0];
    assert.deepEqual([p.booked, p.status, p.focused], [[], "Please enter a valid email", 1], email);
    assert.deepEqual([field.props["aria-invalid"], field.props["aria-describedby"]], [true, p.all("tp-error")[0].props.id]);
    await p.type(EMAIL);
    assert.deepEqual([p.status, p.all("tp-email")[0].props["aria-invalid"]], ["", false]);
    await p.submit();
    assert.deepEqual(p.booked, [[MON_7PM, EMAIL]]);
  }
  const pattern = "/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/";
  for (const file of [SOURCE, readFileSync(join(root, "lib/call-pick.ts"), "utf8")]) assert.ok(file.includes(pattern), "the server's own pattern");
});

test("a taken time is left out, the list is read again and her email stays", async () => {
  const p = await Page.open(TIMES, { taken: MON_7PM, email: EMAIL });
  await p.tapDay("Mon 4 Jan");
  assert.deepEqual([p.times, p.all("tp-email")[0].props.value], [["8:00 AM", "1:00 PM"], EMAIL]);
  const same = await ready();
  await same.give({ taken: MON_7PM });
  assert.deepEqual([same.times, same.time, same.reads], [["8:00 AM", "1:00 PM"], [], 2]);
  assert.equal((await Page.open([MON_7PM], { taken: MON_7PM })).words, "NO TIME");
});

test("no open time: the page's own words, and no picker", async () => {
  assert.equal((await Page.open([])).html, "NO TIME");
  // All of them pass: the list is read once more first.
  const p = await Page.open([SAT_11]);
  p.clock = Date.parse(SAT_11);
  await p.tick();
  assert.deepEqual([p.html, p.reads], ["NO TIME", 2]);
  await p.tick();
  assert.equal(p.reads, 2);
  const q = await Page.open([SAT_11]);
  q.clock = Date.parse(SAT_11);
  q.list = TIMES;
  await q.tick();
  assert.deepEqual([q.days, q.reads], [["Mon 4 Jan", "Tue 5 Jan"], 2]);
  // All passed and the next read fails: nobody knows that no time is open.
  const r = await Page.open([SAT_11]);
  r.clock = Date.parse(SAT_11);
  r.list = null;
  await r.tick();
  assert.deepEqual([r.reads, r.unread, r.html.includes("NO TIME")], [2, 1, false]);
});

test("a first read that fails tells the page once; a later one keeps the list", async () => {
  const p = await Page.open(null);
  assert.deepEqual([p.unread, p.reads], [1, 1]);
  assert.match(p.html, /^<div class="tp" aria-busy="true">/);
  assert.equal(p.words, "");
  await p.give({ onUnread: () => { p.unread++; } });
  assert.equal(p.unread, 1);
  const q = await ready();
  q.list = null;
  q.clock += 61_000;
  await q.wake();
  assert.deepEqual([q.reads, q.unread, q.days.length, q.time], [2, 0, 3, ["7:00 PM"]]);
});

test("back on the page after more than 60 seconds the list is read again", async () => {
  const p = await ready();
  p.clock += 60_000;
  await p.wake();
  assert.equal(p.reads, 1);
  p.clock += 1_000;
  p.hidden = true;
  await p.wake();
  assert.equal(p.reads, 1, "leaving is not coming back");
  p.hidden = false;
  p.list = [india(3, 9), MON_8, MON_7PM];
  await p.wake();
  assert.deepEqual([p.reads, p.days, p.day, p.time], [2, ["Sun 3 Jan", "Mon 4 Jan"], ["Mon 4 Jan"], ["7:00 PM"]], "a new earlier day moves nothing");
  // Her time leaves the list, and is not chosen again when it comes back.
  for (const list of [[MON_8], TIMES]) {
    p.list = list;
    p.clock += 61_000;
    await p.wake();
    assert.deepEqual([p.day, p.time], [["Mon 4 Jan"], []]);
  }
  p.list = [SAT_11, TUE_10];
  p.clock += 61_000;
  await p.wake();
  assert.deepEqual(p.day, ["Sat 2 Jan"], "her day is gone: the first open one");
});

test("the page from the browser's cache is not stuck, and a late answer changes nothing", async () => {
  const p = await ready();
  await p.submit();
  await p.pageshow(false);
  assert.equal(p.text(p.button), "Booking your time…");
  const first = p.answer;
  await p.pageshow(true);
  assert.equal(p.text(p.button), "Book Mon 4 Jan, 7:00 PM");
  await p.submit();
  await p.draw(() => first(false));
  assert.deepEqual([p.text(p.button), p.status, p.booked.length], ["Booking your time…", "", 2]);
});

test("once it is taken away it sets nothing and listens to nothing", async () => {
  const p = await ready();
  await p.submit();
  await p.end();
  await p.draw(() => p.answer(false));
  assert.deepEqual([p.setsAfterEnd, p.listening], [0, 0]);
});

test("her day, time and email are masked, and the groups and the field are named", async () => {
  const p = await ready();
  const html = p.html;
  for (const cls of ["tp-days", "tp-email", "ap-main"]) assert.equal(p.all(cls)[0].props["data-clarity-mask"], "true", cls);
  assert.match(html, /<div data-clarity-mask="true"><div role="group" aria-labelledby="tp-Morning"><p id="tp-Morning"/);
  // No attribute repeats a day or a time: recordings mask the words only.
  assert.doesNotMatch(html, /aria-label="/);
  assert.match(html, /<p class="tp-step" id="tp-step-day">.*?Pick a day<\/p><div class="tp-days" role="group" aria-labelledby="tp-step-day"/);
  assert.match(html, /<label class="tp-step tp-step--email" for="tp-email">/);
  assert.match(html, /type="email" autoComplete="email" inputMode="email" placeholder="name@gmail.com"/i);
  assert.match(html, /<p id="tp-error" role="status"/);
  assert.doesNotMatch(SOURCE, /₹|\b199\b|\bfree\b(?!-times)|dataLayer|pushDL|clarityTag|localStorage|fetch\(|console\.|startPayment/i);
});

test("the stylesheet: only the picker, big enough to tap and to read", () => {
  for (const m of CSS.matchAll(/(?:^|[{}])\s*([^{}@]+)\{/g)) assert.match(m[1].trim(), /^\.after-pay(\.after-pay)? \.tp\b/, m[1]);
  for (const cls of ["tp-day", "tp-time", "tp-more", "tp-email"]) {
    const height = Number(CSS.match(new RegExp(`\\.tp \\.${cls} \\{[^}]*?min-height: (\\d+)px`))?.[1]);
    assert.ok(height >= (cls === "tp-email" ? 56 : 48), cls);
  }
  for (const m of CSS.matchAll(/font-size: (\d+)px/g)) assert.ok(Number(m[1]) >= 15, m[0]);
  assert.match(CSS, /@media \(forced-colors: active\)[\s\S]*Highlight/);
});
