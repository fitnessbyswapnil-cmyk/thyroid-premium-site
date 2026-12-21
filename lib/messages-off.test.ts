/**
 * His do-not-message list at the website's own WhatsApp sends (lib/messages-off
 * and the five senders in lib/whatsapp.ts), and the three routes whose sends
 * he types or presses himself.
 *
 * Replaced: the Cloudflare binding (SQLite stands in for D1), fetch, and for
 * the routes the sheet, Drive, the PDF renderer and after(). Nothing leaves
 * the machine. Every name, number and key is made up.
 */
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { NO_MESSAGE_TABLE_SQL, refusalFor, setNoMessage, syncNoMessage } from "./desk-mcp/guard.ts";
import { isMessagesOff, messagesOffSet, withoutMessagesOff, MESSAGES_OFF_KEEP_MS } from "./messages-off.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** They say byHand about who sends her plan (lib/roadmap BY_HAND), and send nothing themselves. */
const PLAN_BY_HAND = ["app/api/admin/roadmap/confirm/route.ts", "lib/desk-mcp/tools-calls.ts", "lib/roadmap.ts"];
const BY_HAND_ROUTES = ["app/api/admin/messages/route.ts", "app/api/admin/precall/route.ts", "app/api/admin/summary/route.ts"];
/** His desk's reply (send_message with byHand): the connection lets it past the list, and the messages route sends it. They send nothing themselves. */
const DESK_BY_HAND = ["lib/desk-mcp/run.ts", "lib/desk-mcp/tools-inbox.ts", "lib/desk-mcp/tools-docs.ts"];

type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const asTsFile = (base: string) => [`${base}.ts`, base].find((f) => existsSync(f) && statSync(f).isFile());
const real = (lib: string) => pathToFileURL(join(ROOT, `lib/${lib}.ts`)).href;

const FAKE_CLOUDFLARE = dataModule(`export const getCloudflareContext = () => ({ env: { LEDGER: globalThis.__off.db } });`);
/** What the three routes get instead of the real modules. */
const ROUTE_FAKES: Record<string, string> = {
  "next/server": dataModule(`
export class NextRequest extends Request {}
export const NextResponse = { json: (body, init) => Response.json(body, init) };
export const after = () => {};`),
  "../_lib": dataModule(`
export const checkAdminKey = () => true;
export const getSheetsClient = async () => { throw new Error("no sheet in this test"); };
export const SHEET_NAME = "Leads";`),
  "@/lib/wa-messages": dataModule(`
export const readMessages = async () => [{ phone: globalThis.__off.her, direction: "in", ts: new Date(Date.now() - 3600000).toISOString() }];
export const appendMessage = async () => {};
export const markThreadRead = async () => {};`),
  "@/lib/bridge-settings": dataModule(`export const liveBridgeConfig = async () => ({ missing: [] });`),
  "@/lib/drive": dataModule(`
export * from ${JSON.stringify(real("drive"))};
export const readNotesDoc = async () => globalThis.__off.notes;
export const saveClientFile = async () => ({ id: "file-1", url: "https://drive.example.test/file-1" });`),
  "@/lib/pdf-render": dataModule(`
export * from ${JSON.stringify(real("pdf-render"))};
export const renderPdf = async () => new Uint8Array([1, 2, 3]);`),
  "@/lib/cal-bookings": dataModule(`export const fetchBookings = async () => ({ bookings: [] });`),
  "@/lib/journey-marks": dataModule(`export const recordMark = async () => {};`),
};

nodeModule.registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@opennextjs/cloudflare") return { url: FAKE_CLOUDFLARE, shortCircuit: true };
    const fake = BY_HAND_ROUTES.some((r) => context.parentURL?.endsWith(`/${r}`)) ? ROUTE_FAKES[specifier] : undefined;
    if (fake) return { url: fake, shortCircuit: true };
    const file = specifier.startsWith("@/") ? asTsFile(join(ROOT, specifier.slice(2))) : undefined;
    return file ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});

const HER = "9000000001";
const OTHER = "9000000002";
const OWNER = "9000000009";
const OFF = { sent: false, skipped: "messages_off" };

type Call = { url: string; to: string | null };
const g = globalThis as unknown as { __off: { db: unknown; her: string; notes: unknown }; fetch: typeof fetch };
const realFetch = globalThis.fetch;
let calls: Call[];
let d: ReturnType<typeof sqliteD1>;
let listReads: number;

