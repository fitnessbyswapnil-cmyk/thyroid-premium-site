/**
 * /api/admin/meta-test-code: the Meta Test Events code the owner pastes on his
 * desk (lib/meta-test-code).
 *
 *   GET            -> 200 { active, stored, events }
 *                     active: { code, until } while a code works, else null
 *                     stored: false = no D1 here (then hint says so)
 *                     events: his last test events as { event, at, outcome },
 *                     null when only that list could not be read
 *   POST { code }  -> saves it for two hours, in place of any before it. Answers like GET.
 *   DELETE         -> removes it. Answers like GET.
 *
 *   400 { error: "bad_json" | "bad_code", hint }
 *   503 { error: "no_database" | "read_failed", hint }
 *   502 { error: "save_failed", hint }
 *
 * The code is never logged.
 *
 * Auth: x-admin-key, like the rest of /api/admin/*. The Duet key is refused.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey } from "../_lib";
import { getLedgerDb } from "@/lib/ledger";
import { NO_DATABASE_HINT, cleanTestCode, clearMetaTestCode, lastTestEvents, loadMetaTestCode, saveMetaTestCode } from "@/lib/meta-test-code";

export const dynamic = "force-dynamic";

const fail = (status: number, error: string, hint: string) => NextResponse.json({ error, hint }, { status });
const unauthorized = () => fail(401, "unauthorized", "The admin key is missing or wrong.");
/** An error's text for the log, with anything shaped like a code taken out. */
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/TEST\d+/gi, "[code]");

/** The GET answer. Throws when the code cannot be read; a failed events list is null. */
async function readAll() {
  const [{ active, stored }, events] = await Promise.all([
    loadMetaTestCode(),
    lastTestEvents().catch((err) => {
      console.error("[admin/meta-test-code] events read failed:", errText(err));
      return null;
    }),
  ]);
  return { active, stored, events, ...(stored ? {} : { hint: NO_DATABASE_HINT }) };
}

/** Runs one change, then answers like GET. */
async function change(what: "save" | "clear", work: () => Promise<unknown>) {
  // Checked first so "nowhere to save" is its own answer, not a generic failure.
  if (!(await getLedgerDb())) return fail(503, "no_database", NO_DATABASE_HINT);
  try {
    await work();
  } catch (err) {
    console.error(`[admin/meta-test-code] ${what} failed:`, errText(err));
    return fail(502, "save_failed", what === "save" ? "The code did not save. Try again." : "The code was not removed. Press Stop again.");
  }
  try {
    return NextResponse.json(await readAll());
  } catch (err) {
    console.error(`[admin/meta-test-code] ${what} done, but the read-back failed:`, errText(err));
    return fail(503, "read_failed", `${what === "save" ? "Saved" : "Removed"}, but the code could not be read back. Reload to see it.`);
  }
}

export async function GET(req: NextRequest) {
  if (!checkAdminKey(req)) return unauthorized();
  try {
    return NextResponse.json(await readAll());
  } catch (err) {
    console.error("[admin/meta-test-code] read failed:", errText(err));
    return fail(503, "read_failed", "The test code could not be read just now. Reload in a moment.");
  }
}

export async function POST(req: NextRequest) {
  if (!checkAdminKey(req)) return unauthorized();
  let body: { code?: unknown } | null;
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail(400, "bad_json", "The request was not JSON.");
  }
  const code = cleanTestCode(body?.code);
  if (!code) return fail(400, "bad_code", "The code looks like TEST12345. Copy it from Meta's Test Events page.");
  return change("save", () => saveMetaTestCode(code));
}

export async function DELETE(req: NextRequest) {
  if (!checkAdminKey(req)) return unauthorized();
  return change("clear", () => clearMetaTestCode());
}
