/**
 * lib/jobs/roadmap.test.ts — the roadmap job end to end on real SQLite, with
 * WhatsApp, the Calls tab, the Messages tab and the switches all faked.
 * Nothing here reaches a live service.
 * Run: node --test --experimental-strip-types lib/jobs/roadmap.test.ts
 *
 * Every person here is made up: "Lead One" on 9999900001 (a woman the mode
 * "on" covers), and "Test Owner" on 9999900009 (his own test number, set
 * through OWNER_TEST_PHONES for these tests only).
 */
import test from "node:test";
import { stopListOf } from "./types.ts";
import assert from "node:assert/strict";
import { sqliteD1 } from "../sqlite-d1.testkit.ts";
import { CONSENTS_DDL } from "../consent.ts";
import { defaultModes, type Modes } from "../send-modes.ts";
import { defaultFlags, type Flags } from "../automation-flags.ts";
import type { WhatsAppResult } from "../whatsapp.ts";
import type { D1Database } from "../ledger.ts";
import type { JobCtx } from "./types.ts";
import {
  confirmRoadmapPrice,
  ensureRoadmap,
  factsFromExtraction,
  listRoadmapHolds,
  phoneKeyOf,
  readRoadmap,
  readSentRoadmaps,
  saveRoadmapFacts,
} from "../roadmap.ts";
import { heldCalls, indianPhone10, leadsByPhone, runRoadmapJobs, typedPriceOf, type CallLike, type RoadmapJobDeps } from "./roadmap.ts";

const SAVED_OWNER_PHONES = process.env.OWNER_TEST_PHONES;
process.env.OWNER_TEST_PHONES = "9999900009";
test.after(() => {
  if (SAVED_OWNER_PHONES === undefined) delete process.env.OWNER_TEST_PHONES;
  else process.env.OWNER_TEST_PHONES = SAVED_OWNER_PHONES;
});

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 12, 8, 0); // 13:30 IST, inside sending hours
const CALL_AT = NOW - 3 * HOUR; // ended two hours ago
const LEAD = { name: "Lead One", phone: "9999900001", leadId: "dq_lead1" };
const OWNER = { name: "Test Owner", phone: "9999900009", leadId: "dq_owner" };
const LINKS = { "15000": "https://payments.cashfree.com/links/aaaaaaaaaa", "30000": "https://payments.cashfree.com/links/bbbbbbbbbb" };

const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "Paid", "Paid Amount", "Closed ₹", "Programme Value"];
const leadRow = (p: { name: string; phone: string; leadId: string }, paid = "") => [
  "2026-12-01",
  p.leadId,
  p.name,
  p.phone,
  "",
  paid ? "Y" : "",
  paid,
  "",
  "",
];

function call(p: { name: string; phone: string }, over: Partial<CallLike> = {}): CallLike {
  return {
    bookingUid: `bk_${p.phone}`,
    occurredAt: new Date(CALL_AT).toISOString(),
    name: p.name,
    email: "",
    phone: p.phone,
    attended: "Y",
    durationMin: "",
    pricePitched: "",
    extractedBy: "",
    ...over,
  };
}

type Sent = { kind: "text" | "template"; to: string; text?: string; params?: string[]; token?: string };

