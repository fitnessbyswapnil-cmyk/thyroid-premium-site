/**
 * lib/pay-link-reply.ts: the one WhatsApp reply to a woman who asks for her
 * payment link. No test reaches Meta, Google or Cal.com: the sends and the
 * Leads tab are fakes, D1 is node:sqlite, and every name and number is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { CONFIRM_TEXT_MARKER } from "./business-whatsapp.ts";
import { confirmTapsOf, partnerAnswerTapsOf, reportAnswerTapsOf } from "./confirm-reply.ts";
import { MATCH_COLUMNS, SHEET_NAME, colLetter, type SheetsClient } from "./lead-sheet.ts";
import type { D1Database } from "./ledger.ts";
import { payLink, payLinkAsk } from "./pay-link.ts";
import {
  PAY_LINK_REPLY_KIND,
  QUIZ_URL,
  isPayLinkAskMessage,
  leadIdOnSheet,
  noLeadText,
  payLinkAsksOf,
  payLinkReplyText,
  runPayLinkReplies,
} from "./pay-link-reply.ts";
import { MAX_PER_REQUEST, precallInboundsOf, rescheduleTapsOf } from "./precall-story.ts";
import type { SendOutcome } from "./reminder-plan.ts";
import { brokenDb, testDb } from "./test-support/d1.ts";
import { isStopInbound } from "./wa-optout.ts";
import type { WaInbound, WaWebhook } from "./wa-webhook.ts";
import { waitingTapsOf } from "./waiting-nudge.ts";
import { resultButtonTapsOf } from "./whatsapp.ts";

const HER = "9000000001";
const OTHER_PHONE = "9000000002";
const LEAD = "dq_1766900000000_aaaaaa";
const OTHER_LEAD = "dq_1766900000000_bbbbbb";
const NOW = Date.parse("2026-12-29T06:00:00Z");

let n = 0;
const typed = (body: string, over: Partial<WaInbound> = {}): WaInbound => ({
  from: `91${HER}`,
  id: `wamid.ask${++n}`,
  timestamp: String(NOW / 1000 - 5),
  type: "text",
  text: { body },
  ...over,
});
const delivery = (...messages: WaInbound[]): WaWebhook => ({
  entry: [{ changes: [{ value: { contacts: [{ wa_id: `91${HER}`, profile: { name: "Test Woman" } }], messages } }] }],
});

type World = {
  db?: D1Database | null;
  /** The Leads tab: phone (ten digits) to lead id. An Error: the tab cannot be read. */
  leads?: Record<string, string> | Error;
  optedOut?: boolean | null;
  messagesOff?: boolean | null;
  outcome?: SendOutcome;
};
function world(o: World = {}) {
  const leads = o.leads ?? { [HER]: LEAD, [OTHER_PHONE]: OTHER_LEAD };
  const sent: { to: string; text: string }[] = [];
  const thread: { phone: string; direction: string; text: string; read: boolean }[] = [];
  const lines: string[] = [];
  const table = () => {
    if (leads instanceof Error) throw leads;
    return leads;
  };
  return {
    sent, thread, lines,
    deps: {
      isOptedOut: async () => (o.optedOut === undefined ? false : o.optedOut),
      isMessagesOff: async () => (o.messagesOff === undefined ? false : o.messagesOff),
      db: async () => (o.db === undefined ? null : o.db),
      leadExists: async (id: string) => Object.values(table()).includes(id),
      leadIdFor: async (phone: string) => table()[phone.slice(-10)] ?? "",
      sendText: async (to: string, text: string): Promise<SendOutcome> => {
        sent.push({ to, text });
        return o.outcome ?? { sent: true, messageId: "wamid.our-reply" };
      },
      appendMessage: async (m: { phone: string; direction: "out"; text: string; read: boolean }) => {
        thread.push({ phone: m.phone, direction: m.direction, text: m.text, read: m.read });
      },
      now: () => NOW,
      log: (l: string) => void lines.push(l),
      error: (l: string) => void lines.push(l),
    },
  };
}
const TRUSTED = { trusted: true };
const run = (w: ReturnType<typeof world>, ...messages: WaInbound[]) => runPayLinkReplies(payLinkAsksOf(delivery(...messages)), TRUSTED, w.deps);
const results = (out: { result: string }[]) => out.map((o) => o.result);

