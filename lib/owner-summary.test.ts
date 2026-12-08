/**
 * The nightly summary to the coach's own WhatsApp (lib/owner-summary.ts and
 * its route).
 *
 * Held here, each guard both ways: the hour (21 in India and no other), the
 * switch (exactly "on"), one message a night, the one recipient, five plain
 * numbers that are lib/metrics' own, and a dry run that sends nothing.
 *
 * Nothing reaches WhatsApp, Google or Cal.com: the sender and the readers are
 * fakes, and D1 is SQLite in memory. Every number and name is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import type { D1Database } from "./ledger.ts";
import {
  SUMMARY_CLAIM_UID,
  SUMMARY_IST_HOUR,
  istHour,
  istMidnightMs,
  runOwnerSummary,
  summaryNumbers,
  summaryParams,
  type OwnerSummaryDeps,
  type SummaryNumbers,
} from "./owner-summary.ts";
import { OWNER_ALERT_TEMPLATE, ownerAlertPhone } from "./owner-alert.ts";
import { claimKind, releaseKind } from "./precall-story.ts";
import {
  callsToMark, callsWithoutOutcome, markWindow, summarize,
  type BookingRecord, type Dataset, type LeadRecord,
} from "./metrics.ts";
import type { Modes, SendMode } from "./send-modes.ts";
import type { WhatsAppResult } from "./whatsapp.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

const OWNER_TO = "919999900009";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The hourly trigger's run at 16:07 UTC: 21:37 in India, Monday 7-Dec-2026. */
const AT_21 = Date.parse("2026-12-07T16:07:00Z");
const AT_20 = AT_21 - HOUR;
const AT_22 = AT_21 + HOUR;

const NUMBERS: SummaryNumbers = { leads: 4, booked: 2, callsToMark: 1, paymentsToConfirm: 0, failures: 3 };

// ── A fake D1 that is real SQLite underneath (for the nightly claim) ─────────

type SqliteStatement = { get(...p: unknown[]): unknown; run(...p: unknown[]): { changes: number | bigint }; all(...p: unknown[]): unknown[] };
type Sqlite = { prepare(sql: string): SqliteStatement };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

