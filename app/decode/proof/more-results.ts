// The women in /decode's "More results" section (MoreResults.tsx), in the
// order they show: PCOD results. The thyroid results are on the wall above
// (wall-more.ts).
//
// Weights, days, states and conditions were read from miracleveda.com on
// 22-Dec-2026. No quote, age or occupation: none is confirmed.
//
// `approved` is the switch for one card. Turn it on only when she has said yes
// and both photos are in public/transformations/more/ as <slug>-before.jpg and
// <slug>-after.jpg, 501 x 789. lib/more-results.test.ts fails if an approved
// card has no photos.

export type MoreResult = {
  slug: string;
  name: string;
  state: string;
  /** Reads after "With": "With PCOD". */
  condition: "PCOD" | "PCOS";
  fromKg: number;
  toKg: number;
  lossKg: number;
  /** Her own number of days. It differs from woman to woman. */
  days: number;
  approved: boolean;
};

export const MORE_RESULTS: readonly MoreResult[] = [
  { slug: "mamali", name: "Mamali", state: "Odisha", condition: "PCOD", fromKg: 100, toKg: 85, lossKg: 15, days: 90, approved: true },
  { slug: "vijaya", name: "Vijaya", state: "Kerala", condition: "PCOD", fromKg: 72, toKg: 58, lossKg: 14, days: 90, approved: false },
  { slug: "anjali", name: "Anjali", state: "Tamil Nadu", condition: "PCOS", fromKg: 74, toKg: 61, lossKg: 13, days: 90, approved: false },
  { slug: "soniya", name: "Soniya", state: "Delhi", condition: "PCOD", fromKg: 71, toKg: 60, lossKg: 11, days: 90, approved: false },
  { slug: "diyasha", name: "Diyasha", state: "West Bengal", condition: "PCOD", fromKg: 72, toKg: 62, lossKg: 10, days: 90, approved: true },
  { slug: "vardhini", name: "Vardhini", state: "Telangana", condition: "PCOD", fromKg: 68, toKg: 62, lossKg: 6, days: 60, approved: true },
  { slug: "khuman", name: "Khuman", state: "Gujarat", condition: "PCOD", fromKg: 80, toKg: 75, lossKg: 5, days: 30, approved: true },
];

/** How many cards show before the "Show N more" button. */
export const LIMIT = 3;

export const photoOf = (r: MoreResult, side: "before" | "after") =>
  `/transformations/more/${r.slug}-${side}.jpg`;

/** The approved women, each with her two photos. */
export const visibleWomen = (results: readonly MoreResult[] = MORE_RESULTS) =>
  results
    .filter((r) => r.approved)
    .map((r) => ({ ...r, before: photoOf(r, "before"), after: photoOf(r, "after") }));

export type VisibleWoman = ReturnType<typeof visibleWomen>[number];
