/**
 * lib/report-markers.ts — the numbers read from her blood report, for the
 * Blocker Map and the Root Cause page. Returns only rows whose report passed
 * every check (status "verified"); anything unsure stays out.
 *
 * Placeholder until the A2 work lands: always empty.
 */
export type VerifiedMarker = {
  name: string;
  value: number;
  unit: string;
  low: number | null;
  high: number | null;
  /** The report's date as printed, ISO yyyy-mm-dd. */
  reportDate: string;
};

export async function getReportMarkers(_phoneKey: string): Promise<VerifiedMarker[]> {
  return [];
}
