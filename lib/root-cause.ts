/**
 * lib/root-cause.ts — PURE. The words and the shape of the Root Cause
 * consultation: a cover with what she told us, then five steps the owner
 * reveals one at a time on the call, made from her quiz answers, the numbers
 * on her blood report and the signs she feels.
 *
 *  1. The signs you live with   ticked live on the call
 *  2. Body and report           the body map, every marker against the lab's own range
 *  3. Your root cause map       each sign → the numbered root it comes from, each
 *                               root with its markers, then 1 + 2 + … = the handbrake
 *  4. Why it has not worked     what she tried, and why it did not hold
 *  5. The way out               the three pillars, what and why only
 *
 * RED OR GREEN COMES FROM THE LAB'S RANGE: statusOf compares her value with
 * the low and high printed on her own report. Nothing here guesses a range.
 *
 * WHAT IT NEVER SAYS: no diagnosis, no medicine or dose, no diet or
 * supplement, no price. The page shows what is wrong and why; the programme
 * is the how. Her own money answer is on the owner's call sheet and nowhere
 * else in the flow (28-Dec-2026).
 *
 * Nothing here reads, sends or stores anything.
 */
import { BUDGET_RANGES } from "./budget-answers.ts";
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

/** The order her roots are numbered in on the map: the thyroid first. */
const ROOT_ORDER: RootId[] = ["thyroid", "energy", "sugar", "hormone", "inflam", "fats"];

/** What each root does to her weight, in her words. */
const WHY: Record<Exclude<RootId, "other">, string> = {
  thyroid: "Your thyroid is running slow, so your body burns less. That is why eating less has stopped moving the weight.",
  energy: "Your body is short on the raw materials it needs to make energy and to run the thyroid. You feel drained, and the thyroid can't work at full speed.",
  sugar: "Your body is struggling to handle sugar. It stores fat more easily, mostly around the belly, and the cravings keep coming.",
  hormone: "Your hormones are shifting. Hormone changes and the thyroid often pull the weight up together.",
  inflam: "Inflammation and stress keep the body in protect mode. It holds on to weight and water.",
  fats: "Raised blood fats are a sign the metabolism has slowed. More dieting doesn't fix this; fixing the root does.",
};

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

// ── Her money answer ─────────────────────────────────────────────────────────

/** Her answer to the quiz's money question, word for word, as one line for the
 *  owner. Any answer that is not one of the three ranges is quoted; "" when
 *  she has none. */
export function moneyLine(a: LeadAnswers | null | undefined): string {
  const said = String(a?.budget ?? "").trim();
  if (!said) return "";
  return BUDGET_RANGES.includes(said) ? `She said she can invest: ${said}.` : `Her money answer: “${said}”.`;
}

// ── The flow ─────────────────────────────────────────────────────────────────

/** A chip on a root card: a marker outside its range, or something she told us. */
export type MapTag = { label: string; dir: "low" | "high" | null };
/** One numbered root on the map: its markers, why it holds the weight, and the signs it is behind. */
export type MapRoot = { id: Exclude<RootId, "other">; n: number; name: string; color: string; why: string; tags: MapTag[]; feels: string[] };
export type MarkerRow = Marker & { status: MarkerStatus };
export type ReportState = "none" | "waiting" | "read";
/** One place on the body map: flagged when it is one of her roots, ok when her report shows it in range. */
export type BodyZone = { id: Exclude<RootId, "other">; name: string; status: "flag" | "ok" | "none"; detail: string };

export type RootCauseFlow = {
  name: string;
  facts: { label: string; value: string }[];
  symptoms: { label: string; on: boolean; roots: RootId[] }[];
  report: { state: ReportState; bad: number; total: number; groups: { root: RootId; rows: MarkerRow[] }[] };
  /** The roots she has, in map order: from her report when it is read, else from her answers. */
  roots: RootId[];
  zones: BodyZone[];
  /** The numbered root cards of the map; empty when neither her report nor her answers show one. */
  map: MapRoot[];
  /** The ticked signs, each with the numbers of the map roots it is linked with. */
  felt: { label: string; nums: number[] }[];
  /** The line the map ends on when it has no roots. */
  verdict: string;
  pairs: [string, string][];
  pillars: { name: string; text: string }[];
  /** For the owner only, never printed: what to ask and do on the call. */
  callSheet: string[];
};

