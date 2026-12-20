/**
 * The read-only "Message switches" block on the admin screen (WA-01).
 *
 * Three things are held here:
 *  - the mode shown is the mode the senders act on, for every spelling;
 *  - a value that is there but is not an accepted word shows as a typo;
 *  - nothing but the two names, a mode word and a boolean ever leaves
 *    envSwitchStatus, whatever the environment holds.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { envSwitchStatus, timedJobsOn, type EnvSwitchStatus } from "./env-switches.ts";
import { ENV_SWITCHES_TITLE, envSwitchLines } from "./env-switch-lines.ts";
import { PRECALL_STORY_ENV, precallStoryMode } from "./precall-story.ts";
import { WA_TEMPLATES_V3_ENV, waTemplatesV3Mode } from "./whatsapp.ts";

const NAMES = ["WA_TEMPLATES_V3", "PRECALL_STORY_AUTOSEND"] as const;

/** raw value -> the mode and `set` both switches must report for it. */
const CASES: Array<{ label: string; raw: string | undefined; mode: "off" | "owner" | "on"; set: boolean }> = [
  { label: "on", raw: "on", mode: "on", set: true },
  { label: "owner", raw: "owner", mode: "owner", set: true },
  { label: "unset", raw: undefined, mode: "off", set: false },
  { label: "empty", raw: "", mode: "off", set: false },
  { label: "On (capital)", raw: "On", mode: "off", set: true },
  { label: "on with a trailing space", raw: "on ", mode: "off", set: true },
  { label: "true", raw: "true", mode: "off", set: true },
  { label: "OWNER (capitals)", raw: "OWNER", mode: "off", set: true },
];

test("the names are the ones the senders read", () => {
  assert.equal(WA_TEMPLATES_V3_ENV, "WA_TEMPLATES_V3");
  assert.equal(PRECALL_STORY_ENV, "PRECALL_STORY_AUTOSEND");
  assert.deepEqual(Object.keys(envSwitchStatus({})).sort(), [...NAMES].sort());
});

for (const c of CASES) {
  test(`both switches: ${c.label} -> mode ${c.mode}, set ${c.set}`, () => {
    for (const name of NAMES) {
      const status = envSwitchStatus(c.raw === undefined ? {} : { [name]: c.raw });
      assert.deepEqual(status[name], { mode: c.mode, set: c.set }, name);
    }
  });
}

test("each switch is read from its own name only", () => {
  const status = envSwitchStatus({ WA_TEMPLATES_V3: "on", PRECALL_STORY_AUTOSEND: "owner" });
  assert.deepEqual(status, {
    WA_TEMPLATES_V3: { mode: "on", set: true },
    PRECALL_STORY_AUTOSEND: { mode: "owner", set: true },
  });
});

test("the mode shown is the mode the senders' own parsers give", () => {
  for (const c of CASES) {
    const status = envSwitchStatus(c.raw === undefined ? {} : { WA_TEMPLATES_V3: c.raw, PRECALL_STORY_AUTOSEND: c.raw });
    assert.equal(status.WA_TEMPLATES_V3.mode, waTemplatesV3Mode(c.raw ?? null), `templates, ${c.label}`);
    assert.equal(status.PRECALL_STORY_AUTOSEND.mode, precallStoryMode(c.raw), `story, ${c.label}`);
  }
});

test("it answers for the object it is given, never for the process environment", () => {
  const before = { v3: process.env.WA_TEMPLATES_V3, story: process.env.PRECALL_STORY_AUTOSEND };
  process.env.WA_TEMPLATES_V3 = "on";
  process.env.PRECALL_STORY_AUTOSEND = "on";
  try {
    assert.deepEqual(envSwitchStatus({}), {
      WA_TEMPLATES_V3: { mode: "off", set: false },
      PRECALL_STORY_AUTOSEND: { mode: "off", set: false },
    });
  } finally {
    if (before.v3 === undefined) delete process.env.WA_TEMPLATES_V3;
    else process.env.WA_TEMPLATES_V3 = before.v3;
    if (before.story === undefined) delete process.env.PRECALL_STORY_AUTOSEND;
    else process.env.PRECALL_STORY_AUTOSEND = before.story;
  }
});

