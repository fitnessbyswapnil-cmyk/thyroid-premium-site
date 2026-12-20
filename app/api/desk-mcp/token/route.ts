/** POST: Claude trades the one-time code he allowed for the connection's token (lib/desk-mcp/sign-in.ts). */
import { tradeCode } from "@/lib/desk-mcp/sign-in";

export const dynamic = "force-dynamic";

export const POST = (req: Request) => tradeCode(req);
