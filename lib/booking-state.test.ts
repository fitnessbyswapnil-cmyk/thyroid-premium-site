/**
 * Booking state on HER Leads row, written from /api/cal-webhook, and the one
 * WhatsApp confirmation per booking (lib/booking-state.ts).
 *
 * Runs the real planner and the real IO path against an in-memory Leads tab
 * laid out like the live one (A..CS, 28-Nov-2026), and the real D1 claim SQL
 * on node:sqlite. No network, no credentials, nothing touches the live sheet.
 * Fake identities only. Run: `npm test`
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import type { MappedMessage } from "./wa-flow-state.ts";
import { join } from "node:path";
import {
  BOOKED,
  BOOKED_DIRECT,
  BOOKING_CLAIMS_DDL,
  BOOKING_UTM_COLUMNS,
  BOOKING_UTM_MAX_LENGTH,
  CALL_REMINDER_STAMP_TITLES,
  CANCELLED,
  bookerFrom,
  bookingStateColumns,
  cancelIsReschedule,
  claimBooking,
  confirmationWhen,
  hasOtherLiveBooking,
  istSlotCells,
  ownerAlertReasonFor,
  payloadMeetUrl,
  planBookingState,
  runBookingState,
  type Booker,
  type BookingStateDeps,
  type BookingTrigger,
  type CalBookingPayload,
} from "./booking-state.ts";
import { LEAD_COLUMNS, RESERVED_INDEXES, colLetter, findLeadRowNumber, type SheetsClient } from "./lead-sheet.ts";
import { whoPaid } from "./payment-owner.ts";
import { PLACEHOLDER_EMAIL } from "./server-tracking.ts";
import {
  istCalendarDate,
  phoneKey,
  planCallReminders,
  sessionInstant,
  type CallReminderCalGate,
  type CallReminderColumns,
} from "./reminder-plan.ts";
import { parseIstSession } from "./unmarked-outcomes.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";
import type { UpcomingBooking } from "./precall-story.ts";
import { DECIDES_SHARED_KIND, PARTNER_ASK_KIND, writePartnerOnCall } from "./partner-ask.ts";
import { SESSION_BOOKED_BASE } from "./waiting-nudge.ts";
import { DECODE_PAGE_URL } from "./whatsapp.ts";

const root = join(import.meta.dirname, "..");
const src = (rel: string) => readFileSync(join(root, rel), "utf8");

// The live Leads header as read on 28-Nov-2026 (audit/sheets.md), A..CS —
// the same fixture as lib/leads-header.test.ts. U has no header: it is the slot.
const LIVE_HEADER = [
  "Q85", "Lead ID", "Name", "Phone", "Email", "Age", "Thyroid Condition", "Weight Struggles", "Energy Level",
  "Biggest Frustration", "Main Goal", "UTM Source", "UTM Medium", "UTM Campaign", "FBclid", "Visitor ID", "Status",
  "Payment Date", "Booking Status", "Session Date", "", "", "", "", "", "count=2 total=167", "", "", "", "", "", "",
  "", "", "", "Lead Score (/100)", "Lead Tier", "City", "Goal", "Biggest Challenge", "Diagnosis", "On Medication",
  "Struggle Duration", "Profession", "Tried Before", "Amount Spent", "Commitment (1-10)", "Timing",
  "Investment Ability", "Decision Maker", "UTM Content", "UTM Term", "Lead Score", "Paid", "Paid Amount", "Budget",
  "Msg1 Sent", "Reminder Sent", "Reminder At", "Paid At", "Payment Ref", "Booking Nudge Sent", "Booking Nudge At",
  "Tpl blocker_video", "Tpl payment_reminder", "Showed", "Reminder 2 Sent", "Reminder 2 At", "Booking Nudge 2 Sent",
  "Booking Nudge 2 At", "Call Reminder 24h Sent", "Call Reminder 24h At", "Call Reminder 1h Sent",
  "Call Reminder 1h At", "Msg2 Sent", "Msg3 Sent", "Partner On Call", "Gate Outcome", "Quiz Tier", "Source Path",
  "Webinar Date", "Amount Agreed", "Rail", "Programme Value", "Programme Collected", "DM Present", "Payment Plan",
  "Meta Sent", "Tpl webinar_reminder_day", "Free Booking Nudge Sent", "Free Booking Nudge At",
  "Free Booking Nudge 2 Sent", "Free Booking Nudge 2 At", "Tpl webinar_reminder_1h", "Tpl webinar_live_now",
  "Tpl webinar_replay", "Bot Check",
];
const C = (title: string) => LIVE_HEADER.indexOf(title);
const S = C("Booking Status"); // 18
const T = C("Session Date"); // 19
const U = T + 1; // 20, no header
const R = C("Payment Date"); // 17, reserved
const STAMPS = CALL_REMINDER_STAMP_TITLES.map(C);
const PARTNER = C("Partner On Call");

/** Column letters back to a 0-based index (the inverse of colLetter). */
function colIndex(letters: string): number {
  return [...letters].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
}

// ── An in-memory Leads tab that answers the calls the booking path makes ────

type Op = { kind: string; range?: string; option?: string; ranges?: string[] };

function fakeLeads(rows: string[][] = [], header: string[] = LIVE_HEADER) {
  const grid: string[][] = [[...header], ...rows.map((r) => [...r])];
  let width = 100;
  const ops: Op[] = [];
  const trim = (r: string[]) => {
    let e = r.length;
    while (e > 0 && !String(r[e - 1] ?? "")) e--;
    return r.slice(0, e).map((v) => String(v ?? ""));
  };
  const set = (row: number, col: number, v: string) => {
    while (grid.length <= row) grid.push([]);
    const r = grid[row];
    while (r.length <= col) r.push("");
    r[col] = v;
  };
  const cellRef = (range: string) => {
    const m = /^Leads!([A-Z]+)(\d+)$/.exec(range);
    if (!m) throw new Error(`fake sheet: not a single cell: ${range}`);
    return { col: colIndex(m[1]), row: Number(m[2]) - 1 };
  };
  const client = {
    spreadsheets: {
      get: async () => {
        ops.push({ kind: "meta" });
        return { data: { sheets: [{ properties: { title: "Leads", sheetId: 7, gridProperties: { columnCount: width } } }] } };
      },
      batchUpdate: async ({ requestBody }: { requestBody: { requests: { appendDimension: { length: number } }[] } }) => {
        width += requestBody.requests[0].appendDimension.length;
        ops.push({ kind: "widen" });
        return { data: {} };
      },
      values: {
        get: async ({ range }: { range: string }) => {
          ops.push({ kind: "get", range });
          if (range === "Leads!1:1") return { data: { values: [trim(grid[0])] } };
          const m = /^Leads!(\d+):(\d+)$/.exec(range);
          if (m && m[1] === m[2]) {
            const r = grid[Number(m[1]) - 1];
            return { data: { values: r ? [trim(r)] : undefined } };
          }
          throw new Error(`fake sheet: unexpected read ${range}`);
        },
        batchGet: async ({ ranges, majorDimension }: { ranges: string[]; majorDimension: string }) => {
          ops.push({ kind: "batchGet", ranges });
          assert.equal(majorDimension, "COLUMNS");
          return {
            data: {
              valueRanges: ranges.map((rg) => {
                const m = /^Leads!([A-Z]+):([A-Z]+)$/.exec(rg);
                if (!m || m[1] !== m[2]) throw new Error(`fake sheet: not one column: ${rg}`);
                const c = colIndex(m[1]);
                const col = trim(grid.map((r) => String(r[c] ?? "")));
                return { values: col.length ? [col] : undefined };
              }),
            },
          };
        },
        update: async ({ range, requestBody }: { range: string; requestBody: { values: unknown[][] } }) => {
          ops.push({ kind: "headerWrite", range });
          const { col, row } = cellRef(range);
          if (row !== 0) throw new Error("fake sheet: values.update is only used for one header cell");
          set(0, col, String(requestBody.values[0][0]));
          return { data: {} };
        },
        batchUpdate: async ({ requestBody }: { requestBody: { valueInputOption: string; data: { range: string; values: unknown[][] }[] } }) => {
          ops.push({ kind: "batchUpdate", option: requestBody.valueInputOption, ranges: requestBody.data.map((d) => d.range) });
          for (const d of requestBody.data) {
            const { col, row } = cellRef(d.range);
            if (row === 0) throw new Error("fake sheet: row 1 written");
            if (d.values.length !== 1 || d.values[0].length !== 1) throw new Error("fake sheet: not a single cell");
            if (col >= width) throw new Error(`Range (${d.range}) exceeds grid limits`);
            set(row, col, String(d.values[0][0]));
          }
          return { data: {} };
        },
        append: async (o: { range: string; valueInputOption: string; insertDataOption: string; requestBody: { values: unknown[][] } }) => {
          ops.push({ kind: "append", option: o.valueInputOption, range: o.range });
          assert.equal(o.insertDataOption, "INSERT_ROWS");
          for (const r of o.requestBody.values) grid.push(r.map((v) => String(v ?? "")));
          return { data: {} };
        },
      },
    },
  };
  return { sheets: client as unknown as SheetsClient, grid, ops };
}

// ── Fixtures ────────────────────────────────────────────────────────────────

const NOW = Date.parse("2026-09-14T10:00:00Z");
// 15 Sep 2026 10:00 IST: 18.5 h after NOW, inside the 24 h reminder window.
const SLOT = "2026-09-15T04:30:00.000Z";
// 16 Sep 2026 18:00 IST: a reschedule target.
const SLOT2 = "2026-09-16T12:30:00.000Z";
const PHONE = "9999900001";
const OTHER_PHONE = "9999900002";
const EMAIL = "test.priya@example.com";
const LEAD = "dq_test_0001";

function leadRow(o: { leadId?: string; name?: string; phone?: string; email?: string; s?: string; t?: string; u?: string; stamps?: string; partner?: string } = {}): string[] {
  const r = new Array<string>(LIVE_HEADER.length).fill("");
  r[0] = "2026-09-13T08:00:00.000Z";
  r[C("Lead ID")] = o.leadId ?? LEAD;
  r[C("Name")] = o.name ?? "Test Priya";
  r[C("Phone")] = o.phone ?? PHONE;
  r[C("Email")] = o.email ?? "";
  r[C("Status")] = "lead_captured";
  r[S] = o.s ?? "";
  r[T] = o.t ?? "";
  r[U] = o.u ?? "";
  if (o.stamps) for (const i of STAMPS) r[i] = o.stamps;
  r[PARTNER] = o.partner ?? "";
  return r;
}

function calPayload(o: { uid?: string; start?: string; leadId?: string | null; phone?: string; email?: string; phoneIn?: "attendee" | "responses" } = {}): CalBookingPayload {
  const phone = o.phone ?? `+91${PHONE}`;
  return {
    uid: o.uid ?? "uid_test_1",
    startTime: o.start ?? SLOT,
    attendees: [{ name: "Test Priya", email: o.email ?? EMAIL, ...(o.phoneIn === "responses" ? {} : { phoneNumber: phone }) }],
    responses: o.phoneIn === "responses" ? { attendeePhoneNumber: { value: phone } } : {},
    metadata: o.leadId === null ? {} : { leadId: o.leadId ?? LEAD, fbc: "fb.1.x", visitor_id: "v_1" },
  };
}

type Sent = { phone: string; name: string; partnerOnCall?: string | null; sessionWhen?: string | null };
type Resched = { phone: string; name: string; sessionWhen: string; meetUrl: string };
type Cancelled = { phone: string; name: string; sessionWhen: string; bookLink: string; leadId: string; pageApproved: boolean };