function harness(o: {
  calls: CallLike[];
  modes?: Partial<Modes>;
  flags?: Partial<Flags>;
  inbound?: string[]; // phones that wrote in the last hour (window open)
  rows?: string[][];
  optedOut?: string[];
  now?: number;
  dryRun?: boolean;
  budget?: number;
  textResult?: WhatsAppResult;
  templateResult?: WhatsAppResult;
}) {
  const store = sqliteD1({ schema: CONSENTS_DDL });
  const sent: Sent[] = [];
  const logged: string[] = [];
  let budget = o.budget ?? 10;
  let callsRead = 0;
  const deps: RoadmapJobDeps = {
    calls: async () => {
      callsRead++;
      return o.calls;
    },
    modes: async () => ({ ...defaultModes(), roadmap: "on", ...o.modes }),
    flags: async () => ({ ...defaultFlags(), ...o.flags }),
    links: async () => LINKS,
    messages: async () =>
      (o.inbound ?? []).map((phone) => ({ phone, direction: "in" as const, ts: new Date((o.now ?? NOW) - HOUR).toISOString() })),
    sendText: async (to, text) => {
      sent.push({ kind: "text", to, text });
      return o.textResult ?? { sent: true, messageId: "wamid.text" };
    },
    sendTemplate: async (to, params, token) => {
      sent.push({ kind: "template", to, params, token });
      return o.templateResult ?? { sent: true, messageId: "wamid.tpl" };
    },
    logOut: async (e) => {
      logged.push(e.text);
    },
  };
  const ctx = (over: Partial<JobCtx> = {}): JobCtx => ({
    now: o.now ?? NOW,
    dryRun: o.dryRun ?? false,
    takeSend: () => budget-- > 0,
    db: async () => store.db,
    sheet: { header: HEADER, rows: o.rows ?? [leadRow(LEAD), leadRow(OWNER)] },
    optedOut: stopListOf(o.optedOut ?? []),
    messagesOff: new Set(),
    ...over,
  });
  const consent = async (p: { phone: string; leadId: string }, granted: 0 | 1) =>
    store.sql
      .prepare("INSERT INTO consents (lead_id, phone_key, kind, wording_version, granted, at) VALUES (?, ?, 'call_recording', 'rec', ?, 't')")
      .run(p.leadId, await phoneKeyOf(p.phone), granted);
  const facts = (c: CallLike, x: Parameters<typeof factsFromExtraction>[0]) =>
    saveRoadmapFacts(store.db, { bookingUid: c.bookingUid, phone: c.phone, callAt: CALL_AT, facts: factsFromExtraction(x), now: NOW });
  return { store, sent, logged, deps, ctx, consent, facts, callsRead: () => callsRead };
}

const CLEAR = { programme_totals_quoted: [30000], price_clear: true, discount_offered: false, roadmap_extras_named: ["demo_videos"] };

// ── Pure pieces ──────────────────────────────────────────────────────────────

test("only a plainly Indian number is used", () => {
  assert.equal(indianPhone10("9999900001"), "9999900001");
  assert.equal(indianPhone10("+91 99999 00001"), "9999900001");
  assert.equal(indianPhone10("09999900001"), "9999900001");
  assert.equal(indianPhone10("+1 415 555 0100"), "");
  assert.equal(indianPhone10(""), "");
});

test("held calls: attended, with a booking uid and a time, once per booking; the end from the length", () => {
  const a = call(LEAD, { durationMin: "45" });
  const out = heldCalls([a, { ...a }, call(OWNER, { attended: "N" }), call(OWNER, { bookingUid: "" }), call(OWNER, { bookingUid: "x", occurredAt: "soon" })]);
  assert.equal(out.length, 1);
  assert.equal(out[0].endMs, CALL_AT + 45 * MIN);
  assert.equal(heldCalls([call(LEAD)])[0].endMs, CALL_AT + 60 * MIN);
});

test("a price typed on the desk counts only when no reader filled the row", () => {
  assert.equal(typedPriceOf({ pricePitched: "₹25,000", extractedBy: "" }), 25000);
  assert.equal(typedPriceOf({ pricePitched: "30000", extractedBy: "claude-opus-5" }), null);
  assert.equal(typedPriceOf({ pricePitched: "", extractedBy: "" }), null);
});

test("leads by phone: every lead id, and a programme payment on any row", () => {
  const m = leadsByPhone({
    header: HEADER,
    rows: [leadRow(LEAD), [...leadRow({ ...LEAD, leadId: "dq_lead2" })], leadRow(OWNER, "299"), leadRow({ ...OWNER, leadId: "x" }, "30000")],
  });
  assert.deepEqual(m.get(LEAD.phone)?.leadIds, ["dq_lead1", "dq_lead2"]);
  assert.equal(m.get(LEAD.phone)?.paid, false);
  assert.equal(m.get(OWNER.phone)?.paid, true);
  assert.equal(leadsByPhone({ header: ["Name"], rows: [["x"]] }).size, 0);
});

// ── The job ──────────────────────────────────────────────────────────────────

