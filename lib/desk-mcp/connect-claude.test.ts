/**
 * The key card in Settings and its route: who may call it, and where the key
 * appears. SOURCE checks, as in lib/admin-lock.test.ts: the route needs D1 and
 * the card a browser. Comments are stripped first: only code counts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROUTES } from "./types.ts";

const code = (p: string) =>
  readFileSync(join(import.meta.dirname, "../..", p), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
const route = code("app/api/admin/desk-key/route.ts");
const card = code("app/admin/ConnectClaude.tsx");

test("SOURCE: each method answers the owner key only, before anything is read or written", () => {
  for (const m of ["GET", "POST", "DELETE"]) {
    assert.match(route, new RegExp(`export async function ${m}\\(req: NextRequest\\) \\{\\s*const no = refused\\(req\\);\\s*if \\(no\\) return no;`), m);
  }
  assert.match(route, /if \(!checkAdminKey\(req\)\) return answer\(\{ error: "unauthorized"[^\n]*401\);/);
  assert.match(route, /if \(deskKeyRoleOf\(req\) !== "owner"\) return answer\(\{ error: "owner_only"[^\n]*403\);/);
  assert.ok(!(ROUTES as readonly string[]).includes("desk-key"), "the connection itself has no tool for its key");
});

test("SOURCE: the key is in one answer, never kept by a cache, a log, an address or the browser's storage", () => {
  assert.equal([...route.matchAll(/NextResponse\.json\(/g)].length, 1, "one place answers");
  assert.match(route, /"cache-control": "no-store"/);
  assert.match(route, /return answer\(\{ key, exists: true/);
  assert.doesNotMatch(route, /console\.[a-z]+\([^)]*(\$\{key|, key)/, "no log line carries it");
  assert.doesNotMatch(card, /localStorage|sessionStorage|console\.|[?&]key=|location|indexedDB/);
  assert.match(card, /value=\{fresh\} data-clarity-mask="true"/);
});

test("SOURCE: the card sits in Settings after the payment links and gives the connection's own address", () => {
  assert.match(code("app/admin/page.tsx"), /<PaymentLinksCard t=\{t\} apiKey=\{adminKey\} \/>\s*<ConnectClaude t=\{t\} apiKey=\{adminKey\} \/>/);
  assert.match(card, /"https:\/\/www\.swapnilumbarkarfitness\.in\/api\/desk-mcp"/);
  assert.match(card, /"Swapnil Desk"/);
});
