/**
 * lib/blocker-map.ts — her Blocker Map: a private one-page link sent before
 * her call (lib/jobs/blocker-map), shown at /map/<token> (app/map/[token]).
 *
 * THE PIECES
 *   tokens     32 random bytes, base64url. Only the SHA-256 of a token is
 *              stored, so the table alone opens no map.
 *   D1         table blocker_maps (migrations/0032), one row per booking and
 *              version. Every D1 function takes the database first; the job
 *              and the page pass getLedgerDb(), the tests pass node:sqlite.
 *              Each creates the table the first time, so it works before the
 *              migration is applied.
 *   decideMap  PURE. Which map (if any) is due for one booking now.
 *   the sheet  PURE. Booked rows and her answers, found by header name.
 *   the page   PURE. buildMapView turns her answers and her verified report
 *              values into what the page prints. Every sentence on it comes
 *              from lib/blocker-copy; the blockers are her roots from
 *              lib/root-cause buildFlow. A report value prints only under its
 *              canonical name and a listed unit (pageMarkers), never the
 *              words read off the file.
 *
 * A BOOKING is her phone key and her slot. The Leads sheet carries no Cal.com
 * booking uid, so a reschedule (a new slot) is a new booking with its own map.
 *
 * WHEN THE POLL FIRST SAW A BOOKING is the "quiz" row's created_at: the sheet
 * has no booking time either, and the poll runs every five minutes, so the
 * first sighting is within minutes of the booking.
 *
 * PRIVACY (migrations/0001): no name, phone, email or health value in D1. Her
 * phone is stored as phone_key (lib/journey-store hashKey of "p:" + 10
 * digits). The page reads her answers from the Leads sheet and her values
 * from lib/report-markers at view time; nothing of them is stored here, and
 * nothing of her is in the link.
 */
import type { D1Database } from "./ledger.ts";
import { hashKey } from "./journey-store.ts";
import { PRODUCTION_HOST } from "./tracking-host.ts";
import { CAL_SAME_SLOT_TOLERANCE_MS, phoneKey as phone10Of, sessionInstant } from "./reminder-plan.ts";
import { answerColumns, answersFromRow, type LeadAnswers } from "./lead-score-100.ts";
import { buildFlow, rootOfMarker, statusOf, type Marker, type MarkerStatus } from "./root-cause.ts";
import { libraryEntry, normalizeMarkerName } from "./precall-markers.ts";
import { callWhen } from "./call-snapshot.ts";
import type { VerifiedMarker } from "./report-markers.ts";
import { BLOCKER_COPY, BLOCKER_ORDER, PAGE, SIGN_LABELS, type BlockerId } from "./blocker-copy.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** The free consultation call is 60 minutes. */
export const CALL_LENGTH_MS = 60 * MIN;
/** A link works until this long after the call ends. */
export const MAP_TTL_AFTER_CALL_MS = 30 * DAY;
/** The quiz map waits this long after the booking was first seen, for a report to arrive first. */
export const QUIZ_DELAY_MS = 3 * HOUR;
/** The quiz map goes only while the call is at least this far away. */
export const QUIZ_MIN_LEAD_MS = 3 * HOUR;
/** No map of either kind goes with less than this left before the call. */
export const MIN_LEAD_MS = 1 * HOUR;
/** How many report rows the page prints (out-of-range ones first). */
export const MAX_REPORT_ROWS = 8;
/** Blockers named on the page, and blockers sealed until the call. */
export const NAMED_COUNT = 3;
export const SEALED_COUNT = 2;

export const MAP_BASE_URL = `https://${PRODUCTION_HOST}`;

export type MapVersion = "quiz" | "report";
export type MapChannel = "text" | "template";

// ── Tokens ───────────────────────────────────────────────────────────────────

/** 32 bytes in base64url without padding is always 43 characters. */
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export function isMapToken(s: unknown): s is string {
  return typeof s === "string" && TOKEN_RE.test(s);
}

/** A new unguessable token: 32 random bytes, base64url. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** What D1 stores instead of the token. */
export const tokenHash = (token: string): Promise<string> => hashKey(`map:${token}`);

/** Her phone key, the same as every other table (lib/journey-store hashKey). */
export const phoneKeyOf = (phone10: string): Promise<string> => hashKey(`p:${phone10}`);

export const mapUrl = (token: string): string => `${MAP_BASE_URL}/map/${token}`;

