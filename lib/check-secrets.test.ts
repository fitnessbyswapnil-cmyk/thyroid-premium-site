import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  KIND_LONG_STRING,
  KIND_PRIVATE_KEY,
  KIND_PROVIDER_TOKEN,
  entropyBits,
  formatFinding,
  isBinary,
  run,
  scanText,
} from "../scripts/check-secrets.mjs";

// Every planted value is put together here, at run time, from a repeated
// letter or a counted-up alphabet. Nothing key-shaped is written in this file,
// so the check passes over it like any other tracked file.
const span = (from: string, n: number) =>
  Array.from({ length: n }, (_, i) => String.fromCharCode(from.charCodeAt(0) + i)).join("");
const COUNTED = span("a", 26) + span("A", 26) + span("0", 10);
const FAKE_PROVIDER_TOKEN = "EAA" + "A".repeat(120);
const FAKE_KEY_HEADER = "-".repeat(5) + "BEGIN " + "PRIVATE KEY" + "-".repeat(5);

const kinds = (text: string) => scanText(text).map((f: { kind: string }) => f.kind);

test("a planted token with a provider prefix is caught, on the right line", () => {
  const text = ["const a = 1;", "", `const t = "${FAKE_PROVIDER_TOKEN}";`].join("\n");
  assert.deepEqual(scanText(text), [{ line: 3, kind: KIND_PROVIDER_TOKEN }]);
});

test("a planted private-key header is caught", () => {
  assert.deepEqual(kinds(`{"private_key": "${FAKE_KEY_HEADER}\\nabc"}`), [KIND_PRIVATE_KEY]);
});

test("a planted long random-looking string is caught by the generic rule", () => {
  assert.deepEqual(kinds(`const value = "${COUNTED}";`), [KIND_LONG_STRING]);
  const forty = span("a", 15) + span("A", 15) + span("0", 10);
  assert.deepEqual(kinds(`VALUE=${forty}`), [KIND_LONG_STRING], "forty characters is long enough");
});

test("a normal file passes", () => {
  const normal = [
    'import { after } from "next/server";',
    'const route = "app/api/admin/journey-mark/route.ts";',
    'const className = "relative mx-auto flex min-h-screen w-full max-w-3xl flex-col items-center justify-between";',
    'const eventId = "CompleteRegistration_web_1700000000000_abc123";',
    `const commit = "${"0123456789abcdef".repeat(4)}";`,
    'const dbId = "3f2b8c1e-0000-4000-8000-000000000001";',
    `"integrity": "sha512-${COUNTED}${COUNTED}=="`,
    `const guide = "https://drive.google.com/file/d/${COUNTED.slice(0, 33)}/view";`,
    `const img = "data:image/png;base64,${COUNTED}${COUNTED}";`,
    "function handleWhatsappTemplateStatusUpdateForVersion3(payload) { return payload; }",
    "WHATSAPP_APP_SECRET, FATHOM_WEBHOOK_SECRET and GOOGLE_DRIVE_NOTES_FOLDER_ID are env var names.",
  ].join("\n");
  assert.deepEqual(scanText(normal), []);
});

test("short strings and one-case strings are not token-shaped", () => {
  const thirtyOne = span("a", 10) + span("A", 11) + span("0", 10);
  assert.deepEqual(kinds(`x = "${thirtyOne}"`), [], "thirty-one characters is under the length bar");
  assert.deepEqual(kinds(`x = "${thirtyOne}a"`), [KIND_LONG_STRING], "thirty-two is not");
  assert.deepEqual(kinds(`x = "${span("a", 26).repeat(2)}0123"`), [], "no upper case");
  assert.deepEqual(kinds(`x = "${"aB3".repeat(20)}"`), [], "three characters repeated is not mixed enough");
});

test("a long hex value is caught only when it is given a secret-sounding name", () => {
  const hex = "0123456789abcdef".repeat(4);
  assert.deepEqual(kinds(`const WEBHOOK_SECRET = "${hex}";`), [KIND_LONG_STRING]);
  assert.deepEqual(kinds(`api_key: ${hex}`), [KIND_LONG_STRING]);
  assert.deepEqual(kinds(`const sha256 = "${hex}";`), []);
});

