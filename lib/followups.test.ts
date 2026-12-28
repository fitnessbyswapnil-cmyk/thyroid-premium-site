/**
 * lib/followups.ts: when a follow-up is due, every stop and skip both ways,
 * the window and template choice, the overlap with his tap, the words held to
 * the template docs, the "not interested" matcher, and the claim that keeps
 * one follow-up from going twice (real SQL on node:sqlite).
 * Made-up people only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  FOLLOWUP_BODIES,
  FOLLOWUP_CLAIMS_DDL,
  MAX_SEND_ATTEMPTS,
  ROUND_GAP_MS,
  SAME_ROUND_SLACK_MS,
  callAnchorFor,
  claimFollowup,
  decideFollowup,
  dueFollowup,
  followupTemplate,
  followupText,
  isNotInterested,
  markFollowupSent,
  peopleFromSheet,
  releaseFollowup,
  standingStop,
  threadOf,
  type FollowupFacts,
} from "./followups.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";
import { FOLLOW_UP_DAYS } from "./next-action.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** 19:00 IST on 10 Dec 2026: her call, and (in these tests) the anchor. */
const ANCHOR = Date.parse("2026-12-10T13:30:00Z");
/** IST midnight starting 11, 13 and 17 Dec. */
const DAY1 = Date.parse("2026-12-10T18:30:00Z");
const DAY3 = DAY1 + 2 * DAY;
const DAY7 = DAY1 + 6 * DAY;
/** 10:30 IST on day 1. */
const NOW = DAY1 + 10.5 * HOUR;
const LINK = "https://payments.cashfree.com/links/aaaaaaaa";
const PHONE = "9999900001";

const facts = (o: Partial<FollowupFacts> = {}): FollowupFacts => ({
  name: "test lead",
  paid: false,
  partPaid: false,
  optedOut: false,
  cancelled: false,
  bookedAgain: false,
  anchorAt: ANCHOR,
  link: LINK,
  marks: {},
  // She wrote two hours ago: her window is open.
  thread: { inbound: [{ at: NOW - 2 * HOUR, text: "Thank you" }], lastManualOut: 0, windowOpen: true },
  templateApproved: false,
  capped: false,
  ...o,
});
const reasonOf = (f: FollowupFacts, now = NOW) => {
  const d = decideFollowup(f, now);
  return d.send ? "send" : d.reason;
};
const shut = { inbound: [], lastManualOut: 0, windowOpen: false };

// ── When ─────────────────────────────────────────────────────────────────────

test("day 1, 3 and 7 fall on their own IST day after the anchor's day, and only on it", () => {
  assert.equal(dueFollowup(ANCHOR, DAY1 - 1), null, "the evening of the call");
  assert.deepEqual(dueFollowup(ANCHOR, DAY1), { n: 1, day: 1, at: DAY1 });
  assert.deepEqual(dueFollowup(ANCHOR, DAY1 + DAY - 1), { n: 1, day: 1, at: DAY1 });
  assert.equal(dueFollowup(ANCHOR, DAY1 + DAY), null, "day 2: a missed day 1 is not sent late");
  assert.deepEqual(dueFollowup(ANCHOR, DAY3 + 12 * HOUR), { n: 2, day: 3, at: DAY3 });
  assert.equal(dueFollowup(ANCHOR, DAY3 + DAY + HOUR), null);
  assert.deepEqual(dueFollowup(ANCHOR, DAY7 + 3 * HOUR), { n: 3, day: 7, at: DAY7 });
  assert.equal(dueFollowup(ANCHOR, DAY7 + DAY), null, "nothing after day 7");
  assert.equal(dueFollowup(Number.NaN, NOW), null);
  // A late-evening anchor still counts from its own IST day.
  assert.deepEqual(dueFollowup(DAY1 - 5 * MIN, DAY1 + HOUR), { n: 1, day: 1, at: DAY1 });
});

test("the follow-ups are the entries of FOLLOW_UP_DAYS: entry i is follow-up i + 1, due on its day and no other", () => {
  const days: readonly number[] = FOLLOW_UP_DAYS;
  const last = days[days.length - 1];
  for (let d = 0; d <= last + 2; d++) {
    const dayStart = DAY1 + (d - 1) * DAY;
    const i = days.indexOf(d);
    assert.deepEqual(dueFollowup(ANCHOR, dayStart + 12 * HOUR), i < 0 ? null : { n: i + 1, day: d, at: dayStart }, `day ${d}`);
  }
  assert.deepEqual(Object.keys(FOLLOWUP_BODIES).map(Number), [...days], "one wording per day in the list");
});

