import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const route = readFileSync(new URL("../app/api/fathom-webhook/route.ts", import.meta.url), "utf8");

test("the transcript reaches Claude only with a key AND her yes to the recording question", () => {
  const gate = route.indexOf('if (hasKey && consent === "granted") {');
  assert.ok(gate > 0, "one gate, both conditions");
  assert.ok(route.indexOf("await callRecordingConsent(ledger, { phoneKey: await phoneKeyOf(") < gate, "her answer is read first");
  const extract = route.indexOf("await extractCall(");
  assert.ok(extract > gate, "the call analysis sits inside the gate");
  assert.equal(route.split("extractCall(").length - 1, 1, "and nowhere else");
});

test("the roadmap facts are saved only from an analysis that ran, and CallHeld never waits on either", () => {
  const save = route.indexOf("await saveRoadmapFacts(ledger, {");
  assert.ok(save > route.indexOf("await extractCall("), "after the analysis");
  assert.ok(save < route.indexOf("} catch (err) {", save), "inside the analysis' own try");
  assert.ok(route.indexOf("await sendCallHeld(") > save, "CallHeld after, from the transcript record when the analysis did not run");
});
