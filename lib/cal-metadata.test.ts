import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CAL_UTM_KEYS, CAL_UTM_MAX_LENGTH, calMetadataConfig, calMetadataKey, calUtmEntries } from "./cal-metadata.ts";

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

test("the booking page hands Cal.com the lead id, the order id, her three ad signals, her five UTM values, her recording answer and the owner-device mark, and no score", () => {
  const page = readFileSync(join(import.meta.dirname, "..", "app/session-booked/page.tsx"), "utf8");
  const calls = metadataCalls(page);
  assert.equal(calls.length, 1, "one Cal.com embed, one metadata call");
  assert.doesNotMatch(calls[0], /qscore,/, "no quiz score in the booking metadata");
  assert.doesNotMatch(calls[0], /score/i, "under any name");
  // Every other key is as it was, in the order it was written. The Schedule
  // id (schedule_<uid>) is Cal.com's own booking uid and is not one of these.
  // Changed on purpose for DATA-02: the five UTM values follow the five keys
  // that were already there, which keep their names and their order.
  // Changed on purpose for CALL-02: her recording answer follows them.
  // The owner-device mark is the last key.
  assert.deepEqual(metadataKeys(calls[0]), [
    "leadId", "orderId", "fbc", "fbp", "visitor_id",
    "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term",
    "recording_ok", "owner_device",
  ]);
  assert.deepEqual(metadataKeys(calls[0]).slice(5, 10), [...CAL_UTM_KEYS]);
  // Read from the UTM cookies through the one helper, and cut to length there,
  // in a try of its own: the three ad signals are read exactly as they were.
  const signals = readFileSync(join(import.meta.dirname, "..", "app/lib/booking-signals.ts"), "utf8");
  assert.match(page, /useState\(readBookingSignals\)/);
  assert.match(signals, /utm = calUtmEntries\(getUtmParams\(\)\);/);
  assert.match(signals, /return \{ fbc: getFbcCookie\(\) \|\| getFbcCached\(\), fbp: getFbp\(\), visitor_id: getVisitorId\(\), utm \};/);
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

// ── Her UTM values on the booking (DATA-02) ──────────────────────────────────

test("the five UTM values are trimmed and cut to 200 characters; anything else is left out", () => {
  const long = "a".repeat(450);
  const out = calUtmEntries({ utm_source: " ig ", utm_content: long, utm_id: "123", other: "x" });
  assert.equal(CAL_UTM_MAX_LENGTH, 200);
  assert.deepEqual(Object.keys(out), [...CAL_UTM_KEYS]);
  assert.equal(out.utm_source, "ig");
  assert.equal(out.utm_content.length, 200);
  assert.equal(out.utm_medium, "");
});

test("a visitor with no UTM adds no metadata key at all", () => {
  assert.deepEqual(calMetadataConfig({ ...calUtmEntries({}) }), {});
  assert.deepEqual(calMetadataConfig({ leadId: "l_1", ...calUtmEntries({ utm_content: "test_ad" }) }), {
    "metadata[leadId]": "l_1",
    "metadata[utm_content]": "test_ad",
  });
});

test("every key is within Cal.com's limits for booking metadata", () => {
  // Cal.com: at most 50 keys, a key of at most 40 characters, a value of at most 500.
  const keys = ["leadId", "orderId", "fbc", "fbp", "visitor_id", ...CAL_UTM_KEYS, "recording_ok", "owner_device"];
  assert.ok(keys.length <= 50);
  for (const k of keys) assert.ok(k.length <= 40, k);
  assert.ok(CAL_UTM_MAX_LENGTH <= 500);
});

// ── The owner's own device on the booking ────────────────────────────────────

/** The config the page's own metadata call builds, with made-up values. */
function pageConfig(marked: boolean): Record<string, string> {
  const page = readFileSync(join(import.meta.dirname, "..", "app/session-booked/page.tsx"), "utf8");
  const build = new Function(
    "calMetadataConfig", "ownerDevice", "leadId", "orderId", "adSignals", "recordingOk",
    `return calMetadataConfig({${metadataCalls(page)[0]}});`,
  );
  const adSignals = { fbc: "fb.1.123.abc", fbp: "fb.1.123.999", visitor_id: "v_1", utm: calUtmEntries({ utm_source: "ig" }) };
  return build(calMetadataConfig, () => marked, "l_1", "order_1", adSignals, "yes");
}

test("a visitor's booking config is key by key what it was, with no owner_device", () => {
  const config = pageConfig(false);
  assert.deepEqual(Object.entries(config), [
    ["metadata[leadId]", "l_1"],
    ["metadata[orderId]", "order_1"],
    ["metadata[fbc]", "fb.1.123.abc"],
    ["metadata[fbp]", "fb.1.123.999"],
    ["metadata[visitor_id]", "v_1"],
    ["metadata[utm_source]", "ig"],
    ["metadata[recording_ok]", "yes"],
  ]);
  assert.ok(!("metadata[owner_device]" in config));
});

test("a marked device adds exactly metadata[owner_device] = \"1\"", () => {
  assert.deepEqual(pageConfig(true), { ...pageConfig(false), "metadata[owner_device]": "1" });
});

test("the page reads the mark from ownerDevice() of app/lib/analytics", () => {
  const page = readFileSync(join(import.meta.dirname, "..", "app/session-booked/page.tsx"), "utf8");
  assert.match(page, /import \{[^}]*\bownerDevice\b[^}]*\} from "\.\.\/lib\/analytics";/);
  assert.match(metadataCalls(page)[0], /owner_device: ownerDevice\(\) \? "1" : "",/);
});
