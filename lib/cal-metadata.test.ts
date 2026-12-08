import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { calMetadataConfig, calMetadataKey } from "./cal-metadata.ts";

test("keys are bracketed, which is the only form Cal.com forwards", () => {
  assert.equal(calMetadataKey("fbc"), "metadata[fbc]");
  assert.deepEqual(calMetadataConfig({ fbc: "fb.1.123.abc" }), {
    "metadata[fbc]": "fb.1.123.abc",
  });
});

test("NEVER produces a nested metadata object — the bug this module exists to stop", () => {
  const config = calMetadataConfig({
    fbc: "fb.1.123.abc",
    fbp: "fb.1.123.999",
    visitor_id: "v_1",
  });
  // A nested object would be String()-ed into "[object Object]" by Cal.com's
  // query-string serialiser and arrive at the webhook as {"a":"[object Object]"}.
  assert.equal(config.metadata, undefined);
  for (const value of Object.values(config)) {
    assert.equal(typeof value, "string");
    assert.ok(!value.includes("[object Object]"));
  }
  assert.deepEqual(Object.keys(config).sort(), [
    "metadata[fbc]",
    "metadata[fbp]",
    "metadata[visitor_id]",
  ]);
});

test("empty, null and undefined are dropped, not sent blank", () => {
  // Cal.com stores metadata verbatim, so a blank value arrives as a real key
  // holding nothing and the webhook cannot distinguish it from a real signal.
  assert.deepEqual(
    calMetadataConfig({ fbc: "", fbp: null, visitor_id: undefined, leadId: "l_1" }),
    { "metadata[leadId]": "l_1" },
  );
});

test("no signals at all yields an empty object, safe to spread", () => {
  assert.deepEqual(calMetadataConfig({}), {});
  assert.deepEqual(calMetadataConfig({ fbc: "", fbp: "" }), {});
});

test("numbers are stringified, and zero is kept", () => {
  // Zero is a real value, not an absence.
  assert.deepEqual(calMetadataConfig({ count: 0 }), { "metadata[count]": "0" });
  assert.deepEqual(calMetadataConfig({ count: 43 }), { "metadata[count]": "43" });
});

test("the full live payload flattens exactly as the webhook reads it", () => {
  // cal-webhook.ts calls metaValue(metadata, 'fbc') etc, which reads
  // payload.metadata.fbc — precisely what these bracketed keys produce.
  const config = calMetadataConfig({
    leadId: "dq_1789846314584_g00lnl",
    orderId: "order_1",
    fbc: "fb.1.1789846314584.TESTCLICK20260919",
    fbp: "fb.1.1789846314584.1234567890",
    visitor_id: "v_1789846314584_abcd1234",
  });
  assert.deepEqual(config, {
    "metadata[leadId]": "dq_1789846314584_g00lnl",
    "metadata[orderId]": "order_1",
    "metadata[fbc]": "fb.1.1789846314584.TESTCLICK20260919",
    "metadata[fbp]": "fb.1.1789846314584.1234567890",
    "metadata[visitor_id]": "v_1789846314584_abcd1234",
  });
});

// ── What the booking page hands Cal.com (WA-06) ──────────────────────────────

/** The source text inside every `calMetadataConfig({ ... })` call in a file. */
function metadataCalls(source: string): string[] {
  return [...source.matchAll(/calMetadataConfig\(\{([\s\S]*?)\}\)/g)].map((m) => m[1]);
}

/** The keys written in one such call, in order (`leadId,` and `fbc: x,` alike). */
function metadataKeys(call: string): string[] {
  return [...call.matchAll(/^\s*([A-Za-z_]+)\s*[:,]/gm)].map((m) => m[1]);
}

test("the booking page hands Cal.com the lead id, the order id and her three ad signals, and no score", () => {
  const page = readFileSync(join(import.meta.dirname, "..", "app/session-booked/page.tsx"), "utf8");
  const calls = metadataCalls(page);
  assert.equal(calls.length, 1, "one Cal.com embed, one metadata call");
  assert.doesNotMatch(calls[0], /qscore,/, "no quiz score in the booking metadata");
  assert.doesNotMatch(calls[0], /score/i, "under any name");
  // Every other key is as it was, in the order it was written. The Schedule
  // id (schedule_<uid>) is Cal.com's own booking uid and is not one of these.
  assert.deepEqual(metadataKeys(calls[0]), ["leadId", "orderId", "fbc", "fbp", "visitor_id"]);
  // Nothing on the page still carries a score towards the embed.
  assert.doesNotMatch(page, /qscore/i);
  assert.doesNotMatch(page, /\/api\/lead-status/, "the page no longer asks for her score");
});

test("the metadata call reader sees a score if one ever comes back", () => {
  const bad = "...calMetadataConfig({\n  leadId,\n  qscore,\n  fbc: adSignals.fbc,\n}),";
  assert.equal(metadataCalls(bad).length, 1);
  assert.match(metadataCalls(bad)[0], /qscore,/);
  assert.deepEqual(metadataKeys(metadataCalls(bad)[0]), ["leadId", "qscore", "fbc"]);
  assert.deepEqual(metadataCalls("no call here"), []);
});
