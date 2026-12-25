/**
 * lib/send-modes.ts — SERVER ONLY. The three-way switches for messages the
 * system sends on its own, stored in D1 (thyroid-ledger, table settings,
 * migrations/0004_settings.sql) under the keys "mode:<name>".
 *
 *   off    nothing is sent
 *   owner  only when the person it is about is one of his own test identities
 *          (lib/owner-filter isOwnerTestIdentity), so he can try it on himself
 *   on     everyone
 *
 * THE RULE
 * A message that is new ships switched off (or owner-only), and he turns it on
 * from the admin screen once he has seen it on his own phone. Every way of not
 * knowing a switch reads as "off", never as its default: no database (next
 * dev, node --test), a read that failed or did not answer. A row that was
 * never written, or that holds a word that is not a mode, reads as that
 * switch's default.
 *
 * This is a second store beside lib/automation-flags (on/off facts such as
 * "Meta approved this template"); it shares the settings table and nothing
 * else. Client components import the TYPES only.
 *
 * Each function takes an optional database for the tests; called with no
 * argument it uses the worker's binding, getLedgerDb().
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { SETTINGS_TABLE_SQL } from "./bridge-settings.ts";
import { isOwnerTestIdentity } from "./owner-filter.ts";

export type SendMode = "off" | "owner" | "on";

export const SEND_MODES: readonly SendMode[] = ["off", "owner", "on"];

/**
 * One key per switch, with the value it has before he ever touches it.
 *  - owner_alerts: the alerts to his own WhatsApp (lib/owner-alert).
 *  - nightly_summary: the one message a night with the day's numbers
 *    (lib/owner-summary). It is about nobody, so only "on" sends it.
 *  - confirm_text: the booked page's typed "Confirming I will be there."
 *    sentence gets the reply a "Confirm my call" tap gets (lib/confirm-reply).
 *  - partner_ask: after that first reply, a woman who decides with someone
 *    at home is asked once whether they will join, and her answer is noted
 *    (lib/partner-ask).
 *  - morning_of: on the morning of a same-day call, one message with her
 *    slot time and a "Confirm my call" button (lib/show-up).
 *  - starting_10m: ten minutes before her call, one message with the Google
 *    Meet link (lib/show-up).
 *  - waiting_nudge: his "She has not joined" tap on Today sends her one
 *    message with the link and two buttons (lib/waiting-nudge).
 *  - noshow_rebook: two hours after a call he marked as not joined, one
 *    message with a button to pick a new time (lib/show-up).
 *  - blocker_map: before her call, one message with the private link to her
 *    Blocker Map page (lib/blocker-map).
 *  - roadmap: after a held call that has not been paid, one message with the
 *    private link to her roadmap and payment link (lib/roadmap).
 *  - followups_auto: the day 1, 3 and 7 follow-ups after the roadmap, sent by
 *    the system instead of his tap (lib/followups).
 *  - confirm_reminder_auto: a booking two hours old and not confirmed gets
 *    confirm_reminder_v1 once, without his tap (lib/jobs/confirm-reminder).
 *  - sale_auto_record: a programme payment matched to exactly one lead at a
 *    configured price is recorded as a sale without his tap (lib/jobs/sale-auto).
 *  - onboarding_auto: after a recorded sale, the onboarding letter and the
 *    ThyroWell invite go without his tap (lib/jobs/sale-auto).
 *  - result_reply: her tap on "Book my call" or "I have a question" under
 *    assessment_result_v3 gets one line back (lib/whatsapp
 *    runResultButtonReplies, from the WhatsApp webhook).
 *  - timing_followup: a woman the timing question closed gets one client story
 *    on day 7 and "Are you ready to start now?" on day 30 (lib/timing-followup).
 * Every one after the first two reaches a lead, so it starts at "owner": only
 * his own test identities, until he has seen it on his own phone.
 */
export const MODE_DEFAULTS = {
  owner_alerts: "off",
  nightly_summary: "off",
  confirm_text: "owner",
  partner_ask: "owner",
  morning_of: "owner",
  starting_10m: "owner",
  waiting_nudge: "owner",
  noshow_rebook: "owner",
  blocker_map: "owner",
  roadmap: "owner",
  followups_auto: "owner",
  confirm_reminder_auto: "owner",
  sale_auto_record: "owner",
  onboarding_auto: "owner",
  result_reply: "owner",
  timing_followup: "owner",
} as const satisfies Record<string, SendMode>;

