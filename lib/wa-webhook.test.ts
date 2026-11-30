/**
 * /api/whatsapp-webhook, item by item, against fakes: statuses all kept, one
 * failed Sheets append losing nothing else, STOP recorded without a reply,
 * ReportReceived only from a trusted request with a hashed IST-day id, and
 * her name and words never in a log line.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  processWebhook,
  reportReceivedEventId,
  reportReceivedSend,
  failureLine,
  REPORT_RECEIVED_ACTION_SOURCE,
  type WaWebhook,
  type WebhookDeps,
  type AppendInput,
} from "./wa-webhook.ts";
import { istDayKey } from "./ist-day.ts";
import { isLedgerable, isDuplicateSend } from "./ledger.ts";
import type { StatusInput } from "./wa-status.ts";

const NAME = "Meera Testname";
const WORDS = "my tsh is 6.2 and I feel tired";

function fake(o: { failAppendFor?: string[]; throwStatuses?: boolean } = {}) {
  const calls = {
    appended: [] as AppendInput[],
    statuses: [] as StatusInput[][],
    optOuts: [] as string[],
    reports: [] as [string, string][],
    saved: [] as string[],
    after: [] as (() => Promise<void>)[],
    logs: [] as string[],
  };
  const deps: WebhookDeps = {
    appendMessage: async (m) => {
      if (o.failAppendFor?.includes(m.messageId)) throw new Error("Sheets 503");
      calls.appended.push(m);
    },
    recordStatuses: async (items) => {
      if (o.throwStatuses) throw new Error("D1 down");
      calls.statuses.push(items);
      return items.length;
    },
    recordOptOut: async (p) => {
      calls.optOuts.push(p);
      return true;
    },
    sendReportReceived: async (p, kind) => {
      calls.reports.push([p, kind]);
      return { success: true };
    },
    saveReport: async (r) => {
      calls.saved.push(r.messageId);
      return { saved: true, created: true };
    },
    after: (w) => {
      calls.after.push(w);
    },
    log: (l) => calls.logs.push(l),
    error: (l) => calls.logs.push(l),
  };
  const runAfter = async () => {
    for (const w of calls.after.splice(0)) await w();
  };
  return { deps, calls, runAfter };
}

const msg = (id: string, extra: Record<string, unknown> = {}) => ({ from: "919800000001", id, timestamp: "1796032800", type: "text", text: { body: WORDS }, ...extra });
const body = (value: object): WaWebhook => ({ entry: [{ changes: [{ value: value as never }] }] });

test("every status goes to D1 in one call; a failed one is also mirrored into her thread", async () => {
  const f = fake();
  await processWebhook(
    body({
      statuses: [
        { id: "wamid.S", status: "sent", timestamp: "1796032800", recipient_id: "919800000001" },
        { id: "wamid.D", status: "delivered", timestamp: "1796032801", recipient_id: "919800000001" },
        { id: "wamid.R", status: "read", timestamp: "1796032802", recipient_id: "919800000001" },
        { id: "wamid.F", status: "failed", timestamp: "1796032803", recipient_id: "919800000001", errors: [{ code: 131049, title: "Message failed to send" }] },
      ],
    }),
    f.deps,
    { trusted: true },
  );
  assert.equal(f.calls.statuses.length, 1, "one D1 call per webhook");
  assert.deepEqual(f.calls.statuses[0].map((s) => [s.messageId, s.status, s.errorCode]), [
    ["wamid.S", "sent", undefined],
    ["wamid.D", "delivered", undefined],
    ["wamid.R", "read", undefined],
    ["wamid.F", "failed", 131049],
  ]);
  assert.deepEqual(f.calls.appended.map((m) => [m.messageId, m.direction, m.text]), [
    ["wamid.F", "out", "[delivery failed] (#131049) Message failed to send"],
  ]);
});

test("a D1 failure on statuses still mirrors the failure and still stores her messages", async () => {
  const f = fake({ throwStatuses: true });
  await processWebhook(
    body({
      statuses: [{ id: "wamid.F", status: "failed", recipient_id: "919800000001", errors: [{ code: 131026 }] }],
      messages: [msg("wamid.IN")],
    }),
    f.deps,
    { trusted: true },
  );
  assert.deepEqual(f.calls.appended.map((m) => m.messageId), ["wamid.F", "wamid.IN"]);
});

test("one failed append loses nothing else: later messages are stored, and its report work still runs", async () => {
  const f = fake({ failAppendFor: ["wamid.1"] });
  const doc = { type: "document", text: undefined, document: { id: "MEDIA1", mime_type: "application/pdf", filename: "tsh.pdf" } };
  const r = await processWebhook(
    body({ contacts: [{ wa_id: "919800000001", profile: { name: NAME } }], messages: [msg("wamid.1", doc), msg("wamid.2"), msg("wamid.3")] }),
    f.deps,
    { trusted: true },
  );
  assert.deepEqual(f.calls.appended.map((m) => m.messageId), ["wamid.2", "wamid.3"], "messages after the failure are kept");
  assert.deepEqual(r.appendFailed, ["wamid.1"]);
  assert.equal(r.stored, 2);
  await f.runAfter();
  assert.deepEqual(f.calls.reports, [["919800000001", "document"]], "ReportReceived still fires for the failed one");
  assert.deepEqual(f.calls.saved, ["wamid.1"], "and its Drive save still runs");
  assert.ok(f.calls.logs.some((l) => l.includes("could not store inbound id=wamid.1")), "the failure is logged by id");
});

test("logs carry the last four digits and the type, never her name or her words", async () => {
  const f = fake({ failAppendFor: ["wamid.2"] });
  await processWebhook(
    body({ contacts: [{ wa_id: "919800000001", profile: { name: NAME } }], messages: [msg("wamid.1"), msg("wamid.2")] }),
    f.deps,
    { trusted: true },
  );
  const all = f.calls.logs.join("\n");
  assert.ok(all.includes("inbound from ***0001 type=text"));
  assert.ok(!all.includes(NAME), "no name");
  assert.ok(!all.includes("tsh is 6.2"), "no words");
  assert.ok(!all.includes("919800000001"), "no full number");
  // The name still reaches the Messages tab, which is where it belongs.
  assert.equal(f.calls.appended[0].name, NAME);
});

test("STOP is recorded, nothing is sent back, and the message is still in her thread", async () => {
  const f = fake();
  const r = await processWebhook(body({ messages: [msg("wamid.STOP", { text: { body: "STOP" } }), msg("wamid.TALK", { text: { body: "I can't stop eating" } })] }), f.deps, { trusted: true });
  assert.deepEqual(f.calls.optOuts, ["919800000001"]);
  assert.equal(r.optOuts, 1);
  assert.deepEqual(f.calls.appended.map((m) => [m.messageId, m.text]), [["wamid.STOP", "STOP"], ["wamid.TALK", "I can't stop eating"]]);
  assert.equal(f.calls.after.length, 0, "no reply, no Meta event, nothing deferred");
});

test("STOP from an untrusted request (report mode, bad signature) is stored but never recorded as an opt-out", async () => {
  const stop = () => body({ messages: [msg("wamid.STOP", { text: { body: "STOP" } })] });
  const untrusted = fake();
  const r = await processWebhook(stop(), untrusted.deps, { trusted: false });
  assert.deepEqual(untrusted.calls.optOuts, [], "a forged STOP must not silence her booking messages");
  assert.equal(r.optOuts, 0);
  assert.deepEqual(untrusted.calls.appended.map((m) => [m.messageId, m.text]), [["wamid.STOP", "STOP"]], "still in her thread");
  assert.ok(untrusted.calls.logs.some((l) => /opt-out not recorded for \*\*\*0001 id=wamid\.STOP: signature not verified/.test(l)));
  // Trusted (signature valid, or no secret set yet): recorded, as before.
  const trusted = fake();
  const t = await processWebhook(stop(), trusted.deps, { trusted: true });
  assert.deepEqual(trusted.calls.optOuts, ["919800000001"]);
  assert.equal(t.optOuts, 1);
});

test("Meta's 'Stop promotions' button opts her out; a ThyroWell tap labelled Stop does not", async () => {
  const f = fake();
  await processWebhook(
    body({
      messages: [
        msg("wamid.B1", { type: "button", text: undefined, button: { text: "Stop promotions", payload: "Stop promotions" } }),
        msg("wamid.B2", { from: "919800000002", type: "button", text: undefined, button: { text: "Stop", payload: "twd:20261130:n:x" } }),
      ],
    }),
    f.deps,
    { trusted: true },
  );
  assert.deepEqual(f.calls.optOuts, ["919800000001"]);
});

test("ReportReceived only from a trusted request; the Drive save happens either way", async () => {
  const image = { type: "image", text: undefined, image: { id: "MEDIA2", mime_type: "image/jpeg" } };
  const untrusted = fake();
  const r = await processWebhook(body({ messages: [msg("wamid.IMG", image)] }), untrusted.deps, { trusted: false });
  await untrusted.runAfter();
  assert.equal(r.reportEvents, 0);
  assert.deepEqual(untrusted.calls.reports, []);
  assert.deepEqual(untrusted.calls.saved, ["wamid.IMG"]);
  const trusted = fake();
  await processWebhook(body({ messages: [msg("wamid.IMG", image)] }), trusted.deps, { trusted: true });
  await trusted.runAfter();
  assert.deepEqual(trusted.calls.reports, [["919800000001", "image"]]);
  // Audio is not a report.
  const audio = fake();
  await processWebhook(body({ messages: [msg("wamid.AUD", { type: "audio", text: undefined, audio: { id: "M3" } })] }), audio.deps, { trusted: true });
  assert.equal(audio.calls.after.length, 0);
});

test("garbage bodies are survived, not thrown", async () => {
  for (const b of [null, 42, "x", {}, { entry: "no" }, { entry: [{ changes: [{ value: null }] }] }, { entry: [{ changes: [{ value: { messages: [{}] } }] }] }]) {
    const f = fake();
    const r = await processWebhook(b as unknown as WaWebhook, f.deps, { trusted: true });
    assert.equal(r.inbound, 0);
  }
  // Malformed contacts or a non-string payload cost nothing: the message is still stored.
  const f = fake();
  const r = await processWebhook(
    body({ contacts: { not: "an array" }, messages: [msg("wamid.M", { button: { payload: 7, text: "Yes" } })] }),
    f.deps,
    { trusted: true },
  );
  assert.equal(r.stored, 1);
});

test("the ReportReceived id: hashed, IST day, one per woman per Indian day, and ledgerable", () => {
  const phone = "919876543210";
  // 30-Nov 20:00 UTC is 1-Dec 01:30 IST: the old UTC id said the 30th.
  const lateNight = Date.parse("2026-11-30T20:00:00Z");
  const id = reportReceivedEventId(phone, lateNight);
  const expectedHash = createHash("sha256").update("919876543210").digest("hex").slice(0, 16)
    .replace(/[0-9]/g, (d) => "ghijklmnop"[Number(d)]);
  assert.equal(id, `report_${expectedHash}_20261201`);
  assert.match(id, /^report_[a-p]{16}_\d{8}$/, "no digit in the hash part");
  assert.ok(!id.includes("9876543210"), "no phone number in the id");
  assert.equal(isLedgerable(id), true, "so it gets exactly-once and retries");
  assert.equal(isLedgerable(`report_${"9876543210"}_20261201`), false, "the old shape never was");
  // Any format of her number is the same woman.
  assert.equal(reportReceivedEventId("+91 98765 43210", lateNight), id);
  assert.equal(reportReceivedEventId("9876543210", lateNight), id);
  // Same Indian day, same id; next Indian day, a new one.
  assert.equal(reportReceivedEventId(phone, Date.parse("2026-11-30T19:00:00Z")), id);
  assert.notEqual(reportReceivedEventId(phone, Date.parse("2026-11-30T18:00:00Z")), id);
});

test("every woman's ReportReceived id is ledgerable, not 99.4% of them", () => {
  // Plain hex let about 0.6% of hashes hold a run PHONE_IN_TEXT reads as a
  // mobile number; those were sent unledgered (no exactly-once, no retry).
  const day = Date.parse("2026-11-30T10:00:00Z");
  const refused: string[] = [];
  for (let i = 0; i < 20000; i++) {
    const id = reportReceivedEventId(String(9000000000 + i * 4999), day);
    if (!isLedgerable(id)) refused.push(id);
  }
  assert.deepEqual(refused, []);
});

test("the ReportReceived payload says where it happened, with the channel Meta requires", () => {
  const e = reportReceivedSend("919876543210", "document", Date.parse("2026-11-30T10:00:00Z"));
  assert.equal(e.actionSource, REPORT_RECEIVED_ACTION_SOURCE);
  if (REPORT_RECEIVED_ACTION_SOURCE === "business_messaging") assert.equal(e.messagingChannel, "whatsapp");
  else assert.equal(e.messagingChannel, undefined);
  assert.match(String(e.userData.ph), /^[a-f0-9]{64}$/, "phone hashed");
  assert.deepEqual(e.customData, { content_type: "document" });
});

test("the IST day key rolls over at midnight in India, not at 05:30", () => {
  assert.equal(istDayKey(Date.parse("2026-11-30T18:29:59Z")), "20261130");
  assert.equal(istDayKey(Date.parse("2026-11-30T18:30:00Z")), "20261201");
});

test("capi-test's ReportReceived check gets a fresh id every call, so a repeat check is never a ledger duplicate", () => {
  const CAPI = readFileSync(join(import.meta.dirname, "..", "app/api/admin/capi-test/route.ts"), "utf8");
  assert.match(CAPI, /const eventId = `capitest_\$\{now\}_\$\{e\.eventId\}`;/);
  assert.doesNotMatch(CAPI, /`capitest_\$\{e\.eventId\}`/, "the old all-day id");
  assert.match(CAPI, /result\.duplicate \? \{ hint:/, "a duplicate says so");
  // Why: a test id that already landed is suppressed even with a NEW test code.
  assert.equal(isDuplicateSend({ status: "sent", test_code: "TEST111" }, "TEST222"), true);
  // And the timestamped id is still ledgerable (the 13-digit ms run is not a phone number).
  const now = Date.parse("2026-11-30T10:00:00Z");
  assert.equal(isLedgerable(`capitest_${now}_${reportReceivedSend("9000000000", "document", now).eventId}`), true);
});

test("failureLine keeps the code and Meta's words, and says so when there are none", () => {
  assert.equal(failureLine({ errors: [{ code: 131049, title: "x", error_data: { details: "cap" } }] }), "[delivery failed] (#131049) x cap");
  assert.equal(failureLine({}), "[delivery failed] no reason given");
});

// ── The route ────────────────────────────────────────────────────────────────

const ROUTE = readFileSync(join(import.meta.dirname, "..", "app/api/whatsapp-webhook/route.ts"), "utf8");

test("the route signs over the raw body, refuses a bad signature, and hands everything else to processWebhook", () => {
  assert.doesNotMatch(ROUTE, /req\.json\(\)/, "the body must be read raw, once");
  const raw = ROUTE.indexOf("await req.text()");
  const verify = ROUTE.indexOf('verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_SECRET)');
  const reject = ROUTE.indexOf("status: 401");
  const parse = ROUTE.indexOf("JSON.parse(raw)");
  assert.ok(raw > 0 && verify > raw && reject > verify && parse > reject, "read raw → verify → 401 → parse");
  assert.match(ROUTE, /\{ trusted: gate\.trusted \}/);
  assert.match(ROUTE, /\bafter,\n/, "post-response work goes through after()");
  assert.match(ROUTE, /messagingChannel: e\.messagingChannel/);
  assert.match(ROUTE, /requireLead: true/);
  // The 200 contract for everything that passes the gate.
  assert.match(ROUTE, /return NextResponse\.json\(\{ ok: true \}\);\n\}\s*$/);
});

test("the route logs no name and no message text, and no longer mints a phone-number event id", () => {
  assert.doesNotMatch(ROUTE, /phone\.slice\(-10\)/);
  assert.doesNotMatch(ROUTE, /text\.slice\(0, 80\)/);
  assert.doesNotMatch(ROUTE, /name \|\| "unknown"/);
});
