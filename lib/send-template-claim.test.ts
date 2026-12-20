import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const route = src("app/api/admin/send-template/route.ts");

test("send-template: the two once-per-booking templates are claimed before they go, under the poll's own claims", () => {
  const claim = route.indexOf("await claimKind(claimDb, bookingUid, once.kind, claimedAt)");
  assert.ok(claim > 0, "claimed");
  assert.match(route, /\[CONFIRM_REMINDER_TEMPLATE, \{ kind: CONFIRM_REMINDER_KIND,/);
  assert.match(route, /\[NOSHOW_REBOOK_TEMPLATE, \{ kind: NOSHOW_REBOOK_KIND,/);
  assert.match(route, /const once = bookingUid \? ONCE_PER_BOOKING\.get\(template\) : undefined;/, "only those templates, only with a booking");
  assert.ok(claim < route.indexOf("await sendWhatsAppTemplate("), "before the send");
  assert.match(route, /status: 409/);
  assert.match(route, /error: "already_sent"/);
});

test("send-template: a send Meta refused frees the claim; a sent one keeps it", () => {
  const failed = route.indexOf("if (!result.sent) {");
  const release = route.indexOf("if (once && sendDidNotGo(result)) await releaseKind(");
  assert.ok(release > failed && release < route.indexOf("status: 502", failed), "released inside the failure branch only");
  assert.equal(route.split("releaseKind(").length - 1, 2, "the other takes back only the row this press wrote");
  assert.equal(route.match(/await releaseKind\(claimDb, bookingUid, once\.kind, claimedAt\);/g)?.length, 2);
});

test("both desk screens send the booking id with a template", () => {
  assert.match(src("app/admin/JourneyCard.tsx"), /"\/api\/admin\/send-template", \{[^}]*bookingUid: card\.bookingUid \}/);
  assert.match(src("app/admin/duet/page.tsx"), /"\/api\/admin\/send-template", \{[^}]*bookingUid: c\.bookingUid \}/);
});

test("send-template: the claim is freed only when Meta said no or nothing was tried (a timeout keeps it)", () => {
  assert.match(route, /if \(once && sendDidNotGo\(result\)\) await releaseKind\(claimDb, bookingUid, once\.kind, claimedAt\)/);
});