test("clear price, consent given, window open: the free-form message with her link goes once", async () => {
  const c = call(LEAD);
  const h = harness({ calls: [c], inbound: [LEAD.phone] });
  await h.consent(LEAD, 1);
  await h.facts(c, CLEAR);

  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.equal(r.error, undefined);
  assert.equal(r.sent, 1);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].kind, "text");
  assert.equal(h.sent[0].to, "919999900001");
  const row = (await readRoadmap(h.store.db, c.bookingUid))!;
  assert.ok(h.sent[0].text?.includes(`/r/${row.token}`));
  assert.match(h.sent[0].text ?? "", /^Hi Lead, thank you/);
  assert.equal(h.logged.length, 1);
  assert.equal(row.status, "sent");
  assert.equal(row.price, 30000);
  assert.equal(row.priced_by, "auto");
  assert.equal(row.sent_via, "session");
  assert.equal(row.extras, JSON.stringify(["demo_videos"]));
  assert.equal((await readSentRoadmaps(h.store.db, 0)).length, 1);

  const again = await runRoadmapJobs(h.ctx({ now: NOW + 10 * MIN }), h.deps);
  assert.equal(again.sent, 0);
  assert.equal(again.skipped.already_sent, 1);
  assert.equal(h.sent.length, 1);
});

test("window shut: the template once approved, with her first name, the call date and her token", async () => {
  const c = call(LEAD);
  const h = harness({ calls: [c], flags: { roadmap_template_approved: true } });
  await h.consent(LEAD, 1);
  await h.facts(c, CLEAR);
  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.equal(r.sent, 1);
  const row = (await readRoadmap(h.store.db, c.bookingUid))!;
  assert.deepEqual(h.sent, [{ kind: "template", to: "919999900001", params: ["Lead", "12 December"], token: row.token }]);
  assert.equal(row.sent_via, "template");
  assert.equal(h.logged.length, 0, "the template logs itself");
});

test("window shut, template not approved: it waits on the desk with her link, and goes when she writes", async () => {
  const c = call(LEAD);
  const h = harness({ calls: [c] });
  await h.consent(LEAD, 1);
  await h.facts(c, CLEAR);
  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.equal(r.sent, 0);
  assert.equal(r.skipped.window_closed, 1);
  assert.equal(h.sent.length, 0);
  const holds = await listRoadmapHolds(h.store.db, NOW);
  assert.equal(holds.length, 1);
  assert.equal(holds[0].kind, "waiting");
  assert.equal(holds[0].reason, "window_closed");
  assert.match(holds[0].url ?? "", /\/r\/[A-Za-z0-9_-]{43}$/);

  const h2 = { ...h, deps: { ...h.deps, messages: async () => [{ phone: LEAD.phone, direction: "in" as const, ts: new Date(NOW).toISOString() }] } };
  const r2 = await runRoadmapJobs(h.ctx({ now: NOW + 5 * MIN }), h2.deps);
  assert.equal(r2.sent, 1);
  assert.equal(h.sent[0].kind, "text");
  assert.deepEqual(await listRoadmapHolds(h.store.db, NOW), []);
});

test("no recording consent: held for his price tap with the price he typed; his tap sends it on the next poll", async () => {
  const c = call(LEAD, { pricePitched: "30000" });
  const h = harness({ calls: [c], inbound: [LEAD.phone] });
  await h.consent(LEAD, 0);
  await h.facts(c, CLEAR); // even if a reading exists, it is not used

  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.equal(r.sent, 0);
  assert.equal(r.skipped.held_no_consent, 1);
  let holds = await listRoadmapHolds(h.store.db, NOW);
  assert.deepEqual(holds.map((x) => [x.kind, x.reason, x.suggested]), [["confirm_price", "no_consent", 30000]]);
  assert.equal((await readRoadmap(h.store.db, c.bookingUid))?.extras, "[]", "no extras without consent");

  // A second poll writes nothing new.
  const writes = h.store.writes();
  await runRoadmapJobs(h.ctx({ now: NOW + 5 * MIN }), h.deps);
  assert.equal(h.store.writes(), writes);

  assert.deepEqual(await confirmRoadmapPrice(h.store.db, c.bookingUid, 30000, NOW + 6 * MIN), { ok: true });
  const r2 = await runRoadmapJobs(h.ctx({ now: NOW + 10 * MIN }), h.deps);
  assert.equal(r2.sent, 1);
  holds = await listRoadmapHolds(h.store.db, NOW);
  assert.deepEqual(holds, []);
  assert.equal((await readRoadmap(h.store.db, c.bookingUid))?.priced_by, "owner");
});

