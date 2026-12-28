/**
 * assessment_result_v3, wired (docs/templates/assessment_result_v3.md):
 *   - the send (lib/whatsapp sendQuizResult): v3 only with its flag on and
 *     never to a money-gated woman, and a v3 Meta refuses as a template
 *     config error goes again as v2;
 *   - her tap on one of its two quick replies (lib/whatsapp
 *     runResultButtonReplies, from the WhatsApp webhook): one line back, only
 *     for a verified delivery, while the switch result_reply covers her, to a
 *     number that has not replied STOP, once per tapped message;
 *   - the poll reads the flag once, and only when a welcome may go.
 *
 * No test here reaches Meta, WhatsApp, Google or D1: Meta is a stubbed
 * fetch, D1 is node:sqlite, and every name and number is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";
import { claimKind, PRECALL_CLAIMS_DDL } from "./precall-story.ts";
import { allModesOff, MODE_DEFAULTS, type Modes, type SendMode } from "./send-modes.ts";
import type { WaWebhook } from "./wa-webhook.ts";
import { ASSESSMENT_RESULT_V2, ASSESSMENT_RESULT_V3, resultButtonReply } from "./welcome-plan.ts";
import {
  DECODE_PAGE_URL,
  RESULT_REPLY_KIND,
  resultButtonTapsOf,
  runResultButtonReplies,
  sendQuizResult,
  type ResultButtonTap,
  type ResultReplyDeps,
  type WhatsAppResult,
} from "./whatsapp.ts";

const NOW = Date.parse("2026-12-12T06:00:00.000Z");
const LEAD = { name: "Test Lead", phone: "9999900001", leadId: "dq_test_1" };
const OWNER = { name: "Test Owner", phone: "9999900009" };
const SCORE = { score: "43", markers: "3" };

// ── The send: Meta stubbed ───────────────────────────────────────────────────

type Answer = "ok" | "missing" | "transient";
type Sent = { name: string; params: string[]; buttonParam: string | null };

/**
 * Every template send answered by `answers[name]` (default "ok"): "missing" is
 * Meta's 132001 (a config error), "transient" a 131000 that may be gone next
 * run. No Google variable is set, so the inbox mirror stops before it builds
 * a client.
 */
