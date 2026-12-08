/**
 * lib/wa-template-moves.ts — SERVER ONLY. What happens when Meta says it
 * changed a WhatsApp template's category (WA-10). Reading the notice and the
 * words are lib/wa-template-category.ts.
 *
 * WHAT HAPPENS, on a trusted delivery only (lib/wa-webhook registers it with
 * after()):
 *   1. One `settings` row, key "tplcat:<template name>", value the category,
 *      updated_at the time. ONE statement, and it changes a row only when the
 *      category is new for that template, so a redelivery, or the "has
 *      happened" notice a day after the "will happen" one, does nothing more.
 *   2. Only when that statement changed a row: one alert to the owner's OWN
 *      number (the env var OWNER_ALERT_PHONE, lib/owner-alert), through the
 *      "Owner alerts" switch (lib/send-modes), which starts off. The notice is
 *      about nobody, so only "on" sends it; "owner" (his test identities)
 *      does not. It counts toward the same daily cap as every other alert.
 *      With the switch off, the row is still stored.
 *   3. The Today screen shows one line per stored row that still needs him
 *      (lib/wa-template-category templateMoveLines).
 *
 * WHO IT CAN REACH: the one number in OWNER_ALERT_PHONE. Never a lead.
 *
 * WHAT IT NEVER DOES: change which templates the code treats as Utility.
 * UTILITY_TEMPLATES (lib/wa-optout) is changed by a reviewed pull request
 * after he has seen the notice, not at run time.
 *
 * LOGS: the template name, the category and the outcome. NEVER THROWS.
 */
import { getLedgerDb, type D1Database } from "./ledger.ts";
import { SETTINGS_TABLE_SQL } from "./bridge-settings.ts";
import { OWNER_ALERT_TEMPLATE, ownerAlertPhone, takeDailyAlertSlot } from "./owner-alert.ts";
import { readModes, type Modes } from "./send-modes.ts";
import { sendWhatsAppTemplate, type WhatsAppResult } from "./whatsapp.ts";
import {
  TEMPLATE_CATEGORY_PREFIX,
  categoryOf,
  isTemplateName,
  templateMovedAlertText,
  type TemplateCategoryUpdate,
  type TemplateMove,
} from "./wa-template-category.ts";

// ── D1 ───────────────────────────────────────────────────────────────────────

const D1_TIMEOUT_MS = 2000;
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const settingsReady = new WeakSet<D1Database>();
async function ensureSettings(db: D1Database): Promise<void> {
  if (settingsReady.has(db)) return;
  await within(D1_TIMEOUT_MS, db.prepare(SETTINGS_TABLE_SQL).run());
  settingsReady.add(db);
}

/**
 * Store the category Meta gave a template. ONE statement. "new": the row was
 * added or its category changed. "same": that category was already stored
 * (a redelivery). "unknown": no database, or it threw or did not answer.
 */
