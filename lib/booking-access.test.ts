/**
 * Who /session-booked opens the calendar for (lib/booking-access.ts), and how
 * the route and the page use the answer.
 *
 * Fixtures are made-up: numbers 90000000xx, no real names.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ACCESS_COLUMNS, bookingAccessVerdict, gateTurnsAway, savedGateTurnsAway, type AccessRead,
} from "./booking-access.ts";

const code = (p: string) =>
  readFileSync(join(import.meta.dirname, "..", p), "utf8")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const HER = "dq_1700000000000_abc123";
const FRESH = "dq_1700000900000_def456";
const OTHER = "dq_1700000500000_zzz999";

type Row = { id?: string; phone?: string; gate?: string; date?: string; status?: string; paid?: string };

/** The columns sit far apart and out of order, as on the live tab. */
const INDEX: Record<string, number> = {
  "Lead ID": 1, Phone: 3, "Booking Status": 18, "Session Date": 19, Paid: 53, "Gate Outcome": 77,
};
function sheet(rows: Row[], index = INDEX): AccessRead {
  return {
    index,
    rows: rows.map((r) => {
      const out: string[] = [];
      const put = (name: string, v = "") => { if ((index[name] ?? -1) >= 0) out[index[name]] = v; };
      put("Lead ID", r.id); put("Phone", r.phone); put("Gate Outcome", r.gate);
      put("Session Date", r.date); put("Booking Status", r.status); put("Paid", r.paid);
      return out;
    }),
  };
}
const gated: Row = { id: HER, phone: "9000000001", gate: "nurture_money" };

// ── Her own row ─────────────────────────────────────────────────────────────

test("both gated outcomes turn her away; eligible, blank and unknown do not", () => {
  for (const [gate, away] of [
    ["nurture_money", true], ["nurture_timing", true], [" Nurture_Money ", true],
    ["eligible", false], ["", false], ["something else", false],
  ] as const) {
    assert.equal(gateTurnsAway(sheet([{ ...gated, gate }]), HER), away, `gate "${gate}"`);
  }
});

test("a lead id with no row yet is let in, whatever the other rows say", () => {
  assert.equal(gateTurnsAway(sheet([gated]), OTHER), false);
  assert.equal(gateTurnsAway(sheet([]), HER), false);
  assert.equal(gateTurnsAway(sheet([{ phone: "9000000001", gate: "nurture_money" }]), ""), false, "a blank id matches no row");
});

test("two rows under one lead id: the newest gate counts, and a blank never erases it", () => {
  assert.equal(gateTurnsAway(sheet([gated, { ...gated, gate: "" }]), HER), true);
  assert.equal(gateTurnsAway(sheet([gated, { ...gated, gate: "eligible" }]), HER), false);
  assert.equal(gateTurnsAway(sheet([{ ...gated, gate: "eligible" }, gated]), HER), true);
});

test("a sheet without the Gate Outcome or Lead ID column lets her in", () => {
  assert.equal(gateTurnsAway(sheet([gated], { ...INDEX, "Gate Outcome": -1 }), HER), false);
  assert.equal(gateTurnsAway(sheet([gated], { ...INDEX, "Lead ID": -1 }), HER), false);
  assert.equal(gateTurnsAway({ index: {}, rows: [] }, HER), false);
});

// ── She booked before ───────────────────────────────────────────────────────

test("any booking evidence on her own row lets her in, a cancelled call included", () => {
  for (const had of [
    { status: "Cancelled" }, { status: "Booked" }, { date: "15 Sep 2026 9:00 PM" },
    { status: "Cancelled", date: "15 Sep 2026 9:00 PM" },
  ]) assert.equal(gateTurnsAway(sheet([{ ...gated, ...had }]), HER), false, JSON.stringify(had));
  assert.equal(gateTurnsAway(sheet([{ ...gated, status: " ", date: " " }]), HER), true, "spaces are not evidence");
});

test("booking evidence on another row of her number counts, older or newer, however it is written", () => {
  for (const phone of ["9000000001", "919000000001", "+91 90000 00001", "9000000001.0"]) {
    const booked: Row = { phone, status: "Cancelled" };
    assert.equal(gateTurnsAway(sheet([booked, gated]), HER), false, `older row, ${phone}`);
    assert.equal(gateTurnsAway(sheet([gated, booked]), HER), false, `newer row, ${phone}`);
  }
});

test("another woman's booking, payment or fresh quiz never opens it", () => {
  const other: Row = { id: OTHER, phone: "9000000002", status: "Booked", date: "15 Sep 2026 9:00 PM", paid: "Y", gate: "eligible" };
  assert.equal(gateTurnsAway(sheet([other, gated, other]), HER), true);
});

test("a blank or short number joins no rows", () => {
  for (const phone of ["", "12345"]) {
    assert.equal(gateTurnsAway(sheet([{ ...gated, phone }, { id: OTHER, phone, status: "Booked" }]), HER), true, `"${phone}"`);
  }
});

// ── She paid, or answered again ─────────────────────────────────────────────