test("the fake calls: a discount said, no price, two prices all wait; a clear one goes", async () => {
  const calls = {
    discount: call({ name: "Lead Two", phone: "9999900002" }),
    none: call({ name: "Lead Three", phone: "9999900003" }),
    two: call({ name: "Lead Four", phone: "9999900004" }),
    clear: call(LEAD),
  };
  const people = [
    { name: "Lead Two", phone: "9999900002", leadId: "dq_2" },
    { name: "Lead Three", phone: "9999900003", leadId: "dq_3" },
    { name: "Lead Four", phone: "9999900004", leadId: "dq_4" },
    LEAD,
  ];
  const h = harness({ calls: Object.values(calls), inbound: people.map((p) => p.phone), rows: people.map((p) => leadRow(p)) });
  for (const p of people) await h.consent(p, 1);
  await h.facts(calls.discount, { programme_totals_quoted: [30000], price_clear: true, discount_offered: true, roadmap_extras_named: [] });
  await h.facts(calls.none, { programme_totals_quoted: [], price_clear: false, discount_offered: false, roadmap_extras_named: [] });
  await h.facts(calls.two, { programme_totals_quoted: [30000, 15000], price_clear: false, discount_offered: false, roadmap_extras_named: [] });
  await h.facts(calls.clear, CLEAR);

  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.equal(r.sent, 1);
  assert.deepEqual(h.sent.map((s) => s.to), ["919999900001"]);
  assert.equal(r.skipped.held_discount, 1);
  assert.equal(r.skipped.held_no_price, 1);
  assert.equal(r.skipped.held_two_prices, 1);
  const holds = await listRoadmapHolds(h.store.db, NOW);
  assert.deepEqual(holds.map((x) => x.reason).sort(), ["discount", "no_price", "two_prices"]);
});

test("mode owner: a real woman is left alone and nothing is written; his own number goes", async () => {
  const lead = call(LEAD);
  const own = call(OWNER);
  const h = harness({ calls: [lead, own], modes: { roadmap: "owner" }, inbound: [LEAD.phone, OWNER.phone] });
  for (const p of [LEAD, OWNER]) await h.consent(p, 1);
  await h.facts(own, CLEAR);
  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.equal(r.skipped.mode, 1);
  assert.equal(r.sent, 1);
  assert.deepEqual(h.sent.map((s) => s.to), ["919999900009"]);
  assert.equal(await readRoadmap(h.store.db, lead.bookingUid), null);
});

test("mode off: nothing is read or sent", async () => {
  const h = harness({ calls: [call(LEAD)], modes: { roadmap: "off" } });
  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.deepEqual(r, { job: "roadmap", items: [], sent: 0, failed: 0, skipped: {} });
  assert.equal(h.callsRead(), 0);
});

test("STOP, a programme payment, test data, too early: skipped before anything is written", async () => {
  const early = call({ name: "Lead Two", phone: "9999900002" }, { occurredAt: new Date(NOW - 70 * MIN).toISOString() });
  const paid = call({ name: "Lead Three", phone: "9999900003" });
  const dummy = call({ name: "Test User", phone: "9999900005" });
  const h = harness({
    calls: [call(LEAD), early, paid, dummy],
    optedOut: [LEAD.phone],
    rows: [leadRow(LEAD), leadRow({ name: "Lead Two", phone: "9999900002", leadId: "a" }), leadRow({ name: "Lead Three", phone: "9999900003", leadId: "b" }, "30000")],
  });
  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.deepEqual(r.skipped, { opted_out: 1, not_yet: 1, paid: 1, test_identity: 1 });
  assert.equal(h.store.writes(), 0);
  assert.equal(h.sent.length, 0);
});

