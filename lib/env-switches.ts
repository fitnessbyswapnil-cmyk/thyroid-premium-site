/**
 * lib/env-switches.ts — PURE. The mode of the two message switches that are
 * set in Cloudflare, for the read-only block on the admin screen (WA-01).
 *
 * WA_TEMPLATES_V3 and PRECALL_STORY_AUTOSEND are Worker secrets, so nobody
 * can look the value up. This reports the MODE each one is in: "off", "owner"
 * or "on", parsed by the very functions the senders use (waTemplatesV3Mode,
 * precallStoryMode), so the screen can never disagree with what is sent.
 *
 * `set` says whether a value is there at all. set:true with mode:"off" means
 * a value is there but it is not one of the two accepted words ("On", "on "
 * with a space, "true"): that is how a typo shows.
 *
 * timedJobsOn says whether the worker variable AUTOMATION_JOBS is "on".
 *
 * NOTHING ELSE LEAVES THIS FILE. The result of envSwitchStatus holds the two names, a mode word
 * and a boolean each: never a raw value, and never any other name from the
 * environment. Do not add a name here without the marker test in
 * lib/env-switches.test.ts covering it.
 *
 * Read-only: nothing here decides a send. The senders keep reading their own
 * switch exactly as before.
 */
import { PRECALL_STORY_ENV, precallStoryMode } from "./precall-story.ts";
import { WA_TEMPLATES_V3_ENV, waTemplatesV3Mode } from "./whatsapp.ts";

export type EnvSwitchMode = "off" | "owner" | "on";
export type EnvSwitch = { mode: EnvSwitchMode; set: boolean };
export type EnvSwitchStatus = {
  WA_TEMPLATES_V3: EnvSwitch;
  PRECALL_STORY_AUTOSEND: EnvSwitch;
};

/** The raw environment, or any object shaped like it. Only the two names above are read. */
export type EnvLike = Record<string, string | undefined>;

/** Whether the five-minute poll runs all its jobs (app/api/cron/payment-reminder). The call fee's job runs without it. */
export const timedJobsOn = (env: EnvLike = process.env): boolean => env.AUTOMATION_JOBS === "on";

const isSet = (raw: string | undefined): boolean => typeof raw === "string" && raw !== "";

export function envSwitchStatus(env: EnvLike): EnvSwitchStatus {
  const v3 = env[WA_TEMPLATES_V3_ENV];
  const story = env[PRECALL_STORY_ENV];
  return {
    // `?? null`: waTemplatesV3Mode reads process.env itself when handed
    // undefined, and this function answers only for the object it was given.
    WA_TEMPLATES_V3: { mode: waTemplatesV3Mode(v3 ?? null), set: isSet(v3) },
    PRECALL_STORY_AUTOSEND: { mode: precallStoryMode(story ?? null), set: isSet(story) },
  };
}
