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
});

test("every job runs once, in order, and one that throws does not stop the rest", async () => {
  const results = await runAllJobs(ctx());
  assert.deepEqual(results.map((r) => r.job), JOBS.map(([j]) => j));
  for (const r of results) assert.equal(r.sent, 0, `${r.job} sent nothing in a dry run`);
});

test("a phone is never printed whole", () => {
  assert.equal(maskPhone("+91 99999 00001"), "…0001");
  assert.equal(maskPhone(""), "…");
});

test("the poll runs the jobs: live only with AUTOMATION_JOBS on, every dry run, and before the owner's alert", async () => {
  const { readFileSync } = await import("node:fs");
  const route = readFileSync(new URL("../../app/api/cron/payment-reminder/route.ts", import.meta.url), "utf8");
  assert.match(route, /import \{ runAllJobs, type JobResult \} from "@\/lib\/jobs";/);
  assert.match(route, /if \(!dryRun && process\.env\.AUTOMATION_JOBS !== "on"\) return null;/);
  assert.match(route, /optedOut: \(phones\) => optedOutSet\(\[\.\.\.phones\]\)/, "each job reads the STOP list for its own numbers");
  assert.match(route, /jobs: await runJobs\(\(\) => false\),/, "a dry run plans them with no budget");
  const live = route.indexOf("const jobs = await runJobs(takeSend);");
  assert.ok(live > 0, "the live run uses the run's own budget");
  assert.ok(live < route.indexOf("const ownerAlerts = await runJoinAlerts(startedCalls, { takeSend });"), "jobs before the owner's alert");
  assert.equal(route.match(/await runJobs\(/g)?.length, 3, "dry run, nothing-else-to-send, and the end of a live run");
});
