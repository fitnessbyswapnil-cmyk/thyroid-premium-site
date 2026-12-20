/** Which sign-in /api/desk-mcp takes (RFC 9728, lib/desk-mcp/sign-in.ts). */
import { protectedResource } from "@/lib/desk-mcp/sign-in";

export const GET = () => protectedResource();
