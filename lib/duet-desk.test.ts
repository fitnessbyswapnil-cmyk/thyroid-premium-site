import test from "node:test";
import assert from "node:assert/strict";
import { duetMoveOf, duetListOf } from "./duet-desk.ts";
import type { CardAction, ClientCard, SendPlan } from "./next-action.ts";

const plan = (p: Partial<SendPlan>): SendPlan => ({ text: "Hi Asha", wa: "https://wa.me/910000000000", windowOpen: true, template: null, ...p });
const act = (a: Partial<CardAction>): CardAction => ({ id: "lead_nudge", kind: "message", label: "Send", step: "lead", reason: "", ...a });

test("a message inside her window is a business-number send of the written words", () => {
  const m = duetMoveOf(act({ send: plan({}) }));
  assert.deepEqual(m, { kind: "send", path: "session", text: "Hi Asha", template: "", params: [] });
});

test("a message with her window shut sends the approved template", () => {
  const m = duetMoveOf(act({ send: plan({ windowOpen: false, template: { name: "followup_day1", params: ["Asha"] } }) }));
  assert.deepEqual(m, { kind: "send", path: "template", text: "", template: "followup_day1", params: ["Asha"] });
});

test("a phone-only message, or a shut window with no template, is the owner's", () => {
  assert.equal(duetMoveOf(act({ send: plan({ phoneOnly: true }) })).kind, "owner");
  assert.equal(duetMoveOf(act({ send: plan({ windowOpen: false }) })).kind, "owner");
  assert.equal(duetMoveOf(act({ send: undefined })).kind, "owner");
});

test("the Meet-link nudge, the thank-you and an inbox reply are Duet's", () => {
  assert.equal(duetMoveOf(act({ kind: "waiting_nudge" })).kind, "waiting_nudge");
  assert.equal(duetMoveOf(act({ kind: "thanks" })).kind, "thanks");
  assert.equal(duetMoveOf(act({ kind: "link", href: "/inbox" })).kind, "reply");
});

test("calls, notes, summaries, payments and onboarding stay the owner's", () => {
  for (const kind of ["mark_call", "notes", "summary", "precall", "paid", "onboard"] as const) {
    assert.equal(duetMoveOf(act({ kind })).kind, "owner", kind);
  }
  assert.equal(duetMoveOf(act({ kind: "link", href: "https://example.com" })).kind, "owner");
  assert.equal(duetMoveOf(null).kind, "owner");
});

test("the list keeps cards with a step that is not Done or Skipped, in rank order", () => {
  const card = (key: string, rank: number, extra: Partial<ClientCard> = {}) =>
    ({ key, rank, primary: act({}), cleared: null, ...extra }) as unknown as ClientCard;
  const list = duetListOf([
    card("b", 2),
    card("a", 1),
    card("done", 0, { cleared: { how: "done", at: 1 } }),
    card("none", 0, { primary: null }),
  ]);
  assert.deepEqual(list.map((c) => c.key), ["a", "b"]);
});
