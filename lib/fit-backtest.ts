/**
 * lib/fit-backtest.ts: PURE. The back-test behind the owner's pick of the fit
 * rule (QZ-02). scripts/backtest-fit.mjs is the command that runs it.
 *
 * It takes the Leads sheet as CSV text (File, Download, CSV in Google Sheets)
 * and counts, for every version of the rule in lib/ideal-client.ts
 * (FIT_RULES), how many PEOPLE it marks as fit: among the women who paid for
 * the programme, among the known no-shows, and among everyone else. It reads
 * no network, no sheet and no environment: only the text it is handed.
 *
 * WHAT IT MAY PRINT. Counts, the names of this file's own groups, the names
 * of the rules, reason codes, and the labels typed in this repo (band names,
 * the quiz's timing options). It never copies a cell out of the file: not a
 * name, a phone, an email, a city or an answer. With `rows` on, each person
 * is "Lead 1", "Lead 2", in sheet order. A test runs the command on a made-up
 * file and fails if any identifying value from that file reaches the output.
 *
 * PEOPLE, NOT ROWS. One woman is often several rows (the quiz, a retake, a
 * payment), with her phone on one and her email on another. Rows that share a
 * phone or an email are one person, as on the desk (lib/metrics.ts). Her
 * answers are the newest non-empty value of each, and test identities are left
 * out by the desk's own rule (isTestIdentity).
 *
 * THE GROUPS.
 *  - payers: a programme sale on any of her rows (isWonRow in lib/metrics.ts).
 *  - known no-shows: "Showed" is N on a row, never Y, and she did not pay.
 *  - everyone else.
 * A person whose rows hold no budget, timing, decision or partner answer is
 * counted as "no answers" and is NOT counted as failing: none of the clients
 * who had paid by 2-Dec-2026 took this quiz, so most payers are expected to
 * land there. A city alone does not count as an answer, because rows from
 * other entry points store one.
 *
 * THE LEAD SCORE TIERS (QZ-05, 9-Dec-2026). The same run also counts, for the
 * people with answers, which tier each lands in before and after the tier
 * cut-offs were re-based on the real top score (lib/lead-scoring.ts). Her
 * answers are scored here, in memory, on today's table, and tiered twice:
 * with the cut-offs used until that date and with today's. Beside that it
 * counts the score stored on her row at the time, tiered as it was then.
 * Nothing is written anywhere and no stored row is rescored: this is the
 * table the owner picks TIER_SHARES from. Only counts are printed, never a
 * person's score.
 */
import { budgetBand, type BudgetBand } from "./budget-bands.ts";
import { EXPLORING_ANSWER } from "./decode-gate.ts";
import {
  ACTIVE_FIT_RULE,
  FIT_RULES,
  IDEAL_ANSWER_HEADERS,
  TIMING_THIS_MONTH,
  TIMING_THIS_WEEK,
  idealClientVerdict,
  type FitRuleName,
  type IdealAnswers,
  type IdealReason,
} from "./ideal-client.ts";
import {
  MAX_SCORE,
  PREVIOUS_TIER_CUTOFFS,
  TIER_CUTOFFS,
  scoreLead,
  tierFor,
  toLeadAnswers,
  type LeadTier,
} from "./lead-scoring.ts";
import { identityKeys, isTestIdentity, isWonRow } from "./metrics.ts";

/** A small RFC 4180 reader: quoted cells, doubled quotes, commas and line breaks inside quotes, CRLF, a leading BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export type BacktestGroup = "payers" | "no_shows" | "everyone_else";
export const BACKTEST_GROUPS: readonly BacktestGroup[] = ["payers", "no_shows", "everyone_else"];
const GROUP_LABEL: Record<BacktestGroup, string> = {
  payers: "Payers (a programme sale on her row)",
  no_shows: "Known no-shows (Showed = N, never Y, did not pay)",
  everyone_else: "Everyone else",
};

export const FIT_RULE_NAMES = Object.keys(FIT_RULES) as FitRuleName[];

/** The timing answers the tally names. Anything else, or blank, is "other". */
const TIMING_LABELS = [TIMING_THIS_WEEK, TIMING_THIS_MONTH, "In a month or two", EXPLORING_ANSWER] as const;
type TimingKey = (typeof TIMING_LABELS)[number] | "other";
const TIMING_KEYS: readonly TimingKey[] = [...TIMING_LABELS, "other"];
const BAND_KEYS: readonly BudgetBand[] = ["high", "mid", "low", "decide", "none", "unknown"];