test("the words: her link, any browser, the time comes after the fee, and true also when she has paid", () => {
  assert.equal(
    payLinkReplyText(payLink(LEAD)),
    `Here is your link for the 60-minute call 👇\n${payLink(LEAD)}\n\n` +
      "It opens in any browser. You pick your time after you pay ₹199. If you have already paid, it opens the calendar.",
  );
  assert.equal(QUIZ_URL, "https://www.swapnilumbarkarfitness.in/decode/quiz");
  assert.equal(
    noLeadText(),
    `I could not find your quiz under this number.\n\nYou can take the quiz first, here 👇\n${QUIZ_URL}\n\nAt the end you see your score and the next step.`,
  );
  for (const t of [payLinkReplyText(payLink(LEAD)), noLeadText()]) assert.doesNotMatch(t, /[–—“”‘’]|\bfree\b/i, t);
  assert.ok(payLinkReplyText("x").includes(CALL_FEE_TEXT));
});

test("the ready sentence from her own phone gets one reply with her own link, shown in her thread", async () => {
  const { db, rows } = await testDb();
  const w = world({ db });
  const ask = typed(payLinkAsk(LEAD));
  assert.deepEqual(results(await run(w, ask)), ["sent_link"]);
  assert.deepEqual(w.sent, [{ to: `91${HER}`, text: payLinkReplyText(payLink(LEAD)) }]);
  // The bracketed label is how the inbox tells an automatic message from his own words.
  assert.deepEqual(w.thread, [{ phone: `91${HER}`, direction: "out", text: `[pay link reply] ${payLinkReplyText(payLink(LEAD))}`, read: true }]);
  assert.deepEqual(rows("SELECT uid, kind FROM booking_claims"), [{ uid: ask.id, kind: PAY_LINK_REPLY_KIND }]);
});

test("an edited sentence with no Ref gets the link of the number she writes from", async () => {
  for (const text of ["please send my payment link for the 60-minute call", "Hi sir, 60 min call ka PAYMENT LINK bhejo", "payment link for the 60-minute call? Ref:"]) {
    const w = world();
    assert.deepEqual(results(await run(w, typed(text))), ["sent_link"], text);
    assert.equal(w.sent[0].text, payLinkReplyText(payLink(LEAD)));
  }
});

test("a Ref counts from another phone, and the reply says nothing else about that lead", async () => {
  // Written from a number the tab does not know, and from one that has its own lead id.
  for (const from of ["919000000009", `91${OTHER_PHONE}`]) {
    const w = world();
    assert.deepEqual(results(await run(w, typed(payLinkAsk(LEAD), { from }))), ["sent_link"]);
    assert.deepEqual(w.sent, [{ to: from, text: payLinkReplyText(payLink(LEAD)) }]);
  }
});

test("a Ref that is on no row is ignored: her own number decides, and with none she gets the quiz", async () => {
  const own = world();
  assert.deepEqual(results(await run(own, typed(payLinkAsk("dq_1766900000000_zzzzzz")))), ["sent_link"]);
  assert.equal(own.sent[0].text, payLinkReplyText(payLink(LEAD)));
  const none = world();
  assert.deepEqual(results(await run(none, typed(payLinkAsk("dq_1766900000000_zzzzzz"), { from: "919000000009" }))), ["sent_quiz"]);
  assert.equal(none.sent[0].text, noLeadText());
});

test("no lead at all: the quiz address, with no lead id in it", async () => {
  const w = world({ leads: {} });
  assert.deepEqual(results(await run(w, typed("Please send me my payment link for the 60-minute call"))), ["sent_quiz"]);
  assert.deepEqual(w.sent, [{ to: `91${HER}`, text: noLeadText() }]);
});

test("the Leads tab cannot be read: her Ref stands, and with no Ref she gets the quiz address", async () => {
  const down = new Error("made-up sheets failure");
  const withRef = world({ leads: down });
  assert.deepEqual(results(await run(withRef, typed(payLinkAsk(LEAD)))), ["sent_link"]);
  assert.equal(withRef.sent[0].text, payLinkReplyText(payLink(LEAD)));
  const without = world({ leads: down });
  assert.deepEqual(results(await run(without, typed("payment link for the 60-minute call please"))), ["sent_quiz"]);
});

test("a message that only mentions a payment, a tap and a photo are not this ask", async () => {
  const image: WaInbound = { from: `91${HER}`, id: "wamid.img", type: "image", image: { id: "m1", caption: "paid on the payment link" } };
  const tap: WaInbound = { from: `91${HER}`, id: "wamid.tap", type: "button", button: { text: "Payment link" } };
  for (const m of [typed("I made the payment"), typed("Payment done, please check"), typed("How much is it?"), image, tap]) {
    assert.equal(isPayLinkAskMessage(m), false);
    assert.deepEqual(payLinkAsksOf(delivery(m)), []);
  }
  assert.equal(isPayLinkAskMessage(null), false);
  assert.deepEqual(payLinkAsksOf(null), []);
});

