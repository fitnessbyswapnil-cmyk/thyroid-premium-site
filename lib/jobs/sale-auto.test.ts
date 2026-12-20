/**
 * lib/jobs/sale-auto.ts: which payments the job records, that it records each
 * once, that the switches gate it, and what follows a sale it recorded.
 *
 * The D1 is real SQLite (node:sqlite) with the repo's own migrations, so the
 * claim is a real INSERT ... ON CONFLICT. The sale, the letter and the invite
 * are fakes that record what they were handed: recordProgrammeSale itself is
 * driven end to end by lib/mark-purchase-payload.test.ts, sendAutoLetter by
 * lib/onboarding-send.test.ts. Nothing here reaches Google, Meta, Cashfree,
 * ThyroWell or Gmail. Every person here is made up.
 * Run: `npm test`
 */
import { test } from "node:test";
import { stopListOf } from "./types.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { D1Database } from "../ledger.ts";
import { allModesOff, type Modes } from "../send-modes.ts";
import { PAID_STATUS, readDuePayments, saleLeads, payColumnsOf, salesToConfirm, type PaymentRow } from "../pay-asks.ts";
import { confirmSaleRequest, type ConfirmSale } from "../confirm-sale.ts";
import { parsePaidAt } from "../record-only-sale.ts";
import type { MarkReply, ProgrammeSale } from "../record-sale-core.ts";
import type { AutoLetterOutcome } from "../onboarding-send.ts";
import type { LetterInput } from "../onboarding-letter.ts";
import type { Reply } from "../thyrowell-invite.ts";
import {
  CLAIM_STALE_MS,
  MAX_STEP_TRIES,
  SALE_AUTO_DDL,
  WORKING_STALE_MS,
  autoSaleOf,
  runSaleAutoJobs,
  saleCardsForOwner,
  type InviteRequest,
  type SaleAutoDeps,
} from "./sale-auto.ts";
import type { JobCtx } from "./types.ts";

process.env.OWNER_TEST_EMAILS = "owner@example.com";
delete process.env.OWNER_TEST_PHONES;

const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** 12:00 in India. */
const NOON = Date.parse("2026-12-12T06:30:00.000Z");

// ── A Leads tab ─────────────────────────────────────────────────────────────

const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "City", "Goal", "Status", "Closed ₹", "Programme Value"];
type Person = { id: string; name: string; phone: string; email: string };
const ASHA: Person = { id: "dq_fixture_asha", name: "Asha Example", phone: "9000000001", email: "asha@mail.invalid" };
const OWNER: Person = { id: "dq_fixture_owner", name: "Test Owner", phone: "9999900009", email: "owner@example.com" };
const rowOf = (p: Person) => ["2026-12-01T05:30:00.000Z", p.id, p.name, p.phone, p.email, "Test City", "5 to 10 kg", "booked", "", ""];
const ROWS = [rowOf(ASHA), rowOf(OWNER)];
/** Sheet rows: row 1 is the header. */
const ROW = { asha: 2, owner: 3 };

// ── D1 on node:sqlite ───────────────────────────────────────────────────────

type Sqlite = { prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } }; exec(sql: string): void };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

function fakeD1() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(src("migrations/0001_init.sql"));
  sql.exec(src("migrations/0008_booking_claims.sql"));
  const plain = (r: unknown) => (r ? { ...(r as object) } : null);
  const prepare = (query: string) => {
    let params: unknown[] = [];
    const stmt = {
      bind(...values: unknown[]) {
        params = values;
        return stmt;
      },
      async first<T>() {
        return plain(sql.prepare(query).get(...params)) as T | null;
      },
      async all<T>() {
        return { results: sql.prepare(query).all(...params).map(plain) as T[] };
      },
      async run() {
        return { meta: { changes: Number(sql.prepare(query).run(...params).changes) } };
      },
    };
    return stmt;
  };
  const db = { prepare, async batch(s: ReturnType<typeof prepare>[]) { return Promise.all(s.map((x) => x.run())); } } as unknown as D1Database;
  const pay = (ref: string, leadId: string | null, amount: number, paidAt: number) =>
    sql
      .prepare("INSERT INTO payments (order_ref, lead_id, amount, currency, status, source, sheet_result, paid_at, recorded_at) VALUES (?, ?, ?, 'INR', 'paid', 'LINK', 'updated', ?, ?)")
      .run(ref, leadId, amount, paidAt, paidAt);
  const rows = () => {
    try {
      return sql.prepare("SELECT * FROM sale_auto ORDER BY order_ref").all().map(plain) as Record<string, unknown>[];
    } catch {
      return [];
    }
  };
  const exec = (q: string, ...a: unknown[]) => sql.prepare(q).run(...a);
  return { db, pay, rows, exec };
}

