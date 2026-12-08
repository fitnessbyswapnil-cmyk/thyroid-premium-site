#!/usr/bin/env node
/**
 * Secret check.
 *
 * Reads the files git tracks (or, with --staged, the files staged for the next
 * commit, as staged) and fails when one holds a private-key header, a token
 * with a known provider prefix, or a long random-looking string.
 *
 * WHAT IT PRINTS: the file path, the line number and the KIND of match. Never
 * the matched text, never the line it sits on. A finding that printed the
 * string would copy it into a terminal log and a build log.
 *
 * No dependencies and no allow-list. A test fixture that trips it is replaced
 * with an obvious fake (a repeated letter, a counted-up alphabet) rather than
 * excused here.
 *
 *   node scripts/check-secrets.mjs            every tracked file (end of `npm test`)
 *   node scripts/check-secrets.mjs --staged   staged files only (.githooks/pre-commit)
 *
 * Exit code: 0 clean, 1 something found, 2 the check itself could not run.
 */
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const KIND_PRIVATE_KEY = "private-key header";
export const KIND_PROVIDER_TOKEN = "token with a known provider prefix";
export const KIND_LONG_STRING = "long random-looking string";

// Built from pieces so this file does not contain the thing it looks for.
const DASHES = "-".repeat(5);
const PRIVATE_KEY = new RegExp(
  `${DASHES}BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?${DASHES}`,
);

/** Prefixes that providers put on their own tokens. Flagged wherever they appear. */
const PROVIDER_TOKENS = [
  /\bEAA[A-Za-z0-9]{60,}/, // Meta access token
  /\bAIza[0-9A-Za-z_-]{35}/, // Google API key
  /\bya29\.[0-9A-Za-z_-]{20,}/, // Google OAuth access token
  /\bgh[pousr]_[A-Za-z0-9]{36,}/, // GitHub token
  /\bgithub_pat_[A-Za-z0-9_]{40,}/, // GitHub fine-grained token
  /\bxox[abprs]-[A-Za-z0-9-]{20,}/, // Slack token
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, // AWS access key id
  /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/, // payment secret key
  /\bcfsk_ma_prod_[A-Za-z0-9_]{20,}/, // Cashfree production secret key
  /\bsk-(?:ant-)?[A-Za-z0-9_-]{32,}/, // AI provider key
  /\bcal_live_[A-Za-z0-9]{20,}/, // Cal.com API key
  /\bwhsec_[A-Za-z0-9+/]{24,}/, // Standard Webhooks signing secret
  /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/, // signed web token
];

/**
 * The generic rule. A run long enough to be a key (URL-safe alphabet, or
 * standard base64) that has lower case, upper case and digits, and is about as
 * mixed as a random string of its length. Thirty-two random characters cannot
 * be as mixed as two hundred, so the bar is a share of the most a run of that
 * length could reach, with a ceiling for long runs. Words, paths, class lists
 * and ids built from a name and a timestamp fall below it.
 */
const LONG_RUNS = [/[A-Za-z0-9_-]{32,}/g, /[A-Za-z0-9+/]{40,}={0,2}/g];
const ENTROPY_SHARE = 0.83;
const ENTROPY_CAP = 4.9;
const MIN_DIGITS = 2;

