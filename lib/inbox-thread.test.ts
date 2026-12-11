import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { explainFailure, failureCode, orderThread, type ThreadRow } from "./inbox-thread.ts";

const row = (ts: string, text: string, direction: "in" | "out" = "out", messageId = ""): ThreadRow => ({ ts, text, direction, messageId });
const FAIL = "[delivery failed] (#131049) This message was not delivered to maintain healthy ecosystem engagement.";

test("BEHAVIOUR: messages go in real time order whatever the timestamp format", () => {
  const out = orderThread([
    row("2026-12-11T07:30:00.000Z", FAIL, "out", "wamid.A"),            // 1:00 pm IST
    row("2026-12-10T17:10:00+05:30", "[assessment_result_v2] result"),  // yesterday 5:10 pm IST
    row("2026-12-11T13:00:00+05:30", "[free_booking_nudge_v1] nudge"),   // 1:00 pm IST, same moment as the failure
  ]);
  assert.deepEqual(out.map((r) => r.text.slice(0, 20)), ["[assessment_result_v", "[delivery failed] (#", "[free_booking_nudge_"]);
});

test("BEHAVIOUR: a failure Meta reported twice is shown once", () => {
  const byId = orderThread([row("2026-12-11T07:30:00Z", FAIL, "out", "wamid.A"), row("2026-12-11T07:30:05Z", FAIL, "out", "wamid.A")]);
  assert.equal(byId.length, 1);
  const noId = orderThread([row("2026-12-11T07:30:00Z", FAIL), row("2026-12-11T07:30:40Z", FAIL)]);
  assert.equal(noId.length, 1, "same text in the same minute");
  const twoMessages = orderThread([row("2026-12-11T07:30:00Z", FAIL, "out", "wamid.A"), row("2026-12-12T07:30:00Z", FAIL, "out", "wamid.B")]);
  assert.equal(twoMessages.length, 2, "two different failed messages both stay");
  const ordinary = orderThread([row("2026-12-11T07:30:00Z", "Thank you", "in"), row("2026-12-11T07:30:00Z", "Thank you", "in")]);
  assert.equal(ordinary.length, 2, "only failure lines are folded");
});

test("BEHAVIOUR: a row with no readable time keeps its place after the dated ones", () => {
  const out = orderThread([row("", "a"), row("2026-12-11T07:30:00Z", "b"), row("junk", "c")]);
  assert.deepEqual(out.map((r) => r.text), ["b", "a", "c"]);
});

test("BEHAVIOUR: plain words for the funnel's failure codes", () => {
  assert.equal(failureCode(FAIL), "131049");
  assert.equal(failureCode("no code here"), "");
  const cap = explainFailure("(#131049) healthy ecosystem engagement");
  assert.equal(cap.title, "Held back by WhatsApp");
  assert.match(cap.body, /marketing/);
  assert.match(cap.body, /Nothing is broken/);
  assert.match(explainFailure("(#131047) Re-engagement message").body, /24-hour window/);
  assert.match(explainFailure("(#131050) stopped marketing").body, /turned off marketing/);
  assert.deepEqual(explainFailure("(#999) something else "), { title: "Not delivered", body: "(#999) something else" });
});

test("SOURCE: the messages route and the inbox use these, and the stored rows are untouched", () => {
  const route = readFileSync(new URL("../app/api/admin/messages/route.ts", import.meta.url), "utf8");
  assert.match(route, /const msgs = orderThread\(unordered\);/);
  assert.doesNotMatch(route, /a\.ts < b\.ts/);
  const inbox = readFileSync(new URL("../app/inbox/InboxClient.tsx", import.meta.url), "utf8");
  assert.match(inbox, /const plain = explainFailure\(rest\);/);
  const lib = readFileSync(new URL("./inbox-thread.ts", import.meta.url), "utf8");
  assert.doesNotMatch(lib, /appendMessage|fetch\(|sheets/, "display only: nothing is written or sent");
});