// ── Fakes for the sale, the letter and the invite ───────────────────────────

const RECORDED: MarkReply = { status: 200, body: { ok: true, meta: { status: "sent" } } };
const SENT: AutoLetterOutcome = { state: "sent", note: "" };
const QUEUED: Reply = { http: 200, body: { ok: true } };

function fakes(o: { modes?: Partial<Modes>; reply?: MarkReply; letter?: AutoLetterOutcome[]; invite?: Reply } = {}) {
  const seen = { record: [] as ProgrammeSale[], letters: [] as { input: LetterInput; to: string }[], invites: [] as InviteRequest[], reads: 0 };
  const letters = [...(o.letter ?? [])];
  const deps: SaleAutoDeps = {
    readModes: async () => ({ ...allModesOff(), ...o.modes }),
    readPayments: async (db, now) => {
      seen.reads++;
      return readDuePayments(db, now, 1);
    },
    record: async (sale) => {
      seen.record.push(sale);
      // Let another run reach the same payment while this one is recording.
      await new Promise((r) => setTimeout(r, 5));
      return o.reply ?? RECORDED;
    },
    sendLetter: async (input, to) => {
      seen.letters.push({ input, to });
      return letters.shift() ?? SENT;
    },
    queueInvite: async (input) => {
      seen.invites.push(input);
      return o.invite ?? QUEUED;
    },
  };
  return { deps, seen };
}

const ctx = (db: D1Database | null, o: Partial<JobCtx> = {}): JobCtx => ({
  now: NOON,
  dryRun: false,
  takeSend: () => true,
  db: async () => db,
  sheet: { header: HEADER, rows: ROWS },
  optedOut: stopListOf(),
  messagesOff: new Set(),
  ...o,
});
const ON: Partial<Modes> = { sale_auto_record: "on", onboarding_auto: "on" };

// ── The table ───────────────────────────────────────────────────────────────

test("the lazy DDL and migrations/0035 describe the same table, and it holds nothing about her", () => {
  const norm = (sql: string) => sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").replace(/\s*;\s*/g, ";").replace(/;$/, "").trim();
  const file = src("migrations/0035_sale_auto.sql");
  assert.equal(norm(SALE_AUTO_DDL), norm(file));
  assert.match(file, /Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote/);
  assert.doesNotMatch(norm(file), /\b(DROP|DELETE)\b/i);
  assert.doesNotMatch(norm(file), /\b(email|name|phone|city|goal|tsh|report)\b/i);
});

// ── Recording the sale ──────────────────────────────────────────────────────

test("a payment at a programme price is recorded once, on her row; the next run leaves it alone", async () => {
  const d1 = fakeD1();
  d1.pay("order_asha", ASHA.id, 20000, NOON - 2 * HOUR);
  const { deps, seen } = fakes({ modes: { sale_auto_record: "on" } });

  const first = await runSaleAutoJobs(ctx(d1.db), deps);
  assert.equal(first.error, undefined);
  assert.equal(seen.record.length, 1);
  assert.equal(seen.record[0].row, ROW.asha);
  assert.deepEqual(seen.record[0].sent, { leadId: ASHA.id, phoneLast4: "0001" });
  assert.deepEqual(first.items, [{ who: "…0001", action: "sale_recorded", detail: "sent" }]);
  assert.deepEqual(
    d1.rows().map((r) => [r.order_ref, r.lead_id, r.amount, r.paid_at, r.sale_state, r.sale_note]),
    [["order_asha", ASHA.id, 20000, NOON - 2 * HOUR, "recorded", "sent"]],
  );

  const second = await runSaleAutoJobs(ctx(d1.db, { now: NOON + 5 * MIN }), deps);
  assert.equal(seen.record.length, 1, "not recorded twice");
  assert.equal(second.skipped.claimed, 1);
});