export type ModeKey = keyof typeof MODE_DEFAULTS;
export type Modes = Record<ModeKey, SendMode>;

export const MODE_KEYS = Object.keys(MODE_DEFAULTS) as ModeKey[];
export const MODE_PREFIX = "mode:";

const NO_DB =
  "There is no D1 database here (the LEDGER binding exists only on the Cloudflare worker), so a switch cannot be stored. Change it on the live dashboard.";
export const NO_MODE_DATABASE_HINT = NO_DB;

/** A D1 call that has not answered by now is abandoned (the same figure as lib/poll-health). */
const D1_TIMEOUT_MS = 2000;

export function isModeKey(key: unknown): key is ModeKey {
  return typeof key === "string" && (MODE_KEYS as readonly string[]).includes(key);
}

export function isSendMode(value: unknown): value is SendMode {
  return typeof value === "string" && (SEND_MODES as readonly string[]).includes(value);
}

/** Each switch at its default: the state of a fresh database. */
export function defaultModes(): Modes {
  return { ...MODE_DEFAULTS };
}

/** Every switch off: what any failure to read answers. */
export function allModesOff(): Modes {
  return Object.fromEntries(MODE_KEYS.map((k) => [k, "off"])) as Modes;
}

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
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
async function modesDb(db: D1Database | null | undefined): Promise<D1Database | null> {
  return db === undefined ? getLedgerDb() : db;
}

/**
 * The stored switches, for the admin route. Throws when the database cannot
 * be read, so the screen can say so instead of showing a guess. `stored:
 * false` means there is no database at all, and every switch is off.
 */
export async function loadModes(db?: D1Database | null): Promise<{ modes: Modes; stored: boolean }> {
  const d = await modesDb(db);
  if (!d) return { modes: allModesOff(), stored: false };
  await within(D1_TIMEOUT_MS, ensureTable(d));
  const { results } = await within(
    D1_TIMEOUT_MS,
    d
      .prepare("SELECT key, value FROM settings WHERE key LIKE ?1")
      .bind(`${MODE_PREFIX}%`)
      .all<{ key: string; value: string }>(),
  );
  const modes = defaultModes();
  for (const row of results ?? []) {
    const name = String(row?.key ?? "").slice(MODE_PREFIX.length);
    const value = String(row?.value ?? "");
    // A word that is not a mode (a typo, an old value) leaves the default.
    if (isModeKey(name) && isSendMode(value)) modes[name] = value;
  }
  return { modes, stored: true };
}

/**
 * Every switch, for code that decides whether to send: ONE D1 read. NEVER
 * THROWS. No database, or a read that failed, answers "off" for every switch.
 */
export async function readModes(db?: D1Database | null): Promise<Modes> {
  try {
    return (await loadModes(db)).modes;
  } catch (err) {
    console.error("[send-modes] read failed, every switch treated as off:", err instanceof Error ? err.message : String(err));
    return allModesOff();
  }
}

/**
 * Does this mode reach this person? on: yes. owner: only his own test
 * identities. off, or anything that is not a mode: no.
 */
export function modeCovers(
  mode: SendMode | null | undefined,
  who: { name?: string; email?: string; phone?: string } | null | undefined,
  ownerEmails?: string[],
): boolean {
  if (mode === "on") return true;
  if (mode === "owner") return isOwnerTestIdentity(who ?? {}, ownerEmails);
  return false;
}

/**
 * Set one switch. Throws when there is nowhere to store it: a switch the
 * screen shows as on while nothing was saved would be a lie about what the
 * system will do.
 */
export async function setMode(name: ModeKey, mode: SendMode, db?: D1Database | null): Promise<void> {
  if (!isModeKey(name)) throw new Error(`Unknown switch "${String(name)}".`);
  if (!isSendMode(mode)) throw new Error('A mode is "off", "owner" or "on".');
  const d = await modesDb(db);
  if (!d) throw new Error(NO_DB);
  await ensureTable(d);
  // "off" is written, not deleted: updated_at then records when he turned it off.
  await d
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(`${MODE_PREFIX}${name}`, mode, Date.now())
    .run();
}
