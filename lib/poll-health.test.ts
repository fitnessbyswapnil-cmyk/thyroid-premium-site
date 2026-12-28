/**
 * The five-minute poll's run lock, its heartbeat, and the verdict GET
 * /api/health answers with (lib/poll-health.ts).
 *
 * The SQL runs against real SQLite (node:sqlite, the engine D1 is) with the
 * repo's own migration files, so the statements and column names are executed
 * rather than pattern-matched. The wiring (the route takes the lock before it
 * reads anything, the public route answers only the verdict, the two cron
 * lists agree) is checked in the source, as the other route tests do.
 *
 * No test here reaches WhatsApp, Meta, Google or Cal.com: the "sender" is a
 * counter.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { MIN_ATTEMPTS, type D1Database } from "./ledger.ts";
import {
  claimPollLock,
  DEAD_EVENT_WINDOW_MS,
  STUCK_EVENT_ATTEMPTS,
  HEALTH_ALARM_CHECKS,
  HEALTH_CHECKS,
  healthStatus,
  healthVerdict,
  heartbeatValue,
  lockAllowsRun,
  parseHeartbeat,
  PENDING_STALE_MS,
  POLL_HEARTBEAT_KEY,
  POLL_LOCK_KEY,
  POLL_LOCK_MS,
  pollBannerText,
  pollSheetOk,
  pollStatus,
  readHealthInputs,
  readPollHeartbeat,
  welcomePendingStale,
  writePollHeartbeat,
  type HealthInputs,
  type StoredHeartbeat,
} from "./poll-health.ts";
import { isTemplateConfigError, isTokenError } from "./whatsapp.ts";
import { parseSheetTime } from "./reminder-plan.ts";
import { WELCOME_DUE, WELCOME_SENT } from "./welcome-plan.ts";

const NOW = Date.parse("2026-12-08T09:00:00.000Z"); // 14:30 IST
const MIN = 60_000;
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
/** Source with comments removed, so a doc comment naming a call is not code. */
const code = (p: string) =>
  src(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

// ── A D1 that is real SQLite underneath ─────────────────────────────────────

// Loaded through require: the installed @types/node predates node:sqlite.
type SqliteStatement = { get(...p: unknown[]): unknown; run(...p: unknown[]): { changes: number | bigint }; all(...p: unknown[]): unknown[] };
type Sqlite = { prepare(sql: string): SqliteStatement; exec(sql: string): void };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

/** `trouble`: every statement throws, or never answers. */
function fakeD1(trouble?: "throw" | "hang") {
  const sql = new DatabaseSync(":memory:");
  for (const m of ["0001_init.sql", "0002_ads_cache.sql", "0004_settings.sql"]) sql.exec(src(`migrations/${m}`));
  const log: string[] = [];
  const guard = (query: string): Promise<void> => {
    log.push(query);
    if (trouble === "throw") return Promise.reject(new Error("D1_ERROR: simulated"));
    if (trouble === "hang") return new Promise<void>(() => {});
    return Promise.resolve();
  };
  const plain = (r: unknown) => (r ? { ...(r as object) } : null);
  const prepare = (query: string) => {
    let params: unknown[] = [];
    const stmt = {
      bind(...values: unknown[]) { params = values; return stmt; },
      async first<T>() { await guard(query); return plain(sql.prepare(query).get(...params)) as T | null; },
      async all<T>() { await guard(query); return { results: sql.prepare(query).all(...params).map(plain) as T[] }; },
      async run() { await guard(query); return { meta: { changes: Number(sql.prepare(query).run(...params).changes) } }; },
    };
    return stmt;
  };
  const db = {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) { return Promise.all(statements.map((s) => s.all())); },
  };
  const settings = () =>
    sql.prepare("SELECT key, value, updated_at FROM settings ORDER BY key").all() as { key: string; value: string; updated_at: number }[];
  return { db: db as unknown as D1Database, sql, log, settings };
}

// ── The run lock ────────────────────────────────────────────────────────────

/**
 * The route's first lines with a counter where the sheet read and the sends
 * are. The source test further down holds the route to this same gate.
 */
async function pollOnce(db: D1Database | null, now: number, sender: { runs: number }, dryRun = false) {
  if (!dryRun && !lockAllowsRun(await claimPollLock(db, now))) return { ok: true, skipped: "locked" };
  sender.runs++;
  return { ok: true, ran: true };
}

