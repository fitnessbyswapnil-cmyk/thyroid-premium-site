/**
 * /api/admin/desk-key — the key his Claude desk uses to reach /api/desk-mcp
 * (lib/desk-mcp/key.ts). "Connect your Claude desk" in Settings calls it.
 *
 *   GET    -> 200 { exists, createdAt, lastUsedAt }   times in epoch ms, or null
 *   POST   -> 200 { key, exists, createdAt, lastUsedAt }   makes a key, replacing any
 *             other. This answer is the only place the key ever appears: what is
 *             stored is its hash.
 *   DELETE -> 200 { exists: false, createdAt: null, lastUsedAt: null }
 *
 *   401 { error: "unauthorized", hint }
 *   403 { error: "owner_only", hint }     any desk key but the owner's
 *   503 { error: "read_failed" | "save_failed", hint }
 *
 * Every answer is no-store. Auth: x-admin-key, the owner key only.
 */
import { NextRequest, NextResponse } from "next/server";
import { checkAdminKey, deskKeyRoleOf } from "../_lib";
import { deskKeyStatus, mintDeskKey, revokeDeskKey } from "@/lib/desk-mcp/key";

export const dynamic = "force-dynamic";

const answer = (body: Record<string, unknown>, status = 200) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/** The refusal for anyone but the owner, or null when it is him. */
function refused(req: NextRequest): NextResponse | null {
  if (!checkAdminKey(req)) return answer({ error: "unauthorized", hint: "The admin key is missing or wrong." }, 401);
  if (deskKeyRoleOf(req) !== "owner") return answer({ error: "owner_only", hint: "Only the owner can do this." }, 403);
  return null;
}

function failed(what: string, err: unknown, error: "read_failed" | "save_failed", hint: string): NextResponse {
  console.error(`[admin/desk-key] ${what} failed:`, err instanceof Error ? err.message : String(err));
  return answer({ error, hint }, 503);
}

export async function GET(req: NextRequest) {
  const no = refused(req);
  if (no) return no;
  try {
    return answer({ ...(await deskKeyStatus()) });
  } catch (err) {
    return failed("read", err, "read_failed", "The key could not be checked just now. Try again in a moment.");
  }
}

export async function POST(req: NextRequest) {
  const no = refused(req);
  if (no) return no;
  try {
    const key = await mintDeskKey();
    console.log("[admin/desk-key] a new key was made");
    return answer({ key, exists: true, createdAt: Date.now(), lastUsedAt: null });
  } catch (err) {
    return failed("make", err, "save_failed", "No key was made. Try again in a moment.");
  }
}

export async function DELETE(req: NextRequest) {
  const no = refused(req);
  if (no) return no;
  try {
    await revokeDeskKey();
    console.log("[admin/desk-key] the key was turned off");
    return answer({ exists: false, createdAt: null, lastUsedAt: null });
  } catch (err) {
    return failed("turn off", err, "save_failed", "The key could not be turned off. Try again in a moment.");
  }
}
