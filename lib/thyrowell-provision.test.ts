/**
 * ThyroWell provisioning on a programme win (lib/thyrowell-provision.ts).
 *
 * Runs the real guard and stamp code against an in-memory Leads tab that
 * answers like Google's (trailing blanks trimmed, a write past the grid
 * fails), with an injected fetch standing in for ThyroWell. No network, no
 * credentials, nothing touches the live sheet or ThyroWell.
 * Run: `npm test`
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SheetsClient } from "./lead-sheet.ts";
import { openLeadsColumns } from "./leads-mark.ts";
import {
  THYROWELL_HEADER,
  buildProvisionRequest,
  callThyrowell,
  cleanPhone,
  closedAmountOf,
  guardStatus,
  mapProvisionResponse,
  maskEmail,
  provisionWinOnce,
  retryProvision,
  stampFor,
  thyrowellConfig,
} from "./thyrowell-provision.ts";
import { canRetryThyrowell, retryThyrowell, thyrowellNote } from "./thyrowell-note.ts";

// ── Pure pieces ─────────────────────────────────────────────────────────────

test("config: both env vars and an https URL, or nothing", () => {
  const url = "https://thyrowell.example/api/provision";
  assert.deepEqual(thyrowellConfig({ THYROWELL_PROVISION_URL: url, THYROWELL_PROVISION_SECRET: "s" }), { url, secret: "s" });
  assert.equal(thyrowellConfig({}), null);
  assert.equal(thyrowellConfig({ THYROWELL_PROVISION_URL: url }), null);
  assert.equal(thyrowellConfig({ THYROWELL_PROVISION_SECRET: "s" }), null);
  assert.equal(thyrowellConfig({ THYROWELL_PROVISION_URL: "  ", THYROWELL_PROVISION_SECRET: "s" }), null);
  // The bearer secret never goes out in clear text.
  assert.equal(thyrowellConfig({ THYROWELL_PROVISION_URL: "http://thyrowell.example/api/provision", THYROWELL_PROVISION_SECRET: "s" }), null);
});

test("request: exactly email, fullName, phone, source 'site' and ref, nothing else", () => {
  const r = buildProvisionRequest({ leadId: "dq_test_1", name: " Test Priya ", email: " priya@example.test ", phone: "9999900001" }, 5);
  assert.deepEqual(r, { email: "priya@example.test", fullName: "Test Priya", phone: "9999900001", source: "site", ref: "dq_test_1" });
  assert.deepEqual(Object.keys(r!).sort(), ["email", "fullName", "phone", "ref", "source"]);
});

test("request: ref falls back to the row, and a phone that is not a phone is left out", () => {
  const r = buildProvisionRequest({ leadId: "", name: "Test Priya", email: "priya@example.test", phone: "12345" }, 42);
  assert.deepEqual(r, { email: "priya@example.test", fullName: "Test Priya", source: "site", ref: "row42" });
});

test("request: no email means no request at all", () => {
  assert.equal(buildProvisionRequest({ leadId: "x", name: "Test Priya", email: "", phone: "9999900001" }, 5), null);
  assert.equal(buildProvisionRequest({ leadId: "x", name: "Test Priya", email: "   ", phone: "9999900001" }, 5), null);
});

test("phone: Sheets' trailing .0 is dropped, + is kept, junk is left out", () => {
  assert.equal(cleanPhone("9999900001.0"), "9999900001");
  assert.equal(cleanPhone("+91 99999 00001"), "+919999900001");
  assert.equal(cleanPhone("99999-00001"), "9999900001");
  assert.equal(cleanPhone(""), "");
  assert.equal(cleanPhone("n/a"), "");
  assert.equal(cleanPhone("1234567890123456"), "");
});

test("response mapping follows the ThyroWell contract", () => {
  assert.deepEqual(mapProvisionResponse(200, { status: "invited" }), { status: "invited" });
  assert.deepEqual(mapProvisionResponse(200, { status: "invited", warning: "phone not saved" }), { status: "invited", warning: "phone not saved" });
  assert.deepEqual(mapProvisionResponse(200, { status: "exists" }), { status: "exists" });
  assert.deepEqual(mapProvisionResponse(400, { status: "invalid", error: "bad email" }), { status: "invalid", error: "bad email" });
  assert.equal(mapProvisionResponse(400, null).status, "invalid");
  assert.deepEqual(mapProvisionResponse(401, null), { status: "failed", reason: "unauthorized" });
  assert.deepEqual(mapProvisionResponse(502, { status: "failed" }), { status: "failed", reason: "http_502" });
  assert.deepEqual(mapProvisionResponse(503, null), { status: "failed", reason: "thyrowell_not_configured" });
  // A 200 that is not one of the two answers is never treated as done.
  assert.deepEqual(mapProvisionResponse(200, { ok: true }), { status: "failed", reason: "unexpected_reply" });
  assert.deepEqual(mapProvisionResponse(200, null), { status: "failed", reason: "unexpected_reply" });
});

test("only a confirmed account is stamped", () => {
  assert.equal(stampFor({ status: "invited" }), "invited");
  assert.equal(stampFor({ status: "exists" }), "exists");
  for (const status of ["no_email", "invalid", "failed", "not_configured"] as const) assert.equal(stampFor({ status }), null, status);
  assert.equal(stampFor({ status: "invited", earlier: true }), null, "an earlier stamp is not rewritten");
  assert.equal(guardStatus(""), null);
  assert.deepEqual(guardStatus("invited"), { status: "invited", earlier: true });
  assert.deepEqual(guardStatus("exists"), { status: "exists", earlier: true });
  assert.deepEqual(guardStatus("done by hand"), { status: "invited", earlier: true }, "any value guards, like Meta Sent");
});

test("emails are masked for the logs", () => {
  assert.equal(maskEmail("priya@example.test"), "p***@example.test");
  assert.equal(maskEmail("nope"), "***");
});

test("the dashboard line is short, plain English, one per status", () => {
  const text = (r: Parameters<typeof thyrowellNote>[0]) => thyrowellNote(r)?.text;
  assert.equal(text({ status: "invited" }), "ThyroWell: invite sent");
  assert.equal(text({ status: "invited", earlier: true }), "ThyroWell: invite sent earlier");
  assert.equal(text({ status: "exists" }), "ThyroWell: already had an account");
  assert.equal(text({ status: "no_email" }), "ThyroWell: add her email, then retry");
  assert.equal(text({ status: "not_configured" }), "ThyroWell: not connected");
  assert.equal(text({ status: "failed", reason: "timeout" }), "ThyroWell: failed, try again");
  assert.equal(text({ status: "invalid", error: "bad email" }), "ThyroWell: details refused, fix them, then retry");
  assert.equal(thyrowellNote({ status: "invalid", error: "bad email" })?.detail, "bad email");
  assert.equal(thyrowellNote(undefined), null);
  assert.equal(thyrowellNote({}), null);
});

// ── The HTTP call ───────────────────────────────────────────────────────────

const CONFIG = { url: "https://thyrowell.example/api/provision", secret: "test-secret-not-real" };

type Call = { url: string; init: RequestInit };
function fakeThyrowell(status: number, body: unknown) {
  const calls: Call[] = [];
  const fetcher = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  return { calls, fetcher };
}

test("the call is a JSON POST with the bearer secret, to the configured URL", async () => {
  const tw = fakeThyrowell(200, { status: "invited" });
  const req = buildProvisionRequest({ leadId: "dq_test_1", name: "Test Priya", email: "priya@example.test", phone: "9999900001" }, 5)!;
  assert.deepEqual(await callThyrowell(CONFIG, req, tw.fetcher), { status: "invited" });
  assert.equal(tw.calls.length, 1);
  const { url, init } = tw.calls[0];
  assert.equal(url, CONFIG.url);
  assert.equal(init.method, "POST");
  const headers = init.headers as Record<string, string>;
  assert.equal(headers.authorization, "Bearer test-secret-not-real");
  assert.equal(headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(String(init.body)), req);
});

test("a network error or a timeout is 'failed', never a throw", async () => {
  const req = buildProvisionRequest({ leadId: "x", name: "Test Priya", email: "priya@example.test", phone: "" }, 5)!;
  const down = await callThyrowell(CONFIG, req, async () => { throw new TypeError("fetch failed"); });
  assert.deepEqual(down, { status: "failed", reason: "network" });
  const hang = (_u: string, init: RequestInit) =>
    new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  assert.deepEqual(await callThyrowell(CONFIG, req, hang, 20), { status: "failed", reason: "timeout" });
});

// ── Guard and stamp on the sheet ────────────────────────────────────────────

const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "Email", "Thyroid Condition", "City", "Closed ₹", "Meta Sent"];
const SHEET = { spreadsheetId: "sheet-id", sheetName: "Leads" } as const;

/** Column letters back to a 0-based index. */
function colIndex(letters: string): number {
  return [...letters].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
}

