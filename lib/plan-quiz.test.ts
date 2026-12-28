/**
 * POST /api/premium-plans/start, tested through handlePlanStart with a fake
 * sheet and a fake siteverify. Nothing here reaches Google or Cloudflare.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONSENT, healthOptions, problemsIn, QUESTIONS } from "../app/premium-plans/start/quiz.ts";
import { PLANS, rupees } from "../app/premium-plans/plans.ts";
import {
  COLUMNS, handlePlanStart, headerRow, istTime, knownAnswers, MAX_BODY_BYTES, PLAN_QUIZ_TAB, readCapped, rowOf, safeText,
  type PlanSheets, type PlanStartDeps,
} from "./plan-quiz.ts";

const ID = "3f2b8c1a-0d4e-4f6a-9b7c-1a2b3c4d5e6f";
const NAME = "Test Person";
const PHONE = "9876500000";
const EMAIL = "test@example.com";
const AT = Date.UTC(2026, 11, 28, 20, 0, 5); // 01:30:05 on 29 December in India

const health = QUESTIONS.find((q) => q.id === "health")!;
const [INJURY, TREATMENT, PREGNANT, NONE] = health.options;

/** A right answer to every question, taken from the questions themselves. */
function goodAnswers(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const q of QUESTIONS) {
    if (q.kind === "choice") out[q.id] = q.options[0];
    else if (q.kind === "multi") out[q.id] = [q.none];
    else if (q.kind === "text") out[q.id] = "peanuts";
    else if (q.kind === "number") out[q.id] = q.id === "age" ? 34 : 82.5;
    else if (q.kind === "height") out[q.id] = 170;
    else Object.assign(out, { name: NAME, phone: `+91 ${PHONE}`, email: EMAIL, consent: true });
  }
  return out;
}
const goodBody = (answers: object = {}, top: object = {}) => ({
  id: ID, plan: "pro", consentVersion: CONSENT.version, answers: { ...goodAnswers(), ...answers }, ...top,
});

const tick = () => new Promise((r) => setTimeout(r, 0));
const noTab = () => Object.assign(new Error(`Unable to parse range: '${PLAN_QUIZ_TAB}'!A1`), { status: 400 });

/** A spreadsheet that answers as Google does: no tab, no append; one title, one tab; a batch is all or nothing. */
function fakeSheet(opts: { tab?: boolean; appendError?: Error; batchError?: Error } = {}) {
  const calls: { kind: "append" | "batch"; call: Record<string, unknown> }[] = [];
  let rows: unknown[][] | null = opts.tab === false ? null : [headerRow()];
  const sheets: PlanSheets = {
    spreadsheets: {
      values: {
        async append(call) {
          calls.push({ kind: "append", call });
          await tick();
          if (opts.appendError) throw opts.appendError;
          if (!rows) throw noTab();
          rows.push(...call.requestBody.values);
        },
      },
      async batchUpdate(call) {
        calls.push({ kind: "batch", call });
        await tick();
        if (opts.batchError) throw opts.batchError;
        if (rows) throw new Error(`A sheet with the name "${PLAN_QUIZ_TAB}" already exists.`);
        const [add, update] = call.requestBody.requests as [
          { addSheet: { properties: { title: string; sheetId: number } } },
          { updateCells: { start: { sheetId: number }; rows: { values: { userEnteredValue: { stringValue: string } }[] }[] } },
        ];
        assert.equal(add.addSheet.properties.title, PLAN_QUIZ_TAB);
        assert.equal(update.updateCells.start.sheetId, add.addSheet.properties.sheetId);
        rows = update.updateCells.rows.map((r) => r.values.map((v) => v.userEnteredValue.stringValue));
      },
    },
  };
  return { sheets, calls, rows: () => rows ?? [], kinds: () => calls.map((c) => c.kind) };
}
type Fake = ReturnType<typeof fakeSheet>;

const OFF = { enabled: false, secret: "" };
const ON = { enabled: true, secret: "s".repeat(10) };
const siteverify = (body: unknown, status = 200) => async () => ({ status, json: async () => body });

const request = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://example.test/api/premium-plans/start", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

async function post(body: unknown, sheet: Fake = fakeSheet(), deps: Partial<PlanStartDeps> = {}, headers?: Record<string, string>) {
  const log: string[] = [];
  const reply = await handlePlanStart(request(body, headers), {
    getSheets: async () => ({ sheets: sheet.sheets, sheetId: "sheet-1" }),
    turnstile: OFF,
    now: () => AT,
    log: (line) => log.push(line),
    ...deps,
  });
  return { ...reply, sheet, log };
}
/** The saved row by column title. */
const saved = (sheet: Fake, at = 1) => Object.fromEntries(headerRow().map((title, i) => [title, sheet.rows()[at][i]]));