// ── The lead score tiers (QZ-05) ────────────────────────────────────────────

const TIER_KEYS: readonly LeadTier[] = ["Best", "Average", "Worst"];
/** A stored score's tier, or "none" when her rows hold no score. */
type StoredTierKey = LeadTier | "none";
const STORED_TIER_KEYS: readonly StoredTierKey[] = [...TIER_KEYS, "none"];
const STORED_TIER_LABEL: Record<StoredTierKey, string> = {
  Best: "Best", Average: "Average", Worst: "Worst", none: "no score stored",
};

/** The spread is counted in steps this wide, from 0 up to the top score. */
const SPREAD_STEP = 5;
/** One label per step, built from the top score, so the list follows the table. */
export const SPREAD_KEYS: readonly string[] = Array.from({ length: Math.floor(MAX_SCORE / SPREAD_STEP) + 1 }, (_, i) => {
  const from = i * SPREAD_STEP;
  const to = Math.min(from + SPREAD_STEP - 1, MAX_SCORE);
  return from === to ? String(from) : `${from} to ${to}`;
});
const spreadKey = (score: number): string => SPREAD_KEYS[Math.min(Math.floor(score / SPREAD_STEP), SPREAD_KEYS.length - 1)];

/**
 * The quiz answers the lead score reads beyond the fit rule's three, keyed by
 * the quiz's question id (what toLeadAnswers expects), each under the header
 * /api/quiz-lead writes it to.
 */
const SCORE_ANSWER_HEADERS = {
  diagnosis: "Diagnosis",
  stuck: "Struggle Duration",
  pattern: "Biggest Challenge",
  tried: "Tried Before",
} as const;
type ScoreAnswerKey = keyof typeof SCORE_ANSWER_HEADERS;
const SCORE_ANSWER_KEYS = Object.keys(SCORE_ANSWER_HEADERS) as ScoreAnswerKey[];
/** The score the quiz stored on her row when she took it. */
const STORED_SCORE_HEADER = "Lead Score";