// ── The window and the template ──────────────────────────────────────────────

test("window open: the session text, with the template as the fallback only when it is approved", () => {
  const open = decideFollowup(facts(), NOW);
  assert.ok(open.send);
  assert.equal(open.plan.via, "session");
  assert.equal(open.plan.text, followupText(1, "test lead", LINK));
  assert.equal(open.plan.template, null, "not approved: no fallback");
  assert.deepEqual({ n: open.plan.n, day: open.plan.day, dueAt: open.plan.dueAt }, { n: 1, day: 1, dueAt: DAY1 });

  const approved = decideFollowup(facts({ templateApproved: true }), NOW);
  assert.ok(approved.send);
  assert.equal(approved.plan.via, "session", "inside her window the session text always wins");
  assert.deepEqual(approved.plan.template, { name: "followup_day1_v1", params: ["Test", LINK] });
});

test("window shut: the approved template, else nothing; a #131049 hold stops the template", () => {
  const tpl = decideFollowup(facts({ thread: shut, templateApproved: true }), DAY3 + 10 * HOUR);
  assert.ok(tpl.send);
  assert.equal(tpl.plan.via, "template");
  assert.deepEqual(tpl.plan.template, { name: "followup_day3_v1", params: ["Test", LINK] });
  assert.equal(reasonOf(facts({ thread: shut })), "window_closed");
  assert.equal(reasonOf(facts({ thread: shut, templateApproved: true, capped: true })), "capped");
  // The hold is on marketing templates only: inside her window the session text still goes.
  assert.equal(reasonOf(facts({ capped: true, templateApproved: true })), "send");
});

test("no link for her price, no follow-up; no anchor, no follow-up", () => {
  assert.equal(reasonOf(facts({ link: null })), "no_link");
  assert.equal(reasonOf(facts({ anchorAt: null })), "no_anchor");
  assert.equal(reasonOf(facts(), DAY1 + DAY + HOUR), "not_due");
});

// ── The stops, both ways ─────────────────────────────────────────────────────

test("every stop, both ways: paid, STOP, cancelled, another call booked", () => {
  const cases = [
    ["paid", { paid: true }],
    ["part_paid", { partPaid: true }],
    ["opted_out", { optedOut: true }],
    ["cancelled", { cancelled: true }],
    ["booked_again", { bookedAgain: true }],
  ] as const;
  for (const [reason, patch] of cases) {
    assert.equal(reasonOf(facts(patch)), reason, `${reason}: stopped`);
    assert.equal(standingStop({ paid: false, partPaid: false, optedOut: false, cancelled: false, bookedAgain: false, ...patch }), reason);
    // The template path is stopped the same way.
    assert.equal(reasonOf(facts({ ...patch, thread: shut, templateApproved: true })), reason);
  }
  assert.equal(reasonOf(facts()), "send", "none of them: it goes");
  assert.equal(standingStop({ paid: false, partPaid: false, optedOut: false, cancelled: false, bookedAgain: false }), null);
});

test("a 'not interested' reply stops the round; one from an earlier round, or a plain reply, does not", () => {
  const said = (text: string, at: number) => facts({ thread: { inbound: [{ at, text }], lastManualOut: 0, windowOpen: true } });
  assert.equal(reasonOf(said("Sorry, I am not interested", NOW - HOUR)), "not_interested");
  assert.equal(reasonOf(said("not interested", ANCHOR - SAME_ROUND_SLACK_MS + MIN)), "not_interested", "right after the call counts");
  assert.equal(reasonOf(said("not interested", ANCHOR - 9 * DAY)), "send", "an earlier round's no is not this round's");
  assert.equal(reasonOf(said("I will discuss with my husband and tell you", NOW - HOUR)), "send");
  // Any of her messages this round counts, not only the latest.
  const later = facts({
    thread: {
      inbound: [{ at: NOW - 20 * HOUR, text: "No thanks" }, { at: NOW - HOUR, text: "ok" }],
      lastManualOut: 0,
      windowOpen: true,
    },
  });
  assert.equal(reasonOf(later), "not_interested");
});

test("the 'not interested' matcher, both ways", () => {
  for (const yes of [
    "Not interested",
    "I'm not interested right now, sorry",
    "no thanks",
    "No thank you sir",
    "not now",
    "Abhi nahi",
    "mujhe nahi chahiye",
    "I can't afford it",
    "We have decided not to go ahead",
    "This is not for me.",
    "I won't join",
    "NOT INTRESTED!!",
  ]) {
    assert.equal(isNotInterested(yes), true, yes);
  }
  for (const no of [
    "I am interested",
    "Very interested, what are the next steps?",
    "Thank you",
    "Can I pay next week?",
    "Is it okay if my husband joins now",
    "nothing now, will update",
    "I cannot stop eating sweets",
    "",
  ]) {
    assert.equal(isNotInterested(no), false, no);
  }
  assert.equal(isNotInterested(null), false);
});

