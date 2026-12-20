/**
 * POST /api/admin/roadmap/confirm and POST /api/admin/roadmap/sent, the real
 * route files with the real key check (app/api/admin/_lib checkAdminKey,
 * lib/admin-key), and only the ledger and lib/roadmap replaced by recorders:
 *
 *   - no key, a wrong key, or the Duet key: 401, and lib/roadmap is never called;
 *   - the owner key: lib/roadmap is called once, with the ledger, her booking
 *     uid, the tier and by hand or not (confirm) or { via: "phone", now } (sent);
 *   - a body it cannot use: 400, nothing called; no ledger: 503.
 *
 * Node's test runner resolves neither "@/..." nor the routes' fakes, so a
 * resolve hook (node:module registerHooks) maps "@/" to the repository root
 * and "../../_lib" to the real files, and, for these two route files only,
 * "@/lib/ledger" and "@/lib/roadmap" to modules that record their calls on
 * globalThis. Every key is made up. lib/roadmap-by-hand.test.ts runs the same
 * routes over real SQLite.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

type ResolveResult = { url: string; shortCircuit?: boolean; format?: string };
type ResolveFn = (specifier: string, context: { parentURL?: string }) => ResolveResult;
const nodeModule = createRequire(import.meta.url)("node:module") as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: ResolveFn) => ResolveResult }) => void;
};

const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const FAKE_LEDGER = dataModule(`
export async function getLedgerDb() { return globalThis.__roadmapFakes.db; }
`);
const FAKE_ROADMAP = dataModule(`
export async function confirmRoadmapPrice(...args) {
  globalThis.__roadmapFakes.calls.push(["confirmRoadmapPrice", ...args]);
  return globalThis.__roadmapFakes.confirmReply;
}
export const BY_HAND = "by_hand";
export async function ensureRoadmap() { throw new Error("not used here"); }
export async function moveRoadmapPhone() { throw new Error("not used here"); }
export const roadmapUrl = (token) => "https://desk.example.test/r/" + token;
export async function readRoadmap(db, uid) { return globalThis.__roadmapFakes.rows[uid] ?? null; }
export async function phoneKeyOf(phone) { return "key:" + String(phone).replace(/\\D/g, "").slice(-10); }
export async function markRoadmapSent(...args) {
  globalThis.__roadmapFakes.calls.push(["markRoadmapSent", ...args]);
  return globalThis.__roadmapFakes.sentReply;
}
`);

const ROUTES = ["/app/api/admin/roadmap/confirm/route.ts", "/app/api/admin/roadmap/sent/route.ts"];

function asTsFile(base: string): string | null {
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

nodeModule.registerHooks({
  resolve(specifier, context, next) {
    const fromRoute = ROUTES.some((r) => context.parentURL?.endsWith(r));
    if (fromRoute && specifier === "@/lib/ledger") return { url: FAKE_LEDGER, shortCircuit: true };
    if (fromRoute && specifier === "@/lib/roadmap") return { url: FAKE_ROADMAP, shortCircuit: true };
    // "../../_lib": the real key check, named without its extension.
    if (fromRoute && specifier.startsWith(".")) {
      const file = asTsFile(fileURLToPath(new URL(specifier, context.parentURL)));
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    // next has no "exports" map, so ESM needs the file name.
    if (specifier === "next/server") return next("next/server.js", context);
    if (specifier.startsWith("@/")) {
      const file = asTsFile(join(ROOT, specifier.slice(2)));
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

// ── Fakes ───────────────────────────────────────────────────────────────────

const OWNER_KEY = "o".repeat(32);
const DUET_KEY = "d".repeat(32);
const DB = { fake: "ledger" };
const UID = "uid_test_roadmap_1";

type Fakes = { db: object | null; calls: unknown[][]; confirmReply: unknown; sentReply: boolean; rows: Record<string, { phone_key: string; token: string; price: number }> };
const fakes = (): Fakes => (globalThis as unknown as { __roadmapFakes: Fakes }).__roadmapFakes;

beforeEach(() => {
  process.env.ADMIN_DASH_KEY = OWNER_KEY;
  process.env.DUET_DESK_KEY = DUET_KEY;
  (globalThis as unknown as { __roadmapFakes: Fakes }).__roadmapFakes = { db: DB, calls: [], confirmReply: { ok: true }, sentReply: true, rows: { [UID]: { phone_key: "key:9000000001", token: "made-up", price: 25000 } } };
});

const PLAN = { url: "https://desk.example.test/r/made-up", price: 25000 };
const DONE = { ok: true, ...PLAN, hasLink: false };

type Post = (req: Request) => Promise<Response>;
const confirmRoute = async () => ((await import("../app/api/admin/roadmap/confirm/route.ts")) as unknown as { POST: Post }).POST;
const sentRoute = async () => ((await import("../app/api/admin/roadmap/sent/route.ts")) as unknown as { POST: Post }).POST;

function post(path: string, body: unknown, key?: string): Request {
  return new Request(`https://desk.example.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(key ? { "x-admin-key": key } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const reply = async (res: Response) => ({ status: res.status, body: (await res.json()) as Record<string, unknown> });

// ── confirm ─────────────────────────────────────────────────────────────────

test("confirm: no key, a wrong key or the Duet key is a 401, and no price is set", async () => {
  const POST = await confirmRoute();
  for (const key of [undefined, "w".repeat(32), DUET_KEY]) {
    const r = await reply(await POST(post("/api/admin/roadmap/confirm", { bookingUid: UID, tier: 25000 }, key)));
    assert.equal(r.status, 401, `key ${key ? key[0] : "none"}`);
    assert.deepEqual(r.body, { error: "unauthorized" });
  }
  assert.deepEqual(fakes().calls, []);
});

test("confirm: the owner key sets the tier on her booking, with the ledger and the time now", async () => {
  const POST = await confirmRoute();
  const before = Date.now();
  const r = await reply(await POST(post("/api/admin/roadmap/confirm", { bookingUid: ` ${UID} `, tier: 25000 }, OWNER_KEY)));
  assert.deepEqual(r, { status: 200, body: DONE });
  assert.equal(fakes().calls.length, 1);
  const [fn, db, uid, tier, now, byHand] = fakes().calls[0];
  assert.equal(byHand, false);
  assert.equal(fn, "confirmRoadmapPrice");
  assert.equal(db, DB);
  assert.equal(uid, UID, "trimmed");
  assert.equal(tier, 25000);
  assert.ok(typeof now === "number" && now >= before && now <= Date.now());
});

test("confirm: a tier that is not a number reaches lib/roadmap as NaN, and its refusal is the reply", async () => {
  const POST = await confirmRoute();
  fakes().confirmReply = { ok: false, reason: "not_a_tier" };
  const r = await reply(await POST(post("/api/admin/roadmap/confirm", { bookingUid: UID, tier: "25000" }, OWNER_KEY)));
  assert.deepEqual(r, { status: 400, body: { error: "not_a_tier" } });
  assert.ok(Number.isNaN(fakes().calls[0][3] as number));
  for (const [reason, status] of [["not_found", 404], ["already_sent", 409], ["in_flight", 409]] as const) {
    fakes().confirmReply = { ok: false, reason };
    assert.deepEqual(await reply(await POST(post("/api/admin/roadmap/confirm", { bookingUid: UID, tier: 25000 }, OWNER_KEY))), { status, body: { error: reason, ...(reason === "already_sent" ? PLAN : {}) } });
  }
});

test("confirm: bad JSON or no booking uid is a 400; no ledger is a 503; nothing is called", async () => {
  const POST = await confirmRoute();
  assert.deepEqual(await reply(await POST(post("/api/admin/roadmap/confirm", "{", OWNER_KEY))), { status: 400, body: { error: "bad_json" } });
  for (const body of [{ tier: 25000 }, { bookingUid: "  ", tier: 25000 }, { bookingUid: 7, tier: 25000 }, null]) {
    assert.deepEqual(await reply(await POST(post("/api/admin/roadmap/confirm", body, OWNER_KEY))), { status: 400, body: { error: "booking_uid_required" } });
  }
  fakes().db = null;
  assert.deepEqual(await reply(await POST(post("/api/admin/roadmap/confirm", { bookingUid: UID, tier: 25000 }, OWNER_KEY))), { status: 503, body: { error: "no_database" } });
  assert.deepEqual(fakes().calls, []);
});

test("confirm: with a phone, the price is set only when the plan is for that number", async () => {
  const POST = await confirmRoute();
  const send = async (phone: unknown, bookingUid = UID) => reply(await POST(post("/api/admin/roadmap/confirm", { bookingUid, tier: 25000, phone }, OWNER_KEY)));
  for (const other of ["9000000002", "", null, 12]) {
    const r = await send(other);
    assert.equal(r.status, 409, String(other));
    assert.equal(r.body.error, "phone_mismatch");
  }
  assert.deepEqual(fakes().calls, []);
  for (const hers of ["9000000001", "+91 90000 00001"]) assert.deepEqual(await send(hers), { status: 200, body: DONE });
  assert.equal(fakes().calls.length, 2);
  fakes().confirmReply = { ok: false, reason: "not_found" };
  assert.deepEqual(await send("9000000001", "uid_test_none"), { status: 404, body: { error: "not_found" } });
});

// ── sent ────────────────────────────────────────────────────────────────────

test("sent: no key, a wrong key or the Duet key is a 401, and nothing is marked", async () => {
  const POST = await sentRoute();
  for (const key of [undefined, "w".repeat(32), DUET_KEY]) {
    const r = await reply(await POST(post("/api/admin/roadmap/sent", { bookingUid: UID }, key)));
    assert.equal(r.status, 401);
    assert.deepEqual(r.body, { error: "unauthorized" });
  }
  assert.deepEqual(fakes().calls, []);
});

test("sent: the owner key marks her roadmap sent by phone, now", async () => {
  const POST = await sentRoute();
  const before = Date.now();
  const r = await reply(await POST(post("/api/admin/roadmap/sent", { bookingUid: UID }, OWNER_KEY)));
  assert.deepEqual(r, { status: 200, body: { ok: true } });
  assert.equal(fakes().calls.length, 1);
  const [fn, db, uid, sent] = fakes().calls[0] as [string, object, string, { via: string; now: number }];
  assert.equal(fn, "markRoadmapSent");
  assert.equal(db, DB);
  assert.equal(uid, UID);
  assert.equal(sent.via, "phone");
  assert.ok(sent.now >= before && sent.now <= Date.now());
  assert.deepEqual(Object.keys(sent).sort(), ["now", "via"]);
});

test("sent: nothing to mark is a 409; bad JSON or no uid a 400; no ledger a 503", async () => {
  const POST = await sentRoute();
  fakes().sentReply = false;
  assert.deepEqual(await reply(await POST(post("/api/admin/roadmap/sent", { bookingUid: UID }, OWNER_KEY))), { status: 409, body: { error: "not_ready" } });
  fakes().calls.length = 0;
  assert.deepEqual(await reply(await POST(post("/api/admin/roadmap/sent", "not json", OWNER_KEY))), { status: 400, body: { error: "bad_json" } });
  assert.deepEqual(await reply(await POST(post("/api/admin/roadmap/sent", {}, OWNER_KEY))), { status: 400, body: { error: "booking_uid_required" } });
  fakes().db = null;
  assert.deepEqual(await reply(await POST(post("/api/admin/roadmap/sent", { bookingUid: UID }, OWNER_KEY))), { status: 503, body: { error: "no_database" } });
  assert.deepEqual(fakes().calls, []);
});