test("the generic rule can be left out; the other two rules cannot", () => {
  const text = [`a = "${COUNTED}"`, `b = "${FAKE_PROVIDER_TOKEN}"`, FAKE_KEY_HEADER].join("\n");
  assert.deepEqual(scanText(text, { generic: false }), [
    { line: 2, kind: KIND_PROVIDER_TOKEN },
    { line: 3, kind: KIND_PRIVATE_KEY },
  ]);
});

test("what is printed is the path, the line and the kind, never the matched text", () => {
  const text = `alpha = "${FAKE_PROVIDER_TOKEN}"\nbeta = "${COUNTED}"\n${FAKE_KEY_HEADER}`;
  const findings = scanText(text);
  assert.equal(findings.length, 3);
  for (const f of findings) {
    assert.deepEqual(Object.keys(f).sort(), ["kind", "line"]);
    const printed = formatFinding("some/file.ts", f);
    assert.equal(printed, `some/file.ts:${f.line}: ${f.kind}`);
    for (const planted of [FAKE_PROVIDER_TOKEN, COUNTED, FAKE_KEY_HEADER, "alpha", "beta"]) {
      assert.ok(!printed.includes(planted));
    }
  }
});

test("entropy: one repeated letter is 0 bits, the counted alphabet is close to 6", () => {
  assert.equal(entropyBits("a".repeat(40)), 0);
  assert.ok(Math.abs(entropyBits(COUNTED) - Math.log2(62)) < 1e-9);
});

test("a file with a NUL byte in its first block is binary and is skipped", () => {
  assert.equal(isBinary(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01])), true);
  assert.equal(isBinary(Buffer.from("plain text\n", "utf8")), false);
});

// Both ways, in a throwaway repo: a planted file is read when it is staged or
// tracked, and is not read when it is neither.
test("--staged reads staged files only; the full run reads tracked files only", () => {
  for (const k of Object.keys(process.env)) if (k.startsWith("GIT_")) delete process.env[k];
  const dir = mkdtempSync(join(tmpdir(), "check-secrets-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: ["ignore", "pipe", "ignore"] });
  try {
    git("init", "-q");
    writeFileSync(join(dir, "clean.txt"), "nothing to see\n");
    writeFileSync(join(dir, "planted.txt"), `first line\nt = "${FAKE_PROVIDER_TOKEN}"\n`);
    writeFileSync(join(dir, "image.bin"), Buffer.from([0, 1, 2, 3]));

    git("add", "clean.txt", "image.bin");
    assert.deepEqual(run({ root: dir, staged: true }), { files: 1, lines: [] }, "planted.txt is not staged");
    assert.deepEqual(run({ root: dir, staged: false }), { files: 1, lines: [] }, "planted.txt is not tracked");

    git("add", "planted.txt");
    const expected = { files: 2, lines: [`planted.txt:2: ${KIND_PROVIDER_TOKEN}`] };
    assert.deepEqual(run({ root: dir, staged: true }), expected);
    assert.deepEqual(run({ root: dir, staged: false }), expected);

    // The staged copy is what gets read, not a later edit in the working copy.
    writeFileSync(join(dir, "planted.txt"), "cleaned up, not staged yet\n");
    assert.deepEqual(run({ root: dir, staged: true }), expected);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("npm test ends with the secret check, and the hook runs it on staged files", () => {
  const root = join(import.meta.dirname, "..");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.ok(pkg.scripts.test.endsWith(" && node scripts/check-secrets.mjs"), pkg.scripts.test);

  const hookPath = join(root, ".githooks", "pre-commit");
  const hook = readFileSync(hookPath, "utf8");
  assert.ok(hook.startsWith("#!/bin/sh\n"));
  assert.match(hook, /check-secrets\.mjs" --staged \|\| stop /, "a failed check stops the commit");
  assert.match(hook, /command -v node .*\|\| stop /, "no node stops the commit");
  assert.ok((statSync(hookPath).mode & 0o111) !== 0, "the hook file is executable");
});
