/**
 * lib/roadmap.test.ts — the send-or-hold decision on fake calls, the D1
 * record (on real SQLite through lib/sqlite-d1.testkit), the page reader, the
 * desk and follow-up readers, and the recording-consent lookup.
 * Run: node --test --experimental-strip-types lib/roadmap.test.ts
 *
 * Every person here is made up ("Test Lead", 9999900001).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";
import { CONSENTS_DDL } from "./consent.ts";
import { hashKey } from "./journey-store.ts";
import type { PaymentLinks } from "./payment-links.ts";
import {
  CLAIM_TTL_MS,
  PAGE_DAYS,
  ROADMAPS_DDL,
  callRecordingConsent,
  callRecordingConsents,
  claimRoadmapSend,
  confirmRoadmapPrice,
  decideRoadmap,
  ensureRoadmap,
  factsFromExtraction,
  holdRoadmap,
  isToken,
  latestSentByPhone,
  listRoadmapHolds,
  markRoadmapOpened,
  markRoadmapSent,
  newToken,
  noteRoadmapWaiting,
  phoneKeyOf,
  readRoadmap,
  readSentRoadmaps,
  readyRoadmap,
  releaseRoadmapClaim,
  roadmapFacts,
  roadmapForPage,
  roadmapUrl,
  saveRoadmapFacts,
  type ExtractionForRoadmap,
} from "./roadmap.ts";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 12, 8, 0); // 13:30 IST
const PHONE = "9999900001";
const LINKS = {
  "15000": "https://payments.cashfree.com/links/aaaaaaaaaa",
  "30000": "https://payments.cashfree.com/links/bbbbbbbbbb",
};

// ── The table ────────────────────────────────────────────────────────────────

test("the lazy DDL and migrations/0033 describe the same table", () => {
  const norm = (sql: string) =>
    sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").replace(/\s*;\s*/g, ";").replace(/;$/, "").trim();
  const file = read("migrations/0033_roadmaps.sql");
  assert.equal(norm(ROADMAPS_DDL.join(";")), norm(file));
  assert.match(file, /Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote/);
  assert.doesNotMatch(file.replace(/--[^\n]*/g, ""), /\b(DROP|DELETE)\b/i);
  assert.doesNotMatch(norm(file), /\b(email|name|phone10|phone TEXT|tsh|report)\b/i);
});

test("a token is 43 base64url characters and never repeats", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const t = newToken();
    assert.ok(isToken(t), t);
    assert.ok(!seen.has(t));
    seen.add(t);
  }
  for (const bad of ["", "abc", "x".repeat(42), "x".repeat(44), "+".repeat(43), `${"a".repeat(42)}/`, null, 43]) {
    assert.equal(isToken(bad), false);
  }
  assert.equal(roadmapUrl("T"), "https://www.swapnilumbarkarfitness.in/r/T");
});

// ── The decision, on fake calls ──────────────────────────────────────────────
//
// Each case is a made-up call and what the transcript reader returns for it.
// The reader itself (lib/call-extract) is never called from a test.

type Case = { transcript: string; extraction: ExtractionForRoadmap };

const CLEAR: Case = {
  transcript: "Coach: The full 12 weeks is 30,000 rupees, totally. Test Lead: Okay, let me think.",
  extraction: { programme_totals_quoted: [30000], price_clear: true, discount_offered: false, roadmap_extras_named: ["indian_meals"] },
};
const DISCOUNT: Case = {
  transcript: "Coach: It is 30,000. Test Lead: That is a lot. Coach: For you I can do 25,000.",
  extraction: { programme_totals_quoted: [30000, 25000], price_clear: false, discount_offered: true, roadmap_extras_named: [] },
};
const DISCOUNT_ONE_TOTAL: Case = {
  transcript: "Coach: It is 30,000, and just 5,000 today to hold your place, the rest less a little.",
  extraction: { programme_totals_quoted: [30000], price_clear: true, discount_offered: true, roadmap_extras_named: [] },
};
const NO_PRICE: Case = {
  transcript: "Coach: Let us talk about your routine. Test Lead: I will think and come back.",
  extraction: { programme_totals_quoted: [], price_clear: false, discount_offered: false, roadmap_extras_named: [] },
};
const TWO_PRICES: Case = {
  transcript: "Coach: The 12 weeks is 30,000, or the shorter plan at 15,000.",
  extraction: { programme_totals_quoted: [30000, 15000], price_clear: false, discount_offered: false, roadmap_extras_named: [] },
};

