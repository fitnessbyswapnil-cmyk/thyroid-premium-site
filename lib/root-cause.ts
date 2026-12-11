/**
 * lib/root-cause.ts — PURE. The words and the shape of the Root Cause
 * consultation: eight steps the owner reveals one at a time on the call, made
 * from her quiz answers, the numbers on her blood report and the signs she
 * feels.
 *
 *  1. Where you are today      her quiz answers
 *  2. What your body says      the signs she feels (ticked live on the call)
 *  3. What your report shows   every marker against the lab's own range
 *  4. Connecting the dots      cause → effect, down to "the weight stays stuck"
 *  5. Your root cause          one line
 *  6. Why it has not worked    what she tried, and why it did not hold
 *  7. If nothing changes       6 months, 1 year, 3 years
 *  8. The way out              the three pillars, what and why only
 *
 * RED OR GREEN COMES FROM THE LAB'S RANGE: statusOf compares her value with
 * the low and high printed on her own report. Nothing here guesses a range.
 *
 * WHAT IT NEVER SAYS: no diagnosis, no medicine or dose, no diet or
 * supplement, no price. The page shows what is wrong and why; the programme
 * is the how.
 *
 * Nothing here reads, sends or stores anything.
 */
import type { LeadAnswers } from "./lead-score-100.ts";

export type RootId = "thyroid" | "energy" | "sugar" | "fats" | "inflam" | "hormone" | "other";

export const ROOTS: Record<RootId, { name: string; color: string }> = {
  thyroid: { name: "Slow thyroid engine", color: "#B01030" },
  energy: { name: "Empty energy tank", color: "#C46A12" },
  sugar: { name: "Fat-storing mode", color: "#7A3FA0" },
  fats: { name: "Slowed-down metabolism", color: "#2F6E9E" },
  inflam: { name: "Inflammation and stress", color: "#2E7D4F" },
  hormone: { name: "Hormones shifting", color: "#A0436B" },
  other: { name: "Other things to check", color: "#6B5E55" },
};

/** The order the chain reads in: what feeds the thyroid comes before it. */
const CHAIN_ORDER: RootId[] = ["energy", "thyroid", "hormone", "sugar", "inflam", "fats"];

// ── Markers ──────────────────────────────────────────────────────────────────

/** One line of her report, exactly as printed: value, unit and the lab's range. */
export type Marker = { name: string; value: number; unit: string; low: number | null; high: number | null };
export type MarkerStatus = "low" | "high" | "ok";

/** Below, above or inside the lab's own range; null when the report gives no range. */
export function statusOf(m: Pick<Marker, "value" | "low" | "high">): MarkerStatus | null {
  if (!Number.isFinite(m.value)) return null;
  const low = Number.isFinite(m.low as number) ? (m.low as number) : null;
  const high = Number.isFinite(m.high as number) ? (m.high as number) : null;
  if (low === null && high === null) return null;
  if (low !== null && m.value < low) return "low";
  if (high !== null && m.value > high) return "high";
  return "ok";
}

/** Marker names as labs print them, matched loosely, mapped to a root. */
const MARKER_ROOTS: Array<[RegExp, RootId]> = [
  [/\b(tsh|t3|t4|thyroxine|triiodothyronine|anti[\s-]?tpo|tpo|anti[\s-]?tg|thyroglobulin)\b/i, "thyroid"],
  [/\b(ha?emoglobin|hb|ferritin|iron|tibc|transferrin|vitamin\s*d|25[\s-]?oh|vit\.?\s*d|b\s*12|cobalamin|folate|folic|calcium|magnesium|rbc|mcv|hematocrit|haematocrit|pcv)\b/i, "energy"],
  [/\b(glucose|sugar|hba1c|a1c|insulin|homa)\b/i, "sugar"],
  [/\b(cholesterol|ldl|hdl|vldl|triglyceride|triglycerides|lipid)\b/i, "fats"],
  [/\b(crp|hs[\s-]?crp|esr|uric|cortisol)\b/i, "inflam"],
  [/\b(prolactin|testosterone|lh|fsh|oestradiol|estradiol|progesterone|dhea|amh)\b/i, "hormone"],
];

export function rootOfMarker(name: string): RootId {
  for (const [re, root] of MARKER_ROOTS) if (re.test(name)) return root;
  return "other";
}

// ── What she feels ───────────────────────────────────────────────────────────

