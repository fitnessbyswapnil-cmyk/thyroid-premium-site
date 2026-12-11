/**
 * lib/blocker-map.test.ts — tokens, the blocker_maps table, which map is due,
 * the sheet readers and what the page prints. Made-up people only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";
import { hashKey } from "./journey-store.ts";
import { BLOCKER_COPY, PAGE, SIGN_LABELS } from "./blocker-copy.ts";
import type { VerifiedMarker } from "./report-markers.ts";
import {
  BLOCKER_MAPS_DDL,
  CALL_LENGTH_MS,
  MAP_TTL_AFTER_CALL_MS,
  MAX_REPORT_ROWS,
  buildMapView,
  bookingsFromSheet,
  callAtFor,
  claimMap,
  countsAsOpen,
  decideMap,
  findMap,
  firstNameFor,
  herLead,
  isMapToken,
  mapColumns,
  mapExpiry,
  mapUrl,
  mapsFor,
  markMapOpened,
  markMapSent,
  newToken,
  noteBookingsSeen,
  pageMarkers,
  phone10ForKey,
  phoneKeyOf,
  readBookingMaps,
  readMapChips,
  releaseMap,
  signsOf,
  tokenHash,
  type BookingMaps,
} from "./blocker-map.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** 18 Dec 2026, 11:00 IST. */
const SLOT = Date.parse("2026-12-18T05:30:00Z");
const PHONE = "9999900001";
const PHONE2 = "9999900002";

// ── Tokens ───────────────────────────────────────────────────────────────────

test("a token is 32 random bytes in base64url: 43 URL-safe characters, never the same twice", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const t = newToken();
    assert.match(t, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(isMapToken(t));
    seen.add(t);
  }
  assert.equal(seen.size, 200);
});

test("isMapToken refuses anything that is not a token's shape", () => {
  for (const bad of ["", "abc", "A".repeat(42), "A".repeat(44), `${"A".repeat(42)}=`, `${"A".repeat(42)}/`, `${"A".repeat(42)}+`, null, undefined, 42]) {
    assert.equal(isMapToken(bad), false, String(bad));
  }
  assert.equal(isMapToken("A".repeat(43)), true);
});

test("D1 keeps only the token's hash, and the link carries only the token", async () => {
  const t = "A".repeat(43);
  const h = await tokenHash(t);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, await tokenHash(t));
  assert.notEqual(h, await tokenHash("B".repeat(43)));
  assert.equal(mapUrl(t), `https://www.swapnilumbarkarfitness.in/map/${t}`);
  assert.equal(await phoneKeyOf(PHONE), await hashKey(`p:${PHONE}`));
});

test("a link expires 30 days after the call ends", () => {
  assert.equal(CALL_LENGTH_MS, HOUR);
  assert.equal(MAP_TTL_AFTER_CALL_MS, 30 * DAY);
  assert.equal(mapExpiry(SLOT), SLOT + HOUR + 30 * DAY);
});

// ── D1 ───────────────────────────────────────────────────────────────────────

test("the table in code is the table in migrations/0032", () => {
  const sql = readFileSync(join(process.cwd(), "migrations/0032_blocker_maps.sql"), "utf8");
  const stmt = sql.slice(sql.indexOf("CREATE TABLE"), sql.indexOf(");", sql.indexOf("CREATE TABLE")) + 1);
  const squash = (s: string) => s.replace(/\s+/g, " ").trim();
  assert.equal(squash(stmt), squash(BLOCKER_MAPS_DDL));
});

test("the migration applies cleanly and the code's own lazy create is a no-op after it", async () => {
  const sql = readFileSync(join(process.cwd(), "migrations/0032_blocker_maps.sql"), "utf8");
  const { db } = sqliteD1({ schema: [sql] });
  const pk = await phoneKeyOf(PHONE);
  await noteBookingsSeen(db, [{ phoneKey: pk, slotAt: SLOT }], SLOT - DAY);
  assert.ok(mapsFor(await readBookingMaps(db, [pk]), pk, SLOT).quiz);
});

