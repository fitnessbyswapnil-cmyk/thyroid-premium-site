/**
 * lib/aaj-feed: the Aaj-only parts of GET /api/admin/today, and how the route
 * wires them (read as source). Made-up people only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  HOLD_REASON_LABEL, REPORT_REASON_LABEL, ROADMAP_CONFIRM_URL, ROADMAP_SENT_URL,
  aajHealthOf, aajLeadOf, mapMarksOf, planMayGo, priceAskOf, reportAsksOf, sendAskOf, showUpBookingsOf,
} from "./aaj-feed.ts";
import { roadmapMessage } from "./roadmap-copy.ts";
import { NEEDS_CHECK_REASONS } from "./report-read.ts";
import { PRICE_TIERS } from "./payment-links.ts";
import { callOutcomesFrom, noShowCasesForOwner } from "./show-up.ts";
import { needsOf, type AajCard } from "../app/admin/aaj-model.ts";
import { BY_HAND, type RoadmapHold } from "./roadmap.ts";
import type { BookingRecord } from "./metrics.ts";
import type { CardAction } from "./next-action.ts";

const ROOT = join(import.meta.dirname, "..");
const code = (p: string) =>
  readFileSync(join(ROOT, p), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

const HOUR = 3_600_000;
/** Sat 12 Dec 2026, 10:00 IST. */
const NOW = Date.parse("2026-12-12T10:00:00+05:30");
const iso = (t: number) => new Date(t).toISOString();

function card(o: Partial<AajCard> = {}): AajCard {
  return {
    key: "test-1", name: "Test Lead", phone: "9999900001", email: "test.lead@example.com",
    stage: "booked", stageLabel: "Booked", context: "", status: { tone: "neutral", label: "" },
    steps: [{ key: "lead", label: "Lead", state: "done" }], primary: null, secondary: [], urgency: "later" as AajCard["urgency"], rank: 0, reason: "",
    callAt: "", bookingUid: "", summaryDue: null, report: null, reportPending: null,
    score: 61, lead: null, thyroidScore: null, wa: "", drop: "lead" as AajCard["drop"], reached: [],
    firstLeadAt: iso(NOW - 2 * HOUR), paidAsk: null, badge: null, itemKey: "", cleared: null, dueSince: null,
    ...o,
  };
}

const hold = (o: Partial<RoadmapHold> = {}): RoadmapHold => ({
  bookingUid: "uid_test_1", phoneKey: "pk_test_1", callAt: NOW - 3 * HOUR, kind: "confirm_price",
  reason: "two_prices", suggested: 25000, price: null, url: null, ...o,
});

// ── Price asks ──────────────────────────────────────────────────────────────

test("price: a held roadmap is one tap per tier, posting her booking uid to the confirm route", () => {
  const ask = priceAskOf(hold(), "Test Lead", PRICE_TIERS);
  assert.deepEqual(ask, {
    kind: "price",
    key: "price:uid_test_1",
    name: "Test Lead",
    why: "More than one price was said on the call. Suggested: ₹25,000.",
    said: null,
    tiers: [15000, 20000, 25000, 30000, 40000],
    post: { url: "/api/admin/roadmap/confirm", body: { bookingUid: "uid_test_1" } },
  });
  // Aaj posts { ...post.body, tier } to post.url; the route reads exactly these two.
  assert.deepEqual({ ...ask!.post.body, tier: 25000 }, { bookingUid: "uid_test_1", tier: 25000 });
  assert.ok(ROADMAP_CONFIRM_URL.startsWith("/api/admin/"), "Aaj only posts inside /api/admin/");
  assert.ok(existsSync(join(ROOT, "app", ROADMAP_CONFIRM_URL, "route.ts")), "the route exists");
  assert.match(code("app/admin/Aaj.tsx"), /deskPost\(hooks\.adminKey, url, \{ \.\.\.need\.post\.body, tier: amount \}\)/);
});

test("price: no suggestion, no 'Suggested'; an unknown reason has a plain line; a priced roadmap that only waits is not a price ask", () => {
  assert.equal(priceAskOf(hold({ reason: "no_consent", suggested: null }), "", PRICE_TIERS)?.why, HOLD_REASON_LABEL.no_consent);
  assert.equal(priceAskOf(hold({ reason: "something_new", suggested: null }), "", PRICE_TIERS)?.why, "Her roadmap waits for the price.");
  assert.equal(priceAskOf(hold({ kind: "waiting", reason: "window_closed", price: 25000, url: "https://example.invalid/r/x" }), "", PRICE_TIERS), null);
});

// ── Send-by-hand asks ───────────────────────────────────────────────────────