function fakeD1() {
  const sql = new DatabaseSync(":memory:");
  const make = (query: string) => {
    let params: unknown[] = [];
    const stmt = {
      bind(...values: unknown[]) { params = values; return stmt; },
      async first<T>() { return (sql.prepare(query).get(...params) as T | undefined) ?? null; },
      async run() { return { meta: { changes: Number(sql.prepare(query).run(...params).changes) } }; },
      async all<T>() { return { results: sql.prepare(query).all(...params) as T[] }; },
    };
    return stmt;
  };
  const db = {
    prepare: make,
    async batch(stmts: { run(): Promise<unknown> }[]) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
  const claims = () =>
    (sql.prepare("SELECT uid, kind FROM booking_claims ORDER BY kind").all() as { uid: string; kind: string }[]).map((r) => ({ ...r }));
  return { db: db as unknown as D1Database, claims };
}

type Sent = { to: string; template: string; params: string[] };

function rig(over: {
  now?: number;
  mode?: SendMode;
  phone?: string;
  db?: D1Database | null;
  build?: () => Promise<SummaryNumbers>;
  sendResult?: WhatsAppResult;
} = {}) {
  const d = fakeD1();
  const db = over.db === undefined ? d.db : over.db;
  const sent: Sent[] = [];
  const count = { modes: 0, claim: 0, release: 0, build: 0, send: 0 };
  const clock = { now: over.now ?? AT_21 };
  const state = { mode: over.mode ?? "on", result: over.sendResult ?? ({ sent: true } as WhatsAppResult) };
  const logs: string[] = [];
  const deps: OwnerSummaryDeps = {
    ownerPhone: () => ownerAlertPhone(over.phone ?? "9999900009"),
    modes: async (): Promise<Modes> => {
      count.modes++;
      return { owner_alerts: "off", nightly_summary: state.mode, confirm_text: "off", partner_ask: "off" };
    },
    claim: async (dayKey, now) => {
      count.claim++;
      return claimKind(db, SUMMARY_CLAIM_UID, dayKey, now);
    },
    release: async (dayKey) => {
      count.release++;
      return releaseKind(db, SUMMARY_CLAIM_UID, dayKey);
    },
    build: async () => {
      count.build++;
      return over.build ? over.build() : NUMBERS;
    },
    send: async (to, template, params) => {
      count.send++;
      if (state.result.sent) sent.push({ to, template, params });
      return state.result;
    },
    now: () => clock.now,
    log: (l) => logs.push(l),
    error: (l) => logs.push(l),
  };
  return { d, sent, count, clock, state, logs, deps };
}

// ── The clock ────────────────────────────────────────────────────────────────

test("the hour in India, and where the Indian day began", () => {
  assert.equal(SUMMARY_IST_HOUR, 21);
  assert.equal(istHour(AT_20), 20);
  assert.equal(istHour(AT_21), 21);
  assert.equal(istHour(AT_22), 22);
  assert.equal(istHour(Date.parse("2026-12-07T18:30:00Z")), 0);
  assert.equal(new Date(istMidnightMs(AT_21)).toISOString(), "2026-12-06T18:30:00.000Z");
  assert.equal(new Date(istMidnightMs(Date.parse("2026-12-07T18:29:59Z"))).toISOString(), "2026-12-06T18:30:00.000Z");
  assert.equal(new Date(istMidnightMs(Date.parse("2026-12-07T18:30:00Z"))).toISOString(), "2026-12-07T18:30:00.000Z");
});

// ── The hour, both ways ──────────────────────────────────────────────────────

test("hour 20 and hour 22 in India: skipped, and nothing is read, claimed or sent", async () => {
  for (const now of [AT_20, AT_22, AT_21 - 38 * 60_000, AT_21 + 23 * 60_000]) {
    const r = rig({ now });
    assert.deepEqual(await runOwnerSummary({}, r.deps), { skipped: "not_time" });
    assert.deepEqual(r.count, { modes: 0, claim: 0, release: 0, build: 0, send: 0 });
    assert.equal(r.sent.length, 0);
  }
});

test("hour 21, the first time: one message on the alert template, numbers only, to the alert number only", async () => {
  const r = rig();
  assert.deepEqual(await runOwnerSummary({}, r.deps), { sent: true, numbers: NUMBERS });
  assert.deepEqual(r.sent, [{ to: OWNER_TO, template: OWNER_ALERT_TEMPLATE, params: ["today 4 leads, 2 booked, 1 calls to mark, 0 payments to confirm, 3 failures"] }]);
  assert.equal(r.sent[0].params.length, 1);
  assert.doesNotMatch(r.sent[0].params[0], /[\n\t]| {4}/, "Meta refuses a parameter with a new line, a tab or four spaces");
  assert.deepEqual(r.d.claims(), [{ uid: "nightly", kind: "20261207" }]);
  assert.deepEqual(r.logs, ["[owner-summary] sent for 20261207"], "the log holds the date, never a number of his or hers");
});

// ── One a night ──────────────────────────────────────────────────────────────

test("hour 21 with tonight's claim already taken: skipped, and the numbers are not even built", async () => {
  const r = rig();
  await claimKind(r.d.db, SUMMARY_CLAIM_UID, "20261207", AT_21 - 1000);
  assert.deepEqual(await runOwnerSummary({}, r.deps), { skipped: "already_sent" });
  assert.equal(r.count.build, 0);
  assert.equal(r.sent.length, 0);
});

test("the route called twice in hour 21 sends once; the next night sends again", async () => {
  const r = rig();
  assert.equal("sent" in (await runOwnerSummary({}, r.deps)), true);
  r.clock.now = AT_21 + 10 * 60_000;
  assert.deepEqual(await runOwnerSummary({}, r.deps), { skipped: "already_sent" });
  assert.equal(r.sent.length, 1);
  r.clock.now = AT_21 + DAY;
  assert.equal("sent" in (await runOwnerSummary({}, r.deps)), true);
  assert.equal(r.sent.length, 2);
});

test("no ledger: nothing can be claimed, so nothing is sent", async () => {
  const r = rig({ db: null });
  assert.deepEqual(await runOwnerSummary({}, r.deps), { skipped: "no_ledger" });
  assert.equal(r.count.build, 0);
  assert.equal(r.sent.length, 0);
});

// ── The switch, both ways ────────────────────────────────────────────────────

test("switch off: skipped at hour 21, nothing claimed, built or sent", async () => {
  const r = rig({ mode: "off" });
  assert.deepEqual(await runOwnerSummary({}, r.deps), { skipped: "mode_off" });
  assert.deepEqual(r.count, { modes: 1, claim: 0, release: 0, build: 0, send: 0 });
  assert.equal(r.sent.length, 0);
});

test("switch \"owner\" does not send it; only \"on\" does", async () => {
  const owner = rig({ mode: "owner" });
  assert.deepEqual(await runOwnerSummary({}, owner.deps), { skipped: "mode_off" });
  assert.equal(owner.sent.length, 0);
  const on = rig({ mode: "on" });
  assert.equal("sent" in (await runOwnerSummary({}, on.deps)), true);
  assert.equal(on.sent.length, 1);
});

test("alert number unset: skipped before the switch is read; set, it goes", async () => {
  const unset = rig({ phone: "" });
  assert.deepEqual(await runOwnerSummary({}, unset.deps), { skipped: "no_phone" });
  assert.deepEqual(unset.count, { modes: 0, claim: 0, release: 0, build: 0, send: 0 });
  const set = rig();
  assert.equal("sent" in (await runOwnerSummary({}, set.deps)), true);
});

// ── Failures free the night ──────────────────────────────────────────────────

test("numbers that cannot be built: nothing is sent, one line is logged, and the claim is freed", async () => {
  const r = rig({ build: async () => { throw new Error("Sheets timed out"); } });
  assert.deepEqual(await runOwnerSummary({}, r.deps), { skipped: "build_failed" });
  assert.equal(r.count.send, 0);
  assert.equal(r.count.release, 1);
  assert.deepEqual(r.d.claims(), []);
  assert.equal(r.logs.length, 1);
  assert.match(r.logs[0], /numbers could not be built, nothing sent: Sheets timed out/);
});

test("a send Meta refuses frees the claim, so a later run that night can still send", async () => {
  const r = rig({ sendResult: { sent: false, error: "(#132001) Template name does not exist" } });
  assert.deepEqual(await runOwnerSummary({}, r.deps), { skipped: "send_failed" });
  assert.deepEqual(r.d.claims(), []);
  r.state.result = { sent: true };
  assert.equal("sent" in (await runOwnerSummary({}, r.deps)), true);
  assert.equal(r.sent.length, 1);
});

test("a dependency that throws is swallowed", async () => {
  const r = rig();
  const deps: OwnerSummaryDeps = { ...r.deps, modes: async () => { throw new Error("D1 down"); } };
  assert.deepEqual(await runOwnerSummary({}, deps), { skipped: "send_failed" });
  assert.equal(r.sent.length, 0);
});

// ── The dry run ──────────────────────────────────────────────────────────────

test("dry run: the numbers come back at any hour and nothing is claimed or sent", async () => {
  for (const now of [AT_20, AT_21, AT_22]) {
    for (const mode of ["off", "on"] as SendMode[]) {
      const r = rig({ now, mode });
      assert.deepEqual(await runOwnerSummary({ dryRun: true }, r.deps), { dryRun: true, numbers: NUMBERS });
      assert.deepEqual(r.count, { modes: 0, claim: 0, release: 0, build: 1, send: 0 });
      assert.equal(r.sent.length, 0);
    }
  }
  const failing = rig({ build: async () => { throw new Error("Sheets timed out"); } });
  assert.deepEqual(await runOwnerSummary({ dryRun: true }, failing.deps), { skipped: "build_failed" });
});

// ── The five numbers ─────────────────────────────────────────────────────────

let rowN = 2;
const lead = (o: Partial<LeadRecord>): LeadRecord => ({
  row: rowN++, createdAt: new Date(AT_21 - HOUR).toISOString(), name: "Client", phone: "", email: "", paid: false,
  paidAmount: null, paidAt: "", closedAmt: null, closedAt: "", programmeValue: null, programmeCollected: null, ...o,
});
const booking = (o: Partial<BookingRecord>): BookingRecord => ({
  uid: `u${rowN++}`, createdAt: new Date(AT_21 - HOUR).toISOString(), startAt: new Date(AT_21 + DAY).toISOString(),
  cancelled: false, name: "Client", email: "", phone: "", ...o,
});
const ago = (ms: number) => new Date(AT_21 - ms).toISOString();

const DATA: Dataset = {
  leads: [
    lead({ phone: "9000000001", createdAt: ago(2 * HOUR) }),
    lead({ phone: "9000000002", createdAt: ago(20 * HOUR) }), // 01:37 IST today
    lead({ phone: "9000000003", createdAt: ago(23 * HOUR) }), // yesterday 22:37 IST
    lead({ phone: "9000000004", createdAt: ago(5 * DAY) }),
  ],
  bookings: [
    booking({ uid: "today", phone: "9000000001", createdAt: ago(HOUR) }),
    booking({ uid: "yesterday", phone: "9000000003", createdAt: ago(23 * HOUR) }),
    // Two calls that have happened and carry no outcome: both need marking.
    booking({ uid: "unmarked1", phone: "9000000004", createdAt: ago(5 * DAY), startAt: ago(2 * DAY) }),
    booking({ uid: "unmarked2", phone: "9000000002", createdAt: ago(6 * DAY), startAt: ago(3 * DAY) }),
    // Marked, cancelled, and older than the 14-day list: none of them count.
    booking({ uid: "marked", phone: "9000000005", createdAt: ago(6 * DAY), startAt: ago(4 * DAY) }),
    booking({ uid: "cancelled", phone: "9000000006", createdAt: ago(6 * DAY), startAt: ago(4 * DAY), cancelled: true }),
    booking({ uid: "old", phone: "9000000007", createdAt: ago(40 * DAY), startAt: ago(30 * DAY) }),
  ],
  calls: [
    { bookingUid: "marked", occurredAt: ago(4 * DAY), attended: true,
      scorecard: { price_said_cleanly: false, past_spend_totalled: false, total_held: false } },
  ],
};

test("the numbers are lib/metrics' own: the same calls Today makes, over the Indian day so far", () => {
  const n = summaryNumbers({ data: DATA, waFailed: 2, metaDead: 1, paymentsToConfirm: 0 }, AT_21);
  const day = summarize(DATA, { from: istMidnightMs(AT_21), to: AT_21 + 1 }, AT_21);
  const toMark = callsToMark(callsWithoutOutcome(DATA, AT_21), markWindow(null), AT_21);
  assert.equal(n.leads, day.leads);
  assert.equal(n.booked, day.booked);
  assert.equal(n.callsToMark, toMark.length);
  // And the fixture's own answer, so a change in either side shows.
  assert.deepEqual(n, { leads: 2, booked: 1, callsToMark: 2, paymentsToConfirm: 0, failures: 3 });
  assert.deepEqual(toMark.map((b) => b.uid).sort(), ["unmarked1", "unmarked2"]);
});

test("a count that could not be read adds nothing, and the parameters are always five plain numbers", () => {
  const n = summaryNumbers({ data: DATA, waFailed: null, metaDead: null }, AT_21);
  assert.equal(n.failures, 0);
  assert.equal(n.paymentsToConfirm, 0);
  assert.deepEqual(summaryParams(n), ["2", "1", "2", "0", "0"]);
  const odd = summaryParams({ leads: -1, booked: 2.9, callsToMark: NaN, paymentsToConfirm: 7, failures: Infinity });
  assert.deepEqual(odd, ["0", "2", "0", "7", "0"]);
  const empty = summaryNumbers({ data: { leads: [], bookings: [], calls: [] }, waFailed: 0, metaDead: 0 }, AT_21);
  assert.deepEqual(summaryParams(empty), ["0", "0", "0", "0", "0"]);
});

// ── The route and the trigger ────────────────────────────────────────────────

test("the route: cron secret or admin key, the shared readers, and no mirror into the Messages tab", () => {
  const route = src("app/api/cron/owner-summary/route.ts");
  assert.match(route, /const isCron = !!cronSecret && auth === `Bearer \$\{cronSecret\}`;/);
  assert.match(route, /if \(!isCron && !checkAdminKey\(req\)\) \{/);
  assert.match(route, /ownerPhone: \(\) => ownerAlertPhone\(\)/, "the recipient is the alert number and nothing else");
  assert.match(route, /sendWhatsAppTemplate\(to, template, params, undefined, undefined, false\)/);
  assert.match(route, /loadMetricsDataset\(\)/, "the dataset Today computes from");
  assert.match(route, /metaSendHealth\(ledger, now\)/, "Meta failures come from lib/meta-health, not recounted");
  assert.match(route, /claimKind\(await db\(\), SUMMARY_CLAIM_UID, dayKey, now\)/);
  assert.doesNotMatch(route, /revalidate/);
  assert.equal(SUMMARY_CLAIM_UID, "nightly");
});

test("the summary rides on the hourly trigger: still four triggers, none added", () => {
  const worker = src("custom-worker.js");
  assert.match(worker, /"7 \* \* \* \*": \["\/api\/cron\/ads-refresh", "\/api\/cron\/owner-summary"\],/);
  const table = worker.slice(worker.indexOf("const CRON_ROUTES = {"), worker.indexOf("};", worker.indexOf("const CRON_ROUTES = {")));
  const keys = [...table.matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1]);
  assert.deepEqual(keys.sort(), ["*/15 * * * *", "*/5 * * * *", "30 2 * * *", "7 * * * *"]);
  const wrangler = src("wrangler.jsonc");
  const crons = wrangler.match(/"crons":\s*\[([^\]]*)\]/);
  assert.ok(crons, "wrangler.jsonc declares its triggers");
  assert.equal([...crons![1].matchAll(/"[^"]+"/g)].length, 4, "the trigger list is unchanged");
});
