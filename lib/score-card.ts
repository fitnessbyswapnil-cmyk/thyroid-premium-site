/**
 * lib/score-card.ts: PURE. The words on the score card after the /decode quiz
 * (app/decode/ScoreReport.tsx): the part of the bar her score is in, and the
 * short names of her signs. The stored labels (markers() in DecodeQuiz.tsx) do
 * not change.
 */

/** Equal thirds of 0 to 100. */
export const ZONES = ["Low", "Medium", "High"] as const;
export type Zone = (typeof ZONES)[number];

export const zoneOf = (score100: number): Zone =>
  score100 < 100 / 3 ? "Low" : score100 > 200 / 3 ? "High" : "Medium";

/** Each stored label and its short name, in the order they are drawn. */
const CHIPS: readonly (readonly [label: string, chip: string])[] = [
  ["Eating less did not move it", "Diet"],
  ["A thyroid diagnosis", "Thyroid"],
  ["Already paid for help that did not hold", "Past plans"],
  ["Weight stuck even on the tablet", "Tablet"],
  ["Ten kilos or more to lose", "10 kg+"],
  ["Stuck for more than a year", "Over 1 year"],
  ["In the age band where thyroid and hormones shift together", "Age 40+"],
];

const MOST = 3;

/** The short names of the signs found, at most 3. */
export function chipsOf(markers: readonly { label: string; hit: boolean }[]): string[] {
  const found = new Set(markers.filter((m) => m.hit).map((m) => m.label));
  return CHIPS.filter(([label]) => found.has(label)).map(([, chip]) => chip).slice(0, MOST);
}
