/**
 * The payment-link step on her journey card, in two (LEG-04): the ask to
 * accept the Terms while there is no I AGREE on record, the link once there
 * is. lib/next-action decides; this file holds it both ways, and holds the
 * wiring of the two screens that build cards. Kept apart from
 * lib/next-action.test.ts so that file changes by one line only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildCard, cardCounts, factsOf, sendPath, type CardFacts, type InboxStats } from "./next-action.ts";
import { ACTION_LABEL, journeysOf, type ActionItem } from "./journey.ts";
import { TERMS_ASK_LABEL, TERMS_PAGE_URL, termsAskText } from "./terms-agree.ts";
import type { Dataset, LeadRecord } from "./metrics.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

// Tue 10 Nov 2026, 14:00 IST.
const NOW = Date.parse("2026-11-10T08:30:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const iso = (t: number) => new Date(t).toISOString();
const PHONE = "9999900001";
const LINK = "https://payments.cashfree.com/links/test-link-0001";

const inbox = (o: Partial<InboxStats> = {}): InboxStats => ({ lastIn: 0, lastOut: 0, lastManualOut: 0, lastFailed: 0, lastReminder: 0, ...o });
const agreedItem: ActionItem = {
  personId: `p:${PHONE}`,
  name: "Test Lead",
  phone: PHONE,
  leadRow: 5,
  bookingUid: "b1",
  kind: "agreed_unpaid",
  label: ACTION_LABEL.agreed_unpaid,
  since: iso(NOW - HOUR),
  waitMin: 60,
  overdue: false,
  tone: "amber",
};

/** She said yes on a call three hours ago, was quoted a price, has not paid. Her window is open. */
function saidYes(o: Partial<CardFacts> = {}): CardFacts {
  const start = NOW - 3 * HOUR;
  return {
    key: `p:${PHONE}`,
    name: "Test Lead",
    phone: PHONE,
    email: "lead@example.com",
    stage: "pitched",
    reached: Object.fromEntries(["new", "booked", "attended", "pitched"].map((s) => [s, { at: iso(NOW - 5 * DAY), inferred: false }])),
    firstLeadAt: iso(NOW - 5 * DAY),
    booking: { uid: "b1", startAt: iso(start), createdAt: iso(NOW - 2 * DAY), cancelled: false },
    call: { attended: true, occurredAt: iso(start), pricePitched: 20000, amountAgreed: null, namedPrice: false },
    won: false,
    agreedButUnpaid: true,
    report: null,
    marks: { notes_made: { at: start, url: "" }, summary_sent: { at: start + 70 * MIN, url: "" } },
    inbox: inbox({ lastIn: NOW - HOUR }),
    action: agreedItem,
    queueIndex: 0,
    draft: null,
    payLink: LINK,
    templates: { followups: false, reminder: false },
    paidAsk: null,
    badge: null,
    ...o,
  };
}

// ── The step, both ways ─────────────────────────────────────────────────────

test("no I AGREE on record: the draft is the ask, with the Terms page and no payment link", () => {
  const c = buildCard(saidYes(), NOW);
  assert.equal(c.primary?.id, "pay_link", "the same step on the card");
  assert.equal(c.primary?.kind, "message");
  assert.equal(c.primary?.label, TERMS_ASK_LABEL);
  assert.equal(c.primary?.queueKind, "agreed_unpaid");
  assert.equal(c.primary?.reason, ACTION_LABEL.agreed_unpaid);
  const text = c.primary!.send!.text;
  assert.equal(text, termsAskText());
  assert.ok(text.includes("Reply I AGREE"));
  assert.ok(text.includes(TERMS_PAGE_URL));
  assert.ok(!text.includes(LINK), "never her payment link");
  assert.doesNotMatch(text, /cashfree|cfre\.in/i);
  assert.doesNotMatch(text, /₹|20,000|20000/, "never the amount");
  assert.ok(decodeURIComponent(c.primary!.send!.wa).includes("Reply I AGREE"), "the phone path carries the same ask");
  assert.ok(!decodeURIComponent(c.primary!.send!.wa).includes(LINK));
  assert.equal(c.status.label, "Agreed, not paid");
});

