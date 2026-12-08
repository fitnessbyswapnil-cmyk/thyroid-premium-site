/**
 * Meta's notice that it changed a template's category (WA-10): reading it,
 * the exact words, one settings row, and one alert that can only go to the
 * owner's own number, through the "Owner alerts" switch.
 *
 * Nothing here reaches Meta or WhatsApp: the database is SQLite in memory and
 * the sender is a fake. Template names are real template names (they are not
 * personal data); every number is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  TEMPLATE_CATEGORY_FIELD,
  TEMPLATE_MOVE_SHOWN_MS,
  categoryUpdatesOf,
  moveDate,
  templateMoveLine,
  templateMoveLines,
  templateMovedAlertText,
  type TemplateMove,
} from "./wa-template-category.ts";
import { readTemplateMoves, recordTemplateMove, storeTemplateMove, type TemplateMoveDeps } from "./wa-template-moves.ts";
import { DAILY_ALERT_CAP, OWNER_ALERT_TEMPLATE, alertCounterKey } from "./owner-alert.ts";
import { MODE_DEFAULTS, type Modes, type SendMode } from "./send-modes.ts";
import { UTILITY_TEMPLATES } from "./wa-optout.ts";
import type { WhatsAppResult } from "./whatsapp.ts";
import { sqliteD1 } from "./sqlite-d1.testkit.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

/** The alert number as the Cloud API wants it. Made up. */
const OWNER_TO = "919999900009";
/** 9-Dec-2026 15:30 IST. */
const NOW = Date.parse("2026-12-09T10:00:00Z");
const DAY = 86_400_000;

const change = (value: Record<string, unknown>, field: string = TEMPLATE_CATEGORY_FIELD) => ({ field, value });
const delivery = (...changes: object[]) => ({ object: "whatsapp_business_account", entry: [{ id: "WABA_TEST", changes }] });

/** A change that has happened, as Meta documents it. */
const moved = (name: string, to: string, from = "UTILITY") =>
  change({ message_template_id: 1234567890, message_template_name: name, message_template_language: "en", previous_category: from, new_category: to });
/** The notice a day before: correct_category is where it is going, new_category is where it is now. */
const willMove = (name: string, to: string, current = "UTILITY") =>
  change({ message_template_id: 1234567890, message_template_name: name, message_template_language: "en", correct_category: to, new_category: current });

// ── Reading the notice ───────────────────────────────────────────────────────

test("a category change that has happened is read by template name and new category", () => {
  const r = categoryUpdatesOf(delivery(moved("call_reminder_1h_v3", "MARKETING")));
  assert.equal(r.seen, 1);
  assert.deepEqual(r.updates, [{ name: "call_reminder_1h_v3", category: "MARKETING" }]);
  assert.deepEqual(r.unreadableKeys, []);
});

test("the day-before notice is read by correct_category, not by new_category (which is where it is today)", () => {
  const r = categoryUpdatesOf(delivery(willMove("call_reminder_1h_v3", "MARKETING", "UTILITY")));
  assert.deepEqual(r.updates, [{ name: "call_reminder_1h_v3", category: "MARKETING" }]);
});

test("only the template_category_update field is read; a messages change is not a notice", () => {
  const r = categoryUpdatesOf(
    delivery(change({ messaging_product: "whatsapp", messages: [{ from: "919999900001", id: "wamid.x", type: "text", text: { body: "hello" } }] }, "messages")),
  );
  assert.deepEqual(r, { seen: 0, updates: [], unreadableKeys: [] });
  for (const junk of [null, undefined, {}, { entry: "x" }, { entry: [{ changes: "x" }] }, { entry: [null] }]) {
    assert.equal(categoryUpdatesOf(junk).seen, 0);
  }
});

test("a notice that cannot be read is dropped, and only its KEY names are kept for the log", () => {
  const r = categoryUpdatesOf(
    delivery(
      change({ message_template_name: "Not A Template Name!", new_category: "MARKETING" }),
      change({ message_template_name: "call_reminder_1h_v3", new_category: "SOMETHING_ELSE", note: "value that must never be logged" }),
      change({ message_template_name: "call_reminder_1h_v3" }),
    ),
  );
  assert.equal(r.seen, 3);
  assert.deepEqual(r.updates, []);
  assert.deepEqual(r.unreadableKeys, [
    ["message_template_name", "new_category"],
    ["message_template_name", "new_category", "note"],
    ["message_template_name"],
  ]);
  assert.ok(!JSON.stringify(r).includes("must never be logged"));
});

