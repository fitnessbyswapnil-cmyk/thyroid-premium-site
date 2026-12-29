import { test } from "node:test";
import assert from "node:assert/strict";
import { JOBS, runAllJobs } from "./index.ts";
import { maskPhone, type JobCtx, stopListOf } from "./types.ts";

const ctx = (): JobCtx => ({
  now: Date.parse("2026-12-12T06:00:00Z"),
  dryRun: true,
  takeSend: () => false,
  db: async () => null,
  sheet: { header: [], rows: [] },
  optedOut: stopListOf(),
  messagesOff: new Set(),
});

test("every job runs once, in order, and one that throws does not stop the rest", async () => {
  const results = await runAllJobs(ctx());
  assert.deepEqual(results.map((r) => r.job), JOBS.map(([j]) => j));
  for (const r of results) assert.equal(r.sent, 0, `${r.job} sent nothing in a dry run`);
});

test("the call fee is looked at before every job that sends to a lead", () => {
  assert.deepEqual(JOBS.slice(0, 2).map(([j]) => j), ["fathom-heartbeat", "call-fee"]);
});

test("with the automatic jobs off, the call fee is still looked after, and nothing else runs", async () => {
  assert.deepEqual((await runAllJobs(ctx(), { all: false })).map((r) => r.job), ["call-fee"]);
  assert.deepEqual((await runAllJobs(ctx(), { all: true })).map((r) => r.job), JOBS.map(([j]) => j));
});

test("a phone is never printed whole", () => {
  assert.equal(maskPhone("+91 99999 00001"), "…0001");
  assert.equal(maskPhone(""), "…");
});

test("the poll runs the jobs: the call fee's always, the others live only with AUTOMATION_JOBS on, all in a dry run, and after the owner's alert and the heartbeat", async () => {
  const { readFileSync } = await import("node:fs");
  const route = readFileSync(new URL("../../app/api/cron/payment-reminder/route.ts", import.meta.url), "utf8");
  assert.match(route, /import \{ runAllJobs, type JobResult \} from "@\/lib\/jobs";/);
  assert.match(route, /\}, \{ all: dryRun \|\| process\.env\.AUTOMATION_JOBS === "on" \}\);/);
  assert.match(route, /optedOut: \(phones\) => optedOutSet\(\[\.\.\.phones\]\)/, "each job reads the STOP list for its own numbers");
  assert.match(route, /calBookings: callGate\?\.activeStarts \?\? null,/, "Cal.com's live bookings from the run's own read, null when it failed");
  assert.match(route, /pollBookings: cal\?\.state\.pollBookings \?\? null,\n\s*hasRoom:/, "and the same bookings as Cal.com sent them, for the call fee");
  assert.equal(route.match(/fetchCalBookingState\(/g)?.length, 1, "no extra Cal.com read for the jobs");
  assert.match(route, /jobs: await runJobs\(\(\) => false\),/, "a dry run plans them with no budget");

  // A run with messages: the alert, the heartbeat, then the jobs, and only when nothing asked the budget.
  const alert = route.indexOf("const ownerAlerts = await runJoinAlerts(startedCalls, { takeSend });");
  const beat = route.indexOf("await beat(sent, ");
  const live = route.indexOf("const jobs = sendsLeft === MAX_SENDS_PER_RUN ? await runJobs(takeSend) : null;");
  assert.ok(alert > 0 && beat > alert && live > beat, "jobs after the owner's alert and the heartbeat");
  assert.ok(route.indexOf("return NextResponse.json", live) > live, "and before the run answers");

  // Nothing for a lead: the same order, and no jobs on a run whose alert went.
  const idleAlert = route.indexOf("const ownerAlerts = await runJoinAlerts(startedCalls);");
  const idleBeat = route.indexOf("await beat(0, false, new Set());");
  const idle = route.indexOf("const jobs = ownerAlerts.sent ? null : await runJobs(() => (jobSends > 0 ? (jobSends--, true) : false));");
  assert.ok(idleAlert > 0 && idleBeat > idleAlert && idle > idleBeat, "idle run: jobs after the alert and the heartbeat");

  assert.equal(route.match(/await runJobs\(/g)?.length, 3, "dry run, nothing-else-to-send, and the end of a live run");
});