test("two runs at the same moment record it once: the claim is taken before the sale", async () => {
  const d1 = fakeD1();
  d1.pay("order_asha", ASHA.id, 20000, NOON - 2 * HOUR);
  const { deps, seen } = fakes({ modes: { sale_auto_record: "on" } });
  const [a, b] = await Promise.all([runSaleAutoJobs(ctx(d1.db), deps), runSaleAutoJobs(ctx(d1.db), deps)]);
  assert.equal(seen.record.length, 1);
  assert.equal((a.skipped.claimed ?? 0) + (b.skipped.claimed ?? 0), 1);
  assert.equal(d1.rows().length, 1);
});

test("the sale it records is the one 'Yes, record the sale' posts for the same payment, as the route reads it", () => {
  const payment: PaymentRow = { order_ref: "order_asha", lead_id: ASHA.id, amount: 25000, paid_at: NOON - 3 * HOUR, status: PAID_STATUS };
  const leads = saleLeads(ROWS, payColumnsOf(HEADER));
  const [card] = salesToConfirm({ payments: [payment], leads, now: NOON }) as Extract<ConfirmSale, { kind: "match" }>[];
  const body = confirmSaleRequest(card, false) as Record<string, unknown>;
  // POST /api/admin/mark's reading of that body (app/api/admin/mark/route.ts).
  const value = String(body.value ?? "").slice(0, 300);
  const fromCard: ProgrammeSale = {
    row: Number(body.row),
    sent: { leadId: String(body.leadId ?? "").trim().slice(0, 80), phoneLast4: String(body.phoneLast4 ?? "").trim().slice(0, 8) },
    amount: parseFloat(value),
    value,
    paidAtMs: parsePaidAt(body.paidAt),
    recordOnly: body.recordOnly === true,
    collected: Number(body.collected),
    rail: body.rail === undefined ? undefined : String(body.rail),
    nowMs: NOON,
  };
  const lead = leads.find((l) => l.leadId === ASHA.id)!;
  assert.deepEqual(autoSaleOf({ payment, lead }, NOON), fromCard);
});

test("a sale the route refuses is not tried again by the job, and is his card again", async () => {
  const d1 = fakeD1();
  d1.pay("order_asha", ASHA.id, 20000, NOON - 2 * HOUR);
  const { deps, seen } = fakes({ modes: ON, reply: { status: 409, body: { error: "row_changed" } } });
  const run = await runSaleAutoJobs(ctx(d1.db), deps);
  assert.deepEqual(run.items, [{ who: "…0001", action: "sale_failed", detail: "row_changed" }]);
  assert.equal(run.failed, 1);
  assert.deepEqual(d1.rows().map((r) => [r.sale_state, r.sale_note, r.letter_state, r.invite_state]), [["failed", "row_changed", null, null]]);
  await runSaleAutoJobs(ctx(d1.db, { now: NOON + 5 * MIN }), deps);
  assert.equal(seen.record.length, 1);
  assert.equal(seen.letters.length + seen.invites.length, 0, "no letter or invite for a sale that was not recorded");
  const cards = await saleCardsForOwner(d1.db, saleLeads(ROWS, payColumnsOf(HEADER)), NOON + 5 * MIN, { modes: async () => ({ ...allModesOff(), ...ON }) });
  assert.deepEqual(cards?.map((c) => c.orderRef), ["order_asha"]);
});

test("the switch: off reads nothing; owner records only his own test payment", async () => {
  const d1 = fakeD1();
  d1.pay("order_asha", ASHA.id, 20000, NOON - 2 * HOUR);
  d1.pay("order_owner", OWNER.id, 20000, NOON - 3 * HOUR);

  const off = fakes();
  const r0 = await runSaleAutoJobs(ctx(d1.db), off.deps);
  assert.equal(off.seen.reads, 0);
  assert.equal(off.seen.record.length, 0);
  assert.equal(r0.skipped.sale_auto_record_off, 1);

  const owner = fakes({ modes: { sale_auto_record: "owner" } });
  const r1 = await runSaleAutoJobs(ctx(d1.db), owner.deps);
  assert.deepEqual(owner.seen.record.map((s) => s.row), [ROW.owner]);
  assert.equal(r1.skipped.mode, 1, "her payment stays a card");
  const cards = await saleCardsForOwner(d1.db, saleLeads(ROWS, payColumnsOf(HEADER)), NOON, { modes: async () => ({ ...allModesOff(), sale_auto_record: "owner" }) });
  assert.deepEqual(cards?.map((c) => c.orderRef), ["order_asha"]);
});

