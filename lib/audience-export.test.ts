import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AUDIENCE_COLUMNS,
  audienceCsv,
  audienceFileName,
  audienceRows,
  normaliseEmail,
  normalisePhone,
  type AudienceRow,
} from "./audience-export.ts";
import { PLACEHOLDER_EMAIL, type BookingRecord, type Dataset, type LeadRecord } from "./metrics.ts";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

const NOW = Date.parse("2026-12-12T04:30:00Z");
const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();

let rowNo = 1;
const lead = (o: Partial<LeadRecord> & { name: string; phone: string }): LeadRecord => ({
  row: ++rowNo,
  createdAt: iso(NOW - 30 * DAY),
  email: "",
  paid: false,
  paidAmount: null,
  paidAt: "",
  closedAmt: null,
  closedAt: "",
  programmeValue: null,
  programmeCollected: null,
  city: "Pune",
  answers: { age: "36 to 40", city: "Pune", diagnosis: "Hypothyroid", decision: "Yes, I decide on my own" },
  ...o,
});
const booking = (o: Partial<BookingRecord> & { uid: string; name: string; phone: string }): BookingRecord => ({
  createdAt: iso(NOW - 20 * DAY),
  startAt: iso(NOW - 19 * DAY),
  cancelled: false,
  email: "",
  ...o,
});

/*
 * Made-up women:
 *  Lead One    paid ₹30,000; her quiz row has a spaced +91 number, her booking a mixed-case email
 *  Lead Two    a number from abroad, two instalments collected (₹10,000 + ₹12,000 of ₹30,000)
 *  Lead Three  paid, only the payment flow's placeholder address
 *  Lead Four   paid ₹299 only: not a client
 *  Lead Five   paid, no phone, an address that is not one: nothing to match on
 *  Test Owner  the owner's test identity, paid: never in the file
 */
const data: Pick<Dataset, "leads" | "bookings"> = {
  leads: [
    lead({ name: "Lead One", phone: "+91 99999 00001", paid: true, paidAmount: 30000, paidAt: iso(NOW - 10 * DAY) }),
    lead({
      name: "Lead Two", phone: "+44 7700 900002",
      closedAmt: 10000, programmeValue: 30000, programmeCollected: 10000, closedAt: iso(NOW - 40 * DAY),
    }),
    lead({
      name: "Lead Two", phone: "447700900002",
      closedAmt: 12000, programmeValue: 30000, programmeCollected: 12000, closedAt: iso(NOW - 9 * DAY),
    }),
    lead({ name: "Lead Three", phone: "9999900003", email: PLACEHOLDER_EMAIL, paid: true, paidAmount: 25000, paidAt: iso(NOW - 5 * DAY) }),
    lead({ name: "Lead Four", phone: "9999900004", paid: true, paidAmount: 299, paidAt: iso(NOW - 5 * DAY) }),
    lead({ name: "Lead Five", phone: "", email: "not-an-address", paid: true, paidAmount: 30000, paidAt: iso(NOW - 3 * DAY) }),
    lead({ name: "Test Owner", phone: "9999900009", email: "owner@example.com", paid: true, paidAmount: 30000, paidAt: iso(NOW - 2 * DAY) }),
  ],
  bookings: [
    booking({ uid: "bk-1", name: "Lead One", phone: "9999900001", email: "  Client.One@Mail.INVALID " }),
    booking({ uid: "bk-o", name: "Test Owner", phone: "9999900009", email: "owner@example.com" }),
  ],
};

const rows = audienceRows(data);

test("one row per paying client: phone with country code, lower-case email, programme money collected", () => {
  assert.deepEqual(rows, [
    { phone: "447700900002", email: "", value: 22000 },
    { phone: "919999900001", email: "client.one@mail.invalid", value: 30000 },
    { phone: "919999900003", email: "", value: 25000 },
  ]);
});