test("noteBookingsSeen writes one tokenless quiz row per booking and keeps its first created_at", async () => {
  const { db, sql } = sqliteD1();
  const pk = await phoneKeyOf(PHONE);
  const t0 = SLOT - 2 * DAY;
  await noteBookingsSeen(db, [{ phoneKey: pk, slotAt: SLOT }], t0);
  await noteBookingsSeen(db, [{ phoneKey: pk, slotAt: SLOT }], t0 + HOUR);
  const rows = sql.prepare("SELECT * FROM blocker_maps").all() as Record<string, unknown>[];
  assert.equal(rows.length, 1);
  assert.equal(rows[0].version, "quiz");
  assert.equal(rows[0].token_hash, null);
  assert.equal(Number(rows[0].created_at), t0);
  assert.equal(Number(rows[0].expires_at), mapExpiry(SLOT));
  // Nothing of her but the phone key.
  assert.ok(!JSON.stringify(rows).includes(PHONE));
});

test("claimMap: one claim wins, a second loses; a release frees it; a sent map cannot be claimed or released", async () => {
  const { db } = sqliteD1();
  const pk = await phoneKeyOf(PHONE);
  const now = SLOT - DAY;
  const h1 = await tokenHash("A".repeat(43));
  const h2 = await tokenHash("B".repeat(43));
  const h3 = await tokenHash("C".repeat(43));
  assert.equal(await claimMap(db, { phoneKey: pk, slotAt: SLOT, version: "quiz", tokenHash: h1, now }), true);
  assert.equal(await claimMap(db, { phoneKey: pk, slotAt: SLOT, version: "quiz", tokenHash: h2, now }), false);

  await releaseMap(db, h1);
  assert.equal(await findMap(db, "A".repeat(43), now), null, "a released token opens nothing");
  assert.equal(await claimMap(db, { phoneKey: pk, slotAt: SLOT, version: "quiz", tokenHash: h2, now }), true);

  await markMapSent(db, h2, "text", now);
  await releaseMap(db, h2);
  assert.ok(await findMap(db, "B".repeat(43), now), "a sent map keeps its token");
  assert.equal(await claimMap(db, { phoneKey: pk, slotAt: SLOT, version: "quiz", tokenHash: h3, now }), false);

  // The report version is its own row.
  assert.equal(await claimMap(db, { phoneKey: pk, slotAt: SLOT, version: "report", tokenHash: h3, now }), true);
  const m = mapsFor(await readBookingMaps(db, [pk]), pk, SLOT);
  assert.equal(m.quiz?.sentAt, now);
  assert.equal(m.report?.claimedAt, now);
  assert.equal(m.report?.sentAt, null);
});

test("findMap: unknown, malformed and expired tokens open nothing; a live one opens her row", async () => {
  const { db } = sqliteD1();
  const pk = await phoneKeyOf(PHONE);
  const token = newToken();
  const now = SLOT - DAY;
  await claimMap(db, { phoneKey: pk, slotAt: SLOT, version: "quiz", tokenHash: await tokenHash(token), now });

  assert.equal(await findMap(db, newToken(), now), null, "unknown");
  assert.equal(await findMap(db, "not-a-token", now), null, "malformed");
  assert.equal(await findMap(db, undefined, now), null, "missing");

  const rec = await findMap(db, token, now);
  assert.ok(rec);
  assert.equal(rec.phoneKey, pk);
  assert.equal(rec.slotAt, SLOT);
  assert.equal(rec.version, "quiz");
  assert.equal(rec.openedAt, null);

  assert.ok(await findMap(db, token, mapExpiry(SLOT) - 1), "still open the minute before");
  assert.equal(await findMap(db, token, mapExpiry(SLOT)), null, "expired");
});