function deps(
  sheet: ReturnType<typeof fakeLeads>,
  o: {
    db?: D1Database | null;
    partner?: boolean;
    sheetsThrow?: boolean;
    covered?: boolean;
    apiMeet?: string;
    /** WA_TEMPLATES_V3 for the cancel message (default covered). */
    cancelCovered?: boolean;
    /** What Cal.com says about another live booking; "throw" = the read blew up. */
    liveBooking?: boolean | null | "throw";
    /** The flag cancel_page_template_approved; "throw" = the read blew up. Unset: not wired. */
    pageFlag?: boolean | "throw";
  } = {},
) {
  const sent: Sent[] = [];
  const resched: Resched[] = [];
  const cancelled: Cancelled[] = [];
  const liveReads: { phones: string[]; cancelledUid: string }[] = [];
  const pageFlagReads: number[] = [];
  const meetReads: { phone: string; startMs: number }[] = [];
  const mapped: MappedMessage[] = [];
  const d: BookingStateDeps = {
    sheets: async () => {
      if (o.sheetsThrow) throw new Error("Missing Google Sheets env vars");
      return { sheets: sheet.sheets, sheetId: "sheet-id" };
    },
    db: async () => o.db ?? null,
    send: async (phone, name, opts) => {
      sent.push({ phone, name, ...opts });
      return { sent: true, template: "booking_confirmed_free_v2", reason: "flag_off", messageId: `wamid.confirm.${phone.slice(-4)}` };
    },
    now: () => NOW,
    partnerEnabled: () => !!o.partner,
    sendRescheduled: async (phone, name, opts) => {
      resched.push({ phone, name, ...opts });
      return { sent: true, template: "booking_rescheduled_v1", reason: "template", messageId: `wamid.resched.${phone.slice(-4)}` };
    },
    readMeetUrl: async (phone, startMs) => {
      meetReads.push({ phone, startMs });
      return o.apiMeet ?? "";
    },
    rescheduleFor: () => o.covered ?? true,
    recordMessage: async (m) => {
      mapped.push(m);
      return true;
    },
    sendCancelled: async (phone, name, opts) => {
      cancelled.push({ phone, name, ...opts });
      return { sent: true, template: "booking_cancelled_v1", reason: "template", messageId: `wamid.cancel.${phone.slice(-4)}` };
    },
    cancelFor: () => o.cancelCovered ?? true,
    hasLiveBooking: async (phones, cancelledUid) => {
      liveReads.push({ phones, cancelledUid });
      if (o.liveBooking === "throw") throw new Error("Cal.com down");
      return o.liveBooking === undefined ? false : o.liveBooking;
    },
  };
  if (o.pageFlag !== undefined) {
    d.cancelPageApproved = async () => {
      pageFlagReads.push(cancelled.length);
      if (o.pageFlag === "throw") throw new Error("D1 down");
      return o.pageFlag === true;
    };
  }
  return { d, sent, resched, cancelled, liveReads, pageFlagReads, meetReads, mapped };
}

const rowsOf = (sheet: ReturnType<typeof fakeLeads>) => sheet.grid.slice(1);
const headerWrites = (sheet: ReturnType<typeof fakeLeads>) => sheet.ops.filter((o) => o.kind === "headerWrite");

// The payment-reminder cron's call-reminder columns on the live layout.
const CRON_COLS: CallReminderColumns = {
  name: 2, phone: 3, sessionDate: T, sessionTime: U, bookingStatus: S, reminderSent: STAMPS[0], email: 4,
};
const gate = (live: [string, number][]): CallReminderCalGate => {
  const activeStarts = new Map<string, number[]>();
  for (const [k, s] of live) activeStarts.set(k, [...(activeStarts.get(k) ?? []), s]);
  return { activeStarts, cancelled: new Set() };
};
const remind24 = (rows: string[][], cal: CallReminderCalGate) =>
  planCallReminders({ rows, cols: CRON_COLS, now: NOW, withinHours: 24, notWithinHours: 2, cal });

// ── D1 on node:sqlite, the way lib/journey-marks.test.ts does it ────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb(opts: { migrate?: boolean } = {}) {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  if (opts.migrate !== false) sqlite.exec(src("migrations/0008_booking_claims.sql"));
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        args = values;
        return stmt;
      },
      async first<T>() {
        return plain(sqlite.prepare(sql).get(...args)) as T | null;
      },
      async all<T>() {
        return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] };
      },
      async run() {
        return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
      },
    };
    return stmt;
  };
  const db: D1Database = {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      return Promise.all(statements.map((s) => s.all<T>()));
    },
  };
  return { db, sqlite };
}

// ── Formats: every reader of Session Date must parse what is written ────────

test("the live fixture puts S Booking Status, T Session Date and an unheaded U where the readers expect", () => {
  assert.equal(LIVE_HEADER.length, 97);
  assert.equal(colLetter(S), "S");
  assert.equal(colLetter(T), "T");
  assert.equal(LIVE_HEADER[U], "");
  assert.equal(R, 17);
  assert.deepEqual(STAMPS.map(colLetter), ["BS", "BT", "BU", "BV"]);
});

test("T is 'dd Mon yyyy h:mm AM/PM' and U is 'HH:mm', both IST", () => {
  assert.deepEqual(istSlotCells("2026-09-15T15:30:00.000Z"), { date: "15 Sep 2026 9:00 PM", time: "21:00" });
  assert.deepEqual(istSlotCells("2026-09-04T18:30:00Z"), { date: "05 Sep 2026 12:00 AM", time: "00:00" });
  assert.deepEqual(istSlotCells("2026-09-05T06:45:00Z"), { date: "05 Sep 2026 12:15 PM", time: "12:15" });
  assert.deepEqual(istSlotCells("2026-12-31T20:00:00Z"), { date: "01 Jan 2027 1:30 AM", time: "01:30" });
  assert.equal(istSlotCells(""), null);
  assert.equal(istSlotCells("not a date"), null);
  assert.equal(istSlotCells(undefined), null);
});

test("the admin dashboard, the unmarked-outcomes parser and the reminder cron all read T/U back to the same instant", () => {
  // The regex app/admin/AnalyticsDashboard.tsx parseSessionDate uses.
  const DASHBOARD = /^(\d{1,2}) (\w{3}) (\d{4}) (\d{1,2}):(\d{2}) ([AP]M)/;
  assert.ok(src("app/admin/AnalyticsDashboard.tsx").includes(DASHBOARD.source), "the dashboard regex moved; re-check the T format");
  for (const iso of [SLOT, SLOT2, "2026-09-04T18:30:00Z", "2026-09-05T06:45:00Z", "2026-12-31T20:00:00Z"]) {
    const cells = istSlotCells(iso)!;
    assert.match(cells.date, DASHBOARD, cells.date);
    assert.equal(parseIstSession(cells.date), Date.parse(iso), `parseIstSession ${cells.date}`);
    assert.equal(sessionInstant(cells.date, cells.time), Date.parse(iso), `sessionInstant ${cells.date} ${cells.time}`);
    assert.notEqual(istCalendarDate(cells.date), null);
  }
});

test("Intl's en-IN wording is exactly what the dashboard rejects, which is why T is built by hand", () => {
  const DASHBOARD = /^(\d{1,2}) (\w{3}) (\d{4}) (\d{1,2}):(\d{2}) ([AP]M)/;
  assert.doesNotMatch("15 Sept 2026, 9:00 pm", DASHBOARD);
  assert.doesNotMatch("15 Sep 2026, 9:00 pm", DASHBOARD);
});

test("the confirmation's slot text matches what /api/booking built from the browser's en-IN strings", () => {
  assert.equal(confirmationWhen("2026-09-15T15:30:00.000Z"), "Tuesday, 15 September 2026 at 09:00 pm");
  assert.equal(confirmationWhen(SLOT), "Tuesday, 15 September 2026 at 10:00 am");
  assert.equal(confirmationWhen("2026-09-04T18:30:00Z"), "Saturday, 5 September 2026 at 12:00 am");
  assert.equal(confirmationWhen(""), "");
});

// ── Who booked ──────────────────────────────────────────────────────────────

test("bookerFrom reads her phone the way the Schedule path does, bare or {value}", () => {
  assert.equal(bookerFrom(calPayload()).phone10, PHONE);
  assert.equal(bookerFrom(calPayload({ phoneIn: "responses" })).phone10, PHONE);
  assert.equal(bookerFrom({ responses: { attendeePhoneNumber: `+91 ${PHONE}` } }).phone10, PHONE);
  assert.equal(bookerFrom({ responses: { smsReminderNumber: { value: PHONE } } }).phone10, PHONE);
  assert.equal(bookerFrom({ attendees: [{ phoneNumber: "12345" }] }).phone10, "");
  const b = bookerFrom(calPayload());
  assert.equal(b.leadId, LEAD);
  assert.equal(b.uid, "uid_test_1");
  assert.equal(b.startMs, Date.parse(SLOT));
  assert.equal(bookerFrom(calPayload({ leadId: null })).leadId, "");
  assert.equal(bookerFrom(undefined).uid, "");
});

// ── The pure plan ───────────────────────────────────────────────────────────

const COLS = bookingStateColumns({ header: LIVE_HEADER, bookingStatus: S, sessionDate: T, readPartner: false });
const plan = (trigger: BookingTrigger, row: string[] | undefined, payload = calPayload()) =>
  planBookingState({ trigger, booker: bookerFrom(payload), cols: COLS, rowNumber: row ? 5 : undefined, row, nowIso: new Date(NOW).toISOString() });

test("columns: U is T+1 only while it has no header of its own; stamps by name; partner only when asked", () => {
  assert.equal(COLS.sessionTime, U);
  assert.deepEqual(COLS.stamps, STAMPS);
  assert.equal(COLS.partner, -1);
  assert.equal(bookingStateColumns({ header: LIVE_HEADER, bookingStatus: S, sessionDate: T, readPartner: true }).partner, PARTNER);
  const headed = [...LIVE_HEADER];
  headed[U] = "Something Real";
  assert.equal(bookingStateColumns({ header: headed, bookingStatus: S, sessionDate: T, readPartner: false }).sessionTime, -1);
});

test("CREATED on her row: S Booked, T and U, and the stamps cleared because the slot is new", () => {
  const p = plan("BOOKING_CREATED", leadRow({ stamps: "Y" }));
  assert.equal(p.action, "update");
  if (p.action !== "update") return;
  assert.deepEqual(
    p.cells.filter((c) => [S, T, U].includes(c.index)),
    [{ index: S, value: BOOKED }, { index: T, value: "15 Sep 2026 10:00 AM" }, { index: U, value: "10:00" }],
  );
  assert.deepEqual(p.cells.filter((c) => STAMPS.includes(c.index)).map((c) => c.value), ["", "", "", ""]);
  assert.equal(p.stampsCleared, true);
});

test("CREATED delivered again for the same slot keeps the stamps, so a retry never re-sends a reminder", () => {
  const cells = istSlotCells(SLOT)!;
  const p = plan("BOOKING_CREATED", leadRow({ s: BOOKED, t: cells.date, u: cells.time, stamps: "Y" }));
  assert.equal(p.action, "update");
  if (p.action !== "update") return;
  assert.equal(p.cells.some((c) => STAMPS.includes(c.index)), false);
  assert.equal(p.stampsCleared, false);
});

test("RESCHEDULED moves the slot and resets the stamps for the new one", () => {
  const old = istSlotCells(SLOT)!;
  const p = plan("BOOKING_RESCHEDULED", leadRow({ s: BOOKED, t: old.date, u: old.time, stamps: "Y" }), calPayload({ start: SLOT2 }));
  assert.equal(p.action, "update");
  if (p.action !== "update") return;
  const at = (i: number) => p.cells.find((c) => c.index === i)?.value;
  assert.equal(at(S), BOOKED);
  assert.equal(at(T), "16 Sep 2026 6:00 PM");
  assert.equal(at(U), "18:00");
  assert.equal(p.stampsCleared, true);
});

test("CANCELLED writes S only, and only for the slot being cancelled or an empty one", () => {
  const cells = istSlotCells(SLOT)!;
  const same = plan("BOOKING_CANCELLED", leadRow({ s: BOOKED, t: cells.date, u: cells.time }));
  assert.deepEqual(same, { action: "update", rowNumber: 5, cells: [{ index: S, value: CANCELLED }], stampsCleared: false });

  // A pre-webhook quiz row: no slot of its own.
  const empty = plan("BOOKING_CANCELLED", leadRow());
  assert.equal(empty.action, "update");

  // Her row already holds a NEWER slot: an old uid's cancel must not drop
  // the reminders for the call that is still on.
  const newer = istSlotCells(SLOT2)!;
  assert.deepEqual(plan("BOOKING_CANCELLED", leadRow({ s: BOOKED, t: newer.date, u: newer.time })), {
    action: "none",
    reason: "row_holds_another_slot",
  });
  // No start time to compare against a held slot: leave it.
  assert.equal(plan("BOOKING_CANCELLED", leadRow({ s: BOOKED, t: cells.date, u: cells.time }), { ...calPayload(), startTime: "" }).action, "none");
  // No row at all: nothing to write.
  assert.deepEqual(plan("BOOKING_CANCELLED", undefined), { action: "none", reason: "no_row" });
});

test("no row: ONE full-width booked_direct row, indexes from the contract, never R", () => {
  const p = plan("BOOKING_CREATED", undefined, calPayload({ leadId: null }));
  assert.equal(p.action, "append");
  if (p.action !== "append") return;
  assert.equal(p.row.length, LIVE_HEADER.length);
  assert.equal(p.row[0], new Date(NOW).toISOString());
  assert.equal(p.row[C("Lead ID")], "cal_uid_test_1");
  assert.equal(p.row[C("Name")], "Test Priya");
  assert.equal(p.row[C("Phone")], `+91${PHONE}`);
  assert.equal(p.row[C("Email")], EMAIL);
  assert.equal(p.row[C("Status")], BOOKED_DIRECT);
  assert.equal(p.row[S], BOOKED);
  assert.equal(p.row[T], "15 Sep 2026 10:00 AM");
  assert.equal(p.row[U], "10:00");
  assert.equal(p.row[R], "");
  const filled = p.row.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(filled, [0, 1, 2, 3, 4, 16, S, T, U]);
  // With a lead id in the metadata, that id is kept.
  const withId = plan("BOOKING_CREATED", undefined);
  assert.equal(withId.action === "append" && withId.row[C("Lead ID")], LEAD);
});