test("the ₹2,000 token paid, not the fee: her plan never goes at the full price, priced or not; a ₹299 payment does not stop it", async () => {
  for (const [paid, skipped, sent] of [["2000", { part_paid: 1 }, 0], ["299", {}, 1]] as const) {
    const c = call(LEAD);
    const h = harness({ calls: [c], inbound: [LEAD.phone], rows: [leadRow(LEAD), leadRow(LEAD, paid)] });
    await ensureRoadmap(h.store.db, { bookingUid: c.bookingUid, phoneKey: await phoneKeyOf(LEAD.phone), callAt: CALL_AT, now: NOW });
    assert.deepEqual(await confirmRoadmapPrice(h.store.db, c.bookingUid, 30000, NOW), { ok: true });
    const r = await runRoadmapJobs(h.ctx(), h.deps);
    assert.deepEqual([r.skipped, r.sent, h.sent.length], [skipped, sent, sent], paid);
  }
  // The token on her older row counts when a newer row of hers shows no payment.
  assert.equal(leadsByPhone({ header: HEADER, rows: [leadRow(LEAD, "2000"), leadRow(LEAD)] }).get(LEAD.phone)?.partPaid, true);
  const unpriced = harness({ calls: [call(LEAD)], rows: [leadRow(LEAD, "2000")] });
  assert.deepEqual((await runRoadmapJobs(unpriced.ctx(), unpriced.deps)).skipped, { part_paid: 1 });
  assert.equal(unpriced.store.writes(), 0);
});

test("outside 9 am to 9 pm IST: nothing is read, written or sent", async () => {
  const night = Date.UTC(2026, 11, 12, 17, 0); // 22:30 IST
  const c = call(LEAD, { occurredAt: new Date(night - 3 * HOUR).toISOString() });
  const h = harness({ calls: [c], inbound: [LEAD.phone], now: night });
  await h.consent(LEAD, 1);
  await saveRoadmapFacts(h.store.db, { bookingUid: c.bookingUid, phone: c.phone, callAt: null, facts: factsFromExtraction(CLEAR), now: night });
  const reads = h.store.reads();
  const writes = h.store.writes();
  let asked = 0;
  const r = await runRoadmapJobs(
    h.ctx({
      db: async () => {
        asked++;
        return h.store.db;
      },
      optedOut: async () => {
        asked++;
        return new Set<string>();
      },
    }),
    {
      ...h.deps,
      modes: async () => {
        asked++;
        return defaultModes();
      },
    },
  );
  assert.deepEqual(r, { job: "roadmap", items: [], sent: 0, failed: 0, skipped: { outside_hours: 1 } });
  assert.equal(asked, 0);
  assert.equal(h.callsRead(), 0);
  assert.equal(h.store.reads(), reads);
  assert.equal(h.store.writes(), writes);
  assert.equal(h.sent.length, 0);
});

test("STOP once for every covered number, and consent in one query for all the calls", async () => {
  const people = [LEAD, { name: "Lead Two", phone: "9999900002", leadId: "dq_2" }, { name: "Lead Three", phone: "9999900003", leadId: "dq_3" }];
  const calls = people.map((p) => call(p));
  const h = harness({ calls, rows: people.map((p) => leadRow(p)) });
  for (const p of people) await h.consent(p, 1);
  let consentQueries = 0;
  const counting: D1Database = {
    ...h.store.db,
    prepare: (q: string) => {
      if (/FROM consents/.test(q)) consentQueries++;
      return h.store.db.prepare(q);
    },
  };
  const stopAsks: string[][] = [];
  const r = await runRoadmapJobs(
    h.ctx({
      db: async () => counting,
      optedOut: async (phones) => {
        stopAsks.push([...phones]);
        return new Set<string>();
      },
    }),
    h.deps,
  );
  assert.equal(r.error, undefined);
  assert.equal(r.skipped.held_not_read, 3, "consent was read for all three");
  assert.equal(consentQueries, 1);
  assert.deepEqual(stopAsks, [people.map((p) => p.phone)]);

  // STOP list unreadable: nothing this run.
  const none = await runRoadmapJobs(h.ctx({ optedOut: async () => null }), h.deps);
  assert.deepEqual(none.skipped, { stop_list_unreadable: 3 });
  assert.equal(h.sent.length, 0);
});

