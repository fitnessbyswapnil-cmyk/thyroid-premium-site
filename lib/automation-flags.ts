/**
 * lib/automation-flags.ts — SERVER ONLY. The switches that decide what the
 * system may do on its own, stored in D1 (thyroid-ledger, table settings,
 * migrations/0004_settings.sql) under the keys "flag:<name>".
 *
 * THE RULE THESE EXIST FOR
 * Nothing is sent to a client without his click unless a switch he turned on
 * says so. So every flag starts OFF, and every way of not knowing reads as
 * OFF: no database (next dev, node --test, the Vercel copy), a row that was
 * never written, a value that is not exactly "on", a read that failed. A
 * switch that cannot be read can only ever stop an automatic message, never
 * start one.
 *
 * THREE KINDS OF FLAG
 *  - thank_you_auto turns automation on: the thank-you after an attended call
 *    goes by itself (lib/thank-you).
 *  - The *_approved flags record a fact the code cannot see: that Meta has
 *    approved a template drafted in docs/templates. Until he says so, the
 *    message falls back to "Send from your phone" once her 24-hour window is
 *    shut, because sending an unapproved template fails the whole message.
 *  - precall_map_template_approved, roadmap_template_approved,
 *    show_up_templates_approved and result_buttons_template_approved are the
 *    same kind of fact for precall_map_ready_v1, roadmap_ready_v1, the three
 *    show-up templates and assessment_result_v3.
 *  - call_nudge_templates_approved is that fact for call_nudge_day1_v1 and
 *    call_nudge_day3_v1, and also decides whether the two booking
 *    reminders go at all: off, neither is sent, as a template or as text.
 *  - fee_received_template_approved is that fact for call_fee_received_v1, the
 *    message to a woman who paid the call fee and picked no time
 *    (lib/jobs/call-fee). Off, it is not sent.
 *  - cancel_page_template_approved is that fact for booking_cancelled_v3, whose
 *    button opens our own booking page. Off, booking_cancelled_v2 goes.
 *  - books_offer shows the 4 books with the call fee, on the payment page and
 *    after payment (lib/books-access). It sends nothing. On, they show only
 *    while all 4 PDF files are deployed.
 *  - quiz_start_server sends the server copy of QuizStart to Meta
 *    (/api/events). It is for after the GTM change in
 *    docs/tracking-cutover-plan.md section 4-C is published, so both copies
 *    carry one id. Off, only the browser sends QuizStart.
 *  - followups_enabled and onboarding_enabled are reserved. The owner decided
 *    (10-Nov-2026) that follow-ups and onboarding stay his click, so nothing
 *    reads them and the admin route refuses to turn them on (COMING_LATER).
 *  - band_routing is reserved too: which call a lead books from her band (Hot
 *    the 60-minute call, Warm and Cool the 15-minute one, lib/booking-routing).
 *    No booking step reads it yet.
 *
 * Client components must not import this file (it reaches the D1 binding
 * through lib/ledger). They import its types only, which are erased.
 *
 * Each function takes an optional database for the tests; called with no
 * argument it uses the worker's binding, getLedgerDb().
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { SETTINGS_TABLE_SQL } from "./bridge-settings.ts";

export const FLAG_KEYS = [
  "thank_you_auto",
  "thank_you_template_approved",
  "followup_templates_approved",
  "confirm_reminder_template_approved",
  "followups_enabled",
  "onboarding_enabled",
  "precall_map_template_approved",
  "roadmap_template_approved",
  "show_up_templates_approved",
  "result_buttons_template_approved",
  "band_routing",
  "cancel_page_template_approved",
  "fee_received_template_approved",
  "call_nudge_templates_approved",
  "books_offer",
  "quiz_start_server",
] as const;

export type FlagKey = (typeof FLAG_KEYS)[number];
export type Flags = Record<FlagKey, boolean>;

/** Reserved switches: kept out of view, never turned on from the admin. */
export const COMING_LATER: ReadonlySet<FlagKey> = new Set<FlagKey>(["followups_enabled", "onboarding_enabled", "band_routing"]);

