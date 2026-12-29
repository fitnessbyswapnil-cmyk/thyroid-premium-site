/**
 * Every tool of the desk connection against the agreed list, and every route
 * a tool names against the file that answers it.
 *
 * SOURCE tests read the files, as lib/admin-lock.test.ts does: a route needs
 * Sheets, D1 or a platform to run.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { listed } from "./rpc.ts";
import { CORE_TOOLS, DESK_VERSION } from "./tools-core.ts";
import { ROUTE_TOOLS } from "./tools.ts";
import { ROUTES } from "./types.ts";

const root = join(import.meta.dirname, "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const ALL = [...CORE_TOOLS, ...ROUTE_TOOLS];

/** The tools that contact a woman. */
const REACHES = ["send_message", "send_template", "send_thank_you", "send_waiting_nudge", "confirm_roadmap_price", "letter_send", "thyrowell_invite"];
/** The tools that only read. */
const READS = [
  "desk_status", "no_message_list", "get_tags", "media_pass", "automation_get", "payment_links_get", "numbers", "retention", "send_health",
  "whatsapp_status", "drive_status", "open_cards", "her_story", "call_reviews", "report_markers", "list_call_fees", "letter_prefill", "letter_payment", "letter_status", "thyrowell_status", "thyrowell_find",
];
const WRITES = [
  "set_no_message", "sync_no_message", "mark_read", "set_tags", "save_report", "journey_mark", "automation_set", "payment_links_set", "mark_call", "record_sale",
  "mark_lead", "answer_sale_card", "record_old_sale", "roadmap_sent", "call_fee_action", "waive_call_fee", "call_notes", "client_folder", "make_precall_pdf", "make_summary_pdf", "letter_pdf", "thyrowell_cancel",
];

test("the tools are exactly the agreed ones, each name once", () => {
  const names = ALL.map((t) => t.name);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual([...names].sort(), [...REACHES, ...READS, ...WRITES].sort());
  for (const n of names) assert.match(n, /^[a-z_]{3,64}$/);
});

test("the version desk_status reports is the one agreed with this list", () => {
  // 1.2.0 adds report_markers, 1.4.0 the three call fee tools. Raise DESK_VERSION in tools-core.ts and here together when the list above changes.
  assert.equal(DESK_VERSION, "1.4.0");
});

test("exactly the tools that contact a woman say whom they reach", () => {
  assert.deepEqual(ROUTE_TOOLS.filter((t) => t.reaches).map((t) => t.name).sort(), [...REACHES].sort());
  for (const t of ROUTE_TOOLS.filter((x) => x.writes)) if (/send_|invite$|letter_send/.test(t.name)) assert.ok(t.reaches, t.name);
  for (const t of ROUTE_TOOLS.filter((x) => x.reaches)) {
    assert.ok(t.writes, t.name);
    assert.ok(t.input.required?.includes("phone"), `${t.name} cannot be called without her number`);
    assert.match(t.reaches!({ phone: "9000000001" }).replace(/\D/g, ""), /9000000001$/, t.name);
  }
});

test("each tool that contacts a woman, frees a number, or changes a switch or a link says it waits for his own ask", () => {
  for (const t of ALL) {
    const asks = t.description.endsWith("Only when he asks for this himself.");
    assert.equal(asks, [...REACHES, "set_no_message", "automation_set", "payment_links_set"].includes(t.name), t.name);
  }
});

test("every tool is annotated, and a write is never called read-only or safe to repeat", () => {
  for (const t of ALL) {
    const a = listed(t).annotations;
    assert.equal(t.writes, !READS.includes(t.name), t.name);
    assert.equal(a.readOnlyHint, !t.writes, t.name);
    assert.equal(a.destructiveHint, t.writes, t.name);
    assert.equal(a.idempotentHint, !t.writes, t.name);
    assert.ok(a.title && t.description, t.name);
    assert.equal(t.input.additionalProperties, false, t.name);
    for (const r of t.input.required ?? []) assert.ok(Object.hasOwn(t.input.properties ?? {}, r), `${t.name}: ${r}`);
  }
});

test("SOURCE: every route is a file, is loaded by the connection, and has the methods its tools use", () => {
  const handlers = code("app/api/desk-mcp/handlers.ts");
  const toolCode = ["inbox", "calls", "docs", "system"].map((g) => code(`lib/desk-mcp/tools-${g}.ts`)).join("\n");
  for (const r of ROUTES) {
    const file = `app/api/admin/${r}/route.ts`;
    assert.ok(existsSync(join(root, file)), file);
    assert.ok(handlers.includes(`"${r}": () => import("../admin/${r}/route")`), r);
    const methods = new Set([...toolCode.matchAll(new RegExp(`route: "${r}",\\s*method: "(\\w+)"`, "g"))].map((m) => m[1]));
    for (const m of methods) assert.match(code(file), new RegExp(`export async function ${m}\\(`), `${m} ${file}`);
  }
});

test("SOURCE: the owner key is added in _lib.ts only, and the endpoint checks its own key", () => {
  assert.match(code("app/api/admin/_lib.ts"), /export function ownerDeskRequest\([\s\S]*?const key = process\.env\.ADMIN_DASH_KEY;\s*if \(!key\) return null;/);
  const route = code("app/api/desk-mcp/route.ts");
  assert.match(route, /verify: \(authorization\) => verifyDeskKey\(authorization\)/);
  assert.match(route, /optedOut: \(phone\) => isOptedOut\(phone\)/);
  assert.match(route, /export const GET = methodNotAllowed;\s*export const DELETE = methodNotAllowed;/);
  assert.doesNotMatch(route + code("app/api/desk-mcp/handlers.ts"), /x-admin-key|access-control/i);
});

test("SOURCE: only the connection runs a desk route with the owner key", () => {
  const files = ["app", "lib"]
    .flatMap((dir) => readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))
    .filter((f) => /\.(ts|tsx|js|mjs)$/.test(f) && !/\.test\.tsx?$/.test(f));
  const naming = (word: string) => files.filter((f) => read(f).includes(word)).sort();
  assert.deepEqual(naming("ownerDeskRequest"), ["app/api/admin/_lib.ts", "app/api/desk-mcp/handlers.ts"]);
  assert.deepEqual(naming("callDeskRoute"), ["app/api/desk-mcp/handlers.ts", "app/api/desk-mcp/route.ts"]);
});
