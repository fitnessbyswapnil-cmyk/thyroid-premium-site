/** The same document at the address made from the connection's own path (RFC 9728). */
import { protectedResource } from "@/lib/desk-mcp/sign-in";

export const GET = () => protectedResource();
