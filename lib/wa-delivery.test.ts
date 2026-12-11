/**
 * "Did it arrive?" per template: failures joined to the send by message id,
 * and Meta's marketing cap (#131049) counted on its own. Plus the Today and
 * whatsapp-status wiring, and the Messages header repair that never touches
 * row 1 beyond the four blank media cells.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  deliveryFromMessages, outcomesByTemplate, templateById, failureCodeOf, UNKNOWN_TEMPLATE, type MessageLike,
  cappedKeys, holdForCap, CAP_HOLD_MS, MARKETING_CAP_CODE,
} from "./wa-delivery.ts";
import { missingMediaHeaderCells, HEADER, MEDIA_HEADERS } from "./wa-messages.ts";
import { recordStatuses } from "./wa-status.ts";
import { hashKey } from "./journey-store.ts";
import { isMarketingTemplate } from "./wa-optout.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";

const NOW = Date.parse("2026-11-30T10:00:00Z");
const ago = (d: number) => new Date(NOW - d * 86400000).toISOString();
const out = (text: string, messageId: string, d: number): MessageLike => ({ direction: "out", text, messageId, ts: ago(d) });

// Four nudges sent, three capped by Meta: the shape PROGRESS.md recorded.
const MSGS: MessageLike[] = [
  out("[free_booking_nudge_v1] Meera", "w1", 10),
  out("[free_booking_nudge_v1] Asha", "w2", 9),
  out("[free_booking_nudge_v1] Rina", "w3", 8),
  out("[free_booking_nudge_v1] Uma", "w4", 7),
  out("[delivery failed] (#131049) Message failed to send", "w1", 10),
  out("[delivery failed] (#131049) Message failed to send", "w2", 9),
  out("[delivery failed] (#131049) Message failed to send", "w4", 7),
  out("[booking_confirmed_free_v2] Meera", "w5", 2),
  out("[delivery failed] (#131026) Message undeliverable", "w5", 2),
  out("[delivery failed] (#131049) whose template predates the mirror", "w-old", 1),
  out("Hi, sure, see you at 6", "w6", 1),
  { direction: "in", text: "[welcome_lead_v2] she typed brackets", messageId: "w7", ts: ago(1) },
  // Outside the window.
  out("[free_booking_nudge_v1] Old", "w8", 45),
];

test("sent, failed and capped per template; failures find their send by message id", () => {
  const r = deliveryFromMessages(MSGS, ago(30));
  const nudge = r.find((x) => x.name === "free_booking_nudge_v1");
  assert.deepEqual(nudge, { name: "free_booking_nudge_v1", sent: 4, failed: 3, capped: 3, codes: { "131049": 3 } });
  const conf = r.find((x) => x.name === "booking_confirmed_free_v2");
  assert.deepEqual(conf, { name: "booking_confirmed_free_v2", sent: 1, failed: 1, capped: 0, codes: { "131026": 1 } });
  const unknown = r.find((x) => x.name === UNKNOWN_TEMPLATE);
  assert.equal(unknown?.capped, 1);
  // Her own message that happens to start with brackets is not a send.
  assert.equal(r.find((x) => x.name === "welcome_lead_v2"), undefined);
});

test("the window counts what happened inside it, joined to a send from before it", () => {
  const r = deliveryFromMessages(MSGS, ago(8.5));
  const nudge = r.find((x) => x.name === "free_booking_nudge_v1");
  assert.deepEqual(nudge, { name: "free_booking_nudge_v1", sent: 2, failed: 1, capped: 1, codes: { "131049": 1 } });
});

test("the error code is read from the failure line, or null", () => {
  assert.equal(failureCodeOf("[delivery failed] (#131049) x"), 131049);
  assert.equal(failureCodeOf("[delivery failed] no reason given"), null);
  assert.equal(failureCodeOf("[free_booking_nudge_v1] (#131049)"), null);
});

test("D1 outcomes per template: delivered includes read; capped counted on its own", () => {
  const byId = templateById(MSGS);
  const rows = [
    { messageId: "w1", status: "failed" as const, statusAt: NOW - 86400000, errorCode: 131049 },
    { messageId: "w3", status: "read" as const, statusAt: NOW - 86400000, errorCode: null },
    { messageId: "w4", status: "delivered" as const, statusAt: NOW - 86400000, errorCode: null },
    { messageId: "w2", status: "sent" as const, statusAt: NOW - 40 * 86400000, errorCode: null },
    { messageId: "coach-1", status: "read" as const, statusAt: NOW - 3600000, errorCode: null },
  ];
  const r = outcomesByTemplate(rows, byId, NOW - 30 * 86400000);
  assert.deepEqual(r.find((x) => x.name === "free_booking_nudge_v1"), {
    name: "free_booking_nudge_v1", tracked: 3, delivered: 2, read: 1, failed: 1, capped: 1, codes: { "131049": 1 },
  });
  assert.equal(r.find((x) => x.name === UNKNOWN_TEMPLATE)?.read, 1, "ThyroWell and inbox replies are grouped, not lost");
});

test("Today reports the 30-day per-template counts; nothing in the send path retries a cap", () => {
  const today = readFileSync(join(import.meta.dirname, "..", "app/api/admin/today/route.ts"), "utf8");
  assert.match(today, /deliveryFromMessages\(msgs, new Date\(now - 30 \* 86400000\)\.toISOString\(\)\)/);
  assert.match(today, /health: \{ sent24, failed24, byTemplate: health, templates30d \}/);
  const status = readFileSync(join(import.meta.dirname, "..", "app/api/admin/whatsapp-status/route.ts"), "utf8");
  assert.match(status, /outcomesByTemplate\(statuses, ids, now - 7 \* 86400000\)/);
  assert.match(status, /appSecret: hasAppSecret/);
  assert.doesNotMatch(status, /process\.env\.WHATSAPP_APP_SECRET[^\n]*NextResponse/, "the secret itself is never returned");
});

// ── Messages tab header ──────────────────────────────────────────────────────

test("H1:K1 are named one cell at a time, only where blank", () => {
  const live = ["Timestamp", "Phone", "Direction", "Text", "Message ID", "Name", "Read"];
  assert.deepEqual(missingMediaHeaderCells(live), [
    { range: "Messages!H1", values: [["Media ID"]] },
    { range: "Messages!I1", values: [["Media Type"]] },
    { range: "Messages!J1", values: [["Media MIME"]] },
    { range: "Messages!K1", values: [["Media Filename"]] },
  ]);
  // A header someone typed is left alone; only the blank cell is written.
  assert.deepEqual(missingMediaHeaderCells([...live, "Media ID", "My own name", "", "Media Filename"]), [
    { range: "Messages!J1", values: [["Media MIME"]] },
  ]);
  assert.deepEqual(missingMediaHeaderCells(HEADER), []);
});

test("the media headers are found by title, never by a hardcoded column", () => {
  // A column added before the media ones moves every media header one cell right.
  const moved = ["Timestamp", "Phone", "Direction", "Text", "Message ID", "Name", "Read", "Status", ...MEDIA_HEADERS];
  assert.deepEqual(missingMediaHeaderCells(["Timestamp", "Phone", "Direction", "Text", "Message ID", "Name", "Read", "Status"], moved), [
    { range: "Messages!I1", values: [["Media ID"]] },
    { range: "Messages!J1", values: [["Media Type"]] },
    { range: "Messages!K1", values: [["Media MIME"]] },
    { range: "Messages!L1", values: [["Media Filename"]] },
  ]);
  // A layout without the media titles names nothing at all.
  assert.deepEqual(missingMediaHeaderCells(["Timestamp"], ["Timestamp", "Phone", "Direction"]), []);
  // Only media titles are ever written, each over the column HEADER gives it.
  for (const w of missingMediaHeaderCells(["Timestamp"])) {
    const title = w.values[0][0];
    assert.ok(MEDIA_HEADERS.includes(title), title);
    assert.equal(w.range, `Messages!${String.fromCharCode(65 + HEADER.indexOf(title))}1`);
  }
  const src = readFileSync(join(import.meta.dirname, "wa-messages.ts"), "utf8");
  assert.doesNotMatch(src, /MEDIA_HEADER_FROM\s*=\s*\d/, "no index derived from the list by hand");
  assert.doesNotMatch(src, /!A1:K1`/, "the row-1 read is as wide as HEADER, not a fixed K");
});

test("a short or empty read writes nothing, and A-G are never written", () => {
  assert.deepEqual(missingMediaHeaderCells(undefined), []);
  assert.deepEqual(missingMediaHeaderCells([]), []);
  assert.deepEqual(missingMediaHeaderCells(["", "Phone"]), []);
  for (const w of missingMediaHeaderCells(["Timestamp"])) assert.match(w.range, /^Messages![H-K]1$/);
  const src = readFileSync(join(import.meta.dirname, "wa-messages.ts"), "utf8");
  assert.doesNotMatch(src, /range: `\$\{MESSAGES_SHEET\}!1:1`/, "row 1 is never rewritten wholesale");
});

// ── The 24-hour hold after a per-user block (WA-10) ──────────────────────────
// Made-up numbers. wa_status is the real migration on SQLite, filled through
// the real recordStatuses, so the hash and the timestamp are the ones the
// webhook writes.

const HOUR = 3_600_000;
const CAPPED = "919999900001";
const OTHER_CODE = "919999900002";
const OLD_CAP = "919999900003";
const DELIVERED = "919999900004";
const keyOf = (phone: string) => hashKey(`p:${phone.slice(-10)}`);
const statusDb = (opts: { failReads?: boolean } = {}) =>
  sqliteD1({ schema: [readFileSync(join(import.meta.dirname, "../migrations/0009_wa_status.sql"), "utf8")], ...opts });
/** A status as the webhook stores it: Meta's time is in seconds. */
const failedAt = (id: string, phone: string, atMs: number, code: number) =>
  ({ messageId: id, status: "failed", timestamp: String(Math.floor(atMs / 1000)), errorCode: code, phone });