test("no input string leaves the function: a marker value never appears in the result or the lines", () => {
  const MARKER = "zzz-secret";
  const status = envSwitchStatus({
    WA_TEMPLATES_V3: MARKER,
    PRECALL_STORY_AUTOSEND: MARKER,
    // Names this block must never report on, in any form.
    WHATSAPP_TOKEN: MARKER,
    WHATSAPP_APP_SECRET: MARKER,
    ADMIN_SECRET: MARKER,
    SOME_OTHER_NAME: MARKER,
  });
  const out = JSON.stringify(status);
  assert.ok(!out.includes(MARKER), "a raw value reached the result");
  assert.deepEqual(Object.keys(status).sort(), [...NAMES].sort(), "a name other than the two switches reached the result");
  for (const name of NAMES) {
    assert.deepEqual(Object.keys(status[name]).sort(), ["mode", "set"]);
    assert.ok(["off", "owner", "on"].includes(status[name].mode));
    assert.equal(typeof status[name].set, "boolean");
  }
  assert.ok(!JSON.stringify(envSwitchLines(status)).includes(MARKER), "a raw value reached the screen's lines");
});

// ── The words on the screen ──────────────────────────────────────────────────

const status = (v3: EnvSwitchStatus["WA_TEMPLATES_V3"], story: EnvSwitchStatus["PRECALL_STORY_AUTOSEND"]): EnvSwitchStatus => ({
  WA_TEMPLATES_V3: v3,
  PRECALL_STORY_AUTOSEND: story,
});
const OFF = { mode: "off", set: false } as const;
const TYPO = { mode: "off", set: true } as const;
const OWNER = { mode: "owner", set: true } as const;
const ON = { mode: "on", set: true } as const;

const textOf = (s: EnvSwitchStatus, key: (typeof NAMES)[number]) => envSwitchLines(s).find((l) => l.key === key)?.text;

test("the block's title", () => {
  assert.equal(ENV_SWITCHES_TITLE, "Message switches (set in Cloudflare)");
});

test("one line per switch, in a fixed order", () => {
  assert.deepEqual(envSwitchLines(status(OFF, OFF)).map((l) => l.key), [...NAMES]);
});

test("the new booked-call messages line, word for word", () => {
  assert.equal(textOf(status(ON, OFF), "WA_TEMPLATES_V3"), "New booked-call messages: ON for everyone.");
  assert.equal(
    textOf(status(OWNER, OFF), "WA_TEMPLATES_V3"),
    "New booked-call messages: OWNER ONLY. Real leads still get the old messages, with no Meet link.",
  );
  assert.equal(textOf(status(OFF, OFF), "WA_TEMPLATES_V3"), "New booked-call messages: OFF.");
  assert.equal(
    textOf(status(TYPO, OFF), "WA_TEMPLATES_V3"),
    "New booked-call messages: OFF. A value is set but it is not 'on' or 'owner'. Check for a typo.",
  );
});

test("the pre-call story line, word for word", () => {
  assert.equal(
    textOf(status(OFF, ON), "PRECALL_STORY_AUTOSEND"),
    "Pre-call story: ON for every lead (your own test numbers are skipped).",
  );
  assert.equal(textOf(status(OFF, OWNER), "PRECALL_STORY_AUTOSEND"), "Pre-call story: OWNER ONLY (only your own test numbers get it).");
  assert.equal(textOf(status(OFF, OFF), "PRECALL_STORY_AUTOSEND"), "Pre-call story: OFF.");
  assert.equal(
    textOf(status(OFF, TYPO), "PRECALL_STORY_AUTOSEND"),
    "Pre-call story: OFF. A value is set but it is not 'on' or 'owner'. Check for a typo.",
  );
});

test("a line is red unless its switch is on", () => {
  const alertOf = (s: EnvSwitchStatus) => envSwitchLines(s).map((l) => l.alert);
  assert.deepEqual(alertOf(status(ON, ON)), [false, false]);
  assert.deepEqual(alertOf(status(OWNER, OWNER)), [true, true]);
  assert.deepEqual(alertOf(status(OFF, OFF)), [true, true]);
  assert.deepEqual(alertOf(status(TYPO, TYPO)), [true, true]);
  assert.deepEqual(alertOf(status(ON, OWNER)), [false, true]);
  assert.deepEqual(alertOf(status(OWNER, ON)), [true, false]);
});

test("with nothing set, as on a local dev server, both lines read OFF", () => {
  assert.deepEqual(envSwitchLines(envSwitchStatus({})).map((l) => l.text), [
    "New booked-call messages: OFF.",
    "Pre-call story: OFF.",
  ]);
});

test("jobsOn: only the exact word on, read from AUTOMATION_JOBS and answered by the automation route", () => {
  for (const v of [undefined, "", "off", "On", "on ", "true"]) assert.equal(timedJobsOn({ AUTOMATION_JOBS: v }), false, String(v));
  assert.equal(timedJobsOn({ AUTOMATION_JOBS: "on" }), true);
  assert.match(readFileSync(new URL("../app/api/admin/automation/route.ts", import.meta.url), "utf8"), /switches, jobsOn: timedJobsOn\(\)/);
});