test("one notice per template in a delivery, the last one wins; category is read in any letter case", () => {
  const r = categoryUpdatesOf(delivery(moved("booking_cancelled_v2", "marketing"), moved("booking_cancelled_v2", "Utility"), moved("call_reminder_24h_v3", "MARKETING")));
  assert.deepEqual(r.updates, [
    { name: "booking_cancelled_v2", category: "UTILITY" },
    { name: "call_reminder_24h_v3", category: "MARKETING" },
  ]);
});

// ── The exact words ──────────────────────────────────────────────────────────

test("the owner alert and the Today line say exactly the approved words", () => {
  assert.equal(templateMovedAlertText({ name: "call_reminder_1h_v3", category: "MARKETING" }), "Meta moved template call_reminder_1h_v3 to Marketing");
  assert.equal(
    templateMoveLine({ name: "call_reminder_1h_v3", category: "MARKETING", at: NOW }),
    "Meta moved call_reminder_1h_v3 to Marketing on 9 Dec. Tell Claude Code, and do not appeal.",
  );
  // A template parameter is one line of plain text.
  assert.doesNotMatch(templateMovedAlertText({ name: "booking_cancelled_v2", category: "UTILITY" }), /[\n\t]| {2,}/);
});

test("the date on the line is the Indian day", () => {
  assert.equal(moveDate(Date.parse("2026-12-09T18:29:00Z")), "9 Dec");
  assert.equal(moveDate(Date.parse("2026-12-09T18:31:00Z")), "10 Dec", "00:01 IST is the next day");
  assert.equal(moveDate(0), "");
  assert.equal(moveDate(Number.NaN), "");
});

test("Today keeps a line while the code's Utility list disagrees with Meta, and drops an agreed one after 14 days", () => {
  const utility = (name: string) => name === "on_the_list";
  const old = NOW - TEMPLATE_MOVE_SHOWN_MS - DAY;
  const moves: TemplateMove[] = [
    // On the Utility list, Meta says Marketing: stays however old, until a pull request changes the list.
    { name: "on_the_list", category: "MARKETING", at: old },
    // Not on the list, Meta says Utility: stays too.
    { name: "not_listed_now_utility", category: "UTILITY", at: old },
    // Already agreed (a template the list never had): shown while fresh, gone when old.
    { name: "never_listed_fresh", category: "MARKETING", at: NOW - DAY },
    { name: "never_listed_old", category: "MARKETING", at: old },
  ];
  const lines = templateMoveLines(moves, utility, NOW);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^Meta moved never_listed_fresh to Marketing on 8 Dec\./, "newest first");
  assert.ok(lines.some((l) => l.startsWith("Meta moved on_the_list to Marketing")));
  assert.ok(lines.some((l) => l.startsWith("Meta moved not_listed_now_utility to Utility")));
  assert.ok(!lines.some((l) => l.includes("never_listed_old")));
  assert.deepEqual(templateMoveLines(null, utility, NOW), []);
  assert.deepEqual(templateMoveLines([], utility, NOW), []);
});

// ── One notice, start to finish ──────────────────────────────────────────────

const modesOf = (owner_alerts: SendMode): Modes => ({ ...MODE_DEFAULTS, owner_alerts });
type Sent = { to: string; template: string; params: string[] };

function rig(over: { mode?: SendMode; phone?: string; result?: WhatsAppResult; now?: number } = {}) {
  const d = sqliteD1();
  const sent: Sent[] = [];
  const logs: string[] = [];
  const state = { mode: over.mode ?? ("on" as SendMode), now: over.now ?? NOW };
  const deps: TemplateMoveDeps = {
    db: async () => d.db,
    ownerPhone: () => over.phone ?? OWNER_TO,
    modes: async () => modesOf(state.mode),
    send: async (to, template, params) => {
      sent.push({ to, template, params });
      return over.result ?? { sent: true, messageId: "wamid.test" };
    },
    now: () => state.now,
    log: (l) => logs.push(l),
    error: (l) => logs.push(l),
  };
  const rows = () =>
    (d.sql.prepare("SELECT key, value, updated_at FROM settings WHERE key LIKE 'tplcat:%' ORDER BY key").all() as { key: string; value: string; updated_at: number }[]).map((r) => ({ ...r }));
  return { d, deps, sent, logs, state, rows };
}

const MOVE = { name: "call_reminder_1h_v3", category: "MARKETING" } as const;

