/**
 * The four webhook routes, one source test each (WP-B3, WA-07): with no
 * secret on the worker the route answers 503 as the first thing after reading
 * the body, so nothing is sent and nothing is written; a wrong signature is
 * still 401; and a valid delivery reaches the same code as before.
 *
 * The routes import through the "@/" alias and need Sheets, D1 and Meta to
 * run, so the runner cannot load them. The verdicts and statuses themselves
 * are tested as behaviour in webhook-gate.test.ts, wa-signature.test.ts,
 * cal-signature.test.ts, cashfree-signature.test.ts and fathom.test.ts; these
 * tests pin WHERE each route acts on them.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Route source with comments removed: only code counts. */
const code = (p: string) =>
  readFileSync(join(import.meta.dirname, "..", p), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

/**
 * Anything that sends, writes, schedules or even parses. None of it may
 * appear between the start of POST and the end of the refusal.
 */
const ACTS = [
  /sendCAPIEvent/,
  /\bafter\(/,
  /\bsheets\./,
  /applyBookingState/,
  /getLedgerDb/,
  /readBookingHint/,
  /feeForBooking|followFee|sendSchedule/,
  /lookupSheetAnswers/,
  /recordPayment/,
  /processWebhook/,
  /appendMessage/,
  /recordOptOut/,
  /recordStatuses/,
  /saveReport/,
  /sendWhatsApp/,
  /writeCall/,
  /processMeeting/,
  /normaliseMeeting/,
  /fetchBookings/,
  /\bfetch\(/,
  /JSON\.parse/,
];

/** POST from its first line to just past `endMarker` (the last line of the refusal). */
function untilRefusal(src: string, endMarker: string): { post: string; prefix: string; end: number } {
  const start = src.indexOf("export async function POST");
  assert.ok(start >= 0, "POST handler not found");
  const post = src.slice(start);
  const at = post.indexOf(endMarker);
  assert.ok(at >= 0, `refusal not found: ${endMarker}`);
  assert.equal(post.indexOf(endMarker, at + 1), -1, "the refusal appears once");
  const end = at + endMarker.length;
  return { post, prefix: post.slice(0, end), end };
}

function nothingActsBefore(prefix: string, route: string) {
  for (const re of ACTS) assert.doesNotMatch(prefix, re, `${route}: ${re} runs before the refusal`);
}

/** Every marker exists in POST (so the test is not empty-handed) and sits after the refusal. */
function allAfter(post: string, end: number, markers: string[], route: string) {
  for (const m of markers) {
    const at = post.indexOf(m);
    assert.ok(at >= 0, `${route}: expected to find ${m}`);
    assert.ok(at > end, `${route}: ${m} must come after the refusal`);
  }
}

// ── WhatsApp ────────────────────────────────────────────────────────────────

test("whatsapp-webhook: no secret → 503 before anything is parsed, stored, sent or scheduled; a signed delivery goes on", () => {
  const src = code("app/api/whatsapp-webhook/route.ts");
  const refusal =
    `if (gate.reject) {\n` +
    `    if (gate.status === 503) return NextResponse.json({ ok: false, error: "not configured" }, { status: gate.status });\n` +
    `    return NextResponse.json({ ok: false, error: "bad signature" }, { status: 401 });\n` +
    `  }`;
  const { post, prefix, end } = untilRefusal(src.replace(/\n\s*\n/g, "\n"), refusal);
  nothingActsBefore(prefix, "whatsapp-webhook");
  // The verdict comes from the raw body and the secret read in the handler, per request.
  assert.match(prefix, /const raw = await req\.text\(\);/);
  assert.match(prefix, /verifyMetaSignature\(raw, req\.headers\.get\("x-hub-signature-256"\), process\.env\.WHATSAPP_APP_SECRET\)/);
  assert.match(prefix, /signatureGate\(verdict, signatureModeOf\(process\.env\.WHATSAPP_SIGNATURE_MODE\)\)/);
  // What a delivery that passes the gate reaches, unchanged.
  allAfter(post, end, ["JSON.parse(raw)", "processWebhook(", "after(async () => {", "{ trusted: gate.trusted }"], "whatsapp-webhook");
  // ReportReceived is no longer sent from this route (WP-C5).
  assert.doesNotMatch(src, /sendCAPIEvent\("ReportReceived"/);
  // The refusal's log line is the gate's (lib/wa-signature), and it is the exact line.
  assert.ok(readFileSync(join(import.meta.dirname, "wa-signature.ts"), "utf8").includes('log: "[wa-webhook] refused: WHATSAPP_APP_SECRET is not set"'));
  // The GET verify handshake does not go through the signature gate.
  const get = src.slice(src.indexOf("export async function GET"), src.indexOf("export async function POST"));
  assert.doesNotMatch(get, /signatureGate|WHATSAPP_APP_SECRET|status: 503/);
  assert.match(get, /process\.env\.WHATSAPP_VERIFY_TOKEN/);
});

// ── Cal.com ─────────────────────────────────────────────────────────────────

test("cal-webhook: no secret → 503 before Schedule, the sheet and D1; a wrong signature is 401; a signed booking goes on", () => {
  const src = code("app/api/cal-webhook/route.ts");
  const refusal =
    `if (sig === 'unconfigured') {\n` +
    `    console.warn('[cal-webhook] refused: CAL_WEBHOOK_SECRET is not set')\n` +
    `    return NextResponse.json({ error: 'Not configured' }, { status: refusalStatus(sig) })\n` +
    `  }`;
  const { post, prefix, end } = untilRefusal(src.replace(/\n\s*\n/g, "\n"), refusal);
  nothingActsBefore(prefix, "cal-webhook");
  // The secret is read inside the handler, per request, never at module scope.
  assert.match(prefix, /const sig = verifyCalSignature\(rawBody, signature, process\.env\.CAL_WEBHOOK_SECRET\)/);
  assert.doesNotMatch(src.slice(0, src.indexOf("export async function POST")), /process\.env\.CAL_WEBHOOK_SECRET/);
  assert.match(src, /import \{ verifyCalSignature \} from '@\/lib\/cal-signature'/);
  assert.doesNotMatch(src, /function verifyCalSignature/, "the check lives in lib/cal-signature");
  assert.doesNotMatch(src, /Set it in Vercel|skipping signature verification/);
  // A wrong signature is still 401, and still before everything else.
  const mismatch = `if (sig === 'mismatch') {`;
  const reject401 = `return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })`;
  allAfter(post, end, [
    mismatch,
    reject401,
    "JSON.parse(rawBody)",
    "after(() => applyBookingState(trigger, statePayload))",
    "after(() => applyBookingState('BOOKING_CREATED', payload))",
    "after(() => followFee(trigger, statePayload))",
    "await feeForBooking(payload)",
    "await sendSchedule(payload",
    "stampIdealClientOnSheet(found?.rows",
    "await sendOwnerAlert(",
    "after(qualifyBooking)",
  ], "cal-webhook");
  assert.ok(post.indexOf(reject401) < post.indexOf("JSON.parse(rawBody)"), "the 401 is answered before the body is parsed");
  nothingActsBefore(post.slice(0, post.indexOf(reject401)), "cal-webhook (401)");
  // What a valid booking sends is not this package's business: the id stays as it was.
  assert.match(code("lib/fee-schedule.ts"), /const eventId = `schedule_\$\{uid\}`/);
});

// ── Fathom ──────────────────────────────────────────────────────────────────

test("fathom-webhook: no secret → 503, nothing written and no CallHeld; a wrong signature is 401; a signed delivery goes on", () => {
  const src = code("app/api/fathom-webhook/route.ts");
  const refusal =
    `if (sig === "unconfigured") {\n` +
    `    console.warn("[fathom-webhook] refused: FATHOM_WEBHOOK_SECRET is not set");\n` +
    `    return NextResponse.json({ error: "not configured" }, { status: refusalStatus(sig) });\n` +
    `  }`;
  const { post, prefix, end } = untilRefusal(src.replace(/\n\s*\n/g, "\n"), refusal);
  nothingActsBefore(prefix, "fathom-webhook");
  assert.match(prefix, /const sig = verifyFathomSignature\(rawBody, headers\);/);
  assert.match(prefix, /if \(sig === "mismatch"\) \{[^}]*return NextResponse\.json\(\{ error: "invalid signature" \}, \{ status: 401 \}\);/);
  assert.doesNotMatch(src, /accepting UNVERIFIED/);
  // CallHeld goes through the one sender, lib/call-held, which keeps the call_<uid> id (WP-C5).
  allAfter(post, end, ["JSON.parse(rawBody)", "normaliseMeeting(payload)", "after(async () => {", "processMeeting(meeting)", "writeCall(fields)", "sendCallHeld("], "fathom-webhook");
  assert.doesNotMatch(src, /sendCAPIEvent\("CallHeld"/);
});

// ── Cashfree ────────────────────────────────────────────────────────────────

test("cashfree-webhook: no secret → 503 before the sheet and the ledger; a wrong signature is 401; a signed payment goes on", () => {
  const src = code("app/api/cashfree-webhook/route.ts");
  const refusal =
    `if (sig === 'unconfigured') {\n` +
    `      console.error('[cashfree-webhook] refused: CASHFREE_WEBHOOK_SECRET is not set')\n` +
    `      return NextResponse.json({ error: 'Not configured' }, { status: refusalStatus(sig) })\n` +
    `    }`;
  const { post, prefix, end } = untilRefusal(src.replace(/\n\s*\n/g, "\n"), refusal);
  nothingActsBefore(prefix, "cashfree-webhook");
  // Both secrets are read inside the handler, per request, never at module scope.
  assert.match(prefix, /gateway: process\.env\.CASHFREE_WEBHOOK_SECRET,/);
  assert.match(prefix, /link: process\.env\.CASHFREE_LINK_WEBHOOK_SECRET,/);
  assert.doesNotMatch(src.slice(0, src.indexOf("export async function POST")), /process\.env\.CASHFREE_(LINK_)?WEBHOOK_SECRET/);
  // The check lives in lib/cashfree-signature: no local verifier, no plain === on a signature.
  assert.doesNotMatch(src, /function verifyCashfreeSignature/);
  assert.doesNotMatch(src, /=== signature|createHmac|return true/);
  const reject401 = `return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })`;
  allAfter(post, end, [`if (sig === 'mismatch') {`, reject401, "JSON.parse(rawBody)", "normalize(body)", "recordPaymentInSheet({", "await getLedgerDb()", "recordPayment(ledgerDb, ledgerRow)", "after(async () => {"], "cashfree-webhook");
  nothingActsBefore(post.slice(0, post.indexOf(reject401)), "cashfree-webhook (401)");
  // GET is the endpoint check and stays as it was.
  assert.match(src, /export async function GET\(\) \{\s*return NextResponse\.json\(\{ ok: true \}\)\s*\}/);
});

// ── One rule, four callers ──────────────────────────────────────────────────

test("every webhook route takes its refusal status from lib/webhook-gate", () => {
  for (const f of ["cal-webhook", "fathom-webhook", "cashfree-webhook"]) {
    const src = code(`app/api/${f}/route.ts`);
    assert.match(src, /import \{ refusalStatus \} from ['"]@\/lib\/webhook-gate['"]/, f);
    assert.equal(src.match(/status: refusalStatus\(sig\)/g)?.length, 1, f);
    assert.doesNotMatch(src, /status: 503/, `${f}: 503 is refusalStatus's to give`);
  }
  // WhatsApp goes through signatureGate, which asks refusalStatus (lib/wa-signature).
  const gate = readFileSync(join(import.meta.dirname, "wa-signature.ts"), "utf8");
  assert.match(gate, /import \{ refusalStatus, type RefusalStatus \} from "\.\/webhook-gate\.ts";/);
  assert.match(gate, /status: refusalStatus\("unconfigured"\)/);
});