export const FLAG_PREFIX = "flag:";
const ON = "on";
const OFF = "off";

const NO_DB =
  "There is no D1 database here (the LEDGER binding exists only on the Cloudflare worker), so a switch cannot be stored. Change it on the live dashboard.";

export function isFlagKey(key: unknown): key is FlagKey {
  return typeof key === "string" && (FLAG_KEYS as readonly string[]).includes(key);
}

/** Every flag OFF: the state of a fresh database, and of any read that failed. */
export function defaultFlags(): Flags {
  return Object.fromEntries(FLAG_KEYS.map((k) => [k, false])) as Flags;
}

/** Keyed by the binding, so a test's fresh database gets its table too. */
const tableReady = new WeakMap<D1Database, Promise<void>>();

function ensureTable(db: D1Database): Promise<void> {
  let ready = tableReady.get(db);
  if (!ready) {
    ready = db.prepare(SETTINGS_TABLE_SQL).run().then(() => undefined);
    // A failed attempt is not remembered: the next call tries again.
    ready.catch(() => tableReady.delete(db));
    tableReady.set(db, ready);
  }
  return ready;
}

/** undefined: the worker's binding. null: no database, as off Cloudflare. */
async function flagsDb(db: D1Database | null | undefined): Promise<D1Database | null> {
  return db === undefined ? getLedgerDb() : db;
}

/**
 * The stored switches, for the admin route. Throws when the database cannot
 * be read, so the screen can say so instead of showing a switch as off when
 * it may be on. `stored: false` means there is no database at all.
 */
export async function loadFlags(db?: D1Database | null): Promise<{ flags: Flags; stored: boolean }> {
  const flags = defaultFlags();
  const d = await flagsDb(db);
  if (!d) return { flags, stored: false };
  await ensureTable(d);
  const { results } = await d
    .prepare("SELECT key, value FROM settings WHERE key LIKE ?1")
    .bind(`${FLAG_PREFIX}%`)
    .all<{ key: string; value: string }>();
  for (const row of results ?? []) {
    const name = String(row?.key ?? "").slice(FLAG_PREFIX.length);
    // Exactly "on" is on. Anything else, including a typo, is the safe side.
    if (isFlagKey(name)) flags[name] = String(row?.value ?? "") === ON;
  }
  return { flags, stored: true };
}

/** The longest readFlags waits for the database. */
const READ_TIMEOUT_MS = 2000;

/**
 * Every switch, for code that decides whether to send. NEVER THROWS: a
 * database that cannot be read, or gives no answer in READ_TIMEOUT_MS, answers
 * all-off, which stops automatic messages and starts none.
 */
export async function readFlags(db?: D1Database | null): Promise<Flags> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer in ${READ_TIMEOUT_MS} ms`)), READ_TIMEOUT_MS);
    });
    return (await Promise.race([loadFlags(db), late])).flags;
  } catch (err) {
    console.error("[automation-flags] read failed, every switch treated as off:", err instanceof Error ? err.message : String(err));
    return defaultFlags();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Turn one switch on or off. Throws when there is nowhere to store it: a
 * switch the screen shows as on while nothing was saved would be a lie about
 * what the system will do.
 */
export async function setFlag(key: FlagKey, on: boolean, db?: D1Database | null): Promise<void> {
  if (!isFlagKey(key)) throw new Error(`Unknown switch "${String(key)}".`);
  if (typeof on !== "boolean") throw new Error("A switch is on or off: true or false.");
  const d = await flagsDb(db);
  if (!d) throw new Error(NO_DB);
  await ensureTable(d);
  // "off" is written, not deleted: the row's updated_at then records when he
  // turned it off, which is the question asked after an automatic send.
  await d
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(`${FLAG_PREFIX}${key}`, on ? ON : OFF, Date.now())
    .run();
}

export const NO_DATABASE_HINT = NO_DB;
