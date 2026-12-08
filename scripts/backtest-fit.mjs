#!/usr/bin/env node
/**
 * The fit-rule back-test (QZ-02). Run it on your own machine, on a CSV you
 * exported from the Leads sheet (File, Download, Comma-separated values):
 *
 *   node --experimental-strip-types scripts/backtest-fit.mjs /path/to/Leads.csv
 *   node --experimental-strip-types scripts/backtest-fit.mjs /path/to/Leads.csv --rows
 *
 * It reads that one file and prints counts: for payers, for known no-shows
 * and for everyone else, how many people each version of the rule in
 * lib/ideal-client.ts marks as fit. `--rows` adds one line per person, as
 * "Lead 1", "Lead 2".
 *
 * It does not call Google or any other service, writes nothing, and prints no
 * name, phone, email or city. The logic and its rules are in
 * lib/fit-backtest.ts. Keep the export out of the repo, and delete it when
 * you have your numbers.
 *
 * Then pick: ACTIVE_FIT_RULE in lib/ideal-client.ts is the one word to change.
 *
 * The same printout ends with the lead score tiers (QZ-05): how many people
 * are Best, Average and Worst with the cut-offs used until 9-Dec-2026 and
 * with today's, and how their scores spread. To move a cut-off, change its
 * share in TIER_SHARES in lib/lead-scoring.ts and run this again.
 */
import { readFileSync } from "node:fs";
import { backtestFit, formatBacktest, parseCsv } from "../lib/fit-backtest.ts";

const args = process.argv.slice(2);
const rows = args.includes("--rows");
const files = args.filter((a) => !a.startsWith("--"));

if (files.length !== 1) {
  console.error("Usage: node --experimental-strip-types scripts/backtest-fit.mjs <path-to-leads-export.csv> [--rows]");
  process.exit(1);
}

let text;
try {
  text = readFileSync(files[0], "utf8");
} catch {
  // The path is not echoed back: a file name can carry a person's name.
  console.error("That file could not be read. Check the path and try again.");
  process.exit(1);
}

const table = parseCsv(text);
if (table.length < 2) {
  console.error("That file has no rows under its header. Export the Leads tab as CSV and try again.");
  process.exit(1);
}

process.stdout.write(formatBacktest(backtestFit(table), { rows }));
