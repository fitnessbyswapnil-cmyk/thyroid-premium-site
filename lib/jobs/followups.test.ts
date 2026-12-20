/**
 * lib/jobs/followups.ts against fakes and a real claims table (node:sqlite):
 * a dry run sends and writes nothing; a live run claims, sends, marks and
 * logs; a retry never sends twice; his tap is never doubled; every stop and
 * the switch hold; the window picks the session text or the template; the
 * roadmap reader, once connected, is the only anchor. Made-up people only.
 */
import test from "node:test";
import { stopListOf } from "./types.ts";
import assert from "node:assert/strict";
import { runFollowupsJobs, type FollowupJobDeps } from "./followups.ts";
import type { JobCtx } from "./types.ts";
import { sqliteD1 } from "../sqlite-d1.testkit.ts";
import { defaultModes, type SendMode } from "../send-modes.ts";
import { defaultFlags, type Flags } from "../automation-flags.ts";
import type { MarkKind, Marks } from "../journey-marks.ts";
import type { PaymentLinks } from "../payment-links.ts";
import type { WhatsAppResult } from "../whatsapp.ts";
import { followupText, type CallLike, type MessageLike } from "../followups.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Her call: 19:00 IST on 10 Dec 2026. */
const CALL_AT = Date.parse("2026-12-10T13:30:00Z");
/** IST midnight starting 11 Dec: day 1. */
const DAY1 = Date.parse("2026-12-10T18:30:00Z");
/** 10:30 IST on day 1. */
const NOW = DAY1 + 10.5 * HOUR;
const LINK = "https://payments.cashfree.com/links/aaaaaaaa";
const LINK_25 = "https://payments.cashfree.com/links/bbbbbbbb";
const LEAD = "9999900001";
const OWNER = "9999900009";
const iso = (t: number) => new Date(t).toISOString();

const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "Booking Status", "Session Date", "", "Closed ₹", "Paid Amount", "Programme Value"];
const row = (o: Partial<Record<"name" | "phone" | "email" | "status" | "date" | "time" | "paid", string>> = {}) => [
  "2026-12-01T10:00:00Z",
  "lead_1",
  o.name ?? "Test Lead",
  o.phone ?? LEAD,
  o.email ?? "lead@example.com",
  o.status ?? "Booked",
  o.date ?? "2026-12-10",
  o.time ?? "19:00",
  "",
  o.paid ?? "",
  "",
];
const heldCall = (phone = LEAD): CallLike => ({ phone, occurredAt: iso(CALL_AT), attended: "Y", pricePitched: "20000", amountAgreed: "" });
const wrote = (text: string, at: number, phone = LEAD): MessageLike => ({ ts: iso(at), phone: `91${phone}`, direction: "in", text });

type World = {
  now?: number;
  dryRun?: boolean;
  budget?: number;
  noDb?: boolean;
  rows?: string[][];
  optedOut?: string[];
  messagesOff?: string[] | null;
  mode?: SendMode;
  flags?: Partial<Flags>;
  calls?: CallLike[];
  /** null: the Messages tab cannot be read. */
  messages?: MessageLike[] | null;
  marks?: Map<string, Marks>;
  links?: PaymentLinks;
  held?: string[];
  roadmap?: { sentAt: number | null; tier: number | null };
  text?: () => WhatsAppResult;
  template?: () => WhatsAppResult;
  modesThrow?: boolean;
};