// ── His tap and this job never both send ─────────────────────────────────────

test("his tap: the followup_<n> mark for this round means it went; an earlier round's mark does not", () => {
  const mark = (at: number) => facts({ marks: { followup_1: { at } } });
  assert.equal(reasonOf(mark(DAY1 + HOUR)), "already_sent", "his tap this morning");
  assert.equal(reasonOf(mark(ANCHOR - 2 * HOUR)), "already_sent", "his pay-link tap during the call");
  assert.equal(reasonOf(mark(ANCHOR - 9 * DAY)), "send", "a mark from an earlier call");
  // Each follow-up has its own mark.
  assert.equal(reasonOf(facts({ marks: { followup_1: { at: DAY1 + HOUR } } }), DAY3 + HOUR), "send");
  assert.equal(reasonOf(facts({ marks: { followup_2: { at: DAY3 + HOUR } } }), DAY3 + 2 * HOUR), "already_sent");
});

test("a message he typed to her since it fell due counts as the follow-up; one before does not", () => {
  const typed = (at: number) => facts({ thread: { inbound: [{ at: NOW - 2 * HOUR, text: "Thank you" }], lastManualOut: at, windowOpen: true } });
  assert.equal(reasonOf(typed(DAY1 + 9 * HOUR)), "wrote_by_hand");
  assert.equal(reasonOf(typed(DAY1 - HOUR)), "send");
});

// ── The words ────────────────────────────────────────────────────────────────

/** The fenced block under "## Body (exact)". */
function bodyOf(doc: string): string {
  const m = doc.match(/## Body \(exact\)\s*\n```text\n([\s\S]*?)\n```/);
  assert.ok(m, "no ## Body (exact) block");
  return m[1];
}

test("the words are the template docs' bodies, character for character", () => {
  for (const day of [1, 3, 7] as const) {
    const doc = read(`docs/templates/followup_day${day}_v1.md`);
    assert.equal(FOLLOWUP_BODIES[day], bodyOf(doc), `docs/templates/followup_day${day}_v1.md and FOLLOWUP_BODIES[${day}] differ`);
    assert.match(doc, /\| Body parameters \| 2 \|/);
    assert.doesNotMatch(doc, /Never automatically/, `${day}: the doc still says it is never automatic`);
    assert.match(doc, /followups_auto/);
  }
});

test("the text: her first name capitalised, the link on its own line, no pattern read from a name", () => {
  const t = followupText(1, "test lead", LINK);
  assert.ok(t.startsWith("Hi Test, Swapnil here."));
  assert.ok(t.includes(`\n${LINK}\n`));
  assert.doesNotMatch(t, /\{\{\d\}\}/);
  assert.ok(followupText(2, "", LINK).startsWith("Hi there, Swapnil here. Many women"));
  assert.ok(followupText(3, "$& x", LINK).startsWith("Hi $&, Swapnil here. This is my last message"));
  assert.deepEqual(followupTemplate(3, "test lead", LINK), { name: "followup_day7_v1", params: ["Test", LINK] });
});

// ── The Leads sheet ──────────────────────────────────────────────────────────

const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "Booking Status", "Session Date", "", "Closed ₹", "Paid Amount", "Programme Value"];
const row = (o: { name?: string; phone?: string; status?: string; date?: string; time?: string; closed?: string; paid?: string; value?: string }) => [
  "2026-12-01T10:00:00Z",
  "lead_1",
  o.name ?? "Test Lead",
  o.phone ?? PHONE,
  "lead@example.com",
  o.status ?? "Booked",
  o.date ?? "2026-12-10",
  o.time ?? "19:00",
  o.closed ?? "",
  o.paid ?? "",
  o.value ?? "",
];

