/**
 * The fit-rule back-test (lib/fit-backtest.ts, scripts/backtest-fit.mjs).
 * Run: `npm test`.
 *
 * Every row below is made up. No real lead, no real sheet, no network: the
 * command is run on a file this test writes to a temporary folder and removes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKTEST_GROUPS, FIT_RULE_NAMES, SPREAD_KEYS, backtestFit, formatBacktest, parseCsv } from "./fit-backtest.ts";
import { ACTIVE_FIT_RULE, FIT_RULES } from "./ideal-client.ts";
import { MAX_SCORE, PREVIOUS_TIER_CUTOFFS, TIER_CUTOFFS } from "./lead-scoring.ts";
import { isTestIdentity } from "./metrics.ts";

const SCRIPT = join(import.meta.dirname, "..", "scripts", "backtest-fit.mjs");

// CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05): the last five headers are new. The
// run also reads the answers the lead score uses and the score stored on her
// row. The made-up rows below stop at "Showed", so those cells read as blank
// for them; the tier tests further down fill them in.
const HEADER = [
  "Timestamp", "Lead ID", "Name", "Phone", "Email", "City", "Budget", "Timing",
  "Decision Maker", "Partner On Call", "Paid Amount", "Programme Value", "Closed ₹", "Showed",
  "Diagnosis", "Struggle Duration", "Biggest Challenge", "Tried Before", "Lead Score",
];
const ALONE = "Yes, I decide on my own";

/** Made-up people. The values that must never be printed are collected in SECRETS. */
const PAYER = ["2026-10-01T10:00:00Z", "dq_1_aaaaaa", "Asha Fixture", "9999900001", "asha@fixture.invalid", "Mumbai", "", "", "", "", "", "25000", "", "Y"];
const NO_SHOW = ["2026-10-02T10:00:00Z", "dq_2_bbbbbb", "Meera Fixture", "9999900002", "meera@fixture.invalid", "Pune", "I'll decide on the call", "This week", ALONE, "", "", "", "", "N"];
const OTHER = ["2026-10-03T10:00:00Z", "dq_3_cccccc", "Kavya Fixture", "9999900003", "kavya@fixture.invalid", "Nagpur", "₹15,000 to ₹20,000", "This month", ALONE, "", "", "", "", ""];
const THREE_ROWS = [HEADER, PAYER, NO_SHOW, OTHER];

const SECRETS = [
  "Asha", "Meera", "Kavya", "Fixture",
  "9999900001", "9999900002", "9999900003", "99999",
  "asha@", "meera@", "kavya@", "fixture.invalid", "@",
  "Mumbai", "Pune", "Nagpur",
  "dq_1", "dq_2", "dq_3",
];