function world(o: World = {}) {
  const d1 = sqliteD1();
  const seen = {
    sendText: [] as [string, string][],
    sendTemplate: [] as [string, string, string[]][],
    logOut: [] as { phone: string; text: string; messageId: string }[],
    marks: [] as [string, MarkKind][],
    readCalls: 0,
    readMessages: 0,
    roadmapSentAt: 0,
    roadmapTier: 0,
    budgetAsked: 0,
  };
  let budget = o.budget ?? 10;
  const ctx: JobCtx = {
    now: o.now ?? NOW,
    dryRun: o.dryRun ?? false,
    takeSend: () => {
      seen.budgetAsked++;
      return budget-- > 0;
    },
    db: async () => (o.noDb ? null : d1.db),
    sheet: { header: HEADER, rows: o.rows ?? [row()] },
    optedOut: stopListOf(o.optedOut ?? []),
    messagesOff: o.messagesOff === null ? null : new Set(o.messagesOff ?? []),
  };
  const deps: Partial<FollowupJobDeps> = {
    roadmapSentAt: o.roadmap
      ? async () => {
          seen.roadmapSentAt++;
          return o.roadmap!.sentAt;
        }
      : null,
    roadmapTier: o.roadmap
      ? async () => {
          seen.roadmapTier++;
          return o.roadmap!.tier;
        }
      : null,
    readCalls: async () => {
      seen.readCalls++;
      return o.calls ?? [heldCall()];
    },
    readMessages: async () => {
      seen.readMessages++;
      // Default: she replied to the roadmap two hours ago, so her window is open.
      return o.messages === undefined ? [wrote("Thank you", NOW - 2 * HOUR)] : o.messages;
    },
    readMarks: async () => o.marks ?? new Map(),
    readModes: async () => {
      if (o.modesThrow) throw new Error("D1 down");
      return { ...defaultModes(), followups_auto: o.mode ?? "on" };
    },
    readFlags: async () => ({ ...defaultFlags(), ...o.flags }),
    readPaymentLinks: async () => o.links ?? { "20000": LINK },
    readCapHold: async () => new Set(o.held ?? []),
    sendText: async (to, text) => {
      seen.sendText.push([to, text]);
      return o.text ? o.text() : { sent: true, messageId: "wamid.T" };
    },
    sendTemplate: async (to, name, params) => {
      seen.sendTemplate.push([to, name, params]);
      return o.template ? o.template() : { sent: true, messageId: "wamid.P" };
    },
    logOut: async (e) => {
      seen.logOut.push({ phone: e.phone, text: e.text, messageId: e.messageId });
    },
    recordMark: async (phone10, kind) => {
      seen.marks.push([phone10, kind]);
    },
    ownerEmails: ["owner@example.com"],
  };
  const claimRows = () => {
    // The table is made on the first claim; none yet means nothing was claimed.
    const made = d1.sql.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'followup_claims'").get();
    if (!made) return [];
    return d1.sql.prepare("SELECT day, claimed_at, sent_at, via, attempts FROM followup_claims ORDER BY day").all().map((r) => ({ ...(r as object) }));
  };
  return { ctx, deps, seen, d1, claimRows, run: () => runFollowupsJobs(ctx, deps) };
}

const nothingSent = (seen: ReturnType<typeof world>["seen"]) => {
  assert.equal(seen.sendText.length + seen.sendTemplate.length, 0, "nothing sent");
  assert.equal(seen.marks.length + seen.logOut.length, 0, "nothing recorded");
};

// ── When it runs ─────────────────────────────────────────────────────────────

test("outside 9 am to 9 pm IST it reads nothing and sends nothing", async () => {
  for (const now of [DAY1 + 8 * HOUR, DAY1 + 21 * HOUR + 30 * MIN]) {
    const w = world({ now });
    const r = await w.run();
    assert.deepEqual(r.skipped, { outside_hours: 1 });
    assert.equal(w.seen.readCalls + w.seen.readMessages, 0);
    nothingSent(w.seen);
  }
});

test("a dry run lists who would get which follow-up, and takes no budget, claims nothing, sends nothing", async () => {
  const w = world({ dryRun: true });
  const r = await w.run();
  assert.deepEqual(r.items, [{ who: "…0001", action: "would send followup_day1", detail: "session" }]);
  assert.equal(r.sent, 0);
  assert.equal(w.seen.budgetAsked, 0);
  assert.equal(w.d1.writes(), 0);
  nothingSent(w.seen);
});

// ── Sending, once ────────────────────────────────────────────────────────────

