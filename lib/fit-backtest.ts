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
});

/** `table`: the parsed CSV, header row first. */
export function backtestFit(table: string[][]): BacktestResult {
  const header = (table[0] ?? []).map((h) => String(h ?? "").trim());
  // Rightmost occurrence: several headers exist twice from older layouts.
  const col = (title: string) => header.lastIndexOf(title);
  const wanted = [...Object.values(IDENTITY_HEADERS), ...Object.values(IDEAL_ANSWER_HEADERS), ...Object.values(OUTCOME_HEADERS)];
  const missingHeaders = wanted.filter((h) => col(h) < 0);

  const C = {
    name: col(IDENTITY_HEADERS.name), phone: col(IDENTITY_HEADERS.phone), email: col(IDENTITY_HEADERS.email),
    budget: col(IDEAL_ANSWER_HEADERS.budget), timing: col(IDEAL_ANSWER_HEADERS.timing), city: col(IDEAL_ANSWER_HEADERS.city),
    decisionMaker: col(IDEAL_ANSWER_HEADERS.decisionMaker), partnerOnCall: col(IDEAL_ANSWER_HEADERS.partnerOnCall),
    paidAmount: col(OUTCOME_HEADERS.paidAmount), programmeValue: col(OUTCOME_HEADERS.programmeValue),
    closedAmt: col(OUTCOME_HEADERS.closedAmt), showed: col(OUTCOME_HEADERS.showed),
  };
  const cell = (r: string[], i: number) => (i >= 0 ? String(r[i] ?? "").trim() : "");

  type Row = { order: number; keys: string[]; answers: IdealAnswers; won: boolean; showed: string };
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
    for (const counts of [groups[group], all]) {
      counts.people++;
      if (!hasAnswers) { counts.noAnswers++; continue; }
      counts.withAnswers++;
      for (const rule of FIT_RULE_NAMES) if (verdicts[rule].fit) counts.fit[rule]++;
      counts.bands[budgetBand(answers.budget)]++;
      counts.timing[timingKey]++;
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
