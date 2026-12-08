import { test } from "node:test";
import assert from "node:assert/strict";

import { isOwnerPhone } from "./owner-filter.ts";
import { PLACEHOLDER_EMAIL, PROGRAMME_MIN_AMOUNT } from "./metrics.ts";
import {
  DEFAULT_RETENTION_RULES, MAX_FOLDERS_PER_RUN, MAX_MESSAGE_ROWS_PER_RUN, NON_CLIENT_KEEP_DAYS, REPORT_LIST_MAX,
  UNMATCHED_FOLDER_KEEP_DAYS, decideRetention, firstNameOnly, lastFour, phonesToMatch, planRetention,
  retentionLine, retentionReport,
  type RetentionBooking, type RetentionDriveFolder, type RetentionLead, type RetentionMessage, type RetentionPlan,
} from "./retention.ts";

// Every name, number and address here is made up.

const NOW = Date.parse("2026-12-09T06:00:00.000Z");
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(NOW - n * DAY).toISOString();
const daysAhead = (n: number) => new Date(NOW + n * DAY).toISOString();

const A = "9999900001";
const B = "9999900002";
const C = "9999900003";

/** The test's stand-in for D1's phone_key. The real hash is exercised in retention-run.test.ts. */
const key = (phone: string) => `key-${phone}`;
const keysFor = (...phones: string[]) => new Map(phones.map((p) => [p, key(p)]));

const lead = (o: Partial<RetentionLead> & { phone: string }): RetentionLead => ({
  email: "", name: "Test Lead", createdAt: "", paidAmount: null, closedAmt: null, programmeValue: null, ...o,
});
const msg = (row: number, phone: string, ageDays: number, extra: Partial<RetentionMessage> = {}): RetentionMessage => ({
  row, phone: `91${phone}`, at: daysAgo(ageDays), ...extra,
});
const booking = (o: Partial<RetentionBooking> & { phone: string }): RetentionBooking => ({
  email: "", name: "Test Lead", startAt: daysAgo(1), createdAt: daysAgo(2), cancelled: false, ...o,
});
const folder = (phone: string, ageDays: number): RetentionDriveFolder => ({ phoneKey: key(phone), newestAt: NOW - ageDays * DAY });

type PlanInput = {
  messages?: RetentionMessage[];
  leads?: RetentionLead[];
  bookings?: RetentionBooking[];
  driveFolders?: RetentionDriveFolder[];
  deleteRequests?: string[];
};
const plan = (i: PlanInput, rules = DEFAULT_RETENTION_RULES): RetentionPlan =>
  planRetention({
    messages: i.messages ?? [], leads: i.leads ?? [], bookings: i.bookings ?? [], deleteRequests: i.deleteRequests,
    driveFolders: i.driveFolders ?? [], phoneKeys: keysFor(A, B, C), now: NOW, rules,
  });

// ── The defaults are the report's ───────────────────────────────────────────

test("the default limits are 90 days for non-clients and 14 days for Unmatched folders", () => {
  assert.equal(NON_CLIENT_KEEP_DAYS, 90);
  assert.equal(UNMATCHED_FOLDER_KEEP_DAYS, 14);
  assert.equal(MAX_MESSAGE_ROWS_PER_RUN, 500);
  assert.equal(MAX_FOLDERS_PER_RUN, 20);
  assert.deepEqual(DEFAULT_RETENTION_RULES, {
    nonClientDays: 90, unmatchedFolderDays: 14, keepPartPayers: true, maxMessageRowsPerRun: 500, maxFoldersPerRun: 20,
  });
});

// ── Clients ─────────────────────────────────────────────────────────────────

test("a client 200 days old is kept: no row and no folder of hers is planned", () => {
  for (const sale of [{ closedAmt: 20000 }, { programmeValue: 30000 }, { paidAmount: PROGRAMME_MIN_AMOUNT }, { programmeCollected: 5000 }]) {
    const p = plan({
      leads: [lead({ phone: A, createdAt: daysAgo(230), ...sale })],
      messages: [msg(2, A, 220), msg(3, A, 200)],
      driveFolders: [folder(A, 200)],
    });
    assert.deepEqual(p.messageRowsToClear, [], JSON.stringify(sale));
    assert.deepEqual(p.foldersToTrash, [], JSON.stringify(sale));
    assert.deepEqual(p.people, []);
    assert.equal(p.kept.client, 1);
  }
});

