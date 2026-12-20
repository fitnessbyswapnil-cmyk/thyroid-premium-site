/**
 * /api/desk-mcp — the desk connection: a private MCP server (Streamable HTTP,
 * stateless, JSON answers) that Claude calls for the owner's desk.
 *
 *   POST         one JSON-RPC message (lib/desk-mcp/rpc.ts)
 *   GET, DELETE  405
 *
 * Auth: `Authorization: Bearer <token>`, which Claude gets when the owner
 * presses Allow on /admin/connect (lib/desk-mcp/sign-in.ts). It is outside the desk's browser sign-in, because
 * Claude has no browser session, like the cron routes and the webhooks.
 *
 * A tool does its work through the desk route that already does it
 * (./handlers.ts), after the no-message list and the STOP list have been asked
 * (lib/desk-mcp/run.ts).
 */
import { getLedgerDb } from "@/lib/ledger";
import { answerPost, methodNotAllowed } from "@/lib/desk-mcp/http";
import { verifyDeskKey } from "@/lib/desk-mcp/key";
import { findTool, runTool } from "@/lib/desk-mcp/run";
import { ROUTE_TOOLS } from "@/lib/desk-mcp/tools";
import { CORE_TOOLS, DESK_VERSION } from "@/lib/desk-mcp/tools-core";
import { isOptedOut } from "@/lib/wa-optout";
import { callDeskRoute } from "./handlers";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return answerPost(req, {
    verify: (authorization) => verifyDeskKey(authorization),
    rpc: {
      version: DESK_VERSION,
      tools: [...CORE_TOOLS, ...ROUTE_TOOLS],
      call: (name, args) => runTool(findTool(ROUTE_TOOLS, name)!, args, { db: getLedgerDb, callRoute: callDeskRoute, optedOut: (phone) => isOptedOut(phone) }),
    },
  });
}

export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