const decide = (c: Case, consent: "granted" | "refused" | "unknown" = "granted", typedPrice: number | null = null, links: PaymentLinks = LINKS) =>
  decideRoadmap({ consent, facts: factsFromExtraction(c.extraction), links, typedPrice });

test("clear price, consent given: it goes by itself at that price, with the extras he named", () => {
  assert.deepEqual(decide(CLEAR), { send: true, price: 30000, extras: ["indian_meals"] });
});

test("a discount said: it waits for his tap, offering the first price", () => {
  assert.deepEqual(decide(DISCOUNT), { send: false, reason: "two_prices", suggested: 30000, extras: [] });
  assert.deepEqual(decide(DISCOUNT_ONE_TOTAL), { send: false, reason: "discount", suggested: 30000, extras: [] });
});

test("no price said: it waits, with no price to offer unless he typed one on the desk", () => {
  assert.deepEqual(decide(NO_PRICE), { send: false, reason: "no_price", suggested: null, extras: [] });
  assert.deepEqual(decide(NO_PRICE, "granted", 15000), { send: false, reason: "no_price", suggested: 15000, extras: [] });
});

test("two prices said: it waits, offering the first", () => {
  assert.deepEqual(decide(TWO_PRICES), { send: false, reason: "two_prices", suggested: 30000, extras: [] });
});

test("no consent, or no answer on record: the facts are not used at all, not even the extras", () => {
  assert.deepEqual(decide(CLEAR, "refused"), { send: false, reason: "no_consent", suggested: null, extras: [] });
  assert.deepEqual(decide(CLEAR, "unknown"), { send: false, reason: "no_consent", suggested: null, extras: [] });
  // A price he typed himself is still offered first.
  assert.deepEqual(decide(CLEAR, "refused", 30000), { send: false, reason: "no_consent", suggested: 30000, extras: [] });
});

test("the other holds: not read, unsure, not a price tier, no link, typed differs", () => {
  assert.deepEqual(decideRoadmap({ consent: "granted", facts: null, links: LINKS, typedPrice: 20000 }), {
    send: false,
    reason: "not_read",
    suggested: 20000,
    extras: [],
  });
  const unsure = factsFromExtraction({ ...CLEAR.extraction, price_clear: false });
  assert.equal(decideRoadmap({ consent: "granted", facts: unsure, links: LINKS }).send, false);
  assert.equal((decideRoadmap({ consent: "granted", facts: unsure, links: LINKS }) as { reason: string }).reason, "unsure");
  const odd = factsFromExtraction({ ...CLEAR.extraction, programme_totals_quoted: [27000] });
  assert.deepEqual(decideRoadmap({ consent: "granted", facts: odd, links: LINKS }), {
    send: false,
    reason: "not_a_tier",
    suggested: null,
    extras: ["indian_meals"],
  });
  assert.equal((decide(CLEAR, "granted", null, { "15000": LINKS["15000"] }) as { reason: string }).reason, "no_link");
  assert.deepEqual(decide(CLEAR, "granted", 25000), { send: false, reason: "typed_differs", suggested: 25000, extras: ["indian_meals"] });
  // The same price typed on the desk is no conflict.
  assert.equal(decide(CLEAR, "granted", 30000).send, true);
});

test("facts from the reader: whole rupees, each once, unknown extras dropped; an old extraction is never clear", () => {
  assert.deepEqual(
    factsFromExtraction({
      programme_totals_quoted: [30000.4, 30000, -5, Number.NaN, 15000],
      price_clear: true,
      discount_offered: false,
      roadmap_extras_named: ["demo_videos", "free_supplements", "demo_videos"],
    }),
    { totals: [30000, 15000], priceClear: true, discount: false, extras: ["demo_videos"] },
  );
  assert.deepEqual(factsFromExtraction({ price_pitched: 30000, discount_offered: false }), {
    totals: [30000],
    priceClear: false,
    discount: false,
    extras: [],
  });
});