async function withMeta(answers: Record<string, Answer>, run: (sent: Sent[]) => Promise<void>) {
  const saved = { fetch: globalThis.fetch, env: { ...process.env }, error: console.error, log: console.log };
  const sent: Sent[] = [];
  process.env.WHATSAPP_TOKEN = "test-token";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "TESTPNID";
  delete process.env.WHATSAPP_TEMPLATE_LANG;
  delete process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  delete process.env.GOOGLE_PRIVATE_KEY;
  delete process.env.GOOGLE_SHEETS_ID;
  console.error = () => {};
  console.log = () => {};
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      template?: { name?: string; components?: { type: string; parameters: { text: string }[] }[] };
    };
    const name = body.template?.name ?? "";
    const parts = body.template?.components ?? [];
    sent.push({
      name,
      params: (parts.find((c) => c.type === "body")?.parameters ?? []).map((p) => p.text),
      buttonParam: parts.find((c) => c.type === "button")?.parameters[0]?.text ?? null,
    });
    const answer = answers[name] ?? "ok";
    if (answer === "missing") {
      return new Response(JSON.stringify({ error: { code: 132001, message: "Template name does not exist in the translation" } }), {
        status: 404, headers: { "content-type": "application/json" },
      });
    }
    if (answer === "transient") {
      return new Response(JSON.stringify({ error: { code: 131000, message: "Something went wrong" } }), {
        status: 500, headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ messages: [{ id: "wamid.test" }] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await run(sent);
  } finally {
    globalThis.fetch = saved.fetch;
    process.env = saved.env;
    console.error = saved.error;
    console.log = saved.log;
  }
}

const names = (sent: Sent[]) => [...new Set(sent.map((s) => s.name))];
const notCapped = { capped: async () => false };

test("flag on: v3 goes, with v2's four values and her lead id for the result button", async () => {
  await withMeta({}, async (sent) => {
    const { result, template } = await sendQuizResult(LEAD.phone, LEAD.name, LEAD.leadId, SCORE, NOW, { buttonsApproved: true }, notCapped);
    assert.equal(result.sent, true);
    assert.equal(template, ASSESSMENT_RESULT_V3);
    assert.deepEqual(sent, [{ name: ASSESSMENT_RESULT_V3, params: ["Test", "12 December 2026", "43", "3"], buttonParam: LEAD.leadId }]);
  });
});

test("flag off, or not passed at all (quiz-lead passes nothing): v2, and v3 is never tried", async () => {
  for (const opts of [{ buttonsApproved: false }, {}]) {
    await withMeta({}, async (sent) => {
      const { result, template } = await sendQuizResult(LEAD.phone, LEAD.name, LEAD.leadId, SCORE, NOW, opts, notCapped);
      assert.equal(result.sent, true);
      assert.equal(template, ASSESSMENT_RESULT_V2);
      assert.deepEqual(names(sent), [ASSESSMENT_RESULT_V2]);
    });
  }
});

test("a money-gated woman (result-only) gets v2 even with the flag on: 'Book my call' asks her to book", async () => {
  await withMeta({}, async (sent) => {
    const { result, template } = await sendQuizResult(LEAD.phone, LEAD.name, LEAD.leadId, SCORE, NOW, { resultOnly: true, buttonsApproved: true }, notCapped);
    assert.equal(result.sent, true);
    assert.equal(template, ASSESSMENT_RESULT_V2);
    assert.deepEqual(names(sent), [ASSESSMENT_RESULT_V2]);
  });
});

test("v3 refused as a template config error: v2 goes instead, never silence", async () => {
  await withMeta({ [ASSESSMENT_RESULT_V3]: "missing" }, async (sent) => {
    const { result, template } = await sendQuizResult(LEAD.phone, LEAD.name, LEAD.leadId, SCORE, NOW, { buttonsApproved: true }, notCapped);
    assert.equal(result.sent, true);
    assert.equal(template, `${ASSESSMENT_RESULT_V2} (v3 fallback)`);
    assert.deepEqual(names(sent), [ASSESSMENT_RESULT_V3, ASSESSMENT_RESULT_V2]);
    const v2 = sent.find((s) => s.name === ASSESSMENT_RESULT_V2)!;
    assert.deepEqual(v2.params, ["Test", "12 December 2026", "43", "3"]);
    assert.equal(v2.buttonParam, LEAD.leadId);
  });
});

test("a v3 failure that may pass by itself is returned as it is: no second template in the same run", async () => {
  await withMeta({ [ASSESSMENT_RESULT_V3]: "transient" }, async (sent) => {
    const { result, template } = await sendQuizResult(LEAD.phone, LEAD.name, LEAD.leadId, SCORE, NOW, { buttonsApproved: true }, notCapped);
    assert.equal(result.sent, false);
    assert.match(result.error ?? "", /^131000/);
    assert.equal(template, ASSESSMENT_RESULT_V3);
    assert.deepEqual(names(sent), [ASSESSMENT_RESULT_V3]);
  });
});

test("v3 and v2 both missing: the marketing chain follows exactly as before", async () => {
  await withMeta({ [ASSESSMENT_RESULT_V3]: "missing", [ASSESSMENT_RESULT_V2]: "missing" }, async (sent) => {
    const { result, template } = await sendQuizResult(LEAD.phone, LEAD.name, LEAD.leadId, SCORE, NOW, { buttonsApproved: true }, notCapped);
    assert.equal(result.sent, true);
    assert.equal(template, "welcome_lead_score_v2 (fallback)");
    assert.deepEqual(names(sent), [ASSESSMENT_RESULT_V3, ASSESSMENT_RESULT_V2, "welcome_lead_score_v2"]);
  });
});

// ── Her tap: node:sqlite as D1 ───────────────────────────────────────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb() {
  const specifier = "node:sqlite";
  const mod = (await import(specifier)) as { DatabaseSync: new (path: string) => SqliteDb };
  const sqlite = new mod.DatabaseSync(":memory:");
  for (const sql of PRECALL_CLAIMS_DDL) sqlite.exec(sql);
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt = {
      bind(...values: unknown[]) {
        args = values;
        return stmt;
      },
      async first<T>() {
        return plain(sqlite.prepare(sql).get(...args)) as T | null;
      },
      async all<T>() {
        return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] };
      },
      async run() {
        return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
      },
    } as D1PreparedStatement;
    return stmt;
  };
  const db = {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      return Promise.all(statements.map((s) => s.all<T>()));
    },
  } as unknown as D1Database;
  const claims = () => sqlite.prepare("SELECT uid, kind FROM booking_claims ORDER BY uid").all().map(plain) as { uid: string; kind: string }[];
  return { db, claims };
}

const BOOK_LINK = "https://www.swapnilumbarkarfitness.in/session-booked?leadId=dq_test_1";

const tap = (o: Partial<ResultButtonTap> = {}): ResultButtonTap => ({
  phone: `91${LEAD.phone}`,
  button: "book",
  name: LEAD.name,
  messageId: "wamid.tap.0001",
  ...o,
});