const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const toCsv = (rows: string[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

function assertNoSecrets(output: string, extra: string[] = []) {
  for (const secret of [...SECRETS, ...extra]) {
    assert.ok(!output.includes(secret), `the output contains "${secret}"`);
  }
  assert.doesNotMatch(output, /\d{10}/, "nothing shaped like a phone number");
  assert.doesNotMatch(output, /[\w.+-]+@[\w-]+\.\w+/, "nothing shaped like an email");
}

test("the fixture is made of people the desk would count, so the counts below mean something", () => {
  for (const row of [PAYER, NO_SHOW, OTHER]) {
    assert.equal(isTestIdentity({ name: row[2], phone: row[3], email: row[4] }), false, row[1]);
  }
});

// ── The counts ──────────────────────────────────────────────────────────────

test("three made-up rows: a payer with no answers, a no-show, and one other", () => {
  const r = backtestFit(THREE_ROWS);
  assert.equal(r.dataRows, 3);
  assert.equal(r.testRowsLeftOut, 0);
  assert.equal(r.people, 3);
  assert.deepEqual(r.missingHeaders, []);

  // The payer has no quiz answers: counted as that, and not as a fail. Her
  // row does hold a city (payment rows do), and a city alone is not an answer.
  assert.equal(PAYER[HEADER.indexOf("City")], "Mumbai");
  assert.equal(r.groups.payers.people, 1);
  assert.equal(r.groups.payers.noAnswers, 1);
  assert.equal(r.groups.payers.withAnswers, 0);
  for (const rule of FIT_RULE_NAMES) assert.equal(r.groups.payers.fit[rule], 0, rule);

  // The no-show: "decide on the call", this week, decides alone, metro.
  assert.equal(r.groups.no_shows.people, 1);
  assert.equal(r.groups.no_shows.withAnswers, 1);
  assert.deepEqual(r.groups.no_shows.fit, { original: 0, bands: 1, bands_any_city: 1 });

  // The other: the mid budget band, this month, decides alone, not metro.
  assert.equal(r.groups.everyone_else.people, 1);
  assert.deepEqual(r.groups.everyone_else.fit, { original: 0, bands: 0, bands_any_city: 1 });

  assert.equal(r.all.people, 3);
  assert.equal(r.all.noAnswers, 1);
  assert.deepEqual(r.all.fit, { original: 0, bands: 1, bands_any_city: 2 });
  assert.equal(r.all.bands.decide, 1);
  assert.equal(r.all.bands.mid, 1);
  assert.equal(r.all.timing["This week"], 1);
  assert.equal(r.all.timing["This month"], 1);

  assert.deepEqual(r.lines.map((l) => [l.lead, l.group, l.hasAnswers]), [
    [1, "payers", false],
    [2, "no_shows", true],
    [3, "everyone_else", true],
  ]);
  assert.deepEqual(r.lines[1].verdicts.original, { fit: false, reasons: ["budget"] });
  assert.deepEqual(r.lines[2].verdicts.bands, { fit: false, reasons: ["city"] });
});

test("every rule in FIT_RULES is compared, and the one in use is marked", () => {
  assert.deepEqual(FIT_RULE_NAMES, Object.keys(FIT_RULES));
  const out = formatBacktest(backtestFit(THREE_ROWS));
  for (const rule of FIT_RULE_NAMES) assert.ok(out.includes(`  ${rule}`), rule);
  assert.ok(out.includes(`${ACTIVE_FIT_RULE} (the one in use now)`));
  assert.equal((out.match(/\(the one in use now\)/g) ?? []).length, 1);
  assert.deepEqual([...BACKTEST_GROUPS], ["payers", "no_shows", "everyone_else"]);
});

test("people, not rows: rows that share a phone or an email are one person, and her newest answers are read", () => {
  const retake = [
    HEADER,
    // The same made-up woman three times: quiz, a retake with new answers, then a payment row with her email only.
    ["2026-10-01T10:00:00Z", "dq_4_dddddd", "Diya Fixture", "9999900004", "", "Pune", "Up to ₹15,000", "In a month or two", ALONE, "", "", "", "", ""],
    ["2026-10-05T10:00:00Z", "dq_5_eeeeee", "Diya Fixture", "9999900004", "diya@fixture.invalid", "", "More than ₹30,000", "This week", "", "", "", "", "", ""],
    ["2026-10-09T10:00:00Z", "", "Diya Fixture", "", "diya@fixture.invalid", "", "", "", "", "", "25,000", "", "", ""],
  ];
  const r = backtestFit(retake);
  assert.equal(r.dataRows, 3);
  assert.equal(r.people, 1);
  assert.equal(r.groups.payers.people, 1, "the payment row makes her a payer");
  assert.equal(r.groups.payers.withAnswers, 1);
  // Newest budget and timing, with the city and decision only the first row holds.
  assert.deepEqual(r.groups.payers.fit, { original: 1, bands: 1, bands_any_city: 1 });
  assert.equal(r.groups.payers.bands.high, 1);
  assert.equal(r.groups.payers.bands.low, 0);
});

test("the groups: a payer is a payer even with a missed call; a no-show who later showed is not a no-show", () => {
  const rows = [
    HEADER,
    ["2026-10-01T10:00:00Z", "dq_6_ffffff", "Isha Fixture", "9999900006", "", "Pune", "More than ₹30,000", "This week", ALONE, "", "", "", "30000", "N"],
    ["2026-10-02T10:00:00Z", "dq_7_gggggg", "Lata Fixture", "9999900007", "", "Pune", "More than ₹30,000", "This week", ALONE, "", "", "", "", "N"],
    ["2026-10-08T10:00:00Z", "dq_8_hhhhhh", "Lata Fixture", "9999900007", "", "", "", "", "", "", "", "", "", "y"],
    // A small payment is not a programme sale.
    ["2026-10-03T10:00:00Z", "dq_9_iiiiii", "Mira Fixture", "9999900008", "", "Pune", "More than ₹30,000", "This week", ALONE, "", "299", "", "", "N"],
  ];
  const r = backtestFit(rows);
  assert.equal(r.people, 3);
  assert.equal(r.groups.payers.people, 1);
  assert.equal(r.groups.no_shows.people, 1);
  assert.equal(r.groups.everyone_else.people, 1);
  assert.deepEqual(r.lines.map((l) => l.group), ["payers", "everyone_else", "no_shows"]);
});

test("test identities are left out by the desk's own rule, and counted as left out", () => {
  const rows = [
    ...THREE_ROWS,
    ["2026-10-04T10:00:00Z", "dq_t_tttttt", "Test Lead", "9999900009", "lead@example.com", "Pune", "More than ₹30,000", "This week", ALONE, "", "", "25000", "", ""],
  ];
  const r = backtestFit(rows);
  assert.equal(r.dataRows, 4);
  assert.equal(r.testRowsLeftOut, 1);
  assert.equal(r.people, 3);
  assert.equal(r.groups.payers.people, 1, "the test row's sale is not counted");
});

test("columns are found by header name, the rightmost when a header appears twice; a missing one is reported and read as blank", () => {
  // An older layout: a stale "City" column on the left, the live one on the right, and no "Showed" at all.
  const header = ["Timestamp", "City", "Name", "Phone", "Email", "Budget", "Timing", "Decision Maker", "City"];
  const rows = [
    header,
    ["2026-10-01T10:00:00Z", "Nagpur", "Asha Fixture", "9999900001", "", "More than ₹30,000", "This week", ALONE, "Pune"],
  ];
  const r = backtestFit(rows);
  assert.deepEqual(r.all.fit, { original: 1, bands: 1, bands_any_city: 1 }, "the right-hand City (a metro) was read");
  // CHANGED ON PURPOSE, 9-Dec-2026 (QZ-05): the list grew by the five columns
  // the lead score tiers read, which this older layout does not have either.
  const missing = [
    "Partner On Call", "Paid Amount", "Programme Value", "Closed ₹", "Showed",
    "Diagnosis", "Struggle Duration", "Biggest Challenge", "Tried Before", "Lead Score",
  ];
  assert.deepEqual(r.missingHeaders, missing);
  const out = formatBacktest(r);
  assert.ok(out.includes(`Columns this file does not have (read as blank): ${missing.join(", ")}.`));
  assert.equal(r.groups.everyone_else.people, 1);
});

test("an empty file, a header alone and blank lines are counted as nothing, not as people", () => {
  assert.equal(backtestFit([]).people, 0);
  assert.equal(backtestFit([HEADER]).people, 0);
  const r = backtestFit([HEADER, [], ["", "", ""], PAYER]);
  assert.equal(r.dataRows, 1);
  assert.equal(r.people, 1);
  assert.match(formatBacktest(backtestFit([HEADER])), /People: 0\./);
});

// ── The lead score tiers (QZ-05) ────────────────────────────────────────────

/** A made-up quiz lead with every answer the lead score reads. `tail` is Diagnosis, Struggle Duration, Biggest Challenge, Tried Before, Lead Score. */
const quizLead = (n: number, city: string, budget: string, timing: string, tail: string[], showed = "") => [
  `2026-11-0${n}T10:00:00Z`, `dq_s${n}_ssssss`, `Tara${n} Fixture`, `999990010${n}`, "", city, budget, timing, ALONE, "", "", "", "", showed, ...tail,
];
const ON_TABLET = "Yes, hypothyroid and on medication";
const LONG_STUCK = "More than 3 years";
const EATS_LESS = "I eat less, and the weight still goes up";
const PAID_BEFORE = "Yes, under ₹10,000";
/** What the tier rows hold that must never be printed. */
const ANSWER_TEXT = ["hypothyroid", "medication", "More than 3", "I eat less", "under ₹10,000", "No, never", "Tara"];

const TIER_ROWS = [
  HEADER,
  // 30 + 20 + 15 + 6 + 4 = 75: Best by either pair of cut-offs. Stored at the time: 73.
  quizLead(1, "Pune", "More than ₹30,000", "This week", [ON_TABLET, LONG_STUCK, EATS_LESS, PAID_BEFORE, "73"]),
  // 30 + 12 + 15 + 6 + 4 = 67: Average before, Best after. Stored at the time: 56. A known no-show.
  quizLead(2, "Pune", "₹20,000 to ₹30,000", "This month", [ON_TABLET, LONG_STUCK, EATS_LESS, PAID_BEFORE, "56"], "N"),
  // 15 + 12 + 8 + 3 + 0 = 38: Worst before, Average after. No score stored.
  quizLead(3, "Nagpur", "₹15,000 to ₹20,000", "This month", ["No", "Less than 6 months", "I lose motivation on my own", "No, never", ""]),
  // 0 + 4 + 8 + 3 + 0 = 15: Worst by either. Stored at the time: 21.
  quizLead(4, "Nagpur", "Not right now", "Just exploring for now", ["No", "Less than 6 months", "I lose motivation on my own", "No, never", "21"]),
];

test("the lead score tiers: her answers are scored on today's table and tiered with the cut-offs before and after", () => {
  assert.deepEqual(PREVIOUS_TIER_CUTOFFS, { best: 70, average: 45 });
  assert.deepEqual(TIER_CUTOFFS, { best: 53, average: 34 }, "the scores in TIER_ROWS were picked against these");
  const r = backtestFit(TIER_ROWS);
  assert.deepEqual(r.missingHeaders, []);
  assert.equal(r.all.withAnswers, 4);
  assert.deepEqual(r.all.tiersBefore, { Best: 1, Average: 1, Worst: 2 });
  assert.deepEqual(r.all.tiersAfter, { Best: 2, Average: 1, Worst: 1 });
  // By group: the no-show is the lead the re-base moves from Average to Best.
  assert.deepEqual(r.groups.no_shows.tiersBefore, { Best: 0, Average: 1, Worst: 0 });
  assert.deepEqual(r.groups.no_shows.tiersAfter, { Best: 1, Average: 0, Worst: 0 });
  assert.deepEqual(r.groups.everyone_else.tiersAfter, { Best: 1, Average: 1, Worst: 1 });
  // The spread: one count per person, in the step her score falls in.
  assert.equal(Object.values(r.all.spread).reduce((s, n) => s + n, 0), r.all.withAnswers);
  assert.equal(r.all.spread[String(MAX_SCORE)], 1, "the lead at the top score");
  assert.equal(r.all.spread["65 to 69"], 1);
  assert.equal(r.all.spread["35 to 39"], 1);
  assert.equal(r.all.spread["15 to 19"], 1);
  // The steps run from 0 to the top score and are built from it.
  assert.equal(SPREAD_KEYS[0], "0 to 4");
  assert.ok(SPREAD_KEYS.at(-1) === String(MAX_SCORE) || SPREAD_KEYS.at(-1)?.endsWith(` to ${MAX_SCORE}`));
  assert.deepEqual(Object.keys(r.all.spread).sort(), [...SPREAD_KEYS].sort());
  assert.equal(new Set(SPREAD_KEYS).size, SPREAD_KEYS.length);
});

test("the score stored on her row is tiered as it was then, and never changed; a blank is counted as no score", () => {
  const r = backtestFit(TIER_ROWS);
  // 73 was Best, 56 was Average, 21 was Worst, and one row holds no score.
  assert.deepEqual(r.all.storedTiers, { Best: 1, Average: 1, Worst: 1, none: 1 });
  // 56 would be Best with today's cut-offs. It is counted as the Average it was written as.
  assert.equal(r.groups.no_shows.storedTiers.Average, 1);
  assert.equal(r.groups.no_shows.storedTiers.Best, 0);
  // Not a number, zero and a negative are no score, not a Worst.
  for (const cell of ["", "0", "-4", "n/a"]) {
    const rows = [HEADER, quizLead(5, "Pune", "More than ₹30,000", "This week", [ON_TABLET, LONG_STUCK, EATS_LESS, PAID_BEFORE, cell])];
    assert.deepEqual(backtestFit(rows).all.storedTiers, { Best: 0, Average: 0, Worst: 0, none: 1 }, cell || "(blank)");
  }
  // A person with no quiz answers is in neither count, as with the fit rules.
  const noAnswers = backtestFit(THREE_ROWS).groups.payers;
  assert.equal(Object.values(noAnswers.tiersAfter).reduce((s, n) => s + n, 0), 0);
  assert.equal(Object.values(noAnswers.storedTiers).reduce((s, n) => s + n, 0), 0);
  // The table passed in is not touched.
  const before = JSON.stringify(TIER_ROWS);
  backtestFit(TIER_ROWS);
  assert.equal(JSON.stringify(TIER_ROWS), before);
});

test("the tier section prints counts by group, the cut-offs it used, and none of her answers or her score", () => {
  const out = formatBacktest(backtestFit(TIER_ROWS), { rows: true });
  assert.ok(out.includes(`Lead score tiers (QZ-05). People with answers, each scored from her answers on today's table. The top score is ${MAX_SCORE}.`));
  assert.ok(out.includes("  Before (Best from 70, Average from 45):\n    Best: 0 / 0 / 1\n    Average: 0 / 1 / 0\n    Worst: 0 / 0 / 2\n"));
  assert.ok(out.includes("  After (Best from 53, Average from 34):\n    Best: 0 / 1 / 1\n    Average: 0 / 0 / 1\n    Worst: 0 / 0 / 1\n"));
  assert.ok(out.includes("tiered as it was then (Best from 70, Average from 45):\n    Best: 0 / 0 / 1\n    Average: 0 / 1 / 0\n    Worst: 0 / 0 / 1\n    no score stored: 0 / 0 / 1\n"));
  assert.ok(out.includes("    65 to 69: 0 / 1 / 0\n"));
  assertNoSecrets(out, ANSWER_TEXT);
  // The per-person lines say nothing about a score or a tier.
  const people = out.split("\n").filter((line) => /^ {2}Lead \d+ \[/.test(line));
  assert.equal(people.length, 4);
  for (const line of people) assert.doesNotMatch(line, /Best|Average|Worst|score|\d{2}/i, line);
  // Stored scores are counted, never echoed: none of the three figures appears as a score.
  assert.doesNotMatch(out, /\b(73|56|21)\b/);
});

// ── Reading the file ────────────────────────────────────────────────────────

test("the CSV reader handles what a Google Sheets export contains", () => {
  assert.deepEqual(parseCsv("a,b\r\n1,2\r\n"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(parseCsv("a,b\n1,2"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(parseCsv('﻿a,b\n"x, y","say ""hi"""\n'), [["a", "b"], ["x, y", 'say "hi"']]);
  assert.deepEqual(parseCsv('a\n"line one\nline two"\n'), [["a"], ["line one\nline two"]]);
  assert.deepEqual(parseCsv("a,,c\n,,\n"), [["a", "", "c"], ["", "", ""]]);
  assert.deepEqual(parseCsv(""), []);
  // What this file writes is what it reads back.
  assert.deepEqual(parseCsv(toCsv(THREE_ROWS)), THREE_ROWS);
});

// ── The command, and what it may print ──────────────────────────────────────

function runScript(args: string[]) {
  return spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", SCRIPT, ...args], { encoding: "utf8" });
}

test("the command, run on a three-row made-up file, prints counts and no name, phone, email or city", () => {
  const dir = mkdtempSync(join(tmpdir(), "fit-backtest-"));
  try {
    const file = join(dir, "export.csv");
    writeFileSync(file, toCsv(THREE_ROWS), "utf8");

    const plain = runScript([file]);
    assert.equal(plain.status, 0, plain.stderr);
    assert.equal(plain.stdout, formatBacktest(backtestFit(THREE_ROWS)), "the command prints exactly what the library formats");
    assertNoSecrets(plain.stdout);
    assert.match(plain.stdout, /Rows with data: 3\. Test rows left out: 0\. People: 3\./);
    assert.match(plain.stdout, /Payers \(a programme sale on her row\): 1 people\n {2}no quiz answers on her rows \(not counted as a fail\): 1\n/);
    assert.match(plain.stdout, /Known no-shows \(Showed = N, never Y, did not pay\): 1 people/);
    assert.match(plain.stdout, /bands: 1 of 3 \(33%\)/);
    assert.doesNotMatch(plain.stdout, /Lead \d/, "no per-person lines unless asked");

    const withRows = runScript([file, "--rows"]);
    assert.equal(withRows.status, 0, withRows.stderr);
    assertNoSecrets(withRows.stdout);
    assert.match(withRows.stdout, / {2}Lead 1 \[payers\]: no answers\n/);
    assert.match(withRows.stdout, / {2}Lead 2 \[no_shows\]: original=not fit \(budget\); bands=fit; bands_any_city=fit\n/);
    assert.match(withRows.stdout, / {2}Lead 3 \[everyone_else\]: original=not fit \(budget, city\); bands=not fit \(city\); bands_any_city=fit\n/);
    // Nothing is written next to the export, and the export is not changed.
    assert.equal(readFileSync(file, "utf8"), toCsv(THREE_ROWS));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("free text in any cell never reaches the printout, even in a column the rule reads", () => {
  // Older funnels stored typed answers. A typed budget, timing, city or
  // decision is judged, counted under a fixed label, and never echoed.
  const typed = [
    HEADER,
    ["2026-10-01T10:00:00Z", "dq_x_xxxxxx", "Rhea Fixture", "9999900005", "rhea@fixture.invalid", "Near Lakeview, Indore",
      "ask Rhea's husband first", "after Diwali maybe", "my husband Sagar decides", "he may join", "", "", "", "N"],
  ];
  const out = formatBacktest(backtestFit(typed), { rows: true });
  assertNoSecrets(out, ["Rhea", "Lakeview", "Indore", "husband", "Sagar", "Diwali", "he may join"]);
  assert.match(out, / {2}unknown: 0 \/ 1 \/ 0\n/, "her typed budget is counted as unknown");
  assert.match(out, / {2}other: 0 \/ 1 \/ 0\n/, "her typed timing is counted as other");
});

test("the command refuses politely without a file, and does not echo a path it cannot read", () => {
  const none = runScript([]);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /Usage: node --experimental-strip-types scripts\/backtest-fit\.mjs <path-to-leads-export\.csv> \[--rows\]/);
  assert.equal(none.stdout, "");

  const missing = runScript([join(tmpdir(), "no-such-folder-fit-backtest", "Asha Fixture leads.csv")]);
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout, "");
  assertNoSecrets(missing.stderr);
});

test("the command reads one file and nothing else: no network, no sheet, no environment, no write", () => {
  const script = readFileSync(SCRIPT, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const lib = readFileSync(join(import.meta.dirname, "fit-backtest.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const [name, src] of [["script", script], ["library", lib]] as const) {
    assert.doesNotMatch(src, /\bfetch\(|googleapis|google-fetch|https?:\/\/|process\.env|writeFileSync|appendFileSync|child_process/, name);
  }
  assert.deepEqual([...script.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]), ["node:fs", "../lib/fit-backtest.ts"]);
  assert.match(script, /import \{ readFileSync \} from "node:fs";/);
});