test("the same woman with no sale, 200 days old, is planned: rows and folder", () => {
  const p = plan({
    leads: [lead({ phone: A, createdAt: daysAgo(230) })],
    messages: [msg(2, A, 220), msg(3, A, 200)],
    driveFolders: [folder(A, 200)],
  });
  assert.deepEqual(p.messageRowsToClear, [2, 3]);
  assert.deepEqual(p.foldersToTrash, [{ phoneKey: key(A), kind: "non_client" }]);
  assert.equal(p.kept.client, 0);
});

test("a sale on another row keeps her other number too, when the rows share an email", () => {
  const p = plan({
    leads: [
      lead({ phone: A, email: "lead@example.com", createdAt: daysAgo(300) }),
      lead({ phone: B, email: "lead@example.com", createdAt: daysAgo(290), closedAmt: 20000 }),
    ],
    messages: [msg(2, A, 280), msg(3, B, 270)],
    driveFolders: [folder(A, 280)],
  });
  assert.deepEqual(p.messageRowsToClear, []);
  assert.deepEqual(p.foldersToTrash, []);
});

test("the shared placeholder email never joins two women: a client does not keep a stranger", () => {
  const p = plan({
    leads: [
      lead({ phone: A, email: PLACEHOLDER_EMAIL, createdAt: daysAgo(300), closedAmt: 20000 }),
      lead({ phone: B, email: PLACEHOLDER_EMAIL, createdAt: daysAgo(300) }),
    ],
    messages: [msg(2, A, 280), msg(3, B, 270)],
  });
  assert.deepEqual(p.messageRowsToClear, [3]);
});

test("a payment above the consult fee keeps her; a consult fee alone does not", () => {
  const partPayer = { leads: [lead({ phone: A, createdAt: daysAgo(200), paidAmount: 5000 })], messages: [msg(2, A, 190)] };
  assert.deepEqual(plan(partPayer).messageRowsToClear, []);
  assert.equal(plan(partPayer).kept.part_payment, 1);
  // The rule is one switch: off, she is judged by age like anyone else.
  assert.deepEqual(plan(partPayer, { ...DEFAULT_RETENTION_RULES, keepPartPayers: false }).messageRowsToClear, [2]);

  const consultOnly = { leads: [lead({ phone: A, createdAt: daysAgo(200), paidAmount: 299 })], messages: [msg(2, A, 190)] };
  assert.deepEqual(plan(consultOnly).messageRowsToClear, [2]);
});

// ── Age ─────────────────────────────────────────────────────────────────────

test("a non-client at 89 days is kept", () => {
  const p = plan({ leads: [lead({ phone: A, createdAt: daysAgo(120) })], messages: [msg(2, A, 100), msg(3, A, 89)] });
  assert.deepEqual(p.messageRowsToClear, []);
  assert.equal(p.kept.recent, 1);
});

test("a non-client at 91 days is planned", () => {
  const p = plan({ leads: [lead({ phone: A, createdAt: daysAgo(120) })], messages: [msg(2, A, 100), msg(3, A, 91)] });
  assert.deepEqual(p.messageRowsToClear, [2, 3]);
  assert.equal(p.kept.recent, 0);
});

test("at exactly the limit she is still kept: older than means strictly older", () => {
  const p = plan({ messages: [msg(2, A, 90)] });
  assert.deepEqual(p.messageRowsToClear, []);
  assert.deepEqual(plan({ messages: [{ row: 2, phone: A, at: new Date(NOW - 90 * DAY - 1).toISOString() }] }).messageRowsToClear, [2]);
});

test("her newest message counts in either direction, and one fresh message keeps every old row", () => {
  const p = plan({ messages: [msg(2, A, 300), msg(3, A, 200), msg(4, A, 5)] });
  assert.deepEqual(p.messageRowsToClear, []);
});

test("a recent lead is kept even when her messages are old", () => {
  const recent = plan({ leads: [lead({ phone: A, createdAt: daysAgo(10) })], messages: [msg(2, A, 200)], driveFolders: [folder(A, 200)] });
  assert.deepEqual(recent.messageRowsToClear, []);
  assert.deepEqual(recent.foldersToTrash, []);
  const old = plan({ leads: [lead({ phone: A, createdAt: daysAgo(150) })], messages: [msg(2, A, 200)], driveFolders: [folder(A, 200)] });
  assert.deepEqual(old.messageRowsToClear, [2]);
  assert.equal(old.foldersToTrash.length, 1);
});

// ── Bookings ────────────────────────────────────────────────────────────────