test("a programme payer gets in, on her own row or another row of her number", () => {
  assert.equal(gateTurnsAway(sheet([{ ...gated, paid: "Y" }]), HER), false);
  assert.equal(gateTurnsAway(sheet([gated, { phone: "919000000001", paid: "y" }]), HER), false);
  assert.equal(gateTurnsAway(sheet([{ ...gated, paid: "N" }]), HER), true);
});

test("a newer eligible quiz on her number lets her in; an older one does not", () => {
  const fresh: Row = { id: FRESH, phone: "9000000001", gate: "eligible" };
  assert.equal(gateTurnsAway(sheet([gated, fresh]), HER), false);
  assert.equal(gateTurnsAway(sheet([fresh, gated]), HER), true);
  assert.equal(gateTurnsAway(sheet([gated, { ...fresh, gate: "" }]), HER), true, "a blank gate is not a yes");
  assert.equal(gateTurnsAway(sheet([gated, { ...fresh, gate: "nurture_timing" }]), HER), true);
});

// ── When the sheet is asked, and when it cannot answer ──────────────────────

const counted = (answer: () => Promise<AccessRead>) => {
  const read = async () => { read.calls++; return answer(); };
  read.calls = 0;
  return read;
};

test("a gated lead id is turned away after one read", async () => {
  const read = counted(async () => sheet([gated]));
  assert.equal(await savedGateTurnsAway({ leadId: ` ${HER} ` }, read), true);
  assert.equal(read.calls, 1);
});

test("the sheet is read again every time, so a changed gate counts at once", async () => {
  let gate = "nurture_timing";
  const read = counted(async () => sheet([{ ...gated, gate }]));
  assert.equal(await savedGateTurnsAway({ leadId: HER }, read), true);
  gate = "eligible";
  assert.equal(await savedGateTurnsAway({ leadId: HER }, read), false);
  assert.equal(read.calls, 2);
});

test("an order id, no id and a malformed id never reach the sheet", async () => {
  const read = counted(async () => sheet([gated]));
  for (const ids of [
    { orderId: "thyroid_x" }, { orderId: "thyroid_x", leadId: HER }, {}, { leadId: "" },
    { leadId: "dq_1" }, { leadId: "dq_1 OR 1=1" }, { leadId: "x".repeat(65) },
  ]) assert.equal(await savedGateTurnsAway(ids, read), false, JSON.stringify(ids));
  assert.equal(read.calls, 0);
  assert.equal(bookingAccessVerdict({ leadId: "dq_1 OR 1=1" }).allowed, true, "a malformed id is an id with no row: let in");
});

test("a sheet that fails or is slow lets her in", async (t) => {
  t.mock.method(console, "error", () => {});
  assert.equal(await savedGateTurnsAway({ leadId: HER }, async () => { throw new Error("503"); }), false);
  const started = Date.now();
  assert.equal(await savedGateTurnsAway({ leadId: HER }, () => new Promise<AccessRead>(() => {}), 20), false);
  assert.ok(Date.now() - started < 1000, "she waits for the limit, not for the sheet");
});

// ── Source: the route ───────────────────────────────────────────────────────

test("the route reads only the named columns and answers only allowed and gated", () => {
  assert.deepEqual([...ACCESS_COLUMNS].sort(), Object.keys(INDEX).sort());
  const route = code("app/api/booking-access/route.ts");
  assert.match(route, /readLeadsColumns\(\{[^}]*names: \[\.\.\.ACCESS_COLUMNS\]/);
  assert.match(route, /savedGateTurnsAway\(ids, readAccessColumns\)/);
  assert.match(route, /\{ allowed: false, gated: true \}/);
  assert.doesNotMatch(route, /timedCache|\bvia\b|nurture_/);
  assert.match(route, /"Cache-Control": "no-store"/);
});

// ── Source: the page ────────────────────────────────────────────────────────

const PAGE = code("app/session-booked/page.tsx");
const CHECK = PAGE.slice(PAGE.indexOf("/api/booking-access?"), PAGE.indexOf("/api/free-times?at="));

test("a gated woman goes back to her score with replace, and the calendar is never set to open", () => {
  assert.match(
    CHECK,
    /if \(json\.gated && lid\) \{\s*window\.location\.replace\(`\/decode\/quiz\?leadId=\$\{encodeURIComponent\(lid\)\}`\);\s*return;\s*\}\s*setAccess\(json\.allowed \? "granted" : "denied"\);/,
  );
  assert.equal(PAGE.split("window.location.replace(").length - 1, 1);
});

test("the page's own wait is bounded, and no answer opens the calendar for any id she holds", () => {
  assert.match(CHECK, /signal: ctl\.signal/);
  assert.match(CHECK, /if \(!res\.ok\) throw/);
  assert.match(CHECK, /catch \{\s*if \(!cancelled\) setAccess\("granted"\);\s*\}/);
});

test("no redirect loop: the score page opens the calendar only from the booking card's button", () => {
  assert.doesNotMatch(code("app/decode/DecodeQuiz.tsx"), /session-booked/);
  assert.equal(code("app/schedule/ScheduleClient.tsx").split("/session-booked").length - 1, 1);
});