test("nothing is ever planned onto a reserved column", () => {
  // A sheet that drifted so Booking Status resolved onto R.
  const cols = { ...COLS, bookingStatus: R };
  const p = planBookingState({ trigger: "BOOKING_CREATED", booker: bookerFrom(calPayload()), cols, rowNumber: 5, row: leadRow(), nowIso: "x" });
  assert.equal(p.action, "update");
  if (p.action !== "update") return;
  assert.equal(p.cells.some((c) => RESERVED_INDEXES.has(c.index)), false);
});

test("no start time: CREATED and RESCHEDULED write nothing rather than a blank slot", () => {
  for (const t of ["BOOKING_CREATED", "BOOKING_RESCHEDULED"] as const) {
    assert.deepEqual(plan(t, leadRow(), { ...calPayload(), startTime: undefined }), { action: "none", reason: "no_start_time" });
  }
});

// ── The IO path against the in-memory sheet ─────────────────────────────────

test("CREATED: her quiz row gets S/T/U by RAW single-cell writes; row 1 and every other row untouched; confirmed once", async () => {
  const other = leadRow({ leadId: "dq_other", phone: OTHER_PHONE, name: "Test Other" });
  const sheet = fakeLeads([other, leadRow({ email: EMAIL })]);
  const before = rowsOf(sheet).map((r) => [...r]);
  const { d, sent } = deps(sheet);
  const out = await runBookingState("BOOKING_CREATED", calPayload(), d);

  assert.equal(out.sheet, "updated");
  assert.equal(out.rowNumber, 3);
  const her = rowsOf(sheet)[1];
  assert.equal(her[S], BOOKED);
  assert.equal(her[T], "15 Sep 2026 10:00 AM");
  assert.equal(her[U], "10:00");
  assert.deepEqual(rowsOf(sheet)[0], before[0], "another woman's row is untouched");
  assert.deepEqual(sheet.grid[0], LIVE_HEADER, "row 1 is untouched");
  assert.deepEqual(headerWrites(sheet), []);
  assert.equal(sheet.ops.some((o) => o.kind === "append"), false, "no second row");
  const write = sheet.ops.find((o) => o.kind === "batchUpdate")!;
  assert.equal(write.option, "RAW");
  assert.ok(write.ranges!.every((r) => /^Leads![A-Z]+3$/.test(r)), JSON.stringify(write.ranges));

  assert.deepEqual(sent, [{ phone: PHONE, name: "Test Priya", partnerOnCall: "", sessionWhen: "Tuesday, 15 September 2026 at 10:00 am" }]);
  assert.equal(out.confirmation?.claim, "unclaimed");
});

test("CREATED then the cron: the reminder sees her slot and is due in the 24 h window", async () => {
  const sheet = fakeLeads([leadRow()]);
  const { d } = deps(sheet);
  await runBookingState("BOOKING_CREATED", calPayload(), d);
  const p = remind24(rowsOf(sheet), gate([[phoneKey(PHONE), Date.parse(SLOT)]]));
  assert.equal(p.candidates.length, 1);
  assert.equal(p.candidates[0].sessionAt, Date.parse(SLOT));
});

test("CREATED with no row anywhere appends exactly one booked_direct row and confirms her", async () => {
  const sheet = fakeLeads([leadRow({ leadId: "dq_other", phone: OTHER_PHONE })]);
  const { d, sent } = deps(sheet);
  const out = await runBookingState("BOOKING_CREATED", calPayload({ leadId: null }), d);
  assert.equal(out.sheet, "appended_booked_direct");
  const appends = sheet.ops.filter((o) => o.kind === "append");
  assert.equal(appends.length, 1);
  assert.equal(appends[0].option, "RAW");
  assert.equal(rowsOf(sheet).length, 2);
  const row = rowsOf(sheet)[1];
  assert.equal(row[C("Status")], BOOKED_DIRECT);
  assert.equal(row[S], BOOKED);
  assert.deepEqual(sheet.grid[0], LIVE_HEADER);
  assert.deepEqual(sent.map((s) => s.phone), [PHONE]);
});

test("CREATED on a different number than her row holds confirms both, as /api/booking did", async () => {
  const sheet = fakeLeads([leadRow({ phone: OTHER_PHONE })]);
  const { d, sent } = deps(sheet);
  await runBookingState("BOOKING_CREATED", calPayload(), d);
  assert.deepEqual(sent.map((s) => s.phone).sort(), [PHONE, OTHER_PHONE].sort());
});

test("the partner answer is read from her row only when the partner path is on", async () => {
  const on = fakeLeads([leadRow({ partner: "yes" })]);
  const a = deps(on, { partner: true });
  await runBookingState("BOOKING_CREATED", calPayload(), a.d);
  assert.equal(a.sent[0].partnerOnCall, "yes");

  const off = fakeLeads([leadRow({ partner: "yes" })]);
  const b = deps(off, { partner: false });
  await runBookingState("BOOKING_CREATED", calPayload(), b.d);
  assert.equal(b.sent[0].partnerOnCall, "");
});

test("a Sheets failure never costs her the confirmation", async () => {
  const sheet = fakeLeads([leadRow()]);
  const { d, sent } = deps(sheet, { sheetsThrow: true });
  const out = await runBookingState("BOOKING_CREATED", calPayload(), d);
  assert.equal(out.sheet, "error");
  assert.deepEqual(sent.map((s) => s.phone), [PHONE]);
});

test("the same booking delivered twice (two isolates) confirms once, with the D1 claim", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeads([leadRow()]);
  const a = deps(sheet, { db: o.db });
  const first = await runBookingState("BOOKING_CREATED", calPayload(), a.d);
  const second = await runBookingState("BOOKING_CREATED", calPayload(), a.d);
  assert.equal(first.confirmation?.claim, "claimed");
  assert.equal(second.confirmation?.claim, "duplicate");
  assert.equal(a.sent.length, 1);
  // The sheet write is idempotent: same cells, still one row.
  assert.equal(rowsOf(sheet).length, 1);
  assert.equal(rowsOf(sheet)[0][S], BOOKED);
  // Only the uid is stored.
  const stored = o.sqlite.prepare("SELECT * FROM booking_claims").all().map(plain);
  assert.deepEqual(stored, [{ uid: "uid_test_1", kind: "confirm", at: NOW }]);
  assert.ok(!JSON.stringify(stored).includes(PHONE));
});

test("RESCHEDULED with no lead id finds her by phone, moves the slot, resets stamps, and never re-sends the confirmation", async () => {
  const old = istSlotCells(SLOT)!;
  const sheet = fakeLeads([leadRow({ s: BOOKED, t: old.date, u: old.time, stamps: "Y" })]);
  const { d, sent, resched } = deps(sheet);
  const out = await runBookingState("BOOKING_RESCHEDULED", calPayload({ uid: "uid_test_2", start: SLOT2, leadId: null }), d);
  assert.equal(out.sheet, "updated_stamps_cleared");
  const her = rowsOf(sheet)[0];
  assert.equal(her[T], "16 Sep 2026 6:00 PM");
  assert.equal(her[U], "18:00");
  assert.deepEqual(STAMPS.map((i) => her[i]), ["", "", "", ""]);
  assert.deepEqual(sent, []);
  assert.equal(out.confirmation, undefined);
  // The message after a reschedule is its own, with the NEW slot.
  assert.equal(resched.length, 1);
  assert.equal(resched[0].sessionWhen, "Wednesday, 16 September 2026 at 06:00 pm IST");
});

const MEET_LINK = "https://meet.google.com/abc-defg-hij";

test("RESCHEDULED, covered: one message with her name, the new slot and the Meet link from the webhook", async () => {
  const sheet = fakeLeads([leadRow({ s: BOOKED })]);
  const { d, sent, resched, meetReads } = deps(sheet);
  const payload = { ...calPayload({ uid: "uid_new_1", start: SLOT2 }), metadata: { leadId: LEAD, videoCallUrl: MEET_LINK } };
  const out = await runBookingState("BOOKING_RESCHEDULED", payload, d);
  assert.deepEqual(resched, [{ phone: PHONE, name: "Test Priya", sessionWhen: "Wednesday, 16 September 2026 at 06:00 pm IST", meetUrl: MEET_LINK }]);
  assert.deepEqual(meetReads, [], "no Cal.com read when the webhook carried the link");
  assert.deepEqual(sent, [], "never the booking confirmation");
  assert.equal(out.rescheduled?.claim, "unclaimed");
  assert.deepEqual(out.rescheduled?.sent, [{ phone4: PHONE.slice(-4), template: "booking_rescheduled_v1", sent: true }]);
});

test("RESCHEDULED: the Meet link is read from location too, and only a Meet link counts", () => {
  assert.equal(payloadMeetUrl({ location: MEET_LINK }), MEET_LINK);
  assert.equal(payloadMeetUrl({ videoCallData: { url: MEET_LINK } }), MEET_LINK);
  assert.equal(payloadMeetUrl({ location: "integrations:google:meet" }), "");
  assert.equal(payloadMeetUrl({ metadata: { videoCallUrl: "https://evil.example/meet.google.com/x" } }), "");
  assert.equal(payloadMeetUrl(undefined), "");
});

test("RESCHEDULED with no Meet link in the webhook asks Cal.com for this slot; none there sends without one", async () => {
  const sheet = fakeLeads([leadRow({ s: BOOKED })]);
  const found = deps(sheet, { apiMeet: MEET_LINK });
  await runBookingState("BOOKING_RESCHEDULED", calPayload({ uid: "uid_new_2", start: SLOT2 }), found.d);
  assert.deepEqual(found.meetReads, [{ phone: PHONE, startMs: Date.parse(SLOT2) }]);
  assert.equal(found.resched[0].meetUrl, MEET_LINK);

  const none = deps(fakeLeads([leadRow({ s: BOOKED })]));
  await runBookingState("BOOKING_RESCHEDULED", calPayload({ uid: "uid_new_3", start: SLOT2 }), none.d);
  assert.equal(none.resched.length, 1);
  assert.equal(none.resched[0].meetUrl, "");
});

test("RESCHEDULED, not covered by WA_TEMPLATES_V3: the row still moves, no message, no claim written", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const old = istSlotCells(SLOT)!;
  const sheet = fakeLeads([leadRow({ s: BOOKED, t: old.date, u: old.time, stamps: "Y" })]);
  const { d, resched, meetReads } = deps(sheet, { db: o.db, covered: false });
  const out = await runBookingState("BOOKING_RESCHEDULED", calPayload({ uid: "uid_new_4", start: SLOT2 }), d);
  assert.equal(out.sheet, "updated_stamps_cleared");
  assert.equal(rowsOf(sheet)[0][T], "16 Sep 2026 6:00 PM");
  assert.deepEqual(resched, []);
  assert.deepEqual(meetReads, []);
  assert.equal(out.rescheduled?.claim, "switch_off");
  assert.deepEqual(o.sqlite.prepare("SELECT * FROM booking_claims").all(), []);
});

test("RESCHEDULED delivered twice (two isolates) sends once; the claim is its own kind and stores the uid only", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeads([leadRow({ s: BOOKED })]);
  const a = deps(sheet, { db: o.db });
  // Her original booking was confirmed under the OLD uid.
  await runBookingState("BOOKING_CREATED", calPayload({ uid: "uid_old" }), a.d);
  const first = await runBookingState("BOOKING_RESCHEDULED", calPayload({ uid: "uid_moved", start: SLOT2 }), a.d);
  const second = await runBookingState("BOOKING_RESCHEDULED", calPayload({ uid: "uid_moved", start: SLOT2 }), a.d);
  assert.equal(first.rescheduled?.claim, "claimed");
  assert.equal(second.rescheduled?.claim, "duplicate");
  assert.equal(a.sent.length, 1, "the confirmation went once, for the original booking");
  assert.equal(a.resched.length, 1);
  const stored = o.sqlite.prepare("SELECT uid, kind FROM booking_claims ORDER BY uid").all().map(plain);
  assert.deepEqual(stored, [
    { uid: "uid_moved", kind: "rescheduled" },
    { uid: "uid_old", kind: "confirm" },
  ]);
  assert.ok(!JSON.stringify(stored).includes(PHONE));
});

test("RESCHEDULED on a different number than her row: both numbers, as the confirmation", async () => {
  const sheet = fakeLeads([leadRow({ s: BOOKED, phone: OTHER_PHONE })]);
  const { d, resched } = deps(sheet);
  await runBookingState("BOOKING_RESCHEDULED", calPayload({ uid: "uid_new_5", start: SLOT2 }), d);
  assert.deepEqual(resched.map((r) => r.phone), [PHONE, OTHER_PHONE]);
});

