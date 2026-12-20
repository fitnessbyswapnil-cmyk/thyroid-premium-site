/** Where Claude signs in and trades its code (RFC 8414, lib/desk-mcp/sign-in.ts). */
import { authorizationServer } from "@/lib/desk-mcp/sign-in";

export const GET = () => authorizationServer();