test("opted out, or on his do-not-message list: nothing is sent, shown or claimed", async () => {
  for (const [over, result] of [[{ optedOut: true }, "opted_out"], [{ messagesOff: true }, "messages_off"]] as const) {
    const { db } = await testDb();
    const w = world({ db, ...over });
    assert.deepEqual(results(await run(w, typed(payLinkAsk(LEAD)))), [result]);
    assert.deepEqual([w.sent, w.thread], [[], []]);
    // Nothing was claimed: the same message is answered once the block is gone.
    const later = world({ db });
    assert.deepEqual(results(await run(later, typed(payLinkAsk(LEAD)))), ["sent_link"]);
  }
  // A list that cannot be read does not hold back an answer she asked for.
  assert.deepEqual(results(await run(world({ optedOut: null, messagesOff: null }), typed(payLinkAsk(LEAD)))), ["sent_link"]);
});

test("an unsigned webhook gets nothing", async () => {
  const w = world();
  assert.deepEqual(results(await runPayLinkReplies(payLinkAsksOf(delivery(typed(payLinkAsk(LEAD)))), { trusted: false }, w.deps)), ["untrusted"]);
  assert.deepEqual([w.sent, w.thread], [[], []]);
});

test("the same message delivered twice gets one reply; a new message gets its own", async () => {
  const { db } = await testDb();
  const w = world({ db });
  const ask = typed(payLinkAsk(LEAD));
  assert.deepEqual(results(await run(w, ask, ask)), ["sent_link"], "twice in one delivery");
  assert.deepEqual(results(await run(w, ask)), ["already_replied"], "delivered again");
  assert.equal(w.sent.length, 1);
  assert.deepEqual(results(await run(w, typed(payLinkAsk(LEAD)))), ["sent_link"]);
  assert.equal(w.sent.length, 2);
});

test("no database, or a broken one: she is still answered", async () => {
  assert.deepEqual(results(await run(world({ db: null }), typed(payLinkAsk(LEAD)))), ["sent_link"]);
  assert.deepEqual(results(await run(world({ db: brokenDb() }), typed(payLinkAsk(LEAD)))), ["sent_link"]);
});

test("a refused send frees the message for a redelivery; an unknown outcome does not", async () => {
  const { db } = await testDb();
  const ask = typed(payLinkAsk(LEAD));
  const refused = world({ db, outcome: { sent: false, error: "131000: made-up refusal" } });
  assert.deepEqual(results(await run(refused, ask)), ["send_failed"]);
  assert.deepEqual(refused.thread, [], "a message that did not go is not shown as sent");
  const timedOut = world({ db, outcome: { sent: false, error: "The operation was aborted" } });
  assert.deepEqual(results(await run(timedOut, ask)), ["send_failed"]);
  assert.deepEqual(results(await run(world({ db }), ask)), ["already_replied"]);
});

test("an old message is not answered, and one delivery sends at most a few", async () => {
  const old = typed(payLinkAsk(LEAD), { timestamp: String(NOW / 1000 - 24 * 3600) });
  assert.deepEqual(results(await run(world(), old)), ["window_closed"]);
  const many = Array.from({ length: MAX_PER_REQUEST + 1 }, () => typed(payLinkAsk(LEAD)));
  const w = world();
  assert.deepEqual(results(await run(w, ...many)), [...Array(MAX_PER_REQUEST).fill("sent_link"), "over_cap"]);
  assert.equal(w.sent.length, MAX_PER_REQUEST);
});

test("the log holds the last four digits and the result, never her words or the lead id", async () => {
  const w = world();
  await run(w, typed(payLinkAsk(LEAD)));
  assert.deepEqual(w.lines, ["[pay-link-reply] ***0001 sent_link"]);
});

// ── One message, one reply ───────────────────────────────────────────────────