test("claimPollLock: the first call wins, a call 60 seconds later loses, a call 5 minutes later wins", async () => {
  const { db, settings } = fakeD1();
  assert.equal(await claimPollLock(db, NOW), "claimed");
  assert.equal(await claimPollLock(db, NOW + 60_000), "held");
  assert.equal(await claimPollLock(db, NOW + 5 * MIN), "claimed");
  const rows = settings();
  assert.deepEqual(rows.map((r) => r.key), [POLL_LOCK_KEY], "one row, the lock, and nothing else");
  assert.equal(rows[0].updated_at, NOW + 5 * MIN, "the losing call left the claim time alone");
});

test("claimPollLock: the window is four minutes, to the millisecond", async () => {
  assert.equal(POLL_LOCK_MS, 240_000);
  const { db } = fakeD1();
  assert.equal(await claimPollLock(db, NOW), "claimed");
  assert.equal(await claimPollLock(db, NOW + POLL_LOCK_MS), "held", "exactly four minutes on is still inside");
  assert.equal(await claimPollLock(db, NOW + POLL_LOCK_MS + 1), "claimed");
});

test("run lock: a second caller inside the window is skipped and sends nothing", async () => {
  const { db } = fakeD1();
  const sender = { runs: 0 };
  // The worker's own trigger and an outside caller, in the same minute.
  const first = await pollOnce(db, NOW, sender);
  const second = await pollOnce(db, NOW + 20_000, sender);
  assert.deepEqual(first, { ok: true, ran: true });
  assert.deepEqual(second, { ok: true, skipped: "locked" }, "the route's own answer for a locked run");
  assert.equal(sender.runs, 1, "exactly one run reached the sends");

  // And at the very same instant: still one.
  const racing = fakeD1();
  const both = { runs: 0 };
  const answers = await Promise.all([pollOnce(racing.db, NOW, both), pollOnce(racing.db, NOW, both)]);
  assert.equal(both.runs, 1, "two callers at once: one runs");
  assert.equal(answers.filter((a) => "skipped" in a).length, 1);
});

test("run lock: a caller after the window runs as before", async () => {
  const { db } = fakeD1();
  const sender = { runs: 0 };
  // Three scheduled runs, five minutes apart, as the trigger fires them.
  for (const at of [NOW, NOW + 5 * MIN, NOW + 10 * MIN]) {
    assert.deepEqual(await pollOnce(db, at, sender), { ok: true, ran: true });
  }
  assert.equal(sender.runs, 3, "the lock never costs a scheduled run");
});

test("run lock: no D1, a D1 that throws and a D1 that never answers all let the run through", async () => {
  assert.equal(await claimPollLock(null, NOW), "unavailable");
  assert.equal(await claimPollLock(fakeD1("throw").db, NOW), "unavailable");
  assert.equal(await claimPollLock(fakeD1("hang").db, NOW, 20), "unavailable", "abandoned after the timeout, not waited on");
  // An answer with no change count cannot be read as "held".
  const noCount = { prepare: () => ({ bind() { return this; }, run: async () => ({}) }) } as unknown as D1Database;
  assert.equal(await claimPollLock(noCount, NOW), "unavailable");
  assert.ok(lockAllowsRun("unavailable") && lockAllowsRun("claimed") && !lockAllowsRun("held"));

  const sender = { runs: 0 };
  await pollOnce(null, NOW, sender);
  await pollOnce(null, NOW + 1000, sender);
  assert.equal(sender.runs, 2, "without D1 every caller runs, exactly as before the lock existed");
});

test("run lock: a dry run takes no lock and is never stopped by one", async () => {
  const { db, log } = fakeD1();
  const sender = { runs: 0 };
  await pollOnce(db, NOW, sender, true);
  assert.equal(log.length, 0, "a dry run makes no D1 call for the lock");
  await pollOnce(db, NOW, sender); // a live run claims
  assert.deepEqual(await pollOnce(db, NOW + 1000, sender, true), { ok: true, ran: true }, "a dry run inside the window still runs");
  assert.deepEqual(await pollOnce(db, NOW + 2000, sender), { ok: true, skipped: "locked" }, "and it did not free the lock");
});