test("a Sheets failure never costs her the message after a reschedule", async () => {
  const sheet = fakeLeads([leadRow()]);
  const { d, resched } = deps(sheet, { sheetsThrow: true });
  const out = await runBookingState("BOOKING_RESCHEDULED", calPayload({ uid: "uid_new_6", start: SLOT2 }), d);
  assert.equal(out.sheet, "error");
  assert.equal(resched.length, 1);
});

test("CREATED and CANCELLED never send the reschedule message; no start time sends nothing", async () => {
  const created = deps(fakeLeads([leadRow()]));
  await runBookingState("BOOKING_CREATED", calPayload({ uid: "uid_c" }), created.d);
  assert.deepEqual(created.resched, []);
  const old = istSlotCells(SLOT)!;
  const cancelled = deps(fakeLeads([leadRow({ s: BOOKED, t: old.date, u: old.time })]));
  await runBookingState("BOOKING_CANCELLED", calPayload({ uid: "uid_x" }), cancelled.d);
  assert.deepEqual(cancelled.resched, []);
  const blank = deps(fakeLeads([leadRow()]));
  const out = await runBookingState("BOOKING_RESCHEDULED", { ...calPayload({ uid: "uid_y" }), startTime: "" }, blank.d);
  assert.deepEqual(blank.resched, []);
  assert.equal(out.rescheduled?.claim, "no_start_time");
});

test("the production binding wires the reschedule sender and the Cal.com Meet-link read", () => {
  const binding = src("lib/booking-state-sheet.ts");
  assert.match(binding, /sendRescheduled: sendBookingRescheduled/);
  assert.match(binding, /readMeetUrl: async \(phone, startMs\) =>\s*meetUrlFor\(await readUpcomingCalBookings\(/);
});

test("a stale CANCELLED for the old uid after a reschedule leaves her live call and its reminders alone", async () => {
  const old = istSlotCells(SLOT)!;
  const sheet = fakeLeads([leadRow({ s: BOOKED, t: old.date, u: old.time })]);
  const { d } = deps(sheet);
  // She moves the call 15 Sep 10:00 → 15 Sep 13:00 (still inside the window)…
  const moved = "2026-09-15T07:30:00.000Z";
  await runBookingState("BOOKING_RESCHEDULED", calPayload({ uid: "uid_test_2", start: moved }), d);
  // …then Cal.com's cancel for the ORIGINAL booking arrives late.
  const out = await runBookingState("BOOKING_CANCELLED", calPayload({ uid: "uid_test_1", start: SLOT }), d);
  assert.equal(out.sheet, "row_holds_another_slot");
  assert.equal(rowsOf(sheet)[0][S], BOOKED);
  const p = remind24(rowsOf(sheet), gate([[phoneKey(PHONE), Date.parse(moved)]]));
  assert.equal(p.candidates.length, 1, JSON.stringify(p.skipped));
});

test("CANCELLED marks her row Cancelled, keeps T as history, and the cron then holds her reminder", async () => {
  const cells = istSlotCells(SLOT)!;
  const sheet = fakeLeads([leadRow({ s: BOOKED, t: cells.date, u: cells.time })]);
  const { d, sent } = deps(sheet);
  const out = await runBookingState("BOOKING_CANCELLED", calPayload(), d);
  assert.equal(out.sheet, "updated");
  const her = rowsOf(sheet)[0];
  assert.equal(her[S], CANCELLED);
  assert.equal(her[T], cells.date);
  assert.deepEqual(sent, []);
  const p = remind24(rowsOf(sheet), gate([]));
  assert.equal(p.candidates.length, 0);
  assert.equal(p.skipped.cancelled, 1);
});

test("CANCELLED with no row writes nothing and appends nothing", async () => {
  const sheet = fakeLeads([leadRow({ leadId: "dq_other", phone: OTHER_PHONE })]);
  const { d } = deps(sheet);
  const out = await runBookingState("BOOKING_CANCELLED", calPayload({ leadId: null }), d);
  assert.equal(out.sheet, "no_row");
  assert.equal(sheet.ops.some((o) => o.kind === "batchUpdate" || o.kind === "append"), false);
});

test("cancel, then book again on the same row: Booked again, new slot, stamps reset", async () => {
  const cells = istSlotCells(SLOT)!;
  const sheet = fakeLeads([leadRow({ s: CANCELLED, t: cells.date, u: cells.time, stamps: "Y" })]);
  const { d } = deps(sheet);
  await runBookingState("BOOKING_CREATED", calPayload({ uid: "uid_test_3", start: SLOT2 }), d);
  const her = rowsOf(sheet)[0];
  assert.equal(her[S], BOOKED);
  assert.equal(her[T], "16 Sep 2026 6:00 PM");
  assert.deepEqual(STAMPS.map((i) => her[i]), ["", "", "", ""]);
});

// ── The D1 claim ────────────────────────────────────────────────────────────

test("claimBooking: first claims, second is a duplicate, works before the migration is applied", async (t) => {
  for (const migrate of [true, false]) {
    const o = await openDb({ migrate });
    if (!o) return t.skip("node:sqlite unavailable");
    assert.equal(await claimBooking(o.db, "uid_a", "confirm", NOW), "claimed");
    assert.equal(await claimBooking(o.db, "uid_a", "confirm", NOW + 1), "duplicate");
    assert.equal(await claimBooking(o.db, "uid_b", "confirm", NOW), "claimed");
  }
});

test("claimBooking never throws: no ledger, no uid or a D1 error all send unclaimed", async () => {
  assert.equal(await claimBooking(null, "uid_a", "confirm", NOW), "unclaimed");
  const broken: D1Database = {
    prepare: () => {
      throw new Error("D1 down");
    },
    batch: async () => {
      throw new Error("D1 down");
    },
  };
  assert.equal(await claimBooking(broken, "uid_a", "confirm", NOW), "unclaimed");
  const o = await openDb();
  if (o) assert.equal(await claimBooking(o.db, "", "confirm", NOW), "unclaimed");
});

test("claimBooking: changes 1 sends, changes 0 skips, anything else falls back to unclaimed", async () => {
  const fake = (changes: number | undefined): D1Database => {
    const stmt: D1PreparedStatement = {
      bind: () => stmt,
      first: async () => null,
      all: async () => ({ results: [] }),
      run: async () => ({ meta: { changes } }),
    };
    return { prepare: () => stmt, batch: async () => [] };
  };
  assert.equal(await claimBooking(fake(1), "u", "confirm", NOW), "claimed");
  assert.equal(await claimBooking(fake(0), "u", "confirm", NOW), "duplicate");
  assert.equal(await claimBooking(fake(undefined), "u", "confirm", NOW), "unclaimed");
});

test("the lazy DDL and migrations/0008 describe the same table", () => {
  const norm = (s: string) =>
    s.replace(/--.*$/gm, "").replace(/\s+/g, " ").replace(/\s*([(),;])\s*/g, "$1").trim().replace(/;$/, "");
  assert.equal(norm(BOOKING_CLAIMS_DDL.join(";")), norm(src("migrations/0008_booking_claims.sql")));
  assert.match(src("migrations/0008_booking_claims.sql"), /Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote/);
});

// ── Source guards on the routes ─────────────────────────────────────────────

test("/api/cal-webhook hands CANCELLED and RESCHEDULED to the sheet, signed posts only, outside the uid set", () => {
  const route = src("app/api/cal-webhook/route.ts");
  const branch = route.slice(route.indexOf("trigger === 'BOOKING_CANCELLED' || trigger === 'BOOKING_RESCHEDULED'"));
  assert.ok(branch.length < route.length, "the cancel/reschedule branch is missing");
  const guardAt = branch.indexOf("if (sig !== 'valid')");
  const applyAt = branch.indexOf("after(() => applyBookingState(trigger, statePayload))");
  assert.ok(guardAt >= 0 && applyAt > guardAt, "the sheet write must sit behind the signature check");
  // It returns before the CREATED-only uid set is consulted.
  assert.ok(applyAt < branch.indexOf("processedUids.has(uid)"), "cancel/reschedule must not go through processedUids");
});

test("/api/cal-webhook writes CREATED booking state before the Meta path, and only on a valid signature", () => {
  const route = src("app/api/cal-webhook/route.ts");
  const call = "after(() => applyBookingState('BOOKING_CREATED', payload))";
  const at = route.indexOf(call);
  assert.ok(at >= 0, "CREATED does not write booking state");
  assert.ok(at > route.indexOf("processedUids.add(uid)"), "after the uid set");
  assert.ok(at < route.indexOf("await sendSchedule(payload"), "before the Schedule send, so a Meta throw cannot skip it");
  assert.ok(route.slice(0, at).trimEnd().endsWith("if (sig === 'valid') {"), "behind the signature check");
});

test("/api/booking is retired, and the copy that is kept appends no row and sends no WhatsApp", () => {
  assert.equal(existsSync(join(root, "app/api/booking/route.ts")), false, "/api/booking no longer answers");
  const route = src("retired/2026-12/app/api/booking/route.ts").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const gone of ["googleapis", "values.append", "sendBookingConfirmedSlot", "after(", "getSheetsClient"]) {
    assert.equal(route.includes(gone), false, `${gone} is back in /api/booking`);
  }
  assert.match(route, /export async function POST\(\)\s*\{\s*return NextResponse\.json\(\{ ok: true \}\);?\s*\}/);
});

test("the stamp titles are the payment-reminder cron's own", () => {
  const cron = src("app/api/cron/payment-reminder/route.ts");
  for (const title of CALL_REMINDER_STAMP_TITLES) assert.ok(cron.includes(`"${title}"`), title);
});

test("every positional fallback for Booking Status / Session Date points at S / T, not R / S", () => {
  // The bulk sender that shared these fallbacks was retired on 9-Dec-2026 (OPS-03).
  for (const rel of ["app/api/cron/payment-reminder/route.ts"]) {
    const s = src(rel);
    assert.match(s, /const BOOKING_STATUS_FALLBACK = 18;/, rel);
    assert.match(s, /const SESSION_DATE_FALLBACK = 19;/, rel);
  }
  // Integration of #223 with #220: /api/leads/[leadId] now reads Leads!B:C
  // and answers { firstName } only, so it has no booked check and no
  // fallback left to point anywhere. Her booked state is answered by
  // /api/lead-status through lib/lead-lookup, which finds Booking Status and
  // Session Date by header name only.
  const leads = src("app/api/leads/[leadId]/route.ts");
  assert.doesNotMatch(leads, /Booking Status|Session Date|: 17;/, "no positional Booking Status / Session Date read is back");
  const lookup = src("lib/lead-lookup.ts");
  assert.match(lookup, /cell\(col\("Session Date"\)\)/);
  assert.match(lookup, /cell\(col\("Booking Status"\)\)/);
  assert.doesNotMatch(lookup, /\b1[78]\b/, "no positional fallback in the status lookup");
});

// ── Message map: a tap on a booking message resolves to its booking ─────────

test("the confirmation and the rescheduled message record their message id against the booking uid", async () => {
  const created = deps(fakeLeads([leadRow()]));
  await runBookingState("BOOKING_CREATED", calPayload({}), created.d);
  assert.equal(created.mapped.length, 1);
  assert.equal(created.mapped[0].kind, "confirm");
  assert.equal(created.mapped[0].messageId, `wamid.confirm.${PHONE.slice(-4)}`);
  assert.equal(created.mapped[0].uid, "uid_test_1");
  assert.equal(created.mapped[0].startMs, Date.parse(SLOT));
  assert.equal(created.mapped[0].at, NOW);

  const moved = deps(fakeLeads([leadRow({ s: BOOKED })]));
  await runBookingState("BOOKING_RESCHEDULED", calPayload({ uid: "uid_test_2", start: SLOT2 }), moved.d);
  assert.deepEqual(moved.mapped.map((m) => [m.kind, m.messageId, m.startMs]), [["rescheduled", `wamid.resched.${PHONE.slice(-4)}`, Date.parse(SLOT2)]]);
});

test("a send with no message id, or one that did not go, records nothing", async () => {
  const x = deps(fakeLeads([leadRow()]));
  x.d.send = async () => ({ sent: false, template: "booking_confirmed_free_v2", reason: "flag_off", error: "boom" });
  await runBookingState("BOOKING_CREATED", calPayload({}), x.d);
  assert.equal(x.mapped.length, 0);
});

// ── After a cancel: booking_cancelled_v1 ────────────────────────────────────

const SLOT_WHEN_IST = "Tuesday, 15 September 2026 at 10:00 am IST";

test("CANCELLED, covered: one message with her name and the cancelled slot, after the row is marked Cancelled", async () => {
  const cells = istSlotCells(SLOT)!;
  const sheet = fakeLeads([leadRow({ s: BOOKED, t: cells.date, u: cells.time })]);
  const { d, sent, resched, cancelled, liveReads, mapped } = deps(sheet);
  const out = await runBookingState("BOOKING_CANCELLED", calPayload(), d);
  assert.equal(out.sheet, "updated");
  assert.equal(rowsOf(sheet)[0][S], CANCELLED);
  assert.deepEqual(cancelled, [{ phone: PHONE, name: "Test Priya", sessionWhen: SLOT_WHEN_IST, bookLink: `${SESSION_BOOKED_BASE}${LEAD}`, leadId: LEAD, pageApproved: false }]);
  assert.deepEqual(liveReads, [{ phones: [PHONE], cancelledUid: "uid_test_1" }], "Cal.com asked once, the cancelled uid excluded");
  assert.deepEqual(sent, [], "never the booking confirmation");
  assert.deepEqual(resched, [], "never the reschedule message");
  assert.equal(out.cancelled?.claim, "unclaimed");
  assert.deepEqual(out.cancelled?.sent, [{ phone4: PHONE.slice(-4), template: "booking_cancelled_v1", sent: true }]);
  assert.deepEqual(mapped, [], "MessageKind has no 'cancelled': the cancel message is not mapped");
});

test("CANCELLED: the link is her own booking page, by her row's lead id, else the booking's; /decode with neither", async () => {
  const linkOf = async (rows: string[][], payload: CalBookingPayload, sheetsThrow = false) => {
    const sheet = fakeLeads(rows);
    const { d, cancelled } = deps(sheet, { sheetsThrow });
    await runBookingState("BOOKING_CANCELLED", payload, d);
    assert.equal(cancelled.length, 1);
    return cancelled[0].bookLink;
  };
  // Booked without a lead id: her row, found by her number, has one.
  assert.equal(await linkOf([leadRow({ leadId: "dq_row 7" })], calPayload({ leadId: null })), `${SESSION_BOOKED_BASE}dq_row%207`);
  // The sheet cannot be read, or holds no row of hers: the id the booking carries.
  assert.equal(await linkOf([leadRow()], calPayload(), true), `${SESSION_BOOKED_BASE}${LEAD}`);
  assert.equal(await linkOf([], calPayload()), `${SESSION_BOOKED_BASE}${LEAD}`);
  // No lead id anywhere: the message still goes, with /decode.
  assert.equal(await linkOf([], calPayload({ leadId: null })), DECODE_PAGE_URL);
  assert.equal(await linkOf([leadRow()], calPayload({ leadId: null }), true), DECODE_PAGE_URL);
  assert.equal(await linkOf([leadRow({ leadId: "" })], calPayload({ leadId: null })), DECODE_PAGE_URL);
});

test("CANCELLED: the sender gets the lead id the link is built from, \"\" when there is none", async () => {
  const idOf = async (rows: string[][], payload: CalBookingPayload, sheetsThrow = false) => {
    const { d, cancelled } = deps(fakeLeads(rows), { sheetsThrow });
    await runBookingState("BOOKING_CANCELLED", payload, d);
    return cancelled[0].leadId;
  };
  assert.equal(await idOf([leadRow({ leadId: "dq_row_7" })], calPayload({ leadId: null })), "dq_row_7", "her row's");
  assert.equal(await idOf([leadRow()], calPayload(), true), LEAD, "the booking's, with no sheet");
  assert.equal(await idOf([leadRow({ leadId: "" })], calPayload({ leadId: null })), "", "none anywhere");
  // The row the webhook made for a direct Cal.com booking has an id of its own.
  assert.equal(await idOf([leadRow({ leadId: "cal_uid_test_1" })], calPayload({ leadId: null })), "cal_uid_test_1");
});

test("CANCELLED: the page flag is read once, before the first send, and both numbers get its answer; a failed read is off", async () => {
  for (const [pageFlag, approved] of [[true, true], [false, false], ["throw", false]] as const) {
    const { d, cancelled, pageFlagReads } = deps(fakeLeads([leadRow({ phone: OTHER_PHONE })]), { pageFlag });
    await runBookingState("BOOKING_CANCELLED", calPayload(), d);
    assert.deepEqual(pageFlagReads, [0], String(pageFlag));
    assert.deepEqual(cancelled.map((c) => [c.phone, c.pageApproved]), [[PHONE, approved], [OTHER_PHONE, approved]], String(pageFlag));
  }
});

test("CANCELLED: a page flag that never answers is off after 2 seconds, and the message still goes", async () => {
  const { d, cancelled } = deps(fakeLeads([leadRow()]));
  d.cancelPageApproved = () => new Promise<boolean>(() => {});
  await runBookingState("BOOKING_CANCELLED", calPayload(), d);
  assert.deepEqual(cancelled.map((c) => c.pageApproved), [false]);
});

test("CANCELLED with nothing to send, a second delivery included, never reads the page flag", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const cases: [string, Parameters<typeof deps>[1], CalBookingPayload][] = [
    ["not covered", { cancelCovered: false }, calPayload()],
    ["part of a reschedule", {}, { ...calPayload(), requestReschedule: true }],
    ["slot passed", {}, calPayload({ start: "2026-09-13T04:30:00.000Z" })],
    ["another live booking", { liveBooking: true }, calPayload()],
  ];
  for (const [label, opts, payload] of cases) {
    const x = deps(fakeLeads([leadRow()]), { ...opts, pageFlag: true });
    await runBookingState("BOOKING_CANCELLED", payload, x.d);
    assert.deepEqual([x.pageFlagReads.length, x.cancelled.length], [0, 0], label);
  }
  const twice = deps(fakeLeads([leadRow()]), { db: o.db, pageFlag: true });
  await runBookingState("BOOKING_CANCELLED", calPayload(), twice.d);
  await runBookingState("BOOKING_CANCELLED", calPayload(), twice.d);
  assert.deepEqual([twice.pageFlagReads.length, twice.cancelled.length], [1, 1], "the duplicate stops at the claim");
});