test("I AGREE on record: the draft is the payment link, and not the ask", () => {
  const c = buildCard(saidYes({ termsAccepted: true }), NOW);
  assert.equal(c.primary?.id, "pay_link");
  assert.equal(c.primary?.label, "Send payment link");
  assert.equal(c.primary?.mark, "followup_1");
  const text = c.primary!.send!.text;
  assert.ok(text.includes(LINK));
  assert.ok(!text.includes("Reply I AGREE"));
  assert.ok(!text.includes(TERMS_PAGE_URL));
  assert.equal(c.primary?.note, undefined);
});

test("termsAccepted false is the same as absent: the ask", () => {
  assert.equal(buildCard(saidYes({ termsAccepted: false }), NOW).primary?.label, TERMS_ASK_LABEL);
});

// ── What the ask records, and what it must not ──────────────────────────────

test("the ask records terms_ask, never followup_1: sending it does not start the follow-ups or skip the link", () => {
  const asked = buildCard(saidYes(), NOW);
  assert.equal(asked.primary?.mark, "terms_ask");
  // He has asked, she has not replied: the step is still the ask, and the line says so.
  const waiting = buildCard(saidYes({ marks: { ...saidYes().marks, terms_ask: { at: NOW - 30 * MIN, url: "" } } }), NOW);
  assert.equal(waiting.primary?.label, TERMS_ASK_LABEL);
  assert.equal(waiting.primary?.note, "You have asked her. Her payment link shows here after she replies I AGREE.");
  assert.ok(!waiting.primary!.send!.text.includes(LINK));
  // Days later, still no reply: no follow-up carrying the link slips in ahead of her acceptance.
  const later = buildCard(saidYes({ marks: { ...saidYes().marks, terms_ask: { at: NOW - 30 * MIN, url: "" } } }), NOW + 3 * DAY);
  assert.notEqual(later.primary?.id, "followup");
  for (const a of [later.primary, ...later.secondary]) assert.ok(!a?.send?.text.includes(LINK), "no draft on the card carries the link");
  // She agrees: the link is next, and it is follow-up 1 as before.
  const agreed = buildCard(saidYes({ termsAccepted: true, marks: { ...saidYes().marks, terms_ask: { at: NOW - 30 * MIN, url: "" } } }), NOW);
  assert.equal(agreed.primary?.label, "Send payment link");
  assert.equal(agreed.primary?.mark, "followup_1");
});

test("an ask sent for an earlier call does not count as asked for this one", () => {
  const start = NOW - 3 * HOUR;
  const c = buildCard(saidYes({ marks: { ...saidYes().marks, terms_ask: { at: start - 20 * DAY, url: "" } } }), NOW);
  assert.equal(c.primary?.note, "Her payment link shows here after she replies I AGREE.");
});

test("the line under the ask says what a shut window means for her reply", () => {
  const open = buildCard(saidYes(), NOW);
  assert.equal(open.primary?.note, "Her payment link shows here after she replies I AGREE.");
  assert.equal(sendPath(open.primary!.send!), "session", "window open: it goes from the business number");
  const shut = buildCard(saidYes({ inbox: inbox({ lastIn: NOW - 2 * DAY }) }), NOW);
  assert.equal(sendPath(shut.primary!.send!), "phone", "no template exists for the ask");
  assert.equal(shut.primary?.send?.template, null);
  assert.equal(
    shut.primary?.note,
    "Her payment link shows here after she replies I AGREE. Her 24-hour window is shut, so this opens WhatsApp on your phone. Her I AGREE is recorded only when it reaches the business number.",
  );
});

test("once the link has gone (followup_1), the step is over whether or not she agreed", () => {
  const start = NOW - 3 * HOUR;
  const sent = { ...saidYes().marks, followup_1: { at: start + 2 * HOUR, url: "" } };
  for (const termsAccepted of [true, false]) {
    const c = buildCard(saidYes({ termsAccepted, marks: sent }), NOW);
    assert.notEqual(c.primary?.id, "pay_link");
  }
});