test("the route claims the lock before it reads the sheet, and a locked run returns at once", () => {
  const route = code("app/api/cron/payment-reminder/route.ts");
  const get = route.indexOf("export async function GET");
  const auth = route.indexOf('{ error: "unauthorized" }', get);
  const gate = route.indexOf("if (!dryRun && !lockAllowsRun(await claimPollLock(pollDb, Date.now()))) {", get);
  const answer = route.indexOf('return NextResponse.json({ ok: true, skipped: "locked" });', gate);
  const read = route.indexOf("getSheets()", get);
  assert.ok(auth > get && gate > auth, "after the auth check");
  assert.ok(answer > gate && answer < read, "the locked answer comes before the sheet is read");
  assert.doesNotMatch(route.slice(get, answer), /send[A-Z]\w*\(|spreadsheets|fetchCalBookingState/, "nothing is read or sent before the lock is settled");
  assert.match(route, /const pollDb = dryRun \? null : await getLedgerDb\(\);/, "a dry run has no database to lock or write to");
});

// ── The heartbeat ───────────────────────────────────────────────────────────

test("the stored heartbeat holds exactly four fields, whatever else is passed in", () => {
  const noisy = {
    sent: 3, sheetOk: true, pendingStale: false, waTokenError: false,
    name: "Asha Rao", phone: "+91 90000 00000", leadId: "dq_1700000000000_aaaaaa", error: "190: token text", scanned: 330,
  };
  const stored = JSON.parse(heartbeatValue(noisy)) as Record<string, unknown>;
  assert.deepEqual(Object.keys(stored).sort(), ["pendingStale", "sent", "sheetOk", "waTokenError"]);
  assert.deepEqual(stored, { sent: 3, sheetOk: true, pendingStale: false, waTokenError: false });
  const text = heartbeatValue(noisy);
  for (const leak of ["Asha", "90000", "dq_", "190", "330"]) assert.ok(!text.includes(leak), leak);
  // A count that is not a count is 0, never text.
  assert.equal(JSON.parse(heartbeatValue({ ...noisy, sent: Number.NaN })).sent, 0);
  assert.equal(JSON.parse(heartbeatValue({ ...noisy, sent: -2 })).sent, 0);
});

test("a heartbeat is written, read back, and replaced by the next run", async () => {
  const { db, settings, sql } = fakeD1();
  // Another key in the same table (the Drive pairing lives here) is left alone.
  sql.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('other_key', 'kept', 1)").run();
  assert.equal(await readPollHeartbeat(db), null, "no run has reported yet");

  assert.equal(await writePollHeartbeat(db, { sent: 2, sheetOk: true, pendingStale: false, waTokenError: false }, NOW), true);
  assert.deepEqual(await readPollHeartbeat(db), { at: NOW, sent: 2, sheetOk: true, pendingStale: false, waTokenError: false });

  await writePollHeartbeat(db, { sent: 0, sheetOk: true, pendingStale: true, waTokenError: true }, NOW + 5 * MIN);
  assert.deepEqual(await readPollHeartbeat(db), { at: NOW + 5 * MIN, sent: 0, sheetOk: true, pendingStale: true, waTokenError: true });

  assert.deepEqual(settings().map((r) => r.key), [POLL_HEARTBEAT_KEY, "other_key"]);
  assert.equal(settings().find((r) => r.key === "other_key")?.value, "kept");
});

test("heartbeat: no D1 and a failing D1 are reported, never thrown", async () => {
  const h = { sent: 1, sheetOk: true, pendingStale: false, waTokenError: false };
  assert.equal(await writePollHeartbeat(null, h, NOW), false);
  assert.equal(await writePollHeartbeat(fakeD1("throw").db, h, NOW), false);
  assert.equal(await writePollHeartbeat(fakeD1("hang").db, h, NOW, 20), false);
  assert.equal(await readPollHeartbeat(null), null, "no D1 here: no heartbeat");
  assert.equal(await readPollHeartbeat(fakeD1("throw").db), undefined, "a failed read is unknown, not 'never ran'");
});

test("a stored heartbeat that cannot be trusted reads as unhealthy, not healthy", () => {
  assert.equal(parseHeartbeat(null), null);
  assert.equal(parseHeartbeat({ value: "not json", updated_at: NOW }), null);
  assert.equal(parseHeartbeat({ value: "{}", updated_at: 0 }), null);
  assert.deepEqual(parseHeartbeat({ value: "{}", updated_at: NOW }), { at: NOW, sent: 0, sheetOk: false, pendingStale: true, waTokenError: true });
});

test("the route writes the heartbeat at both ends of a live run, and never on a dry run or a failure", () => {
  const route = code("app/api/cron/payment-reminder/route.ts");
  const dryReturn = route.indexOf("if (dryRun) {");
  const beats = [...route.matchAll(/await beat\(/g)].map((m) => m.index!);
  assert.equal(beats.length, 2, "the nothing-to-send return and the end of a run with sends");
  assert.ok(dryReturn > 0 && beats.every((at) => at > dryReturn), "a dry run returns before either");
  // `ownerAlerts` is the count of "Did she join?" alerts to his own number; `sent` stays messages to leads.
  // The automatic jobs sit between the idle heartbeat and its answer (lib/jobs/index.test.ts).
  assert.match(route, /await beat\(0, false, new Set\(\)\);\s*let jobSends = MAX_SENDS_PER_RUN;\s*const jobs = ownerAlerts\.sent \? null : await runJobs\(.*\);\s*return NextResponse\.json\(\{ \.\.\.summary, sent: 0, failed: 0, ownerAlerts, jobs, results: \[\] \}\);/);
  assert.match(route, /await beat\(sent, results\.some\(\(r\) => !r\.sent && isTokenError\(r\.detail\)\), welcomeStamped\);/);
  const failure = route.slice(route.lastIndexOf("} catch (err) {"));
  assert.doesNotMatch(failure, /beat\(|writePollHeartbeat/, "a run that threw writes no heartbeat");
  // The heartbeat is given the same four things and nothing from a row.
  const call = route.slice(route.indexOf("const beat = "), route.indexOf("const nothingToDo"));
  assert.doesNotMatch(call, /\.name|\.phone|leadId|\.detail|scanned/);
});

// ── What a run measures ─────────────────────────────────────────────────────

test("the sheet check wants the header row and the four columns the poll reads, by name", () => {
  assert.equal(pollSheetOk(["Timestamp", "Lead ID", "Name", "Phone", "Email"]), true);
  assert.equal(pollSheetOk([" timestamp ", "LEAD ID", "name", "Phone"]), true, "case and stray spaces do not matter");
  assert.equal(pollSheetOk([]), false, "an empty read is not a header");
  for (const missing of ["Timestamp", "Lead ID", "Name", "Phone"]) {
    const header = ["Timestamp", "Lead ID", "Name", "Phone", "Email"].filter((h) => h !== missing);
    assert.equal(pollSheetOk(header), false, `without ${missing}`);
  }
});

test("a welcome still due 30 minutes after the quiz is a lead left waiting", () => {
  // Columns as a test sheet has them: found by position in THIS header only.
  const header = ["Timestamp", "Lead ID", "Name", "Phone", "Welcome"];
  const welcomeCol = header.indexOf("Welcome");
  const createdAtCol = header.indexOf("Timestamp");
  const at = (minutesAgo: number) => new Date(NOW - minutesAgo * MIN).toISOString();
  const row = (minutesAgo: number, welcome: string) => [at(minutesAgo), "dq_1700000000000_aaaaaa", "Test Lead", "9000000000", welcome];
  const stale = (rows: string[][], settledRows: number[] = []) =>
    welcomePendingStale({
      rows, welcomeCol, createdAtCol, dueValue: WELCOME_DUE, parseTime: parseSheetTime, settledRows: new Set(settledRows), now: NOW,
    });

  assert.equal(PENDING_STALE_MS, 30 * MIN);
  assert.equal(stale([row(31, WELCOME_DUE)]), true);
  assert.equal(stale([row(29, WELCOME_DUE)]), false, "inside 30 minutes she is not late yet");
  assert.equal(stale([row(31, WELCOME_SENT), row(500, "expired"), row(90, "")]), false, "only a row still due counts");
  assert.equal(stale([row(5, WELCOME_DUE), row(45, WELCOME_DUE)], [3]), false, "a row this run stamped is settled (sheet row 3)");
  assert.equal(stale([row(5, WELCOME_DUE), row(45, WELCOME_DUE)], [2]), true, "settling a different row does not hide her");
  assert.equal(stale([["not a time", "", "", "", WELCOME_DUE]]), false, "no readable quiz time: nothing to measure");
  assert.equal(
    welcomePendingStale({ rows: [row(45, WELCOME_DUE)], welcomeCol: -1, createdAtCol, dueValue: WELCOME_DUE, parseTime: parseSheetTime, settledRows: new Set(), now: NOW }),
    false,
    "no Welcome column yet: nobody is due",
  );
});

test("isTokenError: Graph code 190 or HTTP 401, read from the start of the error text", () => {
  // The senders in lib/whatsapp.ts report a refusal as "<code or status>: <message>".
  assert.equal(isTokenError("190: Error validating access token"), true);
  assert.equal(isTokenError("401: unknown"), true);
  assert.equal(isTokenError(" 190: spaced"), true);
  assert.equal(isTokenError("131049: This message was not delivered to maintain healthy ecosystem engagement"), false);
  assert.equal(isTokenError("132001: Template name does not exist in the translation"), false);
  assert.equal(isTokenError("100: Invalid parameter 190"), false, "a 190 inside a message is not the code");
  assert.equal(isTokenError("1901: something else"), false);
  assert.equal(isTokenError("whatsapp_not_configured"), false);
  assert.equal(isTokenError(undefined), false);
  assert.equal(isTokenError(""), false);
  // And it does not overlap the template check the fallbacks run on.
  assert.equal(isTemplateConfigError("190: Error validating access token"), false);
});

// ── The verdict ─────────────────────────────────────────────────────────────

const beat = (over: Partial<StoredHeartbeat> = {}): StoredHeartbeat => ({
  at: NOW - 3 * MIN, sent: 0, sheetOk: true, pendingStale: false, waTokenError: false, ...over,
});
const good = (over: Partial<HealthInputs> = {}): HealthInputs => ({
  heartbeat: beat(), deadMetaEvents: 0, spendFetchedAt: NOW - 50 * MIN, ...over,
});
const ALL_OK = { poll: "ok", meta: "ok", leads: "ok", whatsapp: "ok", spend: "ok", sheet: "ok" } as const;
const failing = (v: { checks: Record<string, string> }) => Object.keys(v.checks).filter((k) => v.checks[k] === "fail").sort();

test("healthVerdict: everything good is ok", () => {
  assert.deepEqual(healthVerdict(good(), NOW), { ok: true, checks: ALL_OK });
});

test("healthStatus: 503 when a message-critical check fails (poll, whatsapp, sheet)", () => {
  assert.deepEqual([...HEALTH_ALARM_CHECKS], ["poll", "whatsapp", "sheet"]);
  assert.equal(healthStatus(healthVerdict(good(), NOW)), 200, "all good");
  const stops: [string, HealthInputs | null][] = [
    ["poll", good({ heartbeat: beat({ at: NOW - 16 * MIN }) })],
    ["whatsapp", good({ heartbeat: beat({ waTokenError: true }) })],
    ["sheet", good({ heartbeat: beat({ sheetOk: false }) })],
    ["no heartbeat", good({ heartbeat: null })],
    ["nothing readable", null],
  ];
  for (const [name, inputs] of stops) assert.equal(healthStatus(healthVerdict(inputs, NOW)), 503, name);
});

test("healthStatus: 200 when only meta, leads or spend fails, and the body still shows the fail", () => {
  const quiet: [string, HealthInputs][] = [
    ["meta", good({ deadMetaEvents: 3 })],
    ["leads", good({ heartbeat: beat({ pendingStale: true }) })],
    ["spend", good({ spendFetchedAt: null })],
  ];
  for (const [check, inputs] of quiet) {
    const v = healthVerdict(inputs, NOW);
    assert.equal(healthStatus(v), 200, check);
    assert.equal(v.ok, false, `${check}: ok in the body still means all six`);
    assert.deepEqual(failing(v), [check]);
  }
  const all = healthVerdict(good({ deadMetaEvents: 3, spendFetchedAt: null, heartbeat: beat({ pendingStale: true }) }), NOW);
  assert.equal(healthStatus(all), 200, "all three together");
  assert.deepEqual(failing(all), ["leads", "meta", "spend"]);
});

test("healthVerdict: each single failing input fails only its own check", () => {
  const cases: [string, HealthInputs][] = [
    ["poll", good({ heartbeat: beat({ at: NOW - 16 * MIN }) })],
    ["meta", good({ deadMetaEvents: 1 })],
    ["leads", good({ heartbeat: beat({ pendingStale: true }) })],
    ["whatsapp", good({ heartbeat: beat({ waTokenError: true }) })],
    ["spend", good({ spendFetchedAt: NOW - 7 * 3_600_000 })],
    ["sheet", good({ heartbeat: beat({ sheetOk: false }) })],
  ];
  assert.deepEqual(cases.map(([k]) => k).sort(), [...HEALTH_CHECKS].sort(), "one case per check");
  for (const [check, inputs] of cases) {
    const v = healthVerdict(inputs, NOW);
    assert.equal(v.ok, false, check);
    assert.deepEqual(failing(v), [check], `only ${check} fails`);
  }
});

test("healthVerdict: a heartbeat 14 minutes old passes, 16 minutes fails", () => {
  assert.equal(healthVerdict(good({ heartbeat: beat({ at: NOW - 14 * MIN }) }), NOW).checks.poll, "ok");
  assert.equal(healthVerdict(good({ heartbeat: beat({ at: NOW - 16 * MIN }) }), NOW).checks.poll, "fail");
  assert.equal(healthVerdict(good({ heartbeat: beat({ at: NOW - 15 * MIN }) }), NOW).checks.poll, "fail", "under 15 minutes, not 15 itself");
});

test("healthVerdict: a missing heartbeat fails poll, leads, whatsapp and sheet", () => {
  const v = healthVerdict(good({ heartbeat: null }), NOW);
  assert.equal(v.ok, false);
  assert.deepEqual(failing(v), ["leads", "poll", "sheet", "whatsapp"]);
});

test("healthVerdict: what cannot be read fails, it never passes", () => {
  assert.deepEqual(failing(healthVerdict(good({ deadMetaEvents: null }), NOW)), ["meta"]);
  assert.deepEqual(failing(healthVerdict(good({ spendFetchedAt: null }), NOW)), ["spend"]);
  assert.equal(healthVerdict(good({ spendFetchedAt: NOW - 5 * 3_600_000 }), NOW).checks.spend, "ok");
  // No D1 at all (local dev): every check fails.
  const none = healthVerdict(null, NOW);
  assert.equal(none.ok, false);
  assert.deepEqual(failing(none), [...HEALTH_CHECKS].sort());
});

test("the public body is exactly { ok, checks } with six ok/fail values and nothing else", () => {
  const verdicts = [
    healthVerdict(good(), NOW),
    healthVerdict(null, NOW),
    healthVerdict(good({ heartbeat: beat({ sent: 7, pendingStale: true }), deadMetaEvents: 4 }), NOW),
    healthVerdict(good({ heartbeat: null, spendFetchedAt: null, deadMetaEvents: null }), NOW),
  ];
  for (const v of verdicts) {
    const body = JSON.parse(JSON.stringify(v)) as { ok: unknown; checks: Record<string, unknown> };
    assert.deepEqual(Object.keys(body).sort(), ["checks", "ok"]);
    assert.equal(typeof body.ok, "boolean");
    assert.deepEqual(Object.keys(body.checks).sort(), ["leads", "meta", "poll", "sheet", "spend", "whatsapp"]);
    for (const value of Object.values(body.checks)) assert.ok(value === "ok" || value === "fail", String(value));
    // No digit anywhere: no count, time, id or number can be in the body.
    assert.doesNotMatch(JSON.stringify(v), /\d/);
  }
});

test("readHealthInputs: three reads in one batch, straight from the real tables", async () => {
  const { db, sql, log } = fakeD1();
  assert.deepEqual(await readHealthInputs(db, NOW), { heartbeat: null, deadMetaEvents: 0, spendFetchedAt: null }, "an empty database");

  await writePollHeartbeat(db, { sent: 1, sheetOk: true, pendingStale: false, waTokenError: false }, NOW - 2 * MIN);
  const event = sql.prepare(
    "INSERT INTO meta_events (event_id, event_name, status, payload_json, created_at) VALUES (?1, 'Schedule', ?2, '{}', ?3)",
  );
  event.run("schedule_test_sent", "sent", NOW - MIN);
  event.run("schedule_test_failed", "failed", NOW - MIN);
  event.run("schedule_test_old_dead", "dead", NOW - DEAD_EVENT_WINDOW_MS - MIN);
  const spend = sql.prepare("INSERT INTO ad_spend_daily (date, spend, fetched_at) VALUES (?1, 0, ?2)");
  spend.run("2026-12-06", NOW - 30 * 3_600_000);
  spend.run("2026-12-07", NOW - 40 * MIN);

  log.length = 0;
  const inputs = await readHealthInputs(db, NOW);
  assert.deepEqual(inputs, {
    heartbeat: { at: NOW - 2 * MIN, sent: 1, sheetOk: true, pendingStale: false, waTokenError: false },
    deadMetaEvents: 0,
    spendFetchedAt: NOW - 40 * MIN,
  });
  assert.equal(healthVerdict(inputs, NOW).ok, true);
  assert.equal(log.length, 3);
  for (const q of log) assert.match(q, /^SELECT /, "reads only");

  event.run("schedule_test_dead", "dead", NOW - 3 * 3_600_000);
  const after = await readHealthInputs(db, NOW);
  assert.equal(after?.deadMetaEvents, 1);
  assert.deepEqual(failing(healthVerdict(after, NOW)), ["meta"]);
});

test("readHealthInputs: an event that keeps failing shows after its fifth try, not when the retry job gives up days later", async () => {
  const { db, sql } = fakeD1();
  const event = sql.prepare(
    "INSERT INTO meta_events (event_id, event_name, status, attempts, payload_json, test_code, created_at) VALUES (?1, 'Schedule', 'failed', ?2, '{}', ?3, ?4)",
  );
  assert.equal(STUCK_EVENT_ATTEMPTS, MIN_ATTEMPTS, "the ledger's own number");
  event.run("schedule_test_waiting", STUCK_EVENT_ATTEMPTS - 1, null, NOW - 2 * 3_600_000);
  event.run("schedule_test_code", 30, "TEST00000", NOW - 5 * 3_600_000);
  assert.equal((await readHealthInputs(db, NOW))?.deadMetaEvents, 0, "still inside its first tries, or a test event");
  event.run("schedule_test_stuck", STUCK_EVENT_ATTEMPTS, null, NOW - 5 * 3_600_000);
  event.run("schedule_test_stuck_days", 14, null, NOW - 5 * 24 * 3_600_000);
  const after = await readHealthInputs(db, NOW);
  assert.equal(after?.deadMetaEvents, 2, "whatever its age");
  assert.equal(healthVerdict(after, NOW).checks.meta, "fail");
});

test("readHealthInputs: an event given up after days of tries stays on the alarm for about a day more", async () => {
  const { db, sql } = fakeD1();
  const H = 3_600_000;
  const event = sql.prepare(
    "INSERT INTO meta_events (event_id, event_name, status, attempts, payload_json, created_at) VALUES (?1, ?2, 'dead', ?3, '{}', ?4)",
  );
  const count = async () => (await readHealthInputs(db, NOW))?.deadMetaEvents;
  event.run("program_test_old", "Purchase", 17, NOW - 8 * 24 * H);
  event.run("schedule_test_old", "Schedule", 9, NOW - 4 * 24 * H);
  event.run("program_test_short", "Purchase", 5, NOW - 2 * 24 * H);
  assert.equal(await count(), 0, "each was given up more than a day ago");
  event.run("program_test_new", "Purchase", 17, NOW - 6 * 24 * H);
  assert.equal(await count(), 1, "tried for 6 days");
  event.run("schedule_test_new", "Schedule", 9, NOW - 50 * H);
  event.run("lead_test_new", "Lead", 9, NOW - 50 * H);
  assert.equal(await count(), 3, "tried for under 48 hours");
});

test("readHealthInputs: a quiet ad account still counts as fetched, a failed refresh does not", async () => {
  const { db, sql } = fakeD1();
  // The last stored day is old: no ad has run for weeks.
  sql.prepare("INSERT INTO ad_spend_daily (date, spend, fetched_at) VALUES ('2026-10-01', 0, ?1)").run(NOW - 900 * 3_600_000);
  const refresh = sql.prepare(
    `INSERT INTO ads_snapshot (kind, payload_json, source, error, fetched_at) VALUES ('refresh', '{}', 'meta', ?1, ?2)
     ON CONFLICT(kind) DO UPDATE SET error = ?1, fetched_at = ?2`,
  );

  refresh.run(null, NOW - 40 * MIN);
  const clean = await readHealthInputs(db, NOW);
  assert.equal(clean?.spendFetchedAt, NOW - 40 * MIN, "a clean refresh with no days is a good fetch");
  assert.equal(healthVerdict({ ...clean!, heartbeat: null }, NOW).checks.spend, "ok");

  refresh.run("fetch failed", NOW - 10 * MIN);
  const failed = await readHealthInputs(db, NOW);
  assert.equal(failed?.spendFetchedAt, NOW - 900 * 3_600_000, "a refresh that failed does not count");
  assert.equal(healthVerdict({ ...failed!, heartbeat: null }, NOW).checks.spend, "fail");
});

test("readHealthInputs: no D1, or a D1 that fails or hangs, is null and every check fails", async () => {
  assert.equal(await readHealthInputs(null, NOW), null);
  assert.equal(await readHealthInputs(fakeD1("throw").db, NOW), null);
  assert.equal(await readHealthInputs(fakeD1("hang").db, NOW, 20), null);
  assert.equal(healthVerdict(await readHealthInputs(null, NOW), NOW).ok, false);
});

test("GET /api/health is public, uncached, D1-only, and answers nothing but the verdict", () => {
  const route = code("app/api/health/route.ts");
  assert.match(route, /export const dynamic = "force-dynamic";/);
  assert.match(route, /"Cache-Control": "no-store"/);
  assert.match(route, /status: healthStatus\(verdict\),/);
  assert.doesNotMatch(route, /verdict\.ok/, "the status is not the all-six flag");
  assert.match(route, /const verdict = healthVerdict\(await readHealthInputs\(await getLedgerDb\(\), now\), now\);/);
  assert.match(route, /return NextResponse\.json\(verdict, \{/, "the body is the verdict itself, with nothing added");
  assert.equal([...route.matchAll(/NextResponse\.json\(/g)].length, 1, "one answer, one shape");
  assert.doesNotMatch(route, /process\.env|fetch\(|googleapis|spreadsheets|whatsapp|cal-bookings|checkAdminKey|console\./i);
  assert.deepEqual(
    [...route.matchAll(/from "([^"]+)"/g)].map((m) => m[1]).sort(),
    ["@/lib/ledger", "@/lib/poll-health", "next/server"],
    "it imports the D1 binding and the verdict, nothing else",
  );
  // And the library it reads through makes no outside call of its own.
  const lib = code("lib/poll-health.ts");
  assert.doesNotMatch(lib, /fetch\(|process\.env/);
  assert.deepEqual([...lib.matchAll(/^import (type )?/gm)].map((m) => m[1]), ["type "], "type-only imports");
});

// ── The cron lists ──────────────────────────────────────────────────────────

test("wrangler.jsonc and CRON_ROUTES name the same four triggers, and the poll is the five-minute one", () => {
  const wrangler = src("wrangler.jsonc").match(/"crons":\s*\[([^\]]*)\]/);
  assert.ok(wrangler, "triggers.crons is declared");
  const crons = JSON.parse(`[${wrangler![1]}]`) as string[];

  const worker = src("custom-worker.js");
  const start = worker.indexOf("const CRON_ROUTES = {");
  const block = worker.slice(start, worker.indexOf("\n};", start)).replace(/^\s*\/\/.*$/gm, "");
  const routes = new Map([...block.matchAll(/^\s*"([^"]+)":\s*(.+?),?\s*(?:\/\/.*)?$/gm)].map((m) => [m[1], m[2]]));

  assert.equal(crons.length, 4, "four triggers: the account allows five and another worker uses one");
  assert.equal(new Set(crons).size, crons.length, "no trigger listed twice");
  assert.deepEqual([...routes.keys()].sort(), [...crons].sort(), "the two lists are the same set");
  assert.match(routes.get("*/5 * * * *") ?? "", /^"\/api\/cron\/payment-reminder"/);
  const pollTriggers = [...routes.entries()].filter(([, route]) => route.includes("/api/cron/payment-reminder"));
  assert.equal(pollTriggers.length, 1, "the poll has one trigger: the daily run was swapped, not kept beside it");
});

// ── The Today screen ────────────────────────────────────────────────────────

test("Today: stale past 20 minutes or when no run has ever reported", () => {
  assert.deepEqual(pollStatus(NOW - 19 * MIN, NOW), { lastRunAt: new Date(NOW - 19 * MIN).toISOString(), stale: false });
  assert.deepEqual(pollStatus(NOW - 21 * MIN, NOW), { lastRunAt: new Date(NOW - 21 * MIN).toISOString(), stale: true });
  assert.deepEqual(pollStatus(null, NOW), { lastRunAt: null, stale: true });
});

test("Today: the red line uses the approved words, with the time in India", () => {
  // 08:39 UTC is 14:09 in India.
  assert.equal(
    pollBannerText(pollStatus(NOW - 21 * MIN, NOW)),
    "Timed messages have not run since 14:09. Reminders are not going out. Check cron in Cloudflare.",
  );
  // Just after midnight in India reads 00:xx, never 24:xx.
  const midnight = Date.parse("2026-12-08T18:35:00.000Z"); // 00:05 IST
  assert.match(pollBannerText({ lastRunAt: new Date(midnight).toISOString(), stale: true }), /since 00:05\./);
  assert.equal(pollBannerText(pollStatus(null, NOW)), "Timed messages have never reported a run on this system.");
  assert.equal(pollBannerText(pollStatus(NOW - 3 * MIN, NOW)), "", "running: no line");
  assert.equal(pollBannerText(null), "", "unknown (the read failed): no line");
  assert.equal(pollBannerText(undefined), "", "an older feed without the field: no line");
});

test("Today: the feed carries poll { lastRunAt, stale } and the screen shows the line from it", () => {
  const feed = code("app/api/admin/today/route.ts");
  assert.match(feed, /const beat = await readPollHeartbeat\(await getLedgerDb\(\)\);/);
  assert.match(feed, /const poll = beat === undefined \? null : pollStatus\(beat\?\.at \?\? null, Date\.now\(\)\);/);
  assert.match(feed, /\n\s+poll,\n/, "poll is in the reply");
  const screen = code("app/admin/Today.tsx");
  assert.match(screen, /const pollBanner = pollBannerText\(d\?\.poll\);/);
  assert.match(screen, /\{pollBanner && \(\s*<div role="alert"[^>]*>\{pollBanner\}<\/div>/);
});