type World = {
  mode?: SendMode;
  optedOut?: boolean | null;
  messagesOff?: boolean | null;
  db?: D1Database | null;
  bookLink?: (phone: string) => Promise<string>;
  send?: WhatsAppResult;
};

async function world(w: World = {}) {
  const ledger = w.db === undefined ? await openDb() : null;
  const db = w.db === undefined ? ledger!.db : w.db;
  const sends: { to: string; text: string }[] = [];
  const mirrored: { phone: string; text: string; messageId: string }[] = [];
  let optOutReads = 0;
  const deps: ResultReplyDeps = {
    readModes: async (): Promise<Modes> => ({ ...allModesOff(), result_reply: w.mode ?? "on" }),
    isOptedOut: async () => {
      optOutReads++;
      return w.optedOut === undefined ? false : w.optedOut;
    },
    isMessagesOff: async () => (w.messagesOff === undefined ? false : w.messagesOff),
    claim: (uid, kind, at) => claimKind(db, uid, kind, at),
    bookLink: w.bookLink ?? (async () => BOOK_LINK),
    sendText: async (to, text) => {
      sends.push({ to, text });
      return w.send ?? { sent: true, messageId: `wamid.out.${sends.length}` };
    },
    appendMessage: async (m) => {
      mirrored.push({ phone: m.phone, text: m.text, messageId: m.messageId });
    },
    ownerEmails: [],
    now: () => NOW,
  };
  return { deps, sends, mirrored, claims: () => ledger?.claims() ?? [], optOutReads: () => optOutReads };
}

/** Keeps the runner's one log line per tap out of the test output. */
async function quietly<T>(run: () => Promise<T>): Promise<T> {
  const saved = { log: console.log, error: console.error };
  console.log = () => {};
  console.error = () => {};
  try {
    return await run();
  } finally {
    console.log = saved.log;
    console.error = saved.error;
  }
}

const results = (out: { result: string }[]) => out.map((o) => o.result);

test("the switch ships on only-me", () => {
  assert.equal(MODE_DEFAULTS.result_reply, "owner");
});

test("trusted, covered, not opted out, claim won: one line back, mirrored with its prefix", async () => {
  const w = await world();
  const out = await quietly(() => runResultButtonReplies([tap()], { trusted: true }, w.deps));
  assert.deepEqual(results(out), ["sent"]);
  assert.deepEqual(w.sends, [{ to: `91${LEAD.phone}`, text: resultButtonReply("book", BOOK_LINK) }]);
  assert.deepEqual(w.mirrored, [{ phone: `91${LEAD.phone}`, text: `[result reply] ${resultButtonReply("book", BOOK_LINK)}`, messageId: "wamid.out.1" }]);
  assert.deepEqual(w.claims(), [{ uid: "wamid.tap.0001", kind: RESULT_REPLY_KIND }]);
  assert.equal(RESULT_REPLY_KIND, "result_reply");
});

test("a second tap with the same message id sends nothing", async () => {
  const w = await world();
  const first = await quietly(() => runResultButtonReplies([tap()], { trusted: true }, w.deps));
  const again = await quietly(() => runResultButtonReplies([tap()], { trusted: true }, w.deps));
  assert.deepEqual(results(first), ["sent"]);
  assert.deepEqual(results(again), ["already_handled"]);
  assert.equal(w.sends.length, 1);
  assert.equal(w.mirrored.length, 1);
  // A different tap (a new message id) is its own reply.
  const next = await quietly(() => runResultButtonReplies([tap({ messageId: "wamid.tap.0002" })], { trusted: true }, w.deps));
  assert.deepEqual(results(next), ["sent"]);
  assert.equal(w.sends.length, 2);
});

test("an unverified delivery: nothing read, claimed or sent", async () => {
  const w = await world();
  const out = await quietly(() => runResultButtonReplies([tap()], { trusted: false }, w.deps));
  assert.deepEqual(results(out), ["untrusted"]);
  assert.deepEqual(w.sends, []);
  assert.deepEqual(w.claims(), []);
  assert.equal(w.optOutReads(), 0);
});

test("the switch off: nothing claimed or sent", async () => {
  const w = await world({ mode: "off" });
  const out = await quietly(() => runResultButtonReplies([tap()], { trusted: true }, w.deps));
  assert.deepEqual(results(out), ["switch_off"]);
  assert.deepEqual(w.sends, []);
  assert.deepEqual(w.claims(), []);
});