// ── D1 ───────────────────────────────────────────────────────────────────────

async function fresh() {
  const t = sqliteD1();
  const key = await phoneKeyOf(PHONE);
  return { ...t, key };
}

test("a call's row is made once, with a token, her phone key and nothing raw", async () => {
  const { db, sql, key } = await fresh();
  const a = await ensureRoadmap(db, { bookingUid: "bk_1", phoneKey: key, callAt: NOW - DAY, now: NOW });
  const b = await ensureRoadmap(db, { bookingUid: "bk_1", phoneKey: key, callAt: NOW - DAY, now: NOW + 1 });
  assert.ok(a && b && isToken(a.token));
  assert.equal(a.token, b.token);
  assert.equal(a.status, "new");
  assert.equal(key, await hashKey(`p:${PHONE}`));
  const dump = JSON.stringify(sql.prepare("SELECT * FROM roadmaps").all());
  assert.ok(!dump.includes(PHONE));
});

test("facts are saved for a call not priced yet, and never over one already priced", async () => {
  const { db, key } = await fresh();
  const facts = factsFromExtraction(CLEAR.extraction);
  assert.equal(await saveRoadmapFacts(db, { bookingUid: "bk_1", phone: `+91 ${PHONE}`, callAt: NOW, facts, now: NOW }), true);
  const row = await readRoadmap(db, "bk_1");
  assert.equal(row?.phone_key, key);
  assert.deepEqual(row && roadmapFacts(row), facts);
  assert.equal(await readyRoadmap(db, "bk_1", { price: 30000, extras: facts.extras, by: "auto", now: NOW }), true);
  const other = factsFromExtraction(TWO_PRICES.extraction);
  assert.equal(await saveRoadmapFacts(db, { bookingUid: "bk_1", phone: PHONE, callAt: NOW, facts: other, now: NOW }), false);
  assert.deepEqual(roadmapFacts((await readRoadmap(db, "bk_1"))!), facts);
  // No number, no save.
  assert.equal(await saveRoadmapFacts(db, { bookingUid: "bk_2", phone: "12", callAt: NOW, facts, now: NOW }), false);
});

test("hold, his tap, claim, sent: each step once, in order", async () => {
  const { db, key } = await fresh();
  await ensureRoadmap(db, { bookingUid: "bk_1", phoneKey: key, callAt: NOW - DAY, now: NOW });
  assert.equal(await holdRoadmap(db, "bk_1", { reason: "two_prices", suggested: 30000, extras: ["app_access"] }), true);
  assert.equal(await claimRoadmapSend(db, "bk_1", NOW), false, "a held one cannot be claimed");

  assert.deepEqual(await confirmRoadmapPrice(db, "bk_1", 27000, NOW), { ok: false, reason: "not_a_tier" });
  assert.deepEqual(await confirmRoadmapPrice(db, "nope", 30000, NOW), { ok: false, reason: "not_found" });
  assert.deepEqual(await confirmRoadmapPrice(db, "bk_1", 30000, NOW), { ok: true });
  let row = (await readRoadmap(db, "bk_1"))!;
  assert.equal(row.status, "ready");
  assert.equal(row.price, 30000);
  assert.equal(row.priced_by, "owner");
  assert.equal(row.expires_at, NOW + PAGE_DAYS * DAY);
  assert.equal(row.extras, JSON.stringify(["app_access"]), "his tap keeps the extras");

  assert.equal(await claimRoadmapSend(db, "bk_1", NOW), true);
  assert.equal(await claimRoadmapSend(db, "bk_1", NOW + 1000), false, "a second run is refused");
  assert.deepEqual(await confirmRoadmapPrice(db, "bk_1", 15000, NOW + 1000), { ok: false, reason: "in_flight" });
  await releaseRoadmapClaim(db, "bk_1", "send_failed");
  assert.equal(await claimRoadmapSend(db, "bk_1", NOW + 2000), true);
  assert.equal(await markRoadmapSent(db, "bk_1", { via: "session", now: NOW + 3000 }), true);
  row = (await readRoadmap(db, "bk_1"))!;
  assert.equal(row.status, "sent");
  assert.equal(row.sent_at, NOW + 3000);
  assert.equal(row.claimed_at, null);
  assert.deepEqual(await confirmRoadmapPrice(db, "bk_1", 15000, NOW), { ok: false, reason: "already_sent" });
  assert.equal(await markRoadmapSent(db, "bk_1", { via: "session", now: NOW + 4000 }), false);
  assert.equal(await holdRoadmap(db, "bk_1", { reason: "unsure", suggested: null, extras: [] }), false);
});

