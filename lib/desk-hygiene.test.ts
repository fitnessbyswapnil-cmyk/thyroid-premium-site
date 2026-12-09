/**
 * Source-text guards for the desk's small clean-ups (WA-09, OPS-04):
 *  - the Cal.com sync talks to v2 only, with the key in a header;
 *  - the templates route stores no template wording and no account id;
 *  - two fixture files carry only made-up phone numbers;
 *  - Analytics prints the hidden-as-test count and list in the agreed words.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const CAL_LIB = "app/api/admin/_lib.ts";
const TEMPLATES = "app/api/admin/templates/route.ts";
const METRICS_ROUTE = "app/api/admin/metrics/route.ts";
const ANALYTICS = "app/admin/AnalyticsDashboard.tsx";

test("the Cal.com sync: v2 only, the key never in a URL, and no word about the old host", () => {
  const src = read(CAL_LIB);
  assert.ok(!src.includes("apiKey="), "the key travels in the Authorization header only");
  assert.ok(!/api\.cal\.com\/v1\b/.test(src), "the v1 API is gone");
  assert.ok(!src.includes("Vercel"), "secrets live on the Cloudflare worker");
  assert.ok(src.includes('"CAL_API_KEY not set (add it on the Cloudflare worker)"'));
  // A failed v2 read says so, twice: once for a refusal, once for a throw.
  assert.equal(src.split('status.error = "Cal.com v2 lookup failed this refresh";').length - 1, 2);
  assert.match(src, /source: "v2" \| "none";/, "v1 is no longer a possible source");
  assert.match(src, /Authorization: `Bearer \$\{apiKey\}`/);
});

test("the templates route keeps no template wording, no price and no account id of its own", () => {
  const src = read(TEMPLATES);
  assert.ok(!src.includes("299"), "the retired offer's price is gone");
  for (const gone of ["BLOCKER_VIDEO_BODY", "BUTTON_TEXT", "BUTTON_URL", "DEFAULT_WABA", "blocker_video", "Vercel"]) {
    assert.ok(!src.includes(gone), `${gone} must not come back`);
  }
  assert.ok(!/["'`]\d{12,}["'`]/.test(src), "no account id is written into the file");
  assert.ok(!/\+91[\s\d]{10,}/.test(src), "no phone number is written into the file");
  // No WABA named and none on the worker: 503 with the agreed hint, on both verbs.
  assert.ok(src.includes('const WABA_HINT = "WHATSAPP_WABA_ID is not set on the worker.";'));
  assert.match(src, /NextResponse\.json\(\{ error: "waba_id_missing", hint: WABA_HINT \}, \{ status: 503 \}\)/);
  assert.equal(src.split("if (!wabaId) return noWaba();").length - 1, 2, "GET and POST both stop without a WABA");
  assert.match(src, /String\(requested \?\? ""\)\.trim\(\) \|\| String\(process\.env\.WHATSAPP_WABA_ID \?\? ""\)\.trim\(\)/);
  // A create brings its own name and its own words.
  assert.match(src, /const name = String\(body\.name \?\? ""\)\.trim\(\);/);
  assert.match(src, /if \(!replay && !bodyText\) \{\s+return NextResponse\.json\(\{ error: "body_missing"/);
});

/**
 * Every Indian mobile written in a file, however it is spelt: 10 digits, with
 * or without 91 / +91 in front, with or without a space or dash in the middle.
 * Longer digit runs (timestamps, lead ids) are not phone numbers and never match.
 */
function phonesIn(src: string): string[] {
  const re = /(?<!\d)(?:\+?91[ -]?)?(\d{5})[ -]?(\d{5})(?!\d)/g;
  return [...src.matchAll(re)].map((m) => m[1] + m[2]);
}

test("the phone finder sees every spelling and ignores other digit runs", () => {
  assert.deepEqual(
    phonesIn('"9000000001" "919000000002.0" "+91 90000 00003" "+919000000004" quiz_1786012345000_ab 2026-08-14 17:30'),
    ["9000000001", "9000000002", "9000000003", "9000000004"],
  );
  assert.deepEqual(phonesIn('phone: "1234512345"'), ["1234512345"], "a number outside the range is found, so the test below can fail");
});

test("lead-sheet and reminder-plan fixtures use only made-up numbers (90000000xx)", () => {
  for (const f of ["lib/lead-sheet.test.ts", "lib/reminder-plan.test.ts"]) {
    const found = phonesIn(read(f));
    assert.ok(found.length > 0, `${f}: expected phone fixtures`);
    const outside = [...new Set(found.filter((p) => !/^90000000\d\d$/.test(p)))];
    assert.deepEqual(outside, [], `${f}: every fixture number must be in the made-up range`);
  }
});

test("the metrics reply carries hiddenAsTest, built by lib/metrics", () => {
  const src = read(METRICS_ROUTE);
  assert.match(src, /const hidden = hiddenAsTestOf\(data\);/);
  assert.match(src, /hiddenAsTest: \{\s+leads: hidden\.leads,/);
  assert.match(src, /bookings: hidden\.bookings \+ sources\.ownerTestBookingsDroppedAtSource,/);
  assert.match(src, /rows: hidden\.rows,/);
});

test("Analytics shows the count and, on a tap, the list, in the agreed words", () => {
  const src = read(ANALYTICS);
  assert.match(src, /const hiddenAsTest = metrics\.data\?\.hiddenAsTest;/, "read from /api/admin/metrics, never worked out here");
  assert.match(src, /<summary[^>]*>Hidden as test: \{total\}<\/summary>/);
  assert.ok(
    src.includes("These rows are left out of every number. If one is a real woman, tell Claude Code which rule caught her."),
    "the list header, word for word",
  );
  // Row number, first name, and the rule's own words from lib/metrics.
  assert.ok(src.includes('{h.row !== null ? `Row ${h.row}` : "Booking"} · {h.firstName || "(no name)"} · {h.why}'));
  // The screen applies no test rule of its own.
  assert.ok(!/isTestIdentity|looksLikeTestData|testRuleOf/.test(src));
});
