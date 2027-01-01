/**
 * POST /api/events relays the browser PageView (30-Nov-2026) and QuizStart, and
 * nothing else. QuizStart through the real route is in quiz-start-server.test.ts.
 *
 * Before this it was a public browser-to-CAPI relay for eleven events with
 * caller-chosen event_id, user_data and custom_data, so anyone could put a Lead
 * with any phone number into the live dataset, or send a PageView under a real
 * server event's id (schedule_<uid>, Purchase_<orderId>) and make the D1
 * ledger skip the real one as a duplicate. lib/pageview-relay.ts has the rule;
 * these tests call it directly and check that the route uses it and reads
 * nothing else from the body.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkPageViewRelay, PAGEVIEW_EVENT_ID } from "./pageview-relay.ts";

/** Source with comments removed, so a doc comment naming a field is not code. */
const code = (p: string) =>
  readFileSync(join(import.meta.dirname, "..", p), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

const PV = "pv_1764512345678_k3j9x2abc";
const ok = {
  eventName: "PageView",
  eventId: PV,
  sourceUrl: "https://www.swapnilumbarkarfitness.in/decode",
  host: "www.swapnilumbarkarfitness.in",
  origin: "https://www.swapnilumbarkarfitness.in",
  secFetchSite: "same-origin",
};
const status = (over: Partial<typeof ok> | Record<string, unknown>) => {
  const v = checkPageViewRelay({ ...ok, ...over } as Parameters<typeof checkPageViewRelay>[0]);
  return v.ok ? 200 : v.status;
};

test("the relay accepts the browser PageView from the live site", () => {
  assert.deepEqual(checkPageViewRelay(ok), { ok: true, eventName: "PageView", eventId: PV, sourceUrl: ok.sourceUrl, ownerDevice: false });
  assert.equal(status({ secFetchSite: null }), 200, "an older browser without Sec-Fetch-Site still counts");
  assert.ok(PAGEVIEW_EVENT_ID.test("pv_1764512345678_a1b2"));
});

test("the relay accepts QuizStart with a qs_ id, and neither event takes the other's id", () => {
  const qs = "qs_1764512345678_k3j9x2abc";
  assert.deepEqual(checkPageViewRelay({ ...ok, eventName: "QuizStart", eventId: qs }), { ok: true, eventName: "QuizStart", eventId: qs, sourceUrl: ok.sourceUrl, ownerDevice: false });
  assert.equal(status({ eventName: "QuizStart", eventId: PV }), 400);
  assert.equal(status({ eventName: "PageView", eventId: qs }), 400);
});

test("the relay refuses every event but PageView and QuizStart", () => {
  for (const name of ["Lead", "QuizComplete", "quizstart", "constructor", "toString", "InitiateCheckout", "Purchase", "ViewContent", "CTAClick", "", undefined]) {
    assert.equal(status({ eventName: name }), 400, String(name));
  }
  assert.equal(status({ eventName: "Schedule" }), 409);
});

test("the relay refuses any id but a pv_ id, so no other sender's ledger row can be claimed", () => {
  for (const id of ["schedule_abc123", "Purchase_thyroid_dq_1_1700000000000", "quiz_dq_1764512345678_ab12cd", "lead_1764512345678_ab12", "page_view_1764512345_ab12", "x1", "", 42]) {
    assert.equal(status({ eventId: id }), 400, String(id));
  }
});

test("the relay refuses a caller that is not the live page", () => {
  assert.equal(status({ origin: null }), 403, "Origin is required");
  assert.equal(status({ origin: "https://evil.example" }), 403);
  assert.equal(status({ origin: "null" }), 403);
  assert.equal(status({ secFetchSite: "cross-site" }), 403);
  assert.equal(status({ secFetchSite: "same-site" }), 403);
  assert.equal(status({ host: "thyroid-funnel.example.workers.dev" }), 403);
  assert.equal(status({ sourceUrl: "https://evil.example/decode" }), 403);
  assert.equal(status({ sourceUrl: "" }), 400);
});

test("/api/events never reads user_data or custom_data from the body and sends only the event the relay accepted", () => {
  const src = code("app/api/events/route.ts");
  assert.doesNotMatch(src, /user_data|custom_data|customData/);
  assert.match(src, /sendCAPIEvent\(verdict\.eventName,/);
  assert.doesNotMatch(src, /sendCAPIEvent\((?!verdict\.eventName,)/);
  assert.match(src, /checkPageViewRelay\(/);
});

test("the relay refuses a PageView from an operator page, and still accepts look-alike public paths", () => {
  for (const path of ["/admin", "/admin/today", "/crm", "/crm/x", "/inbox", "/inbox/thread", "/admin?x=1"]) {
    assert.equal(status({ sourceUrl: `https://www.swapnilumbarkarfitness.in${path}` }), 403, path);
  }
  for (const path of ["/administrator", "/decode/admin", "/crm-guide", "/", "/decode/quiz?leadId=dq_1_ab"]) {
    assert.equal(status({ sourceUrl: `https://www.swapnilumbarkarfitness.in${path}` }), 200, path);
  }
});

test("the relay refuses a PageView from the plans page and its questions, and nothing else", () => {
  for (const path of ["/premium-plans", "/premium-plans/", "/premium-plans/start/pro", "/premium-plans?utm_source=ig"]) {
    assert.equal(status({ sourceUrl: `https://www.swapnilumbarkarfitness.in${path}` }), 403, path);
  }
  for (const path of ["/premium-plans-old", "/decode?from=/premium-plans", "/"]) {
    assert.equal(status({ sourceUrl: `https://www.swapnilumbarkarfitness.in${path}` }), 200, path);
  }
});

// ── Since the site calls the relay on every page (lib/pageview-beacon) ───────

test("the URL Meta receives keeps only fbclid and utm_*: her name and lead id never leave", () => {
  const v = checkPageViewRelay({
    ...ok,
    sourceUrl:
      "https://www.swapnilumbarkarfitness.in/booking-confirmed?uid=abc&name=Asha%20Example&date=2026-12-04&time=10%3A00&fbclid=IwAR1&utm_source=meta&utm_content=120200#x",
  });
  assert.ok(v.ok);
  assert.equal(v.sourceUrl, "https://www.swapnilumbarkarfitness.in/booking-confirmed?fbclid=IwAR1&utm_source=meta&utm_content=120200");
  const quiz = checkPageViewRelay({ ...ok, sourceUrl: "https://www.swapnilumbarkarfitness.in/decode/quiz?leadId=dq_1_ab" });
  assert.ok(quiz.ok);
  assert.equal(quiz.sourceUrl, "https://www.swapnilumbarkarfitness.in/decode/quiz");
});

test("owner_device counts only as the literal true", () => {
  const flag = (v: unknown) => {
    const r = checkPageViewRelay({ ...ok, ownerDevice: v });
    assert.ok(r.ok);
    return r.ownerDevice;
  };
  assert.equal(flag(true), true);
  for (const v of [undefined, null, false, "true", 1, "1", {}, []]) assert.equal(flag(v), false, JSON.stringify(v));
});

test("/api/events passes owner_device to the rule, and sends without the D1 ledger", () => {
  const src = code("app/api/events/route.ts");
  assert.match(src, /ownerDevice: body\?\.owner_device,/);
  const send = src.indexOf("sendCAPIEvent(verdict.eventName");
  assert.match(src.slice(send, src.indexOf("return NextResponse.json(result)", send)), /\n\s*ledger: false,\n/);
});

// The bypass itself: one request straight to Meta, no ledger read or write.
process.env.META_PIXEL_ID ??= "PIXEL_TEST";
type Posted = { url: string; body: { data: Array<Record<string, unknown>>; test_event_code?: string } };
const posted: Posted[] = [];
globalThis.fetch = (async (url: string, init: { body: string }) => {
  posted.push({ url: String(url), body: JSON.parse(init.body) });
  return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
}) as unknown as typeof fetch;
const { buildUserData, sendCAPIEvent } = await import("./server-tracking.ts");

test("a PageView sent with ledger: false is one CAPI request carrying the pixel's id and the request's own match keys", async () => {
  posted.length = 0;
  const userData = buildUserData({
    externalId: "v_1764512345678_abcd1234",
    clientIp: "203.0.113.7",
    userAgent: "Mozilla/5.0 (test)",
    fbc: "fb.1.1764512345678.IwAR1",
    fbp: "fb.1.1764512345678.1234567890",
    country: "in",
  });
  const result = await sendCAPIEvent("PageView", {
    eventId: PV,
    sourceUrl: "https://www.swapnilumbarkarfitness.in/decode",
    userData,
    ledger: false,
  });
  assert.equal(result.success, true);
  assert.equal(posted.length, 1);
  assert.match(posted[0].url, /^https:\/\/graph\.facebook\.com\/v\d+\.\d+\/[^/]+\/events$/);
  assert.ok(!("test_event_code" in posted[0].body), "a real visitor's PageView carries no test code");
  const [event] = posted[0].body.data;
  assert.equal(event.event_name, "PageView");
  assert.equal(event.event_id, PV);
  assert.equal(event.action_source, "website");
  assert.equal(event.event_source_url, "https://www.swapnilumbarkarfitness.in/decode");
  const ud = event.user_data as Record<string, string>;
  assert.deepEqual(Object.keys(ud).sort(), ["client_ip_address", "client_user_agent", "country", "external_id", "fbc", "fbp"]);
  assert.match(ud.external_id, /^[a-f0-9]{64}$/, "external_id is hashed");
  assert.equal(ud.fbp, "fb.1.1764512345678.1234567890", "fbp is not hashed");
  assert.ok(!("custom_data" in event));
});

test("the owner's device PageView carries the test code and still the same event_id", async () => {
  posted.length = 0;
  await sendCAPIEvent("PageView", {
    eventId: PV,
    sourceUrl: "https://www.swapnilumbarkarfitness.in/decode",
    userData: {},
    testCode: "TEST16993",
    ledger: false,
  });
  assert.equal(posted.length, 1);
  assert.equal(posted[0].body.test_event_code, "TEST16993");
  assert.equal(posted[0].body.data[0].event_id, PV);
});

test("ledger: false still refuses an off-host source_url, and is checked before the ledgered path", async () => {
  posted.length = 0;
  const r = await sendCAPIEvent("PageView", { eventId: PV, sourceUrl: "https://evil.example/decode", userData: {}, ledger: false });
  assert.equal(r.success, false);
  assert.equal(posted.length, 0);
  const st = code("lib/server-tracking.ts");
  const bypass = st.indexOf("if (opts.ledger === false) return sendToCAPI([event], opts.testCode)");
  assert.ok(bypass > st.indexOf("off-host source_url refused"), "the host backstop runs first");
  assert.ok(bypass < st.indexOf("return sendWithLedger(event, opts.testCode)"), "the bypass comes before the ledger");
});