test("a claim is never taken over, however old, and his tap cannot re-price it; only a release frees it", async () => {
  const { db, key } = await fresh();
  await ensureRoadmap(db, { bookingUid: "bk_1", phoneKey: key, callAt: NOW, now: NOW });
  await readyRoadmap(db, "bk_1", { price: 15000, extras: [], by: "auto", now: NOW });
  assert.equal(await claimRoadmapSend(db, "bk_1", NOW), true);
  assert.equal(await claimRoadmapSend(db, "bk_1", NOW + 60_000), false);
  assert.equal(await claimRoadmapSend(db, "bk_1", NOW + 121_000), false);
  assert.equal(await claimRoadmapSend(db, "bk_1", NOW + DAY), false);
  assert.deepEqual(await confirmRoadmapPrice(db, "bk_1", 30000, NOW + DAY), { ok: false, reason: "in_flight" });
  assert.equal((await readRoadmap(db, "bk_1"))?.price, 15000);
  await releaseRoadmapClaim(db, "bk_1", "send_failed");
  assert.equal(await claimRoadmapSend(db, "bk_1", NOW + DAY), true);
});

test("sent by hand is refused while a send holds a fresh claim; the send's own mark is not, and an old claim is his to settle", async () => {
  const { db, key } = await fresh();
  for (const uid of ["bk_1", "bk_2", "bk_3"]) {
    await ensureRoadmap(db, { bookingUid: uid, phoneKey: key, callAt: NOW, now: NOW });
    await readyRoadmap(db, uid, { price: 15000, extras: [], by: "auto", now: NOW });
  }
  assert.equal(await claimRoadmapSend(db, "bk_1", NOW), true);
  assert.equal(await markRoadmapSent(db, "bk_1", { via: "phone", now: NOW + 1000 }), false);
  assert.equal(await markRoadmapSent(db, "bk_1", { via: "session", now: NOW + 2000 }), true);
  assert.equal((await readRoadmap(db, "bk_1"))?.sent_via, "session");

  assert.equal(await claimRoadmapSend(db, "bk_2", NOW), true);
  assert.equal(await markRoadmapSent(db, "bk_2", { via: "phone", now: NOW + CLAIM_TTL_MS - 1 }), false);
  assert.equal(await markRoadmapSent(db, "bk_2", { via: "phone", now: NOW + CLAIM_TTL_MS }), true);

  assert.equal(await markRoadmapSent(db, "bk_3", { via: "phone", now: NOW }), true, "no claim");
});

// ── Her page ─────────────────────────────────────────────────────────────────

