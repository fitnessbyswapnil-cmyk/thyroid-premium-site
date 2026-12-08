/**
 * RETIRED 9-Dec-2026 (OPS-03). Not run: `npm test` only looks in lib/.
 *
 * Source-text tests that pinned a desk route retired in the same commit. Each
 * was moved here unchanged from the file named above it, which still holds the
 * helpers it uses (src, read, code, the route constants). To bring a route
 * back, move its file back to app/ and its test back to that file.
 */

// ── from lib/report-save.test.ts ──

test("GET /api/admin/reports: the save-report guard, word for word, and reads only", () => {
  const guard = /  if \(!checkAdminKey\(req\)\) \{\n[^\n]*\n  \}/.exec(src("app/api/admin/save-report/route.ts"))?.[0];
  assert.ok(guard, "save-report's guard moved: update this test");
  const route = src("app/api/admin/reports/route.ts");
  assert.ok(route.includes(guard), "the same admin-key check as every other /api/admin route");
  assert.match(route, /import \{ checkAdminKey \} from "\.\.\/_lib";/);
  assert.ok(route.indexOf(guard) < route.indexOf("listReports({"), "the check comes before any read");
  assert.match(route, /export async function GET\(/);
  assert.doesNotMatch(route, /export async function (POST|PUT|PATCH|DELETE)/);
  assert.doesNotMatch(route, /\b(INSERT|UPDATE|DELETE FROM)\b/);
});

// ── from lib/desk-hygiene.test.ts ──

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

// ── from lib/wa-webhook.test.ts ──

test("capi-test sends PageView only: no ReportReceived check, and nothing imported from the webhook", () => {
  assert.doesNotMatch(code(CAPI_TEST), /ReportReceived|reportReceivedSend|business_messaging|messagingChannel/);
  assert.doesNotMatch(CAPI_TEST, /wa-webhook/);
  assert.doesNotMatch(code(CAPI_TEST), /searchParams\.get\("event"\)/, "the event parameter is not read");
  const sends = code(CAPI_TEST).match(/sendCAPIEvent\(\s*"([A-Za-z]+)"/g) ?? [];
  assert.deepEqual(sends, ['sendCAPIEvent("PageView"'], "exactly one send, and it is the PageView");
  // Still a Test Events send and nothing else: the code is required and passed on.
  assert.match(CAPI_TEST, /\/\^TEST\\d\{3,\}\$\/\.test\(code\)/);
  assert.match(CAPI_TEST, /testCode: code,/);
});