test("no send budget left: no claim is taken and nothing goes", async () => {
  const c = call(LEAD);
  const h = harness({ calls: [c], inbound: [LEAD.phone], budget: 0 });
  await h.consent(LEAD, 1);
  await h.facts(c, CLEAR);
  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.equal(r.skipped.budget, 1);
  assert.equal(h.sent.length, 0);
  assert.equal((await readRoadmap(h.store.db, c.bookingUid))?.claimed_at, null);
});

test("a dry run writes nothing and sends nothing, and says what it would do", async () => {
  const c = call(LEAD);
  const held = call({ name: "Lead Two", phone: "9999900002" });
  const h = harness({
    calls: [c, held],
    inbound: [LEAD.phone],
    dryRun: true,
    rows: [leadRow(LEAD), leadRow({ name: "Lead Two", phone: "9999900002", leadId: "dq_2" })],
  });
  await h.consent(LEAD, 1);
  await h.facts(c, CLEAR);
  const writes = h.store.writes();
  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.equal(h.store.writes(), writes);
  assert.equal(h.sent.length, 0);
  assert.deepEqual(
    r.items.map((i) => [i.who, i.action, i.detail]),
    [
      ["…0001", "would send roadmap (free-form)", "₹30000"],
      ["…0002", "hold: confirm price", "no_consent"],
    ],
  );
  assert.equal((await readRoadmap(h.store.db, c.bookingUid))?.status, "new");
});

test("a free-form send refused because her window had closed falls through to the approved template", async () => {
  const c = call(LEAD);
  const h = harness({
    calls: [c],
    inbound: [LEAD.phone],
    flags: { roadmap_template_approved: true },
    textResult: { sent: false, error: "(#131047) Re-engagement message" },
  });
  await h.consent(LEAD, 1);
  await h.facts(c, CLEAR);
  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.equal(r.sent, 1);
  assert.deepEqual(h.sent.map((s) => s.kind), ["text", "template"]);
  assert.equal((await readRoadmap(h.store.db, c.bookingUid))?.sent_via, "template");
});

test("a Meta refusal drops the claim, counts as failed, and the next poll tries again", async () => {
  const c = call(LEAD);
  let fail = true;
  const h = harness({ calls: [c], inbound: [LEAD.phone] });
  h.deps.sendText = async (to, text) => {
    h.sent.push({ kind: "text", to, text });
    return fail ? { sent: false, error: "131000: Something went wrong" } : { sent: true, messageId: "m" };
  };
  await h.consent(LEAD, 1);
  await h.facts(c, CLEAR);
  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.equal(r.failed, 1);
  const row = (await readRoadmap(h.store.db, c.bookingUid))!;
  assert.equal(row.claimed_at, null);
  assert.equal(row.status, "ready");
  fail = false;
  const r2 = await runRoadmapJobs(h.ctx({ now: NOW + 5 * MIN }), h.deps);
  assert.equal(r2.sent, 1);
});

test("a timeout keeps the claim: no template after it, no second send on later polls, and the desk lists it", async () => {
  const c = call(LEAD);
  const h = harness({
    calls: [c],
    inbound: [LEAD.phone],
    flags: { roadmap_template_approved: true },
    textResult: { sent: false, error: "The operation was aborted due to timeout" },
  });
  await h.consent(LEAD, 1);
  await h.facts(c, CLEAR);
  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.equal(r.failed, 1);
  assert.equal(r.sent, 0);
  assert.deepEqual(h.sent.map((s) => s.kind), ["text"]);
  let row = (await readRoadmap(h.store.db, c.bookingUid))!;
  assert.equal(row.status, "ready");
  assert.equal(row.claimed_at, NOW);

  for (const later of [NOW + 5 * MIN, NOW + 3 * HOUR]) {
    const again = await runRoadmapJobs(h.ctx({ now: later }), h.deps);
    assert.equal(again.skipped.in_flight, 1);
    assert.equal(again.sent + again.failed, 0);
  }
  assert.equal(h.sent.length, 1);
  row = (await readRoadmap(h.store.db, c.bookingUid))!;
  assert.equal(row.claimed_at, NOW);
  const holds = await listRoadmapHolds(h.store.db, NOW + 5 * MIN);
  assert.deepEqual(holds.map((x) => [x.kind, x.reason]), [["check_send", "send_unsure"]]);
  assert.match(holds[0].url ?? "", /\/r\/[A-Za-z0-9_-]{43}$/);
});

