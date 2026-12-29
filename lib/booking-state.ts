/**
 * lib/booking-state.ts — SERVER-ONLY. Booking state on HER Leads row, written
 * from the Cal.com webhook, and the one WhatsApp confirmation per booking.
 *
 * WHY
 * Make's Cal.com → Sheets scenario used to write Booking Status and Session
 * Date. Make is retired (D3), and /api/cal-webhook acted only on
 * BOOKING_CREATED and wrote nothing, so the only Session Date left came from
 * /api/booking: a second, positionally misaligned row appended from the
 * browser, unauthenticated, which also sent the confirmation to whatever phone
 * the POST body named. Cancels and reschedules reached no code at all.
 *
 * Now /api/cal-webhook is the single owner (intended-flow §6):
 *   BOOKING_CREATED      S = Booked, T/U = her slot; the reminder stamps are
 *                        cleared when the slot changed (a cancel-then-rebook
 *                        on the same row); booking_confirmed_free_v2 (or the
 *                        partner template) goes out ONCE per booking uid.
 *   BOOKING_RESCHEDULED  S = Booked, T/U = the new slot, reminder stamps
 *                        cleared so the new slot is reminded. No Schedule. To
 *                        the women WA_TEMPLATES_V3 covers, booking_rescheduled_v2
 *                        (the new slot and her Meet link) ONCE per new booking
 *                        uid (claim kind "rescheduled"); never the confirmation.
 *   BOOKING_CANCELLED    S = Cancelled, and only when the row still holds the
 *                        slot being cancelled (or no slot). T stays as history.
 *                        Then, to the women WA_TEMPLATES_V3 covers,
 *                        booking_cancelled_v2 (or _v3, lib/whatsapp) ONCE
 *                        per cancelled uid (claim kind "cancelled"), never
 *                        when the cancel is part of a reschedule
 *                        (cancelIsReschedule), the slot has started, her row
 *                        holds another live slot, or Cal.com shows her another
 *                        live booking. No Meta event, ever.
 *
 * COLUMNS. S "Booking Status" and T "Session Date" are found by header name
 * through the #207 placer (lib/leads-header columnPlacer). U, the slot as 24h
 * IST, has no header on the live sheet and is T + 1, resolved positionally
 * exactly as the payment-reminder cron reads it. The four call-reminder stamp
 * columns are found by name and never created. Row 1 is never rewritten, and
 * nothing here writes R (RESERVED_INDEXES).
 *
 * UTM (DATA-02). The booking page hands Cal.com the UTM values she landed
 * with, as metadata. On CREATED and RESCHEDULED they are written to the five
 * UTM columns, found by title (the rightmost, as the quiz writer finds them)
 * and never created: every one on a new booked_direct row, and on her own row
 * only into a cell that is empty. A cancel writes none. No message and no
 * Meta event reads them.
 *
 * EMAIL. The quiz asks for none, so on CREATED and RESCHEDULED the address she
 * gave Cal.com goes into her row's Email cell when that cell is empty: never
 * over one that is there, never the shared placeholder or one of the owner's
 * own addresses (a booking he makes for her), and only a value shaped like an
 * email address. A cancel writes none. Payment matching
 * (findLeadRowNumber, lib/payment-owner) reads the same column.
 *
 * FORMATS. T is "dd Mon yyyy h:mm AM/PM" in IST, built from numeric parts and
 * a fixed English month table (Intl's en-IN/en-GB give "Sept" and lower-case
 * "pm" in Node, which the admin dashboard's parser rejects). U is "HH:mm".
 * Both are written RAW so Sheets keeps them as text: USER_ENTERED turns a
 * date into a serial that FORMATTED_VALUE readers mis-parse.
 *
 * PRIVACY. Logs carry the Cal booking uid, the row number and the last four
 * digits of a phone at most. The D1 claim stores the booking uid only.
 *
 * Everything that talks to Google, D1 or WhatsApp is injected (runBookingState
 * deps), so the whole path is unit-tested against an in-memory sheet in
 * lib/booking-state.test.ts. The production binding is
 * lib/booking-state-sheet.ts applyBookingState().
 */
import {
  MATCH_COLUMNS,
  PIN,
  RESERVED_INDEXES,
  SHEET_NAME,
  colLetter,
  ensureGridColumns,
  findLeadRowNumber,
  type SheetsClient,
} from "./lead-sheet.ts";
import { columnPlacer, readHeaderRow } from "./leads-header.ts";
import { headerIndex } from "./leads-columns.ts";
import { CAL_UTM_MAX_LENGTH } from "./cal-metadata.ts";
import { CAL_SAME_SLOT_TOLERANCE_MS, phoneKey, sessionInstant } from "./reminder-plan.ts";
import { PARTNER_ON_CALL_HEADER } from "./decode-commitment.ts";
import { PLACEHOLDER_EMAIL } from "./server-tracking.ts";
import { looksLikeEmail } from "./thyrowell-invite-words.ts";
import { isOwnerTest } from "./owner-filter.ts";
import {
  DECODE_PAGE_URL,
  formatBookingWhen,
  partnerTemplateEnabled,
  v3SessionWhen,
  waTemplatesV3For,
  waTemplatesV3Mode,
} from "./whatsapp.ts";
import { newTimeLink } from "./waiting-nudge.ts";
import { meetUrlOf, pickBooking, type RawCalBooking, type UpcomingBooking } from "./precall-story.ts";
import { recordMessage, type MappedMessage } from "./wa-flow-state.ts";
import { DECIDES_SHARED_KIND, rowDecidesShared } from "./partner-ask.ts";
import type { D1Database } from "./ledger.ts";

// ── Names and formats ───────────────────────────────────────────────────────

export type BookingTrigger = "BOOKING_CREATED" | "BOOKING_RESCHEDULED" | "BOOKING_CANCELLED";

