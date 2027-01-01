/**
 * The 4 books that come with the call fee, end to end on fakes: the real
 * routes GET /api/books and GET /api/books/[book], with the real
 * lib/books-access, lib/automation-flags, lib/call-fee-store, lib/fee-lead and
 * lib/fee-cashfree. Replaced: Google Sheets, D1 (node:sqlite), the worker's
 * static files, and Cashfree behind a fake fetch that refuses every other
 * address. Fake women and fake files only.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CALL_FEE } from "../app/lib/pricing.ts";
import { setFlag } from "./automation-flags.ts";
import { openSealed, sealBook } from "./book-seal.ts";
import { BOOKS, bookHref, bookOf, feeOpensBooks } from "./books.ts";
import { DAY_MS, FEE_VALID_MS, HOUR_MS, type FeeStatus } from "./call-fee.ts";
import { actOnFee, bookFee, cancelFee, feePhoneKey, readFees, recordOrder, settlePaid, waiveFee } from "./call-fee-store.ts";
import { FEE_LEAD_COLUMNS } from "./fee-lead.ts";
import type { D1Database } from "./ledger.ts";
import { brokenDb, testDb } from "./test-support/d1.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const FAKES: Record<string, string> = {
  "@opennextjs/cloudflare": dataModule(`export function getCloudflareContext() { return { env: { LEDGER: globalThis.__bookFakes.db, ASSETS: globalThis.__bookFakes.assets, BOOKS_KEY: globalThis.__bookFakes.key } }; }`),
  "@/lib/google": dataModule(`export const google = { auth: { GoogleAuth: class {} }, sheets: () => globalThis.__bookFakes.sheets };`),
  "next/server": dataModule(`
export class NextRequest extends Request {}
export class NextResponse extends Response { static json(body, init) { return Response.json(body, init); } }
export function after() { throw new Error("a book leaves nothing for after the answer"); }
`),
};
nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (FAKES[specifier]) return { url: FAKES[specifier], shortCircuit: true };
    if (specifier.startsWith("@/")) {
      const base = join(ROOT, specifier.slice(2));
      const file = [base, `${base}.ts`].find((f) => existsSync(f) && statSync(f).isFile());
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

const newKeyPair = async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]);
  return {
    publicJwk: await crypto.subtle.exportKey("jwk", pair.publicKey),
    privateJwk: JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey)),
  };
};
const keyPair = newKeyPair();
const otherKeyPair = newKeyPair();

declare global {
  var __bookFakes: { sheets: unknown; db: D1Database | null; assets: unknown; key?: string };
}
Object.assign(process.env, {
  CASHFREE_APP_ID: "aaaa", CASHFREE_SECRET_KEY: "ssss",
  GOOGLE_SERVICE_ACCOUNT_EMAIL: "bot@sheets.invalid", GOOGLE_PRIVATE_KEY: "none", GOOGLE_SHEETS_ID: "sheet-one",
});

// ── The world ───────────────────────────────────────────────────────────────

/** Each world starts an hour after the last, so no look at the files is kept from one to the next. */
let clock = Date.parse("2026-12-30T06:00:00.000Z");
const LEAD = "dq_1766900000000_aaaaaa";
const OTHER = "dq_1766900000001_bbbbbb";
const PHONE = "9000000001";
const KEYS = BOOKS.map((b) => b.key);
/** The names the PDFs are saved under. */
const NAMES: Record<string, string> = {
  little: "I Eat So Little. Nobody Believes Me", back: "Before Your Weight Comes Back Again",
  mondays: "How Many More Mondays", normal: "Report Says Normal. Body Says No",
};
const FILES = KEYS.map((k) => `${k}.bin`);

type Cells = Partial<Record<(typeof FEE_LEAD_COLUMNS)[number], string>>;
const HER: Cells = { Timestamp: "2026-12-29T06:00:00.000Z", "Lead ID": LEAD, Name: "Test Woman", Phone: PHONE };
const HEADER = [...FEE_LEAD_COLUMNS, ...Array.from({ length: 96 - FEE_LEAD_COLUMNS.length }, (_, i) => `Col ${i}`)] as string[];
const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