test("a woman with an upcoming booking is kept at any age", () => {
  const p = plan({
    leads: [lead({ phone: A, createdAt: daysAgo(400) })],
    bookings: [booking({ phone: A, createdAt: daysAgo(395), startAt: daysAhead(3) })],
    messages: [msg(2, A, 390)],
    driveFolders: [folder(A, 390)],
  });
  assert.deepEqual(p.messageRowsToClear, []);
  assert.deepEqual(p.foldersToTrash, []);
  assert.equal(p.kept.upcoming_booking, 1);
});

test("the same booking cancelled, or long past, does not keep her", () => {
  const base = { leads: [lead({ phone: A, createdAt: daysAgo(400) })], messages: [msg(2, A, 390)] };
  const cancelled = plan({ ...base, bookings: [booking({ phone: A, createdAt: daysAgo(395), startAt: daysAhead(3), cancelled: true })] });
  assert.deepEqual(cancelled.messageRowsToClear, [2]);
  const longPast = plan({ ...base, bookings: [booking({ phone: A, createdAt: daysAgo(395), startAt: daysAgo(380) })] });
  assert.deepEqual(longPast.messageRowsToClear, [2]);
});

test("a call held inside the limit keeps her; one held before it does not", () => {
  const base = { leads: [lead({ phone: A, createdAt: daysAgo(200) })], messages: [msg(2, A, 190)], driveFolders: [folder(A, 190)] };
  const held30 = plan({ ...base, bookings: [booking({ phone: A, createdAt: daysAgo(195), startAt: daysAgo(30) })] });
  assert.deepEqual(held30.messageRowsToClear, []);
  assert.deepEqual(held30.foldersToTrash, []);
  const held120 = plan({ ...base, bookings: [booking({ phone: A, createdAt: daysAgo(195), startAt: daysAgo(120) })] });
  assert.deepEqual(held120.messageRowsToClear, [2]);
  assert.equal(held120.foldersToTrash.length, 1);
});

test("a booking made under her email keeps the number on her lead row", () => {
  const p = plan({
    leads: [lead({ phone: A, email: "lead@example.com", createdAt: daysAgo(300) })],
    bookings: [booking({ phone: "", email: "Lead@Example.com", createdAt: daysAgo(4), startAt: daysAhead(2) })],
    messages: [msg(2, A, 280)],
  });
  assert.deepEqual(p.messageRowsToClear, []);
});

test("a live booking whose time cannot be read keeps her: it may still be ahead", () => {
  const p = plan({ bookings: [booking({ phone: A, createdAt: daysAgo(300), startAt: "" })], messages: [msg(2, A, 280)] });
  assert.deepEqual(p.messageRowsToClear, []);
  assert.equal(p.kept.unreadable_date, 1);
});

// ── Other keep rules ────────────────────────────────────────────────────────

test("an open delete request keeps her out of this plan; without it she is planned", () => {
  const base = { messages: [msg(2, A, 200)], driveFolders: [folder(A, 200)] };
  const asked = plan({ ...base, deleteRequests: [`+91 ${A}`] });
  assert.deepEqual(asked.messageRowsToClear, []);
  assert.deepEqual(asked.foldersToTrash, []);
  assert.equal(asked.kept.delete_request, 1);
  assert.deepEqual(plan(base).messageRowsToClear, [2]);
});

test("a date that cannot be read keeps her: age is never guessed", () => {
  const badMessage = plan({ messages: [msg(2, A, 200), { row: 3, phone: A, at: "not a date" }] });
  assert.deepEqual(badMessage.messageRowsToClear, []);
  const noTime = plan({ messages: [msg(2, A, 200), { row: 3, phone: A, at: "" }] });
  assert.deepEqual(noTime.messageRowsToClear, []);
  const badLead = plan({ leads: [lead({ phone: A, createdAt: "Q85" })], messages: [msg(2, A, 200)] });
  assert.deepEqual(badLead.messageRowsToClear, []);
  // A blank Timestamp on a lead row says nothing either way: her messages decide.
  const blankLead = plan({ leads: [lead({ phone: A, createdAt: "" })], messages: [msg(2, A, 200)] });
  assert.deepEqual(blankLead.messageRowsToClear, [2]);
});