test("a sender that throws leaves the outcome unknown: the claim stays", async () => {
  const c = call(LEAD);
  const h = harness({ calls: [c], inbound: [LEAD.phone] });
  h.deps.sendText = async (to, text) => {
    h.sent.push({ kind: "text", to, text });
    throw new Error("fetch failed");
  };
  await h.consent(LEAD, 1);
  await h.facts(c, CLEAR);
  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.equal(r.failed, 1);
  assert.equal(r.error, undefined);
  assert.equal((await readRoadmap(h.store.db, c.bookingUid))?.claimed_at, NOW);
  await runRoadmapJobs(h.ctx({ now: NOW + 5 * MIN }), h.deps);
  assert.equal(h.sent.length, 1);
});

test("it went but the sent mark failed: the claim stays and no later poll sends it again", async () => {
  const c = call(LEAD);
  const h = harness({ calls: [c], inbound: [LEAD.phone] });
  await h.consent(LEAD, 1);
  await h.facts(c, CLEAR);
  const markFails: D1Database = {
    ...h.store.db,
    prepare: (q: string) =>
      /SET status = 'sent'/.test(q)
        ? ({
            bind: () => ({
              run: async () => {
                throw new Error("D1_ERROR: Network connection lost.");
              },
            }),
          } as unknown as ReturnType<D1Database["prepare"]>)
        : h.store.db.prepare(q),
  };
  const r = await runRoadmapJobs(h.ctx({ db: async () => markFails }), h.deps);
  assert.equal(r.sent, 1);
  assert.equal(r.error, undefined);
  const row = (await readRoadmap(h.store.db, c.bookingUid))!;
  assert.equal(row.status, "ready");
  assert.equal(row.claimed_at, NOW);

  // D1 works again; the later polls still send nothing.
  for (const later of [NOW + 5 * MIN, NOW + 3 * HOUR]) {
    const again = await runRoadmapJobs(h.ctx({ now: later }), h.deps);
    assert.equal(again.skipped.in_flight, 1);
  }
  assert.equal(h.sent.length, 1);
  assert.deepEqual((await listRoadmapHolds(h.store.db, NOW + 5 * MIN)).map((x) => x.kind), ["check_send"]);
});

test("a price read from the call more than 48 hours after it ended waits for him (late)", async () => {
  const c = call(LEAD, { occurredAt: new Date(NOW - 3 * DAY).toISOString() });
  const h = harness({ calls: [c], inbound: [LEAD.phone] });
  await h.consent(LEAD, 1);
  await h.facts(c, CLEAR);
  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.equal(r.skipped.held_late, 1);
  assert.equal(h.sent.length, 0);
  const holds = await listRoadmapHolds(h.store.db, NOW);
  assert.deepEqual(holds.map((x) => [x.reason, x.suggested]), [["late", 30000]]);
});

test("calls older than 7 days are left alone; no database or a failing read never throws", async () => {
  const old = call(LEAD, { occurredAt: new Date(NOW - 8 * DAY).toISOString() });
  const h = harness({ calls: [old] });
  const r = await runRoadmapJobs(h.ctx(), h.deps);
  assert.deepEqual(r.skipped, {});
  assert.equal(h.store.writes(), 0);

  const none = await runRoadmapJobs(h.ctx({ db: async () => null }), h.deps);
  assert.deepEqual(none.skipped, { no_database: 1 });

  const broken = await runRoadmapJobs(h.ctx(), {
    ...h.deps,
    calls: async () => {
      throw new Error("Sheets down");
    },
  });
  assert.equal(broken.error, "Sheets down");
});

test("his do-not-message list: skipped before anything is written; unreadable, nothing this run", async () => {
  const h = harness({ calls: [call(LEAD)], inbound: [LEAD.phone] });
  assert.deepEqual((await runRoadmapJobs(h.ctx({ messagesOff: new Set([LEAD.phone]) }), h.deps)).skipped, { messages_off: 1 });
  assert.deepEqual((await runRoadmapJobs(h.ctx({ messagesOff: null }), h.deps)).skipped, { messages_off_unreadable: 1 });
  assert.deepEqual([h.store.writes(), h.sent.length], [0, 0]);
});