test("window open: the session text goes after the claim, then the desk's mark and her thread record it", async () => {
  const w = world();
  const r = await w.run();
  assert.equal(r.sent, 1);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.items, [{ who: "…0001", action: "sent followup_day1", detail: "session" }]);
  assert.deepEqual(w.seen.sendText, [[`91${LEAD}`, followupText(1, "Test Lead", LINK)]]);
  assert.equal(w.seen.sendTemplate.length, 0);
  assert.deepEqual(w.seen.marks, [[LEAD, "followup_1"]]);
  assert.deepEqual(w.seen.logOut, [{ phone: `91${LEAD}`, text: followupText(1, "Test Lead", LINK), messageId: "wamid.T" }]);
  assert.deepEqual(w.claimRows(), [{ day: 1, claimed_at: NOW, sent_at: NOW, via: "session", attempts: 1 }]);
});

test("a retried poll never sends twice: the claim stops it", async () => {
  const w = world();
  assert.equal((await w.run()).sent, 1);
  const again = await w.run();
  assert.equal(again.sent, 0);
  assert.deepEqual(again.skipped, { claimed: 1 });
  assert.equal(w.seen.sendText.length, 1);
});

test("his tap already sent today's follow-up: the job sends nothing and claims nothing", async () => {
  const w = world({ marks: new Map([[LEAD, { followup_1: { at: DAY1 + HOUR, url: "" } }]]) });
  const r = await w.run();
  assert.deepEqual(r.skipped, { already_sent: 1 });
  nothingSent(w.seen);
  assert.deepEqual(w.claimRows(), []);
  // A mark from another day's follow-up is not today's.
  const other = world({ marks: new Map([[LEAD, { followup_2: { at: CALL_AT - 20 * 24 * HOUR, url: "" } }]]) });
  assert.equal((await other.run()).sent, 1);
});

test("he typed to her this morning: that was the follow-up", async () => {
  const w = world({ messages: [wrote("Thank you", NOW - 2 * HOUR), { ts: iso(DAY1 + 9.5 * HOUR), phone: `91${LEAD}`, direction: "out", text: "Hi, any questions?" }] });
  assert.deepEqual((await w.run()).skipped, { wrote_by_hand: 1 });
  nothingSent(w.seen);
});

// ── The window and the template ──────────────────────────────────────────────

test("window shut: the approved template with her first name and the link; not approved, nothing", async () => {
  const approved = world({ messages: [], flags: { followup_templates_approved: true } });
  const r = await approved.run();
  assert.equal(r.sent, 1);
  assert.deepEqual(approved.seen.sendTemplate, [[`91${LEAD}`, "followup_day1_v1", ["Test", LINK]]]);
  assert.equal(approved.seen.sendText.length, 0);
  assert.equal(approved.seen.logOut.length, 0, "a template logs itself");
  assert.deepEqual(approved.seen.marks, [[LEAD, "followup_1"]]);

  const not = world({ messages: [] });
  assert.deepEqual((await not.run()).skipped, { window_closed: 1 });
  nothingSent(not.seen);
});

test("#131049 hold: no template to her; inside her window the session text still goes", async () => {
  const shut = world({ messages: [], flags: { followup_templates_approved: true }, held: [LEAD] });
  assert.deepEqual((await shut.run()).skipped, { capped: 1 });
  nothingSent(shut.seen);
  const open = world({ flags: { followup_templates_approved: true }, held: [LEAD] });
  assert.equal((await open.run()).sent, 1);
  assert.equal(open.seen.sendText.length, 1);
});

