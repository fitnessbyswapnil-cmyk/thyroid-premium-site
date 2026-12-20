/** POST: Claude asks for a client name before it signs in (RFC 7591). Nothing is stored (lib/desk-mcp/sign-in.ts). */
import { register } from "@/lib/desk-mcp/sign-in";

export const dynamic = "force-dynamic";

export const POST = (req: Request) => register(req);