/** The signs she can tick, and the roots each one is often linked with. */
export const SYMPTOMS: ReadonlyArray<{ label: string; roots: RootId[] }> = [
  { label: "Tired all the time", roots: ["thyroid", "energy", "sugar"] },
  { label: "Hair fall", roots: ["thyroid", "energy", "hormone"] },
  { label: "Always feel cold", roots: ["thyroid", "energy"] },
  { label: "Brain fog", roots: ["thyroid", "energy"] },
  { label: "Low mood", roots: ["thyroid", "energy", "inflam"] },
  { label: "Bloating or constipation", roots: ["thyroid", "inflam"] },
  { label: "Puffy face or swelling", roots: ["thyroid", "inflam"] },
  { label: "Dry skin", roots: ["thyroid"] },
  { label: "Belly fat", roots: ["sugar", "hormone", "inflam"] },
  { label: "Sugar cravings", roots: ["sugar", "energy"] },
  { label: "Sleepy after meals", roots: ["sugar"] },
  { label: "Joint or body pain", roots: ["inflam", "energy"] },
  { label: "Poor sleep", roots: ["inflam", "hormone"] },
  { label: "Irregular or heavy periods", roots: ["hormone", "energy", "thyroid"] },
  { label: "Breathless on stairs", roots: ["energy"] },
];

// ── The flow ─────────────────────────────────────────────────────────────────

export type ChainNode = { root: RootId | null; title: string; text: string; tags: string[] };
export type MarkerRow = Marker & { status: MarkerStatus };
export type ReportState = "none" | "waiting" | "read";
/** One place on the body map: flagged when it is one of her roots, ok when her report shows it in range. */
export type BodyZone = { id: Exclude<RootId, "other">; name: string; status: "flag" | "ok" | "none"; detail: string };

export type RootCauseFlow = {
  name: string;
  facts: { label: string; value: string }[];
  symptoms: { label: string; on: boolean; roots: RootId[] }[];
  report: { state: ReportState; bad: number; total: number; groups: { root: RootId; rows: MarkerRow[] }[] };
  /** The roots she has, in chain order: from her report when it is read, else from her answers. */
  roots: RootId[];
  zones: BodyZone[];
  chain: ChainNode[][];
  tail: ChainNode[];
  verdict: string;
  pairs: [string, string][];
  future: [string, string][];
  pillars: { name: string; text: string }[];
  /** For the owner only, never printed: what to ask and do on the call. */
  callSheet: string[];
};

const MARKER_LINKS: Record<Exclude<RootId, "other">, (rows: MarkerRow[]) => { title: string; text: string }> = {
  energy: (rows) => ({
    title: rows.some((r) => /ferritin|iron|ha?emoglobin|\bhb\b/i.test(r.name)) ? "Low iron and nutrient stores" : "Low vitamin stores",
    text: "The thyroid needs iron and vitamins to make its hormone. With an empty tank, it can't work at full speed.",
  }),
  thyroid: (rows) => ({
    title: rows.some((r) => /tpo|tg|thyroglobulin/i.test(r.name)) ? "Slow thyroid, with the immune system reacting to it" : "Slow thyroid",
    text: "Less active thyroid hormone reaches your cells, so every cell burns less energy.",
  }),
  hormone: () => ({ title: "Hormones out of range", text: "Hormone shifts and the thyroid pull the weight up together." }),
  sugar: () => ({ title: "Insulin stays high", text: "High insulin locks fat in storage and keeps the cravings coming." }),
  inflam: () => ({ title: "Inflammation is up", text: "The body goes into protect mode and holds on to weight and water." }),
  fats: () => ({ title: "Blood fats rising", text: "A sign the whole metabolism has slowed down." }),
};

