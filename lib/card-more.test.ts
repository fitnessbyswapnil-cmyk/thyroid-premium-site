/**
 * OPS-03: the card keeps four steps' actions in sight and tucks the rest
 * under one control, worded "More". Nothing an action does changes.
 *
 * The rule (lib/card-more) is called directly. The card's own wiring is
 * checked in its source, because the risk is a button quietly leaving the
 * card, or an action under "More" being a different button from the one it
 * was.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CARD_STEPS_IN_SIGHT, MORE_WORD, quietLinkStaysInSight, splitForMore, staysInSight, type QuietLink } from "./card-more.ts";
import { STEPS, type StepKey } from "./next-action.ts";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");
const CARD = read("app/admin/JourneyCard.tsx");

test('the control\'s one word is "More"', () => {
  assert.equal(MORE_WORD, "More");
});

test("in sight: Confirm, Report, Call and Paid, by the strip's own names; under More: every other step", () => {
  // Read off the strip by key, so a step added to it later is sorted on purpose, not by position.
  const label = (k: StepKey) => STEPS.find((s) => s.key === k)?.label;
  assert.deepEqual(CARD_STEPS_IN_SIGHT.map(label), ["Confirm", "Report", "Call", "Paid"]);
  const tuckedSteps = STEPS.filter((s) => !staysInSight(s.key)).map((s) => s.label);
  assert.deepEqual(tuckedSteps, ["Lead", "Summary", "Onboard"]);
  for (const s of STEPS) assert.equal(typeof staysInSight(s.key), "boolean", `${s.key} is sorted one way or the other`);
});

test("splitForMore sorts the secondary actions and keeps every one, in its own order", () => {
  const actions = [
    { id: "thanks", step: "call" },
    { id: "notes_after", step: "summary" },
    { id: "paid_ask", step: "paid" },
    { id: "onboard", step: "onboard" },
    { id: "precall", step: "report" },
    { id: "lead_nudge", step: "lead" },
    { id: "reminder", step: "confirm" },
  ] as const satisfies readonly { id: string; step: StepKey }[];
  const { shown, more } = splitForMore(actions);
  assert.deepEqual(shown.map((a) => a.id), ["thanks", "paid_ask", "precall", "reminder"]);
  assert.deepEqual(more.map((a) => a.id), ["notes_after", "onboard", "lead_nudge"]);
  assert.equal(shown.length + more.length, actions.length, "no action is dropped");
  // The same objects, untouched: sorting changes no action.
  assert.equal(shown[0], actions[0]);
  assert.equal(more[0], actions[1]);
  assert.deepEqual(splitForMore([]), { shown: [], more: [] });
});

test("of the quiet links, her WhatsApp chat and her report stay in sight", () => {
  const links: QuietLink[] = ["whatsapp", "drive", "notes", "summary", "report"];
  assert.deepEqual(links.filter(quietLinkStaysInSight), ["whatsapp", "report"]);
});

// ── The card ────────────────────────────────────────────────────────────────

/** The card's render, cut at its landmarks. */
const at = (needle: string) => {
  const i = CARD.indexOf(needle);
  assert.ok(i > 0, `the card no longer has: ${needle}`);
  return i;
};
const IN_SIGHT_ROW = at("{/* In sight: the one control that opens the rest. Her report is at the top. */}");
const UNDER_MORE = at('{/* Under "More".');
const QUIET_ROW = at('{/* Quiet links, under "More": everything that is not the next thing. */}');
const AFTER_LINKS = at("{/* Before the call, not after it: the checks missed most often. */}");