/** A database with these numbers on the list; counts the reads of the list alone. */
function listed(phones: string[], opts: { failReads?: boolean; noTable?: boolean } = {}) {
  d = sqliteD1({ schema: opts.noTable ? [] : [NO_MESSAGE_TABLE_SQL], failReads: opts.failReads });
  if (!opts.noTable) for (const p of phones) d.sql.prepare("INSERT INTO desk_no_message (phone, added_at) VALUES (?, 1)").run(p);
  listReads = 0;
  const prepare = d.db.prepare.bind(d.db);
  const db = { ...d.db, prepare: (q: string) => { if (/FROM desk_no_message/.test(q)) listReads++; return prepare(q); } } as typeof d.db;
  g.__off = { db, her: `91${HER}`, notes: null };
  return db;
}

beforeEach(() => {
  for (const k of Object.keys(process.env)) if (k.startsWith("GOOGLE_") || k.startsWith("WHATSAPP_")) delete process.env[k];
  process.env.WHATSAPP_TOKEN = "test";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "1";
  process.env.OWNER_ALERT_PHONE = OWNER;
  calls = [];
  listed([HER]);
  g.fetch = (async (url: string, init: RequestInit) => {
    const to = typeof init.body === "string" ? (JSON.parse(init.body) as { to: string }).to : null;
    calls.push({ url: String(url), to });
    return Response.json(String(url).endsWith("/media") ? { id: "media-1" } : { messages: [{ id: "wamid.TEST" }] });
  }) as typeof fetch;
});
after(() => { g.fetch = realFetch; });

/** Runs with the console kept, and hands back what it said. */
async function heard<T>(run: () => Promise<T>): Promise<{ out: T; said: string }> {
  const saved = { log: console.log, warn: console.warn, error: console.error };
  const lines: string[] = [];
  console.log = console.warn = console.error = (...a: unknown[]) => { lines.push(a.join(" ")); };
  try {
    return { out: await run(), said: lines.join("\n") };
  } finally {
    Object.assign(console, saved);
  }
}

const wa = () => import("./whatsapp.ts");
const SENDERS: [string, (to: string) => Promise<{ sent: boolean; skipped?: string }>][] = [
  ["template", async (to) => (await wa()).sendWhatsAppTemplate(to, "test_template_v1", ["Asha"])],
  ["text", async (to) => (await wa()).sendWhatsAppText(to, "Hello")],
  ["video", async (to) => (await wa()).sendWhatsAppVideo(to, "https://example.test/v.mp4")],
  ["document", async (to) => (await wa()).sendWhatsAppDocument(to, new Uint8Array([1]), "a.pdf")],
  ["buttons", async (to) => (await wa()).sendWhatsAppButtons(to, "Hello", [{ id: "a", title: "Yes" }])],
];

// ── The five senders ────────────────────────────────────────────────────────

for (const [name, send] of SENDERS) {
  test(`${name}: a number on the list is refused before anything reaches Meta, however it is written; another number goes`, async () => {
    await heard(async () => {
      for (const to of [HER, `+91 ${HER}`, `91${HER}`, `0${HER}`]) assert.deepEqual(await send(to), OFF, to);
      assert.deepEqual(calls, [], "not even an upload");
      assert.equal((await send(OTHER)).sent, true);
    });
    assert.equal(calls.at(-1)?.to, `91${OTHER}`);
  });
}

test("his own typed text and pressed document still go to a number on the list, with no read of the list", async () => {
  const { sendWhatsAppText, sendWhatsAppDocument } = await wa();
  await heard(async () => {
    assert.equal((await sendWhatsAppText(HER, "Hello", { byHand: true })).sent, true);
    assert.equal((await sendWhatsAppDocument(HER, new Uint8Array([1]), "a.pdf", "", { byHand: true })).sent, true);
    assert.deepEqual(await sendWhatsAppText(HER, "Hello", { byHand: false }), OFF);
  });
  assert.equal(calls.filter((c) => c.to === `91${HER}`).length, 2);
  assert.equal(listReads, 1, "only the last one asked");
});

test("sixty sends read the list once", async () => {
  const { sendWhatsAppText } = await wa();
  await heard(async () => {
    for (let i = 0; i < 60; i++) await sendWhatsAppText(i % 10 ? `90000001${String(i).padStart(2, "0")}` : HER, "Hello");
  });
  assert.equal(calls.length, 54);
  assert.equal(listReads, 1);
});

test("an alert to his own phone reads nothing", async () => {
  const { sendWhatsAppText } = await wa();
  await heard(async () => assert.equal((await sendWhatsAppText(OWNER, "Hello")).sent, true));
  assert.equal(listReads, 0);
});