async function refused(body: unknown, status: number, reply: object, deps?: Partial<PlanStartDeps>) {
  const r = await post(body, fakeSheet(), deps);
  assert.deepEqual([r.status, r.body], [status, reply]);
  assert.deepEqual(r.sheet.calls, [], "nothing may reach the sheet");
  return r;
}
const invalid = (body: unknown, field: string) => refused(body, 400, { error: "invalid", field });

/* ── Saving ───────────────────────────────────────────────────────────── */

test("a good post saves one row with one Google call", async () => {
  for (const plan of PLANS) {
    const r = await post(goodBody({}, { plan: plan.id }));
    assert.deepEqual([r.status, r.body], [200, { ok: true }]);
    assert.deepEqual(r.sheet.kinds(), ["append"]);
    const { call } = r.sheet.calls[0];
    assert.equal(call.spreadsheetId, "sheet-1");
    assert.equal(call.range, "'Plan Quiz'!A1");
    assert.equal(call.valueInputOption, "RAW");
    const row = saved(r.sheet);
    assert.equal(row["Time (IST)"], "2026-12-29 01:30:05");
    assert.equal(row.Id, ID);
    assert.equal(row.Plan, plan.name);
    assert.equal(row["Price shown"], rupees(plan.launch));
    assert.equal(row.Name, NAME);
    assert.equal(row.Phone, PHONE);
    assert.equal(row.Email, EMAIL);
    assert.equal(row["Consent version"], CONSENT.version);
    assert.equal(row["Bot check"], "");
    assert.deepEqual(r.log, []);
  }
});

test("the same id posted again is one more row with the same Id, and only the time differs", async () => {
  const sheet = fakeSheet();
  assert.equal((await post(goodBody(), sheet)).status, 200);
  assert.equal((await post(goodBody(), sheet, { now: () => AT + 4000 })).status, 200);
  assert.equal(sheet.rows().length, 3);
  const [first, second] = [saved(sheet, 1), saved(sheet, 2)];
  assert.deepEqual([first.Id, second.Id], [ID, ID]);
  assert.deepEqual(headerRow().filter((title) => first[title] !== second[title]), ["Time (IST)"]);
});

test("the columns follow QUESTIONS, in order, and each answer is under its own question", async () => {
  const asked = QUESTIONS.filter((q) => q.kind !== "contact");
  const titles = headerRow();
  assert.deepEqual(titles.slice(0, 4), ["Time (IST)", "Id", "Plan", "Price shown"]);
  assert.deepEqual(titles.slice(-5), ["Name", "Phone", "Email", "Consent version", "Bot check"]);
  const middle = titles.slice(4, -5);
  assert.equal(middle.length, asked.length);
  asked.forEach((q, i) => assert.ok(middle[i].startsWith(q.ask), q.id));
  assert.equal(new Set(titles).size, titles.length, "two columns share a title");

  const { sheet } = await post(goodBody({ health: [INJURY], age: 34, height: 171, weight: 82.5 }));
  const answers: Record<string, unknown> = { ...goodAnswers(), health: INJURY, height: 171 };
  assert.deepEqual(sheet.rows()[1].slice(4, -5), asked.map((q) => answers[q.id]));
  assert.equal(sheet.rows()[1].length, COLUMNS.length);
  assert.ok(titles.includes("How tall are you? (cm)") && titles.includes("What is your weight today? (kg)"));
});

test("the optional answer may be left out", async () => {
  const body = goodBody();
  delete (body.answers as Record<string, unknown>).avoid;
  const r = await post(body);
  assert.equal(r.status, 200);
  assert.equal(saved(r.sheet)[QUESTIONS.find((q) => q.id === "avoid")!.ask], "");
});

test("the time is India time, past midnight too", () => {
  assert.equal(istTime(Date.UTC(2026, 11, 31, 18, 29, 59)), "2026-12-31 23:59:59");
  assert.equal(istTime(Date.UTC(2026, 11, 31, 18, 30, 0)), "2027-01-01 00:00:00");
});

/* ── The tab ──────────────────────────────────────────────────────────── */