test("markMapOpened keeps her first view", async () => {
  const { db } = sqliteD1();
  const pk = await phoneKeyOf(PHONE);
  const token = newToken();
  const h = await tokenHash(token);
  await claimMap(db, { phoneKey: pk, slotAt: SLOT, version: "quiz", tokenHash: h, now: SLOT - DAY });
  await markMapOpened(db, h, SLOT - 20 * HOUR);
  await markMapOpened(db, h, SLOT - 2 * HOUR);
  assert.equal((await findMap(db, token, SLOT))?.openedAt, SLOT - 20 * HOUR);
});

test("readMapChips: latest send and first open per phone, live maps only, phones with none absent", async () => {
  const { db } = sqliteD1();
  const pk1 = await phoneKeyOf(PHONE);
  const pk2 = await phoneKeyOf(PHONE2);
  const pk3 = await phoneKeyOf("9999900003");
  const now = SLOT - DAY;
  const [a, b, c] = await Promise.all(["A", "B", "C"].map((x) => tokenHash(x.repeat(43))));
  await claimMap(db, { phoneKey: pk1, slotAt: SLOT, version: "quiz", tokenHash: a, now });
  await markMapSent(db, a, "text", now);
  await claimMap(db, { phoneKey: pk1, slotAt: SLOT, version: "report", tokenHash: b, now: now + HOUR });
  await markMapSent(db, b, "template", now + HOUR);
  await markMapOpened(db, a, now + 30 * MIN);
  // Phone 2: claimed but never sent, never opened.
  await claimMap(db, { phoneKey: pk2, slotAt: SLOT, version: "quiz", tokenHash: c, now });

  const chips = await readMapChips(db, [pk1, pk2, pk3], now + 2 * HOUR);
  assert.deepEqual(chips.get(pk1), { sentAt: now + HOUR, openedAt: now + 30 * MIN });
  assert.equal(chips.has(pk2), false);
  assert.equal(chips.has(pk3), false);

  assert.equal((await readMapChips(db, [pk1], mapExpiry(SLOT))).has(pk1), false, "expired maps drop off");
  assert.equal((await readMapChips(db, [], now)).size, 0);
});

// ── Which map is due ────────────────────────────────────────────────────────

const none: BookingMaps = {};
const row = (o: Partial<{ createdAt: number; claimedAt: number | null; sentAt: number | null; openedAt: number | null }> = {}) => ({
  createdAt: 0,
  claimedAt: null,
  sentAt: null,
  openedAt: null,
  ...o,
});

test("decideMap: the quiz map waits 3 hours after the booking was seen", () => {
  const seenAt = SLOT - 2 * DAY;
  assert.deepEqual(decideMap({ now: seenAt + 3 * HOUR - 1, slotAt: SLOT, seenAt, maps: none, verified: false }), { skip: "waiting" });
  assert.deepEqual(decideMap({ now: seenAt + 3 * HOUR, slotAt: SLOT, seenAt, maps: none, verified: false }), { send: "quiz" });
});

test("decideMap: the quiz map needs the call at least 3 hours away", () => {
  const seenAt = SLOT - DAY;
  assert.deepEqual(decideMap({ now: SLOT - 3 * HOUR, slotAt: SLOT, seenAt, maps: none, verified: false }), { send: "quiz" });
  assert.deepEqual(decideMap({ now: SLOT - 3 * HOUR + 1, slotAt: SLOT, seenAt, maps: none, verified: false }), { skip: "too_close_for_quiz" });
});