/** The link stops working 30 days after the call ends. */
export const mapExpiry = (slotAt: number): number => slotAt + CALL_LENGTH_MS + MAP_TTL_AFTER_CALL_MS;

// ── D1 ───────────────────────────────────────────────────────────────────────

/** Same schema as migrations/0032_blocker_maps.sql (a test holds the two together). */
export const BLOCKER_MAPS_DDL = `CREATE TABLE IF NOT EXISTS blocker_maps (
  phone_key  TEXT NOT NULL,
  slot_at    INTEGER NOT NULL,
  version    TEXT NOT NULL,
  token_hash TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  claimed_at INTEGER,
  sent_at    INTEGER,
  channel    TEXT,
  opened_at  INTEGER,
  PRIMARY KEY (phone_key, slot_at, version)
)`;

/** Keyed by the binding, so a test's fresh database gets its table too. */
const tableReady = new WeakMap<D1Database, Promise<void>>();

function ensureTable(db: D1Database): Promise<void> {
  let ready = tableReady.get(db);
  if (!ready) {
    ready = db.prepare(BLOCKER_MAPS_DDL).run().then(() => undefined);
    // A failed attempt is not remembered: the next call tries again.
    ready.catch(() => tableReady.delete(db));
    tableReady.set(db, ready);
  }
  return ready;
}

/** One version of one booking's map, as the job reads it. */
export type MapRowState = { createdAt: number; claimedAt: number | null; sentAt: number | null; openedAt: number | null };
export type BookingMaps = { quiz?: MapRowState; report?: MapRowState };

const bookingKey = (phoneKey: string, slotAt: number) => `${phoneKey}:${slotAt}`;
const numOrNull = (v: unknown) => (v == null ? null : Number(v));

/**
 * Note bookings the poll sees for the first time: one "quiz" row each, with
 * no token yet. A row that exists keeps its created_at.
 */
