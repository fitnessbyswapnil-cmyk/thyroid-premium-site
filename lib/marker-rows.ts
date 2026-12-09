/**
 * lib/marker-rows.ts — the pre-call screen's row shape, and the conversion from
 * what the Claude routine reads off a report.
 *
 * Pure and dependency-free on purpose. Client components import it, and the
 * routine's own module, which imports node:crypto and zod, must never reach
 * the browser bundle. A value import of toMarkerRows from that module pulled
 * node:crypto into the client, and the webpack dev build of /admin failed
 * outright. (The routine, its button and that module were retired on
 * 9-Dec-2026, OPS-03: retired/2026-12/lib/ai-jobs.ts.)
 */

/** Verbatim from lib/precall.ts (MarkerRow). */
export type MarkerRow = { marker: string; value: string; range?: string; flag?: string };

/** One value as a report reader returns it. */
export type ReadMarker = { name: string; value: string; unit?: string; refRange?: string; flag?: string };

/** The unit rides inside the value ("5.8 µIU/mL"); an empty range or flag is left out. */
export function toMarkerRows(result: { markers: ReadMarker[] }): MarkerRow[] {
  return result.markers.map((m) => ({
    marker: m.name,
    value: m.unit ? `${m.value} ${m.unit}` : m.value,
    ...(m.refRange ? { range: m.refRange } : {}),
    ...(m.flag ? { flag: m.flag } : {}),
  }));
}
