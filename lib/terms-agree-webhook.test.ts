/**
 * Her "I AGREE" through lib/wa-webhook processWebhook (LEG-04), against
 * fakes: recorded from a trusted delivery, never from an untrusted one, never
 * for other words, with no reply and nothing to Meta. Kept in its own file so
 * lib/wa-webhook.test.ts is not touched.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { processWebhook, type AppendInput, type WaWebhook, type WebhookDeps } from "./wa-webhook.ts";
import type { TermsAgreeInput } from "./terms-agree-store.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

const NAME = "Test Lead";
const FROM = "919999900001";
const SENT_S = 1796032800;

function fake(o: { agreeThrows?: boolean; withoutAgreeDep?: boolean } = {}) {
  const calls = {
    appended: [] as AppendInput[],
    agreed: [] as TermsAgreeInput[],
    optOuts: [] as string[],
    texts: [] as [string, string][],
    reports: [] as [string, string][],
    saved: [] as string[],
    after: [] as (() => Promise<void>)[],
    logs: [] as string[],
  };
  const deps: WebhookDeps = {
    appendMessage: async (m) => {
      calls.appended.push(m);
    },
    recordStatuses: async (items) => items.length,
    recordOptOut: async (p) => {
      calls.optOuts.push(p);
      return "added";
    },
    ...(o.withoutAgreeDep
      ? {}
      : {
          recordTermsAgree: async (a: TermsAgreeInput) => {
            if (o.agreeThrows) throw new Error("D1 down");
            calls.agreed.push(a);
            return "recorded" as const;
          },
        }),
    sendText: async (to, text) => {
      calls.texts.push([to, text]);
      return { sent: true, messageId: "wamid.OUT" };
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

const text = (id: string, words: string, extra: Record<string, unknown> = {}) => ({
  from: FROM,
  id,
  timestamp: String(SENT_S),
  type: "text",
  text: { body: words },
  ...extra,
});
const body = (...messages: object[]): WaWebhook => ({
  entry: [{ changes: [{ value: { contacts: [{ profile: { name: NAME }, wa_id: FROM }], messages } as never }] }],
});

// ── The guard, both ways ────────────────────────────────────────────────────

test("trusted: I AGREE is recorded in after(), with her number and the time on her message", async () => {
  const f = fake();
  await processWebhook(body(text("wamid.AGREE", "I AGREE")), f.deps, { trusted: true });
  assert.equal(f.calls.agreed.length, 0, "the write waits for after()");
  assert.equal(f.calls.after.length, 1, "exactly one job is queued");
  await f.runAfter();
  assert.deepEqual(f.calls.agreed, [{ phone: FROM, at: SENT_S * 1000 }]);
});

test("untrusted: I AGREE is never recorded, and the log says why", async () => {
  const f = fake();
  await processWebhook(body(text("wamid.AGREE", "I AGREE")), f.deps, { trusted: false });
  assert.equal(f.calls.after.length, 0, "nothing is queued");
  await f.runAfter();
  assert.deepEqual(f.calls.agreed, []);
  assert.ok(f.calls.logs.includes("[wa-webhook] terms agree not recorded for ***0001 id=wamid.AGREE: signature not verified"));
  // Like every inbound message, hers is still stored in the thread.
  assert.deepEqual(f.calls.appended.map((m) => [m.messageId, m.direction, m.text]), [["wamid.AGREE", "in", "I AGREE"]]);
});

// ── The match, both ways ────────────────────────────────────────────────────

test("trusted: every accepted spelling is recorded once each", async () => {
  const yes = ["I AGREE", "i agree", " I agree. ", "Yes I agree", "I AGREE to the Terms"];
  const f = fake();
  await processWebhook(body(...yes.map((w, i) => text(`wamid.Y${i}`, w, { timestamp: String(SENT_S + i) }))), f.deps, { trusted: true });
  await f.runAfter();
  assert.deepEqual(f.calls.agreed.map((a) => a.at), yes.map((_, i) => (SENT_S + i) * 1000));
});

test("trusted: other words, a question, a refusal, a tap and a file are never recorded", async () => {
  const f = fake();
  await processWebhook(
    body(
      text("wamid.N1", "ok"),
      text("wamid.N2", "agree?"),
      text("wamid.N3", "I don't agree"),
      text("wamid.N4", "I agree to nothing"),
      text("wamid.N5", "I agree to pay later?"),
      text("wamid.N6", ""),
      { from: FROM, id: "wamid.N7", timestamp: String(SENT_S), type: "button", button: { text: "I AGREE", payload: "I AGREE" } },
      { from: FROM, id: "wamid.N8", timestamp: String(SENT_S), type: "interactive", interactive: { button_reply: { id: "i_agree", title: "I AGREE" } } },
      { from: FROM, id: "wamid.N9", timestamp: String(SENT_S), type: "audio", audio: { id: "media-1" } },
    ),
    f.deps,
    { trusted: true },
  );
  await f.runAfter();
  assert.deepEqual(f.calls.agreed, []);
  assert.equal(f.calls.appended.length, 9, "every one of them is still stored");
});

// ── What it must not do ─────────────────────────────────────────────────────

test("I AGREE sends no reply, records no opt-out and sends nothing to Meta; her message is stored as usual", async () => {
  const f = fake();
  const r = await processWebhook(body(text("wamid.AGREE", "I agree.")), f.deps, { trusted: true });
  await f.runAfter();
  assert.deepEqual(f.calls.texts, [], "no reply of any kind");
  assert.deepEqual(f.calls.optOuts, []);
  assert.deepEqual(f.calls.reports, [], "no Meta event");
  assert.deepEqual(f.calls.saved, []);
  assert.deepEqual(f.calls.appended.map((m) => [m.messageId, m.direction, m.text, m.name]), [["wamid.AGREE", "in", "I agree.", NAME]]);
  assert.deepEqual({ inbound: r.inbound, stored: r.stored, optOuts: r.optOuts, reportEvents: r.reportEvents }, { inbound: 1, stored: 1, optOuts: 0, reportEvents: 0 });
});

test("STOP is still STOP: it is never read as an acceptance, and an I AGREE is never read as a STOP", async () => {
  const f = fake();
  await processWebhook(body(text("wamid.STOP", "STOP"), text("wamid.AGREE", "I AGREE")), f.deps, { trusted: true });
  await f.runAfter();
  assert.deepEqual(f.calls.optOuts, [FROM], "one opt-out, from the STOP");
  assert.equal(f.calls.agreed.length, 1, "one acceptance, from the I AGREE");
});

test("a failing store costs the record only: her message is stored and the webhook does not throw", async () => {
  const f = fake({ agreeThrows: true });
  await assert.doesNotReject(processWebhook(body(text("wamid.AGREE", "I AGREE")), f.deps, { trusted: true }));
  await assert.doesNotReject(f.runAfter());
  assert.equal(f.calls.appended.length, 1);
  assert.ok(f.calls.logs.some((l) => /terms agree store threw \(swallowed\) for \*\*\*0001 id=wamid\.AGREE: D1 down/.test(l)));
});

test("no log line carries her name, her number or her words", async () => {
  for (const trusted of [true, false]) {
    const f = fake();
    await processWebhook(body(text("wamid.AGREE", "Yes I agree")), f.deps, { trusted });
    await f.runAfter();
    const all = f.calls.logs.join("\n");
    assert.ok(!all.includes(NAME), "her name");
    assert.ok(!all.includes(FROM) && !all.includes(FROM.slice(-10)), "her number");
    assert.doesNotMatch(all, /yes i agree/i, "her words");
  }
});

test("without an injected store the real one is used, and off Cloudflare it records nothing and does not throw", async () => {
  const f = fake({ withoutAgreeDep: true });
  await processWebhook(body(text("wamid.AGREE", "I AGREE")), f.deps, { trusted: true });
  assert.equal(f.calls.after.length, 1);
  await assert.doesNotReject(f.runAfter());
  assert.ok(f.calls.logs.includes("[wa-webhook] terms agree from ***0001 id=wamid.AGREE: not_recorded"));
});

// ── Source text: where the branch sits ──────────────────────────────────────

test("the agree branch sits behind the same trust check as the STOP branch, in after(), and touches no sender", () => {
  const file = src("lib/wa-webhook.ts");
  const stop = file.indexOf("if (isStopInbound(m)) {");
  const agree = file.indexOf("if (isAgreeInbound(m)) {");
  const store = file.indexOf("await deps.appendMessage({", agree);
  assert.ok(stop > 0 && agree > stop, "after the STOP branch, in the same loop");
  assert.ok(store > agree, "before her message is stored");
  // The same shape as STOP: refuse when the request is not trusted, act in the else.
  assert.match(file.slice(stop, agree), /if \(isStopInbound\(m\)\) \{\s*if \(!ctx\.trusted\) \{/);
  const branch = file.slice(agree, store);
  assert.match(branch, /^if \(isAgreeInbound\(m\)\) \{\s*if \(!ctx\.trusted\) \{\s*log\(`[^`]*signature not verified`\);\s*\} else \{\s*queueTermsAgree\(/);
  assert.equal(file.split("queueTermsAgree(").length - 1, 1, "called in one place only");
  assert.match(branch, /queueTermsAgree\(\{ phone, messageId: id, timestampS: m\.timestamp \}, \{ after: deps\.after, record: deps\.recordTermsAgree, log, error \}\);/);
  assert.doesNotMatch(branch, /sendText|sendWhatsApp|sendReportReceived|sendCAPIEvent|recordOptOut/, "no reply, no Meta event, no opt-out");
  assert.match(file, /import \{ isAgreeInbound, queueTermsAgree, type RecordTermsAgree \} from "\.\/terms-agree-store\.ts";/);
});

test("the route registers no sender for it: the webhook route is unchanged by this step", () => {
  const route = src("app/api/whatsapp-webhook/route.ts");
  assert.doesNotMatch(route, /terms-agree|I AGREE|recordTermsAgree/);
});
