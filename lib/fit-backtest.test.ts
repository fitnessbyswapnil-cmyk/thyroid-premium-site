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
import { BACKTEST_GROUPS, FIT_RULE_NAMES, backtestFit, formatBacktest, parseCsv } from "./fit-backtest.ts";
import { ACTIVE_FIT_RULE, FIT_RULES } from "./ideal-client.ts";
import { isTestIdentity } from "./metrics.ts";

const SCRIPT = join(import.meta.dirname, "..", "scripts", "backtest-fit.mjs");

const HEADER = [
  "Timestamp", "Lead ID", "Name", "Phone", "Email", "City", "Budget", "Timing",
  "Decision Maker", "Partner On Call", "Paid Amount", "Programme Value", "Closed ₹", "Showed",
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
  assert.deepEqual(r.missingHeaders, ["Partner On Call", "Paid Amount", "Programme Value", "Closed ₹", "Showed"]);
  const out = formatBacktest(r);
  assert.ok(out.includes("Columns this file does not have (read as blank): Partner On Call, Paid Amount, Programme Value, Closed ₹, Showed."));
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