test("SENDS: switch on, one notice is one settings row and one alert, to OWNER_ALERT_PHONE and nobody else", async () => {
  const r = rig({ mode: "on" });
  assert.deepEqual(await recordTemplateMove(MOVE, r.deps), { stored: "new", alert: "sent" });
  assert.deepEqual(r.rows(), [{ key: "tplcat:call_reminder_1h_v3", value: "MARKETING", updated_at: NOW }]);
  assert.deepEqual(r.sent, [{ to: OWNER_TO, template: OWNER_ALERT_TEMPLATE, params: ["Meta moved template call_reminder_1h_v3 to Marketing"] }]);
});

test("BLOCKS: switch off (the default) sends nothing, and the row is still stored for Today", async () => {
  assert.equal(MODE_DEFAULTS.owner_alerts, "off", "the switch starts off");
  const r = rig({ mode: "off" });
  assert.deepEqual(await recordTemplateMove(MOVE, r.deps), { stored: "new", alert: "off" });
  assert.deepEqual(r.sent, []);
  assert.equal(r.rows().length, 1);
});

test("BLOCKS: \"owner\" mode is for his test identities, and a notice is about nobody, so it sends nothing", async () => {
  const r = rig({ mode: "owner" });
  assert.deepEqual(await recordTemplateMove(MOVE, r.deps), { stored: "new", alert: "off" });
  assert.deepEqual(r.sent, []);
});

test("BLOCKS: OWNER_ALERT_PHONE unset sends nothing", async () => {
  const r = rig({ mode: "on", phone: "" });
  assert.deepEqual(await recordTemplateMove(MOVE, r.deps), { stored: "new", alert: "off" });
  assert.deepEqual(r.sent, []);
});

test("a redelivery, or the \"has happened\" notice a day after the \"will happen\" one, alerts nobody twice", async () => {
  const r = rig({ mode: "on" });
  await recordTemplateMove(MOVE, r.deps);
  r.state.now = NOW + DAY;
  assert.deepEqual(await recordTemplateMove(MOVE, r.deps), { stored: "same", alert: "duplicate" });
  assert.equal(r.sent.length, 1);
  assert.equal(r.rows()[0].updated_at, NOW, "the date on Today stays the day he was first told");
});

test("a later move to another category is news again: the row changes and one more alert goes", async () => {
  const r = rig({ mode: "on" });
  await recordTemplateMove(MOVE, r.deps);
  r.state.now = NOW + 3 * DAY;
  assert.deepEqual(await recordTemplateMove({ name: MOVE.name, category: "UTILITY" }, r.deps), { stored: "new", alert: "sent" });
  assert.deepEqual(r.rows(), [{ key: "tplcat:call_reminder_1h_v3", value: "UTILITY", updated_at: NOW + 3 * DAY }]);
  assert.equal(r.sent.length, 2);
  assert.equal(r.sent[1].params[0], "Meta moved template call_reminder_1h_v3 to Utility");
  assert.ok(r.sent.every((s) => s.to === OWNER_TO), "only ever his own number");
});

test("no ledger means no send: nothing can be stored or counted", async () => {
  const r = rig({ mode: "on" });
  const out = await recordTemplateMove(MOVE, { ...r.deps, db: async () => null });
  assert.deepEqual(out, { stored: "unknown", alert: "no_ledger" });
  assert.deepEqual(r.sent, []);
  const saved = console.error;
  console.error = () => {};
  try {
    const down = sqliteD1({ failWrites: true });
    assert.deepEqual(await recordTemplateMove(MOVE, { ...r.deps, db: async () => down.db }), { stored: "unknown", alert: "no_ledger" });
  } finally {
    console.error = saved;
  }
  assert.deepEqual(r.sent, []);
});

test("the alert counts toward the same daily cap as every other owner alert, and is held at the cap", async () => {
  const r = rig({ mode: "on" });
  await recordTemplateMove(MOVE, r.deps);
  assert.equal((r.d.sql.prepare("SELECT value FROM settings WHERE key = ?").get(alertCounterKey(NOW)) as { value: string }).value, "1");
  r.d.sql.prepare("UPDATE settings SET value = ? WHERE key = ?").run(String(DAILY_ALERT_CAP), alertCounterKey(NOW));
  assert.deepEqual(await recordTemplateMove({ name: "booking_cancelled_v2", category: "MARKETING" }, r.deps), { stored: "new", alert: "capped" });
  assert.equal(r.sent.length, 1);
  assert.equal(r.rows().length, 2, "the second row is still stored for Today");
});

