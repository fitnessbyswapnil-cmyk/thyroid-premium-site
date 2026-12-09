/**
 * lib/partner-ask.ts: the words, who is asked, which tap is an answer, and
 * the marker read. No network, fake identities only.
 *
 * The sheet write (writePartnerOnCall) is tested in lib/booking-state.test.ts,
 * which has the in-memory Leads tab; the question and the answers as they are
 * sent are tested in lib/confirm-reply.test.ts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import {
  DECIDES_SHARED_KIND,
  DECISION_MAKER_HEADER,
  PARTNER_ANSWER_CLAIM_KIND,
  PARTNER_ANSWER_TEXT,
  PARTNER_ASK_KIND,
  PARTNER_ASK_TEXT,
  PARTNER_BUTTONS,
  decidesShared,
  hasClaim,
  partnerAnswerOf,
  rowDecidesShared,
} from "./partner-ask.ts";
import { PARTNER_ON_CALL_HEADER } from "./decode-commitment.ts";
import { classifyPartnerOnCall, decisionBadge } from "./decision-maker.ts";
import { PRECALL_CLAIMS_DDL, claimKind } from "./precall-story.ts";
import { WHATSAPP_BUTTON_TITLE_MAX, WHATSAPP_INTERACTIVE_BODY_MAX } from "./whatsapp.ts";
import { REPORT_BUTTONS } from "./confirm-reply.ts";
import type { D1Database } from "./ledger.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

// ── The words ────────────────────────────────────────────────────────────────

test("the question, its two buttons and the two answers, word for word", () => {
  assert.equal(
    PARTNER_ASK_TEXT,
    "One more thing: if someone at home decides with you, please ask them to join for the last 15 minutes. It saves you explaining everything again.",
  );
  assert.deepEqual(
    PARTNER_BUTTONS.map((b) => [b.id, b.title, b.answer]),
    [
      ["partner_yes", "They will join", "yes"],
      ["partner_no", "Only me", "no"],
    ],
  );
  assert.deepEqual(PARTNER_ANSWER_TEXT, {
    yes: "Thank you. I will keep the last 15 minutes for them.",
    no: "No problem. See you on the call.",
  });
});

test("the words follow the wording rules and fit WhatsApp's limits", () => {
  const all = [PARTNER_ASK_TEXT, ...Object.values(PARTNER_ANSWER_TEXT), ...PARTNER_BUTTONS.map((b) => b.title)];
  for (const t of all) {
    assert.doesNotMatch(t, /[–—]/, `no en or em dash: ${t}`);
    assert.doesNotMatch(t, /\b(unlock\w*|elevat\w*|transform\w*|journey\w*|weigh\w*)\b/i, t);
    assert.doesNotMatch(t, /₹|\brs\.?\s?\d|rupee|30,?000|\bprice\b|\bfee\b/i, t);
    assert.doesNotMatch(t, /\b(husband|wife|spouse)\b/i, `it names nobody: ${t}`);
  }
  assert.ok(PARTNER_ASK_TEXT.length <= WHATSAPP_INTERACTIVE_BODY_MAX);
  for (const b of PARTNER_BUTTONS) assert.ok(b.title.length <= WHATSAPP_BUTTON_TITLE_MAX, b.title);
  assert.equal(new Set(PARTNER_BUTTONS.map((b) => b.id)).size, PARTNER_BUTTONS.length);
  assert.equal(new Set(PARTNER_BUTTONS.map((b) => b.title)).size, PARTNER_BUTTONS.length);
  // A partner button is never mistaken for a report button, or the other way round.
  for (const b of PARTNER_BUTTONS) assert.ok(!REPORT_BUTTONS.some((r) => r.id === b.id || r.title === b.title));
});

test("what the buttons write is what the Today badge reads as yes and no", () => {
  for (const b of PARTNER_BUTTONS) assert.equal(classifyPartnerOnCall(b.answer), b.answer);
  const shared = "No, I need to discuss it with my spouse or family";
  assert.equal(decisionBadge(shared, "yes")?.label, "PARTNER JOINING");
  assert.equal(decisionBadge(shared, "no")?.label, "ASK AT MINUTE 1");
  // The three claim kinds are distinct, so no step can be mistaken for another.
  assert.equal(new Set([DECIDES_SHARED_KIND, PARTNER_ASK_KIND, PARTNER_ANSWER_CLAIM_KIND]).size, 3);
});

// ── Who is asked ─────────────────────────────────────────────────────────────

test("decidesShared: someone else is in the decision and she has not said they will join", () => {
  const shared = [
    "No, I need to discuss it with my spouse/family",
    "No, I need to discuss it with my spouse or family",
    "My partner / family decides",
  ];
  for (const d of shared) {
    for (const partner of ["", "unsure", "no", "something else", null, undefined]) {
      assert.equal(decidesShared(d, partner), true, `${d} / ${String(partner)}`);
    }
    for (const partner of ["yes", "Yes", " y "]) assert.equal(decidesShared(d, partner), false, `${d} / ${partner}: already joining`);
  }
});

test("decidesShared: a sole decider, no answer, or an answer nobody can read is never asked", () => {
  for (const d of ["Yes, I am the sole financial decision-maker", "Yes, I decide on my own", "I decide for myself", "", "   ", "Maybe later", null, undefined]) {
    for (const partner of ["", "no", "unsure"]) assert.equal(decidesShared(d, partner), false, `${String(d)} / ${partner}`);
  }
});

test("rowDecidesShared: both columns by header name, wherever they sit; a missing column is never shared", () => {
  const shared = "No, I need to discuss it with my spouse or family";
  const header = ["Timestamp", "Name", DECISION_MAKER_HEADER, "Other", PARTNER_ON_CALL_HEADER];
  assert.equal(rowDecidesShared(header, ["t", "Test Lead", shared, "", ""]), true);
  assert.equal(rowDecidesShared(header, ["t", "Test Lead", shared, "", "yes"]), false);
  assert.equal(rowDecidesShared(header, ["t", "Test Lead", "Yes, I decide on my own", "", ""]), false);
  assert.equal(rowDecidesShared(header, ["t", "Test Lead"]), false, "a short row");
  // The columns moved, and the header was typed in another case.
  const moved = [PARTNER_ON_CALL_HEADER.toLowerCase(), "Name", "Other", " decision maker "];
  assert.equal(rowDecidesShared(moved, ["", "Test Lead", "", shared]), true);
  assert.equal(rowDecidesShared(moved, ["yes", "Test Lead", "", shared]), false);
  // No "Partner On Call" column yet: shared is still shared.
  assert.equal(rowDecidesShared(["Name", DECISION_MAKER_HEADER], ["Test Lead", shared]), true);
  // No "Decision Maker" column: never shared, whatever the cells hold.
  assert.equal(rowDecidesShared(["Name", "Other", PARTNER_ON_CALL_HEADER], ["Test Lead", shared, "no"]), false);
  assert.equal(rowDecidesShared([], []), false);
});

// ── Which tap is an answer ───────────────────────────────────────────────────

test("partnerAnswerOf: only an interactive button reply with one of the two ids", () => {
  const reply = (id: string, title = "x") => ({ type: "interactive", interactive: { button_reply: { id, title } } });
  assert.equal(partnerAnswerOf(reply("partner_yes")), "yes");
  assert.equal(partnerAnswerOf(reply("partner_no")), "no");
  assert.equal(partnerAnswerOf(reply(" partner_yes ")), "yes");
  for (const id of ["", "partner_maybe", "PARTNER_YES", "report_yes", "yes"]) assert.equal(partnerAnswerOf(reply(id)), null, id);
  // The title alone, a template button, or typed words are never an answer.
  assert.equal(partnerAnswerOf(reply("x", "They will join")), null);
  assert.equal(partnerAnswerOf({ type: "button", button: { text: "They will join", payload: "partner_yes" } }), null);
  assert.equal(partnerAnswerOf({ type: "text", text: { body: "partner_yes" } }), null);
  assert.equal(partnerAnswerOf(null), null);
  assert.equal(partnerAnswerOf(undefined), null);
  assert.equal(partnerAnswerOf({}), null);
});

// ── The marker read ──────────────────────────────────────────────────────────

type SqliteStatement = { get(...p: unknown[]): unknown; run(...p: unknown[]): { changes: number | bigint }; all(...p: unknown[]): unknown[] };
type Sqlite = { prepare(sql: string): SqliteStatement; exec(sql: string): void };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

function fakeD1(opts: { table?: boolean; failReads?: boolean } = {}) {
  const sql = new DatabaseSync(":memory:");
  if (opts.table !== false) for (const ddl of PRECALL_CLAIMS_DDL) sql.exec(ddl);
  const queries: string[] = [];
  const db = {
    prepare(query: string) {
      let params: unknown[] = [];
      const run = <T,>(work: (s: SqliteStatement) => T): T => {
        queries.push(query);
        if (opts.failReads && /^\s*SELECT/i.test(query)) throw new Error("D1_ERROR: Network connection lost.");
        return work(sql.prepare(query));
      };
      const stmt = {
        bind(...values: unknown[]) { params = values; return stmt; },
        async first<T>() { return (run((s) => s.get(...params)) as T | undefined) ?? null; },
        async run() { const r = run((s) => s.run(...params)); return { meta: { changes: Number(r.changes) } }; },
        async all<T>() { return { results: run((s) => s.all(...params)) as T[] }; },
      };
      return stmt;
    },
    async batch(statements: { all(): Promise<unknown> }[]) { return Promise.all(statements.map((st) => st.all())); },
  };
  return { db: db as unknown as D1Database, queries };
}

test("hasClaim: true only for that booking and that kind, in one keyed read", async () => {
  const d = fakeD1();
  assert.equal(await hasClaim(d.db, "bk_1", DECIDES_SHARED_KIND), false);
  assert.equal(await claimKind(d.db, "bk_1", DECIDES_SHARED_KIND, 1), "claimed");
  d.queries.length = 0;
  assert.equal(await hasClaim(d.db, "bk_1", DECIDES_SHARED_KIND), true);
  assert.equal(d.queries.length, 1, "one statement");
  assert.match(d.queries[0], /^SELECT 1 AS found FROM booking_claims WHERE uid = \?1 AND kind = \?2$/);
  assert.equal(await hasClaim(d.db, "bk_1", PARTNER_ASK_KIND), false, "another kind for the same booking");
  assert.equal(await hasClaim(d.db, "bk_2", DECIDES_SHARED_KIND), false, "another booking");
});

test("hasClaim: no ledger, no uid, no table yet or a failed read all say unknown, and never throw", async () => {
  assert.equal(await hasClaim(null, "bk_1", DECIDES_SHARED_KIND), null);
  assert.equal(await hasClaim(fakeD1().db, "", DECIDES_SHARED_KIND), null);
  const original = console.error;
  const errors: unknown[] = [];
  console.error = (...a: unknown[]) => { errors.push(a); };
  try {
    assert.equal(await hasClaim(fakeD1({ table: false }).db, "bk_1", DECIDES_SHARED_KIND), null, "the table does not exist yet");
    assert.equal(await hasClaim(fakeD1({ failReads: true }).db, "bk_1", DECIDES_SHARED_KIND), null, "the read failed");
  } finally {
    console.error = original;
  }
  assert.equal(errors.length, 2, "each is logged once");
});

// ── Read as source ───────────────────────────────────────────────────────────

test("the module sends nothing itself, reaches no Meta event, and logs no answer", () => {
  const lib = src("lib/partner-ask.ts");
  assert.doesNotMatch(lib, /from\s+"\.\/(whatsapp|server-tracking|meta-[\w-]+|capi[\w-]*)\.ts"/, "no sender and no Conversions API import");
  assert.doesNotMatch(lib, /\bfetch\(/, "no network call of its own");
  for (const line of lib.split("\n").filter((l) => /console\.(log|warn|error)\(/.test(l))) {
    assert.doesNotMatch(line, /\$\{answer\}|\$\{phone\}/, `a log line carries her answer or her full number: ${line}`);
  }
  // The booking webhook marks the booking through the widened claim, never a second table.
  const state = src("lib/booking-state.ts");
  assert.match(state, /decidesWithSomeone = rowDecidesShared\(header, row\);/);
  assert.match(state, /if \(decidesWithSomeone && booker\.uid && trigger !== "BOOKING_CANCELLED"\) \{\n\s*await claimBooking\(await deps\.db\(\)\.catch\(\(\) => null\), booker\.uid, DECIDES_SHARED_KIND, now\);/);
});