test("a test identity is treated like any non-client", () => {
  const before = process.env.OWNER_TEST_PHONES;
  process.env.OWNER_TEST_PHONES = C;
  try {
    assert.equal(isOwnerPhone(C), true);
    const old = plan({ leads: [lead({ phone: C, name: "Test Owner", createdAt: daysAgo(200) })], messages: [msg(2, C, 190)] });
    assert.deepEqual(old.messageRowsToClear, [2]);
    const fresh = plan({ leads: [lead({ phone: C, name: "Test Owner", createdAt: daysAgo(200) })], messages: [msg(2, C, 3)] });
    assert.deepEqual(fresh.messageRowsToClear, []);
  } finally {
    if (before === undefined) delete process.env.OWNER_TEST_PHONES;
    else process.env.OWNER_TEST_PHONES = before;
  }
});

// ── Rows ────────────────────────────────────────────────────────────────────

test("the planner never returns row 1, or anything that is not a real data row", () => {
  const p = plan({
    messages: [
      { row: 1, phone: A, at: daysAgo(200) },
      { row: 0, phone: A, at: daysAgo(200) },
      { row: -4, phone: A, at: daysAgo(200) },
      { row: 2.5, phone: A, at: daysAgo(200) },
      { row: 7, phone: A, at: daysAgo(200) },
      { row: 7, phone: A, at: daysAgo(200) },
      { row: 3, phone: A, at: daysAgo(210) },
    ],
  });
  assert.deepEqual(p.messageRowsToClear, [3, 7]);
  assert.ok(p.messageRowsToClear.every((r) => r >= 2));
});

test("a row already cleared is not planned again", () => {
  const p = plan({ messages: [msg(2, A, 200, { cleared: true }), msg(3, A, 190)] });
  assert.deepEqual(p.messageRowsToClear, [3]);
});

test("rows of a kept woman and a planned woman are never mixed", () => {
  const p = plan({
    leads: [lead({ phone: A, createdAt: daysAgo(300), closedAmt: 20000 }), lead({ phone: B, createdAt: daysAgo(300) })],
    messages: [msg(2, A, 290), msg(3, B, 289), msg(4, A, 200), msg(5, B, 199), msg(6, C, 2)],
  });
  assert.deepEqual(p.messageRowsToClear, [3, 5]);
  assert.equal(p.people.length, 1);
  assert.deepEqual(p.people[0].phones, [B]);
});

// ── Folders ─────────────────────────────────────────────────────────────────

test("an Unmatched folder at 13 days is kept", () => {
  const p = plan({ messages: [msg(2, A, 13)], driveFolders: [folder(A, 13)] });
  assert.deepEqual(p.foldersToTrash, []);
});

test("an Unmatched folder at 15 days is planned, and her messages are not: they keep the 90-day limit", () => {
  const p = plan({ messages: [msg(2, A, 15)], driveFolders: [folder(A, 15)] });
  assert.deepEqual(p.foldersToTrash, [{ phoneKey: key(A), kind: "unmatched" }]);
  assert.deepEqual(p.messageRowsToClear, []);
  assert.deepEqual(p.people.map((x) => [x.messageRows, x.folder]), [[0, "unmatched"]]);
});

test("a lead's folder uses the 90-day limit, not the Unmatched one", () => {
  const at = (days: number) => plan({ leads: [lead({ phone: A, createdAt: daysAgo(days) })], messages: [msg(2, A, days)], driveFolders: [folder(A, days)] });
  assert.deepEqual(at(15).foldersToTrash, []);
  assert.deepEqual(at(89).foldersToTrash, []);
  assert.deepEqual(at(91).foldersToTrash, [{ phoneKey: key(A), kind: "non_client" }]);
});

test("a number that has booked is not Unmatched, even when it is not on the Leads sheet", () => {
  const p = plan({
    bookings: [booking({ phone: A, createdAt: daysAgo(40), startAt: daysAgo(35) })],
    messages: [msg(2, A, 36)],
    driveFolders: [folder(A, 36)],
  });
  assert.deepEqual(p.foldersToTrash, []);
});

test("a report saved recently keeps the folder, however old her last message", () => {
  const p = plan({ messages: [msg(2, A, 40)], driveFolders: [folder(A, 3)] });
  assert.deepEqual(p.foldersToTrash, []);
});

test("a folder whose number matches nobody is never planned", () => {
  const p = plan({ messages: [msg(2, A, 200)], driveFolders: [{ phoneKey: "key-of-nobody", newestAt: NOW - 400 * DAY }] });
  assert.deepEqual(p.foldersToTrash, []);
  assert.equal(p.foldersNotPlanned, 1);
});

test("a folder with no readable save time is never planned", () => {
  const p = plan({ messages: [msg(2, A, 200)], driveFolders: [{ phoneKey: key(A), newestAt: NaN }] });
  assert.deepEqual(p.foldersToTrash, []);
});