test("a list that cannot be read: a single send goes, and the log names no number", async () => {
  listed([HER], { failReads: true });
  const { sendWhatsAppText } = await wa();
  const { out, said } = await heard(() => sendWhatsAppText(HER, "Hello"));
  assert.equal(out.sent, true);
  assert.match(said, /do-not-message list unreadable/);
  assert.ok(!said.includes(HER));
});

// ── The list ────────────────────────────────────────────────────────────────

test("the list is read again after a minute, and a failed read is not kept", async () => {
  let now = 1_000_000;
  const db = listed([HER]);
  const deps = { db: async () => db, now: () => now };
  assert.equal(await isMessagesOff(OTHER, deps), false);
  d.sql.prepare("INSERT INTO desk_no_message (phone, added_at) VALUES (?, 2)").run(OTHER);
  now += MESSAGES_OFF_KEEP_MS - 1;
  assert.equal(await isMessagesOff(OTHER, deps), false);
  now += 1;
  assert.equal(await isMessagesOff(OTHER, deps), true);
  assert.equal(listReads, 2);

  let down = true;
  const flaky = { ...db, prepare: (q: string) => { if (down) throw new Error("D1_ERROR: Network connection lost."); return db.prepare(q); } } as typeof db;
  const flakyDeps = { db: async () => flaky, now: () => now };
  await heard(async () => assert.equal(await isMessagesOff(HER, flakyDeps), null));
  down = false;
  assert.equal(await isMessagesOff(HER, flakyDeps), true);
});

test("a read that fails after a good one answers with the last list, and the next call asks again", async () => {
  let now = 1_000_000;
  let down = false;
  const db = listed([HER]);
  const flaky = { ...db, prepare: (q: string) => { if (down) throw new Error("D1_ERROR: Network connection lost."); return db.prepare(q); } } as typeof db;
  const deps = { db: async () => flaky, now: () => now };
  assert.equal(await isMessagesOff(HER, deps), true);
  now += MESSAGES_OFF_KEEP_MS + 1_000;
  down = true;
  const { said } = await heard(async () => assert.equal(await isMessagesOff(HER, deps), true));
  assert.match(said, /do-not-message list unreadable/);
  down = false;
  d.sql.prepare("DELETE FROM desk_no_message").run();
  assert.equal(await isMessagesOff(HER, deps), false, "the last list was not kept as a new one");
});

test("a change he makes on the desk counts at once, and so does one another worker saved when he presses a send", async () => {
  const db = listed([HER]);
  const deps = { db: async () => db, now: () => 1_000_000 };
  assert.equal(await isMessagesOff(OTHER, deps), false);
  await setNoMessage(db, OTHER, true, 1);
  assert.equal(await isMessagesOff(OTHER, deps), true);
  await setNoMessage(db, OTHER, false, 1);
  assert.equal(await isMessagesOff(OTHER, deps), false);
  await syncNoMessage(db, [OTHER], 1);
  assert.equal(await isMessagesOff(OTHER, deps), true);

  d.sql.prepare("DELETE FROM desk_no_message WHERE phone = ?").run(OTHER);
  assert.equal(await refusalFor(db, OTHER), null);
  assert.equal(await isMessagesOff(OTHER, deps), false, "the sender agrees with the desk's own check");
});

test("a fresh read goes to the database and is then kept for the senders", async () => {
  const db = listed([]);
  const deps = { db: async () => db, now: () => 1_000_000 };
  await messagesOffSet(deps);
  d.sql.prepare("INSERT INTO desk_no_message (phone, added_at) VALUES (?, 2)").run(HER);
  assert.equal((await messagesOffSet({ ...deps, fresh: true }))!.has(HER), true);
  assert.equal(await isMessagesOff(HER, deps), true);
  assert.equal(listReads, 2);
});

test("a fresh read that fails is unknown, so the poll holds its marketing; a single send still has the last list", async () => {
  let down = false;
  const db = listed([HER]);
  const flaky = { ...db, prepare: (q: string) => { if (down) throw new Error("D1_ERROR: Network connection lost."); return db.prepare(q); } } as typeof db;
  const deps = { db: async () => flaky, now: () => 1_000_000 };
  assert.equal(await isMessagesOff(HER, deps), true);
  down = true;
  await heard(async () => assert.equal(await messagesOffSet({ ...deps, fresh: true }), null));
  assert.equal(await isMessagesOff(HER, deps), true);
});

