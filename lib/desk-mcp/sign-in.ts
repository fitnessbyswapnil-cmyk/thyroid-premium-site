/**
 * lib/desk-mcp/sign-in.ts — SERVER ONLY. How Claude gets its token for the desk
 * connection (/api/desk-mcp): OAuth 2.1, authorization code with PKCE.
 *
 *   1. Claude reads the two /.well-known documents below.
 *   2. Claude opens /admin/connect in his browser. He is signed in to the desk
 *      there, and presses Allow: allowSignIn stores a one-time code and answers
 *      with the address that takes it back to Claude.
 *   3. Claude trades the code for the token at /api/desk-mcp/token: tradeCode.
 *
 * A code goes to one address only, Claude's own (CALLBACK), works once, for two
 * minutes, and only with the PKCE verifier of the sign-in that asked for it.
 * Because that address is fixed, a client's name proves nothing here and opens
 * nothing: every client is given the same one, and the code is bound to the one
 * that asked.
 *
 * The token has no end date and no refresh token: it works until he turns the
 * connection off or connects again. Only hashes are stored, and neither the
 * code nor the token is ever logged.
 */
import { adminKeyMatches } from "../admin-key.ts";
import type { D1Database } from "../ledger.ts";
import { CALLBACK, RESOURCE, SITE, sameResource, type SignInAsk } from "./ask.ts";
import { CODE_KEY, UPSERT_SQL, mintDeskKey, needDb, randomToken, sha256Base64url, sha256Hex } from "./key.ts";

export const RESOURCE_METADATA = `${SITE}/.well-known/oauth-protected-resource/api/desk-mcp`;
const CLIENT_ID = "claude";
export const CODE_LIVES_MS = 2 * 60_000;
export const MAX_FORM_BYTES = 8 * 1024;

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", pragma: "no-cache" } });
const refuse = (error: string, description: string, status = 400): Response => json(status, { error, error_description: description });

// ── What Claude reads first ──────────────────────────────────────────────────

export const protectedResource = (): Response => json(200, { resource: RESOURCE, authorization_servers: [SITE], bearer_methods_supported: ["header"] });

export const authorizationServer = (): Response =>
  json(200, {
    issuer: SITE,
    authorization_endpoint: `${SITE}/admin/connect`,
    token_endpoint: `${RESOURCE}/token`,
    registration_endpoint: `${RESOURCE}/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });

/** Registration stores nothing: every client that takes codes at CALLBACK is told the same name. */
export async function register(req: Request): Promise<Response> {
  const text = await readSmall(req);
  let uris: unknown;
  try {
    uris = (JSON.parse(text ?? "") as { redirect_uris?: unknown } | null)?.redirect_uris;
  } catch {
    return refuse("invalid_client_metadata", "Send a small JSON object.");
  }
  if (!Array.isArray(uris) || !uris.includes(CALLBACK)) return refuse("invalid_redirect_uri", "Only Claude can connect here.");
  return json(201, {
    client_id: CLIENT_ID,
    client_name: "Claude",
    redirect_uris: [CALLBACK],
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  });
}

// ── He presses Allow ─────────────────────────────────────────────────────────

type Stored = { code: string; client: string; challenge: string };

/** Store a one-time code for this ask, replacing any other, and return the address that takes it to Claude. Throws when it could not be stored. */
export async function allowSignIn(ask: SignInAsk, db?: D1Database | null): Promise<string> {
  const d = await needDb(db);
  const code = randomToken();
  const row: Stored = { code: await sha256Hex(code), client: ask.clientId, challenge: ask.challenge };
  await d.prepare(UPSERT_SQL).bind(CODE_KEY, JSON.stringify(row), Date.now()).run();
  const to = new URL(CALLBACK);
  to.searchParams.set("code", code);
  if (ask.state) to.searchParams.set("state", ask.state);
  // Who gave the code (RFC 9207), so it is traded here and nowhere else.
  to.searchParams.set("iss", SITE);
  return to.toString();
}

// ── Claude trades the code ───────────────────────────────────────────────────

/** The body as text, or null when it is larger than any real request here. */
async function readSmall(req: Request): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_FORM_BYTES) return null;
  const bytes = await req.arrayBuffer();
  return bytes.byteLength > MAX_FORM_BYTES ? null : new TextDecoder().decode(bytes);
}

const BAD_CODE = "This sign-in is no longer valid. Connect again.";

export async function tradeCode(req: Request, db?: D1Database | null): Promise<Response> {
  const text = await readSmall(req);
  if (text === null) return refuse("invalid_request", "Too large.", 413);
  const form = new URLSearchParams(text);
  if (form.get("grant_type") !== "authorization_code") return refuse("unsupported_grant_type", "Only authorization_code.");
  const code = form.get("code") ?? "";
  const verifier = form.get("code_verifier") ?? "";
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !code) return refuse("invalid_request", "code and code_verifier are needed.");
  if (!form.getAll("resource").every(sameResource)) return refuse("invalid_target", "Not this connection.");
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return refuse("invalid_grant", BAD_CODE);
  try {
    const d = await needDb(db);
    const row = await d.prepare("SELECT value, updated_at FROM settings WHERE key = ?1").bind(CODE_KEY).first<{ value: string; updated_at: number }>();
    const kept = row ? (JSON.parse(row.value) as Stored) : null;
    if (!row || !kept || !adminKeyMatches(await sha256Hex(code), kept.code)) return refuse("invalid_grant", BAD_CODE);
    // Taken before anything else is looked at, so a code is tried once whatever comes of it.
    const taken = await d.prepare("DELETE FROM settings WHERE key = ?1 AND value = ?2").bind(CODE_KEY, row.value).run();
    const good =
      taken.meta?.changes === 1 &&
      Date.now() - row.updated_at <= CODE_LIVES_MS &&
      form.get("client_id") === kept.client &&
      form.get("redirect_uri") === CALLBACK &&
      adminKeyMatches(await sha256Base64url(verifier), kept.challenge);
    if (!good) return refuse("invalid_grant", BAD_CODE);
    const token = await mintDeskKey(d);
    console.log("[desk-mcp] Claude is connected");
    return json(200, { access_token: token, token_type: "Bearer" });
  } catch {
    console.error("[desk-mcp] the sign-in could not be finished");
    return refuse("temporarily_unavailable", "Try again in a moment.", 503);
  }
}