/** A small in-memory Leads tab answering the calls lib/leads-mark and this module make. */
function fakeSheet(header: string[], data: Record<number, string[]>, gridColumns = header.length + 5) {
  const row1 = [...header];
  const rows = new Map<number, string[]>(Object.entries(data).map(([n, r]) => [Number(n), [...r]]));
  let width = gridColumns;
  const writes: { range: string; value: string }[] = [];
  const trim = (a: string[]) => {
    let end = a.length;
    while (end > 0 && !a[end - 1]) end--;
    return a.slice(0, end);
  };
  const rowAt = (n: number) => (n === 1 ? row1 : rows.get(n) ?? []);
  const writeCell = (range: string, values: unknown[][]) => {
    const m = /^Leads!([A-Z]+)(\d+)$/.exec(range);
    if (!m) throw new Error(`fake sheet: not a single cell: ${range}`);
    const at = colIndex(m[1]);
    if (at >= width) throw new Error(`Range (${range}) exceeds grid limits`);
    const n = Number(m[2]);
    const target = n === 1 ? row1 : rows.get(n) ?? (rows.set(n, []), rows.get(n)!);
    while (target.length < at) target.push("");
    target[at] = String(values[0][0]);
    writes.push({ range, value: String(values[0][0]) });
  };
  const client = {
    spreadsheets: {
      get: async () => ({ data: { sheets: [{ properties: { title: "Leads", sheetId: 7, gridProperties: { columnCount: width } } }] } }),
      batchUpdate: async ({ requestBody }: { requestBody: { requests: { appendDimension: { length: number } }[] } }) => {
        width += requestBody.requests[0].appendDimension.length;
        return { data: {} };
      },
      values: {
        get: async ({ range }: { range: string }) => {
          if (range === "Leads!1:1") return { data: { values: [trim(row1)] } };
          const m = /^Leads!([A-Z]+)1$/.exec(range);
          if (m) {
            const v = row1[colIndex(m[1])] ?? "";
            return { data: v ? { values: [[v]] } : {} };
          }
          throw new Error(`fake sheet: unexpected read ${range}`);
        },
        batchGet: async ({ ranges }: { ranges: string[] }) => ({
          data: {
            valueRanges: ranges.map((range) => {
              if (range === "Leads!1:1") return { range, values: [trim(row1)] };
              const m = /^Leads!(\d+):(\d+)$/.exec(range);
              if (m && m[1] === m[2]) {
                const r = trim(rowAt(Number(m[1])));
                return r.length ? { range, values: [r] } : { range };
              }
              throw new Error(`fake sheet: unexpected batchGet ${range}`);
            }),
          },
        }),
        update: async ({ range, requestBody }: { range: string; requestBody: { values: unknown[][] } }) => {
          writeCell(range, requestBody.values);
          return { data: {} };
        },
        batchUpdate: async ({ requestBody }: { requestBody: { data: { range: string; values: unknown[][] }[] } }) => {
          for (const d of requestBody.data) writeCell(d.range, d.values);
          return { data: {} };
        },
      },
    },
  };
  return { sheets: client as unknown as SheetsClient, row1, rows, writes };
}

