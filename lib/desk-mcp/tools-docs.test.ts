/**
 * lib/desk-mcp/tools-docs.ts: what each papers tool asks its route for, and
 * what it refuses to ask. The letter's body goes through the route's own
 * checks (checkLetterSend, buildLetter). Every person here is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DOC_TOOLS, SENDER_NAME } from "./tools-docs.ts";
import { ROUTES, type Args, type DeskTool, type Schema } from "./types.ts";
import { problemWith } from "./validate.ts";
import { checkLetterSend } from "../onboarding-send.ts";
import { buildLetter, emptyLetterInput, letterEmail, letterId, type LetterInput } from "../onboarding-letter.ts";

const tool = (name: string): DeskTool => {
  const t = DOC_TOOLS.find((x) => x.name === name);
  assert.ok(t, `${name} is a tool`);
  return t;
};
const to = (name: string, args: Args) => tool(name).to(args);

const PHONE = "9000000001";
const WHEN = "2026-12-21T11:30:00.000Z";

const letter = (): LetterInput => ({
  ...emptyLetterInput("2026-12-20"),
  client: { name: "Test Person", phone: "+91 90000 00001", email: "test@example.com", location: "Pune" },
  programme: { name: "3-Month Premium Thyroid Fat-Loss Coaching", fee: 100, startDate: "2026-12-22", months: 3 },
  payments: [{ ref: "order_test_1", date: "2026-12-20", amount: 100, source: "manual", checked: false }],
});

test("the fourteen papers tools, each on a known route", () => {
  assert.deepEqual(DOC_TOOLS.map((t) => t.name), [
    "call_notes", "client_folder", "make_precall_pdf", "make_summary_pdf", "report_markers",
    "letter_prefill", "letter_payment", "letter_pdf", "letter_send", "letter_status",
    "thyrowell_status", "thyrowell_find", "thyrowell_invite", "thyrowell_cancel",
  ]);
  const calls: [string, Args][] = [
    ["call_notes", { name: "Test", phone: PHONE }],
    ["client_folder", { name: "Test", phone: PHONE }],
    ["make_precall_pdf", { name: "Test", phone: PHONE }],
    ["make_summary_pdf", { name: "Test", phone: PHONE }],
    ["report_markers", { phone: PHONE }],
    ["letter_prefill", { phone: PHONE }],
    ["letter_payment", { ref: "order_test_1" }],
    ["letter_pdf", { input: letter() }],
    ["letter_status", { ids: ["ol_9000000001_20261222"] }],
    ["thyrowell_status", {}],
    ["thyrowell_find", { phone: PHONE }],
    ["thyrowell_cancel", { id: "invite-1" }],
  ];
  for (const [name, args] of calls) {
    const call = to(name, args);
    assert.ok("route" in call, name);
    assert.ok((ROUTES as readonly string[]).includes(call.route), name);
  }
});

test("only the email and the invite reach her, and both say whom", () => {
  assert.deepEqual(DOC_TOOLS.filter((t) => t.reaches).map((t) => t.name), ["letter_send", "thyrowell_invite"]);
  for (const name of ["letter_send", "thyrowell_invite"]) {
    assert.equal(tool(name).writes, true);
    assert.equal(tool(name).reaches?.({ phone: PHONE }), PHONE);
    assert.ok(tool(name).input.required?.includes("phone"));
  }
  assert.deepEqual(DOC_TOOLS.filter((t) => !t.writes).map((t) => t.name), [
    "report_markers", "letter_prefill", "letter_payment", "letter_status", "thyrowell_status", "thyrowell_find",
  ]);
});

test("every object refuses a field it does not know, at every depth", () => {
  const walk = (s: Schema, path: string) => {
    if (s.type === "object") {
      assert.equal(s.additionalProperties, false, path);
      for (const k of s.required ?? []) assert.ok(s.properties?.[k], `${path}.${k}`);
      for (const [k, v] of Object.entries(s.properties ?? {})) walk(v, `${path}.${k}`);
    }
    if (s.items) walk(s.items, `${path}[]`);
    if (s.pattern) assert.doesNotThrow(() => new RegExp(s.pattern as string, "u"), path);
  };
  for (const t of DOC_TOOLS) walk(t.input, t.name);
});

test("phones: ten digits in any usual spelling reach the route as ten digits", () => {
  const re = new RegExp(tool("call_notes").input.properties?.phone.pattern ?? "");
  for (const p of [PHONE, "+919000000001", "+91 90000 00001", "90000-00001"]) assert.match(p, re);
  for (const p of ["", "90000", "nobody", "9000000001x"]) assert.doesNotMatch(p, re);
  assert.deepEqual(to("client_folder", { phone: "+91 90000 00001", name: "Test" }), {
    route: "client-folder", method: "GET", query: { phone: PHONE, name: "Test" },
  });
});

test("the two PDFs are made and never sent", () => {
  for (const [name, route] of [["make_precall_pdf", "precall"], ["make_summary_pdf", "summary"]] as const) {
    assert.deepEqual(to(name, { name: "Test", phone: PHONE, when: WHEN }), {
      route, method: "POST", body: { name: "Test", phone: PHONE, when: WHEN, send: false },
    });
    const keys = Object.keys(tool(name).input.properties ?? {});
    assert.deepEqual(keys, ["name", "phone", "when"], "no send, and no report values");
  }
});

test("report_markers only reads, finds her by her phone as ten digits, and passes the answer on unchanged", () => {
  const t = tool("report_markers");
  assert.equal(t.writes, false);
  assert.equal(t.reaches, undefined);
  assert.equal(t.shape, undefined);
  assert.match(t.description, /^Read-only\./);
  assert.match(t.description, /phone/);
  assert.deepEqual(Object.keys(t.input.properties ?? {}), ["phone"]);
  assert.deepEqual(t.input.required, ["phone"]);
  for (const p of [PHONE, "+919000000001", "+91 90000 00001"]) {
    assert.deepEqual(to("report_markers", { phone: p }), { route: "report-markers", method: "GET", query: { phone: PHONE } });
  }
  assert.equal(problemWith(t.input, { phone: PHONE }), null);
  for (const bad of [{}, { phone: "90000" }, { phone: PHONE, name: "Test" }]) assert.notEqual(problemWith(t.input, bad), null);
});

test("a call time that is not a time is refused, not filed under today", () => {
  for (const name of ["call_notes", "make_precall_pdf", "make_summary_pdf"]) {
    const r = to(name, { name: "Test", phone: PHONE, when: "tomorrow-ish" });
    assert.ok("error" in r && r.error === "bad_when", name);
  }
  assert.deepEqual(to("call_notes", { name: "Test", phone: PHONE }), {
    route: "call-notes", method: "POST", body: { name: "Test", phone: PHONE, when: "" },
  });
});

test("prefill keeps her quiz answers back and says whether she gave any", () => {
  const route = {
    found: true,
    client: { name: "Test Person", phone: PHONE, email: "", location: "Pune" },
    startingPoint: { show: true, goal: "goal-words", stuck: "", tried: "tried-words", pattern: "" },
    payments: [{ ref: "order_test_1", date: "2026-12-20", amount: 100, source: "cashfree", checked: true }],
    checks: { order_test_1: "ok" },
    feeHint: 0,
  };
  const shape = tool("letter_prefill").shape!;
  const out = shape(route, {}) as Record<string, unknown>;
  assert.doesNotMatch(JSON.stringify(out), /goal-words|tried-words/);
  assert.deepEqual(out, { ...route, startingPoint: { show: false, goal: "", stuck: "", tried: "", pattern: "" }, hasStartingPoint: true });
  const none = shape({ ...route, startingPoint: { show: true, goal: "", stuck: "", tried: "", pattern: "" } }, {}) as Record<string, unknown>;
  assert.equal(none.hasStartingPoint, false);
});

test("the letter's schema names every field of the form, and only those", () => {
  const keys = (v: unknown, s: Schema, path: string) => {
    if (Array.isArray(v)) return v.forEach((x) => keys(x, s.items as Schema, `${path}[]`));
    if (!v || typeof v !== "object") return;
    assert.deepEqual(Object.keys(s.properties ?? {}).sort(), Object.keys(v).sort(), path);
    assert.deepEqual([...(s.required ?? [])].sort(), Object.keys(v).sort(), path);
    for (const [k, x] of Object.entries(v)) keys(x, s.properties?.[k] as Schema, `${path}.${k}`);
  };
  keys(letter(), tool("letter_pdf").input.properties?.input as Schema, "input");
  const input = letter();
  assert.deepEqual(to("letter_pdf", { input }), { route: "onboarding/pdf", method: "POST", body: { input } });
});

test("the letter's email is the one the website sends, and passes the route's check", () => {
  const { model, errors } = buildLetter(letter());
  assert.deepEqual(errors, []);
  const mail = letterEmail(model);
  const args = {
    letterId: letterId(PHONE, "2026-12-22"), phone: "+91 90000 00001", fileId: "file_test_000001", to: " test@example.com ",
    subject: mail.subject, textBody: mail.text, htmlBody: mail.html, name: SENDER_NAME,
  };
  assert.match(args.letterId, new RegExp(tool("letter_send").input.properties?.letterId.pattern ?? ""));
  const call = to("letter_send", args);
  assert.ok("route" in call && call.route === "onboarding/send" && call.method === "POST");
  assert.deepEqual(call.body, { ...args, phone: PHONE, to: "test@example.com", resend: false });
  assert.equal(checkLetterSend(call.body).ok, true);
  const again = to("letter_send", { ...args, resend: true });
  assert.equal("route" in again && (again.body as { resend: boolean }).resend, true);

  const other = to("letter_send", { ...args, phone: "9000000002" });
  assert.ok("error" in other && other.error === "wrong_client");
  // The same From name the Letters tab sends.
  const tab = readFileSync(new URL("../../app/admin/Letters.tsx", import.meta.url), "utf8");
  assert.equal(/const SENDER_NAME = "([^"]+)"/.exec(tab)?.[1], SENDER_NAME);
});

test("the connection's check: a good letter passes, a wrong or missing field does not", () => {
  const pdf = tool("letter_pdf").input;
  assert.equal(problemWith(pdf, { input: letter() }), null);
  assert.equal(problemWith(pdf, { input: emptyLetterInput("2026-12-20") }), null);
  assert.match(String(problemWith(pdf, { input: { ...letter(), discount: 10 } })), /discount/);
  const bad = letter();
  Object.assign(bad.payments[0], { mode: "cash" });
  assert.match(String(problemWith(pdf, { input: bad })), /mode/);
  const short: Partial<LetterInput> = letter();
  delete short.payments;
  assert.match(String(problemWith(pdf, { input: short })), /payments/);
  for (const name of ["make_precall_pdf", "make_summary_pdf"]) {
    const ok = { name: "Test", phone: PHONE, when: WHEN };
    assert.equal(problemWith(tool(name).input, ok), null);
    for (const extra of [{ send: true }, { markers: [] }, { sentFromPhone: true }]) {
      assert.notEqual(problemWith(tool(name).input, { ...ok, ...extra }), null);
    }
  }
});

test("letter_status asks for the ids as one list", () => {
  assert.deepEqual(to("letter_status", { ids: ["ol_9000000001_20261222", "ol_9000000002_20261222"] }), {
    route: "onboarding/send", method: "GET", query: { ids: "ol_9000000001_20261222,ol_9000000002_20261222" },
  });
});

test("ThyroWell: the route's own fields, and the phone only for the no-message list", () => {
  const args = { row: 12, leadId: "lead_test_1", last4: "0001", email: "test@example.com", phone: PHONE };
  assert.deepEqual(to("thyrowell_invite", args), {
    route: "thyrowell-invite", method: "POST", body: { row: 12, leadId: "lead_test_1", last4: "0001", email: "test@example.com" },
  });
  const other = to("thyrowell_invite", { ...args, phone: "9000000002" });
  assert.ok("error" in other && other.error === "row_mismatch");
  assert.deepEqual(to("thyrowell_find", { phone: "+919000000001" }), { route: "thyrowell-invite", method: "POST", body: { find: { phone: PHONE } } });
  assert.deepEqual(to("thyrowell_cancel", { id: "invite-1" }), { route: "thyrowell-invite", method: "DELETE", body: { id: "invite-1" } });
  assert.deepEqual(to("thyrowell_status", { leadId: "lead_test_1" }), { route: "thyrowell-invite", method: "GET", query: { leadId: "lead_test_1" } });
});