test("holdForCap, both ways: a marketing template to a capped number is held, everything else is sent", async () => {
  const capped = new Set([await keyOf(CAPPED)]);
  // Held: marketing AND capped.
  assert.equal(holdForCap(isMarketingTemplate("free_booking_nudge_day3_v1"), await keyOf(CAPPED), capped), true);
  // Sent: a utility template to the same capped number (a call reminder is never held).
  assert.equal(holdForCap(isMarketingTemplate("call_reminder_1h_v3"), await keyOf(CAPPED), capped), false);
  assert.equal(holdForCap(isMarketingTemplate("assessment_result_v2"), await keyOf(CAPPED), capped), false);
  // Sent: marketing to a number that is not capped.
  assert.equal(holdForCap(true, await keyOf(DELIVERED), capped), false);
  // Sent: no key for her, or nobody capped at all.
  assert.equal(holdForCap(true, "", capped), false);
  assert.equal(holdForCap(true, await keyOf(CAPPED), new Set()), false);
});

test("cappedKeys: a #131049 in the last 24 hours counts; one 25 hours old, another error code and a delivered message do not", async () => {
  const o = statusDb();
  await recordStatuses(
    [
      failedAt("wamid.cap", CAPPED, NOW - 2 * HOUR, MARKETING_CAP_CODE),
      failedAt("wamid.other", OTHER_CODE, NOW - 2 * HOUR, 131026),
      failedAt("wamid.old", OLD_CAP, NOW - 25 * HOUR, MARKETING_CAP_CODE),
      { messageId: "wamid.ok", status: "delivered", timestamp: String(Math.floor((NOW - HOUR) / 1000)), phone: DELIVERED },
    ],
    { db: async () => o.db, now: () => NOW },
  );
  const before = o.reads();
  const capped = await cappedKeys(o.db, NOW);
  assert.equal(o.reads() - before, 1, "one D1 read");
  assert.deepEqual([...capped], [await keyOf(CAPPED)]);
  assert.ok(![...capped].some((k) => k.includes(CAPPED.slice(-10))), "hashes only, never a number");
  // Exactly at 24 hours she is still held: Meta says to wait at least 24.
  assert.equal((await cappedKeys(o.db, NOW - 2 * HOUR + CAP_HOLD_MS)).size, 1);
  // One hour past the 24: no longer in the set.
  assert.equal((await cappedKeys(o.db, NOW - 2 * HOUR + CAP_HOLD_MS + HOUR)).size, 0);
});

