/**
 * lib/desk-mcp/http.ts — the HTTP side of the desk connection: who may speak
 * to it, how much they may send, and how the answer is written. Plain Request
 * and Response, so the tests run it as the worker does.
 *
 * The token is checked before anything in the body is read, and a refusal names
 * the document that tells Claude how to sign in. No CORS header is ever sent: Claude calls from its own servers, not from a page.
 */
import { BAD_JSON, handleRpc, type RpcDeps } from "./rpc.ts";
import { RESOURCE_METADATA } from "./sign-in.ts";

export const MAX_BODY_BYTES = 256 * 1024;
const CLAUDE_ORIGINS: readonly string[] = ["https://claude.ai", "https://claude.com"];

function json(status: number, body: unknown | null, headers: Record<string, string> = {}): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { ...(body === null ? {} : { "content-type": "application/json" }), "cache-control": "no-store", ...headers },
  });
}

/** GET and DELETE: there is no stream to open and no session to end. */
export const methodNotAllowed = (): Response => json(405, { error: "method_not_allowed" }, { allow: "POST" });

export async function answerPost(
  req: Request,
  deps: { verify: (authorization: string | null) => Promise<boolean>; rpc: RpcDeps },
): Promise<Response> {
  if (!(await deps.verify(req.headers.get("authorization")))) {
    return json(401, { error: "unauthorized" }, { "www-authenticate": `Bearer resource_metadata="${RESOURCE_METADATA}"` });
  }
  const origin = req.headers.get("origin");
  if (origin !== null && !CLAUDE_ORIGINS.includes(origin)) return json(403, { error: "origin_not_allowed" });

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return json(413, { error: "too_large" });
  const bytes = await req.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) return json(413, { error: "too_large" });

  let message: unknown;
  try {
    message = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return json(BAD_JSON.status, BAD_JSON.body);
  }
  const reply = await handleRpc(message, deps.rpc);
  return json(reply.status, reply.body);
}
