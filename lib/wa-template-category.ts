/**
 * lib/wa-template-category.ts — PURE. Meta's notice that it changed a
 * WhatsApp template's category: reading it, and the words it becomes (WA-10).
 * No import, so the webhook's item-by-item file and the tests load nothing
 * with it. What is done with a notice is lib/wa-template-moves.ts.
 *
 * WHAT ARRIVES
 * The WhatsApp webhook can be subscribed to a second field,
 * `template_category_update`. Its change carries no message and no status:
 *   value.message_template_name   the template
 *   value.new_category            its category after a change that has happened
 *   value.previous_category       its category before it
 * and, for the notice Meta sends a day BEFORE a change:
 *   value.correct_category        the category it will be moved to
 *   value.new_category            its category now (despite the name)
 * So the category to act on is correct_category when it is there, else
 * new_category. (Meta's webhook reference, read 9-Dec-2026.)
 *
 * LOGS: the caller may log the KEY names of a notice that could not be read
 * (unreadableKeys). Never a value.
 */

/** The webhook field Meta sends these notices under. */
export const TEMPLATE_CATEGORY_FIELD = "template_category_update";
/** settings key prefix: "tplcat:<template name>". */
export const TEMPLATE_CATEGORY_PREFIX = "tplcat:";

export const TEMPLATE_CATEGORIES = ["MARKETING", "UTILITY", "AUTHENTICATION"] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

export type TemplateCategoryUpdate = {
  /** The template's name, lower-case letters, digits and underscores only. */
  name: string;
  /** The category it has been, or will be, moved to. */
  category: TemplateCategory;
};

/** Meta's template names: lower-case letters, digits, underscores. Anything else is dropped. */
const TEMPLATE_NAME = /^[a-z0-9_]{1,100}$/;

/** A template name Meta could have sent. */
export const isTemplateName = (name: string): boolean => TEMPLATE_NAME.test(name);

/** One of Meta's three categories, upper-cased, or null. */
export function categoryOf(v: unknown): TemplateCategory | null {
  const c = String(v ?? "").trim().toUpperCase();
  return (TEMPLATE_CATEGORIES as readonly string[]).includes(c) ? (c as TemplateCategory) : null;
}

/** "Marketing", "Utility", "Authentication": how a category is written for him. */
export function categoryLabel(c: TemplateCategory): string {
  return c.charAt(0) + c.slice(1).toLowerCase();
}

/**
 * PURE. The category notices in one webhook delivery, one per template (the
 * last one wins). `seen` counts every change under the field, readable or
 * not; `unreadableKeys` holds the KEY names of the ones that could not be
 * read, for one log line, never a value.
 */
export function categoryUpdatesOf(body: unknown): { seen: number; updates: TemplateCategoryUpdate[]; unreadableKeys: string[][] } {
  const byName = new Map<string, TemplateCategoryUpdate>();
  const unreadableKeys: string[][] = [];
  let seen = 0;
  const entries = (body as { entry?: unknown } | null | undefined)?.entry;
  for (const e of Array.isArray(entries) ? entries : []) {
    const changes = (e as { changes?: unknown } | null)?.changes;
    for (const c of Array.isArray(changes) ? changes : []) {
      const change = c as { field?: unknown; value?: unknown } | null;
      if (change?.field !== TEMPLATE_CATEGORY_FIELD) continue;
      seen++;
      const v = (change.value && typeof change.value === "object" ? change.value : {}) as Record<string, unknown>;
      const name = String(v.message_template_name ?? "").trim();
      const category = categoryOf(v.correct_category) ?? categoryOf(v.new_category);
      if (!TEMPLATE_NAME.test(name) || !category) {
        unreadableKeys.push(Object.keys(v).slice(0, 12).map((k) => k.slice(0, 40)));
        continue;
      }
      byName.set(name, { name, category });
    }
  }
  return { seen, updates: [...byName.values()], unreadableKeys };
}

// ── The words ────────────────────────────────────────────────────────────────

/** {{1}} of the owner alert template. */
export function templateMovedAlertText(u: TemplateCategoryUpdate): string {
  return `Meta moved template ${u.name} to ${categoryLabel(u.category)}`;
}

const IST_OFFSET_MS = 330 * 60_000;
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "9 Dec": the Indian calendar day of an instant. "" for an unreadable one. */
export function moveDate(ms: number): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
  const d = new Date(ms + IST_OFFSET_MS);
  return `${d.getUTCDate()} ${MONTH[d.getUTCMonth()]}`;
}

export type TemplateMove = { name: string; category: TemplateCategory; at: number };

/** One line on Today for one stored row. */
export function templateMoveLine(m: TemplateMove): string {
  const on = moveDate(m.at);
  return `Meta moved ${m.name} to ${categoryLabel(m.category)}${on ? ` on ${on}` : ""}. Tell Claude Code, and do not appeal.`;
}

/** A notice the code already agrees with stays on Today this long, then goes. */
export const TEMPLATE_MOVE_SHOWN_MS = 14 * 86_400_000;

/**
 * PURE. The lines for Today, newest first. A row is shown while it still
 * needs him: the code's Utility list (`isUtilityInCode`) disagrees with what
 * Meta now says, which stays until a pull request changes the list. A row the
 * list already agrees with (the list was fixed, or the template was never on
 * it) is shown for 14 days and then drops off.
 */
export function templateMoveLines(
  moves: readonly TemplateMove[] | null | undefined,
  isUtilityInCode: (name: string) => boolean,
  now: number,
): string[] {
  return [...(moves ?? [])]
    .filter((m) => (m.category === "UTILITY") !== isUtilityInCode(m.name) || now - m.at <= TEMPLATE_MOVE_SHOWN_MS)
    .sort((a, b) => b.at - a.at || a.name.localeCompare(b.name))
    .map(templateMoveLine);
}
