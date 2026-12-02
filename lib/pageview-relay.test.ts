/**
 * POST /api/events relays the browser PageView and nothing else (30-Nov-2026).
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
  assert.deepEqual(checkPageViewRelay(ok), { ok: true, eventId: PV, sourceUrl: ok.sourceUrl });
  assert.equal(status({ secFetchSite: null }), 200, "an older browser without Sec-Fetch-Site still counts");
  assert.ok(PAGEVIEW_EVENT_ID.test("pv_1764512345678_a1b2"));
});

test("the relay refuses every event but PageView", () => {
  for (const name of ["Lead", "InitiateCheckout", "Purchase", "ViewContent", "CTAClick", "", undefined]) {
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

test("/api/events never reads user_data or custom_data from the body and sends PageView only", () => {
  const src = code("app/api/events/route.ts");
  assert.doesNotMatch(src, /user_data|custom_data|customData/);
  assert.match(src, /sendCAPIEvent\('PageView'/);
  assert.doesNotMatch(src, /sendCAPIEvent\((?!'PageView')/);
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
