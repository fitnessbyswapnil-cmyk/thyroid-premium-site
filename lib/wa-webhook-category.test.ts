/**
 * /api/whatsapp-webhook and Meta's template category notice (WA-10), through
 * the real processWebhook and the real recordTemplateMove, against fakes:
 * a trusted notice is exactly one owner alert and one settings write and
 * stores no inbox message; the same notice untrusted is nothing at all; an
 * ordinary message delivery is handled exactly as before.
 *
 * Kept in its own file, beside lib/wa-webhook.test.ts. Nothing here reaches
 * Meta or WhatsApp; every name and number is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { processWebhook, type AppendInput, type WaWebhook, type WebhookDeps } from "./wa-webhook.ts";
import { recordTemplateMove } from "./wa-template-moves.ts";
import { OWNER_ALERT_TEMPLATE } from "./owner-alert.ts";
import { MODE_DEFAULTS, type SendMode } from "./send-modes.ts";
import type { StatusInput } from "./wa-status.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";

const OWNER_TO = "919999900009";
const LEAD = "919999900001";
const NOW = Date.parse("2026-12-09T10:00:00Z");

type Sent = { to: string; template: string; params: string[] };

function rig(o: { mode?: SendMode; withHandler?: boolean } = {}) {
  const d = sqliteD1();
  const calls = {
    appended: [] as AppendInput[],
    statuses: [] as StatusInput[][],
    optOuts: [] as string[],
    saved: [] as string[],
    texts: [] as string[],
    alerts: [] as Sent[],
    after: [] as (() => Promise<void>)[],
    logs: [] as string[],
  };
  const deps: WebhookDeps = {
    appendMessage: async (m) => { calls.appended.push(m); },
    recordStatuses: async (items) => { calls.statuses.push(items); return items.length; },
    recordOptOut: async (p) => { calls.optOuts.push(p); return "already"; },
    sendText: async (_to, text) => { calls.texts.push(text); return { sent: true }; },
    sendReportReceived: async () => ({ success: true }),
    saveReport: async (r) => { calls.saved.push(r.messageId); return { saved: true, created: true }; },
    ...(o.withHandler === false
      ? {}
      : {
          onTemplateCategory: (u) =>
            recordTemplateMove(u, {
              db: async () => d.db,
              ownerPhone: () => OWNER_TO,
              modes: async () => ({ ...MODE_DEFAULTS, owner_alerts: o.mode ?? "on" }),
              send: async (to, template, params) => { calls.alerts.push({ to, template, params }); return { sent: true, messageId: "wamid.alert" }; },
              now: () => NOW,
              log: (l) => calls.logs.push(l),
              error: (l) => calls.logs.push(l),
            }),
        }),
    after: (w) => { calls.after.push(w); },
    log: (l) => calls.logs.push(l),
    error: (l) => calls.logs.push(l),
  };
  const runAfter = async () => {
    for (const w of calls.after.splice(0)) await w();
  };
  const settings = () =>
    (d.sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get()
      ? (d.sql.prepare("SELECT key, value FROM settings WHERE key LIKE 'tplcat:%' ORDER BY key").all() as { key: string; value: string }[]).map((r) => ({ ...r }))
      : []);
  return { deps, calls, runAfter, settings, d };
}

const notice = (name = "call_reminder_1h_v3", to = "MARKETING") =>
  ({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA_TEST",
        changes: [
          {
            field: "template_category_update",
            value: { message_template_id: 1234567890, message_template_name: name, message_template_language: "en", previous_category: "UTILITY", new_category: to },
          },
        ],
      },
    ],
  }) as unknown as WaWebhook;

const message = (): WaWebhook =>
  ({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA_TEST",
        changes: [
          {
            field: "messages",
            value: {
              contacts: [{ profile: { name: "Test Lead" }, wa_id: LEAD }],
              messages: [{ from: LEAD, id: "wamid.in1", timestamp: "1796032800", type: "text", text: { body: "sample words" } }],
              statuses: [{ id: "wamid.s1", status: "delivered", timestamp: "1796032801", recipient_id: LEAD }],
            },
          },
        ],
      },
    ],
  }) as unknown as WaWebhook;

test("SENDS: a template_category_update on a trusted delivery is exactly one owner alert and one settings write, and no inbox message", async () => {
  const r = rig({ mode: "on" });
  const out = await processWebhook(notice(), r.deps, { trusted: true });
  assert.equal(out.templateNotices, 1);
  assert.equal(r.calls.after.length, 1, "the work is registered with after(), not run before the response");
  assert.deepEqual(r.calls.alerts, [], "nothing is sent before the response");
  assert.equal(r.d.writes(), 0, "nothing is written before the response");
  await r.runAfter();
  assert.deepEqual(r.calls.alerts, [
    { to: OWNER_TO, template: OWNER_ALERT_TEMPLATE, params: ["Meta moved template call_reminder_1h_v3 to Marketing"] },
  ]);
  assert.deepEqual(r.settings(), [{ key: "tplcat:call_reminder_1h_v3", value: "MARKETING" }]);
  assert.deepEqual(r.calls.appended, [], "no row in the Messages tab");
  assert.deepEqual(r.calls.statuses, []);
  assert.deepEqual(r.calls.texts, [], "no message to anyone else");
  assert.deepEqual({ inbound: out.inbound, stored: out.stored, statuses: out.statuses, optOuts: out.optOuts, reportEvents: out.reportEvents }, {
    inbound: 0, stored: 0, statuses: 0, optOuts: 0, reportEvents: 0,
  });
});

test("BLOCKS: the same notice on an untrusted delivery produces nothing: no alert, no settings write, no after() work", async () => {
  const r = rig({ mode: "on" });
  const out = await processWebhook(notice(), r.deps, { trusted: false });
  await r.runAfter();
  assert.equal(out.templateNotices, 0);
  assert.equal(r.calls.after.length, 0);
  assert.deepEqual(r.calls.alerts, []);
  assert.deepEqual(r.settings(), []);
  assert.equal(r.d.writes(), 0);
  assert.deepEqual(r.calls.appended, []);
  assert.ok(r.calls.logs.some((l) => /template category notice\(s\) ignored: signature not verified/.test(l)));
});

test("BLOCKS: a trusted notice with the Owner alerts switch off stores the row and sends nothing", async () => {
  const r = rig({ mode: "off" });
  await processWebhook(notice(), r.deps, { trusted: true });
  await r.runAfter();
  assert.deepEqual(r.calls.alerts, []);
  assert.deepEqual(r.settings(), [{ key: "tplcat:call_reminder_1h_v3", value: "MARKETING" }]);
});

test("Meta redelivering the same notice sends no second alert and writes no second row", async () => {
  const r = rig({ mode: "on" });
  for (let i = 0; i < 3; i++) {
    await processWebhook(notice(), r.deps, { trusted: true });
    await r.runAfter();
  }
  assert.equal(r.calls.alerts.length, 1);
  assert.equal(r.settings().length, 1);
});

test("UNCHANGED: a normal message delivery is stored and counted exactly as before, with or without the notice handler", async () => {
  const withHandler = rig({ mode: "on" });
  const without = rig({ withHandler: false });
  const a = await processWebhook(message(), withHandler.deps, { trusted: true });
  const b = await processWebhook(message(), without.deps, { trusted: true });
  await withHandler.runAfter();
  await without.runAfter();
  assert.deepEqual(a, b);
  assert.deepEqual(a, { statuses: 1, inbound: 1, stored: 1, appendFailed: [], optOuts: 0, reportEvents: 0, templateNotices: 0 });
  assert.deepEqual(withHandler.calls.appended, without.calls.appended);
  assert.deepEqual(withHandler.calls.appended.map((m) => [m.messageId, m.direction, m.text, m.name]), [["wamid.in1", "in", "sample words", "Test Lead"]]);
  assert.deepEqual(withHandler.calls.statuses, without.calls.statuses);
  assert.equal(withHandler.calls.after.length, 0);
  assert.deepEqual(withHandler.calls.alerts, []);
  assert.deepEqual(withHandler.settings(), []);
  assert.equal(withHandler.d.writes(), 0);
});

test("a notice that cannot be read is logged by its key names only, and nothing is sent or stored", async () => {
  const r = rig({ mode: "on" });
  const odd = {
    entry: [{ changes: [{ field: "template_category_update", value: { message_template_name: "call_reminder_1h_v3", some_new_key: "a value that must not be logged" } }] }],
  } as unknown as WaWebhook;
  const out = await processWebhook(odd, r.deps, { trusted: true });
  await r.runAfter();
  assert.equal(out.templateNotices, 0);
  assert.deepEqual(r.calls.alerts, []);
  assert.deepEqual(r.settings(), []);
  const line = r.calls.logs.find((l) => /not readable, keys:/.test(l)) ?? "";
  assert.match(line, /keys: message_template_name, some_new_key$/);
  assert.ok(!r.calls.logs.join("\n").includes("must not be logged"));
});

test("without the handler a notice is ignored, and a handler that throws is swallowed", async () => {
  const none = rig({ withHandler: false });
  const out = await processWebhook(notice(), none.deps, { trusted: true });
  assert.equal(out.templateNotices, 0);
  assert.equal(none.calls.after.length, 0);

  const r = rig({ mode: "on" });
  const thrown = await processWebhook(notice(), { ...r.deps, onTemplateCategory: async () => { throw new Error("boom"); } }, { trusted: true });
  await r.runAfter();
  assert.equal(thrown.templateNotices, 1);
  assert.ok(r.calls.logs.some((l) => /template category notice threw \(swallowed\): boom/.test(l)));
});

test("the notice block sits before the inbound loop and only ever uses after()", () => {
  const code = readFileSync(join(import.meta.dirname, "wa-webhook.ts"), "utf8");
  const block = code.indexOf("// ── Template category notices (WA-10) ──");
  const inbound = code.indexOf("// ── Inbound messages ──");
  assert.ok(block > 0 && block < inbound);
  const body = code.slice(block, inbound);
  assert.match(body, /if \(notices\.seen && !ctx\.trusted\) \{/);
  assert.match(body, /deps\.after\(async \(\) => \{\s+try \{\s+await onTemplateCategory\(u\);/);
  assert.doesNotMatch(body, /appendMessage|sendText|sendWhatsApp/);
});