export const BOOKING_TRIGGERS: readonly BookingTrigger[] = ["BOOKING_CREATED", "BOOKING_RESCHEDULED", "BOOKING_CANCELLED"];

export function isBookingTrigger(t: unknown): t is BookingTrigger {
  return typeof t === "string" && (BOOKING_TRIGGERS as readonly string[]).includes(t);
}

export const BOOKING_STATUS_HEADER = "Booking Status";
export const SESSION_DATE_HEADER = "Session Date";
export const BOOKED = "Booked";
export const CANCELLED = "Cancelled";
/** Status (Q) of a row this webhook had to create: she booked without a quiz row. */
export const BOOKED_DIRECT = "booked_direct";

/** The payment-reminder cron's call-reminder stamps. Found by name, never created
 *  here; a test holds these to the cron's own titles. */
export const CALL_REMINDER_STAMP_TITLES = [
  "Call Reminder 24h Sent",
  "Call Reminder 24h At",
  "Call Reminder 1h Sent",
  "Call Reminder 1h At",
] as const;

const IST_OFFSET_MS = (5 * 60 + 30) * 60000;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const pad2 = (n: number) => String(n).padStart(2, "0");

/** IST wall-clock parts of an instant. */
function istParts(ms: number) {
  const d = new Date(ms + IST_OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth(),
    d: d.getUTCDate(),
    wd: d.getUTCDay(),
    h: d.getUTCHours(),
    min: d.getUTCMinutes(),
  };
}