/** A data row from header name → value. Test identities only. */
function rowOf(fields: Record<string, string>, header = HEADER): string[] {
  const r = header.map(() => "");
  for (const [k, v] of Object.entries(fields)) r[header.indexOf(k)] = v;
  return r;
}

const PRIYA = { "Lead ID": "dq_test_tw", Name: "Test Priya", Phone: "9999900001.0", Email: "priya@example.test", "Thyroid Condition": "Hypothyroid", City: "Pune", "Closed ₹": "20000" };

async function provision(s: ReturnType<typeof fakeSheet>, row: number, fetcher: ReturnType<typeof fakeThyrowell>["fetcher"], config: typeof CONFIG | null = CONFIG) {
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET, minWidth: 5 });
  return provisionWinOnce({ sheets: s.sheets, ...SHEET, row, cols, config, fetcher });
}

test("a first win invites her, adds the ThyroWell column as one cell past the last, and stamps her row", async () => {
  const s = fakeSheet(HEADER, { 5: rowOf(PRIYA) });
  const tw = fakeThyrowell(200, { status: "invited" });
  const r = await provision(s, 5, tw.fetcher);
  assert.deepEqual(r, { status: "invited" });
  assert.equal(tw.calls.length, 1);
  // Only who she is leaves the sheet: no condition, city or amount.
  assert.deepEqual(JSON.parse(String(tw.calls[0].init.body)), {
    email: "priya@example.test", fullName: "Test Priya", phone: "9999900001", source: "site", ref: "dq_test_tw",
  });
  assert.doesNotMatch(String(tw.calls[0].init.body), /Hypothyroid|Pune|20000/);
  assert.deepEqual(s.writes, [{ range: "Leads!J1", value: THYROWELL_HEADER }, { range: "Leads!J5", value: "invited" }]);
  assert.deepEqual(s.row1.slice(0, HEADER.length), HEADER, "no existing header cell touched");
});