test("a send Meta refuses is reported, never thrown, and the row stays for Today", async () => {
  const r = rig({ mode: "on", result: { sent: false, error: "131026: Message undeliverable" } });
  assert.deepEqual(await recordTemplateMove(MOVE, r.deps), { stored: "new", alert: "send_failed" });
  assert.equal(r.rows().length, 1);
  const thrower = rig({ mode: "on" });
  const out = await recordTemplateMove(MOVE, { ...thrower.deps, send: async () => { throw new Error("network"); } });
  assert.deepEqual(out, { stored: "new", alert: "send_failed" });
});

test("the log names the template, the category and the outcome, and never his number", async () => {
  const r = rig({ mode: "on" });
  await recordTemplateMove(MOVE, r.deps);
  assert.deepEqual(r.logs, ["[template-category] call_reminder_1h_v3 -> MARKETING stored=new alert=sent"]);
  assert.ok(!r.logs.join("\n").includes(OWNER_TO.slice(-10)));
});

test("Today reads every stored notice in ONE read; no database or a failed read is null (no line, no guess)", async () => {
  const r = rig({ mode: "off" });
  await recordTemplateMove(MOVE, r.deps);
  r.state.now = NOW + DAY;
  await recordTemplateMove({ name: "booking_cancelled_v2", category: "UTILITY" }, r.deps);
  // A row that is not a notice, and one whose value is not a category, are left out.
  await storeTemplateMove(r.d.db, { name: "odd_value", category: "MARKETING" }, NOW);
  r.d.sql.prepare("UPDATE settings SET value = 'nonsense' WHERE key = 'tplcat:odd_value'").run();
  r.d.sql.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('mode:owner_alerts', 'on', 1)").run();
  const before = r.d.reads();
  const moves = await readTemplateMoves(r.d.db);
  assert.equal(r.d.reads() - before, 1);
  assert.deepEqual(
    [...(moves ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [
      { name: "booking_cancelled_v2", category: "UTILITY", at: NOW + DAY },
      { name: "call_reminder_1h_v3", category: "MARKETING", at: NOW },
    ],
  );
  assert.equal(await readTemplateMoves(null), null);
  const saved = console.error;
  console.error = () => {};
  try {
    assert.equal(await readTemplateMoves(sqliteD1({ failReads: true }).db), null);
  } finally {
    console.error = saved;
  }
});

// ── Wiring ───────────────────────────────────────────────────────────────────

test("the Utility list is never changed at run time: nothing in the notice path writes to it", () => {
  const moves = src("lib/wa-template-moves.ts");
  const pure = src("lib/wa-template-category.ts");
  assert.doesNotMatch(moves, /UTILITY_TEMPLATES\.(add|delete|clear)/);
  assert.doesNotMatch(moves, /from "\.\/wa-optout\.ts"/, "the notice path does not even import the list");
  assert.doesNotMatch(pure, /^import /m, "the reader has no import at all");
  assert.ok(UTILITY_TEMPLATES.has("call_reminder_1h_v3"), "the list is as the last pull request left it");
  assert.match(src("lib/wa-optout.ts"), /A template Meta has moved to Marketing must be taken off this list in the\s+\* next pull request/);
});

test("the notice path has one sender call, to the owner alert template, not mirrored into the Messages tab", () => {
  const moves = src("lib/wa-template-moves.ts");
  assert.equal(moves.split("sendWhatsAppTemplate(").length - 1, 1);
  assert.match(moves, /sendWhatsAppTemplate\(recipient, template, params, undefined, undefined, false\)/);
  assert.match(moves, /await send\(to, OWNER_ALERT_TEMPLATE, \[templateMovedAlertText\(u\)\]\)/);
  assert.match(moves, /const to = \(deps\.ownerPhone \?\? ownerAlertPhone\)\(\);/);
  assert.doesNotMatch(moves, /sendWhatsAppText|sendWhatsAppButtons|sendWhatsAppVideo/);
});

test("the webhook route hands a notice to recordTemplateMove, and Today shows the lines", () => {
  const route = src("app/api/whatsapp-webhook/route.ts");
  assert.match(route, /onTemplateCategory: \(u\) => recordTemplateMove\(u\),/);
  const today = src("app/api/admin/today/route.ts");
  assert.match(today, /const templateMovesP = getLedgerDb\(\)\.then\(readTemplateMoves\);/);
  assert.match(today, /templateMoveLines\(await templateMovesP, \(name\) => UTILITY_TEMPLATES\.has\(name\), Date\.now\(\)\)/);
  assert.match(today, /\n\s+templateNotices,\n/, "the lines are in the reply");
  const screen = src("app/admin/Today.tsx");
  assert.match(screen, /\(d\?\.templateNotices \?\? \[\]\)\.map\(\(line\) => \(/);
});