function instantOf(startTime: unknown): number | null {
  if (typeof startTime !== "string" || !startTime.trim()) return null;
  const ms = Date.parse(startTime);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The two sheet cells for a slot: T "15 Sep 2026 9:00 PM" and U "21:00", both
 * IST. Null when the start time is missing or unreadable.
 */
export function istSlotCells(startTime: unknown): { date: string; time: string } | null {
  const ms = instantOf(startTime);
  if (ms === null) return null;
  const p = istParts(ms);
  const h12 = p.h % 12 || 12;
  const mer = p.h < 12 ? "AM" : "PM";
  return {
    date: `${pad2(p.d)} ${MON[p.m]} ${p.y} ${h12}:${pad2(p.min)} ${mer}`,
    time: `${pad2(p.h)}:${pad2(p.min)}`,
  };
}

/**
 * {{1}} of the partner confirmation: "Tuesday, 15 September 2026 at 09:00 pm",
 * the same text /api/booking built from the browser's en-IN strings.
 */
export function confirmationWhen(startTime: unknown): string {
  const ms = instantOf(startTime);
  if (ms === null) return "";
  const p = istParts(ms);
  const h12 = p.h % 12 || 12;
  const mer = p.h < 12 ? "am" : "pm";
  return formatBookingWhen(
    `${WEEKDAY[p.wd]}, ${p.d} ${MONTH[p.m]} ${p.y}`,
    `${pad2(h12)}:${pad2(p.min)} ${mer}`,
  );
}

// ── The booking, as the webhook describes it ────────────────────────────────

export type CalBookingPayload = {
  uid?: string;
  /** The slug of the Cal.com event that was booked: "60min". */
  type?: string;
  startTime?: string;
  organizer?: { email?: string };
  attendees?: Array<{ name?: string; email?: string; phoneNumber?: string }>;
  responses?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  /** Where Cal.com puts the Google Meet link (read by precall-story meetUrlOf). */
  location?: string;
  videoCallData?: { url?: string } | null;
  // BOOKING_CANCELLED only (read by cancelIsReschedule). Cal.com's own
  // handleCancelBooking sends requestReschedule: false; its "Request
  // reschedule" handler sends requestReschedule: true and a reason starting
  // "Please reschedule". The other three are never on a plain cancel.
  requestReschedule?: boolean;
  cancellationReason?: string | null;
  rescheduled?: boolean;
  /** On BOOKING_RESCHEDULED: the booking she had before. */
  rescheduleUid?: string;
  rescheduledToUid?: string;
  /** BOOKING_CANCELLED: the email of whoever cancelled. */
  cancelledBy?: string | null;
};

/**
 * PURE. Why a BOOKING_CANCELLED is really part of a reschedule, or null when
 * it is a plain cancel. A plain attendee reschedule sends BOOKING_RESCHEDULED
 * only (Cal.com RegularBookingService picks one trigger); the cancel that does
 * belong to a reschedule is the organizer's "Request reschedule", which cancels
 * the booking with requestReschedule: true and asks her to pick a new time.
 *
 * fromReschedule / rescheduledFromUid are deliberately NOT markers: they say
 * this booking was itself moved here earlier, so cancelling it is a real
 * cancel. Her own reason text is not read beyond Cal.com's fixed prefix.
 */
export function cancelIsReschedule(payload: CalBookingPayload | undefined): string | null {
  const p = payload ?? {};
  if (p.requestReschedule === true) return "requestReschedule";
  if (p.rescheduled === true) return "rescheduled";
  if (typeof p.rescheduleUid === "string" && p.rescheduleUid.trim()) return "rescheduleUid";
  if (typeof p.rescheduledToUid === "string" && p.rescheduledToUid.trim()) return "rescheduledToUid";
  if (typeof p.cancellationReason === "string" && /^\s*please reschedule\b/i.test(p.cancellationReason)) return "cancellationReason";
  return null;
}

/**
 * PURE. Does Cal.com show her another live, upcoming free call, other than the
 * one being cancelled? The same filter the pre-call story uses (pickBooking:
 * her phone, a live status, the free-call event), any start still ahead.
 */
export function hasOtherLiveBooking(
  bookings: readonly UpcomingBooking[],
  phones: readonly string[],
  cancelledUid: string,
  now: number,
): boolean {
  const others = bookings.filter((b) => b.uid !== cancelledUid);
  return phones.some((phone) => "booking" in pickBooking(others, phone, now, 0));
}

/** Her Google Meet link from the webhook itself, or "". Meet links only. */
export function payloadMeetUrl(payload: CalBookingPayload | undefined): string {
  if (!payload) return "";
  const meta = payload.metadata ?? {};
  const fromMeta = typeof meta.videoCallUrl === "string" ? meta.videoCallUrl : undefined;
  return (
    meetUrlOf({ location: payload.location, metadata: { videoCallUrl: fromMeta } } as RawCalBooking) ||
    meetUrlOf({ location: payload.videoCallData?.url } as RawCalBooking)
  );
}

/** A booking-field value, which Cal.com sends either bare or as {value}. */
export function fieldText(v: unknown): string {
  if (typeof v === "string") return v.trim();
  if (v && typeof v === "object" && "value" in (v as Record<string, unknown>)) {
    const inner = (v as { value?: unknown }).value;
    return typeof inner === "string" ? inner.trim() : "";
  }
  return "";
}

/**
 * The ad link she landed with, carried by the booking page as Cal.com metadata
 * (DATA-02): the metadata key, and the Leads column each one is written to.
 * The titles are the quiz writer's own (lib/lead-sheet LEAD_COLUMNS; a test
 * holds the two together). Columns are found by title and never created here.
 */
export const BOOKING_UTM_COLUMNS = [
  { key: "utm_source", title: "UTM Source" },
  { key: "utm_medium", title: "UTM Medium" },
  { key: "utm_campaign", title: "UTM Campaign" },
  { key: "utm_content", title: "UTM Content" },
  { key: "utm_term", title: "UTM Term" },
] as const;

export type BookingUtmKey = (typeof BOOKING_UTM_COLUMNS)[number]["key"];

/** The longest UTM value kept, on the booking page and again here. */
export const BOOKING_UTM_MAX_LENGTH = CAL_UTM_MAX_LENGTH;

export type Booker = {
  uid: string;
  leadId: string;
  name: string;
  email: string;
  /** As she typed it into Cal.com. */
  phone: string;
  /** Last ten digits, or "" when there are fewer. */
  phone10: string;
  startTime: string;
  startMs: number | null;
  /** The UTM values in the booking's metadata; a key is absent when it carried none. Optional so fixtures stay small. */
  utm?: Partial<Record<BookingUtmKey, string>>;
};

const last10 = (v: string) => String(v ?? "").replace(/\.0$/, "").replace(/\D/g, "").slice(-10);

/** Who booked, read the way /api/cal-webhook reads her for Schedule. */
export function bookerFrom(payload: CalBookingPayload | undefined): Booker {
  const p = payload ?? {};
  const attendee = p.attendees?.[0] ?? {};
  const r = p.responses ?? {};
  const phone =
    String(attendee.phoneNumber ?? "").trim() ||
    fieldText(r.phone) ||
    fieldText(r.attendeePhoneNumber) ||
    fieldText(r.smsReminderNumber);
  const digits = last10(phone);
  const meta = p.metadata ?? {};
  const utm: Partial<Record<BookingUtmKey, string>> = {};
  for (const { key } of BOOKING_UTM_COLUMNS) {
    const v = typeof meta[key] === "string" ? (meta[key] as string).trim().slice(0, BOOKING_UTM_MAX_LENGTH) : "";
    if (v) utm[key] = v;
  }
  return {
    uid: String(p.uid ?? "").trim(),
    leadId: typeof meta.leadId === "string" ? meta.leadId.trim() : "",
    name: String(attendee.name ?? "").trim() || fieldText(r.name),
    email: String(attendee.email ?? "").trim() || fieldText(r.email),
    phone,
    phone10: digits.length === 10 ? digits : "",
    startTime: String(p.startTime ?? ""),
    startMs: instantOf(p.startTime),
    utm,
  };
}

// ── Columns ─────────────────────────────────────────────────────────────────

export type BookingStateColumns = {
  bookingStatus: number;
  sessionDate: number;
  /** T + 1, or -1 when that column carries a header of its own (never clobbered). */
  sessionTime: number;
  /** The call-reminder stamp columns that exist. */
  stamps: number[];
  /** "Partner On Call", or -1 when the partner path is off or the column is absent. */
  partner: number;
  /** Width of row 1, for a full-width appended row. */
  width: number;
  /** The five UTM columns by title, -1 for one row 1 does not have. Absent: no UTM cell is written. */
  utm?: Record<BookingUtmKey, number>;
};

function findCol(header: string[], title: string): number {
  const want = title.trim().toLowerCase();
  return header.findIndex((h) => String(h ?? "").trim().toLowerCase() === want);
}

/** PURE. The columns other than S and T, given where those two landed. */
export function bookingStateColumns(opts: {
  header: string[];
  bookingStatus: number;
  sessionDate: number;
  readPartner: boolean;
}): BookingStateColumns {
  const { header, bookingStatus, sessionDate, readPartner } = opts;
  const right = sessionDate + 1;
  const sessionTime = String(header[right] ?? "").trim() === "" ? right : -1;
  return {
    bookingStatus,
    sessionDate,
    sessionTime,
    stamps: CALL_REMINDER_STAMP_TITLES.map((t) => findCol(header, t)).filter((i) => i >= 0),
    partner: readPartner ? findCol(header, PARTNER_ON_CALL_HEADER) : -1,
    width: header.length,
    // The rightmost column with the title, the one the quiz writer fills.
    utm: Object.fromEntries(BOOKING_UTM_COLUMNS.map((c) => [c.key, headerIndex(header, c.title)])) as Record<BookingUtmKey, number>,
  };
}

/**
 * PURE. The UTM cells one booking may write: a value the booking carries, into
 * a column row 1 has, and only where her row holds nothing. `row` is her
 * matched row, or [] for a new one. What she first arrived with is never
 * overwritten.
 */
function utmCells(booker: Booker, cols: BookingStateColumns, row: string[]): Cell[] {
  const out: Cell[] = [];
  for (const { key } of BOOKING_UTM_COLUMNS) {
    const index = cols.utm?.[key] ?? -1;
    const value = booker.utm?.[key] ?? "";
    if (index < 0 || !value || String(row[index] ?? "").trim() !== "") continue;
    out.push({ index, value });
  }
  return out;
}

/**
 * PURE. The Email cell one booking may write on her matched row: the address
 * she gave Cal.com, only where the cell is empty. A row that holds another
 * phone than the booking's is left alone: the booking may be someone else's.
 */
function emailCell(booker: Booker, row: string[]): Cell[] {
  const index = MATCH_COLUMNS.email;
  const value = booker.email.trim();
  if (String(row[index] ?? "").trim() !== "") return [];
  const herPhone = phoneKey(row[MATCH_COLUMNS.phone]);
  if (herPhone && herPhone !== phoneKey(booker.phone)) return [];
  // The owner's own addresses include the shared placeholder, which is on his domain.
  if (!looksLikeEmail(value) || isOwnerTest({ email: value })) return [];
  return [{ index, value }];
}

// ── The plan ────────────────────────────────────────────────────────────────

export type Cell = { index: number; value: string };

export type BookingStatePlan =
  | { action: "update"; rowNumber: number; cells: Cell[]; stampsCleared: boolean }
  | { action: "append"; row: string[] }
  | { action: "none"; reason: string };

/** Same slot, to the tolerance the cron's Cal.com gate uses. */
function sameSlot(a: number | null, b: number | null): boolean {
  return a !== null && b !== null && Math.abs(a - b) <= CAL_SAME_SLOT_TOLERANCE_MS;
}

/**
 * PURE. What to write for one webhook delivery.
 *
 * `row` is her matched row as read (index 0 = column A); `rowNumber` is
 * 1-based and absent when no row matched.
 */
export function planBookingState(opts: {
  trigger: BookingTrigger;
  booker: Booker;
  cols: BookingStateColumns;
  rowNumber?: number;
  row?: string[];
  nowIso: string;
}): BookingStatePlan {
  const { trigger, booker, cols, rowNumber, nowIso } = opts;
  const row = opts.row ?? [];
  const at = (i: number) => (i >= 0 ? String(row[i] ?? "").trim() : "");
  const held = sessionInstant(at(cols.sessionDate), at(cols.sessionTime));

  if (trigger === "BOOKING_CANCELLED") {
    if (!rowNumber) return { action: "none", reason: "no_row" };
    // planCallReminders tests /cancel/ before it asks Cal.com, so a cancel for
    // an OLD booking that lands after a newer CREATED/RESCHEDULED on this row
    // would silently drop the reminders for a call that is still on. Only the
    // slot being cancelled, or an empty one, may be marked Cancelled.
    if (at(cols.sessionDate) && !sameSlot(held, booker.startMs)) {
      return { action: "none", reason: "row_holds_another_slot" };
    }
    return { action: "update", rowNumber, cells: guard([{ index: cols.bookingStatus, value: CANCELLED }]), stampsCleared: false };
  }

  const slot = istSlotCells(booker.startTime);
  if (!slot || booker.startMs === null) return { action: "none", reason: "no_start_time" };

  const slotCells: Cell[] = [
    { index: cols.bookingStatus, value: BOOKED },
    { index: cols.sessionDate, value: slot.date },
    ...(cols.sessionTime >= 0 ? [{ index: cols.sessionTime, value: slot.time }] : []),
  ];

  if (rowNumber) {
    // The stamps belong to the slot they were sent for. A new slot on this row
    // (a reschedule, or a cancel-then-rebook) must be reminded afresh; the
    // same slot delivered twice keeps them, so a Cal.com retry can never
    // re-send a reminder that already went.
    const clear = !sameSlot(held, booker.startMs);
    const stampCells = clear ? cols.stamps.filter((i) => at(i) !== "").map((index) => ({ index, value: "" })) : [];
    return {
      action: "update",
      rowNumber,
      // Her row's own Email and UTM cells stay as they are; only empty ones
      // are filled. A matched row that came back with no cells at all cannot
      // show which are empty, so nothing is filled.
      cells: guard([
        ...slotCells,
        ...stampCells,
        ...(row.length > 0 ? [...emailCell(booker, row), ...utmCells(booker, cols, row)] : []),
      ]),
      stampsCleared: clear && stampCells.length > 0,
    };
  }

  // No row: she booked without one (a direct Cal.com link, another device, a
  // quiz row that never landed). One full-width row, so she has a row, a
  // confirmation target and a reminder; marked so it is visible, not lost.
  const cells: Cell[] = guard([
    { index: PIN.timestamp, value: nowIso },
    { index: MATCH_COLUMNS.leadId, value: booker.leadId || `cal_${booker.uid}` },
    { index: PIN.name, value: booker.name },
    { index: MATCH_COLUMNS.phone, value: booker.phone },
    { index: MATCH_COLUMNS.email, value: booker.email },
    { index: PIN.status, value: BOOKED_DIRECT },
    ...slotCells,
    // The ad link she booked from, so a booking with no quiz row still names its ad.
    ...utmCells(booker, cols, []),
  ]);
  const width = Math.max(cols.width, ...cells.map((c) => c.index + 1));
  const out = new Array<string>(width).fill("");
  for (const c of cells) out[c.index] = c.value;
  return { action: "append", row: out };
}

/** Nothing here may land on a reserved column or a negative index. */
function guard(cells: Cell[]): Cell[] {
  return cells.filter((c) => c.index >= 0 && !RESERVED_INDEXES.has(c.index));
}

// ── One confirmation per booking: the D1 claim ──────────────────────────────

/** Same schema as migrations/0008_booking_claims.sql (a test holds the two together). */
export const BOOKING_CLAIMS_DDL = [
  `CREATE TABLE IF NOT EXISTS booking_claims (
    uid   TEXT NOT NULL,
    kind  TEXT NOT NULL,
    at    INTEGER NOT NULL,
    PRIMARY KEY (uid, kind)
  )`,
];

/**
 * claimed    this call won the claim: send.
 * duplicate  an earlier delivery of the same booking already claimed it: do not send.
 * unclaimed  no ledger (Vercel copy, next dev, node --test) or it failed to
 *            answer: send, guarded only by the route's in-memory uid set, which
 *            is exactly how every confirmation went before the ledger.
 */
export type ClaimResult = "claimed" | "duplicate" | "unclaimed";

const CLAIM_TIMEOUT_MS = 2000;
const readyDbs = new WeakSet<D1Database>();

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Never throws. */
/** "confirm" for BOOKING_CREATED, "rescheduled" for the message after a
 *  reschedule, "cancelled" for the message after a cancel. DECIDES_SHARED_KIND
 *  is not a message: it notes that this booking's lead decides with someone
 *  (lib/partner-ask). */
export type ClaimKind = "confirm" | "rescheduled" | "cancelled" | typeof DECIDES_SHARED_KIND;

export async function claimBooking(db: D1Database | null, uid: string, kind: ClaimKind, at: number): Promise<ClaimResult> {
  if (!db || !uid) return "unclaimed";
  try {
    if (!readyDbs.has(db)) {
      await within(CLAIM_TIMEOUT_MS, db.batch(BOOKING_CLAIMS_DDL.map((sql) => db.prepare(sql))));
      readyDbs.add(db);
    }
    const r = await within(
      CLAIM_TIMEOUT_MS,
      db.prepare(`INSERT OR IGNORE INTO booking_claims (uid, kind, at) VALUES (?1, ?2, ?3)`).bind(uid, kind, at).run(),
    );
    const changes = r?.meta?.changes;
    if (changes === 1) return "claimed";
    if (changes === 0) return "duplicate";
    return "unclaimed";
  } catch (err) {
    console.error("[booking-state] claim failed (sending unclaimed):", err instanceof Error ? err.message : String(err));
    return "unclaimed";
  }
}

// ── IO ──────────────────────────────────────────────────────────────────────

type SendResult = { sent: boolean; template: string; reason: string; skipped?: string; error?: string; messageId?: string };

export type BookingStateDeps = {
  sheets: () => Promise<{ sheets: SheetsClient; sheetId: string }>;
  db: () => Promise<D1Database | null>;
  send: (phone: string, fullName: string, opts: { partnerOnCall?: string | null; sessionWhen?: string | null }) => Promise<SendResult>;
  now?: () => number;
  /** Omit to read WHATSAPP_PARTNER_TEMPLATE. */
  partnerEnabled?: () => boolean;
  /** The message after a reschedule (lib/whatsapp sendBookingRescheduled). Omitted: none is sent. */
  sendRescheduled?: (phone: string, fullName: string, opts: { sessionWhen: string; meetUrl: string }) => Promise<SendResult>;
  /** Her Meet link from Cal.com's API, when the webhook carried none. "" when unknown. */
  readMeetUrl?: (phone: string, startMs: number) => Promise<string>;
  /** Omit to read WA_TEMPLATES_V3: does the switch cover her? */
  rescheduleFor?: (who: { name: string; email: string; phone: string }) => boolean;
  /** Omit to write lib/wa-flow-state's message map through deps.db(). */
  recordMessage?: (m: MappedMessage) => Promise<boolean>;
  /**
   * The message after a cancel (lib/whatsapp sendBookingCancelled). `bookLink`
   * is her own booking page, or /decode when no lead id of hers is known; the
   * free-form text carries it, the template does not. `leadId` ("" when not
   * known) and `pageApproved` choose the template. Omitted: none is sent.
   */
  sendCancelled?: (
    phone: string,
    fullName: string,
    opts: { sessionWhen: string; bookLink: string; leadId: string; pageApproved: boolean },
  ) => Promise<SendResult>;
  /**
   * The flag cancel_page_template_approved, read once per cancel and only when
   * a message is about to go. Omitted, or a read that fails or is slow: off.
   */
  cancelPageApproved?: () => Promise<boolean>;
  /** Omit to read WA_TEMPLATES_V3: does the switch cover her for the cancel message? */
  cancelFor?: (who: { name: string; email: string; phone: string }) => boolean;
  /**
   * Does Cal.com show any of these numbers another live upcoming booking than
   * `cancelledUid`? true skips the cancel message; false sends; null (or a
   * throw) means Cal.com could not be read, and the message goes (fail open).
   * Omitted: not asked.
   */
  hasLiveBooking?: (phones: string[], cancelledUid: string) => Promise<boolean | null>;
  /**
   * Tell the owner on his own number (lib/owner-alert): "moved" after a
   * RESCHEDULED, "cancelled" after a plain CANCELLED whose slot is still
   * ahead. Runs after her message, never instead of it. Omitted: no alert.
   */
  ownerAlert?: (reason: "cancelled" | "moved", booker: Booker) => Promise<unknown>;
};

/**
 * PURE. Which owner alert one delivery earns, or null. A cancel that is part
 * of a reschedule request, or whose slot has already started, earns none.
 */
export function ownerAlertReasonFor(
  trigger: BookingTrigger,
  payload: CalBookingPayload | undefined,
  now: number,
): "cancelled" | "moved" | null {
  if (trigger === "BOOKING_RESCHEDULED") return "moved";
  if (trigger !== "BOOKING_CANCELLED") return null;
  if (cancelIsReschedule(payload)) return null;
  const startMs = instantOf(payload?.startTime);
  return startMs !== null && startMs <= now ? null : "cancelled";
}

/** Never throws: an alert problem must not change what the webhook answers or writes. */
async function alertOwner(
  trigger: BookingTrigger,
  payload: CalBookingPayload | undefined,
  booker: Booker,
  deps: BookingStateDeps,
  now: number,
): Promise<void> {
  if (!deps.ownerAlert || !booker.uid) return;
  const reason = ownerAlertReasonFor(trigger, payload, now);
  if (!reason) return;
  try {
    await deps.ownerAlert(reason, booker);
  } catch (err) {
    console.error(`[booking-state] owner alert uid=${booker.uid} threw (swallowed):`, err instanceof Error ? err.message : String(err));
  }
}

type MessageOutcome = { claim: ClaimResult | "no_phone"; sent: { phone4: string; template: string; sent: boolean }[] };

/** Why no cancel message was attempted. */
export type CancelSkip =
  | "not_wired"
  | "reschedule"
  | "switch_off"
  | "no_start_time"
  | "slot_passed"
  | "row_holds_live_slot"
  | "no_phone"
  | "live_booking";

export type BookingStateOutcome = {
  sheet: string;
  rowNumber?: number;
  confirmation?: MessageOutcome;
  /** RESCHEDULED only. */
  rescheduled?: MessageOutcome | { claim: "switch_off" | "no_start_time" | "not_wired"; sent: [] };
  /** CANCELLED only. `marker` names the reschedule marker when claim is "reschedule". */
  cancelled?: MessageOutcome | { claim: CancelSkip; sent: []; marker?: string };
};

/** Sheet write, then the trigger's one message: the confirmation (CREATED),
 *  the reschedule message (RESCHEDULED) or the cancel message (CANCELLED). Never throws. */
export async function runBookingState(
  trigger: BookingTrigger,
  payload: CalBookingPayload | undefined,
  deps: BookingStateDeps,
): Promise<BookingStateOutcome> {
  const now = (deps.now ?? Date.now)();
  const booker = bookerFrom(payload);
  const partnerOn = (deps.partnerEnabled ?? (() => partnerTemplateEnabled()))();
  const outcome: BookingStateOutcome = { sheet: "not_run" };

  // What the confirmation needs from her row, when one is found.
  let rowPhone10 = "";
  let partnerOnCall = "";
  // CANCELLED: the Lead ID cell of her row, for the link to book again.
  let rowLeadId = "";
  // CANCELLED: her row already holds a DIFFERENT slot that is Booked and still
  // ahead (she moved or rebooked; this cancel is an older booking's).
  let rowHoldsLiveSlot = false;
  // Her row says someone decides with her and has not said they will join
  // (lib/partner-ask). Read from the row already in hand: no extra Sheets call.
  let decidesWithSomeone = false;

  try {
    const { sheets, sheetId } = await deps.sheets();
    const header = await readHeaderRow(sheets, sheetId, SHEET_NAME);
    const place = columnPlacer({ sheets, spreadsheetId: sheetId, sheetName: SHEET_NAME, header });
    const statusCol = await place(BOOKING_STATUS_HEADER);
    const dateCol = await place(SESSION_DATE_HEADER);
    if (statusCol < 0 || dateCol < 0) throw new Error("Booking Status / Session Date header could not be placed");
    const cols = bookingStateColumns({ header, bookingStatus: statusCol, sessionDate: dateCol, readPartner: partnerOn });

    const order = [MATCH_COLUMNS.leadId, MATCH_COLUMNS.phone, MATCH_COLUMNS.email];
    const res = await sheets.spreadsheets.values.batchGet({
      spreadsheetId: sheetId,
      ranges: order.map((c) => `${SHEET_NAME}!${colLetter(c)}:${colLetter(c)}`),
      majorDimension: "COLUMNS",
    });
    const columns = (res.data.valueRanges ?? []).map((r) => ((r.values?.[0] as unknown[]) ?? []).map((v) => String(v ?? "")));
    const rowNumber = findLeadRowNumber({
      leadIds: columns[0] ?? [],
      phones: columns[1] ?? [],
      emails: columns[2] ?? [],
      leadId: booker.leadId,
      phone: booker.phone,
      email: booker.email,
      placeholderEmail: PLACEHOLDER_EMAIL,
    });

    let row: string[] = [];
    if (rowNumber) {
      const got = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `${SHEET_NAME}!${rowNumber}:${rowNumber}` });
      row = ((got.data.values?.[0] as unknown[]) ?? []).map((v) => String(v ?? ""));
      rowPhone10 = last10(row[MATCH_COLUMNS.phone] ?? "");
      if (rowPhone10.length !== 10) rowPhone10 = "";
      rowLeadId = String(row[MATCH_COLUMNS.leadId] ?? "").trim();
      partnerOnCall = cols.partner >= 0 ? String(row[cols.partner] ?? "").trim() : "";
      decidesWithSomeone = rowDecidesShared(header, row);
      if (trigger === "BOOKING_CANCELLED") {
        const cell = (i: number) => (i >= 0 ? String(row[i] ?? "").trim() : "");
        const held = sessionInstant(cell(cols.sessionDate), cell(cols.sessionTime));
        rowHoldsLiveSlot =
          cell(cols.bookingStatus).toLowerCase() === BOOKED.toLowerCase() &&
          held !== null &&
          held > now &&
          !sameSlot(held, booker.startMs);
      }
    }

    const plan = planBookingState({ trigger, booker, cols, rowNumber, row, nowIso: new Date(now).toISOString() });
    outcome.rowNumber = rowNumber;

    if (plan.action === "update" && plan.cells.length > 0) {
      const maxIndex = Math.max(...plan.cells.map((c) => c.index));
      if (maxIndex >= header.length) await ensureGridColumns(sheets, sheetId, SHEET_NAME, maxIndex);
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: sheetId,
        requestBody: {
          valueInputOption: "RAW",
          data: plan.cells.map((c) => ({ range: `${SHEET_NAME}!${colLetter(c.index)}${plan.rowNumber}`, values: [[c.value]] })),
        },
      });
      outcome.sheet = plan.stampsCleared ? "updated_stamps_cleared" : "updated";
    } else if (plan.action === "append") {
      if (plan.row.length > header.length) await ensureGridColumns(sheets, sheetId, SHEET_NAME, plan.row.length - 1);
      await sheets.spreadsheets.values.append({
        spreadsheetId: sheetId,
        range: `${SHEET_NAME}!A1`,
        valueInputOption: "RAW",
        insertDataOption: "INSERT_ROWS",
        requestBody: { values: [plan.row] },
      });
      outcome.sheet = "appended_booked_direct";
    } else {
      outcome.sheet = plan.action === "none" ? plan.reason : "nothing_to_write";
    }
    console.log(`[booking-state] ${trigger} uid=${booker.uid || "none"} row=${rowNumber ?? "none"} sheet=${outcome.sheet}`);
  } catch (err) {
    outcome.sheet = "error";
    console.error(`[booking-state] ${trigger} uid=${booker.uid || "none"} sheet write failed:`, err instanceof Error ? err.message : String(err));
  }

  // A booking that is on (new, or moved to a new uid) for a lead who decides
  // with someone: one marker row, so the reply to her first Confirm can ask
  // about them without reading the sheet (lib/confirm-reply). It sends nothing.
  if (decidesWithSomeone && booker.uid && trigger !== "BOOKING_CANCELLED") {
    await claimBooking(await deps.db().catch(() => null), booker.uid, DECIDES_SHARED_KIND, now);
  }

  if (trigger === "BOOKING_RESCHEDULED") {
    await sendRescheduledOnce(payload, booker, rowPhone10, deps, now, outcome);
    await alertOwner(trigger, payload, booker, deps, now);
    return outcome;
  }
  if (trigger === "BOOKING_CANCELLED") {
    await sendCancelledOnce(payload, booker, rowPhone10, rowHoldsLiveSlot, rowLeadId || booker.leadId, deps, now, outcome);
    await alertOwner(trigger, payload, booker, deps, now);
    return outcome;
  }
  if (trigger !== "BOOKING_CREATED") return outcome;

  // ── The confirmation: once per booking uid ──
  try {
    const targets = [booker.phone10, rowPhone10].filter((p, i, all) => p && all.indexOf(p) === i);
    if (!targets.length) {
      outcome.confirmation = { claim: "no_phone", sent: [] };
      console.warn(`[booking-state] confirmation skipped uid=${booker.uid || "none"}: no 10-digit phone`);
      return outcome;
    }
    const claim = await claimBooking(await deps.db().catch(() => null), booker.uid, "confirm", now);
    outcome.confirmation = { claim, sent: [] };
    if (claim === "duplicate") {
      console.log(`[booking-state] confirmation already sent for uid=${booker.uid} — not resent`);
      return outcome;
    }
    if (claim === "unclaimed") console.warn(`[booking-state] confirmation unclaimed uid=${booker.uid || "none"} (no ledger) — in-memory guard only`);

    const sessionWhen = confirmationWhen(booker.startTime);
    for (const phone of targets) {
      const r = await deps.send(phone, booker.name, { partnerOnCall, sessionWhen });
      outcome.confirmation.sent.push({ phone4: phone.slice(-4), template: r.template, sent: r.sent });
      if (r.sent && r.messageId) await mapMessage(deps, { messageId: r.messageId, uid: booker.uid, kind: "confirm", startMs: booker.startMs, at: now });
      console.log(
        `[booking-state] ${r.template} → ***${phone.slice(-4)} sent=${r.sent} why=${r.reason}` +
          (r.skipped ? ` skipped=${r.skipped}` : "") +
          (r.error ? ` error=${r.error}` : ""),
      );
    }
    if (targets.length > 1) console.warn(`[booking-state] uid=${booker.uid} booked on a different number than her row holds — confirmed to both`);
  } catch (err) {
    console.error("[booking-state] confirmation threw (swallowed):", err instanceof Error ? err.message : String(err));
  }
  return outcome;
}