export async function storeTemplateMove(
  db: D1Database | null,
  u: TemplateCategoryUpdate,
  now: number,
): Promise<"new" | "same" | "unknown"> {
  if (!db) return "unknown";
  try {
    await ensureSettings(db);
    const r = await within(
      D1_TIMEOUT_MS,
      db
        .prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
           WHERE settings.value <> excluded.value`,
        )
        .bind(`${TEMPLATE_CATEGORY_PREFIX}${u.name}`, u.category, now)
        .run(),
    );
    const changes = r?.meta?.changes;
    if (changes === 1) return "new";
    if (changes === 0) return "same";
    return "unknown";
  } catch (err) {
    console.error("[template-category] store failed (swallowed):", errText(err));
    return "unknown";
  }
}

/**
 * Every stored notice, for Today. ONE D1 read. null when there is no
 * database or the read failed, so the screen shows nothing rather than a
 * guess. Never throws.
 */
export async function readTemplateMoves(db: D1Database | null): Promise<TemplateMove[] | null> {
  if (!db) return null;
  try {
    const res = await within(
      D1_TIMEOUT_MS,
      db
        .prepare("SELECT key, value, updated_at FROM settings WHERE key LIKE ?1")
        .bind(`${TEMPLATE_CATEGORY_PREFIX}%`)
        .all<{ key: string; value: string; updated_at: number }>(),
    );
    const out: TemplateMove[] = [];
    for (const r of res.results ?? []) {
      const name = String(r?.key ?? "").slice(TEMPLATE_CATEGORY_PREFIX.length);
      const category = categoryOf(r?.value);
      if (!isTemplateName(name) || !category) continue;
      out.push({ name, category, at: Number(r?.updated_at) || 0 });
    }
    return out;
  } catch (err) {
    console.error("[template-category] read failed (swallowed):", errText(err));
    return null;
  }
}

// ── One notice, start to finish ──────────────────────────────────────────────

export type MoveAlertOutcome =
  | "sent"
  /** That category was already stored for this template: nothing new to say. */
  | "duplicate"
  /** OWNER_ALERT_PHONE unset, or the switch is not "on" (or could not be read). */
  | "off"
  /** No ledger, or it did not answer: nothing can be counted, so nothing is sent. */
  | "no_ledger"
  /** The day's alert cap is reached. */
  | "capped"
  | "send_failed";

export type TemplateMoveDeps = {
  /** Omit to use the worker's database. */
  db?: () => Promise<D1Database | null>;
  /** Omit to read OWNER_ALERT_PHONE. */
  ownerPhone?: () => string;
  /** Omit to read lib/send-modes from the worker's database. */
  modes?: () => Promise<Modes>;
  /** Omit to send the template with lib/whatsapp, not mirrored into the Messages tab. */
  send?: (to: string, template: string, params: string[]) => Promise<WhatsAppResult>;
  now?: () => number;
  log?: (line: string) => void;
  error?: (line: string) => void;
};

/**
 * Store one notice and, when it is news, alert the owner on his own number.
 * The store comes first and does not depend on the alert: with the switch off
 * the row is still there for Today. Never throws.
 */
export async function recordTemplateMove(
  u: TemplateCategoryUpdate,
  deps: TemplateMoveDeps = {},
): Promise<{ stored: "new" | "same" | "unknown"; alert: MoveAlertOutcome }> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const done = (stored: "new" | "same" | "unknown", alert: MoveAlertOutcome) => {
    log(`[template-category] ${u.name} -> ${u.category} stored=${stored} alert=${alert}`);
    return { stored, alert };
  };
  try {
    const now = (deps.now ?? Date.now)();
    const db = await (deps.db ?? getLedgerDb)().catch(() => null);
    const stored = await storeTemplateMove(db, u, now);
    if (stored === "same") return done(stored, "duplicate");
    if (stored !== "new" || !db) return done(stored, "no_ledger");

    const to = (deps.ownerPhone ?? ownerAlertPhone)();
    if (!to) return done(stored, "off");
    const modes = await (deps.modes ?? (() => readModes()))();
    if (modes?.owner_alerts !== "on") return done(stored, "off");

    const slot = await takeDailyAlertSlot(db, now);
    if (slot === "capped") return done(stored, "capped");
    if (slot !== "ok") return done(stored, "no_ledger");

    const send =
      deps.send ??
      ((recipient: string, template: string, params: string[]) =>
        sendWhatsAppTemplate(recipient, template, params, undefined, undefined, false));
    const r = await send(to, OWNER_ALERT_TEMPLATE, [templateMovedAlertText(u)]).catch(
      (e): WhatsAppResult => ({ sent: false, error: errText(e) }),
    );
    if (!r.sent) {
      error(`[template-category] alert not sent: ${r.skipped ?? r.error ?? "unknown"}`);
      return done(stored, "send_failed");
    }
    return done(stored, "sent");
  } catch (err) {
    error(`[template-category] threw (swallowed): ${errText(err)}`);
    return { stored: "unknown", alert: "send_failed" };
  }
}
