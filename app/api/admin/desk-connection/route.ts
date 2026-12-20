/**
 * /api/admin/desk-connection — the connection between his Claude desk and this
 * website (/api/desk-mcp). Settings and /admin/connect call it.
 *
 *   GET    -> 200 { exists, createdAt, lastUsedAt }   times in epoch ms, or null
 *   POST   -> 200 { to }   he pressed Allow. Body: { ask }, the query string
 *             Claude opened /admin/connect with. `to` is Claude's own address
 *             with a one-time code (lib/desk-mcp/sign-in.ts).
 *   DELETE -> 200 { exists: false, createdAt: null, lastUsedAt: null }
 *
 *   400 { error: "bad_ask", hint }
 *   401 { error: "unauthorized", hint }
 *   403 { error: "owner_only", hint }     any desk key but the owner's
 *   503 { error: "read_failed" | "save_failed", hint }
 *
 * Every answer is no-store. Auth: x-admin-key, the owner key only.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, deskKeyRoleOf } from "../_lib";
import { readAsk } from "@/lib/desk-mcp/ask";
import { deskKeyStatus, revokeDeskKey } from "@/lib/desk-mcp/key";
import { allowSignIn } from "@/lib/desk-mcp/sign-in";

export const dynamic = "force-dynamic";

const answer = (body: Record<string, unknown>, status = 200) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/** The refusal for anyone but the owner, or null when it is him. */
function refused(req: NextRequest): NextResponse | null {
  if (!checkAdminKey(req)) return answer({ error: "unauthorized", hint: "That password is not right." }, 401);
  if (deskKeyRoleOf(req) !== "owner") return answer({ error: "owner_only", hint: "Only the owner can do this." }, 403);
  return null;
}

function failed(what: string, err: unknown, error: "read_failed" | "save_failed", hint: string): NextResponse {
  console.error(`[admin/desk-connection] ${what} failed:`, err instanceof Error ? err.message : String(err));
  return answer({ error, hint }, 503);
}

export async function GET(req: NextRequest) {
  const no = refused(req);
  if (no) return no;
  try {
    return answer({ ...(await deskKeyStatus()) });
  } catch (err) {
    return failed("read", err, "read_failed", "The connection could not be checked just now. Try again in a moment.");
  }
}

export async function POST(req: NextRequest) {
  const no = refused(req);
  if (no) return no;
  const body = (await req.json().catch(() => null)) as { ask?: unknown } | null;
  const ask = typeof body?.ask === "string" ? readAsk(body.ask) : null;
  if (!ask) return answer({ error: "bad_ask", hint: "This did not come from Claude. Go back to Claude and press Connect again." }, 400);
  try {
    return answer({ to: await allowSignIn(ask) });
  } catch (err) {
    return failed("allow", err, "save_failed", "That did not work. Press Allow again in a moment.");
  }
}

export async function DELETE(req: NextRequest) {
  const no = refused(req);
  if (no) return no;
  try {
    await revokeDeskKey();
    console.log("[admin/desk-connection] the connection was turned off");
    return answer({ exists: false, createdAt: null, lastUsedAt: null });
  } catch (err) {
    return failed("turn off", err, "save_failed", "The connection could not be turned off. Try again in a moment.");
  }
}