test("her page: 404 for an unknown, unpriced or expired token; reading it records nothing; markRoadmapOpened keeps her first open", async () => {
  const { db, sql, key } = await fresh();
  const row = (await ensureRoadmap(db, { bookingUid: "bk_1", phoneKey: key, callAt: NOW - DAY, now: NOW }))!;
  assert.equal(await roadmapForPage(db, "not-a-token", NOW), null);
  assert.equal(await roadmapForPage(db, newToken(), NOW), null);
  assert.equal(await roadmapForPage(db, row.token, NOW), null, "no price yet");
  assert.equal(await roadmapForPage(null, row.token, NOW), null);

  await holdRoadmap(db, "bk_1", { reason: "no_price", suggested: null, extras: ["demo_videos", "bogus" as never] });
  await confirmRoadmapPrice(db, "bk_1", 30000, NOW);
  const openedAt = () => (sql.prepare("SELECT opened_at FROM roadmaps WHERE booking_uid = 'bk_1'").get() as { opened_at: number | null }).opened_at;
  assert.deepEqual(await roadmapForPage(db, row.token, NOW + 1000), { price: 30000, extras: ["demo_videos"], callAt: NOW - DAY, openedAt: null });
  assert.equal(openedAt(), null, "a read is not an open");

  await markRoadmapOpened(db, row.token, NOW + 2000);
  await markRoadmapOpened(db, row.token, NOW + 5000);
  assert.equal(openedAt(), NOW + 2000);
  assert.equal((await roadmapForPage(db, row.token, NOW + 6000))?.openedAt, NOW + 2000);
  assert.equal(await roadmapForPage(db, row.token, NOW + PAGE_DAYS * DAY), null, "expired");
});

