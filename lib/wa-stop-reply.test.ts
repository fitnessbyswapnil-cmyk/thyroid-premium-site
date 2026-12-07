/**
 * The one reply to STOP (lib/wa-webhook + lib/wa-optout): sent only when this
 * STOP put her on the list just now, at most once per number, only from a
 * trusted request, always inside after(), and mirrored into her thread.
 *
 * Fakes only: the D1 list runs the real migration on SQLite, and the default
 * sender (sendWhatsAppText) meets a replaced fetch. Nothing reaches Meta.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { processWebhook, type AppendInput, type WaWebhook, type WebhookDeps } from "./wa-webhook.ts";
import { recordOptOut, STOP_REPLY_TEXT, type OptOutRecord } from "./wa-optout.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";

const HER = "919800000001";
const OTHER = "919800000002";

type SendCall = { to: string; text: string };

function fake(o: {
  record?: (phone: string) => Promise<OptOutRecord | boolean>;
  send?: (to: string, text: string) => Promise<{ sent: boolean; messageId?: string; skipped?: string; error?: string }>;
  failMirror?: boolean;
  defaultSender?: boolean;
} = {}) {
  const calls = {
    appended: [] as AppendInput[],
    optOuts: [] as string[],
    sent: [] as SendCall[],
    after: [] as (() => Promise<void>)[],
    logs: [] as string[],
  };
  const deps: WebhookDeps = {
    appendMessage: async (m) => {
      if (o.failMirror && m.direction === "out") throw new Error("Sheets 503");
      calls.appended.push(m);
    },
    recordStatuses: async (items) => items.length,
    recordOptOut: async (p) => {
      calls.optOuts.push(p);
      return o.record ? o.record(p) : "added";
    },
    sendReportReceived: async () => ({ success: true }),
    saveReport: async () => ({ saved: true, created: true }),
    after: (w) => {
      calls.after.push(w);
    },
    log: (l) => calls.logs.push(l),
    error: (l) => calls.logs.push(l),
  };
  if (!o.defaultSender) {
    deps.sendText = async (to, text) => {
      calls.sent.push({ to, text });
      return o.send ? o.send(to, text) : { sent: true, messageId: "wamid.REPLY" };
    };
  }
  const runAfter = async () => {
    for (const w of calls.after.splice(0)) await w();
  };
  return { deps, calls, runAfter };
}

const msg = (id: string, body: string, from = HER) => ({ from, id, timestamp: "1796032800", type: "text", text: { body } });
const hook = (...messages: object[]): WaWebhook => ({ entry: [{ changes: [{ value: { messages } as never }] }] });

// ── When it is sent ──────────────────────────────────────────────────────────

test("a STOP that puts her on the list now gets exactly the reply, in after(), mirrored into her thread", async () => {
  const f = fake();
  const r = await processWebhook(hook(msg("wamid.STOP", "Stop")), f.deps, { trusted: true });
  assert.equal(r.optOuts, 1);
  assert.equal(f.calls.sent.length, 0, "nothing is sent before the response: the send lives in after()");
  assert.equal(f.calls.after.length, 1, "one deferred job, the reply");
  await f.runAfter();
  assert.deepEqual(f.calls.sent, [{ to: HER, text: "Done ✅ You will not get any more messages from us." }]);
  const out = f.calls.appended.filter((m) => m.direction === "out");
  assert.equal(out.length, 1);
  assert.equal(out[0].phone, HER);
  assert.equal(out[0].text, `[stop reply] ${STOP_REPLY_TEXT}`);
  assert.equal(out[0].messageId, "wamid.REPLY");
  assert.equal(out[0].read, true, "our own message never shows as unread");
  // Her STOP is stored first, so the thread reads STOP, then the reply.
  assert.deepEqual(f.calls.appended.map((m) => m.messageId), ["wamid.STOP", "wamid.REPLY"]);
});

test("already on the list, a failed store, or a store that cannot say: no reply", async () => {
  for (const answer of ["already", false, true] as const) {
    const f = fake({ record: async () => answer });
    await processWebhook(hook(msg("wamid.STOP", "STOP")), f.deps, { trusted: true });
    await f.runAfter();
    assert.equal(f.calls.optOuts.length, 1, String(answer));
    assert.deepEqual(f.calls.sent, [], `recorded=${answer}: no reply`);
    assert.equal(f.calls.appended.filter((m) => m.direction === "out").length, 0, String(answer));
  }
  const threw = fake({ record: async () => { throw new Error("D1 down"); } });
  await processWebhook(hook(msg("wamid.STOP", "STOP")), threw.deps, { trusted: true });
  await threw.runAfter();
  assert.deepEqual(threw.calls.sent, [], "a store that threw: no reply");
});

test("an untrusted request records nothing and sends nothing", async () => {
  const f = fake();
  const r = await processWebhook(hook(msg("wamid.STOP", "STOP")), f.deps, { trusted: false });
  await f.runAfter();
  assert.equal(r.optOuts, 0);
  assert.deepEqual(f.calls.optOuts, []);
  assert.deepEqual(f.calls.sent, []);
  assert.equal(f.calls.after.length, 0);
});

test("only a whole-message STOP is answered; a sentence with 'stop' in it is not", async () => {
  const f = fake();
  await processWebhook(hook(msg("wamid.T", "I can't stop eating sweets"), msg("wamid.H", "Hi")), f.deps, { trusted: true });
  await f.runAfter();
  assert.deepEqual(f.calls.optOuts, []);
  assert.deepEqual(f.calls.sent, []);
});

// ── At most once per number, against the real list ──────────────────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb(): Promise<D1Database | null> {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/0010_wa_optout.sql", import.meta.url), "utf8"));
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) { args = values; return stmt; },
      async first<T>() { return plain(sqlite.prepare(sql).get(...args)) as T | null; },
      async all<T>() { return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] }; },
      async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }; },
    };
    return stmt;
  };
  return {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      const out = [];
      for (const s of statements) out.push(await s.all<T>());
      return out;
    },
  };
}

test("two STOPs in one delivery, a Meta resend and a later STOP: one reply per number, ever", async (t) => {
  const db = await openDb();
  if (!db) return t.skip("node:sqlite unavailable");
  const store = (phone: string) => recordOptOut(phone, { db: async () => db });
  const f = fake({ record: store });
  await processWebhook(hook(msg("wamid.1", "STOP"), msg("wamid.2", "unsubscribe"), msg("wamid.3", "stop", OTHER)), f.deps, { trusted: true });
  await f.runAfter();
  assert.deepEqual(f.calls.sent.map((s) => s.to), [HER, OTHER], "one each, never two to her");

  // Meta resends the same delivery, and a week later she says it again.
  await processWebhook(hook(msg("wamid.1", "STOP")), f.deps, { trusted: true });
  await processWebhook(hook(msg("wamid.9", "Stop please")), f.deps, { trusted: true });
  await f.runAfter();
  assert.equal(f.calls.sent.length, 2, "no second reply");
  assert.equal(f.calls.optOuts.length, 5, "every STOP still reaches the list");
});

test("a store with no row count says 'already', so it never answers twice", async () => {
  const noCount: D1Database = {
    prepare() {
      const stmt: D1PreparedStatement = {
        bind() { return stmt; },
        async first() { return null; },
        async all() { return { results: [] }; },
        async run() { return {}; },
      };
      return stmt;
    },
    async batch() { return []; },
  };
  assert.equal(await recordOptOut("9800000001", { db: async () => noCount }), "already");
});

// ── When the send fails ──────────────────────────────────────────────────────

test("a refused send is logged by last four digits, not mirrored, and not retried", async () => {
  const f = fake({ send: async () => ({ sent: false, error: "131047: window closed" }) });
  await processWebhook(hook(msg("wamid.STOP", "STOP")), f.deps, { trusted: true });
  await f.runAfter();
  assert.equal(f.calls.sent.length, 1);
  assert.equal(f.calls.appended.filter((m) => m.direction === "out").length, 0);
  assert.ok(f.calls.logs.some((l) => /STOP reply to \*\*\*0001 not sent: 131047/.test(l)));
  assert.equal(f.calls.after.length, 0, "nothing queued again");
});

test("a failed mirror never throws out of after(); logs never carry her full number", async () => {
  const f = fake({ failMirror: true });
  await processWebhook(hook(msg("wamid.STOP", "STOP")), f.deps, { trusted: true });
  await f.runAfter();
  assert.equal(f.calls.sent.length, 1);
  assert.ok(f.calls.logs.some((l) => /STOP reply to \*\*\*0001 sent, but the Messages tab mirror failed/.test(l)));
  assert.ok(!f.calls.logs.join("\n").includes(HER), "never the full number");
});

// ── The default sender is lib/whatsapp sendWhatsAppText ──────────────────────

test("without an injected sender it goes out through sendWhatsAppText as one free-form text", async () => {
  const saved = { fetch: globalThis.fetch, env: { ...process.env } };
  const graph: { url: string; body: Record<string, unknown> }[] = [];
  process.env.WHATSAPP_TOKEN = "tok";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "PNID";
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (!u.startsWith("https://graph.facebook.com/")) throw new Error(`no network in tests: ${u}`);
    graph.push({ url: u, body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify({ messages: [{ id: "wamid.GRAPH" }] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const f = fake({ defaultSender: true });
    await processWebhook(hook(msg("wamid.STOP", "STOP")), f.deps, { trusted: true });
    assert.equal(graph.length, 0, "nothing before after() runs");
    await f.runAfter();
    assert.equal(graph.length, 1);
    assert.match(graph[0].url, /\/PNID\/messages$/);
    assert.equal(graph[0].body.type, "text");
    assert.equal(graph[0].body.to, HER);
    assert.deepEqual((graph[0].body.text as { body: string }).body, STOP_REPLY_TEXT);
    assert.equal(f.calls.appended.find((m) => m.direction === "out")?.messageId, "wamid.GRAPH");
  } finally {
    globalThis.fetch = saved.fetch;
    process.env = saved.env;
  }
});

// ── The words ────────────────────────────────────────────────────────────────

test("the reply is the agreed sentence: plain, no dashes, none of the banned words", () => {
  assert.equal(STOP_REPLY_TEXT, "Done ✅ You will not get any more messages from us.");
  assert.doesNotMatch(STOP_REPLY_TEXT, /[–—]/);
  assert.doesNotMatch(STOP_REPLY_TEXT, /\b(unlock|elevate|transform|journey|weigh)/i);
});
