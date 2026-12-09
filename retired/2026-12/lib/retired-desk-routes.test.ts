/**
 * RETIRED 9-Dec-2026 (OPS-03). Not run: `npm test` only looks in lib/.
 *
 * Source-text tests that pinned a desk route retired in the same commit. Each
 * was moved here unchanged from the file named above it, which still holds the
 * helpers it uses (src, read, code, the route constants). To bring a route
 * back, move its file back to app/ and its test back to that file.
 */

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