test("marking the same win again sends no second invite and writes nothing", async () => {
  const s = fakeSheet(HEADER, { 5: rowOf(PRIYA) });
  const tw = fakeThyrowell(200, { status: "invited" });
  await provision(s, 5, tw.fetcher);
  const before = s.writes.length;
  const again = await provision(s, 5, tw.fetcher);
  assert.deepEqual(again, { status: "invited", earlier: true });
  assert.equal(tw.calls.length, 1, "ThyroWell was asked once");
  assert.equal(s.writes.length, before, "nothing written on the re-mark");
});

test("'exists' is stamped too, so a returning client is never asked about again", async () => {
  const s = fakeSheet([...HEADER, THYROWELL_HEADER], { 6: rowOf(PRIYA) });
  const tw = fakeThyrowell(200, { status: "exists" });
  assert.deepEqual(await provision(s, 6, tw.fetcher), { status: "exists" });
  assert.deepEqual(s.writes, [{ range: "Leads!J6", value: "exists" }], "existing column reused, no header write");
  assert.deepEqual(await provision(s, 6, tw.fetcher), { status: "exists", earlier: true });
  assert.equal(tw.calls.length, 1);
});

test("no email: ThyroWell is not called, nothing is stamped, and adding the email then marking again works", async () => {
  const s = fakeSheet(HEADER, { 7: rowOf({ ...PRIYA, Email: "" }) });
  const tw = fakeThyrowell(200, { status: "invited" });
  assert.deepEqual(await provision(s, 7, tw.fetcher), { status: "no_email" });
  assert.equal(tw.calls.length, 0);
  assert.deepEqual(s.writes, []);
  s.rows.get(7)![HEADER.indexOf("Email")] = "priya@example.test";
  assert.deepEqual(await provision(s, 7, tw.fetcher), { status: "invited" });
  assert.equal(tw.calls.length, 1);
});