test("cappedKeys fails open: no database, or a read that throws, is an empty set, logged once", async () => {
  assert.equal((await cappedKeys(null, NOW)).size, 0);
  assert.equal((await cappedKeys(undefined, NOW)).size, 0);
  const o = statusDb({ failReads: true });
  const errors: unknown[][] = [];
  const saved = console.error;
  console.error = (...a: unknown[]) => { errors.push(a); };
  try {
    assert.equal((await cappedKeys(o.db, NOW)).size, 0);
  } finally {
    console.error = saved;
  }
  assert.equal(errors.length, 1, "logged once");
});

// ── deliveryHealth: the last 24 hours, for the health check ─────────────────

import { deliveryHealth, DELIVERY_HEALTH_WINDOW_MS, type StatusRowLike } from "./wa-delivery.ts";

const H_NOW = Date.parse("2026-12-12T06:00:00Z");
const st = (id: string, status: StatusRowLike["status"], hoursAgo: number, errorCode: number | null = null): StatusRowLike =>
  ({ messageId: `wamid.${id}`, status, statusAt: H_NOW - hoursAgo * 3_600_000, errorCode });

test("deliveryHealth: each message counted once, as delivered, pending, capped or failed", () => {
  const h = deliveryHealth([
    st("a", "delivered", 1),
    st("b", "read", 2),
    st("c", "sent", 3),
    st("d", "failed", 4, MARKETING_CAP_CODE),
    st("e", "failed", 5, 131026),
    st("f", "failed", 6, null),
    st("g", "delivered", 25), // before the window
    st("h", "failed", 30, MARKETING_CAP_CODE), // before the window
  ], H_NOW);
  assert.ok(h);
  assert.equal(h.sinceMs, H_NOW - DELIVERY_HEALTH_WINDOW_MS);
  assert.deepEqual(
    { tracked: h.tracked, delivered: h.delivered, pending: h.pending, capped: h.capped, failed: h.failed },
    { tracked: 6, delivered: 2, pending: 1, capped: 1, failed: 2 },
  );
  assert.equal(h.deliveredRate, 0.333);
  assert.equal(h.cappedRate, 0.167);
  assert.equal(h.failedRate, 0.333);
  assert.equal(h.failureRate, 0.5);
});

test("deliveryHealth: an all-delivered day has a failure rate of 0", () => {
  const h = deliveryHealth([st("a", "delivered", 1), st("b", "read", 23.9)], H_NOW);
  assert.equal(h?.failureRate, 0);
  assert.equal(h?.deliveredRate, 1);
});

test("deliveryHealth: nothing tracked gives counts of 0 and no rates; an unreadable store is unknown", () => {
  const empty = deliveryHealth([], H_NOW);
  assert.equal(empty?.tracked, 0);
  assert.equal(empty?.failureRate, null);
  assert.equal(deliveryHealth(null, H_NOW), null);
});

test("deliveryHealth: the window can be changed, and a status stamped after now is ignored", () => {
  const rows = [st("a", "failed", 2, MARKETING_CAP_CODE), st("b", "delivered", 0.5), st("c", "delivered", -1)];
  const h = deliveryHealth(rows, H_NOW, 3_600_000);
  assert.equal(h?.tracked, 1);
  assert.equal(h?.capped, 0);
});