test("CANCELLED, not covered by WA_TEMPLATES_V3: the row is still Cancelled, no message, no Cal.com read, no claim", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const cells = istSlotCells(SLOT)!;
  const sheet = fakeLeads([leadRow({ s: BOOKED, t: cells.date, u: cells.time })]);
  const { d, cancelled, liveReads } = deps(sheet, { db: o.db, cancelCovered: false });
  const out = await runBookingState("BOOKING_CANCELLED", calPayload(), d);
  assert.equal(rowsOf(sheet)[0][S], CANCELLED);
  assert.deepEqual(cancelled, []);
  assert.deepEqual(liveReads, []);
  assert.equal(out.cancelled?.claim, "switch_off");
  assert.deepEqual(o.sqlite.prepare("SELECT * FROM booking_claims").all(), []);
});

test("cancelIsReschedule: Cal.com's Request reschedule markers; a plain cancel, or a booking that was itself moved, is not one", () => {
  assert.equal(cancelIsReschedule(calPayload()), null);
  assert.equal(cancelIsReschedule(undefined), null);
  // handleCancelBooking: a plain cancel says requestReschedule: false.
  assert.equal(cancelIsReschedule({ ...calPayload(), requestReschedule: false, cancellationReason: "Not well today" }), null);
  // requestReschedule.handler: true, and the reason starts "Please reschedule".
  assert.equal(cancelIsReschedule({ ...calPayload(), requestReschedule: true }), "requestReschedule");
  assert.equal(cancelIsReschedule({ ...calPayload(), cancellationReason: "Please reschedule. Clash with a class" }), "cancellationReason");
  assert.equal(cancelIsReschedule({ ...calPayload(), cancellationReason: "  please Reschedule" }), "cancellationReason");
  assert.equal(cancelIsReschedule({ ...calPayload(), rescheduled: true }), "rescheduled");
  assert.equal(cancelIsReschedule({ ...calPayload(), rescheduleUid: "uid_old" }), "rescheduleUid");
  assert.equal(cancelIsReschedule({ ...calPayload(), rescheduledToUid: "uid_new" }), "rescheduledToUid");
  assert.equal(cancelIsReschedule({ ...calPayload(), rescheduleUid: "  " }), null);
  // Her own words are hers: only Cal.com's fixed prefix counts.
  assert.equal(cancelIsReschedule({ ...calPayload(), cancellationReason: "I will reschedule next week" }), null);
  // fromReschedule = this booking was moved here earlier; cancelling it is real.
  assert.equal(cancelIsReschedule({ ...calPayload(), fromReschedule: "uid_older" } as CalBookingPayload), null);
});

test("CANCELLED that is part of a reschedule: no message, no Cal.com read, no claim", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const cells = istSlotCells(SLOT)!;
  for (const extra of [{ requestReschedule: true }, { cancellationReason: "Please reschedule. Clash" }, { rescheduleUid: "uid_x" }]) {
    const sheet = fakeLeads([leadRow({ s: BOOKED, t: cells.date, u: cells.time })]);
    const { d, cancelled, liveReads } = deps(sheet, { db: o.db });
    const out = await runBookingState("BOOKING_CANCELLED", { ...calPayload(), ...extra }, d);
    assert.deepEqual(cancelled, [], JSON.stringify(extra));
    assert.deepEqual(liveReads, []);
    assert.equal(out.cancelled?.claim, "reschedule");
  }
  assert.deepEqual(o.sqlite.prepare("SELECT * FROM booking_claims").all(), []);
});

test("CANCELLED for a slot that has started or passed: no message", async () => {
  for (const start of ["2026-09-13T04:30:00.000Z", new Date(NOW).toISOString()]) {
    const { d, cancelled, liveReads } = deps(fakeLeads([leadRow()]));
    const out = await runBookingState("BOOKING_CANCELLED", calPayload({ start }), d);
    assert.deepEqual(cancelled, [], start);
    assert.deepEqual(liveReads, []);
    assert.equal(out.cancelled?.claim, "slot_passed");
  }
  const blank = deps(fakeLeads([leadRow()]));
  const out = await runBookingState("BOOKING_CANCELLED", { ...calPayload(), startTime: "" }, blank.d);
  assert.deepEqual(blank.cancelled, []);
  assert.equal(out.cancelled?.claim, "no_start_time");
});

test("CANCELLED while Cal.com shows her another live booking: no message, no claim", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const { d, cancelled, liveReads } = deps(fakeLeads([leadRow()]), { db: o.db, liveBooking: true });
  const out = await runBookingState("BOOKING_CANCELLED", calPayload(), d);
  assert.equal(liveReads.length, 1);
  assert.deepEqual(cancelled, []);
  assert.equal(out.cancelled?.claim, "live_booking");
  assert.deepEqual(o.sqlite.prepare("SELECT * FROM booking_claims").all(), []);
});

test("CANCELLED with Cal.com unreadable (null or a throw): the message still goes", async () => {
  for (const liveBooking of [null, "throw"] as const) {
    const { d, cancelled } = deps(fakeLeads([leadRow()]), { liveBooking });
    const out = await runBookingState("BOOKING_CANCELLED", calPayload(), d);
    assert.equal(cancelled.length, 1, String(liveBooking));
    assert.equal(out.cancelled?.claim, "unclaimed");
  }
  // Not wired at all: same.
  const x = deps(fakeLeads([leadRow()]));
  delete x.d.hasLiveBooking;
  await runBookingState("BOOKING_CANCELLED", calPayload(), x.d);
  assert.equal(x.cancelled.length, 1);
});

test("CANCELLED delivered twice (two isolates) sends once; its own claim kind, the uid only; another cancel is its own", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const sheet = fakeLeads([leadRow()]);
  const a = deps(sheet, { db: o.db });
  await runBookingState("BOOKING_CREATED", calPayload(), a.d);
  const first = await runBookingState("BOOKING_CANCELLED", calPayload(), a.d);
  const second = await runBookingState("BOOKING_CANCELLED", calPayload(), a.d);
  assert.equal(first.cancelled?.claim, "claimed");
  assert.equal(second.cancelled?.claim, "duplicate");
  assert.equal(a.cancelled.length, 1);
  // She books again and cancels that one too: a new uid, a new message.
  await runBookingState("BOOKING_CREATED", calPayload({ uid: "uid_test_9", start: SLOT2 }), a.d);
  const third = await runBookingState("BOOKING_CANCELLED", calPayload({ uid: "uid_test_9", start: SLOT2 }), a.d);
  assert.equal(third.cancelled?.claim, "claimed");
  assert.equal(a.cancelled.length, 2);
  const stored = o.sqlite.prepare("SELECT uid, kind FROM booking_claims ORDER BY uid, kind").all().map(plain);
  assert.deepEqual(stored, [
    { uid: "uid_test_1", kind: "cancelled" },
    { uid: "uid_test_1", kind: "confirm" },
    { uid: "uid_test_9", kind: "cancelled" },
    { uid: "uid_test_9", kind: "confirm" },
  ]);
  assert.ok(!JSON.stringify(stored).includes(PHONE));
});