/**
 * Remember which booking a sent message was about (lib/wa-flow-state), so a
 * "Confirm my call" tap on it resolves to this booking. Best effort: the
 * message already went, and a tap on an unmapped message still gets a reply.
 */
async function mapMessage(deps: BookingStateDeps, m: MappedMessage): Promise<void> {
  if (!m.uid) return;
  const record = deps.recordMessage ?? (async (msg: MappedMessage) => recordMessage(await deps.db().catch(() => null), msg));
  await record(m).catch(() => false);
}

/**
 * The message after a reschedule: once per NEW booking uid, to the women
 * WA_TEMPLATES_V3 covers, on her booking number and her row's number when
 * they differ (as the confirmation). Runs after the sheet write, so a
 * WhatsApp problem never costs her the new slot or its reminders. Never throws.
 */
async function sendRescheduledOnce(
  payload: CalBookingPayload | undefined,
  booker: Booker,
  rowPhone10: string,
  deps: BookingStateDeps,
  now: number,
  outcome: BookingStateOutcome,
): Promise<void> {
  const uid = booker.uid || "none";
  try {
    if (!deps.sendRescheduled) {
      outcome.rescheduled = { claim: "not_wired", sent: [] };
      return;
    }
    const covered = (deps.rescheduleFor ?? ((who) => waTemplatesV3For(waTemplatesV3Mode(), who)))({
      name: booker.name,
      email: booker.email,
      phone: booker.phone,
    });
    if (!covered) {
      outcome.rescheduled = { claim: "switch_off", sent: [] };
      console.log(`[booking-state] rescheduled message uid=${uid}: not covered by WA_TEMPLATES_V3`);
      return;
    }
    const sessionWhen = v3SessionWhen(confirmationWhen(booker.startTime));
    if (!sessionWhen || booker.startMs === null) {
      outcome.rescheduled = { claim: "no_start_time", sent: [] };
      console.warn(`[booking-state] rescheduled message uid=${uid}: no readable start time`);
      return;
    }
    const targets = [booker.phone10, rowPhone10].filter((p, i, all) => p && all.indexOf(p) === i);
    if (!targets.length) {
      outcome.rescheduled = { claim: "no_phone", sent: [] };
      console.warn(`[booking-state] rescheduled message uid=${uid}: no 10-digit phone`);
      return;
    }
    const claim = await claimBooking(await deps.db().catch(() => null), booker.uid, "rescheduled", now);
    const result: MessageOutcome = { claim, sent: [] };
    outcome.rescheduled = result;
    if (claim === "duplicate") {
      console.log(`[booking-state] rescheduled message already sent for uid=${uid} — not resent`);
      return;
    }

    let meetUrl = payloadMeetUrl(payload);
    if (!meetUrl && deps.readMeetUrl) meetUrl = await deps.readMeetUrl(targets[0], booker.startMs).catch(() => "");
    for (const phone of targets) {
      const r = await deps.sendRescheduled(phone, booker.name, { sessionWhen, meetUrl });
      result.sent.push({ phone4: phone.slice(-4), template: r.template, sent: r.sent });
      if (r.sent && r.messageId) await mapMessage(deps, { messageId: r.messageId, uid: booker.uid, kind: "rescheduled", startMs: booker.startMs, at: now });
      console.log(
        `[booking-state] ${r.template} → ***${phone.slice(-4)} sent=${r.sent} why=${r.reason} meet=${meetUrl ? "yes" : "no"}` +
          (r.skipped ? ` skipped=${r.skipped}` : "") +
          (r.error ? ` error=${r.error}` : ""),
      );
    }
  } catch (err) {
    console.error(`[booking-state] rescheduled message uid=${uid} threw (swallowed):`, err instanceof Error ? err.message : String(err));
  }
}