/** The chain from her answers alone, used until her report is read. */
function answerLinks(a: LeadAnswers): ChainNode[] {
  const out: ChainNode[] = [];
  const d = a.diagnosis ?? "";
  if (d === "Yes, hypothyroid and on medication") {
    out.push({ root: "thyroid", title: "Thyroid on a tablet", text: "The tablet brings the report into range. It does not always move the weight.", tags: ["You told me: on medication"] });
  } else if (d === "Yes, hypothyroid but not on medication") {
    out.push({ root: "thyroid", title: "Slow thyroid, nothing supporting it yet", text: "The thyroid is running slow and the plan has not been built around it. Your doctor decides on medication.", tags: ["You told me: diagnosed"] });
  } else if (d === "Not tested, but I think so") {
    out.push({ root: "thyroid", title: "Thyroid signs, not yet tested", text: "Your answers match the pattern. A blood report shows the full picture.", tags: ["You told me: not tested yet"] });
  }
  if (a.age === "41 to 50" || a.age === "Over 50") {
    out.push({ root: "hormone", title: "Hormones shifting after 40", text: "After 40, thyroid and hormone changes often overlap and pull the weight up together.", tags: [`You told me: ${a.age}`] });
  }
  return out;
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const listOf = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");

export function buildFlow(input: {
  name: string;
  answers: LeadAnswers | null | undefined;
  markers?: Marker[];
  /** Report state when no markers are given: "waiting" when she has sent one that is not read yet. */
  reportState?: ReportState;
  feels?: string[];
}): RootCauseFlow {
  const a = input.answers ?? {};
  const name = input.name.trim() || "You";

  const facts = [
    { label: "You want to lose", value: a.goal ?? "" },
    { label: "Stuck for", value: a.stuck ?? "" },
    { label: "What happens", value: a.pattern ? `“${a.pattern}”` : "" },
    { label: "Your thyroid", value: a.diagnosis ?? "" },
    { label: "Tried before", value: a.tried === "No, never" ? "No coach or programme yet" : a.tried ? "Paid for help before" : "" },
  ].filter((f) => f.value);

  // The report: every marker with a status, grouped by root.
  const rows: MarkerRow[] = (input.markers ?? [])
    .map((m) => ({ ...m, status: statusOf(m) }))
    .filter((m): m is MarkerRow => m.status !== null);
  const bad = rows.filter((m) => m.status !== "ok");
  const byRoot = new Map<RootId, MarkerRow[]>();
  for (const m of rows) {
    const r = rootOfMarker(m.name);
    byRoot.set(r, [...(byRoot.get(r) ?? []), m]);
  }
  const groupOrder: RootId[] = [...CHAIN_ORDER, "other"];
  const groups = groupOrder
    .filter((r) => byRoot.has(r))
    .map((r) => ({ root: r, rows: [...(byRoot.get(r) ?? [])].sort((x, y) => Number(x.status === "ok") - Number(y.status === "ok")) }));
  const reportState: ReportState = rows.length ? "read" : input.reportState ?? "none";

  // The chain: her report's roots when it is read, else what her answers show.
  let chain: ChainNode[][] = [];
  let roots: RootId[];
  if (bad.length) {
    roots = groupOrder.filter((r) => bad.some((m) => rootOfMarker(m.name) === r));
    const nodes = roots
      .filter((r): r is Exclude<RootId, "other"> => r !== "other")
      .map((r) => {
        const mine = bad.filter((m) => rootOfMarker(m.name) === r);
        const link = MARKER_LINKS[r](mine);
        return { root: r, title: link.title, text: link.text, tags: mine.map((m) => `${m.name} ${m.value} ${m.status === "low" ? "↓" : "↑"}`) };
      });
    chain = nodes[0]?.root === "energy" && nodes.length > 1 ? [[nodes[0]], nodes.slice(1)] : [nodes];
  } else {
    const nodes = answerLinks(a);
    roots = nodes.map((n) => n.root).filter((r): r is RootId => r !== null);
    chain = nodes.length ? [nodes] : [];
  }

  const zoneNames: Record<BodyZone["id"], string> = {
    thyroid: "Thyroid", energy: "Iron and vitamins", fats: "Liver and blood fats",
    sugar: "Sugar and insulin", hormone: "Hormones", inflam: "Inflammation",
  };
  const zones: BodyZone[] = (Object.keys(zoneNames) as BodyZone["id"][]).map((id) => {
    const mine = rows.filter((m) => rootOfMarker(m.name) === id);
    const off = mine.filter((m) => m.status !== "ok");
    if (roots.includes(id)) {
      const told = chain.flat().find((n) => n.root === id)?.tags[0] ?? "";
      return { id, name: zoneNames[id], status: "flag", detail: off.length ? off.slice(0, 2).map((m) => m.name).join(", ") : told.replace(/^You told me: /, "") };
    }
    return mine.length ? { id, name: zoneNames[id], status: "ok", detail: "" } : { id, name: zoneNames[id], status: "none", detail: "" };
  });

  const stuckWords = a.stuck ? lower(a.stuck) : "so long";
  const tail: ChainNode[] = [
    { root: null, title: "Your body burns less, and stores more", text: "Every cell is running in low-power mode.", tags: [] },
    { root: null, title: "Eating less makes it save even more", text: "The body reads less food as a shortage and slows down further.", tags: [] },
    { root: null, title: `The weight stays stuck for ${stuckWords}`, text: "Not because of willpower. Because of what is happening inside.", tags: [] },
  ];

  const rootWords = roots.filter((r) => r !== "other").map((r) => ROOTS[r].name.toLowerCase());
  const verdict = bad.length && rootWords.length
    ? `Not willpower. Your ${listOf(rootWords)} ${rootWords.length > 1 ? "are" : "is"} pulling the handbrake on your metabolism.`
    : "Not willpower. A plan that was never built around your thyroid.";

  const pairs: [string, string][] = [["Eating less", "Your body reads it as a shortage and burns even less."]];
  if (a.tried && a.tried !== "No, never") pairs.push(["The help you paid for", "It treated the weight, not the root, so the result did not hold."]);
  if (a.tried === "No, never") pairs.push(["Doing it on your own", "Without a plan built for the thyroid, the body keeps winning."]);
  if (a.pattern === "It comes off, then comes straight back") pairs.push(["Quick diets", "The weight came back because the root was never touched."]);
  if (a.pattern === "I lose motivation on my own") pairs.push(["Doing it alone", "Without someone checking in, every busy week breaks the routine."]);
  if (roots.includes("energy")) pairs.push(["Pushing harder in workouts", "On an empty tank, it brings tiredness, not fat loss."]);
  if (roots.includes("sugar")) pairs.push(["Cutting out food", "With insulin high, the cravings come back stronger."]);

  const feels = new Set(input.feels ?? []);
  const symptoms = SYMPTOMS.map((s) => ({ label: s.label, on: feels.has(s.label), roots: s.roots.filter((r) => roots.includes(r)) }));

  const ask: Partial<Record<RootId, string>> = {
    energy: "“Do your legs feel heavy when you climb stairs, or do you get breathless quickly?”",
    thyroid: "“Do your hands and feet feel cold even when others are fine?”",
    sugar: "“Do you feel sleepy or crave something sweet about an hour after lunch?”",
    inflam: "“Do you wake up stiff or with body pain, even after a full night's sleep?”",
    hormone: "“Have your periods or your sleep changed in the last year or two?”",
    fats: "“Has anyone in your family had high cholesterol or heart trouble?”",
  };
  const callSheet = [
    reportState === "read"
      ? "Open her original report in a second tab. If she asks about any number, show it on her report. Never answer a number from memory."
      : reportState === "waiting"
        ? "Her report has come in but is not read yet. Open it before the call; never answer a number from memory."
        : "No report yet. Do not talk about any number. Ask her to send it after the call.",
    "Probing first, with no screen. Share at the Flash Back, steps 1 to 6.",
    "Step 2: ask yes or no for each sign and tap it live. Let her count them.",
    ...roots.flatMap((r) => (ask[r] ? [`Step 4, ${ROOTS[r].name}: ask ${ask[r]}`] : [])),
    "Step 4: point to each arrow and say it in one breath, top to bottom.",
    "Step 5: ask, “In your own words, why is your weight stuck?” Let her say it back.",
    "Step 7: don't read it. Ask, “What happens if this goes on for 3 more years?” and wait.",
    "Stop sharing after step 8. Pillars, deliverables and the investment face to face.",
  ];

  return {
    name,
    facts,
    symptoms,
    report: { state: reportState, bad: bad.length, total: rows.length, groups },
    roots,
    zones,
    chain,
    tail,
    verdict,
    pairs,
    future: [
      ["6 months", "The tiredness and the cravings stay. A few more kilos, slowly."],
      ["1 year", "Every diet feels harder than the last one, and the report keeps drifting."],
      ["3 years", "The weight and the tiredness start to feel like who you are. They don't have to be."],
    ],
    pillars: [
      { name: "Fix the Root", text: "Release the handbrake first: the thyroid and everything that feeds it." },
      { name: "Fuel the Body", text: "Indian home food that supports your thyroid. No starving, no guilt." },
      { name: "Flow into Fitness", text: "Joint-friendly movement that builds energy instead of draining it." },
    ],
    callSheet,
  };
}
