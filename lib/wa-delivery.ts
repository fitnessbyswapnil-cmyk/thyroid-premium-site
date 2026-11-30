/**
 * lib/wa-delivery.ts — PURE. Which template a delivery outcome belongs to, and
 * the counts per template that answer "did it actually arrive?".
 *
 * THE JOIN
 * Every template the site sends is mirrored into the Messages tab as
 * "[template_name] params..." with Meta's message id (wamid) in column E. A
 * failed status is mirrored as "[delivery failed] (#code) ..." with the SAME
 * wamid in column E, and D1 wa_status (lib/wa-status) is keyed on it too. So
 * the wamid ties an outcome to the template that caused it.
 *
 * WHY #131049 IS COUNTED ON ITS OWN
 * It is Meta's per-user frequency cap on MARKETING templates. The send API
 * accepts the message and returns an id, and the message is then dropped. The
 * free nudges and both welcomes are marketing, so "sent 4" can mean "3 never
 * arrived". Nothing retries a capped send (re-sending into the cap only costs
 * money and quality), so the count is the only place it shows. Moving a
 * template to Utility wording, or accepting the cap, is the owner's decision.
 */

export const MARKETING_CAP_CODE = 131049;

const TEMPLATE_LINE = /^\[([a-z0-9_]+)\]/i;
const FAILED_LINE = /^\[delivery failed\]/i;
const ERROR_CODE = /\(#(\d+)\)/;

export type MessageLike = { direction: "in" | "out"; text: string; messageId: string; ts: string };

/** wamid -> template name, from the template mirror rows. */
export function templateById(msgs: MessageLike[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of msgs) {
    if (m.direction !== "out" || !m.messageId || FAILED_LINE.test(m.text)) continue;
    const name = m.text.match(TEMPLATE_LINE)?.[1];
    if (name) out.set(m.messageId, name);
  }
  return out;
}

/** The Meta error code in a "[delivery failed] (#131049) ..." line, or null. */
export function failureCodeOf(text: string): number | null {
  if (!FAILED_LINE.test(text)) return null;
  const m = text.match(ERROR_CODE);
  return m ? Number(m[1]) : null;
}

/** A failure whose template could not be found (sent before the mirror, or a free-form reply). */
export const UNKNOWN_TEMPLATE = "(not a template)";

export type TemplateDelivery = {
  name: string;
  /** Template sends accepted by Meta in the window (mirror rows). */
  sent: number;
  /** Failed statuses in the window that belong to this template. */
  failed: number;
  /** Of those, #131049: the marketing frequency cap. */
  capped: number;
  /** Failures by Meta error code, e.g. { "131049": 3 }. "?" when none was given. */
  codes: Record<string, number>;
};

/**
 * Per template over the Messages tab alone: sends and failures since
 * `sinceIso`, failures joined to their template by wamid. The id map is built
 * from every row, so a failure inside the window still finds a send made just
 * before it.
 */
export function deliveryFromMessages(msgs: MessageLike[], sinceIso: string): TemplateDelivery[] {
  const byId = templateById(msgs);
  const rows = new Map<string, TemplateDelivery>();
  const row = (name: string) => {
    let r = rows.get(name);
    if (!r) rows.set(name, (r = { name, sent: 0, failed: 0, capped: 0, codes: {} }));
    return r;
  };
  for (const m of msgs) {
    if (m.direction !== "out" || m.ts < sinceIso) continue;
    if (FAILED_LINE.test(m.text)) {
      const r = row(byId.get(m.messageId) ?? UNKNOWN_TEMPLATE);
      const code = failureCodeOf(m.text);
      r.failed++;
      if (code === MARKETING_CAP_CODE) r.capped++;
      const k = code === null ? "?" : String(code);
      r.codes[k] = (r.codes[k] ?? 0) + 1;
      continue;
    }
    const name = m.text.match(TEMPLATE_LINE)?.[1];
    if (name) row(name).sent++;
  }
  return [...rows.values()].sort((a, b) => b.sent + b.failed - (a.sent + a.failed) || a.name.localeCompare(b.name));
}

export type StatusRowLike = { messageId: string; status: "sent" | "delivered" | "read" | "failed"; statusAt: number; errorCode: number | null };

export type TemplateOutcomes = {
  name: string;
  /** Messages with any status in the window. */
  tracked: number;
  /** Reached her phone: delivered or read. */
  delivered: number;
  read: number;
  failed: number;
  capped: number;
  codes: Record<string, number>;
};

/**
 * Per template from D1 wa_status rows (each row is one message's latest
 * state), joined to the template by wamid. Rows with no template (his inbox
 * replies, ThyroWell's coaching sends on the same number) are grouped as
 * UNKNOWN_TEMPLATE.
 */
export function outcomesByTemplate(rows: StatusRowLike[], byId: Map<string, string>, sinceMs: number): TemplateOutcomes[] {
  const out = new Map<string, TemplateOutcomes>();
  for (const s of rows) {
    if (s.statusAt < sinceMs) continue;
    const name = byId.get(s.messageId) ?? UNKNOWN_TEMPLATE;
    let r = out.get(name);
    if (!r) out.set(name, (r = { name, tracked: 0, delivered: 0, read: 0, failed: 0, capped: 0, codes: {} }));
    r.tracked++;
    if (s.status === "delivered" || s.status === "read") r.delivered++;
    if (s.status === "read") r.read++;
    if (s.status === "failed") {
      r.failed++;
      if (s.errorCode === MARKETING_CAP_CODE) r.capped++;
      const k = s.errorCode === null ? "?" : String(s.errorCode);
      r.codes[k] = (r.codes[k] ?? 0) + 1;
    }
  }
  return [...out.values()].sort((a, b) => b.tracked - a.tracked || a.name.localeCompare(b.name));
}