test("Meta says her window is shut after all: the approved template as a second send; else the claim is freed", async () => {
  const refused = () => ({ sent: false, error: "131047: Re-engagement message" });
  const w = world({ text: refused, flags: { followup_templates_approved: true } });
  const r = await w.run();
  assert.equal(r.sent, 1);
  assert.equal(r.items[0].detail, "template");
  assert.equal(w.seen.budgetAsked, 2, "the fallback asks the budget again");
  assert.deepEqual(w.seen.sendTemplate, [[`91${LEAD}`, "followup_day1_v1", ["Test", LINK]]]);

  const noTpl = world({ text: refused });
  const r2 = await noTpl.run();
  assert.equal(r2.sent, 0);
  assert.equal(r2.failed, 1);
  assert.equal(noTpl.seen.sendTemplate.length, 0);
  assert.equal(noTpl.seen.marks.length, 0);
  assert.deepEqual(noTpl.claimRows(), [{ day: 1, claimed_at: null, sent_at: null, via: null, attempts: 1 }]);
});

test("a refused send frees the claim and a later poll tries again; a send that threw keeps it", async () => {
  let tries = 0;
  const w = world({ text: () => (++tries === 1 ? { sent: false, error: "131026: undeliverable" } : { sent: true, messageId: "wamid.T2" }) });
  assert.equal((await w.run()).failed, 1);
  assert.equal((await w.run()).sent, 1, "the next poll tries again");
  assert.equal(w.seen.sendText.length, 2);
  assert.deepEqual(w.claimRows(), [{ day: 1, claimed_at: NOW, sent_at: NOW, via: "session", attempts: 2 }]);

  const thrown = world({
    text: () => {
      throw new Error("socket hang up");
    },
  });
  const r = await thrown.run();
  assert.equal(r.failed, 1);
  assert.equal(r.items[0].action, "unknown followup_day1");
  const again = await thrown.run();
  assert.deepEqual(again.skipped, { claimed: 1 }, "an unknown outcome is never sent again");
  assert.equal(thrown.seen.sendText.length, 1);
});

test("a timeout or network failure keeps the claim as unknown, and no later poll sends it again", async () => {
  const timedOut = () => ({ sent: false, error: "The operation was aborted due to timeout" });
  const w = world({ text: timedOut });
  const r = await w.run();
  assert.equal(r.sent, 0);
  assert.equal(r.failed, 1);
  assert.deepEqual(r.items, [{ who: "…0001", action: "unknown followup_day1", detail: "The operation was aborted due to timeout" }]);
  assert.deepEqual(w.claimRows(), [{ day: 1, claimed_at: NOW, sent_at: null, via: null, attempts: 1 }]);
  assert.equal(w.seen.marks.length + w.seen.logOut.length, 0, "not recorded as sent");
  for (const later of [NOW + 5 * MIN, NOW + 3 * HOUR]) {
    const again = await runFollowupsJobs({ ...w.ctx, now: later }, w.deps);
    assert.deepEqual(again.skipped, { claimed: 1 });
    assert.equal(again.sent + again.failed, 0);
  }
  assert.equal(w.seen.sendText.length, 1, "sent once, never retried");

  // The template's own timeout, and a template after Meta said her window is shut: the last answer decides.
  const tpl = world({ messages: [], flags: { followup_templates_approved: true }, template: () => ({ sent: false, error: "fetch failed" }) });
  assert.equal((await tpl.run()).items[0].action, "unknown followup_day1");
  assert.deepEqual((await tpl.run()).skipped, { claimed: 1 });
  assert.equal(tpl.seen.sendTemplate.length, 1);
  const fallback = world({
    text: () => ({ sent: false, error: "131047: Re-engagement message" }),
    template: () => ({ sent: false, error: "This operation was aborted" }),
    flags: { followup_templates_approved: true },
  });
  assert.equal((await fallback.run()).items[0].action, "unknown followup_day1");
  assert.deepEqual(fallback.claimRows(), [{ day: 1, claimed_at: NOW, sent_at: null, via: null, attempts: 1 }]);
});