test("/r: a link preview (WhatsApp, Meta's fetcher), a crawler or a prefetch gets the title alone; her open is written after the response, never for a preview", () => {
  const page = read("app/r/[token]/page.tsx");
  const load = page.slice(page.indexOf("async function loadView("), page.indexOf("export default async function RoadmapPage"));
  assert.match(page, /import \{ OPEN_IN_BROWSER, countsAsOpen \} from "@\/lib\/blocker-map";/);
  const gate = load.indexOf('if (!countsAsOpen(h.get("user-agent"), h.get("sec-purpose") ?? h.get("purpose"))) return "preview";');
  assert.ok(gate > 0, "the preview gate is in loadView");
  // After the token's own row (an unknown token still answers 404) ...
  assert.ok(load.indexOf("roadmapForPage(") < gate && load.indexOf("if (!page) return null;") < gate);
  // ... before the payment links and the view are read, and before her open is written.
  for (const later of ["readPaymentLinks(", "roadmapView(", "after(", "markRoadmapOpened("]) {
    assert.ok(load.indexOf(later) > gate, `${later} comes after the preview gate`);
  }
  // The write runs after the response, and a failed write is logged, never thrown at her page.
  assert.match(load, /if \(page\.openedAt === null\) \{\s*after\(\(\) =>\s*markRoadmapOpened\(db, token, Date\.now\(\)\)\.catch\(\(err\) =>\s*console\.error\(/);
  assert.equal(page.split("markRoadmapOpened(").length - 1, 1, "the page writes her open in one place only");
  // lib/roadmap's page reader no longer writes.
  const reader = read("lib/roadmap.ts");
  const forPage = reader.slice(reader.indexOf("export async function roadmapForPage("), reader.indexOf("export async function markRoadmapOpened("));
  assert.doesNotMatch(forPage, /UPDATE/);

  const component = page.slice(page.indexOf("export default async function RoadmapPage"));
  assert.ok(component.indexOf("if (!v) notFound();") < component.indexOf('if (v === "preview")'));
  const branch = /if \(v === "preview"\) \{\s*return \(([\s\S]*?)\);\s*\}/.exec(component);
  assert.ok(branch, "the page has a preview branch");
  const expressions = [...branch[1].matchAll(/>\{([^}]*)\}</g)].map((m) => m[1]);
  assert.deepEqual(expressions, ["CSS", "COPY.pageTitle", "OPEN_IN_BROWSER"], "the preview prints the page title and the fixed open-in-browser line, nothing else");
  assert.doesNotMatch(branch[1], /v\.|price|payUrl|token/);
  assert.doesNotMatch(page, /generateMetadata/);
  assert.match(page, /robots: \{ index: false, follow: false/);
  assert.match(page, /referrer: "no-referrer"/);
});

// ── The desk and the follow-ups ──────────────────────────────────────────────

test("the desk lists calls waiting for a price, and priced ones that cannot go by themselves", async () => {
  const { db, key } = await fresh();
  const make = async (uid: string, callAt: number) => ensureRoadmap(db, { bookingUid: uid, phoneKey: key, callAt, now: NOW });
  await make("held", NOW - DAY);
  await holdRoadmap(db, "held", { reason: "discount", suggested: 30000, extras: [] });
  const shut = (await make("shut", NOW - 2 * DAY))!;
  await readyRoadmap(db, "shut", { price: 15000, extras: [], by: "auto", now: NOW });
  await noteRoadmapWaiting(db, "shut", "window_closed");
  await make("nolink", NOW - 3 * DAY);
  await readyRoadmap(db, "nolink", { price: 30000, extras: [], by: "owner", now: NOW });
  await noteRoadmapWaiting(db, "nolink", "no_link");
  await make("ready", NOW - DAY);
  await readyRoadmap(db, "ready", { price: 15000, extras: [], by: "auto", now: NOW });
  await make("old", NOW - 9 * DAY);
  await holdRoadmap(db, "old", { reason: "no_price", suggested: null, extras: [] });
  const stuck = (await make("stuck", NOW - 4 * DAY))!;
  await readyRoadmap(db, "stuck", { price: 30000, extras: [], by: "auto", now: NOW });
  await noteRoadmapWaiting(db, "stuck", "window_closed");
  await claimRoadmapSend(db, "stuck", NOW - 3 * 60_000);
  await make("flying", NOW - 4 * DAY);
  await readyRoadmap(db, "flying", { price: 30000, extras: [], by: "auto", now: NOW });
  await claimRoadmapSend(db, "flying", NOW - 1000);
  await make("sent", NOW - DAY);
  await readyRoadmap(db, "sent", { price: 15000, extras: [], by: "auto", now: NOW });
  await claimRoadmapSend(db, "sent", NOW);
  await markRoadmapSent(db, "sent", { via: "template", now: NOW });

  const holds = await listRoadmapHolds(db, NOW);
  assert.deepEqual(
    holds.map((h) => [h.bookingUid, h.kind, h.reason, h.suggested, h.price]),
    [
      ["held", "confirm_price", "discount", 30000, null],
      ["shut", "waiting", "window_closed", null, 15000],
      ["nolink", "waiting", "no_link", null, 30000],
      ["stuck", "check_send", "send_unsure", null, 30000],
    ],
  );
  assert.equal(holds[0].url, null);
  assert.equal(holds[1].url, roadmapUrl(shut.token));
  assert.equal(holds[3].url, roadmapUrl(stuck.token));
  assert.deepEqual(await listRoadmapHolds(null, NOW), []);
});

test("the follow-ups read when each roadmap went, its price and link; the newest per phone wins", async () => {
  const { db, key } = await fresh();
  const other = await phoneKeyOf("9999900002");
  for (const [uid, pk, sentAt] of [["a", key, NOW - 3 * DAY], ["b", key, NOW - DAY], ["c", other, NOW - 2 * DAY]] as const) {
    await ensureRoadmap(db, { bookingUid: uid, phoneKey: pk, callAt: sentAt - DAY, now: NOW });
    await readyRoadmap(db, uid, { price: 30000, extras: [], by: "auto", now: NOW });
    await markRoadmapSent(db, uid, { via: "session", now: sentAt });
  }
  const sent = await readSentRoadmaps(db, NOW - 10 * DAY);
  assert.deepEqual(sent.map((s) => s.bookingUid), ["b", "c", "a"]);
  assert.match(sent[0].url, /^https:\/\/www\.swapnilumbarkarfitness\.in\/r\/[A-Za-z0-9_-]{43}$/);
  const latest = latestSentByPhone(sent);
  assert.equal(latest.get(key)?.bookingUid, "b");
  assert.equal(latest.get(other)?.sentAt, NOW - 2 * DAY);
  assert.deepEqual(await readSentRoadmaps(db, NOW), []);
  assert.deepEqual(await readSentRoadmaps(null, 0), []);
});

// ── Consent ──────────────────────────────────────────────────────────────────

test("recording consent: the latest answer for her phone key or any lead id decides", async () => {
  const { db, sql } = sqliteD1({ schema: CONSENTS_DDL });
  const pk = await phoneKeyOf(PHONE);
  const add = (lead: string, phoneKey: string | null, kind: string, granted: 0 | 1) =>
    sql
      .prepare("INSERT INTO consents (lead_id, phone_key, kind, wording_version, granted, at) VALUES (?, ?, ?, 'v', ?, 't')")
      .run(lead, phoneKey, kind, granted);

  assert.equal(await callRecordingConsent(db, { phoneKey: pk, leadIds: ["dq_1"] }), "unknown");
  add("dq_1", null, "call_recording", 1);
  assert.equal(await callRecordingConsent(db, { phoneKey: pk, leadIds: ["dq_1"] }), "granted");
  assert.equal(await callRecordingConsent(db, { phoneKey: pk }), "unknown", "the row carries no phone key");
  add("dq_2", pk, "call_recording", 0);
  assert.equal(await callRecordingConsent(db, { phoneKey: pk, leadIds: ["dq_1"] }), "refused", "the later no wins");
  add("dq_1", null, "quiz_gate", 1);
  assert.equal(await callRecordingConsent(db, { phoneKey: pk, leadIds: ["dq_1"] }), "refused", "another kind does not count");
  assert.equal(await callRecordingConsent(db, { leadIds: ["dq_1"] }), "granted");
  assert.equal(await callRecordingConsent(db, {}), "unknown");
  assert.equal(await callRecordingConsent(null, { phoneKey: pk }), "unknown");
  // No consents table, or D1 down: unknown, never granted.
  assert.equal(await callRecordingConsent(sqliteD1().db, { phoneKey: pk }), "unknown");
  assert.equal(await callRecordingConsent(sqliteD1({ schema: CONSENTS_DDL, failReads: true }).db, { phoneKey: pk }), "unknown");
});

test("recording consent for several women: one read, the answers in the order asked", async () => {
  const store = sqliteD1({ schema: CONSENTS_DDL });
  const [a, b, c] = await Promise.all(["9999900001", "9999900002", "9999900003"].map(phoneKeyOf));
  const add = (lead: string, phoneKey: string | null, granted: 0 | 1) =>
    store.sql
      .prepare("INSERT INTO consents (lead_id, phone_key, kind, wording_version, granted, at) VALUES (?, ?, 'call_recording', 'v', ?, 't')")
      .run(lead, phoneKey, granted);
  add("dq_a", a, 0);
  add("dq_a", a, 1); // her later yes wins
  add("dq_b", null, 0); // found by lead id only
  const reads = store.reads();
  const answers = await callRecordingConsents(store.db, [
    { phoneKey: a, leadIds: ["dq_a"] },
    { phoneKey: b, leadIds: ["dq_b"] },
    { phoneKey: c, leadIds: ["dq_c"] },
    {},
  ]);
  assert.deepEqual(answers, ["granted", "refused", "unknown", "unknown"]);
  assert.equal(store.reads() - reads, 1, "one statement for all of them");

  assert.deepEqual(await callRecordingConsents(store.db, []), []);
  assert.equal(store.reads() - reads, 1, "nothing asked, nothing read");
  assert.deepEqual(await callRecordingConsents(null, [{ phoneKey: a }]), ["unknown"]);
  const down = sqliteD1({ schema: CONSENTS_DDL, failReads: true }).db;
  assert.deepEqual(await callRecordingConsents(down, [{ phoneKey: a }, { phoneKey: b }]), ["unknown", "unknown"]);

  // More keys than D1 binds in one statement: split, and every answer still found.
  const many = Array.from({ length: 50 }, (_, i) => ({ phoneKey: `pk_${i}`, leadIds: [`dq_${i}`] }));
  add("dq_49", null, 1);
  const before = store.reads();
  const out = await callRecordingConsents(store.db, many);
  assert.equal(out[49], "granted");
  assert.equal(out.filter((x) => x === "unknown").length, 49);
  assert.equal(store.reads() - before, 2);
});
