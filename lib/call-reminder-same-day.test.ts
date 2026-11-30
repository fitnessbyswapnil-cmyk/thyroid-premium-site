/**
 * call_reminder_24h reads "tomorrow at {{2}}". A slot booked this morning for
 * this evening is inside its 24-hour window, so before this guard she was told
 * her call was tomorrow (AUDIT #28). The 24h stage now skips a slot on the
 * same Indian calendar day; the 1h reminder still goes.
 *
 * The day test is lib/next-action sameIstDay, the one IST same-day helper the
 * dashboard already uses.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sameIstDay } from "./next-action.ts";

const CRON = readFileSync(join(import.meta.dirname, "..", "app/api/cron/payment-reminder/route.ts"), "utf8");

test("which slots the 24h stage skips", () => {
  const at = (iso: string) => Date.parse(iso);
  // 10:00 IST run, slot 18:00 IST the same day: skipped (it is not "tomorrow").
  assert.equal(sameIstDay(at("2026-11-30T12:30:00Z"), at("2026-11-30T04:30:00Z")), true);
  // 22:00 IST run, slot 09:00 IST next morning: kept ("tomorrow" is right).
  assert.equal(sameIstDay(at("2026-12-01T03:30:00Z"), at("2026-11-30T16:30:00Z")), false);
  // 04:00 IST run, slot 11:00 IST: same Indian day although UTC says the 29th for the run.
  assert.equal(sameIstDay(at("2026-11-30T05:30:00Z"), at("2026-11-29T22:30:00Z")), true);
  // 23:30 IST and 00:30 IST are different Indian days, though the same UTC day.
  assert.equal(sameIstDay(at("2026-11-30T18:00:00Z"), at("2026-11-30T19:00:00Z")), false);
  // A slot with no readable time is never "today", so it is never skipped by this guard.
  assert.equal(sameIstDay(Number.NaN, at("2026-11-30T04:30:00Z")), false);
});

test("the cron drops same-day slots from the 24h stage only, before any send or dry-run answer", () => {
  assert.match(CRON, /import \{ sameIstDay \} from "@\/lib\/next-action";/, "one IST same-day helper, not a second copy");
  assert.doesNotMatch(CRON, /sameDayIST/);
  const filter = CRON.indexOf("call24Plan.candidates = call24Plan.candidates.filter((c) => !sameIstDay(c.sessionAt, runAt))");
  assert.ok(filter > 0, "the 24h stage is filtered");
  assert.ok(filter < CRON.indexOf("if (dryRun)"), "a dry run shows it");
  assert.ok(filter < CRON.indexOf("for (const c of call24Plan.candidates)"), "before the 24h sends");
  assert.doesNotMatch(CRON, /call1Plan\.candidates = call1Plan\.candidates\.filter\(\(c\) => !sameIstDay/, "the 1h stage is untouched");
  assert.match(CRON, /call24SameDaySkipped: sameDay24/);
});

test("lib/ist-day keeps only the event-id day key; the same-day question lives in lib/next-action", () => {
  const IST = readFileSync(join(import.meta.dirname, "ist-day.ts"), "utf8");
  assert.doesNotMatch(IST, /export function sameDayIST/);
});