test("a send that did not go frees the claim: a Meta error code, nothing attempted, or her window shut with no template", async () => {
  const refusals: WhatsAppResult[] = [
    { sent: false, error: "131026: undeliverable" },
    { sent: false, error: "400: unknown" },
    { sent: false, skipped: "whatsapp_not_configured" },
    { sent: false, error: "Her 24-hour reply window has closed — send an approved template instead." },
  ];
  for (const refusal of refusals) {
    const w = world({ text: () => refusal });
    const r = await w.run();
    assert.equal(r.items[0].action, "failed followup_day1", r.items[0].detail);
    assert.deepEqual(w.claimRows(), [{ day: 1, claimed_at: null, sent_at: null, via: null, attempts: 1 }], r.items[0].detail);
  }
  // A template Meta refused frees it too, after the session text was refused for the shut window.
  const tpl = world({
    text: () => ({ sent: false, error: "131047: Re-engagement message" }),
    template: () => ({ sent: false, error: "132001: Template name does not exist" }),
    flags: { followup_templates_approved: true },
  });
  assert.equal((await tpl.run()).items[0].action, "failed followup_day1");
  assert.deepEqual(tpl.claimRows(), [{ day: 1, claimed_at: null, sent_at: null, via: null, attempts: 1 }]);
});

test("Messages tab unreadable: no follow-up this run, nothing claimed, no budget taken; an empty tab is read as empty", async () => {
  for (const dryRun of [false, true]) {
    const w = world({ messages: null, dryRun });
    const r = await w.run();
    assert.deepEqual(r.skipped, { messages_unreadable: 1 });
    assert.deepEqual(r.items, []);
    assert.equal(w.seen.budgetAsked, 0);
    assert.deepEqual(w.claimRows(), []);
    nothingSent(w.seen);
  }
  // The other way: a tab read back empty is no messages, so an approved template still goes.
  const empty = world({ messages: [], flags: { followup_templates_approved: true } });
  assert.equal((await empty.run()).sent, 1);
});

// ── The stops, at the job ────────────────────────────────────────────────────

test("every stop holds at the job, both ways, before her thread or the Calls tab is read", async () => {
  const cases: [string, World][] = [
    ["paid", { rows: [row(), row({ date: "", paid: "20000" })] }],
    // The ₹2,000 token, on any of her rows: the full-price link is not hers to get.
    ["part_paid", { rows: [row(), row({ date: "", paid: "2000" })] }],
    ["opted_out", { optedOut: [LEAD] }],
    ["messages_off", { messagesOff: [LEAD] }],
    ["messages_off_unreadable", { messagesOff: null }],
    ["cancelled", { rows: [row({ status: "Cancelled" })] }],
    ["booked_again", { rows: [row(), row({ date: "2026-12-13", time: "18:00" })] }],
  ];
  for (const [reason, o] of cases) {
    const w = world(o);
    const r = await w.run();
    assert.deepEqual(r.skipped, { [reason]: 1 }, reason);
    assert.equal(w.seen.readCalls + w.seen.readMessages, 0, `${reason}: nothing else read`);
    nothingSent(w.seen);
  }
  // The other way: a ₹299 consult is not a programme sale, STOP from someone else is not hers.
  assert.equal((await world({ rows: [row({ paid: "299" })] }).run()).sent, 1);
  assert.equal((await world({ optedOut: ["9999900002"] }).run()).sent, 1);
});

test("'not interested' after the call stops her; a plain reply does not", async () => {
  const no = world({ messages: [wrote("Sorry, not interested right now", NOW - 3 * HOUR)] });
  assert.deepEqual((await no.run()).skipped, { not_interested: 1 });
  nothingSent(no.seen);
  const maybe = world({ messages: [wrote("Will discuss with family and tell you", NOW - 3 * HOUR)] });
  assert.equal((await maybe.run()).sent, 1);
});

// ── Who it reaches ───────────────────────────────────────────────────────────