test("a woman who is not at the payment step never gets the ask", () => {
  const followUp = buildCard(saidYes({ agreedButUnpaid: false, action: { ...agreedItem, kind: "follow_up", label: ACTION_LABEL.follow_up } }), NOW + DAY);
  for (const a of [followUp.primary, ...followUp.secondary]) assert.notEqual(a?.label, TERMS_ASK_LABEL);
  const won = buildCard(saidYes({ won: true, stage: "won", agreedButUnpaid: false, action: null, queueIndex: -1 }), NOW);
  for (const a of [won.primary, ...won.secondary]) assert.notEqual(a?.label, TERMS_ASK_LABEL);
});

test("the count of follow-ups due still counts her, on either half of the step", () => {
  const ask = buildCard(saidYes(), NOW);
  const link = buildCard(saidYes({ termsAccepted: true }), NOW);
  assert.equal(cardCounts([ask], NOW).followUpsDue, 1);
  assert.equal(cardCounts([link], NOW).followUpsDue, 1);
});

// ── From the desk's read to the card ────────────────────────────────────────

test("factsOf: her number in the accepted set is the fact; another number, or no set, is not", () => {
  // A made-up woman the one test rule (lib/metrics isTestIdentity) lets through.
  const hers = "9000000301";
  const lead: LeadRecord = {
    row: 2, createdAt: iso(NOW - 2 * DAY), name: "Anita Rao", phone: `+91 ${hers}`, email: "", paid: false, paidAmount: null,
    paidAt: "", closedAmt: null, closedAt: "", programmeValue: null, programmeCollected: null,
  };
  const data: Dataset = { leads: [lead], bookings: [], calls: [] };
  const [j] = journeysOf(data, { now: NOW });
  assert.ok(j, "one journey");
  assert.equal(factsOf(j, { now: NOW, termsAccepted: new Set([hers]) }).termsAccepted, true);
  assert.equal(factsOf(j, { now: NOW, termsAccepted: new Set([PHONE]) }).termsAccepted, undefined);
  assert.equal(factsOf(j, { now: NOW, termsAccepted: new Set() }).termsAccepted, undefined);
  assert.equal(factsOf(j, { now: NOW }).termsAccepted, undefined, "a screen that did not ask counts nobody");
});

// ── Source text: the wiring ─────────────────────────────────────────────────

test("both screens that build cards read the acceptances once, for the women at the payment step only", () => {
  for (const [file, list] of [
    ["app/api/admin/today/route.ts", "J.journeys"],
    ["app/api/admin/crm/route.ts", "journeys"],
  ] as const) {
    const route = src(file);
    assert.match(route, /import \{ readPrePaymentAccepted \} from "@\/lib\/terms-agree-store";/, file);
    assert.ok(
      route.includes(`const termsAccepted = await readPrePaymentAccepted(${list}.filter((j) => j.agreedButUnpaid).map((j) => j.phone));`),
      `${file}: one awaited read, never a bare promise`,
    );
    assert.equal(route.split("readPrePaymentAccepted(").length - 1, 1, `${file}: read once`);
    assert.match(route, /\bnow(: nowMs)?,\n\s+termsAccepted,\n/, `${file}: handed to the card context`);
  }
});

test("lib/next-action: the ask sits inside the pay_link step, before the link is drafted", () => {
  const file = src("lib/next-action.ts");
  const step = file.indexOf('id: "pay_link",\n    build:');
  const gate = file.indexOf("if (!f.termsAccepted) {", step);
  const link = file.indexOf("payLinkText({ name: f.name, amount: quotedOf(f), link: f.payLink })", step);
  assert.ok(step > 0 && gate > step && link > gate, "the gate comes before the only place the link is drafted");
  assert.equal(file.split("payLinkText({").length - 1, 1, "the link is drafted in one place");
  assert.match(file.slice(gate, link), /mark: "terms_ask",/);
  assert.doesNotMatch(file.slice(gate, link), /followup_1|f\.payLink/);
});

test("his click on the ask can be recorded, and that record sends nothing", () => {
  const route = src("app/api/admin/journey-mark/route.ts");
  assert.match(route, /BY_HIS_CLICK: ReadonlySet<string> = new Set<MarkKind>\(\[[^\]]*"terms_ask",[^\]]*\]\);/);
  assert.doesNotMatch(route, /sendWhatsApp|sendCAPIEvent|send-template/);
});