test("the CSV has exactly the three columns, in order, on every line", () => {
  const csv = audienceCsv(rows);
  const lines = csv.trimEnd().split("\n");
  assert.equal(lines[0], "phone,email,value");
  assert.deepEqual([...AUDIENCE_COLUMNS], ["phone", "email", "value"]);
  for (const line of lines) assert.equal(line.split(",").length, 3, line);
  assert.deepEqual(lines.slice(1), ["447700900002,,22000", "919999900001,client.one@mail.invalid,30000", "919999900003,,25000"]);
});

test("no other column can appear, whatever a row carries", () => {
  const loaded = {
    phone: "919999900001",
    email: "a@mail.invalid",
    value: 1,
    name: "Lead One",
    city: "Pune",
    diagnosis: "Hypothyroid",
    tsh: "9.1",
  } as unknown as AudienceRow;
  const csv = audienceCsv([loaded]);
  assert.equal(csv, "phone,email,value\n919999900001,a@mail.invalid,1\n");
});

test("nothing about her but the three: no name, answer, city or condition word", () => {
  const csv = audienceCsv(rows);
  assert.doesNotMatch(csv, /Lead|Pune|thyroid|hypo|hyper|pcod|diagnos|report|36 to 40|decide/i);
  assert.doesNotMatch(csv, /9999900009|owner@example\.com/, "the owner's test identity is left out");
  assert.doesNotMatch(csv, /9999900004/, "a ₹299 consultation is not a client");
  assert.doesNotMatch(csv, /not-an-address/);
});

test("a cell holding a comma or quote is quoted, so it cannot open a fourth column", () => {
  const csv = audienceCsv([{ phone: "919999900001", email: 'a,"b"@mail.invalid', value: 1 }]);
  assert.equal(csv.trimEnd().split("\n")[1], '919999900001,"a,""b""@mail.invalid",1');
});

test("phones and emails as Meta matches them", () => {
  assert.equal(normalisePhone("99999 00001"), "919999900001");
  assert.equal(normalisePhone("+91-99999-00001"), "919999900001");
  assert.equal(normalisePhone("09999900001"), "919999900001");
  assert.equal(normalisePhone("+44 7700 900002"), "447700900002");
  assert.equal(normalisePhone("12345"), "");
  assert.equal(normalisePhone(""), "");
  assert.equal(normaliseEmail(" A.B@Mail.INVALID "), "a.b@mail.invalid");
  assert.equal(normaliseEmail(PLACEHOLDER_EMAIL.toUpperCase()), "");
  assert.equal(normaliseEmail("two@at@mail.invalid"), "");
  assert.equal(normaliseEmail("no-domain@"), "");
});

test("a neutral file name: clients and the year in India", () => {
  assert.equal(audienceFileName(NOW), "clients-2026.csv");
  // 01:30 IST on 1-Jan-2027 is still 2026 in UTC.
  assert.equal(audienceFileName(Date.parse("2026-12-31T20:00:00Z")), "clients-2027.csv");
});

// ── The route ───────────────────────────────────────────────────────────────

const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("GET /api/admin/audience-export: owner key only, a CSV download under a neutral name, nothing sent", () => {
  const src = code("app/api/admin/audience-export/route.ts");
  assert.match(
    src,
    /if \(!checkAdminKey\(req\) \|\| deskKeyRoleOf\(req\) !== "owner"\) return NextResponse\.json\(\{ error: "unauthorized" \}, \{ status: 401 \}\)/,
    "the desk key check, and the owner key only: the Duet key never",
  );
  assert.match(src, /export async function GET\(/);
  assert.doesNotMatch(src, /export async function (POST|PUT|PATCH|DELETE)\b/);
  assert.match(src, /"Content-Type": "text\/csv; charset=utf-8"/);
  assert.match(src, /filename="\$\{audienceFileName\(Date\.now\(\)\)\}"/);
  assert.match(src, /"Cache-Control": "no-store"/);
  assert.match(src, /audienceCsv\(audienceRows\(data\)\)/);
  assert.doesNotMatch(src, /server-tracking|sendCAPIEvent|graph\.facebook|fetch\(/);
  assert.doesNotMatch(read("lib/admin-key.ts"), /audience-export/);
});