test("CANCELLED on a different number than her row: both numbers, as the confirmation", async () => {
  const { d, cancelled, liveReads } = deps(fakeLeads([leadRow({ phone: OTHER_PHONE })]));
  await runBookingState("BOOKING_CANCELLED", calPayload(), d);
  assert.deepEqual(cancelled.map((c) => c.phone), [PHONE, OTHER_PHONE]);
  assert.deepEqual(liveReads, [{ phones: [PHONE, OTHER_PHONE], cancelledUid: "uid_test_1" }], "one Cal.com read for both");
});

test("a stale CANCELLED for the old uid, with her row on a newer live slot: no message, even with Cal.com unreadable", async () => {
  const moved = istSlotCells(SLOT2)!;
  const sheet = fakeLeads([leadRow({ s: BOOKED, t: moved.date, u: moved.time })]);
  const { d, cancelled } = deps(sheet, { liveBooking: null });
  const out = await runBookingState("BOOKING_CANCELLED", calPayload({ uid: "uid_old", start: SLOT }), d);
  assert.equal(out.sheet, "row_holds_another_slot");
  assert.equal(out.cancelled?.claim, "row_holds_live_slot");
  assert.deepEqual(cancelled, []);
  // The newer slot was itself cancelled already: nothing live on the row, so it goes.
  const gone = deps(fakeLeads([leadRow({ s: CANCELLED, t: moved.date, u: moved.time })]));
  await runBookingState("BOOKING_CANCELLED", calPayload({ uid: "uid_old", start: SLOT }), gone.d);
  assert.equal(gone.cancelled.length, 1);
});

test("a Sheets failure never costs her the message after a cancel", async () => {
  const { d, cancelled } = deps(fakeLeads([leadRow()]), { sheetsThrow: true });
  const out = await runBookingState("BOOKING_CANCELLED", calPayload(), d);
  assert.equal(out.sheet, "error");
  assert.equal(cancelled.length, 1);
});

test("CREATED and RESCHEDULED never send the cancel message or ask Cal.com about it", async () => {
  const created = deps(fakeLeads([leadRow()]));
  const c = await runBookingState("BOOKING_CREATED", calPayload({ uid: "uid_c2" }), created.d);
  assert.deepEqual(created.cancelled, []);
  assert.deepEqual(created.liveReads, []);
  assert.equal(c.cancelled, undefined);
  const moved = deps(fakeLeads([leadRow({ s: BOOKED })]));
  const r = await runBookingState("BOOKING_RESCHEDULED", calPayload({ uid: "uid_r2", start: SLOT2 }), moved.d);
  assert.deepEqual(moved.cancelled, []);
  assert.deepEqual(moved.liveReads, []);
  assert.equal(r.cancelled, undefined);
});

test("CANCELLED with the sender not wired sends nothing", async () => {
  const x = deps(fakeLeads([leadRow()]));
  delete x.d.sendCancelled;
  const out = await runBookingState("BOOKING_CANCELLED", calPayload(), x.d);
  assert.equal(out.cancelled?.claim, "not_wired");
  assert.deepEqual(x.cancelled, []);
});

function upcoming(over: Partial<UpcomingBooking> = {}): UpcomingBooking {
  return {
    uid: "uid_live",
    startMs: Date.parse(SLOT2),
    status: "accepted",
    eventSlug: "60min",
    phones: [PHONE],
    name: "Test Priya",
    email: EMAIL,
    rescheduledFromUid: "",
    ...over,
  };
}

test("hasOtherLiveBooking: her phone, a live free call still ahead, never the one being cancelled", () => {
  const has = (list: UpcomingBooking[], phones = [PHONE]) => hasOtherLiveBooking(list, phones, "uid_test_1", NOW);
  assert.equal(has([upcoming()]), true);
  assert.equal(has([upcoming({ status: "" })]), true);
  assert.equal(has([upcoming({ uid: "uid_test_1" })]), false, "the cancelled booking itself does not count");
  assert.equal(has([upcoming({ status: "cancelled" })]), false);
  assert.equal(has([upcoming({ startMs: NOW - 60_000 })]), false, "a past booking is not live");
  assert.equal(has([upcoming({ phones: [OTHER_PHONE] })]), false, "another woman's booking");
  assert.equal(has([upcoming({ phones: [OTHER_PHONE] })], [PHONE, OTHER_PHONE]), true, "her row's number counts too");
  assert.equal(has([upcoming({ eventSlug: "paid-call" })]), false, "only the free call");
  assert.equal(has([]), false);
});