test("a failure or a refusal leaves the column empty, so the next mark retries", async () => {
  for (const [status, body, expect] of [
    [502, { status: "failed" }, "failed"],
    [401, null, "failed"],
    [400, { status: "invalid", error: "bad email" }, "invalid"],
  ] as const) {
    const s = fakeSheet(HEADER, { 8: rowOf(PRIYA) });
    const bad = fakeThyrowell(status, body);
    assert.equal((await provision(s, 8, bad.fetcher)).status, expect);
    assert.deepEqual(s.writes, [], `nothing stamped after ${status}`);
    const good = fakeThyrowell(200, { status: "invited" });
    assert.deepEqual(await provision(s, 8, good.fetcher), { status: "invited" });
    assert.equal(good.calls.length, 1, `retried after ${status}`);
  }
});

test("not configured: no sheet read, no call, no stamp", async () => {
  const s = fakeSheet(HEADER, { 5: rowOf(PRIYA) });
  const tw = fakeThyrowell(200, { status: "invited" });
  assert.deepEqual(await provision(s, 5, tw.fetcher, null), { status: "not_configured" });
  assert.equal(tw.calls.length, 0);
  assert.deepEqual(s.writes, []);
});

test("a stamp that cannot be added is reported, not turned into a failure", async () => {
  // Row 1 reads back narrower than the tab is known to be, so no title may be
  // added (lib/header-cells headerAppendRefusal). She still has her account.
  const s = fakeSheet(HEADER, { 5: rowOf(PRIYA) });
  const tw = fakeThyrowell(200, { status: "invited" });
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET, minWidth: 50 });
  const r = await provisionWinOnce({ sheets: s.sheets, ...SHEET, row: 5, cols, config: CONFIG, fetcher: tw.fetcher });
  assert.deepEqual(r, { status: "invited", unstamped: true });
  assert.deepEqual(s.writes, []);
});

// ── The route ───────────────────────────────────────────────────────────────

test("admin/mark provisions after the Meta send, only on a positive close, and returns it as `thyrowell`", () => {
  const src = readFileSync(join(import.meta.dirname, "..", "app/api/admin/mark/route.ts"), "utf8");
  const meta = src.indexOf("meta = await sendWinToMeta(");
  const tw = src.indexOf("thyrowell = await provisionWinOnce({");
  assert.ok(meta > 0 && tw > meta, "ThyroWell is asked after Meta, so the Purchase keeps its timing");
  const guard = src.lastIndexOf('if (field === "closed" && Number.isFinite(amount) && amount > 0) {', tw);
  assert.ok(guard > meta, "inside its own positive-close branch");
  assert.match(src.slice(tw, src.indexOf("}", src.indexOf("catch (twErr)", tw))), /config: thyrowellConfig\(\)/);
  assert.match(src, /\.\.\.\(thyrowell \? \{ thyrowell \} : \{\}\)/);
  assert.doesNotMatch(src, /process\.env\.THYROWELL/, "env is read in lib/thyrowell-provision only");
});

// ── Retry (POST /api/admin/mark { row, field: "thyrowell" }) ────────────────

const HEADER_PAID = [...HEADER, "Paid", "Paid At", "Programme Value", "Programme Closed At"];
const PAID_AT = "2026-11-30T06:00:00.000Z";
const PAID_ROW = { ...PRIYA, Paid: "Y", "Paid At": PAID_AT, "Programme Value": "20000", "Programme Closed At": PAID_AT };

async function retry(s: ReturnType<typeof fakeSheet>, row: number, fetcher: ReturnType<typeof fakeThyrowell>["fetcher"]) {
  const cols = await openLeadsColumns({ sheets: s.sheets, ...SHEET, minWidth: 5 });
  return retryProvision({ sheets: s.sheets, ...SHEET, row, cols, config: CONFIG, fetcher });
}

