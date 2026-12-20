/** The template list as Meta reports it, with fetch replaced. Nothing here calls Meta. */
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readTemplateList } from "./wa-template-list.ts";

const row = (name: string) => ({ id: "900", name, language: "en", status: "APPROVED", category: "UTILITY" });
const clean = (name: string) => ({ name, language: "en", status: "APPROVED", category: "UTILITY" });
const said = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetcher = (answer: (url: URL, init: RequestInit) => Response) => {
  const urls: URL[] = [];
  const f = (async (url: string, init: RequestInit) => {
    urls.push(new URL(url));
    return answer(urls.at(-1)!, init);
  }) as typeof fetch;
  return { f, urls };
};

const saved = { token: process.env.WHATSAPP_TOKEN, waba: process.env.WHATSAPP_WABA_ID };
const put = (k: string, v: string | undefined) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
beforeEach(() => { put("WHATSAPP_TOKEN", "test"); put("WHATSAPP_WABA_ID", "100"); });
after(() => { put("WHATSAPP_TOKEN", saved.token); put("WHATSAPP_WABA_ID", saved.waba); });

test("every page is read, and only the four fields come back", async () => {
  const { f, urls } = fetcher((url) =>
    url.searchParams.get("after") === "C2"
      ? said({ data: [row("b_v1")], paging: { cursors: { after: "C3" } } })
      : said({ data: [row("a_v1")], paging: { cursors: { after: "C2" }, next: "https://elsewhere.invalid/never-followed" } }),
  );
  assert.deepEqual(await readTemplateList(f), [clean("a_v1"), clean("b_v1")]);
  assert.deepEqual(urls.map((u) => [u.host, u.searchParams.get("after")]), [["graph.facebook.com", null], ["graph.facebook.com", "C2"]]);
  assert.ok(urls.every((u) => !u.search.includes("components") && !u.search.includes("test")), "no template text asked for, no token in the address");
});

test("an account with no templates is an empty list, not null", async () => {
  assert.deepEqual(await readTemplateList(fetcher(() => said({ data: [] })).f), []);
});

test("null for every doubt, never part of a list", async () => {
  const more = { data: [row("a_v1")], paging: { next: "x", cursors: { after: "C" } } };
  const answers: (() => Response)[] = [
    () => said({ error: { message: "secret words" } }, 400),
    () => said({ error: { message: "secret words" } }),
    () => said({}),
    () => new Response("<html>"),
    () => { throw new Error("The operation was aborted due to timeout"); },
    () => said({ ...more, paging: { next: "x" } }),
    () => said(more),
  ];
  for (const a of answers) assert.equal(await readTemplateList(fetcher(a).f), null);
  const endless = fetcher(() => said(more));
  await readTemplateList(endless.f);
  assert.equal(endless.urls.length, 10);
  let calls = 0;
  assert.equal(await readTemplateList(fetcher(() => (calls++ ? said({}, 500) : said(more))).f), null, "the second page failed");
});

test("not set up: Meta is not asked", async () => {
  for (const k of ["WHATSAPP_TOKEN", "WHATSAPP_WABA_ID"]) {
    const { f, urls } = fetcher(() => said({ data: [] }));
    const was = process.env[k];
    delete process.env[k];
    assert.equal(await readTemplateList(f), null);
    assert.equal(urls.length, 0);
    put(k, was);
  }
});

test("SOURCE: the WhatsApp check asks while it reads the rest, and the call has a time limit", () => {
  const route = readFileSync(new URL("../app/api/admin/whatsapp-status/route.ts", import.meta.url), "utf8");
  assert.ok(route.indexOf("const templatesP = readTemplateList();") < route.indexOf("await readMessages()"));
  assert.match(route, /const templates = await templatesP;/);
  assert.match(readFileSync(new URL("./wa-template-list.ts", import.meta.url), "utf8"), /const signal = AbortSignal\.timeout\(TIMEOUT_MS\);/);
});
