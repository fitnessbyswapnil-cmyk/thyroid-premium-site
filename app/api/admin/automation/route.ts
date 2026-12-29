/**
 * /api/admin/automation — the switches in lib/automation-flags (on / off) and
 * the three-way modes in lib/send-modes (off / owner / on).
 *
 *   GET                    -> 200 { flags, stored, modes, ownerAlertPhone, ownerTestList, switches, jobsOn }
 *                             stored:false = no D1 here (every switch and mode off)
 *                             ownerAlertPhone: "set" | "unset", never the number
 *                             ownerTestList = { emails, phones }: how many entries the Worker settings
 *                             OWNER_TEST_EMAILS and OWNER_TEST_PHONES hold. Counts only, never a value.
 *                             switches: the mode of the two message switches set in
 *                             Cloudflare (lib/env-switches), read-only: mode words
 *                             only, never a value. Also on the 503 read_failed answer.
 *                             jobsOn: whether the five-minute poll runs all its jobs
 *                             (the call fee's job runs either way).
 *   POST { key, on }       -> 200 { flags, stored: true, modes, ownerAlertPhone }
 *   POST { mode, value }   -> 200 { flags, stored: true, modes, ownerAlertPhone }
 *
 *   400 { error: "bad_json" | "unknown_flag" | "unknown_mode" | "bad_value", hint }
 *   409 { error: "coming_later", hint }            followups_enabled / onboarding_enabled
 *   503 { error: "no_database" | "read_failed", hint, flags, modes }   all off on these
 *   502 { error: "save_failed", hint }
 *
 * Every switch defaults OFF and a failed read is never shown as a real state:
 * the screen says the switches could not be read instead.
 *
 * Auth: x-admin-key, like the rest of /api/admin/*.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { COMING_LATER, NO_DATABASE_HINT, defaultFlags, isFlagKey, loadFlags, setFlag } from "@/lib/automation-flags";
import { envSwitchStatus, timedJobsOn } from "@/lib/env-switches";
import { allModesOff, isModeKey, isSendMode, loadModes, setMode } from "@/lib/send-modes";
import { ownerAlertPhoneStatus } from "@/lib/owner-alert";
import { getLedgerDb } from "@/lib/ledger";
import { ownerTestListCounts } from "@/lib/owner-filter";

export const dynamic = "force-dynamic";

const fail = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status });
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Both stores, read together. Throws when either cannot be read. */
async function readAll() {
  const [f, m] = await Promise.all([loadFlags(), loadModes()]);
  return { flags: f.flags, stored: f.stored && m.stored, modes: m.modes, ownerAlertPhone: ownerAlertPhoneStatus() };
}

const allOff = () => ({ flags: defaultFlags(), modes: allModesOff() });

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return fail(401, { error: "unauthorized", hint: "The admin key is missing or wrong." });
  // Parsed mode words only. They do not depend on D1, so they go out either way.
  const switches = envSwitchStatus(process.env);
  try {
    const all = await readAll();
    const ownerTestList = ownerTestListCounts();
    return NextResponse.json({ ...all, ownerTestList, switches, jobsOn: timedJobsOn(), ...(all.stored ? {} : { hint: NO_DATABASE_HINT }) });
  } catch (err) {
    console.error("[admin/automation] read failed:", errText(err));
    return fail(503, { error: "read_failed", ...allOff(), switches, hint: "The switches could not be read just now. Reload in a moment." });
  }
}

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return fail(401, { error: "unauthorized", hint: "The admin key is missing or wrong." });
  let body: { key?: unknown; on?: unknown; mode?: unknown; value?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail(400, { error: "bad_json", hint: "The request was not JSON." });
  }

  // A three-way mode: { mode, value }. Anything else about it is a 400.
  const isModeRequest = body !== null && typeof body === "object" && "mode" in body;
  let save: () => Promise<void>;
  let what: string;
  if (isModeRequest) {
    const name = body.mode;
    const value = body.value;
    if (!isModeKey(name)) return fail(400, { error: "unknown_mode", hint: `There is no switch called "${String(name ?? "")}".` });
    if (!isSendMode(value)) return fail(400, { error: "bad_value", hint: 'A mode is "off", "owner" or "on".' });
    save = () => setMode(name, value);
    what = `mode ${name} -> ${value}`;
  } else {
    const key = body?.key;
    if (!isFlagKey(key)) return fail(400, { error: "unknown_flag", hint: `There is no switch called "${String(key ?? "")}".` });
    if (typeof body.on !== "boolean") return fail(400, { error: "bad_value", hint: "A switch is on or off: send true or false." });
    if (COMING_LATER.has(key) && body.on) {
      return fail(409, { error: "coming_later", hint: "This one is not built yet, so it stays off." });
    }
    const on = body.on;
    save = () => setFlag(key, on);
    what = `${key} -> ${on ? "on" : "off"}`;
  }

  // Checked first so "nowhere to save" is its own answer, not a generic failure.
  if (!(await getLedgerDb())) return fail(503, { error: "no_database", ...allOff(), hint: NO_DATABASE_HINT });
  try {
    await save();
  } catch (err) {
    console.error(`[admin/automation] save failed (${what}):`, errText(err));
    return fail(502, { error: "save_failed", hint: "The switch did not save. Press it again." });
  }
  try {
    const all = await readAll();
    console.log(`[admin/automation] ${what}`);
    return NextResponse.json(all);
  } catch (err) {
    console.error("[admin/automation] saved, but the read-back failed:", errText(err));
    return fail(503, { error: "read_failed", ...allOff(), hint: "Saved, but the switches could not be read back. Reload to see them." });
  }
}