/**
 * The message after a cancel: once per CANCELLED booking uid, to the women
 * WA_TEMPLATES_V3 covers, on her booking number and her row's number when
 * they differ (as the confirmation). Runs after the sheet write, so a WhatsApp
 * problem never costs her the Cancelled status. Never throws, and never sends
 * anything to Meta's Conversions API: a cancel is not a funnel event.
 *
 * Skipped, in this order: not wired; the cancel is part of a reschedule; the
 * switch does not cover her; no readable slot; the slot has started; her row
 * holds another slot that is Booked and ahead; no 10-digit phone; Cal.com
 * shows her another live booking (unreadable Cal.com sends); already sent.
 *
 * Its message id is NOT mapped (lib/wa-flow-state MessageKind has no
 * "cancelled"): the template has no quick reply, so a tap never needs it.
 */
async function sendCancelledOnce(
  payload: CalBookingPayload | undefined,
  booker: Booker,
  rowPhone10: string,
  rowHoldsLiveSlot: boolean,
  leadId: string,
  deps: BookingStateDeps,
  now: number,
  outcome: BookingStateOutcome,
): Promise<void> {
  const uid = booker.uid || "none";
  const skip = (claim: CancelSkip, note: string, marker?: string) => {
    outcome.cancelled = marker ? { claim, sent: [], marker } : { claim, sent: [] };
    console.log(`[booking-state] cancelled message uid=${uid}: ${note}`);
  };
  try {
    if (!deps.sendCancelled) {
      outcome.cancelled = { claim: "not_wired", sent: [] };
      return;
    }
    const marker = cancelIsReschedule(payload);
    if (marker) return skip("reschedule", `part of a reschedule (${marker}), not sent`, marker);
    const covered = (deps.cancelFor ?? ((who) => waTemplatesV3For(waTemplatesV3Mode(), who)))({
      name: booker.name,
      email: booker.email,
      phone: booker.phone,
    });
    if (!covered) return skip("switch_off", "not covered by WA_TEMPLATES_V3");
    const sessionWhen = v3SessionWhen(confirmationWhen(booker.startTime));
    if (!sessionWhen || booker.startMs === null) return skip("no_start_time", "no readable start time");
    if (booker.startMs <= now) return skip("slot_passed", "the slot has already started, not sent");
    if (rowHoldsLiveSlot) return skip("row_holds_live_slot", "her row holds another live slot, not sent");
    const targets = [booker.phone10, rowPhone10].filter((p, i, all) => p && all.indexOf(p) === i);
    if (!targets.length) return skip("no_phone", "no 10-digit phone");

    if (deps.hasLiveBooking) {
      const live = await deps.hasLiveBooking(targets, booker.uid).catch(() => null);
      if (live === true) return skip("live_booking", "Cal.com shows her another live booking, not sent");
      if (live === null) console.warn(`[booking-state] cancelled message uid=${uid}: Cal.com unreadable, sending anyway`);
    }

    const claim = await claimBooking(await deps.db().catch(() => null), booker.uid, "cancelled", now);
    const result: MessageOutcome = { claim, sent: [] };
    outcome.cancelled = result;
    if (claim === "duplicate") {
      console.log(`[booking-state] cancelled message already sent for uid=${uid} — not resent`);
      return;
    }
    if (claim === "unclaimed") console.warn(`[booking-state] cancelled message unclaimed uid=${uid} (no ledger)`);

    const bookLink = newTimeLink(leadId, DECODE_PAGE_URL);
    const pageApproved = deps.cancelPageApproved
      ? await within(CLAIM_TIMEOUT_MS, deps.cancelPageApproved()).catch(() => false)
      : false;
    for (const phone of targets) {
      const r = await deps.sendCancelled(phone, booker.name, { sessionWhen, bookLink, leadId, pageApproved });
      result.sent.push({ phone4: phone.slice(-4), template: r.template, sent: r.sent });
      console.log(
        `[booking-state] ${r.template} → ***${phone.slice(-4)} sent=${r.sent} why=${r.reason}` +
          (r.skipped ? ` skipped=${r.skipped}` : "") +
          (r.error ? ` error=${r.error}` : ""),
      );
    }
  } catch (err) {
    console.error(`[booking-state] cancelled message uid=${uid} threw (swallowed):`, err instanceof Error ? err.message : String(err));
  }
}