test("a read under way when he saves a change does not bring the old list back", async () => {
  const db = listed([HER]);
  let letGo = () => {};
  let hold = true;
  const slow = {
    ...db,
    prepare: (q: string) => {
      const stmt = db.prepare(q);
      if (!hold || !/^SELECT phone FROM desk_no_message/.test(q)) return stmt;
      hold = false;
      return { ...stmt, all: async () => { const rows = await stmt.all(); await new Promise<void>((r) => { letGo = r; }); return rows; } };
    },
  } as typeof db;
  const deps = { db: async () => slow, now: () => 1_000_000 };
  const early = isMessagesOff(OTHER, deps);
  await new Promise((r) => setTimeout(r, 5));
  await setNoMessage(slow, OTHER, true, 1);
  letGo();
  assert.equal(await early, false, "the early read answers with what it saw");
  assert.equal(await isMessagesOff(OTHER, deps), true, "the next one sees his change");
});

test("no table yet, or no database: nobody is on the list", async () => {
  const db = listed([], { noTable: true });
  assert.deepEqual([...(await messagesOffSet({ db: async () => db }))!], []);
  assert.deepEqual([...(await messagesOffSet({ db: async () => null }))!], []);
});

test("rows of listed numbers lose the phone and nothing else; positions and other rows stay", () => {
  const rows = [["Asha", `+91 ${HER}`, "x"], ["Bina", OTHER, "y"], ["Chitra"]];
  const r = withoutMessagesOff(rows, 1, new Set([HER]));
  assert.deepEqual(r.rows, [["Asha", "", "x"], ["Bina", OTHER, "y"], ["Chitra"]]);
  assert.deepEqual([...r.off], [2], "the sheet row number");
  assert.equal(rows[0][1], `+91 ${HER}`, "the sheet's own rows are not changed");
  assert.equal(r.rows[1], rows[1]);
  for (const off of [null, new Set<string>()]) assert.equal(withoutMessagesOff(rows, 1, off).rows, rows);
});

// ── The three routes he presses ─────────────────────────────────────────────

async function press(route: string, body: Record<string, unknown>) {
  const { POST } = (await import(`../${route}`)) as { POST: (r: Request) => Promise<Response> };
  const { out } = await heard(() => POST(new Request("https://desk.example.test/", { method: "POST", body: JSON.stringify(body) })));
  return { status: out.status, body: (await out.json()) as Record<string, unknown> };
}
const card = { name: "Asha Demo", phone: HER, when: "2026-12-16T09:30:00Z", send: true };

test("his inbox reply reaches a number on the list", async () => {
  const r = await press(BY_HAND_ROUTES[0], { phone: HER, text: "Hello" });
  assert.deepEqual([r.status, r.body.ok], [200, true]);
  assert.deepEqual(calls.map((c) => c.to), [`91${HER}`]);
});

test("her pre-call PDF, sent by him, reaches a number on the list", async () => {
  const r = await press(BY_HAND_ROUTES[1], { ...card, markers: [{ marker: "TSH", value: "5.8", range: "0.4-4.0", flag: "high" }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(calls.map((c) => c.to), [null, `91${HER}`], "the upload, then the message");
});

test("her summary PDF, sent by him, reaches a number on the list", async () => {
  const section = (o: object) => ({ text: "", items: [], rows: [], ...o });
  g.__off.notes = {
    id: "doc-1", url: "https://docs.example.test/doc-1", title: "", updatedAt: "",
    sections: { blockers: section({ items: ["Vitamin D is low"] }), price: section({ text: "20000" }) },
  };
  const r = await press(BY_HAND_ROUTES[2], card);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(calls.map((c) => c.to), [null, `91${HER}`]);
});

test("a no-show mark's new-time message to a number on the list is skipped by its sender; another number gets it", async () => {
  const { runShowUpStage, NOSHOW_REBOOK_TEMPLATE } = await import("./show-up.ts");
  const { sendWhatsAppTemplate, isTemplateConfigError } = await wa();
  const db = listed([HER]);
  const noShow = (uid: string, phone: string) => ({
    stage: "noshow_rebook" as const, uid, phone, name: "Asha", rowNumber: 2, sessionAt: 0, template: NOSHOW_REBOOK_TEMPLATE, params: ["Asha"], buttonParam: "lead_test_1",
  });
  const { out } = await heard(() =>
    runShowUpStage([noShow("uid-1", HER), noShow("uid-2", OTHER)], {
      takeSend: () => true,
      db: async () => db,
      send: (s) => sendWhatsAppTemplate(s.phone, s.template, s.params, undefined, s.buttonParam),
      isConfigError: isTemplateConfigError,
    }),
  );
  assert.deepEqual(out.map((r) => [r.sent, r.detail]), [[false, "messages_off"], [true, undefined]]);
  assert.deepEqual(calls.map((c) => c.to), [`91${OTHER}`], "nothing reached Meta for her");
});

// ── The source ──────────────────────────────────────────────────────────────

const SOURCE = (() => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name);
      if (e.isDirectory()) walk(path);
      else if (/\.(tsx?|m?js)$/.test(e.name) && !/\.(test|testkit)\.ts$/.test(e.name)) files.push(path);
    }
  };
  for (const dir of ["app", "lib"]) walk(join(ROOT, dir));
  files.push(join(ROOT, "custom-worker.js"));
  return files.map((f) => ({ file: relative(ROOT, f), text: readFileSync(f, "utf8") }));
})();
const filesWith = (re: RegExp) => SOURCE.filter((s) => re.test(s.text)).map((s) => s.file).sort();

