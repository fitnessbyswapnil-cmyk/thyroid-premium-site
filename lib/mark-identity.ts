/**
 * lib/mark-identity.ts — PURE, and safe to import from a client component.
 *
 * POST /api/admin/mark writes to a row number. Every mark also carries who
 * the desk read on that row, the row's Lead ID and the last 4 digits of its
 * phone, and the route compares both with the row as it reads now (SEC-05).
 *
 * The desk never works the two values out from what is on screen. Each desk
 * API hands them out beside `row`, taken from that same row with rowIdentity
 * below, and the screen sends them back unchanged. So the comparison is always
 * "the row then" against "the row now".
 */

/** What the route answers, with 409, when the row is no longer the one the desk read. Nothing is written. */
export const ROW_CHANGED_ERROR = "row_changed";

/** The desk's words for it. */
export const ROW_CHANGED_WORDS = "This row changed in the sheet. Reload the page and try again.";

/** Who a row belongs to, as the desk carries it beside the row number. */
export type RowIdentity = { leadId: string; phoneLast4: string };

/** The sheet hands a phone back variously ("9999900001.0", "+91 99999 00001"): digits only. */
const digitsOf = (v: unknown) => String(v ?? "").trim().replace(/\.0$/, "").replace(/\D/g, "");

/** The last 4 digits of a phone cell. "" when it holds fewer than 4 digits. */
export function phoneLast4Of(phone: unknown): string {
  const d = digitsOf(phone);
  return d.length >= 4 ? d.slice(-4) : "";
}

/** The identity of a row, from its own Lead ID and Phone cells. */
export function rowIdentity(rowLeadId: unknown, rowPhone: unknown): RowIdentity {
  return { leadId: String(rowLeadId ?? "").trim(), phoneLast4: phoneLast4Of(rowPhone) };
}

/**
 * Is the row, as it reads now, the one the desk meant?
 *
 *  - nothing sent (no lead id and no 4 digits): never;
 *  - the row has a Lead ID: the one sent must be the same;
 *  - the last 4 digits of the row's phone and the 4 sent must be the same
 *    (a row with no phone matches only "no phone");
 *  - the row has no Lead ID (rows older than the column): the phone digits
 *    alone decide, so the row must have them.
 */
export function rowMatches(o: { rowLeadId: unknown; rowPhone: unknown; leadId: unknown; phoneLast4: unknown }): boolean {
  const row = rowIdentity(o.rowLeadId, o.rowPhone);
  const wantId = String(o.leadId ?? "").trim();
  const sent = String(o.phoneLast4 ?? "").trim();
  const want4 = /^\d{4}$/.test(sent) ? sent : "";
  if (!wantId && !want4) return false;
  if (row.leadId && row.leadId !== wantId) return false;
  if (row.phoneLast4 !== want4) return false;
  return row.leadId !== "" || row.phoneLast4 !== "";
}

/** The body of a mark request: the row, who it belongs to, and the fields of this mark. */
export function markRequestBody<T extends Record<string, unknown>>(
  row: number,
  ident: RowIdentity | null | undefined,
  fields: T,
): T & { row: number; leadId: string; phoneLast4: string } {
  return { ...fields, row, leadId: ident?.leadId ?? "", phoneLast4: ident?.phoneLast4 ?? "" };
}
