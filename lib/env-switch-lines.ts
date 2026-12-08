/**
 * lib/env-switch-lines.ts — PURE. The sentences the admin screen shows for
 * the two message switches (lib/env-switches), one line per switch.
 *
 * Kept apart from lib/env-switches on purpose: that file imports the senders'
 * own parsers, which must never be bundled for the browser. This one imports
 * only its TYPES, so the client component can use it.
 *
 * `alert` is true whenever a switch is not "on": the screen prints that line
 * in red, because until both read ON a real lead does not get the new flow.
 *
 * The words are pinned in lib/env-switches.test.ts.
 */
import type { EnvSwitch, EnvSwitchStatus } from "./env-switches.ts";

export const ENV_SWITCHES_TITLE = "Message switches (set in Cloudflare)";

export type EnvSwitchLine = { key: keyof EnvSwitchStatus; text: string; alert: boolean };

const TYPO = "A value is set but it is not 'on' or 'owner'. Check for a typo.";

function templatesLine(s: EnvSwitch): string {
  if (s.mode === "on") return "New booked-call messages: ON for everyone.";
  if (s.mode === "owner") return "New booked-call messages: OWNER ONLY. Real leads still get the old messages, with no Meet link.";
  return s.set ? `New booked-call messages: OFF. ${TYPO}` : "New booked-call messages: OFF.";
}

function storyLine(s: EnvSwitch): string {
  if (s.mode === "on") return "Pre-call story: ON for every lead (your own test numbers are skipped).";
  if (s.mode === "owner") return "Pre-call story: OWNER ONLY (only your own test numbers get it).";
  return s.set ? `Pre-call story: OFF. ${TYPO}` : "Pre-call story: OFF.";
}

export function envSwitchLines(status: EnvSwitchStatus): EnvSwitchLine[] {
  return [
    { key: "WA_TEMPLATES_V3", text: templatesLine(status.WA_TEMPLATES_V3), alert: status.WA_TEMPLATES_V3.mode !== "on" },
    { key: "PRECALL_STORY_AUTOSEND", text: storyLine(status.PRECALL_STORY_AUTOSEND), alert: status.PRECALL_STORY_AUTOSEND.mode !== "on" },
  ];
}