test("decideMap: the quiz map goes once, and never after a report map", () => {
  const seenAt = SLOT - DAY;
  const now = SLOT - 10 * HOUR;
  assert.deepEqual(decideMap({ now, slotAt: SLOT, seenAt, maps: { quiz: row({ claimedAt: now }) }, verified: false }), { skip: "already_sent" });
  assert.deepEqual(decideMap({ now, slotAt: SLOT, seenAt, maps: { quiz: row({ sentAt: now }) }, verified: false }), { skip: "already_sent" });
  assert.deepEqual(decideMap({ now, slotAt: SLOT, seenAt, maps: { report: row({ sentAt: now }) }, verified: false }), { skip: "already_sent" });
  assert.deepEqual(decideMap({ now, slotAt: SLOT, seenAt, maps: { quiz: row() }, verified: false }), { send: "quiz" }, "a seen, unclaimed row");
});

test("decideMap: a verified report sends the report map at once, while the call is an hour away", () => {
  const seenAt = SLOT - 10 * MIN;
  assert.deepEqual(decideMap({ now: SLOT - 2 * HOUR, slotAt: SLOT, seenAt, maps: none, verified: true }), { send: "report", updated: false });
  assert.deepEqual(decideMap({ now: SLOT - HOUR, slotAt: SLOT, seenAt, maps: none, verified: true }), { send: "report", updated: false });
  assert.deepEqual(decideMap({ now: SLOT - HOUR + 1, slotAt: SLOT, seenAt, maps: none, verified: true }), { skip: "too_close" });
});

test("decideMap: after a quiz map, the report map goes as 'updated', once", () => {
  const now = SLOT - 5 * HOUR;
  const sentQuiz = { quiz: row({ sentAt: now - DAY }) };
  assert.deepEqual(decideMap({ now, slotAt: SLOT, seenAt: 0, maps: sentQuiz, verified: true }), { send: "report", updated: true });
  const claimedQuiz = { quiz: row({ claimedAt: now - DAY }) };
  assert.deepEqual(decideMap({ now, slotAt: SLOT, seenAt: 0, maps: claimedQuiz, verified: true }), { send: "report", updated: false }, "an unconfirmed quiz map is not called an update");
  assert.deepEqual(decideMap({ now, slotAt: SLOT, seenAt: 0, maps: { ...sentQuiz, report: row({ sentAt: now }) }, verified: true }), { skip: "already_sent" });
});

test("decideMap: nothing under an hour before the call, or after it", () => {
  for (const now of [SLOT - 59 * MIN, SLOT, SLOT + HOUR]) {
    assert.deepEqual(decideMap({ now, slotAt: SLOT, seenAt: 0, maps: none, verified: false }), { skip: "too_close" });
    assert.deepEqual(decideMap({ now, slotAt: SLOT, seenAt: 0, maps: none, verified: true }), { skip: "too_close" });
  }
});

// ── The Leads sheet ─────────────────────────────────────────────────────────

const HEADER = ["Timestamp", "Name", "Phone", "Email", "Booking Status", "Session Date", "", "Biggest Challenge", "Struggle Duration", "Diagnosis", "Age", "Goal"];
/** A Leads row: the slot as the Cal.com webhook writes it (date with time, then the 24h time). */
function sheetRow(o: { name?: string; phone?: string; status?: string; date?: string; time?: string; pattern?: string; stuck?: string; diagnosis?: string; age?: string; goal?: string }): string[] {
  return ["", o.name ?? "Test Lead", o.phone ?? PHONE, "lead@example.com", o.status ?? "", o.date ?? "", o.time ?? "", o.pattern ?? "", o.stuck ?? "", o.diagnosis ?? "", o.age ?? "", o.goal ?? ""];
}
const BOOKED = { status: "Booked", date: "18 Dec 2026 11:00 AM", time: "11:00" };

test("mapColumns finds columns by header name, case and spaces ignored; the slot time is right of Session Date", () => {
  const c = mapColumns(["phone ", "NAME", "booking status", "Session Date", "", "Email"]);
  assert.deepEqual(c, { name: 1, phone: 0, email: 5, bookingStatus: 2, sessionDate: 3, sessionTime: 4 });
  assert.deepEqual(mapColumns(["Name"]), { name: 0, phone: -1, email: -1, bookingStatus: -1, sessionDate: -1, sessionTime: -1 });
});