test("the primary action never goes under More", () => {
  const primary = at('<ActionView key={`${p.id}:${p.label}`} t={t} card={card} action={p} hooks={hooks} tools={tools} nowMs={nowMs} role="primary" />');
  assert.ok(primary < IN_SIGHT_ROW, "the next thing to do is above the row, always rendered");
  assert.equal((CARD.match(/role="primary"/g) ?? []).length, 1);
  assert.doesNotMatch(CARD, /splitForMore\(\[[^\]]*\bp\b/, "the primary is not passed through the sorter");
  assert.match(CARD, /const tucked = splitForMore\(card\.secondary\);/);
});

test("an action under More is the same button, rendered by the same ActionView", () => {
  const view = '<ActionView key={`${a.id}:${a.label}`} t={t} card={card} action={a} hooks={hooks} tools={tools} nowMs={nowMs} role="secondary" />';
  assert.equal(CARD.split(view).length - 1, 2, "the in-sight list and the More list render an action the same way");
  assert.match(CARD, /\{tucked\.shown\.map\(\(a\) => \(/);
  assert.match(CARD.slice(UNDER_MORE, QUIET_ROW), /\{tucked\.more\.map\(\(a\) => \(/);
  assert.doesNotMatch(CARD, /card\.secondary\.map\(/, "no third list that would show an action twice");
});

test("one control, the kit's button, worded by MORE_WORD, shown only when there is something under it", () => {
  const row = CARD.slice(IN_SIGHT_ROW, UNDER_MORE);
  assert.match(
    row,
    /\{hasMore \? \(\s*<Button t=\{t\} variant="quiet" size="sm" ariaExpanded=\{more\} onClick=\{\(\) => setMore\(\(m\) => !m\)\}>\s*\{MORE_WORD\}\s*<\/Button>\s*\) : null\}/,
  );
  assert.equal((CARD.match(/\{MORE_WORD\}/g) ?? []).length, 1, "one More control on a card");
  assert.doesNotMatch(CARD, />\s*More\s*</, "the word is not typed into the card a second time");
  assert.match(CARD, /const \[more, setMore\] = useState\(false\);/, "shut until he opens it");
  assert.match(CARD, /const hasMore = tucked\.more\.length > 0 \|\| !!card\.phone \|\| showNotes \|\| showSummary;/);
});

test("what is under More is hidden, not unmounted, so a send in flight keeps its guard", () => {
  const under = CARD.slice(UNDER_MORE, AFTER_LINKS);
  assert.equal((under.match(/display: more \? "flex" : "none"/g) ?? []).length, 2, "the tucked actions and the quiet links");
  assert.doesNotMatch(under, /\{more \? \(|\{more && /, "nothing under More is rendered only while it is open");
});

test("the quiet links sit where the rule puts them, and none was dropped", () => {
  // In sight is everything above "More": her report button sits at the top of the card, beside her status.
  const inSight = CARD.slice(0, UNDER_MORE);
  const quiet = CARD.slice(QUIET_ROW, AFTER_LINKS);
  const mark: Record<QuietLink, RegExp> = {
    whatsapp: /href=\{card\.wa\}/,
    drive: /onClick=\{\(\) => void tools\.openFolder\(\)\}/,
    notes: /title="Open her call-notes Doc" onClick=\{\(\) => void tools\.openNotes\(\)\}/,
    summary: /title="Make her summary PDF again" onClick=\{\(\) => void tools\.makeSummary\(\)\}/,
    report: /<ReportButton t=\{t\} adminKey=\{hooks\.adminKey\} name=\{card\.name\} report=\{card\.report\} reportPending=\{card\.reportPending\} \/>/,
  };
  for (const link of Object.keys(mark) as QuietLink[]) {
    const stays = quietLinkStaysInSight(link);
    assert.equal(mark[link].test(inSight), stays, `${link}: in sight`);
    assert.equal(mark[link].test(quiet), !stays, `${link}: under More`);
  }
});

test("the kit's button says whether the control is open, and only when asked to", () => {
  const kit = read("app/admin/ui/Button.tsx");
  assert.match(kit, /ariaExpanded\?: boolean;/);
  assert.match(kit, /aria-expanded=\{ariaExpanded\}/);
});

test('the comment on "Did she join?" says what the tap sends', () => {
  const doc = CARD.slice(CARD.indexOf("// ── Did she join?"), CARD.indexOf("function MarkCallControl("));
  assert.doesNotMatch(doc, /Nothing here reaches Meta/);
  assert.match(doc, /CallHeld/);
  // And the tap is unchanged: the same route, the same body.
  assert.match(CARD, /"\/api\/admin\/call-outcome"/);
});