test("ambiguous payments are not recorded: not a price, two of hers, no lead id", async () => {
  for (const [what, setup] of [
    ["not a price", (d: ReturnType<typeof fakeD1>) => d.pay("order_a", ASHA.id, 17500, NOON - 2 * HOUR)],
    ["two of hers", (d: ReturnType<typeof fakeD1>) => (d.pay("order_a", ASHA.id, 15000, NOON - 3 * HOUR), d.pay("order_b", ASHA.id, 5000, NOON - 2 * HOUR))],
    ["no lead id", (d: ReturnType<typeof fakeD1>) => d.pay("order_a", null, 20000, NOON - 2 * HOUR)],
  ] as const) {
    const d1 = fakeD1();
    setup(d1);
    const { deps, seen } = fakes({ modes: ON });
    const run = await runSaleAutoJobs(ctx(d1.db), deps);
    assert.equal(seen.record.length, 0, what);
    assert.equal(d1.rows().length, 0, `${what}: nothing claimed`);
    assert.equal(Object.keys(run.skipped).filter((k) => ["not_a_tier", "several_payments", "no_lead"].includes(k)).length, 1, what);
  }
});

test("a dry run lists the sale and claims, records and sends nothing", async () => {
  const d1 = fakeD1();
  d1.pay("order_owner", OWNER.id, 20000, NOON - 2 * HOUR);
  const { deps, seen } = fakes({ modes: ON });
  const run = await runSaleAutoJobs(ctx(d1.db, { dryRun: true }), deps);
  assert.deepEqual(run.items, [{ who: "…0009", action: "record_sale", detail: "₹20000" }]);
  assert.equal(seen.record.length + seen.letters.length + seen.invites.length, 0);
  assert.equal(d1.rows().length, 0);
});

test("no database: nothing is read or done, and the run says why", async () => {
  const { deps, seen } = fakes({ modes: ON });
  const run = await runSaleAutoJobs(ctx(null), deps);
  assert.deepEqual(run.skipped, { no_database: 1 });
  assert.equal(seen.reads, 0);
});

// ── After the sale ──────────────────────────────────────────────────────────

test("after a sale it recorded: her letter is sent once and her invite queued once, from her row", async () => {
  const d1 = fakeD1();
  d1.pay("order_owner", OWNER.id, 20000, NOON - 2 * HOUR);
  const { deps, seen } = fakes({ modes: { sale_auto_record: "owner", onboarding_auto: "owner" } });
  const run = await runSaleAutoJobs(ctx(d1.db), deps);
  assert.equal(run.sent, 1);
  assert.equal(seen.letters.length, 1);
  const { input, to } = seen.letters[0];
  assert.equal(to, OWNER.email);
  assert.equal(input.client.name, OWNER.name);
  assert.equal(input.client.email, OWNER.email);
  assert.equal(input.programme.fee, 20000);
  assert.equal(input.programme.startDate, "2026-12-13", "the day after the sale, in India");
  assert.equal(input.letterDate, "2026-12-12");
  assert.deepEqual(input.payments, [{ ref: "order_owner", date: "2026-12-12", amount: 20000, source: "cashfree", checked: false }]);
  assert.deepEqual(seen.invites, [{ row: ROW.owner, leadId: OWNER.id, last4: "0009", email: OWNER.email }]);
  assert.deepEqual(d1.rows().map((r) => [r.letter_state, r.invite_state]), [["sent", "queued"]]);

  await runSaleAutoJobs(ctx(d1.db, { now: NOON + 5 * MIN }), deps);
  assert.equal(seen.letters.length, 1);
  assert.equal(seen.invites.length, 1);
});

test("onboarding_auto not covering her marks both skipped, so turning it on later sends nothing for that sale", async () => {
  const d1 = fakeD1();
  d1.pay("order_asha", ASHA.id, 20000, NOON - 2 * HOUR);
  const first = fakes({ modes: { sale_auto_record: "on", onboarding_auto: "owner" } });
  const run = await runSaleAutoJobs(ctx(d1.db), first.deps);
  assert.equal(first.seen.record.length, 1);
  assert.deepEqual([run.skipped.letter_mode, run.skipped.invite_mode], [1, 1]);
  assert.deepEqual(d1.rows().map((r) => [r.letter_state, r.letter_note, r.invite_state, r.invite_note]), [["skipped", "mode", "skipped", "mode"]]);
  const later = fakes({ modes: ON });
  await runSaleAutoJobs(ctx(d1.db, { now: NOON + HOUR }), later.deps);
  assert.equal(later.seen.letters.length + later.seen.invites.length, 0);
});