test("bookingsFromSheet: future slots only, cancelled marked, one per phone and slot, soonest first, sheet row numbers", () => {
  const rows = [
    sheetRow({ ...BOOKED }),
    sheetRow({ phone: PHONE2, status: "Booked", date: "17 Dec 2026 6:00 PM", time: "18:00" }),
    sheetRow({ phone: "9999900003", status: "Cancelled", date: "19 Dec 2026 10:00 AM", time: "10:00" }),
    sheetRow({ phone: "9999900004", status: "Booked", date: "01 Dec 2026 10:00 AM", time: "10:00" }), // past
    sheetRow({ phone: "", ...BOOKED }), // no phone
    sheetRow({ phone: "9999900005" }), // no slot
    sheetRow({ name: "Test Lead Again", ...BOOKED }), // same phone and slot, lower row
  ];
  const now = Date.parse("2026-12-12T06:00:00Z");
  const got = bookingsFromSheet(HEADER, rows, now);
  assert.deepEqual(
    got.map((b) => [b.phone10, b.slotAt, b.cancelled, b.rowNumber, b.name]),
    [
      [PHONE2, Date.parse("2026-12-17T12:30:00Z"), false, 3, "Test Lead"],
      [PHONE, SLOT, false, 8, "Test Lead Again"],
      ["9999900003", Date.parse("2026-12-19T04:30:00Z"), true, 4, "Test Lead"],
    ],
  );
  assert.deepEqual(bookingsFromSheet(["Name", "Phone"], rows, now), [], "no Session Date column: nothing");
});

test("phone10ForKey finds her phone among rows with a slot, and nobody else's", async () => {
  const rows = [sheetRow({ phone: PHONE2, ...BOOKED }), sheetRow({ phone: "9999900003" }), sheetRow({ ...BOOKED })];
  assert.equal(await phone10ForKey(HEADER, rows, await phoneKeyOf(PHONE)), PHONE);
  assert.equal(await phone10ForKey(HEADER, rows, await phoneKeyOf("9999900003")), null, "her row has no slot");
  assert.equal(await phone10ForKey(HEADER, rows, await phoneKeyOf("9999900009")), null);
  assert.equal(await phone10ForKey(HEADER, rows, ""), null);
});

test("herLead merges her rows, the newest non-empty value winning", () => {
  const rows = [
    sheetRow({ name: "test", pattern: "A little comes off, then it stops", stuck: "1 to 3 years", diagnosis: "No" }),
    sheetRow({ phone: PHONE2, name: "Somebody Else", pattern: "I lose motivation on my own" }),
    sheetRow({ name: "Test Lead", ...BOOKED, diagnosis: "Yes, hypothyroid and on medication", age: "41 to 50" }),
  ];
  const her = herLead(HEADER, rows, PHONE);
  assert.equal(her.name, "Test Lead");
  assert.equal(her.answers.pattern, "A little comes off, then it stops");
  assert.equal(her.answers.stuck, "1 to 3 years");
  assert.equal(her.answers.diagnosis, "Yes, hypothyroid and on medication");
  assert.equal(her.answers.age, "41 to 50");
  assert.deepEqual(her.bookings.map((b) => b.slotAt), [SLOT]);
});

test("callAtFor: her slot while booked, the new slot after a reschedule, none once cancelled", () => {
  const now = SLOT - DAY;
  const booking = (slotAt: number, cancelled = false) => ({ phone10: PHONE, name: "", email: "", slotAt, cancelled, rowNumber: 2 });
  assert.equal(callAtFor(SLOT, [booking(SLOT)], now), SLOT);
  assert.equal(callAtFor(SLOT, [booking(SLOT + 2 * MIN)], now), SLOT, "within the same-slot tolerance");
  assert.equal(callAtFor(SLOT, [booking(SLOT, true), booking(SLOT + DAY)], now), SLOT + DAY, "rescheduled");
  assert.equal(callAtFor(SLOT, [booking(SLOT, true)], now), null, "cancelled");
  assert.equal(callAtFor(SLOT, [], SLOT + 2 * DAY), SLOT, "a call that happened keeps its time");
});

