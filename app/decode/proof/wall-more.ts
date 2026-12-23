// Four more of the owner's clients on /decode's results wall (CaseWall.tsx),
// directly under the four in WALL and in the same card (owner, 23-Dec-2026).
//
// They are not in WALL because the homepage, the call snapshot and the
// summary PDF read that list. The fields have WALL's names, so one card draws
// both. `state` stands where WALL has an occupation: the small label by her
// name. Prabha and Reena have none, because their states are not confirmed.
export const WALL_MORE = [
  {
    src: "/transformations/wall/reena.jpg",
    before: "/transformations/wall/reena-before.jpg",
    after: "/transformations/wall/reena-after.jpg",
    name: "Reena",
    condition: "Thyroid",
    from: "87 kg",
    to: "72 kg",
    kg: "15 kg",
    days: 90,
    alt: "Reena, before and after, lost 15 kg in 90 days",
  },
  {
    src: "/transformations/wall/divya.jpg",
    before: "/transformations/wall/divya-before.jpg",
    after: "/transformations/wall/divya-after.jpg",
    name: "Divya",
    state: "Andhra Pradesh",
    condition: "PCOD and thyroid",
    from: "71 kg",
    to: "56 kg",
    kg: "15 kg",
    days: 90,
    alt: "Divya, before and after, lost 15 kg in 90 days",
  },
  {
    src: "/transformations/wall/prabha.jpg",
    before: "/transformations/wall/prabha-before.jpg",
    after: "/transformations/wall/prabha-after.jpg",
    name: "Prabha",
    condition: "Thyroid",
    from: "69 kg",
    to: "60 kg",
    kg: "9 kg",
    days: 90,
    alt: "Prabha, before and after, lost 9 kg in 90 days",
  },
  {
    src: "/transformations/wall/anita.jpg",
    before: "/transformations/wall/anita-before.jpg",
    after: "/transformations/wall/anita-after.jpg",
    name: "Anita",
    state: "Maharashtra",
    condition: "Thyroid",
    from: "61 kg",
    to: "56 kg",
    kg: "5 kg",
    days: 30,
    alt: "Anita, before and after, lost 5 kg in 30 days",
  },
] as const;
