/** The sign-in from Claude's first read to a working token, against SQLite standing in for D1 (lib/sqlite-d1.testkit.ts). */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { sqliteD1, type SqliteD1 } from "../sqlite-d1.testkit.ts";
import { CALLBACK, RESOURCE, SITE, readAsk } from "./ask.ts";
import { deskKeyStatus, mintDeskKey, revokeDeskKey, verifyDeskKey } from "./key.ts";
import { CODE_LIVES_MS, MAX_FORM_BYTES, RESOURCE_METADATA, allowSignIn, authorizationServer, protectedResource, register, tradeCode } from "./sign-in.ts";

const VERIFIER = "v".repeat(50);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const CLIENT = "https://claude.ai/oauth/made-up-client";

const address = (over: Record<string, string | null> = {}) => {
  const q = new URLSearchParams({ response_type: "code", client_id: CLIENT, redirect_uri: CALLBACK, code_challenge: CHALLENGE, code_challenge_method: "S256", state: "s&1=/", resource: RESOURCE });
  for (const [k, v] of Object.entries(over)) if (v === null) q.delete(k); else q.set(k, v);
  return `?${q}`;
};
const allowed = async (d: SqliteD1) => new URL(await allowSignIn(readAsk(address())!, d.db));
const trade = async (d: SqliteD1, code: string, over: Record<string, string | null> = {}) => {
  const f = new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: VERIFIER, client_id: CLIENT, redirect_uri: CALLBACK, resource: RESOURCE });
  for (const [k, v] of Object.entries(over)) if (v === null) f.delete(k); else f.set(k, v);
  const r = await tradeCode(new Request(`${RESOURCE}/token`, { method: "POST", body: f }), d.db);
  return { status: r.status, headers: r.headers, body: (await r.json()) as Record<string, string> };
};

test("what Claude reads first names this connection, this site and S256 only", async () => {
  const p = await protectedResource().json();
  assert.equal(p.resource, "https://www.swapnilumbarkarfitness.in/api/desk-mcp");
  assert.deepEqual(p.authorization_servers, [SITE]);
  assert.equal(RESOURCE_METADATA, `${SITE}/.well-known/oauth-protected-resource/api/desk-mcp`);
  const a = await authorizationServer().json();
  assert.equal(a.issuer, SITE);
  assert.equal(a.authorization_endpoint, `${SITE}/admin/connect`);
  assert.equal(a.token_endpoint, `${SITE}/api/desk-mcp/token`);
  assert.deepEqual(a.code_challenge_methods_supported, ["S256"]);
  // Both are needed for Claude to use its own published identity instead of registering.
  assert.equal(a.client_id_metadata_document_supported, true);
  assert.deepEqual(a.token_endpoint_auth_methods_supported, ["none"]);
});

test("he presses Allow, Claude trades the code, and the token opens the connection", async () => {
  const d = sqliteD1();
  const to = await allowed(d);
  assert.equal(to.origin + to.pathname, CALLBACK);
  assert.equal(to.searchParams.get("state"), "s&1=/");
  assert.equal(to.searchParams.get("iss"), SITE, "Claude can tell who gave the code");
  const code = to.searchParams.get("code")!;
  assert.match(code, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!JSON.stringify(d.sql.prepare("SELECT * FROM settings").all()).includes(code), "the code itself is not stored");
  assert.equal((await deskKeyStatus(d.db)).exists, false, "nothing is open before the trade");
  const r = await trade(d, code);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.deepEqual(Object.keys(r.body), ["access_token", "token_type"]);
  assert.equal(await verifyDeskKey(`Bearer ${r.body.access_token}`, d.db), true);
  assert.equal(await verifyDeskKey(`Bearer ${code}`, d.db), false, "a code is not a token");
  assert.ok(!JSON.stringify(d.sql.prepare("SELECT * FROM settings").all()).includes(r.body.access_token));
});

test("a code works once, and a second connection replaces the first", async () => {
  const d = sqliteD1();
  const code = (await allowed(d)).searchParams.get("code")!;
  const [a, b] = await Promise.all([trade(d, code), trade(d, code)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 400]);
  const first = (a.status === 200 ? a : b).body.access_token;
  const again = await trade(d, code);
  assert.deepEqual([again.status, again.body.error], [400, "invalid_grant"]);
  assert.equal(await verifyDeskKey(`Bearer ${first}`, d.db), true, "a used code changes nothing");
  const second = (await trade(d, (await allowed(d)).searchParams.get("code")!)).body.access_token;
  assert.equal(await verifyDeskKey(`Bearer ${first}`, d.db), false);
  assert.equal(await verifyDeskKey(`Bearer ${second}`, d.db), true);
});

test("a wrong verifier, client, address or an old code gives nothing, and spends the code", async () => {
  for (const over of [{ code_verifier: "w".repeat(50) }, { client_id: "someone-else" }, { client_id: null }, { redirect_uri: "https://claude.ai/other" }, { redirect_uri: null }] as Record<string, string | null>[]) {
    const d = sqliteD1();
    const code = (await allowed(d)).searchParams.get("code")!;
    const r = await trade(d, code, over);
    assert.deepEqual([r.status, r.body.error], [400, "invalid_grant"], JSON.stringify(over));
    assert.equal((await trade(d, code)).status, 400, "spent");
    assert.equal((await deskKeyStatus(d.db)).exists, false);
  }
  const d = sqliteD1();
  const code = (await allowed(d)).searchParams.get("code")!;
  d.sql.prepare("UPDATE settings SET updated_at = updated_at - ?").run(CODE_LIVES_MS + 1000);
  assert.equal((await trade(d, code)).body.error, "invalid_grant");
});

