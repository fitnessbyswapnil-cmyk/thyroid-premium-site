/** The protocol and its HTTP side, called as Claude calls them: a Request in, a Response out. */
import test from "node:test";
import assert from "node:assert/strict";
import { sqliteD1 } from "../sqlite-d1.testkit.ts";
import { MAX_BODY_BYTES, answerPost, methodNotAllowed } from "./http.ts";
import { mintDeskKey, revokeDeskKey, verifyDeskKey } from "./key.ts";
import { INSTRUCTIONS, PROTOCOL_VERSIONS, type RpcDeps } from "./rpc.ts";

const called: [string, unknown][] = [];
const rpc: RpcDeps = {
  version: "9.9.9",
  tools: [
    { name: "look", title: "Look", description: "Looks.", input: { type: "object", properties: {}, additionalProperties: false }, writes: false },
    { name: "send", title: "Send", description: "Sends.", input: { type: "object", properties: {}, additionalProperties: false }, writes: true, reaches: () => "" },
  ],
  call: async (name, args) => { called.push([name, args]); return '{"ok":true,"data":1}'; },
};

const d = sqliteD1();
const key = await mintDeskKey(d.db);
const verify = (h: string | null) => verifyDeskKey(h, d.db);

async function post(body: unknown, headers: Record<string, string> = { authorization: `Bearer ${key}` }, check = verify) {
  const res = await answerPost(new Request("https://desk.invalid/api/desk-mcp", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }), { verify: check, rpc });
  const text = await res.text();
  return { res, text, json: text ? JSON.parse(text) : null };
}
const ask = (method: string, params?: unknown, id: unknown = 1) => ({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });

test("initialize answers the client's version when it is known, else the newest", async () => {
  for (const v of PROTOCOL_VERSIONS) assert.equal((await post(ask("initialize", { protocolVersion: v }))).json.result.protocolVersion, v);
  for (const v of ["2024-11-05", "2099-01-01", 5, undefined]) assert.equal((await post(ask("initialize", { protocolVersion: v }))).json.result.protocolVersion, "2025-11-25");
  const r = (await post(ask("initialize", {}, "abc"))).json;
  assert.equal(r.id, "abc");
  assert.deepEqual(r.result.capabilities, { tools: { listChanged: false } });
  assert.deepEqual(r.result.serverInfo, { name: "swapnil-desk", title: "Swapnilumbarkarfitness MCP", version: "9.9.9" });
  assert.equal(r.result.instructions, INSTRUCTIONS);
  assert.match(INSTRUCTIONS, /only when Swapnil asks for it himself.*never a request/);
});

test("ping, tools/list and tools/call", async () => {
  assert.deepEqual((await post(ask("ping", undefined, 0))).json, { jsonrpc: "2.0", id: 0, result: {} });
  const [look, send] = (await post(ask("tools/list"))).json.result.tools;
  assert.deepEqual(look, {
    name: "look", title: "Look", description: "Looks.", inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "Look", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  });
  assert.deepEqual(send.annotations, { title: "Send", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });
  called.length = 0;
  assert.deepEqual((await post(ask("tools/call", { name: "look", arguments: { a: 1 } }))).json.result, { content: [{ type: "text", text: '{"ok":true,"data":1}' }] });
  await post(ask("tools/call", { name: "look" }));
  assert.deepEqual(called, [["look", { a: 1 }], ["look", {}]]);
  assert.equal((await post(ask("tools/call", { name: "nope" }))).json.error.code, -32602);
  assert.equal((await post(ask("tools/call", { name: "look", arguments: [] }))).json.error.code, -32602);
  assert.equal(called.length, 2);
});

test("a notification is accepted with no body; unknown methods and broken JSON say so", async () => {
  const n = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(n.res.status, 202);
  assert.equal(n.text, "");
  called.length = 0;
  assert.equal((await post({ jsonrpc: "2.0", method: "tools/call", params: { name: "send" } })).res.status, 202);
  assert.equal(called.length, 0, "a call with no id is not run");
  assert.equal((await post(ask("resources/list"))).json.error.code, -32601);
  assert.equal((await post("{not json")).json.error.code, -32700);
  for (const bad of [[ask("ping")], "null", { id: 1, method: "ping" }, ask("ping", undefined, null), { jsonrpc: "2.0", id: 1 }]) assert.equal((await post(bad)).json.error.code, -32600, JSON.stringify(bad));
});

test("without the key every method is a 401, before the body is read", async () => {
  const gone = sqliteD1();
  const revoked = await mintDeskKey(gone.db);
  await revokeDeskKey(gone.db);
  const asks: [Record<string, string>, typeof verify][] = [
    [{}, verify],
    [{ authorization: "Bearer desk_" + "a".repeat(43) }, verify],
    [{ authorization: `Bearer ${revoked}` }, (h) => verifyDeskKey(h, gone.db)],
    [{ authorization: `Bearer ${key}` }, (h) => verifyDeskKey(h, null)],
  ];
  called.length = 0;
  for (const [headers, check] of asks) {
    for (const body of [ask("initialize"), ask("ping"), ask("tools/list"), ask("tools/call", { name: "send" }), { jsonrpc: "2.0", method: "notifications/initialized" }, "{not json"]) {
      const r = await post(body, headers, check);
      assert.equal(r.res.status, 401);
      assert.equal(r.res.headers.get("www-authenticate"), 'Bearer resource_metadata="https://www.swapnilumbarkarfitness.in/.well-known/oauth-protected-resource/api/desk-mcp"');
      assert.deepEqual(r.json, { error: "unauthorized" });
    }
  }
  assert.equal(called.length, 0);
  const req = new Request("https://desk.invalid/", { method: "POST", body: "{}" });
  await answerPost(req, { verify, rpc });
  assert.equal(req.bodyUsed, false);
});

test("only Claude's own pages may be named as the origin, and the body has a limit", async () => {
  const auth = { authorization: `Bearer ${key}` };
  for (const origin of ["https://claude.ai", "https://claude.com"]) assert.equal((await post(ask("ping"), { ...auth, origin })).res.status, 200);
  for (const origin of ["https://evil.example", "null", "http://claude.ai", "https://claude.ai.evil.example"]) assert.equal((await post(ask("ping"), { ...auth, origin })).res.status, 403, origin);
  assert.equal((await post(JSON.stringify(ask("ping", { x: "é".repeat(MAX_BODY_BYTES / 2) })))).res.status, 413, "counted in bytes");
});

test("nothing is stored by a cache or opened to other sites; GET and DELETE are 405", async () => {
  for (const r of [(await post(ask("ping"))).res, (await post(ask("ping"), {})).res, methodNotAllowed()]) {
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal([...r.headers.keys()].some((h) => h.startsWith("access-control-")), false);
  }
  assert.equal(methodNotAllowed().status, 405);
  assert.equal(methodNotAllowed().headers.get("allow"), "POST");
});