// ── What the page prints ────────────────────────────────────────────────────

test("firstNameFor: first word, capitalised", () => {
  assert.equal(firstNameFor("test lead"), "Test");
  assert.equal(firstNameFor("  TEST  "), "Test");
  assert.equal(firstNameFor(""), "");
});

test("signsOf: her own quiz words, at most three, a 'No' to the thyroid question left out", () => {
  const all = signsOf({
    pattern: "I eat less, and the weight still goes up",
    stuck: "More than 3 years",
    diagnosis: "No",
    goal: "10 to 20 kg",
    age: "41 to 50",
  });
  assert.deepEqual(all, [
    { label: SIGN_LABELS.pattern, words: "I eat less, and the weight still goes up" },
    { label: SIGN_LABELS.stuck, words: "More than 3 years" },
    { label: SIGN_LABELS.goal, words: "10 to 20 kg" },
  ]);
  assert.deepEqual(signsOf({}), []);
});

const marker = (name: string, value: number, low: number | null, high: number | null, unit = ""): VerifiedMarker => ({ name, value, unit, low, high, reportDate: "2026-12-01" });

test("buildMapView without a report: her answer roots first, then the common ones; two sealed; no report rows", () => {
  const v = buildMapView({
    name: "test lead",
    answers: { diagnosis: "Yes, hypothyroid and on medication", age: "Over 50", pattern: "A little comes off, then it stops" },
    markers: [],
    callAt: SLOT,
  });
  assert.equal(v.first, "Test");
  assert.deepEqual(v.call, { day: "Friday, 18 December", time: "11:00 am" });
  assert.equal(v.intro, PAGE.introQuiz);
  assert.deepEqual(v.named.map((b) => [b.n, b.id, b.basis]), [
    [1, "thyroid", "answers"],
    [2, "hormone", "answers"],
    [3, "energy", "check"],
  ]);
  for (const b of v.named) {
    assert.equal(b.name, BLOCKER_COPY[b.id].name);
    assert.equal(b.line, BLOCKER_COPY[b.id].line);
    assert.deepEqual(b.flags, []);
  }
  assert.deepEqual(v.sealed, [4, 5]);
  assert.deepEqual(v.report, []);
});

test("buildMapView with no roots at all still names three and seals two", () => {
  const v = buildMapView({ name: "", answers: {}, markers: [], callAt: null });
  assert.equal(v.first, "");
  assert.equal(v.call, null);
  assert.deepEqual(v.named.map((b) => b.id), ["thyroid", "energy", "sugar"]);
  assert.ok(v.named.every((b) => b.basis === "check"));
  assert.deepEqual(v.sealed, [4, 5]);
});

test("buildMapView with a verified report: report roots with their out-of-range markers, rows flagged first, the lab's range", () => {
  const v = buildMapView({
    name: "Test Lead",
    answers: { diagnosis: "No", age: "Under 30" },
    markers: [
      marker("Ferritin", 40, 15, 150, "ng/mL"),
      marker("TSH", 6.2, 0.4, 4.5, "uIU/mL"),
      marker("Fasting Glucose", 92, null, null, "mg/dL"),
      marker("Vitamin D", 14, 30, 100, "ng/mL"),
      marker("HbA1c", 5.4, null, 5.7, "%"),
    ],
    callAt: SLOT,
  });
  assert.equal(v.intro, PAGE.introReport);
  assert.deepEqual(v.named.map((b) => [b.id, b.basis, b.flags]), [
    ["thyroid", "report", ["TSH · High"]],
    ["energy", "report", ["Vitamin D · Low"]],
    ["sugar", "check", []],
  ]);
  assert.deepEqual(v.report, [
    { name: "TSH", value: "6.2 µIU/mL", range: "0.4–4.5", status: "high" },
    { name: "Vitamin D", value: "14 ng/mL", range: "30–100", status: "low" },
    { name: "Ferritin", value: "40 ng/mL", range: "15–150", status: "ok" },
    { name: "Fasting glucose", value: "92 mg/dL", range: "", status: null },
    { name: "HbA1c", value: "5.4 %", range: "≤ 5.7", status: "ok" },
  ]);
});