async function world(rows: Cells[] = [HER]) {
  clock += HOUR_MS;
  const t = await testDb();
  const at = {
    now: clock, db: t.db as D1Database | null, sheetDown: false,
    files: new Set(FILES), assetsDown: false, noAssets: false, key: "right" as string | undefined,
    orders: {} as Record<string, { status: string; amount: number; payment?: string }>, cashfreeDown: false,
  };
  const looks: string[] = [];
  const asked: string[] = [];
  let sheetReads = 0;

  const grid = [HEADER, ...rows.map((r) => HEADER.map((h) => (r as Record<string, string>)[h] ?? ""))];
  const read = (range: string): string[][] => {
    sheetReads++;
    if (at.sheetDown) throw new Error("503");
    const row = /^Leads!(\d+):(\d+)$/.exec(range);
    if (row) return [grid[Number(row[1]) - 1] ?? []];
    const col = /^Leads!([A-Z]+):([A-Z]+)$/.exec(range);
    assert.ok(col, `unexpected range ${range}`);
    return grid.map((r) => [r[colIndex(col[1])] ?? ""]);
  };
  const values = {
    async get(o: { range: string }) { return { data: { values: read(o.range) } }; },
    async batchGet(o: { ranges: string[]; majorDimension?: string }) {
      return { data: { valueRanges: o.ranges.map((r) => ({ values: o.majorDimension === "COLUMNS" ? [read(r).map((x) => x[0])] : read(r) })) } };
    },
  };
  const { publicJwk, privateJwk } = await keyPair;
  const assets = {
    async fetch(url: string, init: { method: string }) {
      const { pathname } = new URL(url);
      const [, folder, file, ...rest] = pathname.split("/");
      assert.match(folder, /^[a-z0-9]{32}$/);
      assert.deepEqual(rest, []);
      looks.push(`${init.method} ${file}`);
      if (at.assetsDown) throw new Error("no answer");
      if (!at.files.has(file)) return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
      const sealed = init.method === "HEAD" ? null : await sealBook(new TextEncoder().encode(`%PDF ${file}`).buffer as ArrayBuffer, publicJwk);
      return new Response(sealed, { headers: { "content-type": "application/octet-stream", "cache-control": "public, max-age=0" } });
    },
  };
  const fakeFetch = async (input: string | URL) => {
    const url = String(input);
    const base = "https://api.cashfree.com/pg/orders/";
    assert.ok(url.startsWith(base), `called ${url}`);
    if (at.cashfreeDown) throw new DOMException("timed out", "TimeoutError");
    const [id, payments] = url.slice(base.length).split("/");
    asked.push(id);
    const o = at.orders[id];
    if (!o) return Response.json({}, { status: 404 });
    return Response.json(payments ? (o.payment ? [{ payment_status: o.payment }] : []) : { order_status: o.status, order_amount: o.amount });
  };

  async function call(run: () => Promise<Response>) {
    globalThis.__bookFakes = { sheets: { spreadsheets: { values } }, db: at.db, assets: at.noAssets ? undefined : assets, key: at.key === "right" ? privateJwk : at.key };
    const realFetch = globalThis.fetch;
    globalThis.fetch = fakeFetch as typeof fetch;
    mock.timers.enable({ apis: ["Date"], now: at.now });
    const logs: string[] = [];
    const consoles = (["log", "warn", "error", "info"] as const).map((m) => mock.method(console, m, (...a: unknown[]) => void logs.push(a.map(String).join(" "))));
    try {
      const res = await run();
      return { status: res.status, headers: res.headers, body: await res.text(), logs: logs.join("\n") };
    } finally {
      for (const c of consoles) c.mock.restore();
      mock.timers.reset();
      globalThis.fetch = realFetch;
    }
  }
  const open = (book: string, query: Record<string, string> | string = { leadId: LEAD }) =>
    call(async () => {
      const { GET } = await import("../app/api/books/[book]/route.ts");
      return GET(new Request(`https://site.invalid/api/books/${book}?${new URLSearchParams(query)}`), { params: Promise.resolve({ book }) });
    });
  const offered = async () => {
    const r = await call(async () => (await import("../app/api/books/route.ts")).GET());
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    return JSON.parse(r.body) as { on: boolean };
  };
  const order = (n = 0, lead = LEAD) => `fee_${lead}_${at.now + n}`;
  const her = { leadId: LEAD, phoneKey: await feePhoneKey(PHONE) };
  const pay = async (n = 0, who = her) => settlePaid(t.db, { orderId: order(n, who.leadId), amount: CALL_FEE, paidAt: at.now, now: at.now, phoneKey: who.phoneKey });
  return { t, at, looks, asked, open, offered, order, her, pay, sheetReads: () => sheetReads };
}