/** A long hex value counts only when it is being given a secret-sounding name. */
const NAMED_HEX =
  /(?:secret|token|password|passwd|api[_-]?key|private[_-]?key|access[_-]?key)[A-Za-z0-9_]*["']?\s*[:=]\s*["'`]?[0-9a-fA-F]{32,}\b/i;

/** Things that look random and are public by design: dropped before the generic rule. */
const PUBLIC_BY_DESIGN = [
  /\bsha(?:1|256|384|512)-[A-Za-z0-9+/]+={0,2}/g, // lockfile and subresource integrity hashes
  /data:[a-z0-9.+/-]+;base64,[A-Za-z0-9+/=]+/gi, // inline images and fonts
  /\bdrive\.google\.com\/file\/d\/[A-Za-z0-9_-]+/g, // a share link: Drive's sharing setting is the lock, not the id
];

/**
 * Frozen archive files (retired/ is not edited) that the generic rule is not
 * applied to. The private-key and provider-prefix rules still read them, and
 * every other file under retired/ gets all three rules. Listed by path only.
 * Take a line out when its file is changed or deleted.
 */
const GENERIC_RULE_SKIPS = new Set([
  "retired/2026-11/scripts/backfill-lead-scores.mjs",
  "retired/2026-11/scripts/setup-lead-tier-formatting.mjs",
]);

/** Shannon entropy in bits per character. Random base62 sits near 5; words and paths near 4. */
export function entropyBits(s) {
  const counts = new Map();
  for (const ch of s) counts.set(ch, (counts.get(ch) || 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

function looksRandom(run) {
  if (!/[a-z]/.test(run) || !/[A-Z]/.test(run)) return false;
  if ((run.match(/[0-9]/g) || []).length < MIN_DIGITS) return false;
  return entropyBits(run) >= Math.min(ENTROPY_SHARE * Math.log2(run.length), ENTROPY_CAP);
}

function kindsInLine(line, generic) {
  const kinds = [];
  if (PRIVATE_KEY.test(line)) kinds.push(KIND_PRIVATE_KEY);
  if (PROVIDER_TOKENS.some((re) => re.test(line))) kinds.push(KIND_PROVIDER_TOKEN);
  if (!generic) return kinds;
  let rest = line;
  for (const re of PUBLIC_BY_DESIGN) rest = rest.replace(re, " ");
  const long =
    NAMED_HEX.test(rest) ||
    LONG_RUNS.some((re) => (rest.match(re) || []).some(looksRandom));
  if (long) kinds.push(KIND_LONG_STRING);
  return kinds;
}

/**
 * Every finding in one file's text, as { line, kind }. Line numbers start at 1.
 * The matched text is deliberately not part of the result. `generic: false`
 * leaves the long-string rule out.
 */
export function scanText(text, { generic = true } = {}) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    for (const kind of kindsInLine(lines[i], generic)) findings.push({ line: i + 1, kind });
  }
  return findings;
}

/** The one line printed per finding: where it is and what kind, nothing else. */
export function formatFinding(path, finding) {
  return `${path}:${finding.line}: ${finding.kind}`;
}

/** Images, fonts and video are skipped: a NUL byte in the first block marks them. */
export function isBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

const GIT_MAX_BUFFER = 256 * 1024 * 1024;

function gitList(root, args) {
  const out = execFileSync("git", args, { cwd: root, maxBuffer: GIT_MAX_BUFFER });
  return out.toString("utf8").split("\0").filter(Boolean);
}

/** Files to read: [path, () => Buffer | null]. */
function sources(root, staged) {
  if (staged) {
    const paths = gitList(root, [
      "diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z",
    ]);
    // The staged copy, not the working copy: what is about to be committed.
    return paths.map((p) => [
      p,
      () => execFileSync("git", ["show", `:${p}`], { cwd: root, maxBuffer: GIT_MAX_BUFFER }),
    ]);
  }
  return gitList(root, ["ls-files", "-z"]).map((p) => [
    p,
    () => {
      const full = join(root, p);
      let stat;
      try {
        stat = lstatSync(full);
      } catch {
        return null; // tracked, deleted in the working copy
      }
      return stat.isFile() ? readFileSync(full) : null;
    },
  ]);
}

export function run({ root, staged }) {
  const lines = [];
  let files = 0;
  for (const [path, read] of sources(root, staged)) {
    const buf = read();
    if (!buf || isBinary(buf)) continue;
    files++;
    const generic = !GENERIC_RULE_SKIPS.has(path);
    for (const f of scanText(buf.toString("utf8"), { generic })) lines.push(formatFinding(path, f));
  }
  return { files, lines };
}

function main() {
  const staged = process.argv.includes("--staged");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  let result;
  try {
    result = run({ root, staged });
  } catch (err) {
    const why = err && err.code === "ENOENT" ? "git was not found" : "git could not list the files";
    console.error(`secrets: the check could not run (${why}). Treat this as a failure.`);
    process.exit(2);
  }
  const what = staged ? "staged" : "tracked";
  if (result.lines.length) {
    for (const line of result.lines) console.error(line);
    console.error(
      `\nsecrets: ${result.lines.length} finding(s) in ${what} files. ` +
        "Take the value out of the file (a real one also has to be replaced at its provider). " +
        "A test fixture should be an obvious fake, such as one repeated letter.",
    );
    process.exit(1);
  }
  console.log(`secrets: ${result.files} ${what} text files, nothing found`);
}

const invoked = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invoked === fileURLToPath(import.meta.url)) main();