const PAGE = "https://example.invalid/r/test-token";
const waiting = (o: Partial<RoadmapHold> = {}) =>
  hold({ kind: "waiting", reason: "window_closed", suggested: null, price: 25000, url: PAGE, ...o });

test("send: a priced roadmap whose window is shut is one ask: the reason, wa.me with her number and page, and Sent by hand", () => {
  const ask = sendAskOf(waiting(), "Test Lead", "9999900001");
  assert.ok(ask);
  assert.equal(ask.kind, "send");
  assert.equal(ask.key, "send:uid_test_1");
  assert.equal(ask.name, "Test Lead");
  assert.equal(ask.why, "Her WhatsApp window is shut: send her plan from your phone.");
  const wa = new URL(ask.wa);
  assert.equal(wa.origin + wa.pathname, "https://wa.me/919999900001");
  assert.equal(wa.searchParams.get("text"), roadmapMessage("Test", PAGE), "the words the job itself sends");
  assert.ok(wa.searchParams.get("text")!.includes(PAGE));
  assert.equal(ask.page, PAGE);
  assert.deepEqual(ask.post, { url: "/api/admin/roadmap/sent", body: { bookingUid: "uid_test_1" } });
  assert.ok(existsSync(join(ROOT, "app", ROADMAP_SENT_URL, "route.ts")), "the route exists");
});

test("send: no payment link names the price; no number leaves wa.me empty; a price-tap hold is not a send ask", () => {
  assert.equal(sendAskOf(waiting({ reason: "no_link" }), "Test Lead", "9999900001")?.why, "No payment link saved for ₹25,000: add it in Settings, or send by hand.");
  assert.equal(sendAskOf(waiting(), "Test Lead", "")?.wa, "");
  // One he sends himself: the same item, with her price.
  const mine = sendAskOf(waiting({ reason: BY_HAND }), "Test Lead", "9999900001");
  assert.equal(mine?.why, "Her price is ₹25,000: her plan is ready for you to send.");
  assert.equal(new URL(mine!.wa).searchParams.get("text"), roadmapMessage("Test", PAGE));
  // A send whose outcome WhatsApp never confirmed: the same item, asking him to check her chat first.
  const unsure = sendAskOf(waiting({ kind: "check_send", reason: "send_unsure" }), "Test Lead", "9999900001");
  assert.equal(unsure?.why, "WhatsApp did not confirm her plan went: check her chat, and send it by hand if it is not there.");
  assert.equal(unsure?.post.url, "/api/admin/roadmap/sent");
  assert.ok(new URL(sendAskOf(waiting(), "", "9999900001")!.wa).searchParams.get("text")!.startsWith("Hi, thank you"), "no name, no 'Hi there'");
  assert.equal(sendAskOf(hold(), "Test Lead", "9999900001"), null);
  // The price-tap ask is unchanged by it.
  assert.equal(priceAskOf(hold(), "Test Lead", PRICE_TIERS)?.key, "price:uid_test_1");
});

test("Needs you: a send ask comes after the price asks and before reports", () => {
  const asks = [
    priceAskOf(hold({ bookingUid: "uid_a" }), "Test Lead", PRICE_TIERS)!,
    sendAskOf(waiting({ bookingUid: "uid_b" }), "Example Two", "9999900002")!,
    { kind: "report" as const, key: "report:file_c", name: "Test Lead", why: "", reportUrl: null, chat: "/inbox" },
  ];
  assert.deepEqual(needsOf({ asks: [asks[2], asks[1], asks[0]] }, NOW).map((n) => n.key), ["price:uid_a", "send:uid_b", "report:file_c"]);
});

