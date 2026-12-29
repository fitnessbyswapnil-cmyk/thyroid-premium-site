/** The four call template documents he submits from, held to his words and to the code. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RESUME_BASE } from "./draft-message.ts";
import { FREE_NUDGE_TEXT } from "./reminder-plan.ts";
import { CALL_FEE_RECEIVED_TEMPLATE, CALL_FEE_RECEIVED_TEXT } from "./jobs/call-fee.ts";
import { payLink } from "./pay-link.ts";
import { CALL_FEE_TEXT } from "../app/lib/pricing.ts";
import { SESSION_BOOKED_BASE } from "./waiting-nudge.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

/** The owner's words. */
const OWNER: Record<string, string> = {
  call_fee_received_v1:
    "Hi {{1}}, I have received your ₹199 for the 60-minute consultation call. You have not picked a time yet. Tap the button below to choose one.",
  call_nudge_day1_v1:
    "Hi {{1}}, you finished the thyroid quiz but did not pick a call time. It is 60 minutes, one to one with me, and we go through your latest blood report. The call is ₹199. Book only if you can join on time.",
  call_nudge_day3_v1:
    "Hi {{1}}, many women ask me: my reports are normal, so why is my weight not moving? On the call we look at your report, food and routine together, and I say honestly if I can help. The call is ₹199.",
};
/** The same words in the code. */
const CODE: Record<string, string> = { ...FREE_NUDGE_TEXT, [CALL_FEE_RECEIVED_TEMPLATE]: CALL_FEE_RECEIVED_TEXT };

const DOCS = [
  { name: "call_fee_received_v1", category: "UTILITY", params: 1, button: "Pick my time", base: payLink("") },
  { name: "call_nudge_day1_v1", category: "MARKETING", params: 1, button: "Pick a time", base: RESUME_BASE },
  { name: "call_nudge_day3_v1", category: "MARKETING", params: 1, button: "Pick a time", base: RESUME_BASE },
  { name: "booking_cancelled_v3", category: "UTILITY", params: 2, button: "Pick a new time", base: SESSION_BOOKED_BASE },
];

function read(name: string) {
  const doc = src(`docs/templates/${name}.md`);
  const field = (key: string) => doc.match(new RegExp(`^\\| ${key} \\| (.+) \\|$`, "m"))?.[1] ?? "";
  const part = (heading: string) => doc.split(`\n## ${heading}`)[1]?.split("\n## ")[0] ?? "";
  const body = part("Body (exact)").match(/```text\n([\s\S]*?)\n```/)?.[1] ?? "";
  const button = field("Button").match(/^Visit website, dynamic URL: `([^`]+)` → `([^`]+)`$/);
  return { doc, field, part, body, buttonText: button?.[1] ?? "", buttonUrl: button?.[2] ?? "" };
}

for (const t of DOCS) {
  test(`${t.name}: a draft with its name, category, language and parameter count, for the right account`, () => {
    const { doc, field } = read(t.name);
    assert.match(doc, new RegExp(`^# ${t.name}\n\n\\*\\*DRAFT — NOT SUBMITTED\\.\\*\\*`));
    assert.equal(field("Name"), `\`${t.name}\``);
    assert.equal(field("Category"), t.category);
    assert.equal(field("Language"), "English (`en`)");
    assert.equal(field("Body parameters"), String(t.params));
    assert.equal(field("Header, footer"), "none");
    assert.ok(doc.includes("976081968452524") && doc.includes("60386"));
    // The header line is the one every spec in the folder opens with.
    assert.doesNotMatch(doc.replace("DRAFT — NOT SUBMITTED", ""), /[\u2013\u2014]/);
  });

  test(`${t.name}: the body keeps Meta's placeholder rules and the sample is the same words filled in`, () => {
    const { body, part } = read(t.name);
    const nums = [...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
    assert.deepEqual(nums, Array.from({ length: t.params }, (_, i) => i + 1), "in order, no gap");
    assert.doesNotMatch(body, /^\W*\{\{\d+\}\}|\{\{\d+\}\}\W*$/, "never starts or ends on a placeholder");
    assert.ok(body.length <= 1024);
    const sample = part("Sample");
    const values = new Map([...sample.matchAll(/^- Body `\{\{(\d+)\}\}` = `([^`]+)`$/gm)].map((m) => [m[1], m[2]]));
    const flat = (s: string) => s.replace(/\s+/g, " ").trim();
    const shown = flat([...sample.matchAll(/^> ?(.*)$/gm)].map((m) => m[1]).join(" "));
    assert.equal(shown, `${flat(body.replace(/\{\{(\d+)\}\}/g, (_, n) => values.get(n) ?? "?"))} [${t.button}]`);
  });

  test(`${t.name}: one button to our own page, ending in her lead id`, () => {
    const { buttonText, buttonUrl, doc } = read(t.name);
    assert.equal(buttonText, t.button);
    assert.ok(buttonText.length <= 25);
    assert.equal(buttonUrl, `${t.base}{{1}}`);
    assert.ok(doc.includes(`Button address: \`${t.base}dq_`), "the form's sample address is a whole one");
    const urls = [...doc.matchAll(/https:\/\/[^\s`]+/g)].map((m) => m[0]);
    assert.ok(urls.length >= 3 && urls.every((u) => u.startsWith(t.base)), "no other address to copy by mistake");
  });
}

test("the call fee message and the two nudges are the owner's words exactly", () => {
  for (const [name, words] of Object.entries(OWNER)) assert.equal(read(name).body, words, name);
});

test("the documents and the code hold the same words, and the price is the one the server charges", () => {
  assert.deepEqual(Object.keys(CODE).sort(), Object.keys(OWNER).sort());
  for (const name of Object.keys(OWNER)) {
    assert.equal(CODE[name], read(name).body, name);
    assert.equal(CODE[name].split(CALL_FEE_TEXT).length, 2, name);
  }
});

test("booking_cancelled_v3 has the body of booking_cancelled_v2 with exactly one line changed", () => {
  const v2 = src("docs/whatsapp-premium-copy-2026-12-07.md").split("### `booking_cancelled_v2`")[1]?.match(/```text\n([\s\S]*?)\n```/)?.[1] ?? "";
  const old = "📅 Still want to talk? Pick a new time with the button below.";
  assert.equal(v2.split(old).length, 2, "v2 has the line once");
  const { body } = read("booking_cancelled_v3");
  assert.notEqual(body, v2);
  assert.equal(body, v2.replace(old, "📅 Still want to talk? Choose a new day and time with the button below."));
});

test("each document names the desk row and switch that turn its template on", () => {
  const says = (name: string, row: string, flag: string) =>
    assert.match(read(name).doc.replace(/\s+/g, " "), new RegExp(`"${row}" \\(\`${flag}\`\\)`), name);
  for (const name of Object.keys(FREE_NUDGE_TEXT)) says(name, "Booking reminder templates", "call_nudge_templates_approved");
  says("call_fee_received_v1", "Call fee received", "fee_received_template_approved");
  says("booking_cancelled_v3", "Cancel message with our own page", "cancel_page_template_approved");
});