test("the production binding wires the cancel sender and the Cal.com live-booking read; nothing on the cancel path reaches Meta", () => {
  const binding = src("lib/booking-state-sheet.ts");
  assert.match(binding, /sendCancelled: sendBookingCancelled/);
  assert.match(binding, /cancelPageApproved: async \(\) => \(await readFlags\(\)\)\.cancel_page_template_approved/);
  assert.match(binding, /hasLiveBooking: async \(phones, cancelledUid\) => \{\s*const bookings = await readUpcomingCalBookings\(/);
  assert.match(binding, /bookings \? hasOtherLiveBooking\(bookings, phones, cancelledUid, Date\.now\(\)\) : null/, "unreadable Cal.com is null: fail open");
  for (const rel of ["lib/booking-state.ts", "lib/booking-state-sheet.ts"]) {
    assert.doesNotMatch(src(rel), /sendCAPIEvent|buildUserData|metaRoutingFor/, `${rel} touches Meta`);
  }
  // The route's cancel/reschedule branch returns before anything Meta.
  const route = src("app/api/cal-webhook/route.ts");
  const start = route.indexOf("trigger === 'BOOKING_CANCELLED' || trigger === 'BOOKING_RESCHEDULED'");
  const end = route.indexOf("return NextResponse.json({ ok: true, queued: trigger })", start);
  assert.ok(start > 0 && end > start);
  assert.doesNotMatch(route.slice(start, end), /sendCAPIEvent|buildUserData|sendSchedule/);
  // Her fee follows the booking there, after the answer to Cal.com.
  assert.match(route.slice(start, end), /after\(\(\) => followFee\(trigger, statePayload\)\)/);
});

// ── The owner's alert after a cancel or a move (lib/owner-alert) ────────────

/** The deps above, plus a recorder for the owner alert. `order` shows it runs after her message. */
function withOwnerAlert(sheet: ReturnType<typeof fakeLeads>, o: Parameters<typeof deps>[1] = {}, alert?: () => Promise<unknown>) {
  const x = deps(sheet, o);
  const alerts: { reason: "cancelled" | "moved"; booker: Booker }[] = [];
  const order: string[] = [];
  const sendCancelled = x.d.sendCancelled!;
  const sendRescheduled = x.d.sendRescheduled!;
  x.d.sendCancelled = async (...a) => { order.push("her_cancel_message"); return sendCancelled(...a); };
  x.d.sendRescheduled = async (...a) => { order.push("her_reschedule_message"); return sendRescheduled(...a); };
  x.d.ownerAlert = async (reason, booker) => {
    order.push(`owner_${reason}`);
    alerts.push({ reason, booker });
    return alert ? alert() : "sent";
  };
  return { ...x, alerts, order };
}

test("owner alert, which delivery earns one: a move, and a plain cancel whose slot is still ahead", () => {
  assert.equal(ownerAlertReasonFor("BOOKING_RESCHEDULED", calPayload(), NOW), "moved");
  assert.equal(ownerAlertReasonFor("BOOKING_CANCELLED", calPayload(), NOW), "cancelled");
  assert.equal(ownerAlertReasonFor("BOOKING_CANCELLED", { ...calPayload(), requestReschedule: false, cancellationReason: "Not well today" }, NOW), "cancelled");
  // A cancel with no readable slot still tells him.
  assert.equal(ownerAlertReasonFor("BOOKING_CANCELLED", { uid: "uid_test_1" }, NOW), "cancelled");
});

test("owner alert, which delivery earns none: a new booking, a cancel that is a reschedule request, a slot already started", () => {
  assert.equal(ownerAlertReasonFor("BOOKING_CREATED", calPayload(), NOW), null);
  for (const extra of [{ requestReschedule: true }, { cancellationReason: "Please reschedule. Clash" }, { rescheduleUid: "uid_x" }]) {
    assert.equal(ownerAlertReasonFor("BOOKING_CANCELLED", { ...calPayload(), ...extra }, NOW), null, JSON.stringify(extra));
  }
  const started = new Date(NOW - 60_000).toISOString();
  assert.equal(ownerAlertReasonFor("BOOKING_CANCELLED", calPayload({ start: started }), NOW), null);
  assert.equal(ownerAlertReasonFor("BOOKING_CANCELLED", calPayload({ start: new Date(NOW).toISOString() }), NOW), null);
});

test("CANCELLED: the owner is told once, after her own message, with the booking it is about", async () => {
  const x = withOwnerAlert(fakeLeads([leadRow()]));
  await runBookingState("BOOKING_CANCELLED", calPayload(), x.d);
  assert.deepEqual(x.order, ["her_cancel_message", "owner_cancelled"]);
  assert.equal(x.alerts.length, 1);
  assert.equal(x.alerts[0].booker.uid, "uid_test_1");
  assert.equal(x.alerts[0].booker.startMs, Date.parse(SLOT));
  // He is told even when no message goes to her (the switch does not cover her).
  const quiet = withOwnerAlert(fakeLeads([leadRow()]), { cancelCovered: false });
  await runBookingState("BOOKING_CANCELLED", calPayload(), quiet.d);
  assert.equal(quiet.cancelled.length, 0);
  assert.deepEqual(quiet.order, ["owner_cancelled"]);
});

test("CANCELLED as part of a reschedule request, or after the slot started: the owner is not told", async () => {
  const resched = withOwnerAlert(fakeLeads([leadRow()]));
  await runBookingState("BOOKING_CANCELLED", { ...calPayload(), requestReschedule: true }, resched.d);
  assert.equal(resched.alerts.length, 0);

  const past = withOwnerAlert(fakeLeads([leadRow()]));
  await runBookingState("BOOKING_CANCELLED", calPayload({ start: new Date(NOW - 3600_000).toISOString() }), past.d);
  assert.equal(past.alerts.length, 0);

  const noUid = withOwnerAlert(fakeLeads([leadRow()]));
  await runBookingState("BOOKING_CANCELLED", { ...calPayload(), uid: "" }, noUid.d);
  assert.equal(noUid.alerts.length, 0, "no booking uid, nothing to key the alert on");
});

test("RESCHEDULED: the owner is told the call moved, after her message; CREATED never tells him", async () => {
  const moved = withOwnerAlert(fakeLeads([leadRow({ s: BOOKED })]));
  await runBookingState("BOOKING_RESCHEDULED", calPayload({ uid: "uid_test_2", start: SLOT2 }), moved.d);
  assert.deepEqual(moved.order, ["her_reschedule_message", "owner_moved"]);
  assert.equal(moved.alerts[0].booker.uid, "uid_test_2");
  assert.equal(moved.alerts[0].booker.startMs, Date.parse(SLOT2));

  const created = withOwnerAlert(fakeLeads([leadRow()]));
  await runBookingState("BOOKING_CREATED", calPayload(), created.d);
  assert.equal(created.alerts.length, 0);
  assert.equal(created.sent.length, 1, "her confirmation is untouched");
});

test("an owner alert that throws changes nothing: the sheet is written and her message has gone", async () => {
  const sheet = fakeLeads([leadRow({ s: BOOKED, t: "15 Sep 2026 10:00 AM", u: "10:00" })]);
  const x = withOwnerAlert(sheet, {}, async () => { throw new Error("alert down"); });
  const original = console.error;
  console.error = () => {};
  let out;
  try {
    out = await runBookingState("BOOKING_CANCELLED", calPayload(), x.d);
  } finally {
    console.error = original;
  }
  assert.equal(out.sheet, "updated");
  assert.equal(rowsOf(sheet)[0][S], CANCELLED);
  assert.equal(x.cancelled.length, 1);
  assert.equal(x.alerts.length, 1);
});

// ── DATA-02: the ad link she booked from, on the booking's row ──────────────
// Made-up ad and campaign names only.

const UTM = {
  utm_source: "meta",
  utm_medium: "paid",
  utm_campaign: "Free Call Dec",
  utm_content: "Image Ad One",
  utm_term: "women 35 plus",
};
const UTM_COLS = BOOKING_UTM_COLUMNS.map((c) => C(c.title));
/** calPayload with the UTM values the booking page adds to the metadata. */
const withUtm = (o: Parameters<typeof calPayload>[0] = {}, utm: Record<string, unknown> = UTM): CalBookingPayload => {
  const p = calPayload(o);
  return { ...p, metadata: { ...p.metadata, ...utm } };
};

test("the five UTM columns are the quiz writer's own titles, found by title, the rightmost when one is there twice", () => {
  for (const c of BOOKING_UTM_COLUMNS) {
    assert.equal(LEAD_COLUMNS.find((l) => l.key === c.key)?.title, c.title, c.key);
  }
  assert.deepEqual(COLS.utm, {
    utm_source: C("UTM Source"), utm_medium: C("UTM Medium"), utm_campaign: C("UTM Campaign"),
    utm_content: C("UTM Content"), utm_term: C("UTM Term"),
  });
  assert.ok(UTM_COLS.every((i) => i >= 0 && !RESERVED_INDEXES.has(i)));
  // An older "UTM Campaign" further left, and a title in another case: the rightmost wins.
  const twice = [...LIVE_HEADER];
  twice[25] = "utm campaign ";
  const older = bookingStateColumns({ header: twice, bookingStatus: S, sessionDate: T, readPartner: false });
  assert.equal(older.utm?.utm_campaign, 25, "25 is to the right of 13");
  twice[25] = "";
  twice[8] = "UTM Content";
  assert.equal(bookingStateColumns({ header: twice, bookingStatus: S, sessionDate: T, readPartner: false }).utm?.utm_content, C("UTM Content"));
  // A sheet without one of the columns: that value is left out, no column is made.
  const without = LIVE_HEADER.map((h) => (h === "UTM Term" ? "" : h));
  assert.equal(bookingStateColumns({ header: without, bookingStatus: S, sessionDate: T, readPartner: false }).utm?.utm_term, -1);
});

test("bookerFrom reads the five UTM values from the metadata, trimmed and cut to 200 characters, and nothing else", () => {
  assert.deepEqual(bookerFrom(withUtm()).utm, UTM);
  assert.deepEqual(bookerFrom(calPayload()).utm, {}, "no UTM in the metadata");
  assert.deepEqual(bookerFrom(undefined).utm, {});
  const odd = bookerFrom(withUtm({}, { utm_source: "  meta  ", utm_medium: "", utm_campaign: 42, utm_content: "x".repeat(450), utm_id: "123", fbc: "fb.1.x" }));
  assert.deepEqual(Object.keys(odd.utm ?? {}).sort(), ["utm_content", "utm_source"]);
  assert.equal(odd.utm?.utm_source, "meta");
  assert.equal(odd.utm?.utm_content?.length, BOOKING_UTM_MAX_LENGTH);
  assert.equal(BOOKING_UTM_MAX_LENGTH, 200);
});

test("a direct booking with UTM in the metadata appends a row with the UTM cells filled", () => {
  const p = plan("BOOKING_CREATED", undefined, withUtm({ leadId: null }));
  assert.equal(p.action, "append");
  if (p.action !== "append") return;
  assert.equal(p.row.length, LIVE_HEADER.length);
  assert.equal(p.row[C("UTM Source")], "meta");
  assert.equal(p.row[C("UTM Medium")], "paid");
  assert.equal(p.row[C("UTM Campaign")], "Free Call Dec");
  assert.equal(p.row[C("UTM Content")], "Image Ad One");
  assert.equal(p.row[C("UTM Term")], "women 35 plus");
  // Everything else is the booked_direct row as it was.
  const filled = p.row.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(filled, [0, 1, 2, 3, 4, ...UTM_COLS.slice(0, 3), 16, S, T, U, ...UTM_COLS.slice(3)]);
  assert.equal(p.row[C("Lead ID")], "cal_uid_test_1");
  assert.equal(p.row[R], "");
});

test("no metadata: today's row exactly, on both paths", () => {
  // The append path, with and without a metadata object at all.
  const base = plan("BOOKING_CREATED", undefined, calPayload({ leadId: null }));
  const bare = plan("BOOKING_CREATED", undefined, { ...calPayload({ leadId: null }), metadata: undefined });
  assert.deepEqual(bare, base);
  assert.equal(base.action === "append" && base.row.map((v, i) => (v ? i : -1)).filter((i) => i >= 0).join(","), [0, 1, 2, 3, 4, 16, S, T, U].join(","));
  // A planner handed columns with no UTM entry (an older caller) writes the same row.
  const { utm: _utm, ...colsWithoutUtm } = COLS;
  void _utm;
  const old = planBookingState({ trigger: "BOOKING_CREATED", booker: bookerFrom(withUtm({ leadId: null })), cols: colsWithoutUtm, nowIso: new Date(NOW).toISOString() });
  assert.deepEqual(old, base);
  // The update path, on a row that holds her email: S, T, U and nothing else.
  const upd = plan("BOOKING_CREATED", leadRow({ email: EMAIL }));
  assert.deepEqual(upd.action === "update" && upd.cells.map((c) => c.index), [S, T, U]);
});

test("a matched row with UTM already present is not changed", () => {
  const row = leadRow({ email: EMAIL });
  row[C("UTM Source")] = "instagram";
  row[C("UTM Medium")] = "bio";
  row[C("UTM Campaign")] = "First Campaign";
  row[C("UTM Content")] = "First Ad";
  row[C("UTM Term")] = "first term";
  for (const t of ["BOOKING_CREATED", "BOOKING_RESCHEDULED"] as const) {
    const p = plan(t, row, withUtm());
    assert.equal(p.action, "update");
    if (p.action !== "update") return;
    assert.deepEqual(p.cells.map((c) => c.index), [S, T, U], `${t}: the slot only`);
    assert.equal(p.cells.some((c) => UTM_COLS.includes(c.index)), false);
  }
});

test("a matched row with empty UTM cells is filled, and only the empty ones", () => {
  // Nothing on her row: all five are filled.
  const empty = plan("BOOKING_CREATED", leadRow(), withUtm());
  assert.equal(empty.action, "update");
  if (empty.action !== "update") return;
  assert.deepEqual(
    empty.cells.filter((c) => UTM_COLS.includes(c.index)),
    BOOKING_UTM_COLUMNS.map((c) => ({ index: C(c.title), value: UTM[c.key] })),
  );
  // Her row names a source and a campaign: those two stay, the other three are filled.
  const part = leadRow();
  part[C("UTM Source")] = "instagram";
  part[C("UTM Campaign")] = "First Campaign";
  const p = plan("BOOKING_CREATED", part, withUtm());
  assert.equal(p.action, "update");
  if (p.action !== "update") return;
  assert.deepEqual(
    p.cells.filter((c) => UTM_COLS.includes(c.index)).map((c) => [LIVE_HEADER[c.index], c.value]),
    [["UTM Medium", "paid"], ["UTM Content", "Image Ad One"], ["UTM Term", "women 35 plus"]],
  );
  // A cell holding only spaces counts as empty; a booking that carries one value writes one cell.
  const spaces = leadRow();
  spaces[C("UTM Content")] = "  ";
  const one = plan("BOOKING_CREATED", spaces, withUtm({}, { utm_content: "Image Ad One" }));
  assert.deepEqual(one.action === "update" && one.cells.filter((c) => UTM_COLS.includes(c.index)), [{ index: C("UTM Content"), value: "Image Ad One" }]);
  // A matched row that came back with no cells cannot show which are empty: none is filled.
  const blind = plan("BOOKING_CREATED", [], withUtm());
  assert.deepEqual(blind.action === "update" && blind.cells.filter((c) => UTM_COLS.includes(c.index)), []);
});

test("a cancel writes no UTM cell", () => {
  const p = plan("BOOKING_CANCELLED", leadRow({ s: BOOKED, t: "15 Sep 2026 10:00 AM", u: "10:00" }), withUtm());
  assert.deepEqual(p, { action: "update", rowNumber: 5, cells: [{ index: S, value: CANCELLED }], stampsCleared: false });
});

test("IO: UTM lands by RAW single-cell writes on her row, row 1 untouched, and the confirmation is the same message", async () => {
  const sheet = fakeLeads([leadRow({ email: EMAIL })]);
  const { d, sent } = deps(sheet);
  const out = await runBookingState("BOOKING_CREATED", withUtm(), d);
  assert.equal(out.sheet, "updated");
  const her = rowsOf(sheet)[0];
  assert.equal(her[C("UTM Content")], "Image Ad One");
  assert.equal(her[C("UTM Source")], "meta");
  assert.equal(her[S], BOOKED);
  assert.deepEqual(sheet.grid[0], LIVE_HEADER, "row 1 is untouched");
  assert.deepEqual(headerWrites(sheet), []);
  const write = sheet.ops.find((o) => o.kind === "batchUpdate")!;
  assert.equal(write.option, "RAW");
  assert.ok(write.ranges!.every((r) => /^Leads![A-Z]+2$/.test(r)), JSON.stringify(write.ranges));
  // Exactly what the same booking sends without UTM: one confirmation, same words.
  const plainSheet = fakeLeads([leadRow({ email: EMAIL })]);
  const plainRun = deps(plainSheet);
  await runBookingState("BOOKING_CREATED", calPayload(), plainRun.d);
  assert.deepEqual(sent, plainRun.sent);
  assert.equal(sent.length, 1);
});

test("IO: a booking with no row appends one booked_direct row that names its ad, written RAW", async () => {
  const sheet = fakeLeads([leadRow({ leadId: "dq_other", phone: OTHER_PHONE })]);
  const { d, sent } = deps(sheet);
  // A value that would be a formula if Sheets parsed it stays text.
  const out = await runBookingState("BOOKING_CREATED", withUtm({ leadId: null }, { ...UTM, utm_term: "=1+1" }), d);
  assert.equal(out.sheet, "appended_booked_direct");
  const appends = sheet.ops.filter((o) => o.kind === "append");
  assert.equal(appends.length, 1);
  assert.equal(appends[0].option, "RAW");
  const row = rowsOf(sheet)[1];
  assert.equal(row[C("Status")], BOOKED_DIRECT);
  assert.equal(row[C("UTM Content")], "Image Ad One");
  assert.equal(row[C("UTM Term")], "=1+1");
  assert.deepEqual(sheet.grid[0], LIVE_HEADER);
  assert.deepEqual(sent.map((s) => s.phone), [PHONE]);
});

test("the booking page and the sheet writer name the same five UTM keys, with one length limit", async () => {
  const { CAL_UTM_KEYS, CAL_UTM_MAX_LENGTH } = await import("./cal-metadata.ts");
  assert.deepEqual(BOOKING_UTM_COLUMNS.map((c) => c.key), [...CAL_UTM_KEYS]);
  assert.equal(BOOKING_UTM_MAX_LENGTH, CAL_UTM_MAX_LENGTH);
});

// ── Her email from the booking, on her own row ──────────────────────────────

const E = C("Email");
const emailCells = (p: ReturnType<typeof plan>) => (p.action === "update" ? p.cells.filter((c) => c.index === E) : null);

test("a booking fills her blank Email cell, when she books and when she moves the call", () => {
  assert.equal(LEAD_COLUMNS.find((l) => l.key === "email")?.pin, E, "the quiz writer's own Email column");
  assert.equal(RESERVED_INDEXES.has(E), false);
  for (const t of ["BOOKING_CREATED", "BOOKING_RESCHEDULED"] as const) {
    assert.deepEqual(emailCells(plan(t, leadRow())), [{ index: E, value: EMAIL }], t);
    // Only spaces counts as blank; the address is written without the spaces around it.
    assert.deepEqual(emailCells(plan(t, leadRow({ email: "  " }), calPayload({ email: ` ${EMAIL} ` }))), [{ index: E, value: EMAIL }], t);
  }
});

test("an Email cell that holds something is never changed, and a row that came back with no cells is not filled", () => {
  for (const t of ["BOOKING_CREATED", "BOOKING_RESCHEDULED"] as const) {
    for (const held of [EMAIL, "first@example.com", PLACEHOLDER_EMAIL]) {
      assert.deepEqual(emailCells(plan(t, leadRow({ email: held }), calPayload({ email: "second@example.com" }))), [], `${t}: ${held}`);
    }
    assert.deepEqual(emailCells(plan(t, [])), [], `${t}: no cells`);
  }
});

test("the shared placeholder, or a value that is not an email address, is never written to her row", () => {
  for (const email of [PLACEHOLDER_EMAIL, PLACEHOLDER_EMAIL.toUpperCase(), "", "   ", "priya", "priya@example", "priya @example.com", `+91${PHONE}`]) {
    for (const t of ["BOOKING_CREATED", "BOOKING_RESCHEDULED"] as const) {
      const p = plan(t, leadRow(), calPayload({ email }));
      assert.deepEqual(emailCells(p), [], `${t}: ${JSON.stringify(email)}`);
      assert.deepEqual(p.action === "update" && p.cells.map((c) => c.index), [S, T, U], "the slot is written all the same");
    }
  }
});

test("the owner's own address, on a booking he makes for her, is never written to her row", () => {
  for (const email of ["fitnessbyswapnil@gmail.com", "fitnessbyswapnil+call@gmail.com", "support@swapnilumbarkarfitness.in"]) {
    for (const t of ["BOOKING_CREATED", "BOOKING_RESCHEDULED"] as const) {
      assert.deepEqual(emailCells(plan(t, leadRow(), calPayload({ email }))), [], t);
    }
  }
});

test("a booking made under another phone number does not put its email on her row", () => {
  for (const t of ["BOOKING_CREATED", "BOOKING_RESCHEDULED"] as const) {
    assert.deepEqual(emailCells(plan(t, leadRow({ phone: OTHER_PHONE }))), [], t);
    assert.deepEqual(emailCells(plan(t, leadRow({ phone: "" }))), [{ index: E, value: EMAIL }], `${t}: a row with no phone is matched by her lead id`);
  }
});

test("a cancel writes no email", () => {
  const p = plan("BOOKING_CANCELLED", leadRow({ s: BOOKED, t: "15 Sep 2026 10:00 AM", u: "10:00" }));
  assert.deepEqual(p, { action: "update", rowNumber: 5, cells: [{ index: S, value: CANCELLED }], stampsCleared: false });
});

test("IO: a payment that arrives with only her email finds the row the booking filled", async () => {
  const sheet = fakeLeads([leadRow(), leadRow({ leadId: "dq_other", phone: OTHER_PHONE, name: "Test Other" })]);
  const other = [...rowsOf(sheet)[1]];
  const column = (i: number) => sheet.grid.map((r) => String(r[i] ?? ""));
  const paidRow = () =>
    findLeadRowNumber({
      leadIds: column(C("Lead ID")), phones: column(C("Phone")), emails: column(E),
      leadId: "", phone: "", email: EMAIL, placeholderEmail: PLACEHOLDER_EMAIL,
    });
  assert.equal(paidRow(), undefined, "before the booking no row holds her email");

  const { d, sent } = deps(sheet);
  const out = await runBookingState("BOOKING_CREATED", calPayload(), d);
  assert.equal(out.sheet, "updated");
  assert.equal(rowsOf(sheet)[0][E], EMAIL);
  assert.equal(paidRow(), 2);
  assert.deepEqual(
    whoPaid(
      { leadIds: column(C("Lead ID")), phones: column(C("Phone")), emails: column(E), statuses: column(C("Status")) },
      { leadId: "", phone: "", email: EMAIL },
      paidRow(),
    ),
    { women: 1, rows: [2], own: [2], saleRow: 2, leadId: LEAD },
  );

  // One RAW cell on her row; row 1, the other woman's row and the confirmation are as before.
  const write = sheet.ops.find((o) => o.kind === "batchUpdate")!;
  assert.equal(write.option, "RAW");
  assert.deepEqual(write.ranges!.filter((r) => r.startsWith(`Leads!${colLetter(E)}`)), [`Leads!${colLetter(E)}2`]);
  assert.deepEqual(sheet.grid[0], LIVE_HEADER);
  assert.deepEqual(rowsOf(sheet)[1], other);
  assert.equal(sent.length, 1);
});

// ── The "decides with someone" marker (lib/partner-ask, WA-08) ───────────────

const DECISION = C("Decision Maker");
const SHARED_ANSWER = "No, I need to discuss it with my spouse or family";
const rowDeciding = (decision: string, o: Parameters<typeof leadRow>[0] = {}) => {
  const r = leadRow(o);
  r[DECISION] = decision;
  return r;
};
const markersIn = (o: NonNullable<Awaited<ReturnType<typeof openDb>>>) =>
  o.sqlite.prepare("SELECT uid, kind FROM booking_claims WHERE kind = ? ORDER BY uid").all(DECIDES_SHARED_KIND).map(plain);

test("marker: a shared decider's booking is marked once when she books, and under the new uid when she moves it", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  assert.ok(DECISION > 0, "the fixture has a Decision Maker column");
  const sheet = fakeLeads([rowDeciding(SHARED_ANSWER)]);
  const a = deps(sheet, { db: o.db });
  await runBookingState("BOOKING_CREATED", calPayload(), a.d);
  assert.deepEqual(markersIn(o), [{ uid: "uid_test_1", kind: DECIDES_SHARED_KIND }]);
  // The same delivery again: still one row, and still one confirmation.
  await runBookingState("BOOKING_CREATED", calPayload(), a.d);
  assert.deepEqual(markersIn(o), [{ uid: "uid_test_1", kind: DECIDES_SHARED_KIND }]);
  assert.equal(a.sent.length, 1);
  // Moved: Cal.com gives the booking a new uid, and that one is marked too.
  await runBookingState("BOOKING_RESCHEDULED", calPayload({ uid: "uid_test_2", start: SLOT2, leadId: null }), a.d);
  assert.deepEqual(markersIn(o).map((m) => m?.uid), ["uid_test_1", "uid_test_2"]);
  // The marker is not the question: nothing is recorded as asked, and it holds the uid only.
  assert.deepEqual(o.sqlite.prepare("SELECT uid FROM booking_claims WHERE kind = ?").all(PARTNER_ASK_KIND), []);
  assert.ok(!JSON.stringify(o.sqlite.prepare("SELECT * FROM booking_claims").all().map(plain)).includes(PHONE));
  // It costs no extra Sheets read: the same calls as a row without the answer.
  const plainSheet = fakeLeads([leadRow()]);
  await runBookingState("BOOKING_CREATED", calPayload(), deps(plainSheet, { db: o.db }).d);
  const marked = fakeLeads([rowDeciding(SHARED_ANSWER)]);
  await runBookingState("BOOKING_CREATED", calPayload({ uid: "uid_test_9" }), deps(marked, { db: o.db }).d);
  assert.deepEqual(marked.ops.map((x) => x.kind), plainSheet.ops.map((x) => x.kind));
});

test("no marker: she decides alone, gave no answer, already said they will join, has no such column, or cancelled", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const cases: [string, string[][], string[]?][] = [
    ["decides alone", [rowDeciding("Yes, I decide on my own")]],
    ["no answer", [rowDeciding("")]],
    ["an answer nobody can read", [rowDeciding("Maybe later")]],
    ["shared, and the partner is already joining", [rowDeciding(SHARED_ANSWER, { partner: "yes" })]],
    ["no row at all", []],
  ];
  for (const [what, rows] of cases) {
    await runBookingState("BOOKING_CREATED", calPayload(), deps(fakeLeads(rows), { db: o.db }).d);
    assert.deepEqual(markersIn(o), [], what);
  }
  // The column is missing from row 1: her answer cell is never read as shared.
  const noColumn = LIVE_HEADER.map((h) => (h === "Decision Maker" ? "" : h));
  await runBookingState("BOOKING_CREATED", calPayload(), deps(fakeLeads([rowDeciding(SHARED_ANSWER)], noColumn), { db: o.db }).d);
  assert.deepEqual(markersIn(o), [], "no Decision Maker column");
  // A cancel marks nothing.
  const cells = istSlotCells(SLOT)!;
  const cancelled = fakeLeads([rowDeciding(SHARED_ANSWER, { s: BOOKED, t: cells.date, u: cells.time })]);
  await runBookingState("BOOKING_CANCELLED", calPayload(), deps(cancelled, { db: o.db }).d);
  assert.deepEqual(markersIn(o), [], "cancelled");
  // Shared with the partner unsure or not coming is still marked (the question is for them).
  for (const [i, partner] of ["unsure", "no", ""].entries()) {
    await runBookingState("BOOKING_CREATED", calPayload({ uid: `uid_mark_${i}` }), deps(fakeLeads([rowDeciding(SHARED_ANSWER, { partner })]), { db: o.db }).d);
  }
  assert.deepEqual(markersIn(o).map((m) => m?.uid), ["uid_mark_0", "uid_mark_1", "uid_mark_2"]);
});