test("only numbers that could be planned are handed over for matching: never a client's", () => {
  const d = decideRetention({
    leads: [lead({ phone: A, createdAt: daysAgo(300), closedAmt: 20000 }), lead({ phone: B, createdAt: daysAgo(300) })],
    bookings: [booking({ phone: C, createdAt: daysAgo(3), startAt: daysAhead(2) })],
    messages: [msg(2, A, 290), msg(3, B, 289), msg(4, C, 2), { row: 5, phone: "12345", at: daysAgo(300) }],
    now: NOW,
  });
  assert.deepEqual(phonesToMatch(d), [B]);
});

// ── What he sees ────────────────────────────────────────────────────────────

test("the admin sentence is the agreed one, word for word", () => {
  assert.equal(
    retentionLine(12, 3),
    "Retention (report only): 12 message rows and 3 report folders are older than the limit and belong to women who are not clients.",
  );
  assert.equal(
    retentionLine(12, null),
    "Retention (report only): 12 message rows are older than the limit and belong to women who are not clients. Report folders could not be checked.",
  );
});

test("the list shows a first name and four digits: no full number, surname, email or anything she wrote", () => {
  const p = plan({
    leads: [lead({ phone: A, name: "Test Lead", email: "lead@example.com", createdAt: daysAgo(200) })],
    messages: [msg(2, A, 190), msg(3, A, 180)],
    driveFolders: [folder(A, 180)],
  });
  const r = retentionReport(p, { foldersRead: true });
  assert.equal(r.line, retentionLine(2, 1));
  assert.deepEqual(r.list, [{ who: "Test · ***0001", lastActive: daysAgo(180).slice(0, 10), messageRows: 2, folder: "non_client" }]);
  const sent = JSON.stringify(r);
  for (const secret of [A, "Lead", "example.com", key(A)]) assert.ok(!sent.includes(secret), `the report carries ${secret}`);
  assert.equal(r.people, 1);
  assert.equal(r.more, 0);
});

test("first name and last four are cut down, never passed through", () => {
  assert.equal(firstNameOnly("  Test   Lead  "), "Test");
  assert.equal(firstNameOnly("9999900001"), "No name");
  assert.equal(firstNameOnly(""), "No name");
  assert.equal(firstNameOnly("Abcdefghijklmnopqrstuvwxyz Lead").length, 20);
  assert.equal(lastFour("+91 99999 00001"), "***0001");
  assert.equal(lastFour("12"), "***");
});

test("folder-holders come first in the list, then the longest silent", () => {
  const p = plan({
    messages: [msg(2, A, 200), msg(3, B, 300), msg(4, C, 100)],
    leads: [lead({ phone: C, name: "Third Lead", createdAt: daysAgo(100) })],
    driveFolders: [folder(C, 100)],
  });
  const r = retentionReport(p, { foldersRead: true });
  assert.deepEqual(r.list.map((x) => x.who), ["Third · ***0003", "No name · ***0002", "No name · ***0001"]);
});

test("an unread folder list is shown as not checked, never as zero", () => {
  const p = plan({ messages: [msg(2, A, 200)] });
  const r = retentionReport(p, { foldersRead: false });
  assert.equal(r.folders, null);
  assert.match(r.line, /Report folders could not be checked\.$/);
});

test("the report says what one run would take, and the list is capped", () => {
  const messages: RetentionMessage[] = [];
  const driveFolders: RetentionDriveFolder[] = [];
  const phoneKeys = new Map<string, string>();
  for (let i = 0; i < REPORT_LIST_MAX + 40; i++) {
    const phone = String(9000000000 + i);
    phoneKeys.set(phone, key(phone));
    messages.push({ row: 2 + i * 2, phone, at: daysAgo(200) }, { row: 3 + i * 2, phone, at: daysAgo(199) });
    if (i < 25) driveFolders.push(folder(phone, 199));
  }
  const p = planRetention({ messages, leads: [], bookings: [], driveFolders, phoneKeys, now: NOW });
  const r = retentionReport(p, { foldersRead: true });
  assert.equal(r.messageRows, (REPORT_LIST_MAX + 40) * 2);
  assert.equal(r.folders, 25);
  assert.deepEqual(r.perRun, { messageRows: MAX_MESSAGE_ROWS_PER_RUN, folders: MAX_FOLDERS_PER_RUN });
  assert.equal(r.list.length, REPORT_LIST_MAX);
  assert.equal(r.more, 40);
  assert.deepEqual(r.limits, { nonClientDays: 90, unmatchedFolderDays: 14 });
});