test("a guessed code spends nothing: his own sign-in still goes through", async () => {
  const d = sqliteD1();
  const code = (await allowed(d)).searchParams.get("code")!;
  assert.equal((await trade(d, "A".repeat(43))).body.error, "invalid_grant");
  assert.equal((await trade(d, code)).status, 200);
});

test("requests of another shape are refused, and leave a connection as it is", async () => {
  const d = sqliteD1();
  const token = await mintDeskKey(d.db);
  for (const [over, status, error] of [
    [{ grant_type: "refresh_token" }, 400, "unsupported_grant_type"],
    [{ grant_type: null }, 400, "unsupported_grant_type"],
    [{ code_verifier: null }, 400, "invalid_request"],
    [{ code_verifier: "short" }, 400, "invalid_request"],
    [{ resource: "https://example.com/mcp" }, 400, "invalid_target"],
    [{ code: "" }, 400, "invalid_request"],
    [{ code: "x".repeat(MAX_FORM_BYTES) }, 413, "invalid_request"],
  ] as [Record<string, string | null>, number, string][]) {
    const r = await trade(d, "A".repeat(43), over);
    assert.deepEqual([r.status, r.body.error], [status, error], error);
  }
  assert.equal(await verifyDeskKey(`Bearer ${token}`, d.db), true);
});

test("a key pasted into Claude before opens nothing, and its row goes when he connects or turns off", async () => {
  for (const act of [async (d: SqliteD1) => void (await mintDeskKey(d.db)), (d: SqliteD1) => revokeDeskKey(d.db)]) {
    const d = sqliteD1();
    await allowed(d);
    const old = `desk_${"k".repeat(43)}`;
    d.sql.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('desk_mcp_key_hash', ?, 1)").run(createHash("sha256").update(old).digest("hex"));
    assert.equal(await verifyDeskKey(`Bearer ${old}`, d.db), false);
    assert.equal((await deskKeyStatus(d.db)).exists, false);
    await act(d);
    assert.equal((d.sql.prepare("SELECT count(*) AS n FROM settings WHERE key = 'desk_mcp_key_hash'").get() as { n: number }).n, 0);
  }
});

test("turning the connection off also drops a sign-in half done", async () => {
  const d = sqliteD1();
  const code = (await allowed(d)).searchParams.get("code")!;
  await revokeDeskKey(d.db);
  assert.equal((await trade(d, code)).body.error, "invalid_grant");
});

test("with no database nothing is given, and it says to try again", async () => {
  const down = { ...sqliteD1({ failReads: true }) };
  assert.equal((await trade(down, "A".repeat(43))).status, 503);
  await assert.rejects(allowSignIn(readAsk(address())!, null), /no D1 database/);
});

test("only Claude's own address, S256 and this connection make an ask", () => {
  assert.deepEqual(readAsk(address()), { clientId: CLIENT, challenge: CHALLENGE, state: "s&1=/" });
  assert.ok(readAsk(address({ state: null })));
  assert.ok(readAsk(address({ resource: `${RESOURCE}/` })));
  for (const over of [
    { redirect_uri: "https://claude.ai.example.com/api/mcp/auth_callback" }, { redirect_uri: `${CALLBACK}/` }, { redirect_uri: `${CALLBACK}?x=1` }, { redirect_uri: null },
    { code_challenge_method: "plain" }, { code_challenge_method: null }, { code_challenge: "short" }, { code_challenge: null },
    { response_type: "token" }, { client_id: "" }, { client_id: "c".repeat(501) }, { state: "s".repeat(4001) }, { resource: "https://example.com/mcp" },
  ] as Record<string, string | null>[]) assert.equal(readAsk(address(over)), null, JSON.stringify(over).slice(0, 80));
  assert.equal(readAsk(""), null);
});

test("a sign-in begun for another connector is refused, however its address is put together", () => {
  const other = "https://example.com/mcp";
  assert.equal(readAsk(address({ resource: other })), null);
  assert.equal(readAsk(address({ resource: null })), null, "one that names no connection");
  assert.equal(readAsk(`${address()}&resource=${encodeURIComponent(other)}`), null, "ours put in front of theirs");
  assert.equal(readAsk(`?resource=${encodeURIComponent(other)}&${address().slice(1)}`), null);
});

test("registration gives every Claude client the one name, and refuses any other address", async () => {
  const ask = (body: string) => register(new Request(`${RESOURCE}/register`, { method: "POST", headers: { "content-type": "application/json" }, body }));
  const ok = await ask(JSON.stringify({ client_name: "x", redirect_uris: [CALLBACK] }));
  const j = await ok.json();
  assert.equal(ok.status, 201);
  assert.deepEqual([j.client_id, j.redirect_uris, j.token_endpoint_auth_method], ["claude", [CALLBACK], "none"]);
  assert.ok(readAsk(address({ client_id: j.client_id })));
  for (const body of ["", "[", "null", "{}", JSON.stringify({ redirect_uris: ["https://example.com/cb"] }), JSON.stringify({ redirect_uris: CALLBACK }), "x".repeat(MAX_FORM_BYTES + 1)]) assert.equal((await ask(body)).status, 400, body.slice(0, 30));
});