/** A stored score is a whole positive number; anything else is no score. */
const storedScore = (v: string): number | null => {
  const n = Number.parseInt(v.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

export type GroupCounts = {
  people: number;
  /** No budget, timing, decision or partner answer on any of her rows. Not a fail. */
  noAnswers: number;
  withAnswers: number;
  /** Of those with answers, how many each rule marks fit. */
  fit: Record<FitRuleName, number>;
  /** Of those with answers, by budget band. */
  bands: Record<BudgetBand, number>;
  /** Of those with answers, by timing answer. */
  timing: Record<TimingKey, number>;
  /** Of those with answers: her answers scored on today's table, tiered with the cut-offs used until QZ-05. */
  tiersBefore: Record<LeadTier, number>;
  /** The same scores, tiered with today's cut-offs. */
  tiersAfter: Record<LeadTier, number>;
  /** The same scores, in steps (SPREAD_KEYS). */
  spread: Record<string, number>;
  /** Of those with answers: the score stored on her row, tiered with the cut-offs used until QZ-05. */
  storedTiers: Record<StoredTierKey, number>;
};

export type BacktestLine = {
  /** 1-based, in the order her first row appears in the file. */
  lead: number;
  group: BacktestGroup;
  hasAnswers: boolean;
  /** Per rule: fit, and the codes of the checks she failed. */
  verdicts: Record<FitRuleName, { fit: boolean; reasons: IdealReason[] }>;
};

export type BacktestResult = {
  dataRows: number;
  testRowsLeftOut: number;
  people: number;
  /** Headers the file does not have. Header names only. */
  missingHeaders: string[];
  groups: Record<BacktestGroup, GroupCounts>;
  all: GroupCounts;
  lines: BacktestLine[];
};

/** Headers read. The first three only group rows into people and drop test rows; they are never printed. */
const IDENTITY_HEADERS = { name: "Name", phone: "Phone", email: "Email" } as const;
const OUTCOME_HEADERS = { paidAmount: "Paid Amount", programmeValue: "Programme Value", closedAmt: "Closed ₹", showed: "Showed" } as const;

const amount = (v: string): number | null => {
  const cleaned = v.replace(/[^\d.]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
};

const emptyCounts = (): GroupCounts => ({
  people: 0,
  noAnswers: 0,
  withAnswers: 0,
  fit: Object.fromEntries(FIT_RULE_NAMES.map((r) => [r, 0])) as Record<FitRuleName, number>,
  bands: Object.fromEntries(BAND_KEYS.map((b) => [b, 0])) as Record<BudgetBand, number>,
  timing: Object.fromEntries(TIMING_KEYS.map((k) => [k, 0])) as Record<TimingKey, number>,
  tiersBefore: Object.fromEntries(TIER_KEYS.map((k) => [k, 0])) as Record<LeadTier, number>,
  tiersAfter: Object.fromEntries(TIER_KEYS.map((k) => [k, 0])) as Record<LeadTier, number>,
  spread: Object.fromEntries(SPREAD_KEYS.map((k) => [k, 0])),
  storedTiers: Object.fromEntries(STORED_TIER_KEYS.map((k) => [k, 0])) as Record<StoredTierKey, number>,
});

/** `table`: the parsed CSV, header row first. */
export function backtestFit(table: string[][]): BacktestResult {
  const header = (table[0] ?? []).map((h) => String(h ?? "").trim());
  // Rightmost occurrence: several headers exist twice from older layouts.
  const col = (title: string) => header.lastIndexOf(title);
  const wanted = [
    ...Object.values(IDENTITY_HEADERS), ...Object.values(IDEAL_ANSWER_HEADERS), ...Object.values(OUTCOME_HEADERS),
    ...Object.values(SCORE_ANSWER_HEADERS), STORED_SCORE_HEADER,
  ];
  const missingHeaders = wanted.filter((h) => col(h) < 0);
  const scoreCols = Object.fromEntries(SCORE_ANSWER_KEYS.map((k) => [k, col(SCORE_ANSWER_HEADERS[k])])) as Record<ScoreAnswerKey, number>;
  const storedScoreCol = col(STORED_SCORE_HEADER);

  const C = {
    name: col(IDENTITY_HEADERS.name), phone: col(IDENTITY_HEADERS.phone), email: col(IDENTITY_HEADERS.email),
    budget: col(IDEAL_ANSWER_HEADERS.budget), timing: col(IDEAL_ANSWER_HEADERS.timing), city: col(IDEAL_ANSWER_HEADERS.city),
    decisionMaker: col(IDEAL_ANSWER_HEADERS.decisionMaker), partnerOnCall: col(IDEAL_ANSWER_HEADERS.partnerOnCall),
    paidAmount: col(OUTCOME_HEADERS.paidAmount), programmeValue: col(OUTCOME_HEADERS.programmeValue),
    closedAmt: col(OUTCOME_HEADERS.closedAmt), showed: col(OUTCOME_HEADERS.showed),
  };
  const cell = (r: string[], i: number) => (i >= 0 ? String(r[i] ?? "").trim() : "");

  type Row = {
    order: number; keys: string[]; answers: IdealAnswers; won: boolean; showed: string;
    scoreAnswers: Record<ScoreAnswerKey, string>; stored: number | null;
  };
  const rows: Row[] = [];
  let dataRows = 0;
  let testRowsLeftOut = 0;
  for (let i = 1; i < table.length; i++) {
    const r = table[i] ?? [];
    if (!r.some((c) => String(c ?? "").trim() !== "")) continue;
    dataRows++;
    const who = { name: cell(r, C.name), phone: cell(r, C.phone), email: cell(r, C.email) };
    if (isTestIdentity(who)) { testRowsLeftOut++; continue; }
    rows.push({
      order: i,
      keys: identityKeys(who),
      answers: {
        budget: cell(r, C.budget), timing: cell(r, C.timing), city: cell(r, C.city),
        decisionMaker: cell(r, C.decisionMaker), partnerOnCall: cell(r, C.partnerOnCall),
      },
      won: isWonRow({
        closedAmt: amount(cell(r, C.closedAmt)),
        paidAmount: amount(cell(r, C.paidAmount)),
        programmeValue: amount(cell(r, C.programmeValue)),
      }),
      showed: cell(r, C.showed).toUpperCase(),
      scoreAnswers: Object.fromEntries(SCORE_ANSWER_KEYS.map((k) => [k, cell(r, scoreCols[k])])) as Record<ScoreAnswerKey, string>,
      stored: storedScore(cell(r, storedScoreCol)),
    });
  }

  // Rows that share a phone or an email are one person (union-find).
  const parent = rows.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  const owner = new Map<string, number>();
  rows.forEach((row, i) => {
    for (const k of row.keys) {
      const j = owner.get(k);
      if (j === undefined) owner.set(k, i);
      else parent[find(i)] = find(j);
    }
  });
  const clusters = new Map<number, Row[]>();
  rows.forEach((row, i) => {
    const g = find(i);
    const list = clusters.get(g) ?? [];
    list.push(row);
    clusters.set(g, list);
  });
  // Sheet order of her first row, so "Lead 3" is the same person on every run.
  const people = [...clusters.values()].sort((a, b) => a[0].order - b[0].order);

  const groups = Object.fromEntries(BACKTEST_GROUPS.map((g) => [g, emptyCounts()])) as Record<BacktestGroup, GroupCounts>;
  const all = emptyCounts();
  const lines: BacktestLine[] = [];

  people.forEach((personRows, idx) => {
    // The newest non-empty value of each answer.
    const newest = (pick: (a: IdealAnswers) => string | undefined): string => {
      for (let k = personRows.length - 1; k >= 0; k--) {
        const v = String(pick(personRows[k].answers) ?? "").trim();
        if (v) return v;
      }
      return "";
    };
    const answers: IdealAnswers = {
      budget: newest((a) => a.budget), timing: newest((a) => a.timing), city: newest((a) => a.city),
      decisionMaker: newest((a) => a.decisionMaker), partnerOnCall: newest((a) => a.partnerOnCall),
    };
    const won = personRows.some((r) => r.won);
    const noShow = !won && personRows.some((r) => r.showed === "N") && !personRows.some((r) => r.showed === "Y");
    const group: BacktestGroup = won ? "payers" : noShow ? "no_shows" : "everyone_else";

    const verdicts = Object.fromEntries(
      FIT_RULE_NAMES.map((rule) => {
        const v = idealClientVerdict(answers, rule);
        return [rule, { fit: v.ideal, reasons: v.reasons }];
      }),
    ) as BacktestLine["verdicts"];
    // A city alone is not an answer: other entry points and the payment rows
    // store one, and judging a woman on her city and three blanks would count
    // her as a fail of a quiz she never took.
    const hasAnswers = !!(answers.budget || answers.timing || answers.decisionMaker || answers.partnerOnCall);

    const timing = answers.timing ?? "";
    const timingKey: TimingKey = (TIMING_LABELS as readonly string[]).includes(timing) ? (timing as TimingKey) : "other";

    // Her lead score from her answers, on today's table. Worked out here and
    // counted; never written back, and never printed for one person.
    const newestScoreAnswer = (k: ScoreAnswerKey): string => {
      for (let n = personRows.length - 1; n >= 0; n--) if (personRows[n].scoreAnswers[k]) return personRows[n].scoreAnswers[k];
      return "";
    };
    const scoreToday = scoreLead(toLeadAnswers({
      budget: answers.budget, timing: answers.timing, city: answers.city,
      ...Object.fromEntries(SCORE_ANSWER_KEYS.map((k) => [k, newestScoreAnswer(k)])),
    })).score;
    // The newest score stored on her rows, as the quiz wrote it at the time.
    let stored: number | null = null;
    for (let n = personRows.length - 1; n >= 0 && stored === null; n--) stored = personRows[n].stored;
    const storedKey: StoredTierKey = stored === null ? "none" : tierFor(stored, PREVIOUS_TIER_CUTOFFS);

    for (const counts of [groups[group], all]) {
      counts.people++;
      if (!hasAnswers) { counts.noAnswers++; continue; }
      counts.withAnswers++;
      for (const rule of FIT_RULE_NAMES) if (verdicts[rule].fit) counts.fit[rule]++;
      counts.bands[budgetBand(answers.budget)]++;
      counts.timing[timingKey]++;
      counts.tiersBefore[tierFor(scoreToday, PREVIOUS_TIER_CUTOFFS)]++;
      counts.tiersAfter[tierFor(scoreToday, TIER_CUTOFFS)]++;
      counts.spread[spreadKey(scoreToday)]++;
      counts.storedTiers[storedKey]++;
    }
    lines.push({ lead: idx + 1, group, hasAnswers, verdicts });
  });

  return { dataRows, testRowsLeftOut, people: people.length, missingHeaders, groups, all, lines };
}

const pct = (n: number, of: number): string => (of > 0 ? `${Math.round((n / of) * 100)}%` : "n/a");

/** The printout. Built only from the result above, so it can hold nothing the result does not. */
export function formatBacktest(result: BacktestResult, opts: { rows?: boolean } = {}): string {
  const out: string[] = [];
  out.push("Fit rule back-test (QZ-02). Counts of people, never rows. No names, phones, emails or cities are printed.");
  out.push("");
  out.push(`Rows with data: ${result.dataRows}. Test rows left out: ${result.testRowsLeftOut}. People: ${result.people}.`);
  if (result.missingHeaders.length) {
    out.push(`Columns this file does not have (read as blank): ${result.missingHeaders.join(", ")}.`);
  }
  out.push("");
  out.push("The rules compared:");
  for (const rule of FIT_RULE_NAMES) {
    out.push(`  ${rule}${rule === ACTIVE_FIT_RULE ? " (the one in use now)" : ""}: ${FIT_RULES[rule].label}`);
  }

  const block = (title: string, c: GroupCounts) => {
    out.push("");
    out.push(`${title}: ${c.people} people`);
    out.push(`  no quiz answers on her rows (not counted as a fail): ${c.noAnswers}`);
    out.push(`  with answers: ${c.withAnswers}`);
    for (const rule of FIT_RULE_NAMES) {
      out.push(`    ${rule}: ${c.fit[rule]} fit, ${c.withAnswers - c.fit[rule]} not fit (${pct(c.fit[rule], c.withAnswers)} of those with answers)`);
    }
  };
  for (const g of BACKTEST_GROUPS) block(GROUP_LABEL[g], result.groups[g]);
  block("All leads", result.all);

  out.push("");
  out.push("Share of ALL people each rule passes (people with no answers can never pass):");
  for (const rule of FIT_RULE_NAMES) {
    out.push(`  ${rule}: ${result.all.fit[rule]} of ${result.all.people} (${pct(result.all.fit[rule], result.all.people)})`);
  }

  const tally = <K extends string>(title: string, keys: readonly K[], read: (c: GroupCounts) => Record<K, number>) => {
    out.push("");
    out.push(`${title} (people with answers; payers / known no-shows / everyone else):`);
    for (const k of keys) {
      const [p, n, e] = BACKTEST_GROUPS.map((g) => read(result.groups[g])[k]);
      out.push(`  ${k}: ${p} / ${n} / ${e}`);
    }
  };
  tally("Budget band", BAND_KEYS, (c) => c.bands);
  tally("Timing answer", TIMING_KEYS, (c) => c.timing);

  // The lead score tiers (QZ-05): the before and after the owner picks from.
  const triple = (read: (c: GroupCounts) => number): string => BACKTEST_GROUPS.map((g) => read(result.groups[g])).join(" / ");
  const marks = (c: { best: number; average: number }): string => `Best from ${c.best}, Average from ${c.average}`;
  out.push("");
  out.push(`Lead score tiers (QZ-05). People with answers, each scored from her answers on today's table. The top score is ${MAX_SCORE}.`);
  out.push("Each line: payers / known no-shows / everyone else. Nothing is written back to the sheet.");
  out.push(`  Before (${marks(PREVIOUS_TIER_CUTOFFS)}):`);
  for (const k of TIER_KEYS) out.push(`    ${k}: ${triple((c) => c.tiersBefore[k])}`);
  out.push(`  After (${marks(TIER_CUTOFFS)}):`);
  for (const k of TIER_KEYS) out.push(`    ${k}: ${triple((c) => c.tiersAfter[k])}`);
  out.push(`  How those scores spread, in steps of ${SPREAD_STEP}:`);
  for (const k of SPREAD_KEYS) out.push(`    ${k}: ${triple((c) => c.spread[k])}`);
  out.push(`  The score stored on her row when she took the quiz, tiered as it was then (${marks(PREVIOUS_TIER_CUTOFFS)}):`);
  for (const k of STORED_TIER_KEYS) out.push(`    ${STORED_TIER_LABEL[k]}: ${triple((c) => c.storedTiers[k])}`);

  if (opts.rows) {
    out.push("");
    out.push("Each person (the number is her place in the file, nothing else):");
    for (const line of result.lines) {
      const verdicts = line.hasAnswers
        ? FIT_RULE_NAMES.map((rule) => {
            const v = line.verdicts[rule];
            return `${rule}=${v.fit ? "fit" : `not fit (${v.reasons.join(", ")})`}`;
          }).join("; ")
        : "no answers";
      out.push(`  Lead ${line.lead} [${line.group}]: ${verdicts}`);
    }
  }
  out.push("");
  return out.join("\n");
}
