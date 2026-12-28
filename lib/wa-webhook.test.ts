/**
 * /api/whatsapp-webhook, item by item, against fakes: statuses all kept, one
 * failed Sheets append losing nothing else, STOP recorded without a reply,
 * her report stored, saved and answered with NOTHING sent to Meta (the
 * ReportReceived event was switched off in WA-06 and removed in TRK-06: no
 * sender is left in the webhook, its route or the capi-test tool), and her
 * name and words never in a log line.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  processWebhook,
  failureLine,
  type WaWebhook,
  type WebhookDeps,
  type AppendInput,
} from "./wa-webhook.ts";
import * as waWebhook from "./wa-webhook.ts";
import { istDayKey } from "./ist-day.ts";
import type { StatusInput } from "./wa-status.ts";

const NAME = "Meera Testname";
const WORDS = "my tsh is 6.2 and I feel tired";

function fake(o: { failAppendFor?: string[]; throwStatuses?: boolean } = {}) {
  const calls = {
    appended: [] as AppendInput[],
    statuses: [] as StatusInput[][],
    optOuts: [] as string[],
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
  assert.deepEqual(f.calls.saved, ["wamid.1"], "the failed one's Drive save still runs");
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

test("her report is saved to Drive from a trusted and an untrusted request alike; audio is not a report", async () => {
  const image = { type: "image", text: undefined, image: { id: "MEDIA2", mime_type: "image/jpeg" } };
  for (const trusted of [false, true]) {
    const f = fake();
    await processWebhook(body({ messages: [msg("wamid.IMG", image)] }), f.deps, { trusted });
    assert.equal(f.calls.after.length, 1, "one deferred job: the Drive save");
    await f.runAfter();
    assert.deepEqual(f.calls.saved, ["wamid.IMG"], `trusted=${trusted}`);
  }
  // Audio is not a report.
  const audio = fake();
  await processWebhook(body({ messages: [msg("wamid.AUD", { type: "audio", text: undefined, audio: { id: "M3" } })] }), audio.deps, { trusted: true });
  assert.equal(audio.calls.after.length, 0);
});

// ── Her report: stored, saved, answered, and never sent to Meta (TRK-06) ─────
//
// The ReportReceived sender is gone, so there is nothing left to switch. These
// tests hold the WhatsApp side exactly where it was (the message in her
// thread, the Drive save, the reply) and prove no Meta sender is reachable:
// reportHarness plants one under the old dependency name, and it throws if
// anything ever calls it.

const REPORT_IMAGE = { type: "image", text: undefined, image: { id: "MEDIA9", mime_type: "image/jpeg" } };
const REPORT_PDF = { type: "document", text: undefined, document: { id: "MEDIA8", mime_type: "application/pdf", filename: "report.pdf" } };

function reportHarness() {
  const f = fake();
  const thanked: string[] = [];
  let metaCalls = 0;
  // The dependency the webhook used to call. WebhookDeps no longer has it; it
  // is planted anyway, the way an old route binding would pass it.
  (f.deps as unknown as Record<string, unknown>).sendReportReceived = async () => {
    metaCalls++;
    throw new Error("a Meta sender was called for her report");
  };
  f.deps.afterReportSaved = async (saved) => {
    thanked.push(`${saved.messageId}:${saved.kind}`);
  };
  return { ...f, thanked, metaCalls: () => metaCalls };
}

test("a trusted inbound document stores the message and schedules the report save, and calls no Meta sender", async () => {
  const h = reportHarness();
  const r = await processWebhook(body({ messages: [msg("wamid.PDF", REPORT_PDF)] }), h.deps, { trusted: true });
  assert.deepEqual(
    h.calls.appended.map((m) => [m.messageId, m.direction, m.mediaId, m.mediaType, m.mediaMime, m.mediaName]),
    [["wamid.PDF", "in", "MEDIA8", "document", "application/pdf", "report.pdf"]],
    "the message is in her thread, with its file",
  );
  assert.equal(r.stored, 1);
  assert.equal(h.calls.after.length, 1, "exactly one deferred job, the Drive save: there is no Meta job");
  await h.runAfter();
  assert.deepEqual(h.calls.saved, ["wamid.PDF"], "the report is saved to Drive");
  assert.equal(h.metaCalls(), 0, "the planted Meta sender was never called");
  assert.ok(!h.calls.logs.some((l) => /ReportReceived|Meta/.test(l)), "no log line claims an event, or a failure of one");
  assert.ok(!("reportEvents" in r), "the result no longer counts Meta events");
});

test("the reply to her is still sent: a saved photo or PDF reaches afterReportSaved once each, in the save's own after()", async () => {
  const h = reportHarness();
  const r = await processWebhook(body({ messages: [msg("wamid.IMG", REPORT_IMAGE), msg("wamid.PDF", REPORT_PDF)] }), h.deps, { trusted: true });
  assert.deepEqual(h.thanked, [], "nothing before the response");
  assert.equal(h.calls.after.length, 2, "one deferred job per report");
  await h.runAfter();
  assert.deepEqual(h.calls.saved, ["wamid.IMG", "wamid.PDF"], "both are saved to Drive");
  assert.deepEqual(h.thanked, ["wamid.IMG:image", "wamid.PDF:document"], "and each gets its reply");
  assert.deepEqual(
    h.calls.appended.map((m) => [m.messageId, m.direction, m.mediaId, m.mediaType]),
    [["wamid.IMG", "in", "MEDIA9", "image"], ["wamid.PDF", "in", "MEDIA8", "document"]],
    "both are in her thread",
  );
  assert.equal(r.stored, 2);
  assert.equal(h.metaCalls(), 0);
});

test("her caption and the file name reach afterReportSaved, and never a log line", async () => {
  const h = reportHarness();
  const seen: unknown[] = [];
  h.deps.afterReportSaved = async (saved) => {
    seen.push([saved.messageId, saved.caption, saved.filename]);
  };
  const photo = { ...REPORT_IMAGE, image: { ...REPORT_IMAGE.image, caption: "payment ho gaya" } };
  const pdf = { ...REPORT_PDF, document: { ...REPORT_PDF.document, caption: "my thyroid values", filename: "TSH_Meera.pdf" } };
  await processWebhook(body({ messages: [msg("wamid.P", photo), msg("wamid.D", pdf), msg("wamid.B", REPORT_IMAGE)] }), h.deps, { trusted: true });
  await h.runAfter();
  assert.deepEqual(seen, [
    ["wamid.P", "payment ho gaya", ""],
    ["wamid.D", "my thyroid values", "TSH_Meera.pdf"],
    ["wamid.B", "", ""],
  ]);
  assert.doesNotMatch(h.calls.logs.join("\n"), /payment ho gaya|thyroid values|TSH_Meera/);
});

test("an untrusted request's report is stored and saved too, and still nothing can reach Meta", async () => {
  const h = reportHarness();
  await processWebhook(body({ messages: [msg("wamid.IMG", REPORT_IMAGE)] }), h.deps, { trusted: false });
  await h.runAfter();
  assert.deepEqual(h.calls.appended.map((m) => m.messageId), ["wamid.IMG"]);
  assert.deepEqual(h.calls.saved, ["wamid.IMG"]);
  assert.equal(h.metaCalls(), 0);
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

test("the IST day key rolls over at midnight in India, not at 05:30", () => {
  assert.equal(istDayKey(Date.parse("2026-11-30T18:29:59Z")), "20261130");
  assert.equal(istDayKey(Date.parse("2026-11-30T18:30:00Z")), "20261201");
});

// ── No ReportReceived sender is left anywhere (TRK-06) ───────────────────────

const LIB = readFileSync(join(import.meta.dirname, "wa-webhook.ts"), "utf8");

/** Code only: comments may still name the event to say it is gone. */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("lib/wa-webhook exports no ReportReceived builder, id or switch, and imports no Meta sender", () => {
  for (const gone of ["reportReceivedSend", "reportReceivedEventId", "REPORT_RECEIVED_TO_META", "REPORT_RECEIVED_ACTION_SOURCE"]) {
    assert.equal(gone in waWebhook, false, `${gone} is gone`);
  }
  assert.doesNotMatch(LIB, /server-tracking/, "nothing from the Meta sender module");
  assert.doesNotMatch(LIB, /sendCAPIEvent|buildUserData|createHash/);
  assert.doesNotMatch(code(LIB), /ReportReceived|sendReportReceived|reportEvents|reportReceivedToMeta/);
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
  assert.match(ROUTE, /requireLead: true/);
  // The 200 contract for everything that passes the gate.
  assert.match(ROUTE, /return NextResponse\.json\(\{ ok: true \}\);\n\}\s*$/);
});

test("the route binds no Meta sender: no sendCAPIEvent, no ReportReceived, no server-tracking import", () => {
  assert.doesNotMatch(ROUTE, /sendCAPIEvent|server-tracking|reportReceivedSend|sendReportReceived|reportReceivedToMeta/);
  assert.doesNotMatch(code(ROUTE), /ReportReceived|messagingChannel|business_messaging/);
  // The WhatsApp side is still bound: the Drive save and the reply to her.
  assert.match(ROUTE, /saveReport/);
  assert.match(ROUTE, /afterReportSaved/);
});

test("the route logs no name and no message text, and no longer mints a phone-number event id", () => {
  assert.doesNotMatch(ROUTE, /phone\.slice\(-10\)/);
  assert.doesNotMatch(ROUTE, /text\.slice\(0, 80\)/);
  assert.doesNotMatch(ROUTE, /name \|\| "unknown"/);
});