test("the switch: off reaches nobody, owner only his test identities, on everyone", async () => {
  const rows = [row(), row({ name: "Test Owner", phone: OWNER, email: "owner@example.com" })];
  const calls = [heldCall(), heldCall(OWNER)];
  const messages = [wrote("Thank you", NOW - 2 * HOUR), wrote("Thank you", NOW - 2 * HOUR, OWNER)];

  const off = world({ mode: "off", rows, calls, messages });
  assert.deepEqual((await off.run()).skipped, { mode_off: 2 });
  nothingSent(off.seen);

  const owner = world({ mode: "owner", rows, calls, messages });
  const r = await owner.run();
  assert.deepEqual(r.skipped, { mode_owner: 1 });
  assert.deepEqual(owner.seen.sendText.map(([to]) => to), [`91${OWNER}`]);

  const on = world({ mode: "on", rows, calls, messages });
  assert.equal((await on.run()).sent, 2);
});

test("no budget left: nothing is claimed or sent, and the next poll picks it up", async () => {
  const w = world({ budget: 0 });
  assert.deepEqual((await w.run()).skipped, { budget: 1 });
  nothingSent(w.seen);
  assert.deepEqual(w.claimRows(), []);
});

test("no ledger to claim in: nothing is sent", async () => {
  const w = world({ noDb: true });
  assert.deepEqual((await w.run()).skipped, { no_ledger: 1 });
  nothingSent(w.seen);
});

test("no saved link for her price: nothing is sent", async () => {
  const w = world({ links: { "25000": LINK_25 } });
  assert.deepEqual((await w.run()).skipped, { no_link: 1 });
  nothingSent(w.seen);
});

// ── The anchor ───────────────────────────────────────────────────────────────

test("roadmap reader connected: its send time and tier are the anchor, and the Calls tab is not read", async () => {
  const w = world({ roadmap: { sentAt: CALL_AT + 90 * MIN, tier: 25000 }, links: { "20000": LINK, "25000": LINK_25 } });
  const r = await w.run();
  assert.equal(r.sent, 1);
  assert.equal(w.seen.readCalls, 0);
  assert.equal(w.seen.roadmapTier, 1);
  assert.deepEqual(w.seen.sendText, [[`91${LEAD}`, followupText(1, "Test Lead", LINK_25)]]);

  // No roadmap sent (held for a price, or none): no follow-up, whatever the Calls tab says.
  const none = world({ roadmap: { sentAt: null, tier: null } });
  assert.deepEqual((await none.run()).skipped, { no_anchor: 1 });
  assert.equal(none.seen.readCalls, 0);
  assert.equal(none.seen.roadmapTier, 0, "the tier is read only for a follow-up due today");
  nothingSent(none.seen);
});

test("until then, her held, priced call is the anchor; a no-show or a call with no price is not", async () => {
  const noShow = world({ calls: [{ ...heldCall(), attended: "N" }] });
  assert.deepEqual((await noShow.run()).skipped, { no_anchor: 1 });
  const unpriced = world({ calls: [{ ...heldCall(), pricePitched: "" }] });
  assert.deepEqual((await unpriced.run()).skipped, { no_anchor: 1 });
  // Day 2: nothing is due.
  const day2 = world({ now: NOW + 24 * HOUR });
  assert.deepEqual((await day2.run()).skipped, { not_due: 1 });
  nothingSent(day2.seen);
});

test("a mark that fails to record after a send does not stop the next woman's follow-up", async () => {
  const rows = [row(), row({ name: "Test Owner", phone: OWNER, email: "owner@example.com" })];
  const w = world({ rows, calls: [heldCall(), heldCall(OWNER)], messages: [wrote("Thank you", NOW - 2 * HOUR), wrote("Thank you", NOW - 2 * HOUR, OWNER)] });
  const r = await runFollowupsJobs(w.ctx, {
    ...w.deps,
    recordMark: async () => {
      throw new Error("D1 busy");
    },
  });
  assert.equal(r.sent, 2);
  assert.equal(r.error, undefined);
  // The claim still says sent, so neither goes again.
  assert.deepEqual((await w.run()).skipped, { claimed: 2 });
});

test("it never throws: a failure is reported in the result", async () => {
  const r = await world({ modesThrow: true }).run();
  assert.equal(r.job, "followups");
  assert.equal(r.error, "D1 down");
  assert.equal(r.sent, 0);
});
