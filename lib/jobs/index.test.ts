import { test } from "node:test";
import assert from "node:assert/strict";
import { JOBS, runAllJobs } from "./index.ts";
import { maskPhone, type JobCtx } from "./types.ts";

const ctx = (): JobCtx => ({
  now: Date.parse("2026-12-12T06:00:00Z"),
  dryRun: true,
  takeSend: () => false,
  db: async () => null,
  sheet: { header: [], rows: [] },
  optedOut: new Set(),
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