test("marker: no ledger, or one that throws, never costs her the confirmation", async () => {
  const sheet = fakeLeads([rowDeciding(SHARED_ANSWER)]);
  const a = deps(sheet, { db: null });
  const out = await runBookingState("BOOKING_CREATED", calPayload(), a.d);
  assert.equal(a.sent.length, 1);
  assert.equal(rowsOf(sheet)[0][S], BOOKED);
  assert.ok(out.sheet);
  const b = deps(fakeLeads([rowDeciding(SHARED_ANSWER)]));
  b.d.db = async () => { throw new Error("D1 down"); };
  await runBookingState("BOOKING_CREATED", calPayload(), b.d);
  assert.equal(b.sent.length, 1);
});

// ── Her answer to the partner question, on her Leads row (lib/partner-ask) ───
// Kept in this file because it needs the in-memory Leads tab above.

const openOn = (sheet: ReturnType<typeof fakeLeads>) => async () => ({ sheets: sheet.sheets, sheetId: "sheet-id" });
const dataWrites = (sheet: ReturnType<typeof fakeLeads>) => sheet.ops.filter((o) => o.kind === "batchUpdate");

test("partner answer: ONE RAW cell, on the newest row with her number, in the column found by its header", async () => {
  const sheet = fakeLeads([
    rowDeciding(SHARED_ANSWER, { leadId: "dq_test_old", partner: "unsure" }),
    leadRow({ leadId: "dq_test_other", phone: OTHER_PHONE, partner: "unsure" }),
    rowDeciding(SHARED_ANSWER, { leadId: "dq_test_new", partner: "unsure" }),
  ]);
  const before = sheet.grid.map((r) => [...r]);
  assert.equal(await writePartnerOnCall(openOn(sheet), `91${PHONE}`, "yes"), "written");
  assert.deepEqual(dataWrites(sheet), [{ kind: "batchUpdate", option: "RAW", ranges: [`Leads!${colLetter(PARTNER)}4`] }]);
  assert.deepEqual(headerWrites(sheet), [], "row 1 is not written when the column exists");
  assert.equal(sheet.grid[3][PARTNER], "yes");
  before[3][PARTNER] = "yes";
  assert.deepEqual(sheet.grid, before, "nothing else on the tab changed");
  // "Only me" writes no over it, the same single cell.
  assert.equal(await writePartnerOnCall(openOn(sheet), `+91 ${PHONE}`, "no"), "written");
  assert.equal(sheet.grid[3][PARTNER], "no");
  assert.equal(sheet.grid[1][PARTNER], "unsure", "her older row is left as it was");
  assert.equal(sheet.grid[2][PARTNER], "unsure", "another lead's row is left as it was");
  // Three Sheets calls per answer: row 1, the phone column, the cell.
  assert.deepEqual(sheet.ops.map((o) => o.kind), ["get", "batchGet", "batchUpdate", "get", "batchGet", "batchUpdate"]);
});

test("partner answer: no row with her number writes nothing", async () => {
  const sheet = fakeLeads([leadRow({ phone: OTHER_PHONE })]);
  const before = sheet.grid.map((r) => [...r]);
  assert.equal(await writePartnerOnCall(openOn(sheet), `91${PHONE}`, "yes"), "no_row");
  assert.deepEqual(dataWrites(sheet), []);
  assert.deepEqual(headerWrites(sheet), []);
  assert.deepEqual(sheet.grid, before);
  assert.equal(await writePartnerOnCall(openOn(sheet), "", "yes"), "no_row", "no number at all");
});

test("partner answer: a tab that never had the column gets ONE header cell past the last one, then her cell", async () => {
  const without = LIVE_HEADER.map((h) => (h === "Partner On Call" ? "" : h));
  const sheet = fakeLeads([rowDeciding(SHARED_ANSWER)], without);
  assert.equal(await writePartnerOnCall(openOn(sheet), `91${PHONE}`, "yes"), "written");
  const added = without.length;
  assert.deepEqual(headerWrites(sheet).map((o) => o.range), [`Leads!${colLetter(added)}1`]);
  assert.equal(sheet.grid[0][added], "Partner On Call");
  assert.deepEqual(sheet.grid[0].slice(0, added), without, "every existing header cell is as it was");
  assert.equal(sheet.grid[1][added], "yes");
  assert.deepEqual(dataWrites(sheet).map((o) => o.ranges), [[`Leads!${colLetter(added)}2`]]);
});

test("partner answer: a short read of row 1 adds no header and writes nothing; a Sheets failure is reported, not thrown", async () => {
  const short = ["Timestamp", "Lead ID", "Name", "Phone", "Email"];
  const sheet = fakeLeads([["2026-09-13T08:00:00.000Z", LEAD, "Test Priya", PHONE, ""]], short);
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await writePartnerOnCall(openOn(sheet), `91${PHONE}`, "yes"), "no_column");
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(headerWrites(sheet), []);
  assert.deepEqual(dataWrites(sheet), []);
  const error = console.error;
  console.error = () => {};
  try {
    assert.equal(await writePartnerOnCall(async () => { throw new Error("Missing Google Sheets env vars"); }, `91${PHONE}`, "yes"), "error");
  } finally {
    console.error = error;
  }
});