test("no other automatic reply also answers an ask, even one that carries the confirm sentence", () => {
  const both = delivery(typed(`${CONFIRM_TEXT_MARKER} ${payLinkAsk(LEAD)}`));
  const plain = delivery(typed(payLinkAsk(LEAD)));
  // The paths that read typed text see it, so the route leaves it out of them.
  assert.equal(confirmTapsOf(both).length, 1);
  assert.equal(precallInboundsOf(plain).length, 1);
  for (const body of [both, plain]) {
    assert.equal(payLinkAsksOf(body).length, 1);
    assert.deepEqual(confirmTapsOf(body).filter((t) => !isPayLinkAskMessage(t.message)), []);
    assert.deepEqual(precallInboundsOf(body).filter((t) => !isPayLinkAskMessage(t.message)), []);
    // These answer only a tap or a STOP.
    for (const picked of [rescheduleTapsOf(body), reportAnswerTapsOf(body), partnerAnswerTapsOf(body), waitingTapsOf(body), resultButtonTapsOf(body)]) {
      assert.deepEqual(picked, []);
    }
    assert.equal(isStopInbound(body.entry![0].changes![0].value!.messages![0]), false);
  }
  // Her confirm sentence on its own still goes to the confirm reply.
  const confirm = delivery(typed(`Hi. ${CONFIRM_TEXT_MARKER}`));
  assert.deepEqual(payLinkAsksOf(confirm), []);
  assert.equal(confirmTapsOf(confirm).filter((t) => !isPayLinkAskMessage(t.message)).length, 1);
});

const ROUTE = readFileSync(new URL("../app/api/whatsapp-webhook/route.ts", import.meta.url), "utf8");

test("the route: only a signed delivery, only in after(), once her message is stored, and with no switch", () => {
  const asks = ROUTE.indexOf("const payLinkAsks = gate.trusted ? payLinkAsksOf(body) : [];");
  const afterCall = ROUTE.indexOf("after(async () => {", asks);
  const call = ROUTE.indexOf("await runPayLinkReplies(payLinkAsks, { trusted: gate.trusted }, {", afterCall);
  assert.ok(ROUTE.indexOf("await processWebhook(") < asks && asks > 0 && afterCall > asks && call > afterCall);
  assert.doesNotMatch(ROUTE, /\n\s*runPayLinkReplies\(/, "never a bare promise");
  const block = ROUTE.slice(call, ROUTE.indexOf("});", call));
  assert.match(block, /isOptedOut: \(phone\) => isOptedOut\(phone\),/);
  assert.match(block, /isMessagesOff: \(phone\) => isMessagesOff\(phone\),/);
  assert.match(block, /db: getLedgerDb,/);
  assert.match(block, /leadExists: \(leadId\) => leadIdOnSheet\(getSheetsClient, leadId\),/);
  assert.match(block, /leadIdFor: \(phone\) => leadIdByPhone\(getSheetsClient, phone\),/);
  assert.match(block, /sendText: sendWhatsAppText,/);
  assert.match(block, /appendMessage,/);
  assert.doesNotMatch(block, /readModes|sendModes|v3Mode/);
});

test("the route: the two paths that read typed text leave an ask to this reply", () => {
  assert.match(ROUTE, /const inbounds = precallInboundsOf\(body\)\.filter\(\(i\) => !isPayLinkAskMessage\(i\.message\)\);/);
  assert.match(ROUTE, /const confirms = confirmTapsOf\(body\)\.filter\(\(t\) => !isPayLinkAskMessage\(t\.message\)\);/);
});

// ── The Leads tab ────────────────────────────────────────────────────────────

test("leadIdOnSheet reads the Lead ID column alone, and the header is never a match", async () => {
  const asked: unknown[] = [];
  const open = async () => ({
    sheetId: "made-up-sheet",
    sheets: {
      spreadsheets: { values: { batchGet: async (req: unknown) => {
        asked.push(req);
        return { data: { valueRanges: [{ values: [["Lead_ID", OTHER_LEAD, "", ` ${LEAD} `]] }] } };
      } } },
    } as unknown as SheetsClient,
  });
  assert.equal(await leadIdOnSheet(open, LEAD), true);
  assert.equal(await leadIdOnSheet(open, "dq_1766900000000_zzzzzz"), false);
  assert.equal(await leadIdOnSheet(open, "Lead_ID"), false);
  const id = colLetter(MATCH_COLUMNS.leadId);
  assert.deepEqual(asked[0], { spreadsheetId: "made-up-sheet", ranges: [`${SHEET_NAME}!${id}:${id}`], majorDimension: "COLUMNS" });
  assert.equal(asked.length, 3);
  // Not the shape of a lead id: the tab is not read.
  assert.equal(await leadIdOnSheet(open, "x"), false);
  assert.equal(asked.length, 3);
});