test("only lib/whatsapp.ts sends to Meta, and each of its message calls asks the list first", () => {
  assert.ok(SOURCE.length > 100);
  assert.deepEqual(filesWith(/messaging_product/), ["lib/whatsapp.ts"]);
  assert.deepEqual(
    SOURCE.filter((s) => /graph\.facebook\.com/.test(s.text) && /\/messages[`'"?]/.test(s.text)).map((s) => s.file),
    ["lib/whatsapp.ts"],
  );
  const text = SOURCE.find((s) => s.file === "lib/whatsapp.ts")!.text;
  const bodies = text.split(/^(?=(?:export )?(?:async )?function )/m).filter((f) => /\/messages`/.test(f));
  assert.equal(bodies.length, 5);
  for (const f of bodies) {
    const check = f.indexOf("await messagesOff(recipient)");
    assert.ok(check > 0 && check < f.indexOf("fetch("), f.slice(0, 60));
  }
});

test("only his typed reply and his two pressed PDFs may say byHand", () => {
  // The type and the rule live in these two; everywhere else the word is a caller.
  const home = ["lib/messages-off.ts", "lib/whatsapp.ts", ...PLAN_BY_HAND, ...DESK_BY_HAND];
  for (const file of PLAN_BY_HAND) assert.doesNotMatch(SOURCE.find((s) => s.file === file)!.text, /lib\/whatsapp|\/whatsapp\.ts|sendWhatsApp/, file);
  for (const file of DESK_BY_HAND) assert.doesNotMatch(SOURCE.find((s) => s.file === file)!.text, /sendWhatsApp|graph\.facebook/, file);
  assert.deepEqual(filesWith(/\bbyHand\b/i).filter((f) => !home.includes(f)), BY_HAND_ROUTES);
  assert.equal(SOURCE.find((s) => s.file === "lib/whatsapp.ts")!.text.match(/byHand: true/g), null, "no sender says it for itself");
  for (const route of BY_HAND_ROUTES) {
    assert.equal(SOURCE.find((s) => s.file === route)!.text.match(/byHand/g)?.length, 1, route);
    // Nothing that runs by itself presses them for him.
    const path = route.slice("app".length, -"/route.ts".length);
    const auto = SOURCE.filter((s) => /^(app\/api\/(cron|.*webhook)|lib\/jobs|custom-worker)/.test(s.file));
    const pressed = auto.filter((s) => s.text.split("\n").some((line) => line.includes(path) && !/^\s*(\*|\/[/*])/.test(line)));
    assert.deepEqual(pressed.map((s) => s.file), [], path);
  }
});

test("the poll reads the list once, before it plans, and hands it to the jobs; every webhook reply is wired to it", () => {
  const text = (file: string) => SOURCE.find((s) => s.file === file)!.text;
  const cron = text("app/api/cron/payment-reminder/route.ts");
  assert.equal(cron.match(/messagesOffSet\(\{ fresh: true \}\)/g)?.length, 1);
  assert.equal(cron.match(/messagesOffSet\(/g)?.length, 1);
  assert.ok(cron.indexOf("withoutMessagesOff(sheetRows") < cron.search(/= plan[A-Z]\w+\(\{/));
  assert.match(cron, /^\s*messagesOff,$/m, "handed to the jobs");
  const hook = text("app/api/whatsapp-webhook/route.ts");
  assert.equal(
    hook.match(/isMessagesOff: \(phone\) => isMessagesOff\(phone\),/g)?.length,
    hook.match(/isOptedOut: \(phone\) => isOptedOut\(phone\),/g)?.length,
  );
});