test("the closed amount is read by name: Closed ₹, else Programme Value", () => {
  assert.equal(closedAmountOf(HEADER_PAID, rowOf(PAID_ROW, HEADER_PAID)), 20000);
  assert.equal(closedAmountOf(HEADER_PAID, rowOf({ ...PAID_ROW, "Closed ₹": "" }, HEADER_PAID)), 20000);
  assert.equal(closedAmountOf(HEADER_PAID, rowOf({ ...PAID_ROW, "Closed ₹": "20,000" }, HEADER_PAID)), 20000);
  assert.equal(closedAmountOf(HEADER_PAID, rowOf({ ...PAID_ROW, "Closed ₹": "0", "Programme Value": "" }, HEADER_PAID)), 0);
  assert.equal(closedAmountOf(HEADER, []), 0);
});

test("retry: a row with no positive closed amount is refused before ThyroWell is asked", async () => {
  for (const closed of ["", "0", "abc"]) {
    const s = fakeSheet(HEADER, { 5: rowOf({ ...PRIYA, "Closed ₹": closed }) });
    const tw = fakeThyrowell(200, { status: "invited" });
    assert.deepEqual(await retry(s, 5, tw.fetcher), { refused: "not_closed" }, `Closed ₹ = "${closed}"`);
    assert.equal(tw.calls.length, 0);
    assert.deepEqual(s.writes, []);
  }
  const empty = fakeSheet(HEADER, {});
  assert.deepEqual(await retry(empty, 9, fakeThyrowell(200, { status: "invited" }).fetcher), { refused: "not_closed" }, "an empty row too");
});

test("retry: after adding her email it invites her, writing ONLY the ThyroWell stamp: no amount, no dates, no Meta", async () => {
  const s = fakeSheet(HEADER_PAID, { 5: rowOf({ ...PAID_ROW, Email: "" }, HEADER_PAID) });
  const tw = fakeThyrowell(200, { status: "invited" });
  assert.deepEqual(await retry(s, 5, tw.fetcher), { status: "no_email" });
  assert.equal(tw.calls.length, 0);
  s.rows.get(5)![HEADER_PAID.indexOf("Email")] = "priya@example.test";
  const before = [...s.rows.get(5)!];
  assert.deepEqual(await retry(s, 5, tw.fetcher), { status: "invited" });
  // The one network call is ThyroWell's; there is no Meta sender on this path.
  assert.deepEqual(tw.calls.map((c) => c.url), [CONFIG.url]);
  assert.deepEqual(s.writes, [{ range: "Leads!N1", value: THYROWELL_HEADER }, { range: "Leads!N5", value: "invited" }]);
  const after = s.rows.get(5)!;
  for (const title of ["Closed ₹", "Paid", "Paid At", "Programme Value", "Programme Closed At", "Meta Sent"]) {
    const i = HEADER_PAID.indexOf(title);
    assert.equal(after[i], before[i], `${title} untouched`);
  }
});

test("retry: the guard column still stops a second invite", async () => {
  const s = fakeSheet(HEADER, { 5: rowOf(PRIYA) });
  const tw = fakeThyrowell(200, { status: "invited" });
  await provision(s, 5, tw.fetcher); // the win itself
  const before = s.writes.length;
  assert.deepEqual(await retry(s, 5, tw.fetcher), { status: "invited", earlier: true });
  assert.deepEqual(await retry(s, 5, tw.fetcher), { status: "invited", earlier: true });
  assert.equal(tw.calls.length, 1, "one invite, ever");
  assert.equal(s.writes.length, before, "nothing written by the retries");
});

test("retry: a failure stays retryable, and the next retry can succeed", async () => {
  const s = fakeSheet(HEADER, { 5: rowOf(PRIYA) });
  assert.equal((await retry(s, 5, fakeThyrowell(502, { status: "failed" }).fetcher) as { status: string }).status, "failed");
  assert.deepEqual(s.writes, []);
  assert.deepEqual(await retry(s, 5, fakeThyrowell(200, { status: "exists" }).fetcher), { status: "exists" });
});