test("a number that replied STOP gets no letter and no invite", async () => {
  const d1 = fakeD1();
  d1.pay("order_owner", OWNER.id, 20000, NOON - 2 * HOUR);
  const { deps, seen } = fakes({ modes: ON });
  const run = await runSaleAutoJobs(ctx(d1.db, { optedOut: stopListOf([OWNER.phone]) }), deps);
  assert.equal(seen.record.length, 1);
  assert.equal(seen.letters.length + seen.invites.length, 0);
  assert.deepEqual([run.skipped.letter_opted_out, run.skipped.invite_opted_out], [1, 1]);
});

test("outside 9 am to 9 pm in India they wait; an invite whose send would fall after 9 pm waits too", async () => {
  const d1 = fakeD1();
  const night = Date.parse("2026-12-12T17:00:00.000Z"); // 22:30 in India
  d1.pay("order_owner", OWNER.id, 20000, night - 2 * HOUR);
  const { deps, seen } = fakes({ modes: ON });
  await runSaleAutoJobs(ctx(d1.db, { now: night }), deps);
  assert.equal(seen.record.length, 1, "the sale itself is not a message");
  assert.equal(seen.letters.length + seen.invites.length, 0);
  assert.deepEqual(d1.rows().map((r) => [r.letter_state, r.invite_state]), [["pending", "pending"]]);

  const late = Date.parse("2026-12-13T15:20:00.000Z"); // 20:50 in India
  await runSaleAutoJobs(ctx(d1.db, { now: late }), deps);
  assert.equal(seen.letters.length, 1);
  assert.equal(seen.invites.length, 0, "its send would be at 21:05");
  await runSaleAutoJobs(ctx(d1.db, { now: Date.parse("2026-12-14T03:45:00.000Z") }), deps); // 09:15
  assert.equal(seen.invites.length, 1);
});

test("a letter waits when the run's send budget is spent; the invite does not need one", async () => {
  const d1 = fakeD1();
  d1.pay("order_owner", OWNER.id, 20000, NOON - 2 * HOUR);
  const { deps, seen } = fakes({ modes: ON });
  const run = await runSaleAutoJobs(ctx(d1.db, { takeSend: () => false }), deps);
  assert.equal(seen.letters.length, 0);
  assert.equal(run.skipped.send_budget, 1);
  assert.equal(seen.invites.length, 1);
  assert.deepEqual(d1.rows().map((r) => r.letter_state), ["pending"]);
});

test("a letter another run holds takes no send slot; one this run holds takes exactly one", async () => {
  const d1 = fakeD1();
  d1.pay("order_owner", OWNER.id, 20000, NOON - 2 * HOUR);
  await runSaleAutoJobs(ctx(d1.db), fakes({ modes: { sale_auto_record: "owner" } }).deps);
  d1.exec("UPDATE sale_auto SET letter_state = 'pending', letter_note = NULL, invite_state = 'pending', invite_note = NULL");

  // Another run takes the letter between this run's read and its claim.
  const held = fakes({ modes: ON });
  let asked = 0;
  const run = await runSaleAutoJobs(
    ctx(d1.db, {
      now: NOON + 5 * MIN,
      takeSend: () => (asked++, true),
      optedOut: async () => {
        d1.exec("UPDATE sale_auto SET letter_state = 'working' WHERE letter_state = 'pending'");
        return new Set<string>();
      },
    }),
    held.deps,
  );
  assert.equal(asked, 0, "no send slot for a step this run does not hold");
  assert.equal(held.seen.letters.length, 0);
  assert.equal(run.skipped.send_budget, undefined);

  const d2 = fakeD1();
  d2.pay("order_owner", OWNER.id, 20000, NOON - 2 * HOUR);
  const mine = fakes({ modes: ON });
  let asked2 = 0;
  await runSaleAutoJobs(ctx(d2.db, { takeSend: () => (asked2++, true) }), mine.deps);
  assert.equal(asked2, 1, "the letter it holds asks the budget once; the invite never does");
  assert.equal(mine.seen.letters.length, 1);
});