test("a missing tab is made with its header, then the row is added", async () => {
  const r = await post(goodBody(), fakeSheet({ tab: false }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.sheet.kinds(), ["append", "batch", "append"]);
  assert.deepEqual(r.sheet.rows()[0], headerRow());
  assert.equal(r.sheet.rows().length, 2);
});

test("two requests that both find no tab: one makes it, both rows are saved, one header", async () => {
  const sheet = fakeSheet({ tab: false });
  const other = "aaaaaaaa-0d4e-4f6a-9b7c-1a2b3c4d5e6f";
  const [a, b] = await Promise.all([post(goodBody(), sheet), post(goodBody({}, { id: other }), sheet)]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.equal(sheet.kinds().filter((k) => k === "batch").length, 2, "both tried to make it");
  assert.equal(sheet.rows().length, 3);
  assert.deepEqual(sheet.rows()[0], headerRow());
  assert.deepEqual([saved(sheet, 1).Id, saved(sheet, 2).Id].sort(), [ID, other].sort());
});

test("the tab appears between the first append and making it: the row is still saved", async () => {
  const sheet = fakeSheet({ tab: false });
  const { append } = sheet.sheets.spreadsheets.values;
  let first = true;
  sheet.sheets.spreadsheets.values.append = async (call) => {
    if (!first) return append(call);
    first = false;
    await post(goodBody({}, { id: "bbbbbbbb-0d4e-4f6a-9b7c-1a2b3c4d5e6f" }), sheet);
    throw noTab();
  };
  assert.equal((await post(goodBody(), sheet)).status, 200);
  assert.equal(sheet.rows().length, 3);
  assert.deepEqual(sheet.rows()[0], headerRow());
});

test("a Google failure is a 500, and only a missing tab leads to making one", async () => {
  const quota = Object.assign(new Error(`Quota exceeded for ${NAME} ${PHONE}`), { status: 429 });
  const a = await post(goodBody(), fakeSheet({ appendError: quota }));
  assert.deepEqual([a.status, a.body], [500, { error: "save_failed" }]);
  assert.deepEqual(a.sheet.kinds(), ["append"]);
  assert.match(a.log.join(), /google 429/);

  const denied = Object.assign(new Error("no permission"), { status: 403 });
  const b = await post(goodBody(), fakeSheet({ tab: false, batchError: denied }));
  assert.deepEqual([b.status, b.body], [500, { error: "save_failed" }]);
  assert.match(b.log.join(), /google 403/, "the log names why the tab could not be made");

  const c = await post(goodBody(), fakeSheet(), { getSheets: async () => { throw new Error("Missing Google Sheets env vars"); } });
  assert.deepEqual([c.status, c.body], [500, { error: "save_failed" }]);
});

/* ── Refusals ─────────────────────────────────────────────────────────── */

test("the id, the plan and the consent version must be right", async () => {
  for (const id of [undefined, 7, "", "abc", `${ID}\n`, `${ID}x`, "=HYPERLINK(1)"]) await invalid(goodBody({}, { id }), "id");
  for (const plan of [undefined, "", "Pro", "basic", "constructor", ["pro"], 0]) await invalid(goodBody({}, { plan }), "plan");
  for (const consentVersion of [undefined, "", "plan-start-0", 1]) await invalid(goodBody({}, { consentVersion }), "consent");
  for (const body of [[], null, "text", 5]) await invalid(JSON.stringify(body), "body");
});

test("every question is checked on the server", async () => {
  const wrong: Record<string, unknown[]> = {
    choice: [undefined, "", "Something else", 3, ["Man"]],
    multi: [undefined, [], "None of these", ["Something else"], [NONE, INJURY]],
    number: [undefined, "34", -1, 1000, null],
    height: [undefined, "170", 20, 400],
    text: [5, null, "x".repeat(201)],
  };
  for (const q of QUESTIONS) {
    if (q.kind === "contact") continue;
    for (const value of wrong[q.kind]) {
      if (q.kind === "text" && value === undefined) continue;
      await invalid(goodBody({ [q.id]: value }), q.id);
    }
  }
  for (const phone of [undefined, "", "12345", "1234567890", "9999999999", "98765000001", `+1 ${PHONE}`]) await invalid(goodBody({ phone }), "phone");
  for (const name of [undefined, " ", "A", "x".repeat(81), {}]) await invalid(goodBody({ name }), "name");
  for (const email of [undefined, "", "a@b", "a b@c.in"]) await invalid(goodBody({ email }), "email");
  for (const consent of [undefined, false, "true", 1]) await invalid(goodBody({ consent }), "consent");
  await invalid(goodBody({}, { answers: undefined }), "goal");
  await invalid(goodBody({}, { answers: [] }), "goal");
});

test("under 18, pregnant or under treatment: refused, nothing saved, the reason is not logged", async () => {
  const none = { error: "not_eligible" };
  for (const answers of [{ age: 17 }, { age: 10 }, { health: [PREGNANT] }, { health: [TREATMENT] }, { health: [INJURY, PREGNANT] }]) {
    const { log } = await refused(goodBody(answers), 400, none);
    assert.doesNotMatch(log.join(), /age|preg|treat|18|doctor|health/i);
  }
  assert.equal((await post(goodBody({ age: 18 }))).status, 200);
  assert.equal((await post(goodBody({ health: [INJURY] }))).status, 200);
});

test("only JSON of a small size is read", async () => {
  await refused("{not json", 400, { error: "bad_json" });
  await refused("", 400, { error: "bad_json" });
  const text = await post(JSON.stringify(goodBody()), fakeSheet(), {}, { "content-type": "text/plain" });
  assert.deepEqual([text.status, text.body, text.sheet.calls], [415, { error: "not_json" }, []]);
  assert.equal((await post(goodBody(), fakeSheet(), {}, { "content-type": "application/json; charset=utf-8" })).status, 200);

  await refused(goodBody({}, { extra: "x".repeat(MAX_BODY_BYTES) }), 413, { error: "too_large" });
  // Counted in bytes: each of these letters is three.
  await refused(goodBody({}, { extra: "अ".repeat(MAX_BODY_BYTES / 2) }), 413, { error: "too_large" });
});

test("a body over the limit is stopped while it is read, whatever its header says", async () => {
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      sent += 1024;
      if (sent > 1024 * 1024) c.close();
      else c.enqueue(new Uint8Array(1024).fill(97));
    },
  });
  const req = new Request("https://example.test", { method: "POST", body: stream, duplex: "half" } as RequestInit);
  assert.equal(await readCapped(req), null);
  assert.ok(sent < MAX_BODY_BYTES * 2, `read ${sent} bytes`);

  const letters = "नमस्ते".repeat(100);
  assert.equal(await readCapped(request(letters)), letters);
});

