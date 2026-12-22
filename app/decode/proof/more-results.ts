// The women in /decode's "More results" section (MoreResults.tsx), in the
// order they show: every thyroid result, then every PCOD result.
//
// These women were coached under Miracle Veda, so they stay out of WALL
// (TransformationWall.tsx): that wall's heading credits the Thyroid L.E.A.N.
// Method and counts the women under it.
//
// Weights, days, states and conditions were read from miracleveda.com on
// 22-Dec-2026. No quote, age or occupation: none is confirmed.
//
// `approved` is the switch for one card. Turn it on only when she has said yes
// and both photos are in public/transformations/more/ as <slug>-before.jpg and
// <slug>-after.jpg, 501 x 789, cut from her clean original.
// lib/more-results.test.ts fails if an approved card has no photos.

export type MoreResult = {
  slug: string;
  name: string;
  state: string;
  group: "thyroid" | "pcod";
  /** Reads after "With": "With PCOD and thyroid". */
  condition: "PCOD and thyroid" | "thyroid" | "PCOD" | "PCOS";
  fromKg: number;
  toKg: number;
  lossKg: number;
  /** Her own number of days. It differs from woman to woman. */
  days: number;
  approved: boolean;
};

export const MORE_RESULTS: readonly MoreResult[] = [
  { slug: "divya", name: "Divya", state: "Andhra Pradesh", group: "thyroid", condition: "PCOD and thyroid", fromKg: 71, toKg: 56, lossKg: 15, days: 90, approved: false },
  { slug: "neha", name: "Neha", state: "Maharashtra", group: "thyroid", condition: "PCOD and thyroid", fromKg: 64, toKg: 53, lossKg: 11, days: 90, approved: false },
  { slug: "soundarya", name: "Soundarya", state: "Karnataka", group: "thyroid", condition: "PCOD and thyroid", fromKg: 74, toKg: 68, lossKg: 6, days: 45, approved: true },
  { slug: "anita", name: "Anita", state: "Maharashtra", group: "thyroid", condition: "thyroid", fromKg: 61, toKg: 56, lossKg: 5, days: 30, approved: true },
  { slug: "mamali", name: "Mamali", state: "Odisha", group: "pcod", condition: "PCOD", fromKg: 100, toKg: 85, lossKg: 15, days: 90, approved: true },
  { slug: "vijaya", name: "Vijaya", state: "Kerala", group: "pcod", condition: "PCOD", fromKg: 72, toKg: 58, lossKg: 14, days: 90, approved: false },
  { slug: "anjali", name: "Anjali", state: "Tamil Nadu", group: "pcod", condition: "PCOS", fromKg: 74, toKg: 61, lossKg: 13, days: 90, approved: false },
  { slug: "soniya", name: "Soniya", state: "Delhi", group: "pcod", condition: "PCOD", fromKg: 71, toKg: 60, lossKg: 11, days: 90, approved: false },
  { slug: "diyasha", name: "Diyasha", state: "West Bengal", group: "pcod", condition: "PCOD", fromKg: 72, toKg: 62, lossKg: 10, days: 90, approved: true },
  { slug: "vardhini", name: "Vardhini", state: "Telangana", group: "pcod", condition: "PCOD", fromKg: 68, toKg: 62, lossKg: 6, days: 60, approved: true },
  { slug: "khuman", name: "Khuman", state: "Gujarat", group: "pcod", condition: "PCOD", fromKg: 80, toKg: 75, lossKg: 5, days: 30, approved: true },
];

/** `limit`: how many cards show before the "Show N more" button. */
const GROUPS = [
  { id: "thyroid", title: "Thyroid", limit: Infinity },
  { id: "pcod", title: "PCOD", limit: 3 },
] as const;

export const photoOf = (r: MoreResult, side: "before" | "after") =>
  `/transformations/more/${r.slug}-${side}.jpg`;

/** The groups to render, each with its approved women and their two photos. A
 *  group with none is left out, heading and all. */
export const visibleGroups = (results: readonly MoreResult[] = MORE_RESULTS) =>
  GROUPS.map((g) => ({
    ...g,
    women: results
      .filter((r) => r.group === g.id && r.approved)
      .map((r) => ({ ...r, before: photoOf(r, "before"), after: photoOf(r, "after") })),
  })).filter((g) => g.women.length > 0);

export type VisibleGroup = ReturnType<typeof visibleGroups>[number];