test("out of budget after taking the letter: it goes back to pending with its note, no try counted, and the next run sends it", async () => {
  const d1 = fakeD1();
  d1.pay("order_owner", OWNER.id, 20000, NOON - 2 * HOUR);
  await runSaleAutoJobs(ctx(d1.db), fakes({ modes: { sale_auto_record: "owner" } }).deps);
  d1.exec("UPDATE sale_auto SET letter_state = 'pending', letter_note = 'stopped', invite_state = 'pending', invite_note = NULL");
  const { deps, seen } = fakes({ modes: ON });
  await runSaleAutoJobs(ctx(d1.db, { now: NOON + 5 * MIN, takeSend: () => false }), deps);
  assert.deepEqual(d1.rows().map((r) => [r.letter_state, r.letter_note, r.letter_tries]), [["pending", "stopped", 0]]);
  await runSaleAutoJobs(ctx(d1.db, { now: NOON + 10 * MIN }), deps);
  assert.equal(seen.letters.length, 1);
  assert.deepEqual(d1.rows().map((r) => r.letter_state), ["sent"]);
});

test("a letter that could not be made is tried again, at most three times; one Google did not confirm is never sent again", async () => {
  const d1 = fakeD1();
  d1.pay("order_owner", OWNER.id, 20000, NOON - 2 * HOUR);
  const busy: AutoLetterOutcome = { state: "retry", note: "renderer_busy" };
  const { deps, seen } = fakes({ modes: ON, letter: [busy, busy, busy] });
  for (let i = 0; i < 5; i++) await runSaleAutoJobs(ctx(d1.db, { now: NOON + i * 5 * MIN }), deps);
  assert.equal(seen.letters.length, MAX_STEP_TRIES);
  assert.deepEqual(d1.rows().map((r) => [r.letter_state, r.letter_note, r.letter_tries]), [["failed", "renderer_busy", 3]]);

  const d2 = fakeD1();
  d2.pay("order_owner", OWNER.id, 20000, NOON - 2 * HOUR);
  const unsure = fakes({ modes: ON, letter: [{ state: "unsure", note: "timeout" }] });
  const run = await runSaleAutoJobs(ctx(d2.db), unsure.deps);
  assert.equal(run.failed, 1);
  await runSaleAutoJobs(ctx(d2.db, { now: NOON + HOUR }), unsure.deps);
  assert.equal(unsure.seen.letters.length, 1);
  assert.deepEqual(d2.rows().map((r) => [r.letter_state, r.letter_note]), [["unsure", "timeout"]]);
});

test("a letter a run left 'working' is marked unsure after ten minutes and not sent; an invite is put back", async () => {
  const d1 = fakeD1();
  d1.pay("order_owner", OWNER.id, 20000, NOON - 2 * HOUR);
  const { deps, seen } = fakes({ modes: { sale_auto_record: "owner" } });
  await runSaleAutoJobs(ctx(d1.db), deps);
  d1.exec("UPDATE sale_auto SET letter_state = 'working', invite_state = 'working', updated_at = ?", NOON);
  const on = fakes({ modes: ON });
  await runSaleAutoJobs(ctx(d1.db, { now: NOON + WORKING_STALE_MS - 1 }), on.deps);
  assert.deepEqual(d1.rows().map((r) => [r.letter_state, r.invite_state]), [["working", "working"]]);
  await runSaleAutoJobs(ctx(d1.db, { now: NOON + WORKING_STALE_MS }), on.deps);
  assert.deepEqual(d1.rows().map((r) => [r.letter_state, r.letter_note, r.invite_state]), [["unsure", "stopped", "pending"]]);
  await runSaleAutoJobs(ctx(d1.db, { now: NOON + WORKING_STALE_MS + 5 * MIN }), on.deps);
  assert.equal(on.seen.letters.length + seen.letters.length, 0);
  assert.equal(on.seen.invites.length, 1);
});

test("an invite ThyroWell's switch refuses is skipped; one the store could not take is tried again", async () => {
  const d1 = fakeD1();
  d1.pay("order_owner", OWNER.id, 20000, NOON - 2 * HOUR);
  const off = fakes({ modes: ON, invite: { http: 404, body: { error: "not_found" } } });
  await runSaleAutoJobs(ctx(d1.db), off.deps);
  assert.deepEqual(d1.rows().map((r) => [r.invite_state, r.invite_note]), [["skipped", "invite_off"]]);

  const d2 = fakeD1();
  d2.pay("order_owner", OWNER.id, 20000, NOON - 2 * HOUR);
  const busy = fakes({ modes: ON, invite: { http: 503, body: { error: "no_ledger" } } });
  await runSaleAutoJobs(ctx(d2.db), busy.deps);
  assert.deepEqual(d2.rows().map((r) => [r.invite_state, r.invite_tries]), [["pending", 1]]);
});