export async function noteBookingsSeen(db: D1Database, seen: { phoneKey: string; slotAt: number }[], now: number): Promise<void> {
  if (!seen.length) return;
  await ensureTable(db);
  const stmts = seen.map((s) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO blocker_maps (phone_key, slot_at, version, created_at, expires_at) VALUES (?1, ?2, 'quiz', ?3, ?4)`,
      )
      .bind(s.phoneKey, s.slotAt, now, mapExpiry(s.slotAt)),
  );
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
}

/** Every map row of these phones, by "phoneKey:slotAt". */
export async function readBookingMaps(db: D1Database, phoneKeys: string[]): Promise<Map<string, BookingMaps>> {
  const out = new Map<string, BookingMaps>();
  const keys = [...new Set(phoneKeys)];
  if (!keys.length) return out;
  await ensureTable(db);
  for (let i = 0; i < keys.length; i += 50) {
    const part = keys.slice(i, i + 50);
    const marks = part.map((_, j) => `?${j + 1}`).join(", ");
    const { results } = await db
      .prepare(
        `SELECT phone_key, slot_at, version, created_at, claimed_at, sent_at, opened_at FROM blocker_maps WHERE phone_key IN (${marks})`,
      )
      .bind(...part)
      .all<{ phone_key: string; slot_at: number; version: string; created_at: number; claimed_at: number | null; sent_at: number | null; opened_at: number | null }>();
    for (const r of results ?? []) {
      if (r.version !== "quiz" && r.version !== "report") continue;
      const k = bookingKey(String(r.phone_key), Number(r.slot_at));
      const cur = out.get(k) ?? {};
      cur[r.version] = {
        createdAt: Number(r.created_at),
        claimedAt: numOrNull(r.claimed_at),
        sentAt: numOrNull(r.sent_at),
        openedAt: numOrNull(r.opened_at),
      };
      out.set(k, cur);
    }
  }
  return out;
}

export const mapsFor = (all: Map<string, BookingMaps>, phoneKey: string, slotAt: number): BookingMaps =>
  all.get(bookingKey(phoneKey, slotAt)) ?? {};

/**
 * Take the claim on one version of one booking's map, with the token that
 * will be sent. Only an unclaimed, unsent row can be claimed, and one UPDATE
 * decides, so two polls can never both send it. True: this caller sends.
 */
export async function claimMap(
  db: D1Database,
  c: { phoneKey: string; slotAt: number; version: MapVersion; tokenHash: string; now: number },
): Promise<boolean> {
  await ensureTable(db);
  await db
    .prepare(
      `INSERT OR IGNORE INTO blocker_maps (phone_key, slot_at, version, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)`,
    )
    .bind(c.phoneKey, c.slotAt, c.version, c.now, mapExpiry(c.slotAt))
    .run();
  const res = await db
    .prepare(
      `UPDATE blocker_maps SET token_hash = ?4, claimed_at = ?5
        WHERE phone_key = ?1 AND slot_at = ?2 AND version = ?3 AND claimed_at IS NULL AND sent_at IS NULL`,
    )
    .bind(c.phoneKey, c.slotAt, c.version, c.tokenHash, c.now)
    .run();
  return Number(res?.meta?.changes ?? 0) === 1;
}

/** The message went: record when and how. */
export async function markMapSent(db: D1Database, hash: string, channel: MapChannel, now: number): Promise<void> {
  await ensureTable(db);
  await db.prepare("UPDATE blocker_maps SET sent_at = ?2, channel = ?3 WHERE token_hash = ?1").bind(hash, now, channel).run();
}

/** The message did not go: drop the claim and its token, so the next poll tries again with a new one. */
export async function releaseMap(db: D1Database, hash: string): Promise<void> {
  await ensureTable(db);
  await db
    .prepare("UPDATE blocker_maps SET token_hash = NULL, claimed_at = NULL WHERE token_hash = ?1 AND sent_at IS NULL")
    .bind(hash)
    .run();
}

export type MapRecord = { phoneKey: string; slotAt: number; version: MapVersion; tokenHash: string; expiresAt: number; openedAt: number | null };

/** The map a link opens, or null when the token is malformed, unknown or expired. */
export async function findMap(db: D1Database, token: unknown, now: number): Promise<MapRecord | null> {
  if (!isMapToken(token)) return null;
  await ensureTable(db);
  const hash = await tokenHash(token);
  const row = await db
    .prepare("SELECT phone_key, slot_at, version, expires_at, opened_at FROM blocker_maps WHERE token_hash = ?1")
    .bind(hash)
    .first<{ phone_key: string; slot_at: number; version: string; expires_at: number; opened_at: number | null }>();
  if (!row || Number(row.expires_at) <= now) return null;
  return {
    phoneKey: String(row.phone_key),
    slotAt: Number(row.slot_at),
    version: row.version === "report" ? "report" : "quiz",
    tokenHash: hash,
    expiresAt: Number(row.expires_at),
    openedAt: numOrNull(row.opened_at),
  };
}

/**
 * PURE. Whether a request for her page is her opening it. Link previews
 * (WhatsApp fetches the page to show a card under the message), crawlers and
 * browser prefetches are not, so they never set "Map opened".
 */
/** The one line a link preview, a bot or an in-app browser that names itself as one sees on her page. */
export const OPEN_IN_BROWSER = "Open this link in Chrome or Safari to see your page.";

export function countsAsOpen(userAgent: string | null | undefined, purpose: string | null | undefined): boolean {
  const ua = String(userAgent ?? "");
  if (!ua.trim()) return false;
  if (/prefetch|prerender/i.test(String(purpose ?? ""))) return false;
  return !/whatsapp|facebookexternalhit|facebot|meta-external|bot\/|\bbot\b|crawler|spider|preview|headless|curl|wget|python|node-fetch|axios/i.test(ua);
}

/** Her first view of this link. A later view keeps the first time. */
export async function markMapOpened(db: D1Database, hash: string, now: number): Promise<void> {
  await ensureTable(db);
  await db.prepare("UPDATE blocker_maps SET opened_at = ?2 WHERE token_hash = ?1 AND opened_at IS NULL").bind(hash, now).run();
}

export type MapChip = { sentAt: number | null; openedAt: number | null };

/**
 * For the desk's chips: when a live map last went to each phone, and when she
 * first opened one. Maps past their expiry are left out. Phones with no map
 * are absent.
 */
export async function readMapChips(db: D1Database, phoneKeys: string[], now: number): Promise<Map<string, MapChip>> {
  const out = new Map<string, MapChip>();
  const keys = [...new Set(phoneKeys)];
  if (!keys.length) return out;
  await ensureTable(db);
  for (let i = 0; i < keys.length; i += 50) {
    const part = keys.slice(i, i + 50);
    const marks = part.map((_, j) => `?${j + 2}`).join(", ");
    const { results } = await db
      .prepare(
        `SELECT phone_key, MAX(sent_at) AS sent_at, MIN(opened_at) AS opened_at FROM blocker_maps
          WHERE expires_at > ?1 AND phone_key IN (${marks}) AND (sent_at IS NOT NULL OR opened_at IS NOT NULL)
          GROUP BY phone_key`,
      )
      .bind(now, ...part)
      .all<{ phone_key: string; sent_at: number | null; opened_at: number | null }>();
    for (const r of results ?? []) out.set(String(r.phone_key), { sentAt: numOrNull(r.sent_at), openedAt: numOrNull(r.opened_at) });
  }
  return out;
}

// ── Which map is due ────────────────────────────────────────────────────────

export type MapSkip = "too_close" | "too_close_for_quiz" | "waiting" | "already_sent";
export type MapDecision = { send: "quiz" } | { send: "report"; updated: boolean } | { skip: MapSkip };

const taken = (r: MapRowState | undefined) => !!r && (r.claimedAt != null || r.sentAt != null);

/**
 * PURE. For one live booking:
 *  - under an hour to the call: nothing, ever;
 *  - a verified report: the report map, once; "updated" when the quiz map went;
 *  - no verified report: the quiz map, once, when no map went yet, the call
 *    is at least 3 hours away and the booking was first seen 3 hours ago.
 */
export function decideMap(i: { now: number; slotAt: number; seenAt: number; maps: BookingMaps; verified: boolean }): MapDecision {
  const lead = i.slotAt - i.now;
  if (lead < MIN_LEAD_MS) return { skip: "too_close" };
  if (i.verified) {
    if (taken(i.maps.report)) return { skip: "already_sent" };
    return { send: "report", updated: i.maps.quiz?.sentAt != null };
  }
  if (taken(i.maps.quiz) || taken(i.maps.report)) return { skip: "already_sent" };
  if (lead < QUIZ_MIN_LEAD_MS) return { skip: "too_close_for_quiz" };
  if (i.now - i.seenAt < QUIZ_DELAY_MS) return { skip: "waiting" };
  return { send: "quiz" };
}

// ── The Leads sheet ─────────────────────────────────────────────────────────

export type MapColumns = { name: number; phone: number; email: number; bookingStatus: number; sessionDate: number; sessionTime: number };

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();

/**
 * Columns by header name (case and spaces ignored), -1 when absent. The slot's
 * 24h time has no header: it is the column right of "Session Date", as the
 * poll and the Cal.com webhook read it (lib/booking-state).
 */
export function mapColumns(header: readonly string[]): MapColumns {
  const find = (title: string) => header.findIndex((h) => norm(h) === norm(title));
  const sessionDate = find("Session Date");
  return {
    name: find("Name"),
    phone: find("Phone"),
    email: find("Email"),
    bookingStatus: find("Booking Status"),
    sessionDate,
    sessionTime: sessionDate >= 0 ? sessionDate + 1 : -1,
  };
}

export type SheetBooking = { phone10: string; name: string; email: string; slotAt: number; cancelled: boolean; rowNumber: number };

const cell = (row: readonly unknown[] | undefined, i: number) => (i >= 0 ? String(row?.[i] ?? "").trim() : "");

/**
 * PURE. Every slot on the sheet after `after`, one per phone and slot (the
 * lowest row wins, as it was written last), soonest first. A row with a slot
 * counts as booked unless its Booking Status says cancelled.
 */
export function bookingsFromSheet(header: readonly string[], rows: readonly (readonly unknown[])[], after: number): SheetBooking[] {
  const c = mapColumns(header);
  if (c.phone < 0 || c.sessionDate < 0) return [];
  const byKey = new Map<string, SheetBooking>();
  rows.forEach((row, i) => {
    const phone10 = phone10Of(cell(row, c.phone));
    if (!phone10) return;
    const slotAt = sessionInstant(cell(row, c.sessionDate), cell(row, c.sessionTime));
    if (slotAt === null || slotAt <= after) return;
    byKey.set(`${phone10}:${slotAt}`, {
      phone10,
      name: cell(row, c.name),
      email: cell(row, c.email),
      slotAt,
      cancelled: /cancel/i.test(cell(row, c.bookingStatus)),
      rowNumber: i + 2,
    });
  });
  return [...byKey.values()].sort((a, b) => a.slotAt - b.slotAt);
}

/**
 * Which phone a phone key belongs to, among the rows that carry a slot (every
 * map was made for one). Hashes each such phone once.
 */
export async function phone10ForKey(header: readonly string[], rows: readonly (readonly unknown[])[], key: string): Promise<string | null> {
  const c = mapColumns(header);
  if (c.phone < 0 || c.sessionDate < 0 || !key) return null;
  const tried = new Set<string>();
  for (const row of rows) {
    if (!cell(row, c.sessionDate)) continue;
    const p = phone10Of(cell(row, c.phone));
    if (!p || tried.has(p)) continue;
    tried.add(p);
    if ((await phoneKeyOf(p)) === key) return p;
  }
  return null;
}

export type HerLead = { name: string; answers: LeadAnswers; bookings: SheetBooking[] };

/**
 * PURE. Her name and quiz answers from every row with her phone, the newest
 * non-empty value winning per field (rows lower down are newer), and every
 * slot on those rows.
 */
export function herLead(header: readonly string[], rows: readonly (readonly unknown[])[], phone10: string): HerLead {
  const c = mapColumns(header);
  const answerCols = answerColumns(header);
  const mine = rows.filter((r) => c.phone >= 0 && phone10Of(cell(r, c.phone)) === phone10);
  let name = "";
  let answers: LeadAnswers = {};
  for (const r of mine) {
    name = cell(r, c.name) || name;
    answers = { ...answers, ...answersFromRow(answerCols, r) };
  }
  return { name, answers, bookings: bookingsFromSheet(header, mine, 0) };
}

/**
 * PURE. The call time the page shows. Her stored slot while it is still
 * booked; the slot she moved to after a reschedule; none when her call is
 * cancelled and still ahead. A call that has happened keeps its time.
 */
export function callAtFor(storedSlot: number, bookings: readonly SheetBooking[], now: number): number | null {
  const live = bookings
    .filter((b) => !b.cancelled && b.slotAt >= now - CALL_LENGTH_MS)
    .map((b) => b.slotAt)
    .sort((a, b) => a - b);
  if (live.some((t) => Math.abs(t - storedSlot) <= CAL_SAME_SLOT_TOLERANCE_MS)) return storedSlot;
  if (live.length) return live[0];
  return storedSlot < now - CALL_LENGTH_MS ? storedSlot : null;
}

// ── What the page prints ────────────────────────────────────────────────────

export type MapBlocker = {
  id: BlockerId;
  n: number;
  name: string;
  line: string;
  /** Why it is on her map: her report, her answers, or neither (it is checked on the call). */
  basis: "report" | "answers" | "check";
  /** Her out-of-range markers behind it, e.g. "TSH · High". Report basis only. */
  flags: string[];
};

export type MapReportRow = { name: string; value: string; range: string; status: MarkerStatus | null };

export type MapView = {
  first: string;
  call: { day: string; time: string } | null;
  intro: string;
  signs: { label: string; words: string }[];
  named: MapBlocker[];
  /** The numbers of the sealed blockers, opened on the call. */
  sealed: number[];
  report: MapReportRow[];
};

/** "meera k" → "Meera". "" when there is no name. */
export function firstNameFor(full: string): string {
  const f = String(full ?? "").trim().split(/\s+/)[0] ?? "";
  return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : "";
}

/** The answers shown as her signs, in this order, at most three. A "No" to the thyroid question is not a sign. */
const SIGN_FIELDS: readonly (keyof typeof SIGN_LABELS)[] = ["pattern", "stuck", "diagnosis", "goal", "age"];

export function signsOf(a: LeadAnswers): { label: string; words: string }[] {
  const out: { label: string; words: string }[] = [];
  for (const f of SIGN_FIELDS) {
    const words = String(a[f] ?? "").trim();
    if (!words || (f === "diagnosis" && /^no$/i.test(words))) continue;
    out.push({ label: SIGN_LABELS[f], words });
    if (out.length === 3) break;
  }
  return out;
}

const statusWord = (s: MarkerStatus) => (s === "low" ? PAGE.low : s === "high" ? PAGE.high : PAGE.inRange);

function rangeText(m: Pick<VerifiedMarker, "low" | "high">): string {
  const low = Number.isFinite(m.low as number) ? m.low : null;
  const high = Number.isFinite(m.high as number) ? m.high : null;
  if (low !== null && high !== null) return `${low}–${high}`;
  if (high !== null) return `≤ ${high}`;
  if (low !== null) return `≥ ${low}`;
  return "";
}

const LIPID_UNITS = ["mg/dL", "mmol/L"];

/**
 * The units her page may print, by the canonical test name (lib/precall-markers
 * short names). A unit off this list is not printed; the value and the lab's
 * range beside it are in the same unit either way.
 */
const PAGE_UNITS: Readonly<Record<string, readonly string[]>> = {
  TSH: ["µIU/mL", "mIU/L"],
  T3: ["ng/dL", "ng/mL", "nmol/L"],
  "Free T3": ["pg/mL", "pmol/L"],
  T4: ["µg/dL", "nmol/L"],
  "Free T4": ["ng/dL", "pmol/L"],
  "Anti-TPO": ["IU/mL", "U/mL"],
  "Vitamin D": ["ng/mL", "nmol/L"],
  "Vitamin B12": ["pg/mL", "pmol/L"],
  Ferritin: ["ng/mL", "µg/L"],
  Iron: ["µg/dL", "µmol/L"],
  HbA1c: ["%", "mmol/mol"],
  "Fasting glucose": ["mg/dL", "mmol/L"],
  "Total cholesterol": LIPID_UNITS,
  LDL: LIPID_UNITS,
  HDL: LIPID_UNITS,
  VLDL: LIPID_UNITS,
  "Non-HDL cholesterol": LIPID_UNITS,
  Triglycerides: LIPID_UNITS,
};

/** "µIU/mL", "uIU/ml", "micro IU/mL" and "mcIU/mL" all read "uiu/ml". */
const plainUnit = (u: string) =>
  String(u ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/μ|micro|mc/g, "u");

/**
 * PURE. Her report values as her page may print them: each test under its
 * canonical name from lib/precall-markers and a unit from PAGE_UNITS, never
 * the name or unit read off the file. A test the library does not know is
 * left off, and so is a second value of the same test (the first wins:
 * lib/report-markers lists the newest report first).
 */
export function pageMarkers(markers: readonly VerifiedMarker[]): Marker[] {
  const out: Marker[] = [];
  const seen = new Set<string>();
  for (const m of markers) {
    const entry = libraryEntry(m.name);
    if (!entry) continue;
    const name = entry.short(normalizeMarkerName(m.name));
    if (seen.has(name)) continue;
    seen.add(name);
    const unit = (PAGE_UNITS[name] ?? []).find((u) => plainUnit(u) === plainUnit(m.unit)) ?? "";
    out.push({ name, value: m.value, unit, low: m.low, high: m.high });
  }
  return out;
}

/**
 * PURE. Everything the page prints. Her blockers are her roots in map order
 * (her report's when any value is out of range, else her answers'), then the
 * most common ones, so there are always NAMED_COUNT named and SEALED_COUNT
 * sealed. Report rows come only from `markers`, which lib/report-markers
 * returns verified, as pageMarkers names them; a test it leaves off plays no
 * part in the page.
 */
export function buildMapView(input: { name: string; answers: LeadAnswers; markers: readonly VerifiedMarker[]; callAt: number | null }): MapView {
  const markers = pageMarkers(input.markers);
  const flow = buildFlow({ name: input.name, answers: input.answers, markers });
  const own = flow.map.map((c) => c.id as BlockerId);
  const ranked = [...own, ...BLOCKER_ORDER.filter((id) => !own.includes(id))];

  const flagged = markers
    .map((m) => ({ m, s: statusOf(m) }))
    .filter((x): x is { m: (typeof markers)[number]; s: MarkerStatus } => x.s === "low" || x.s === "high");

  const named: MapBlocker[] = ranked.slice(0, NAMED_COUNT).map((id, i) => {
    const flags = flagged.filter((x) => rootOfMarker(x.m.name) === id).map((x) => `${x.m.name} · ${statusWord(x.s)}`);
    const basis = !own.includes(id) ? "check" : flags.length ? "report" : "answers";
    return { id, n: i + 1, name: BLOCKER_COPY[id].name, line: BLOCKER_COPY[id].line, basis, flags };
  });

  const report: MapReportRow[] = markers
    .map((m, i) => ({ m, i, s: statusOf(m) }))
    .sort((a, b) => Number(a.s === "ok" || a.s === null) - Number(b.s === "ok" || b.s === null) || a.i - b.i)
    .slice(0, MAX_REPORT_ROWS)
    .map(({ m, s }) => ({ name: m.name, value: `${m.value}${m.unit ? ` ${m.unit}` : ""}`, range: rangeText(m), status: s }));

  return {
    first: firstNameFor(input.name),
    call: input.callAt === null ? null : callWhen(input.callAt),
    intro: markers.length ? PAGE.introReport : PAGE.introQuiz,
    signs: signsOf(input.answers),
    named,
    sealed: Array.from({ length: SEALED_COUNT }, (_, i) => named.length + i + 1),
    report,
  };
}
