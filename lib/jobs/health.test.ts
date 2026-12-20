import { test } from "node:test";
import { stopListOf } from "./types.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runHealthJobs, isHealthSlot, POLL_SLOT_MS, type HealthJobDeps } from "./health.ts";
import type { JobCtx } from "./types.ts";
import { readHealthHeartbeats } from "../health-alerts.ts";
import { POLL_HEARTBEAT_KEY } from "../poll-health.ts";
import { sqliteD1 } from "../sqlite-d1.testkit.ts";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", "..", p), "utf8");

// 12-Dec-2026 10:00 IST: the first slot of a half hour.
const SLOT = Date.parse("2026-12-12T04:30:00Z");
const HOUR = 3_600_000;

function setup() {
  const d = sqliteD1({ schema: [read("migrations/0001_init.sql"), read("migrations/0002_ads_cache.sql"), read("migrations/0004_settings.sql")] });
  d.sql.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(
    POLL_HEARTBEAT_KEY, JSON.stringify({ sent: 0, sheetOk: true, pendingStale: false, waTokenError: false }), SLOT - 60_000,
  );
  let sendsTaken = 0;
  const ctx = (o: Partial<JobCtx> = {}): JobCtx => ({
    now: SLOT,
    dryRun: false,
    takeSend: () => {
      sendsTaken++;
      return true;
    },
    db: async () => d.db,
    sheet: { header: [], rows: [] },
    optedOut: stopListOf(),
    messagesOff: new Set(),
    ...o,
  });
  const deps: HealthJobDeps = {
    // Ads refreshed this morning; nothing spent yesterday.
    readAds: async () => ({ daily: [], asOf: null, lastRefresh: { at: new Date(SLOT - HOUR).toISOString(), error: "" } }),
    fathomHealth: async () => ({ healthy: true, reason: "ok" }),
  };
  return { d, ctx, deps, sends: () => sendsTaken };
}

test("one slot in six: the half-hour slot runs, the others skip without a read", async () => {
  assert.equal(isHealthSlot(SLOT), true);
  assert.equal(isHealthSlot(SLOT + 59_000), true, "a poll a few seconds late is the same slot");
  assert.equal(isHealthSlot(SLOT + POLL_SLOT_MS), false);
  assert.equal(isHealthSlot(SLOT + 6 * POLL_SLOT_MS), true);

  const s = setup();
  const r = await runHealthJobs(s.ctx({ now: SLOT + POLL_SLOT_MS }), s.deps);
  assert.deepEqual(r.skipped, { not_this_slot: 1 });
  assert.equal(s.d.reads(), 0);
});

test("live run: the dot's changes are stored once, nothing is sent", async () => {
  const s = setup();
  const r = await runHealthJobs(s.ctx(), s.deps);
  assert.equal(r.error, undefined);
  assert.equal(r.sent, 0);
  assert.equal(s.sends(), 0, "the send budget is never touched");
  assert.match(r.items[0].action, /dot red/);
  assert.match(r.items[0].detail ?? "", /Ads spent ₹0 yesterday/);
  const stored = await readHealthHeartbeats(s.d.db);
  assert.deepEqual(
    Object.fromEntries([...stored].map(([k, v]) => [k, v.state])),
    { ads: "alert", whatsapp: "unknown", fathom: "ok", meta: "ok" },
  );
  assert.ok([...stored.values()].every((v) => v.since === SLOT));

  // Half an hour later, same states: nothing new is written.
  const writesBefore = s.d.writes();
  const again = await runHealthJobs(s.ctx({ now: SLOT + 6 * POLL_SLOT_MS }), s.deps);
  assert.equal(again.items.length, 1, "only the dot line, no change lines");
  assert.equal(s.d.writes(), writesBefore);
  assert.equal((await readHealthHeartbeats(s.d.db)).get("ads")?.since, SLOT, "since stays when the state stays");
});

test("dry run: any slot, lists what would change, writes nothing", async () => {
  const s = setup();
  const r = await runHealthJobs(s.ctx({ dryRun: true, now: SLOT + POLL_SLOT_MS }), s.deps);
  assert.ok(r.items.some((i) => i.action === "ads is now alert"));
  assert.equal(s.d.writes(), 0);
  assert.equal((await readHealthHeartbeats(s.d.db)).size, 0);
});

test("a reader that throws is caught: the job reports, never throws", async () => {
  const s = setup();
  const r = await runHealthJobs(s.ctx({ db: async () => { throw new Error("no binding"); } }), s.deps);
  assert.equal(r.error, "no binding");
  assert.equal(r.sent, 0);
});

test("the job holds no sender", () => {
  const src = read("lib/jobs/health.ts").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(src, /server-tracking|sendCAPIEvent|whatsapp\.ts|sendWhatsApp|takeSend/);
});