test("Sent by hand posts the ask's body, her booking uid, through the desk's one POST", () => {
  const aaj = code("app/admin/Aaj.tsx");
  assert.match(aaj, /deskPost\(hooks\.adminKey, url, need\.post\.body\)/);
  assert.match(aaj, /onClick=\{\(\) => void sent\(\)\}>Sent by hand</);
  assert.match(aaj, /href=\{wa\} target="_blank">Open WhatsApp</);
  assert.match(aaj, /n\.kind === "send" \? \(\s*<SendItem /);
  // The route names and numbers her from her booking, the join the price ask uses.
  const today = code("app/api/admin/today/route.ts");
  assert.match(today, /const j = byUid\.get\(h\.bookingUid\);\s*const price = priceAskOf\(h, j\?\.name \?\? "", PRICE_TIERS\);\s*if \(price\) return price;\s*if \(j && !planMayGo\(j, planStops, planMuted\)\) return \[\];\s*return sendAskOf\(h, j\?\.name \?\? "", j\?\.phone \?\? ""\) \?\? \[\];/);
  // One STOP read and one do-not-message read for all of them, on every number of theirs, and only when a plan waits.
  assert.match(today, /const planPhones = roadmapHolds\.flatMap\(\(h\) => phonesOf\(byUid\.get\(h\.bookingUid\)\?\.keys \?\? \[\]\)\);/);
  assert.match(today, /planPhones\.length \? await Promise\.all\(\[optedOutSet\(planPhones\), messagesOffSet\(\)\]\)/);
});

test("send: a plan is not offered once she has paid anything, said STOP or is on his do-not-message list, by any of her numbers", () => {
  const her = (over: { won?: boolean; paid?: (number | null)[] } = {}) => ({
    won: over.won ?? false, keys: ["e:test.lead@example.com", "p:9999900001", "p:9999900002"], person: { rows: (over.paid ?? [null]).map((paidAmount) => ({ paidAmount })) },
  });
  const none = new Set<string>();
  assert.equal(planMayGo(her(), none, none), true);
  assert.equal(planMayGo(her({ paid: [null, 299] }), none, none), true, "₹299 is not a part of the fee");
  assert.equal(planMayGo(her({ won: true }), none, none), false);
  assert.equal(planMayGo(her({ paid: [2000, null] }), none, none), false, "the token");
  for (const phone of ["9999900001", "9999900002"]) {
    assert.equal(planMayGo(her(), new Set([phone]), none), false, "STOP");
    assert.equal(planMayGo(her(), none, new Set([phone])), false, "do not message");
  }
  assert.equal(planMayGo(her(), new Set(["9999900003"]), new Set(["9999900003"])), true, "another woman's number");
  // A list that could not be read: nothing is offered, as the jobs hold their sends.
  assert.equal(planMayGo(her(), null, none), false);
  assert.equal(planMayGo(her(), none, null), false);
});

// ── Report asks ─────────────────────────────────────────────────────────────

test("report: every reader reason has a line", () => {
  assert.deepEqual(Object.keys(REPORT_REASON_LABEL).sort(), [...NEEDS_CHECK_REASONS].sort());
});

test("report: only women the route named (a live booking), one each, her newest; the chat opens in the inbox", () => {
  const names = new Map([["pk_a", "Test Lead"], ["pk_b", "Example Two"]]);
  const asks = reportAsksOf(
    [
      { phoneKey: "pk_a", fileId: "file_a2", reason: "name_mismatch", receivedAt: NOW - HOUR },
      { phoneKey: "pk_x", fileId: "file_x", reason: "not_a_lab_report", receivedAt: NOW - 2 * HOUR },
      { phoneKey: "pk_a", fileId: "file_a1", reason: "no_date", receivedAt: NOW - 3 * HOUR },
      { phoneKey: "pk_b", fileId: "file_b", reason: "no_consent", receivedAt: NOW - 4 * HOUR },
    ],
    names,
  );
  assert.deepEqual(asks, [
    { kind: "report", key: "report:file_a2", name: "Test Lead", why: "Name on report is not hers.", reportUrl: null, chat: "/inbox" },
    { kind: "report", key: "report:file_b", name: "Example Two", why: "Sent before the reading notice.", reportUrl: null, chat: "/inbox" },
  ]);
});

// ── Map, leads, health ──────────────────────────────────────────────────────

test("map: epoch times become ISO; no map is null", () => {
  assert.equal(mapMarksOf(undefined), null);
  assert.equal(mapMarksOf(null), null);
  assert.deepEqual(mapMarksOf({ sentAt: NOW - HOUR, openedAt: null }), { sentAt: iso(NOW - HOUR), openedAt: null });
  assert.deepEqual(mapMarksOf({ sentAt: NOW - HOUR, openedAt: NOW }), { sentAt: iso(NOW - HOUR), openedAt: iso(NOW) });
});

test("leads: a card becomes the row's fields and her map, nothing else", () => {
  const c = card({ bookingUid: "uid_test_2" });
  const map = { sentAt: iso(NOW), openedAt: null };
  assert.deepEqual(aajLeadOf(c, map), {
    key: c.key, name: c.name, stage: c.stage, score: c.score, lead: c.lead, steps: c.steps,
    firstLeadAt: c.firstLeadAt, bookingUid: "uid_test_2", map,
  });
});

test("health: green is ok with no reasons; red carries them", () => {
  const checks = { ads: "ok", whatsapp: "ok", fathom: "ok", meta: "ok", cron: "ok" } as const;
  assert.deepEqual(aajHealthOf({ dot: "green", reasons: [], checks }), { ok: true, reasons: [] });
  assert.deepEqual(aajHealthOf({ dot: "red", reasons: ["Ads spent ₹0 yesterday."], checks: { ...checks, ads: "alert" } }), { ok: false, reasons: ["Ads spent ₹0 yesterday."] });
});

// ── No-show cases, from the route's own bookings ────────────────────────────

const booking = (o: Partial<BookingRecord>): BookingRecord => ({
  uid: "uid_test_b", createdAt: iso(NOW - 48 * HOUR), startAt: iso(NOW - 3 * HOUR), cancelled: false,
  name: "Test Lead", email: "test.lead@example.com", phone: "+91 99999 00001", ...o,
});

test("no-show: a free call 2 to 24 hours ago with no Calls row is listed while Fathom is down, and only then", () => {
  const bookings = showUpBookingsOf([
    booking({ uid: "uid_open" }),
    booking({ uid: "uid_cancelled", cancelled: true }),
    booking({ uid: "uid_marked_n" }),
    booking({ uid: "uid_too_old", startAt: iso(NOW - 30 * HOUR) }),
    booking({ uid: "uid_too_new", startAt: iso(NOW - HOUR) }),
    booking({ uid: "uid_no_phone", phone: "" }),
  ]);
  assert.deepEqual(bookings[0], {
    uid: "uid_open", startMs: NOW - 3 * HOUR, status: "accepted", eventSlug: "", phones: ["9999900001"],
    name: "Test Lead", email: "test.lead@example.com", rescheduledFromUid: "",
  });
  // The route turns lib/metrics' attended (true / false / null) into the Calls tab's Y / N / "".
  const outcomes = callOutcomesFrom([{ bookingUid: "uid_marked_n", attended: "N" }, { bookingUid: "uid_open", attended: "" }]);
  const down = noShowCasesForOwner({ bookings, outcomes, healthy: false, now: NOW });
  assert.deepEqual(down.map((c) => c.uid), ["uid_open"]);
  assert.deepEqual(noShowCasesForOwner({ bookings, outcomes, healthy: true, now: NOW }), []);
});

test("Needs you: a call under a day old is asked about only when the feed lists it in noShowUids", () => {
  const markCall: CardAction = { id: "mark_call", kind: "mark_call", label: "Did she join?", step: "call", reason: "" };
  const fresh = card({ key: "k_fresh", bookingUid: "uid_open", callAt: iso(NOW - 3 * HOUR), primary: markCall });
  const other = card({ key: "k_other", bookingUid: "uid_other", callAt: iso(NOW - 4 * HOUR), primary: markCall });
  assert.deepEqual(needsOf({ cards: [fresh, other] }, NOW), []);
  assert.deepEqual(needsOf({ cards: [fresh, other], noShowUids: ["uid_open"] }, NOW).map((n) => n.key), ["outcome:k_fresh"]);
});

// ── The route, read as source ───────────────────────────────────────────────

test("the Today feed carries Aaj's fields, built from reads it already makes", () => {
  const today = code("app/api/admin/today/route.ts");
  // Yesterday's spend is lib/health-alerts' India day, never cachedSpend's window (which runs to now).
  assert.match(today, /ads: await readAdsCache\(istYesterday\(now\)\),/);
  assert.match(today, /return \{ adSpendYesterday: inputs\.yesterdaySpend, health: aajHealthOf\(healthDot\(inputs, now\)\) \};/);
  assert.match(today, /collectedThisMonth: month\.revenue,/);
  for (const field of ["leads7d,", "asks,", "noShowUids,"]) assert.ok(today.includes(`\n    ${field}\n`), field);
  // Each new D1 read is one for everyone, and an unreadable one empties only its block.
  assert.match(today, /readMapChips\(db, phones\.map\(\(p\) => keyOfPhone\.get\(p\) \?\? ""\)\.filter\(Boolean\), now\)/);
  assert.match(today, /getLedgerDb\(\)\.then\(\(db\) => listRoadmapHolds\(db, now\)\)\.catch\(\(\) => \[\]\)/);
  assert.match(today, /reportsNeedingCheck\(\{ limit: 50 \}\)\.catch\(\(\) => \[\]\)/);
  // No-show cases come from the bookings and Calls records already loaded: no Cal.com fetch of its own.
  assert.match(today, /bookings: showUpBookingsOf\(metricsData\.bookings\),/);
  assert.doesNotMatch(today, /fetchCalBookingState|fetchAllBookings|fetchBookings/);
  // Tomorrow's calls get a card.
  assert.match(today, /j\.state === "booked" && !j\.booking!\.cancelled && sameIstDay\(start, now \+ DAY_MS\)/);
});