/** No answer but the PDF may hold a file, and none may hold the folder or her details. */
const FOLDER = /const BOOKS_FOLDER = "([^"]+)"/.exec(readFileSync(join(ROOT, "lib/books-access.ts"), "utf8"))![1];
function assertPage(r: { status: number; headers: Headers; body: string; logs: string }, status: number, words: RegExp) {
  assert.equal(r.status, status);
  assert.match(r.body, words);
  assert.match(r.headers.get("content-type") ?? "", /^text\/html/);
  assert.equal(r.headers.get("cache-control"), "private, no-store");
  assert.match(r.headers.get("x-robots-tag") ?? "", /noindex/);
  assert.doesNotMatch(r.body, /%PDF|Woman|9000000001/);
  assert.doesNotMatch(r.body, /<script|gtm|fbq|—/i);
  assert.match(r.body, /href="\/session-booked/);
  assert.ok(!r.body.includes(FOLDER));
  assert.ok(!r.logs.includes(LEAD) && !r.logs.includes(FOLDER), r.logs);
}
const PAY_FIRST = /Please pay for your call first/;
const LATER = /Please try again in a minute/;

// ── The list ────────────────────────────────────────────────────────────────

test("four books, in order, with the words from the brief", () => {
  assert.deepEqual(BOOKS.map((b) => [b.key, b.title, b.line, b.note]), [
    ["little", "I Eat So Little. Nobody Believes Me.", "3 hidden reasons your weight goes up, and how to find yours.", undefined],
    ["back", "Before Your Weight Comes Back Again", "Why it comes back after a diet, and what to do before the next one.", undefined],
    ["mondays", "How Many More Mondays?", "Why you stop by Thursday, and one small plan that fits your day.", undefined],
    ["normal", "Report Says Normal. Body Says No.", "6 things your thyroid report does not check, and what to ask your doctor.", undefined],
  ]);
  assert.equal(bookHref("little", LEAD), `/api/books/little?leadId=${LEAD}`);
  for (const bad of ["", "Little", "little.pdf", "report", "constructor", null, undefined]) assert.equal(bookOf(bad), null);
});

test("every fee state but an unpaid order opens the books", () => {
  const states: Record<FeeStatus, boolean> = { created: false, paid: true, waived: true, used: true, refunded: true, extra: true };
  for (const [status, opens] of Object.entries(states)) assert.equal(feeOpensBooks(status as FeeStatus), opens, status);
  assert.equal(feeOpensBooks("anything" as FeeStatus), false);
});

test("the folder name is in one server file only, and no page or browser file reaches it", () => {
  assert.match(FOLDER, /^[a-z0-9]{32}$/);
  // The four sealed files stand there, and not one of them reads as a PDF.
  assert.deepEqual(readdirSync(join(ROOT, "public", FOLDER)).sort(), [...FILES].sort());
  for (const f of FILES) {
    const bytes = readFileSync(join(ROOT, "public", FOLDER, f));
    assert.ok(bytes.length > 100_000 && bytes.length < 3_000_000, f);
    assert.ok(!bytes.includes("%PDF") && !bytes.includes("%%EOF"), f);
  }
  const files = ["app", "lib", "public"].flatMap((d) =>
    (readdirSync(join(ROOT, d), { recursive: true, encoding: "utf8" }) as string[]).map((f) => join(d, f)));
  const source = files.filter((f) => /\.(tsx?|css|html|js|json|txt|xml)$|_headers$/.test(f) && statSync(join(ROOT, f)).isFile());
  assert.deepEqual(source.filter((f) => readFileSync(join(ROOT, f), "utf8").includes(FOLDER)), ["lib/books-access.ts"]);
  const importers = source.filter((f) => !f.endsWith(".test.ts") && /from\s+["'][^"']*books-access(\.ts)?["']/.test(readFileSync(join(ROOT, f), "utf8")));
  for (const f of importers) assert.match(f, /^app\/api\//, f);
});

// ── The switch ──────────────────────────────────────────────────────────────

test("the offer shows only with the switch on and all four files deployed", async () => {
  const w = await world();
  assert.deepEqual(await w.offered(), { on: false });
  assert.deepEqual(w.looks, [], "switched off, the files are not looked at");
  await setFlag("books_offer", true, w.t.db);
  assert.deepEqual(await w.offered(), { on: true });
  assert.deepEqual(w.looks, FILES.map((f) => `HEAD ${f}`));
  await setFlag("books_offer", false, w.t.db);
  assert.deepEqual(await w.offered(), { on: false }, "turned off, it hides at once");

  for (const missing of FILES) {
    const m = await world();
    await setFlag("books_offer", true, m.t.db);
    m.at.files.delete(missing);
    assert.deepEqual(await m.offered(), { on: false }, missing);
  }
});

test("one look at the files is used for a minute, then they are looked at again", async () => {
  const w = await world();
  await setFlag("books_offer", true, w.t.db);
  await w.offered();
  await w.offered();
  assert.equal(w.looks.length, 4);
  w.at.files.delete("normal.bin");
  w.at.now += 60_000;
  assert.deepEqual(await w.offered(), { on: false });
  assert.equal(w.looks.length, 8);
});

test("no database, a broken one, no static files or files that do not answer: no offer", async () => {
  for (const change of [
    (at: { db: D1Database | null }) => { at.db = null; },
    (at: { db: D1Database | null }) => { at.db = brokenDb(); },
    (at: { noAssets: boolean }) => { at.noAssets = true; },
    (at: { assetsDown: boolean }) => { at.assetsDown = true; },
    (at: { key?: string }) => { at.key = undefined; },
  ] as ((at: object) => void)[]) {
    const w = await world();
    await setFlag("books_offer", true, w.t.db);
    change(w.at);
    assert.deepEqual(await w.offered(), { on: false });
  }
});

// ── Who opens a book ────────────────────────────────────────────────────────

test("a paid woman opens all four, as a PDF in the tab that nobody stores or lists", async () => {
  const w = await world();
  await w.pay();
  for (const b of BOOKS) {
    const r = await w.open(b.key);
    assert.equal(r.status, 200);
    assert.equal(r.body, `%PDF ${b.key}.bin`);
    assert.deepEqual(
      ["content-type", "content-disposition", "cache-control", "x-robots-tag", "x-content-type-options", "referrer-policy"].map((h) => r.headers.get(h)),
      ["application/pdf", `inline; filename="${NAMES[b.key]}.pdf"`, "private, no-store", "noindex, nofollow", "nosniff", "no-referrer"],
    );
    assert.ok(![...r.headers.values()].some((v) => v.includes(FOLDER)));
    assert.equal(r.logs, "");
  }
  assert.equal(w.sheetReads(), 0, "her own fee needs no sheet");
  assert.deepEqual(w.asked, [], "and no Cashfree");
});

test("waived, used, refunded, paid twice, call over and unused for 30 days: the books stay hers", async () => {
  const cases: Record<string, (w: Awaited<ReturnType<typeof world>>) => Promise<unknown>> = {
    waived: (w) => waiveFee(w.t.db, { ...w.her, now: w.at.now }),
    used: async (w) => {
      await w.pay();
      await bookFee(w.t.db, { ...w.her, uid: "bk_1", startMs: w.at.now + HOUR_MS, now: w.at.now });
      await cancelFee(w.t.db, { uid: "bk_1", by: "her", now: w.at.now });
    },
    refunded: async (w) => {
      await w.pay();
      await actOnFee(w.t.db, { orderId: w.order(), action: "refunded", now: w.at.now });
    },
    extra: async (w) => {
      await w.pay();
      await w.pay(1);
      w.t.sqlite.exec(`DELETE FROM call_fees WHERE status = 'paid'`);
    },
    paid: async (w) => {
      await w.pay();
      w.at.now += FEE_VALID_MS + DAY_MS;
    },
  };
  for (const [status, make] of Object.entries(cases)) {
    const w = await world();
    await make(w);
    assert.deepEqual(w.t.rows("SELECT status FROM call_fees").map((r) => r.status), [status]);
    assert.equal((await w.open("little")).status, 200, status);
  }
});

test("no fee, an unpaid order, another woman's fee: pay first, and no file is read", async () => {
  const none = await world();
  const page = await none.open("little");
  assertPage(page, 403, PAY_FIRST);
  assert.ok(page.body.includes(`href="/session-booked?leadId=${LEAD}"`));

  const unpaid = await world();
  await recordOrder(unpaid.t.db, { ...unpaid.her, orderId: unpaid.order(), amount: CALL_FEE, now: unpaid.at.now });
  unpaid.at.orders[unpaid.order()] = { status: "ACTIVE", amount: CALL_FEE };
  assertPage(await unpaid.open("back"), 403, PAY_FIRST);

  const other = await world([HER, { ...HER, "Lead ID": OTHER, Phone: "9000000002" }]);
  await other.pay(0, { leadId: OTHER, phoneKey: await feePhoneKey("9000000002") });
  for (const query of [{ leadId: LEAD }, { leadId: LEAD, orderId: other.order(0, OTHER) }] as Record<string, string>[]) {
    assertPage(await other.open("mondays", query), 403, PAY_FIRST);
  }
  for (const w of [none, unpaid, other]) assert.deepEqual(w.looks, []);
});

test("only her order id in the address is enough, and an order of another kind is not", async () => {
  const w = await world();
  await w.pay();
  assert.equal((await w.open("normal", { orderId: w.order() })).status, 200);
  assert.equal((await w.open("normal", { order_id: w.order() })).status, 200);
  assertPage(await w.open("normal", { orderId: `prog_${LEAD}_${w.at.now}` }), 403, PAY_FIRST);
});

test("malformed ids open nothing, are not written into the page, and reach neither database nor sheet", async () => {
  const w = await world();
  await w.pay();
  w.at.db = brokenDb();
  for (const bad of ["", "abc", `${LEAD}' OR 1=1`, `"><script>alert(1)</script>`, "../../x", "a".repeat(65), "%"]) {
    const r = await w.open("little", { leadId: bad });
    assertPage(r, 403, PAY_FIRST);
    assert.ok(r.body.includes(`href="/session-booked"`), bad);
  }
  assert.equal(w.sheetReads(), 0);
});

test("a book that does not exist is a 404, for a paid woman too", async () => {
  const w = await world();
  await w.pay();
  for (const name of ["extra", "report.pdf", "__proto__", "..", "REPORT"]) assertPage(await w.open(name), 404, /This book was not found/);
  assert.deepEqual(w.looks, []);
});

test("she took the quiz again on the same phone: the fee of the first quiz opens the books", async () => {
  const w = await world([HER, { ...HER, "Lead ID": OTHER }]);
  await w.pay();
  assert.equal((await w.open("little", { leadId: OTHER })).status, 200);
  w.at.sheetDown = true;
  assertPage(await w.open("little", { leadId: OTHER }), 503, LATER);
  assert.equal((await w.open("little")).status, 200, "by her own lead id no sheet is needed");
});

test("Cashfree confirms a payment that is not written yet: it is written and the book opens", async () => {
  const w = await world();
  await recordOrder(w.t.db, { ...w.her, orderId: w.order(), amount: CALL_FEE, now: w.at.now });
  w.at.orders[w.order()] = { status: "PAID", amount: CALL_FEE };
  assert.equal((await w.open("little")).status, 200);
  assert.deepEqual((await readFees(w.t.db, w.her)).map((f) => f.status), ["paid"]);
  assert.equal((await w.open("little")).status, 200);
  assert.equal(w.asked.length, 1, "the second time needs no Cashfree");
});

test("a payment on its way or no answer from Cashfree: later; a wrong amount: pay first", async () => {
  const w = await world();
  await recordOrder(w.t.db, { ...w.her, orderId: w.order(), amount: CALL_FEE, now: w.at.now });
  w.at.orders[w.order()] = { status: "ACTIVE", amount: CALL_FEE, payment: "PENDING" };
  const later = await w.open("little");
  assertPage(later, 503, LATER);
  assert.equal(later.headers.get("retry-after"), "60");
  w.at.cashfreeDown = true;
  assertPage(await w.open("little"), 503, LATER);
  w.at.cashfreeDown = false;
  w.at.orders[w.order()] = { status: "PAID", amount: 1 };
  assertPage(await w.open("little"), 403, PAY_FIRST);
});

test("the database is down or missing: try again, never the file, even when Cashfree says paid", async () => {
  for (const db of [brokenDb(), null]) {
    const w = await world();
    await w.pay();
    w.at.orders[w.order()] = { status: "PAID", amount: CALL_FEE };
    w.at.db = db;
    assertPage(await w.open("little", { leadId: LEAD, orderId: w.order() }), 503, LATER);
    assert.deepEqual(w.looks, []);
  }
});

test("a missing file, or files that do not answer: try again, and the other books still open", async () => {
  const w = await world();
  await w.pay();
  w.at.files.delete("mondays.bin");
  const r = await w.open("mondays");
  assertPage(r, 503, LATER);
  assert.match(r.logs, /file not read: mondays/);
  assert.equal((await w.open("little")).status, 200);
  w.at.assetsDown = true;
  assertPage(await w.open("little"), 503, LATER);
  w.at.assetsDown = false;
  w.at.noAssets = true;
  assertPage(await w.open("little"), 503, LATER);
});

test("a wrong key, or a file that was changed, opens nothing", async () => {
  const w = await world();
  await w.pay();
  for (const key of ["{}", "not a key", (await otherKeyPair).privateJwk, undefined]) {
    w.at.key = key;
    assertPage(await w.open("little"), 503, LATER);
  }
  const { publicJwk, privateJwk } = await keyPair;
  const sealed = new Uint8Array(await sealBook(new TextEncoder().encode("%PDF one").buffer as ArrayBuffer, publicJwk));
  assert.equal(new TextDecoder().decode((await openSealed(sealed.buffer as ArrayBuffer, privateJwk))!), "%PDF one");
  sealed[sealed.length - 1] ^= 1;
  assert.equal(await openSealed(sealed.buffer as ArrayBuffer, privateJwk), null);
});

test("the switch turned off hides the offer and takes no book back", async () => {
  const w = await world();
  await w.pay();
  await setFlag("books_offer", true, w.t.db);
  assert.deepEqual(await w.offered(), { on: true });
  await setFlag("books_offer", false, w.t.db);
  assert.deepEqual(await w.offered(), { on: false });
  assert.equal((await w.open("little")).status, 200);
});
