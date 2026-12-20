/**
 * lib/desk-mcp/ask.ts — PURE. Claude's sign-in request, as it arrives in the
 * address of /admin/connect. The page reads it to know whether to ask him at
 * all; the server reads it again before it gives a code (lib/desk-mcp/sign-in.ts).
 */
import { PRODUCTION_HOST } from "../tracking-host.ts";

export const SITE = `https://${PRODUCTION_HOST}`;
export const RESOURCE = `${SITE}/api/desk-mcp`;
/** Where Claude's web, desktop and phone apps take a sign-in back. */
export const CALLBACK = "https://claude.ai/api/mcp/auth_callback";

/** What Claude puts in the address of /admin/connect. */
export type SignInAsk = { clientId: string; challenge: string; state: string };

export const sameResource = (v: string): boolean => v.replace(/\/$/, "") === RESOURCE;

/**
 * The ask in the address, or null when it is not a sign-in from Claude to this
 * connection. It must name this connection, once: a sign-in Claude began for
 * another connector names that one.
 */
export function readAsk(search: string): SignInAsk | null {
  const q = new URLSearchParams(search);
  const clientId = q.get("client_id") ?? "";
  const challenge = q.get("code_challenge") ?? "";
  const state = q.get("state") ?? "";
  const ok =
    q.get("response_type") === "code" &&
    q.get("redirect_uri") === CALLBACK &&
    q.get("code_challenge_method") === "S256" &&
    /^[A-Za-z0-9_-]{43}$/.test(challenge) &&
    clientId.length > 0 && clientId.length <= 500 &&
    state.length <= 4000 &&
    q.getAll("resource").length === 1 && sameResource(q.get("resource") ?? "");
  return ok ? { clientId, challenge, state } : null;
}
