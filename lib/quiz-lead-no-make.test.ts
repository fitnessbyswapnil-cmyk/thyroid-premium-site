/**
 * /api/quiz-lead used to POST every verified quiz lead (name, email, phone and
 * three answers) to a Make.com webhook from inside after(). The Make hook is
 * gone and Make is retired, so that POST only sent personal data to a dead
 * third-party URL and spent a subrequest per lead. It was removed (Phase D
 * row 683).
 *
 * These read source, like lib/lead-dedup.test.ts, because the risk is a copy
 * of the old block coming back in a merge, not a bug inside a function.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROUTE = readFileSync(join(import.meta.dirname, "..", "app/api/quiz-lead/route.ts"), "utf8");
const WRITER = readFileSync(join(import.meta.dirname, "quiz-lead-write.ts"), "utf8");
// Since SEC-06 the route's sheet block is lib/quiz-lead-row.ts (writeQuizLeadRow).
const ROW = readFileSync(join(import.meta.dirname, "quiz-lead-row.ts"), "utf8");

test("quiz-lead calls no make.com hook", () => {
  assert.doesNotMatch(ROUTE, /make\.com/i, "quiz-lead must not reference a make.com URL");
  assert.doesNotMatch(ROUTE, /MAKE_WEBHOOK_URL/, "quiz-lead must not read MAKE_WEBHOOK_URL");
  assert.doesNotMatch(ROUTE, /hook\.[a-z0-9]+\.make/i, "quiz-lead must not reference any Make hook host");
  assert.doesNotMatch(ROUTE, /qualified_unpaid/, "the old Make lifecycle payload must not come back");
});

test("quiz-lead makes no direct fetch(): every outbound call goes through a named helper", () => {
  // The Make POST was the only bare fetch() in this route. Sheets, Meta and
  // WhatsApp all go through their own clients, so a new bare fetch() is a sign
  // the old block (or another third-party hook) was pasted back in.
  assert.doesNotMatch(ROUTE, /\bfetch\(/, "quiz-lead should not call fetch() directly");
});

test("the rest of the quiz-lead flow is still wired", () => {
  // Sheet write: header placer (#207) plus update-or-append of the lead row.
  assert.match(ROUTE, /return writeQuizLeadRow\(\{/);
  assert.match(ROW, /readHeaderRow\(sheets, sheetId, SHEET_NAME\)/);
  assert.match(ROW, /columnPlacer\(\{/);
  // Since SEC-05 the write itself is lib/quiz-lead-write.ts (RAW; a new row
  // appended, a resubmit as single cells): the route finds her row and calls it.
  assert.match(ROW, /targetRow = await findLeadRow\(\{/);
  assert.match(ROW, /const wrote = await writeQuizLead\(\{/);
  assert.match(WRITER, /sheets\.spreadsheets\.values\.batchUpdate\(/);
  assert.match(WRITER, /sheets\.spreadsheets\.values\.append\(/);
  // Two bot-check fences: Meta's (sendToMeta, handed to after() above the
  // sheet write) and WhatsApp's, whose work still runs in after().
  const metaFence = ROUTE.indexOf("if (str(payload.phone) && !unverified) {");
  const fence = ROUTE.lastIndexOf("if (str(payload.phone) && !unverified) {");
  assert.ok(metaFence > 0 && fence > metaFence, "the bot-check fences for Meta and WhatsApp moved");
  assert.ok(ROUTE.indexOf("after(async () => {", fence) > fence, "WhatsApp must still run in after()");
  assert.match(ROUTE, /onStored: \(\) => after\(sendToMeta\(\)\),/, "Meta must still run in after()");
  // Lead CAPI and the WhatsApp welcome are still sent.
  const lead = ROUTE.indexOf('sendCAPIEvent("Lead"');
  assert.ok(lead > metaFence && lead < fence, "server Lead must still be sent");
  // Since 2-Dec-2026 the welcome is her result (assessment_result_v1), sent
  // through the shared chain in lib/whatsapp.ts.
  assert.ok(ROUTE.indexOf("await sendQuizResult(") > fence, "WhatsApp welcome must still be sent");
});