test("an unreadable switch reads as off", async () => {
  const w = await world();
  w.deps.readModes = async () => { throw new Error("D1 down"); };
  const out = await quietly(() => runResultButtonReplies([tap()], { trusted: true }, w.deps));
  assert.deepEqual(results(out), ["switch_off"]);
  assert.deepEqual(w.sends, []);
});

test("only-me: a lead is not covered, his own test number is", async () => {
  const saved = process.env.OWNER_TEST_PHONES;
  process.env.OWNER_TEST_PHONES = OWNER.phone;
  try {
    const w = await world({ mode: "owner" });
    const out = await quietly(() =>
      runResultButtonReplies(
        [tap(), tap({ phone: `91${OWNER.phone}`, name: OWNER.name, messageId: "wamid.tap.owner" })],
        { trusted: true },
        w.deps,
      ),
    );
    assert.deepEqual(results(out), ["not_covered", "sent"]);
    assert.deepEqual(w.sends.map((s) => s.to), [`91${OWNER.phone}`]);
    assert.deepEqual(w.claims(), [{ uid: "wamid.tap.owner", kind: RESULT_REPLY_KIND }], "the lead's tap was not claimed");
  } finally {
    if (saved === undefined) delete process.env.OWNER_TEST_PHONES;
    else process.env.OWNER_TEST_PHONES = saved;
  }
});

test("she replied STOP: nothing claimed or sent", async () => {
  const w = await world({ optedOut: true });
  const out = await quietly(() => runResultButtonReplies([tap()], { trusted: true }, w.deps));
  assert.deepEqual(results(out), ["opted_out"]);
  assert.deepEqual(w.sends, []);
  assert.deepEqual(w.claims(), []);
});

test("the STOP list cannot be read: nothing claimed or sent", async () => {
  for (const unreadable of [null, "throws"] as const) {
    const w = await world({ optedOut: unreadable === null ? null : false });
    if (unreadable === "throws") w.deps.isOptedOut = async () => { throw new Error("D1 down"); };
    const out = await quietly(() => runResultButtonReplies([tap()], { trusted: true }, w.deps));
    assert.deepEqual(results(out), ["optout_unknown"], String(unreadable));
    assert.deepEqual(w.sends, []);
    assert.deepEqual(w.claims(), []);
  }
});

test("no ledger, so no claim: nothing is sent", async () => {
  const w = await world({ db: null });
  const out = await quietly(() => runResultButtonReplies([tap()], { trusted: true }, w.deps));
  assert.deepEqual(results(out), ["no_ledger"]);
  assert.deepEqual(w.sends, []);
});

test("a tap with no message id cannot be claimed, so nothing is sent", async () => {
  const w = await world();
  const out = await quietly(() => runResultButtonReplies([tap({ messageId: "" })], { trusted: true }, w.deps));
  assert.deepEqual(results(out), ["no_ledger"]);
  assert.deepEqual(w.sends, []);
});

test("the claim is won before the send, and a refused send keeps it", async () => {
  const w = await world({ send: { sent: false, error: "131047: window closed" } });
  const out = await quietly(() => runResultButtonReplies([tap()], { trusted: true }, w.deps));
  assert.deepEqual(results(out), ["send_failed"]);
  assert.equal(w.sends.length, 1);
  assert.deepEqual(w.mirrored, [], "nothing went, so nothing is mirrored");
  assert.deepEqual(w.claims(), [{ uid: "wamid.tap.0001", kind: RESULT_REPLY_KIND }]);
  const again = await quietly(() => runResultButtonReplies([tap()], { trusted: true }, w.deps));
  assert.deepEqual(results(again), ["already_handled"]);
  assert.equal(w.sends.length, 1);
});

test("'I have a question' gets its line, with no link and no lead lookup", async () => {
  let looked = 0;
  const w = await world({ bookLink: async () => { looked++; return BOOK_LINK; } });
  const out = await quietly(() => runResultButtonReplies([tap({ button: "question" })], { trusted: true }, w.deps));
  assert.deepEqual(results(out), ["sent"]);
  assert.deepEqual(w.sends.map((s) => s.text), [resultButtonReply("question", "")]);
  assert.equal(w.sends[0].text.includes("http"), false);
  assert.equal(looked, 0);
});

test("'Book my call' and the lead lookup throws: the reply still goes, with /decode", async () => {
  const w = await world({ bookLink: async () => { throw new Error("Sheets down"); } });
  const out = await quietly(() => runResultButtonReplies([tap()], { trusted: true }, w.deps));
  assert.deepEqual(results(out), ["sent"]);
  assert.deepEqual(w.sends.map((s) => s.text), [resultButtonReply("book", DECODE_PAGE_URL)]);
});