/* ── What is kept ─────────────────────────────────────────────────────── */

test("unknown fields are dropped", async () => {
  const kept = knownAnswers({ ...goodAnswers(), status: "Paid", constructor: "x", __proto__: { age: 5 } });
  assert.deepEqual(Object.keys(kept).sort(), Object.keys(goodAnswers()).sort());
  assert.deepEqual(knownAnswers(Object.create({ age: 30 })), {}, "an inherited value is not an answer");

  const r = await post(goodBody({ secretNote: "EXTRA-1" }, { price: "EXTRA-2", time: "EXTRA-3" }));
  assert.equal(r.status, 200);
  assert.doesNotMatch(JSON.stringify(r.sheet.calls), /EXTRA/);
});

test("text that could be a formula is kept as text", async () => {
  for (const [typed, cell] of [
    ["=1+1", "'=1+1"], ["+91", "'+91"], ["-2", "'-2"], ["@SUM(A1)", "'@SUM(A1)"], ["  =A1", "'=A1"], ["\t=A1", "'=A1"], ["\r\n@x", "'@x"], ["\u0000=A1", "'=A1"],
    ["peanuts, 1=2", "peanuts, 1=2"], ["milk\neggs", "milk eggs"], ["", ""],
  ]) assert.equal(safeText(typed), cell, JSON.stringify(typed));

  const { sheet } = await post(goodBody({ name: '=HYPERLINK("http://x")', avoid: "+milk", email: "-a@example.com" }));
  const row = saved(sheet);
  assert.equal(row.Name, '\'=HYPERLINK("http://x")');
  assert.equal(row.Email, "'-a@example.com");
  for (const value of sheet.rows()[1]) assert.doesNotMatch(String(value), /^[=+\-@]/);
});

test("half of a surrogate pair is dropped, a whole pair is kept", async () => {
  for (const [typed, cell] of [
    ["As\ud83dha", "Asha"], ["Asha\ude00", "Asha"], ["\ud83d Asha", "Asha"], ["\ude00\ud83d", ""],
    ["Asha \ud83d\ude00", "Asha \ud83d\ude00"], ["\ud83d=1+1", "'=1+1"], ["आशा", "आशा"],
  ]) assert.equal(safeText(typed), cell, JSON.stringify(typed));

  const { sheet } = await post(goodBody({ name: "Test\ud83d Person" }));
  assert.equal(saved(sheet).Name, NAME);
});

test("several health answers share one cell, each once", () => {
  const plan = PLANS[0];
  const row = rowOf({ id: ID, plan, answers: { ...goodAnswers(), health: [INJURY, INJURY] }, at: AT, unverified: false });
  assert.equal(row[headerRow().indexOf(health.ask)], INJURY);
});

/* ── Bot check ────────────────────────────────────────────────────────── */