test("the sheet: one person per number, her latest past call, and the facts that stop her", () => {
  const [p] = peopleFromSheet({ header: HEADER, rows: [row({})] }, NOW);
  assert.deepEqual(p, { phone10: PHONE, name: "Test Lead", email: "lead@example.com", sessionAt: ANCHOR, paid: false, partPaid: false, cancelled: false, bookedAgain: false });

  // A programme sale on ANY of her rows; a ₹299 consult is not one.
  const paid = peopleFromSheet({ header: HEADER, rows: [row({}), row({ date: "", paid: "20000" })] }, NOW);
  assert.equal(paid[0].paid, true);
  assert.equal(peopleFromSheet({ header: HEADER, rows: [row({ paid: "299" })] }, NOW)[0].paid, false);
  assert.equal(peopleFromSheet({ header: HEADER, rows: [row({ closed: "₹25,000" })] }, NOW)[0].paid, true);
  assert.equal(peopleFromSheet({ header: HEADER, rows: [row({ closed: "₹1" })] }, NOW)[0].paid, true, "a sale marked at any amount stops the messages");
  for (const [cell, partPaid] of [["299", false], ["1999", false], ["2000", true], ["₹12,000", true]] as const) {
    assert.equal(peopleFromSheet({ header: HEADER, rows: [row({ paid: cell })] }, NOW)[0].partPaid, partPaid, cell);
  }

  assert.equal(peopleFromSheet({ header: HEADER, rows: [row({ status: "Cancelled" })] }, NOW)[0].cancelled, true);
  // Another booking ahead, not cancelled: she is booked again. A cancelled one ahead is not.
  const again = peopleFromSheet({ header: HEADER, rows: [row({}), row({ date: "2026-12-14", time: "18:00" })] }, NOW);
  assert.equal(again.length, 1);
  assert.equal(again[0].bookedAgain, true);
  const cancelledAhead = peopleFromSheet({ header: HEADER, rows: [row({}), row({ date: "2026-12-14", status: "Cancelled" })] }, NOW);
  assert.equal(cancelledAhead[0].bookedAgain, false);

  // The same woman written as a float or with +91 is one person.
  assert.equal(peopleFromSheet({ header: HEADER, rows: [row({ phone: `${PHONE}.0` }), row({ phone: `+91 ${PHONE}`, date: "2026-12-09" })] }, NOW).length, 1);
});

test("the sheet: nobody whose call is older than 14 days, still ahead, foreign, or when the column is missing", () => {
  assert.deepEqual(peopleFromSheet({ header: HEADER, rows: [row({ date: "2026-11-20" })] }, NOW), []);
  assert.deepEqual(peopleFromSheet({ header: HEADER, rows: [row({ date: "2026-12-12" })] }, NOW), []);
  assert.deepEqual(peopleFromSheet({ header: HEADER, rows: [row({ phone: "+1 415 555 0100" })] }, NOW), []);
  assert.deepEqual(peopleFromSheet({ header: HEADER.map((h) => (h === "Session Date" ? "Slot" : h)), rows: [row({})] }, NOW), []);
});

// ── The anchor until the roadmap reader is connected ─────────────────────────

test("the call anchor: her latest attended call where a price was named, and the amount agreed first", () => {
  const call = (o: Partial<{ phone: string; occurredAt: string; attended: string; pricePitched: string; amountAgreed: string }>) => ({
    phone: `91${PHONE}`,
    occurredAt: new Date(ANCHOR).toISOString(),
    attended: "Y",
    pricePitched: "25000",
    amountAgreed: "",
    ...o,
  });
  assert.deepEqual(callAnchorFor([call({})], PHONE, NOW), { at: ANCHOR, amount: 25000 });
  assert.deepEqual(callAnchorFor([call({ amountAgreed: "20000" })], PHONE, NOW), { at: ANCHOR, amount: 20000 });
  assert.equal(callAnchorFor([call({ attended: "N" })], PHONE, NOW), null, "a no-show");
  assert.equal(callAnchorFor([call({ attended: "" })], PHONE, NOW), null, "attendance unknown");
  assert.equal(callAnchorFor([call({ pricePitched: "" })], PHONE, NOW), null, "no price named");
  assert.equal(callAnchorFor([call({ occurredAt: new Date(NOW - 20 * DAY).toISOString() })], PHONE, NOW), null);
  assert.equal(callAnchorFor([call({ phone: "9999900002" })], PHONE, NOW), null);
  const later = ANCHOR + DAY;
  assert.deepEqual(callAnchorFor([call({}), call({ occurredAt: new Date(later).toISOString(), pricePitched: "30000" })], PHONE, NOW + DAY), { at: later, amount: 30000 });
});

// ── Her thread ───────────────────────────────────────────────────────────────