test("buildMapView prints at most MAX_REPORT_ROWS report rows", () => {
  const names = ["TSH", "Free T3", "Free T4", "Anti-TPO", "Vitamin D", "Vitamin B12", "Ferritin", "HbA1c", "LDL", "HDL", "Triglycerides", "Total Cholesterol"];
  assert.ok(names.length > MAX_REPORT_ROWS);
  const markers = names.map((n) => marker(n, 1, 0, 2));
  assert.equal(buildMapView({ name: "", answers: {}, markers, callAt: null }).report.length, MAX_REPORT_ROWS);
});

test("pageMarkers: a test prints only under its canonical name and a listed unit; anything else is left off", () => {
  assert.deepEqual(
    pageMarkers([
      marker("Thyroid Stimulating Hormone (TSH) - Ultrasensitive", 6.2, 0.4, 4.5, "micro IU/ml"),
      marker("T4, Total", 9, 5, 12, "mcg/dL"),
      marker("25 OH Vitamin D", 14, 30, 100, "NG/ML"),
      marker("Vitamin B12", 300, 200, 900, "Stop your tablets, call +91 99999 00001"),
      marker("Call +91 99999 00001 for your result", 5, 1, 10, "mg/dL"),
      marker("C-Reactive Protein (CRP)", 12, 0, 5, "mg/L"),
    ]),
    [
      { name: "TSH", value: 6.2, unit: "µIU/mL", low: 0.4, high: 4.5 },
      { name: "T4", value: 9, unit: "µg/dL", low: 5, high: 12 },
      { name: "Vitamin D", value: 14, unit: "ng/mL", low: 30, high: 100 },
      { name: "Vitamin B12", value: 300, unit: "", low: 200, high: 900 },
    ],
  );
  // The micro sign, the Greek mu and a "u" are one unit.
  for (const u of ["µIU/mL", "μIU/mL", "uIU/mL", "mcIU/mL"]) assert.equal(pageMarkers([marker("TSH", 2, 0.4, 4.5, u)])[0].unit, "µIU/mL");
  assert.equal(pageMarkers([marker("TSH", 2, 0.4, 4.5, "mIU/L")])[0].unit, "mIU/L");
});

test("pageMarkers: one value per test, the first (newest report) winning, however each lab names it", () => {
  const m = pageMarkers([marker("TSH", 6.2, 0.4, 4.5), marker("Thyroid Stimulating Hormone", 3.1, 0.4, 4.5)]);
  assert.deepEqual(m.map((x) => [x.name, x.value]), [["TSH", 6.2]]);
});

test("buildMapView: a test the code does not know never reaches her page, not as a row, a flag or a reason", () => {
  const injected = "Stop your thyroxine and call +91 99999 00001";
  const v = buildMapView({
    name: "Test Lead",
    answers: {},
    markers: [
      marker("Message us on +91 99999 00001", 50, 1, 10, injected),
      marker("C-Reactive Protein (CRP)", 12, 0, 5, "mg/L"),
      marker("TSH (Thyroid Stimulating Hormone)", 6.2, 0.4, 4.5, injected),
    ],
    callAt: SLOT,
  });
  assert.deepEqual(v.report, [{ name: "TSH", value: "6.2", range: "0.4–4.5", status: "high" }]);
  assert.deepEqual(v.named.map((b) => [b.id, b.basis, b.flags]), [
    ["thyroid", "report", ["TSH · High"]],
    ["energy", "check", []],
    ["sugar", "check", []],
  ]);
  const printed = JSON.stringify(v);
  for (const words of ["Stop", "99999", "Message", "C-Reactive", "CRP", "Thyroid Stimulating"]) {
    assert.ok(!printed.includes(words), `"${words}" is not on her page`);
  }

  // Only tests the code does not know: her page reads as if no report came.
  const none = buildMapView({ name: "Test Lead", answers: {}, markers: [marker("C-Reactive Protein (CRP)", 12, 0, 5, "mg/L")], callAt: SLOT });
  assert.equal(none.intro, PAGE.introQuiz);
  assert.deepEqual(none.report, []);
});