test("Retry is offered for no_email, invalid, failed and unstamped only", () => {
  for (const status of ["no_email", "invalid", "failed"]) assert.equal(canRetryThyrowell({ status }), true, status);
  for (const status of ["invited", "exists", "not_configured"]) assert.equal(canRetryThyrowell({ status }), false, status);
  assert.equal(canRetryThyrowell({ status: "invited", unstamped: true }), true);
  assert.equal(canRetryThyrowell({ status: "invited", earlier: true }), false);
  assert.equal(canRetryThyrowell(null), false);
  assert.equal(thyrowellNote({ status: "failed" })?.retry, true);
  assert.equal(thyrowellNote({ status: "invited" })?.retry, false);
});

test("the Retry button posts field 'thyrowell' for the row and nothing else", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const reply = (status: number, body: unknown) => async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  };
  const ok = await retryThyrowell("admin-key-test", 12, reply(200, { ok: true, thyrowell: { status: "invited" } }));
  assert.equal(ok.text, "ThyroWell: invite sent");
  assert.equal(calls[0].url, "/api/admin/mark");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { row: 12, field: "thyrowell" });
  assert.equal((calls[0].init.headers as Record<string, string>)["x-admin-key"], "admin-key-test");
  const refused = await retryThyrowell("k", 12, reply(400, { error: "not_closed" }));
  assert.match(refused.text, /no paid amount/);
  assert.equal(refused.retry, false);
  const down = await retryThyrowell("k", 12, async () => { throw new TypeError("offline"); });
  assert.equal(down.text, "ThyroWell: failed, try again");
  assert.equal(down.retry, true);
});

test("admin/mark's thyrowell action calls only retryProvision: no sheet write, no Meta, a 400 when not closed", () => {
  const src = readFileSync(join(import.meta.dirname, "..", "app/api/admin/mark/route.ts"), "utf8");
  const start = src.indexOf('if (body.field === "thyrowell") {');
  assert.ok(start > src.indexOf("if (!checkAdminKey(req))"), "behind the same admin key check");
  assert.ok(start > src.indexOf("row < 2 || row > 100000"), "after the same row validation");
  const end = src.indexOf("const field = FIELDS.includes", start);
  assert.ok(end > start);
  const block = src.slice(start, end);
  assert.match(block, /retryProvision\(/);
  assert.match(block, /error: "not_closed"[^\n]*status: 400/);
  for (const banned of [/sendWinToMeta|sendProgramConversion|sendWinOnce/, /writeRowCells/, /programmeCloseCells/, /paidAt/]) {
    assert.doesNotMatch(block, banned, `${banned} must not be on the retry path`);
  }
});

test("a phone ThyroWell refuses does not block her invite: sent once more without it, stamped, with a warning", async () => {
  const s = fakeSheet(HEADER, { 5: rowOf(PRIYA) });
  const calls: Call[] = [];
  const fetcher = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const hasPhone = "phone" in JSON.parse(String(init.body));
    return hasPhone
      ? new Response(JSON.stringify({ status: "invalid", error: "That isn't a number WhatsApp can reach." }), { status: 400 })
      : new Response(JSON.stringify({ status: "invited" }), { status: 200 });
  };
  const r = await provision(s, 5, fetcher);
  assert.equal(r.status, "invited");
  assert.match(String(r.warning), /Phone/);
  assert.equal(calls.length, 2);
  assert.equal("phone" in JSON.parse(String(calls[1].init.body)), false);
  assert.deepEqual(s.writes.at(-1), { range: "Leads!J5", value: "invited" });
});

test("a refusal that is not about the phone is not retried", async () => {
  const s = fakeSheet(HEADER, { 5: rowOf(PRIYA) });
  const tw = fakeThyrowell(400, { status: "invalid", error: "Enter a valid email address." });
  const r = await provision(s, 5, tw.fetcher);
  assert.equal(r.status, "invalid");
  assert.equal(tw.calls.length, 1);
  assert.deepEqual(s.writes, []);
});

test("the call never follows a redirect", async () => {
  const tw = fakeThyrowell(200, { status: "invited" });
  const req = buildProvisionRequest({ leadId: "dq_test_1", name: "Test Priya", email: "priya@example.test", phone: "" }, 5)!;
  await callThyrowell(CONFIG, req, tw.fetcher);
  assert.equal(tw.calls[0].init.redirect, "manual");
});