// ── Her taps in a delivery ───────────────────────────────────────────────────

const delivery = (messages: object[]): WaWebhook =>
  ({
    entry: [{ changes: [{ value: { contacts: [{ wa_id: `91${LEAD.phone}`, profile: { name: LEAD.name } }], messages } }] }],
  }) as WaWebhook;

test("only the two quick replies count, once per message id; typed words and other buttons do not", () => {
  const from = `91${LEAD.phone}`;
  const taps = resultButtonTapsOf(
    delivery([
      { from, id: "wamid.a", type: "button", button: { text: "Book my call", payload: "Book my call" } },
      { from, id: "wamid.a", type: "button", button: { text: "Book my call", payload: "Book my call" } },
      { from, id: "wamid.b", type: "button", button: { text: "I have a question", payload: "I have a question" } },
      { from, id: "wamid.c", type: "text", text: { body: "Book my call" } },
      { from, id: "wamid.d", type: "button", button: { text: "Confirm my call", payload: "Confirm my call" } },
      { from, id: "wamid.e", type: "button", button: { text: "View my result" } },
    ]),
  );
  assert.deepEqual(taps, [
    { phone: from, button: "book", name: LEAD.name, messageId: "wamid.a" },
    { phone: from, button: "question", name: LEAD.name, messageId: "wamid.b" },
  ]);
  assert.deepEqual(resultButtonTapsOf(null), []);
  assert.deepEqual(resultButtonTapsOf({} as WaWebhook), []);
});

// ── The wiring (source): the routes load through "@/", so they are read ──────

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const HOOK = src("app/api/whatsapp-webhook/route.ts");
const CRON = src("app/api/cron/payment-reminder/route.ts");
const QUIZ = src("app/api/quiz-lead/route.ts");

test("the webhook answers her tap after the response, only for a verified delivery, claimed in D1 by her message id", () => {
  assert.match(HOOK, /const resultTaps = gate\.trusted \? resultButtonTapsOf\(body\)\.slice\(0, MAX_PER_REQUEST\) : \[\];/);
  const taps = HOOK.indexOf("const resultTaps = ");
  const after = HOOK.indexOf("after(async () => {", taps);
  const run = HOOK.indexOf("await runResultButtonReplies(resultTaps, { trusted: gate.trusted }, {", taps);
  assert.ok(taps > 0 && after > taps && run > after, "runResultButtonReplies runs inside after()");
  const block = HOOK.slice(run, HOOK.indexOf("});", run));
  assert.match(block, /readModes: sendModes,/);
  assert.match(block, /isOptedOut: \(phone\) => isOptedOut\(phone\),/);
  assert.match(block, /claim: async \(uid, kind, at\) => claimKind\(await getLedgerDb\(\), uid, kind, at\),/);
  assert.match(block, /bookLink: async \(phone\) => newTimeLink\(await leadIdByPhone\(getSheetsClient, phone\), DECODE_PAGE_URL\),/);
  assert.match(block, /sendText: sendWhatsAppText,/);
  assert.match(block, /appendMessage,/);
});

test("the poll reads the flag once, only when a welcome may go, and passes it to every welcome", () => {
  assert.equal(CRON.split("readFlags(").length - 1, 2, "one read for a due welcome, one for a due booking nudge");
  assert.match(CRON, /const resultButtonsApproved = welcomePlan\.candidates\.length\s*\? \(await readFlags\(\)\)\.result_buttons_template_approved\s*: false;/);
  const read = CRON.indexOf("const resultButtonsApproved = ");
  const loop = CRON.indexOf("for (const c of welcomePlan.candidates) {");
  assert.ok(read > 0 && read < loop, "read before the welcome loop, not inside it");
  assert.ok(CRON.indexOf("buttonsApproved: resultButtonsApproved", loop) > loop);
});

test("quiz-lead (guarded) passes no flag, so its instant send stays v2", () => {
  assert.doesNotMatch(QUIZ, /buttonsApproved|readFlags|automation-flags/);
});

test("on his do-not-message list: nothing claimed or sent; a list that cannot be read lets her one reply go", async () => {
  const off = await world({ messagesOff: true });
  assert.deepEqual(results(await quietly(() => runResultButtonReplies([tap()], { trusted: true }, off.deps))), ["messages_off"]);
  assert.deepEqual([off.sends, off.claims()], [[], []]);
  const unread = await world({ messagesOff: null });
  await quietly(() => runResultButtonReplies([tap()], { trusted: true }, unread.deps));
  assert.equal(unread.sends.length, 1);
});