// ── Her first view ──────────────────────────────────────────────────────────

test("countsAsOpen: a phone browser counts; link previews, crawlers, prefetches and empty agents do not", () => {
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
  const android = "Mozilla/5.0 (Linux; Android 14; Cubot X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
  assert.equal(countsAsOpen(iphone, null), true);
  assert.equal(countsAsOpen(android, ""), true);
  assert.equal(countsAsOpen("WhatsApp/2.24.1 A", null), false);
  assert.equal(countsAsOpen("facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", null), false);
  assert.equal(countsAsOpen("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", null), false);
  assert.equal(countsAsOpen(iphone, "prefetch"), false);
  assert.equal(countsAsOpen(iphone, "prefetch;prerender"), false);
  assert.equal(countsAsOpen("", null), false);
  assert.equal(countsAsOpen(null, null), false);
});

test("/map: a link preview (WhatsApp, Meta's fetcher), a crawler or a prefetch gets the title alone and reads nothing of hers", () => {
  for (const ua of ["WhatsApp/2.24.1 A", "WhatsApp/2.23.20.0 i", "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", "meta-externalagent/1.1"]) {
    assert.equal(countsAsOpen(ua, null), false, ua);
  }
  const page = readFileSync(join(import.meta.dirname, "..", "app/map/[token]/page.tsx"), "utf8");
  const load = page.slice(page.indexOf("async function loadMap("), page.indexOf("export default async function MapPage"));
  const gate = load.indexOf('if (!countsAsOpen(h.get("user-agent"), h.get("sec-purpose") ?? h.get("purpose"))) return "preview";');
  assert.ok(gate > 0, "the preview gate is in loadMap");
  // After the token's own row (an unknown token still answers 404) ...
  assert.ok(load.indexOf("findMap(") < gate && load.indexOf("if (!map) return null;") < gate);
  // ... and before anything of hers is read, and before her open is recorded.
  for (const read of ["readLeads(", "getReportMarkers(", "phone10ForKey(", "herLead(", "buildMapView(", "after("]) {
    assert.ok(load.indexOf(read) > gate, `${read} comes after the preview gate`);
  }

  const component = page.slice(page.indexOf("export default async function MapPage"));
  const branch = /if \(view === "preview"\) \{\s*return \(([\s\S]*?)\);\s*\}/.exec(component);
  assert.ok(branch, "the page has a preview branch");
  assert.ok(component.indexOf('if (view === "preview")') < component.indexOf("<BlockerMap"));
  const expressions = [...branch[1].matchAll(/>\{([^}]*)\}</g)].map((m) => m[1]);
  assert.deepEqual(expressions, ["PAGE.title", "OPEN_IN_BROWSER"], "the preview prints the page title and the fixed open-in-browser line, nothing else");
  assert.doesNotMatch(branch[1], /view\.|token|lead|marker/);

  // The title and the card a preview shows are fixed words, never hers.
  assert.match(page, /export const metadata: Metadata = \{/);
  assert.doesNotMatch(page, /generateMetadata/);
  assert.match(page, /robots: \{ index: false, follow: false/);
  assert.match(page, /referrer: "no-referrer"/);
});
