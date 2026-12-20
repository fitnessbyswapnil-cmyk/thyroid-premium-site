/**
 * The connection's card in Settings, the page where he lets Claude in, and the
 * route behind both. SOURCE checks, as in lib/admin-lock.test.ts: the route
 * needs D1 and the screens a browser. Comments are stripped first: only code
 * counts. What the sign-in itself does is run in sign-in.test.ts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { RESOURCE, SITE } from "./ask.ts";
import { ROUTES } from "./types.ts";

const root = join(import.meta.dirname, "../..");
const code = (p: string) =>
  readFileSync(join(root, p), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
const route = code("app/api/admin/desk-connection/route.ts");
const card = code("app/admin/ConnectClaude.tsx");
const page = code("app/admin/connect/page.tsx");

test("SOURCE: each method answers the owner key only, before anything is read or written", () => {
  for (const m of ["GET", "POST", "DELETE"]) {
    assert.match(route, new RegExp(`export async function ${m}\\(req: NextRequest\\) \\{\\s*const no = refused\\(req\\);\\s*if \\(no\\) return no;`), m);
  }
  assert.match(route, /if \(!checkAdminKey\(req\)\) return answer\(\{ error: "unauthorized"[^\n]*401\);/);
  assert.match(route, /if \(deskKeyRoleOf\(req\) !== "owner"\) return answer\(\{ error: "owner_only"[^\n]*403\);/);
  assert.ok(!(ROUTES as readonly string[]).includes("desk-connection"), "the connection itself has no tool for letting anyone in");
});

test("SOURCE: the token is in Claude's answer only: no route or screen of his ever holds it", () => {
  assert.doesNotMatch(route + card + page, /mintDeskKey|access_token/);
  assert.equal(existsSync(join(root, "app/api/admin/desk-key")), false, "the route that gave out a key is gone");
  assert.match(route, /"cache-control": "no-store"/);
  assert.doesNotMatch(code("lib/desk-mcp/sign-in.ts") + code("lib/desk-mcp/key.ts"), /console\.[a-z]+\([^)]*(\$\{|, )/, "no log line carries a value");
});

test("SOURCE: the page gives a code only when he presses Allow, and goes only where the server says", () => {
  assert.equal([...page.matchAll(/"POST", \{ ask: window\.location\.search \}/g)].length, 1);
  assert.match(page, /onClick=\{\(\) => void allow\(\)\}/);
  assert.equal([...page.matchAll(/location\.(replace|assign|href)/g)].length, 1);
  assert.match(page, /if \(j\.to\) \{ window\.location\.replace\(j\.to\); return; \}/);
});

test("SOURCE: the page names the connector as Claude does, and still warns him before he allows it", () => {
  assert.match(page, /Press Allow only if you just pressed Connect on Swapnilumbarkarfitness MCP in Claude\. If anything else brought you here, press Not now\./);
  assert.doesNotMatch(card + page, /Swapnil Desk/);
});

test("SOURCE: no other site can show the page in a frame", () => {
  assert.match(code("next.config.ts"), /source: "\/admin\/connect",\s*headers: \[\s*\{ key: "X-Frame-Options", value: "DENY" \},\s*\{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" \}/);
});

test("SOURCE: the card sits in Settings after the payment links and gives the connection's own address", () => {
  assert.match(code("app/admin/page.tsx"), /<PaymentLinksCard t=\{t\} apiKey=\{adminKey\} \/>\s*<ConnectClaude t=\{t\} apiKey=\{adminKey\} \/>/);
  assert.ok(card.includes(`"${RESOURCE}"`));
  assert.match(card, /const CONNECTOR_NAME = "Swapnilumbarkarfitness MCP";/);
});

test("SOURCE: every address Claude is told about is a file here", () => {
  for (const f of ["app/.well-known/oauth-protected-resource/route.ts", "app/.well-known/oauth-protected-resource/api/desk-mcp/route.ts", "app/.well-known/oauth-authorization-server/route.ts", "app/admin/connect/page.tsx", "app/api/desk-mcp/token/route.ts", "app/api/desk-mcp/register/route.ts"]) {
    assert.ok(existsSync(join(root, f)), f);
  }
  assert.equal(SITE, "https://www.swapnilumbarkarfitness.in");
});
