/**
 * The settings and report tools of the desk connection: what each one calls,
 * and that the reports come back as counts.
 *
 * Nothing here calls a route. Every name and number is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COMING_LATER, FLAG_KEYS } from "../automation-flags.ts";
import { PRICE_TIERS, TOKEN_AMOUNT } from "../payment-links.ts";
import { CREATIVES_MAX, SYSTEM_TOOLS } from "./tools-system.ts";
import type { Args, RouteCall } from "./types.ts";
import { problemWith } from "./validate.ts";

const tool = (name: string) => SYSTEM_TOOLS.find((t) => t.name === name)!;
const call = (name: string, args: Args = {}) => tool(name).to(args) as RouteCall;

test("the nine tools, by name; only the two that save write, and none reaches a woman", () => {
  assert.deepEqual(SYSTEM_TOOLS.map((t) => t.name), [
    "automation_get", "automation_set", "payment_links_get", "payment_links_set", "numbers", "retention", "send_health",
    "whatsapp_status", "drive_status",
  ]);
  assert.deepEqual(SYSTEM_TOOLS.filter((t) => t.writes).map((t) => t.name), ["automation_set", "payment_links_set"]);
  assert.deepEqual(SYSTEM_TOOLS.filter((t) => t.reaches), []);
});

test("SOURCE: each tool calls a method its route has", () => {
  const args: Record<string, Args> = { automation_set: { key: "thank_you_auto", on: true }, payment_links_set: { amount: 15000, url: "" } };
  for (const t of SYSTEM_TOOLS) {
    const c = call(t.name, args[t.name]);
    const src = readFileSync(join(import.meta.dirname, "../../app/api/admin", c.route, "route.ts"), "utf8");
    assert.match(src, new RegExp(`export async function ${c.method}\\(`), `${t.name}: ${c.method} ${c.route}`);
    assert.equal(c.method, t.writes ? "POST" : "GET", t.name);
  }
});

test("one switch or one mode at a time", () => {
  assert.deepEqual(call("automation_set", { key: "thank_you_auto", on: false }).body, { key: "thank_you_auto", on: false });
  assert.deepEqual(call("automation_set", { mode: "owner_alerts", value: "owner" }).body, { mode: "owner_alerts", value: "owner" });
  for (const bad of [{}, { key: "thank_you_auto" }, { mode: "owner_alerts" }, { key: "thank_you_auto", value: "on" }, { key: "thank_you_auto", on: true, mode: "owner_alerts", value: "on" }]) {
    const r = tool("automation_set").to(bad);
    assert.ok("ok" in r && r.ok === false && r.hint, JSON.stringify(bad));
  }
});

test("the switches offered are the ones his Settings screen shows", () => {
  const keys = tool("automation_set").input.properties!.key.enum!;
  assert.equal(keys.length, FLAG_KEYS.length - COMING_LATER.size);
  for (const k of COMING_LATER) assert.ok(!keys.includes(k), k);
  for (const k of ["fee_received_template_approved", "call_nudge_templates_approved", "cancel_page_template_approved", "books_offer"]) assert.ok(keys.includes(k), k);
});

test("automation_set says which messages go to real women once their switch is on", () => {
  const { description } = tool("automation_set");
  assert.match(description, /call_nudge_templates_approved set to on lets the two booking reminders go to real women by themselves/);
  assert.match(description, /fee_received_template_approved set to on lets the call fee message go to a woman who paid and picked no time/);
  // Every switch the description names is one that exists.
  for (const k of description.match(/\w+_approved/g) ?? []) assert.ok((FLAG_KEYS as readonly string[]).includes(k), k);
});

test("a payment link is sent as typed, and an empty one removes it", () => {
  assert.deepEqual(call("payment_links_set", { amount: 20000, url: "" }).body, { amount: 20000, url: "" });
});

test("a link can be saved for each price and for the token, and for nothing else", () => {
  for (const amount of [...PRICE_TIERS, TOKEN_AMOUNT]) assert.equal(problemWith(tool("payment_links_set").input, { amount, url: "" }), null, String(amount));
  for (const amount of [299, 2001, 22500]) assert.ok(problemWith(tool("payment_links_set").input, { amount, url: "" }), String(amount));
  for (const name of ["payment_links_get", "payment_links_set"]) assert.match(tool(name).description, /₹2,000 token/);
});

test("numbers keeps every figure and cuts only the tail of the ads", () => {
  const ads = Array.from({ length: CREATIVES_MAX + 3 }, (_, i) => ({ creative: `Ad ${i}`, clients: 0 }));
  const out = tool("numbers").shape!({ generatedAt: "t", spendAsOf: null, health: { dot: "green" }, windows: [{ days: 7, creatives: ads }, { days: 30, spend: 5 }] }, {}) as {
    windows: Args[]; health: unknown;
  };
  assert.deepEqual(out.health, { dot: "green" });
  assert.equal((out.windows[0].creatives as unknown[]).length, CREATIVES_MAX);
  assert.equal(out.windows[0].moreCreatives, 3);
  assert.deepEqual(out.windows[1], { days: 30, spend: 5, creatives: [], moreCreatives: 0 });

  const counts = { finished: 4, fit: 2, unmarked: 1 };
  const sinceChange = { date: "2026-12-20", counts, before: counts, spend: null };
  const since = tool("numbers").shape!({ windows: [{ days: 7, counts, costPerFitCame: null }], sinceChange }, {}) as { windows: Args[]; sinceChange: unknown };
  assert.deepEqual([since.windows[0].counts, since.windows[0].costPerFitCame, since.sinceChange], [counts, null, sinceChange]);
});

test("retention answers counts, without the list of women", () => {
  const report = {
    line: "Retention (report only): 4 message rows…", messageRows: 4, folders: null, people: 1, perRun: { messageRows: 4, folders: 0 },
    kept: { client: 2 }, list: [{ name: "Asha", last4: "0001" }], more: 0, limits: { nonClientDays: 180, unmatchedFolderDays: 30 },
  };
  const out = tool("retention").shape!({ ok: true, checkedAt: "t", report }, {}) as Args;
  assert.deepEqual(Object.keys(out).sort(), ["checkedAt", "folders", "kept", "limits", "line", "messageRows", "people", "perRun"]);
  assert.equal(out.folders, null, "not checked stays not checked");
  assert.doesNotMatch(JSON.stringify(out), /Asha|0001/);
});

test("the WhatsApp check leaves out its setup details and the sheet's own error text", () => {
  const out = tool("whatsapp_status").shape!({
    sending: "ok", receiving: "unknown", optedOut: 2, delivery: null, automations: [], inbox: { readable: false },
    env: { token: true }, webhook: { callbackUrl: "x" }, signatureMode: "enforce", templateLanguage: "en",
    actions: ["Set A.", "Inbox unreadable — check Google Sheets env vars. (sheet-id-here)"],
  }, {}) as Args;
  assert.deepEqual(Object.keys(out).sort(), ["actions", "automations", "delivery", "inbox", "optedOut", "receiving", "sending", "templates"]);
  assert.equal(out.templates, null, "Meta not asked is null, never an empty list");
  assert.equal(out.delivery, null, "unreadable stays null, never zero");
  assert.deepEqual((out.actions as string[])[0], "Set A.");
  assert.doesNotMatch(JSON.stringify(out), /sheet-id-here/);
});

test("the WhatsApp check lists each template's status at Meta, and nothing else about it", () => {
  const t = { name: "late_reply_v1", language: "en", status: "PENDING", category: "UTILITY" };
  const out = tool("whatsapp_status").shape!({ templates: [{ ...t, id: "900", components: [] }] }, {}) as Args;
  assert.deepEqual(out.templates, [t]);
  assert.equal((tool("whatsapp_status").shape!({ templates: null }, {}) as Args).templates, null);
});

test("send_health keeps a part that could not be read as null", () => {
  const out = tool("send_health").shape!({ ok: true, generatedAt: "t", windowHours: 24, meta: null, schedule: { bookings: 1 }, lines: ["a"] }, {});
  assert.deepEqual(out, { generatedAt: "t", windowHours: 24, meta: null, schedule: { bookings: 1 }, lines: ["a"] });
});