// ── The cards that stay his ─────────────────────────────────────────────────

test("his cards: the payments the job will record are not listed; ambiguous ones and a stale claim are", async () => {
  const d1 = fakeD1();
  d1.pay("order_asha", ASHA.id, 20000, NOON - 2 * HOUR);
  d1.pay("order_odd", OWNER.id, 17500, NOON - 3 * HOUR);
  const leads = saleLeads(ROWS, payColumnsOf(HEADER));
  const cards = (mode: Modes["sale_auto_record"], now = NOON) =>
    saleCardsForOwner(d1.db, leads, now, { modes: async () => ({ ...allModesOff(), sale_auto_record: mode }), jobsOn: true });
  // The owner's own payments never get a card (lib/pay-asks), so only hers shows.
  assert.deepEqual((await cards("off"))?.map((c) => c.orderRef), ["order_asha"]);
  assert.deepEqual((await cards("on"))?.map((c) => c.orderRef), [], "the job records it");
  // The poll is not running the jobs (AUTOMATION_JOBS not on): the switch alone hides nothing.
  const jobsOff = await saleCardsForOwner(d1.db, leads, NOON, { modes: async () => ({ ...allModesOff(), sale_auto_record: "on" }), jobsOn: false });
  assert.deepEqual(jobsOff?.map((c) => c.orderRef), ["order_asha"], "her card stays while no job runs");
  // Taken by a run that has not answered: hidden for CLAIM_STALE_MS, then his again.
  d1.exec(SALE_AUTO_DDL);
  d1.exec("INSERT INTO sale_auto (order_ref, lead_id, amount, paid_at, sale_state, claimed_at, updated_at) VALUES ('order_asha', ?, 20000, ?, 'claimed', ?, ?)", ASHA.id, NOON - 2 * HOUR, NOON, NOON);
  assert.deepEqual((await cards("on", NOON + CLAIM_STALE_MS - 1))?.map((c) => c.orderRef), []);
  assert.deepEqual((await cards("on", NOON + CLAIM_STALE_MS))?.map((c) => c.orderRef), ["order_asha"]);
  assert.equal(await saleCardsForOwner(null, leads, NOON), null);
});

// ── Read as source ──────────────────────────────────────────────────────────

test("the job records a sale only through recordProgrammeSale, and sends nothing to Meta itself", () => {
  const code = src("lib/jobs/sale-auto.ts").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.equal((code.match(/recordProgrammeSale\(/g) ?? []).length, 1);
  assert.doesNotMatch(code, /meta-conversion|server-tracking|sendCAPIEvent|sendProgramConversion|sendWinOnce|writeRowCells|fbq\(/);
  assert.match(code, /if \(!\(await claimSale\(db, claim, ctx\.now\)\)\) \{[\s\S]{0,120}\}\s+const reply = await deps\.record\(autoSaleOf\(d, ctx\.now\)\);/, "claimed before recorded");
  for (const line of code.split("\n").filter((l) => /console\.(log|warn|error)/.test(l))) {
    assert.doesNotMatch(line, /name|email|fields|phone10|who\.phone|amount/i, line.trim());
  }
});

test("the job is in the poll's list", () => {
  assert.match(src("lib/jobs/index.ts"), /\["sale-auto", runSaleAutoJobs\]/);
});

test("a payment of any amount is read, so a part below the programme bar still makes the other part ambiguous", () => {
  assert.match(src("lib/jobs/sale-auto.ts"), /readPayments: \(db, now\) => readDuePayments\(db, now, 1\)/);
  assert.equal(DAY, 86_400_000);
});

test("his do-not-message list is for WhatsApp only: her letter and her invite still go, also when it cannot be read", async () => {
  for (const messagesOff of [new Set([OWNER.phone]), null]) {
    const d1 = fakeD1();
    d1.pay("order_owner", OWNER.id, 20000, NOON - 2 * HOUR);
    const { deps, seen } = fakes({ modes: ON });
    await runSaleAutoJobs(ctx(d1.db, { messagesOff }), deps);
    assert.deepEqual([seen.record.length, seen.letters.length, seen.invites.length], [1, 1, 1]);
  }
});