test("the bot check follows lib/turnstile", async () => {
  const no = { error: "bot_check_failed" };
  const bad = siteverify({ success: false, "error-codes": ["invalid-input-response"] });
  await refused(goodBody({}, { turnstileToken: "t" }), 403, no, { turnstile: ON, fetchImpl: bad });
  await refused(goodBody({}, { turnstileToken: { a: 1 } }), 403, no, { turnstile: ON, fetchImpl: bad });

  const mark = async (token: unknown, fetchImpl: PlanStartDeps["fetchImpl"]) => {
    const r = await post(goodBody({}, { turnstileToken: token }), fakeSheet(), { turnstile: ON, fetchImpl });
    assert.equal(r.status, 200);
    return saved(r.sheet)["Bot check"];
  };
  assert.equal(await mark("t", siteverify({ success: true })), "");
  assert.equal(await mark(undefined, siteverify({ success: true })), "unverified", "no token");
  assert.equal(await mark("t", async () => { throw new Error("down"); }), "unverified", "siteverify down");
  assert.equal(await mark("t", siteverify({ success: false, "error-codes": ["invalid-input-secret"] })), "unverified", "our own fault");
});

test("a wrong answer does not use up the bot check token", async () => {
  let asked = 0;
  const fetchImpl = async () => { asked += 1; return { status: 200, json: async () => ({ success: true }) }; };
  await refused(goodBody({ age: 5 }, { turnstileToken: "t" }), 400, { error: "invalid", field: "age" }, { turnstile: ON, fetchImpl });
  assert.equal(asked, 0);
});

/* ── Logs and source ──────────────────────────────────────────────────── */

test("no log line holds a name, a number, an email or an answer", async () => {
  const leaky = Object.assign(new Error(`bad value ${NAME} ${PHONE} ${EMAIL} ${INJURY}`), { code: `${NAME} ${PHONE}` });
  const personal = { health: [INJURY], avoid: "peanuts" };
  const lines = [
    ...(await post(goodBody(personal), fakeSheet({ appendError: leaky }))).log,
    ...(await post(goodBody(personal), fakeSheet({ tab: false, batchError: leaky }))).log,
    ...(await post(goodBody({ ...personal, phone: "123" }))).log,
    ...(await post(goodBody(personal, { id: PHONE }))).log,
    ...(await post(goodBody({ health: [PREGNANT] }))).log,
    ...(await post(goodBody(personal), fakeSheet(), { turnstile: ON })).log,
  ];
  assert.equal(lines.length, 6);
  for (const line of lines) {
    for (const secret of [NAME, PHONE, EMAIL, INJURY, PREGNANT, "peanuts", "123 "]) assert.ok(!line.includes(secret), line);
    assert.match(line, /^\[plan-start\] .* id=/);
  }
});

test("the route answers POST only, and its code touches no other tab, no Meta and no WhatsApp", () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");
  const route = read("app/api/premium-plans/start/route.ts");
  const code = route + read("lib/plan-quiz.ts");
  const forbidden =
    /\bSHEET_NAME\b|\bLeads\b|server-tracking|sendCAPI|meta-custom|graph\.facebook|fbq\(|lib\/whatsapp|\/whatsapp"|wa-messages|\bsend(?:Quiz|WhatsApp|Template|Text)\w*|revalidate|\bafter\(/;
  assert.doesNotMatch(code, forbidden);
  assert.match(read("app/api/quiz-lead/route.ts"), forbidden, "the check must be able to fail");

  const names = [...route.matchAll(/^export (?:async function|const) (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual(names, ["dynamic", "POST"]);
  const imports = [...code.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(imports)].sort(), [
    "../app/premium-plans/plans.ts", "../app/premium-plans/start/quiz.ts", "./phone-check.ts", "./turnstile.ts",
    "@/app/api/admin/_lib", "@/lib/plan-quiz", "@/lib/turnstile", "next/server",
  ]);
});

test("a man is not asked about pregnancy, everyone else is, and each height mistake has its own message", () => {
  const all = healthOptions("Woman");
  assert.deepEqual(healthOptions("Prefer not to say"), all);
  assert.deepEqual(healthOptions(undefined), all);
  assert.deepEqual(all.filter((o) => !healthOptions("Man").includes(o)), all.filter((o) => /pregnant/i.test(o)));
  assert.equal(healthOptions("Man").length, all.length - 1);
  const height = QUESTIONS.find((q) => q.id === "height")!;
  const [missing] = problemsIn(height, {});
  const [short] = problemsIn(height, { height: 100 });
  assert.notEqual(missing.message, short.message);
  assert.deepEqual(problemsIn(height, { height: 170 }), []);
});