test("her thread: her messages, the last one a person typed (never a template or a failure), and her window", () => {
  const ts = (t: number) => new Date(t).toISOString();
  const t = threadOf(
    [
      { ts: ts(NOW - 3 * HOUR), phone: `91${PHONE}`, direction: "in", text: "Hello" },
      { ts: ts(NOW - 2 * HOUR), phone: `91${PHONE}`, direction: "out", text: "Hi, happy to help" },
      { ts: ts(NOW - HOUR), phone: `91${PHONE}`, direction: "out", text: "[followup_day1_v1] Hi Test" },
      { ts: ts(NOW - 30 * MIN), phone: `91${PHONE}`, direction: "out", text: "[delivery failed] (#131049)" },
      { ts: ts(NOW - 10 * MIN), phone: "919999900002", direction: "in", text: "someone else" },
    ],
    PHONE,
    NOW,
  );
  assert.deepEqual(t, { inbound: [{ at: NOW - 3 * HOUR, text: "Hello" }], lastManualOut: NOW - 2 * HOUR, windowOpen: true });
  assert.equal(threadOf([{ ts: ts(NOW - 25 * HOUR), phone: PHONE, direction: "in", text: "Hello" }], PHONE, NOW).windowOpen, false);
});

// ── The claim ────────────────────────────────────────────────────────────────

const norm = (sql: string) => sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").replace(/\s*;\s*/g, ";").replace(/;$/, "").trim();

test("the lazy DDL and migrations/0034 describe the same table", () => {
  assert.equal(norm(FOLLOWUP_CLAIMS_DDL), norm(read("migrations/0034_followup_claims.sql")));
});

test("one claim per woman and day: a retry never sends twice, a refusal frees it, at most three tries", async () => {
  const { db, sql } = sqliteD1();
  const c = { key: "k_aaaa", day: 1 as const, anchorAt: ANCHOR, now: NOW };
  assert.equal(await claimFollowup(db, c), true, "first claim");
  assert.equal(await claimFollowup(db, { ...c, now: NOW + 5 * MIN }), false, "in progress or unknown: never again");
  assert.equal(await claimFollowup(db, { ...c, day: 3 }), true, "another day is its own claim");
  assert.equal(await claimFollowup(db, { ...c, key: "k_bbbb" }), true, "another woman is her own claim");

  // WhatsApp refused it: freed for a later poll, up to MAX_SEND_ATTEMPTS in all.
  await releaseFollowup(db, c.key, 1);
  assert.equal(await claimFollowup(db, c), true, "second try");
  await releaseFollowup(db, c.key, 1);
  assert.equal(await claimFollowup(db, c), true, "third try");
  await releaseFollowup(db, c.key, 1);
  assert.equal(MAX_SEND_ATTEMPTS, 3);
  assert.equal(await claimFollowup(db, c), false, "no fourth try");

  // Sent: never again this round, and a release cannot undo it.
  await markFollowupSent(db, "k_bbbb", 1, { now: NOW, via: "session" });
  await releaseFollowup(db, "k_bbbb", 1);
  assert.equal(await claimFollowup(db, { ...c, key: "k_bbbb", anchorAt: ANCHOR + 2 * HOUR }), false, "a shifted anchor is the same round");
  const rowB = sql.prepare("SELECT sent_at, via, attempts FROM followup_claims WHERE phone_key = 'k_bbbb' AND day = 1").get() as Record<string, unknown>;
  assert.deepEqual({ ...rowB }, { sent_at: NOW, via: "session", attempts: 1 });

  // A new call's round, past the gap, starts fresh.
  const next = { ...c, key: "k_bbbb", anchorAt: ANCHOR + ROUND_GAP_MS + HOUR, now: NOW + ROUND_GAP_MS + 2 * HOUR };
  assert.equal(await claimFollowup(db, next), true);
  const fresh = sql.prepare("SELECT sent_at, via, attempts, anchor_at FROM followup_claims WHERE phone_key = 'k_bbbb' AND day = 1").get() as Record<string, unknown>;
  assert.deepEqual({ ...fresh }, { sent_at: null, via: null, attempts: 1, anchor_at: next.anchorAt });

  // No name, number or words in the table.
  const cols = (sql.prepare("PRAGMA table_info(followup_claims)").all() as { name: string }[]).map((r) => r.name);
  assert.deepEqual(cols, ["phone_key", "day", "anchor_at", "claimed_at", "sent_at", "via", "attempts"]);
});

test("two claims at the same moment: exactly one wins", async () => {
  const { db } = sqliteD1();
  const c = { key: "k_cccc", day: 7 as const, anchorAt: ANCHOR, now: DAY7 + HOUR };
  const won = await Promise.all([claimFollowup(db, c), claimFollowup(db, c), claimFollowup(db, c)]);
  assert.equal(won.filter(Boolean).length, 1);
});