/** The roots her answers alone show, used until her report is read. */
function answerRoots(a: LeadAnswers): { id: Exclude<RootId, "other">; why: string; tag: string }[] {
  const out: { id: Exclude<RootId, "other">; why: string; tag: string }[] = [];
  const d = a.diagnosis ?? "";
  if (d === "Yes, hypothyroid and on medication") {
    out.push({ id: "thyroid", why: "The tablet brings the report into range. It does not always move the weight, because the body around the thyroid still runs slow.", tag: "on medication" });
  } else if (d === "Yes, hypothyroid but not on medication") {
    out.push({ id: "thyroid", why: "The thyroid is running slow and the plan has not been built around it. Your doctor decides on medication.", tag: "diagnosed" });
  } else if (d === "Not tested, but I think so") {
    out.push({ id: "thyroid", why: "Your answers match the pattern. A blood report shows the full picture.", tag: "not tested yet" });
  }
  if (a.age === "41 to 50" || a.age === "Over 50") {
    out.push({ id: "hormone", why: "After 40, thyroid and hormone changes often overlap and pull the weight up together.", tag: a.age });
  }
  return out;
}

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
    { label: "What happens", value: a.pattern ? `“${a.pattern}”` : "" },
    { label: "Stuck for", value: a.stuck ?? "" },
    { label: "You want to lose", value: a.goal ?? "" },
    { label: "Your thyroid", value: a.diagnosis ?? "" },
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
  const groupOrder: RootId[] = [...ROOT_ORDER, "other"];
  const groups = groupOrder
    .filter((r) => byRoot.has(r))
    .map((r) => ({ root: r, rows: [...(byRoot.get(r) ?? [])].sort((x, y) => Number(x.status === "ok") - Number(y.status === "ok")) }));
  const reportState: ReportState = rows.length ? "read" : input.reportState ?? "none";

  // The map: her report's roots when it is read, else what her answers show.
  const feels = new Set(input.feels ?? []);
  const ticked = SYMPTOMS.filter((x) => feels.has(x.label));
  const cards: Omit<MapRoot, "n" | "feels">[] = bad.length
    ? ROOT_ORDER.filter((r): r is Exclude<RootId, "other"> => r !== "other" && bad.some((m) => rootOfMarker(m.name) === r)).map((id) => ({
        id, name: ROOTS[id].name, color: ROOTS[id].color, why: WHY[id],
        tags: bad.filter((m) => rootOfMarker(m.name) === id).map((m) => ({ label: `${m.name} ${m.value}`, dir: m.status === "low" ? ("low" as const) : ("high" as const) })),
      }))
    : answerRoots(a).map((x) => ({ id: x.id, name: ROOTS[x.id].name, color: ROOTS[x.id].color, why: x.why, tags: [{ label: `You told me: ${x.tag}`, dir: null }] }));
  const map: MapRoot[] = cards.map((c, i) => ({ ...c, n: i + 1, feels: ticked.filter((x) => x.roots.includes(c.id)).map((x) => x.label) }));
  const roots: RootId[] = bad.length ? groupOrder.filter((r) => bad.some((m) => rootOfMarker(m.name) === r)) : map.map((c) => c.id);
  const felt = ticked.map((x) => ({ label: x.label, nums: map.filter((c) => x.roots.includes(c.id)).map((c) => c.n) }));

  const zoneNames: Record<BodyZone["id"], string> = {
    thyroid: "Thyroid", energy: "Iron and vitamins", fats: "Liver and blood fats",
    sugar: "Sugar and insulin", hormone: "Hormones", inflam: "Inflammation",
  };
  const zones: BodyZone[] = (Object.keys(zoneNames) as BodyZone["id"][]).map((id) => {
    const mine = rows.filter((m) => rootOfMarker(m.name) === id);
    const off = mine.filter((m) => m.status !== "ok");
    if (roots.includes(id)) {
      const told = map.find((c) => c.id === id)?.tags[0]?.label ?? "";
      return { id, name: zoneNames[id], status: "flag", detail: off.length ? off.slice(0, 2).map((m) => m.name).join(", ") : told.replace(/^You told me: /, "") };
    }
    return mine.length ? { id, name: zoneNames[id], status: "ok", detail: "" } : { id, name: zoneNames[id], status: "none", detail: "" };
  });

  const verdict = "Not willpower. A plan that was never built around your thyroid.";

  const pairs: [string, string][] = [["Eating less", "Your body reads it as a shortage and burns even less."]];
  if (a.tried && a.tried !== "No, never") pairs.push(["The help you paid for", "It treated the weight, not the root, so the result did not hold."]);
  if (a.tried === "No, never") pairs.push(["Doing it on your own", "Without a plan built for the thyroid, the body keeps winning."]);
  if (a.pattern === "It comes off, then comes straight back") pairs.push(["Quick diets", "The weight came back because the root was never touched."]);
  if (a.pattern === "I lose motivation on my own") pairs.push(["Doing it alone", "Without someone checking in, every busy week breaks the routine."]);
  if (roots.includes("energy")) pairs.push(["Pushing harder in workouts", "On an empty tank, it brings tiredness, not fat loss."]);
  if (roots.includes("sugar")) pairs.push(["Cutting out food", "With insulin high, the cravings come back stronger."]);

  const symptoms = SYMPTOMS.map((s) => ({ label: s.label, on: feels.has(s.label), roots: s.roots.filter((r) => roots.includes(r)) }));

  const ask: Partial<Record<RootId, string>> = {
    energy: "“Do your legs feel heavy when you climb stairs, or do you get breathless quickly?”",
    thyroid: "“Do your hands and feet feel cold even when others are fine?”",
    sugar: "“Do you feel sleepy or crave something sweet about an hour after lunch?”",
    inflam: "“Do you wake up stiff or with body pain, even after a full night's sleep?”",
    hormone: "“Have your periods or your sleep changed in the last year or two?”",
    fats: "“Has anyone in your family had high cholesterol or heart trouble?”",
  };
  const money = moneyLine(a);
  const callSheet = [
    reportState === "read"
      ? "Open her original report in a second tab. If she asks about any number, show it on her report. Never answer a number from memory."
      : reportState === "waiting"
        ? "Her report has come in but is not read yet. Open it before the call; never answer a number from memory."
        : "No report yet. Do not talk about any number. Ask her to send it after the call.",
    "Probing first, with no screen. Share at the Flash Back.",
    "Step 1: ask yes or no for each sign and tap it live. Let her count them.",
    ...map.flatMap((c) => (ask[c.id] ? [`Step 3, ${c.name}: ask ${ask[c.id]}`] : [])),
    "Step 3: point to each sign, then to the numbered box it comes from. End on the bar and read it in one breath.",
    "Then ask, “In your own words, why is your weight stuck?” Let her say it back.",
    "Before step 4, show nothing: ask, “What happens if this goes on for 3 more years?” and wait.",
    ...(money ? [money] : []),
    "Stop sharing after step 5. Deliverables and the investment face to face.",
  ];

  return {
    name,
    facts,
    symptoms,
    report: { state: reportState, bad: bad.length, total: rows.length, groups },
    roots,
    zones,
    map,
    felt,
    verdict,
    pairs,
    pillars: [
      { name: "Fix the Root", text: "Release the handbrake first: the thyroid and everything that feeds it." },
      { name: "Fuel the Body", text: "Indian home food that supports your thyroid. No starving, no guilt." },
      { name: "Flow into Fitness", text: "Joint-friendly movement that builds energy instead of draining it." },
    ],
    callSheet,
  };
}
