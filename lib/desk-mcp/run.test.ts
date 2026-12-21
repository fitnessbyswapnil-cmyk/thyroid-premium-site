/** One tool run end to end, with a made-up route and SQLite standing in for D1. */
import test from "node:test";
import assert from "node:assert/strict";
import { sqliteD1 } from "../sqlite-d1.testkit.ts";
import { recordLastIn } from "../inbox-last-in.ts";
import { thankYouReply } from "../thank-you.ts";
import { INVITE_WORDS } from "../thyrowell-invite-words.ts";
import { SAME_SEND_MS, SENDS_PER_HOUR, syncNoMessage } from "./guard.ts";
import { MAX_ANSWER_CHARS, findTool, runTool, type RouteReply } from "./run.ts";
import { ROUTE_TOOLS } from "./tools.ts";
import { CALL_HINTS } from "./tools-calls.ts";
import { CORE_TOOLS, DESK_VERSION } from "./tools-core.ts";
import type { Args, DeskTool, RouteCall } from "./types.ts";

const HER = "9000000001";
const BLOCKED = "9000000002";
const NOW = 1_800_000_000_000;

const send: DeskTool = {
  name: "send_message", title: "Send", description: "x", writes: true,
  input: { type: "object", properties: { phone: { type: "string" }, text: { type: "string" } }, required: ["phone", "text"], additionalProperties: false },
  reaches: (a) => String(a.phone),
  to: (a) => ({ route: "messages", method: "POST", body: a }),
};
const read: DeskTool = {
  name: "numbers", title: "Numbers", description: "x", writes: false,
  input: { type: "object", properties: {}, additionalProperties: false },
  to: () => ({ route: "numbers", method: "GET" }),
};
const write: DeskTool = { ...read, name: "set_tags", writes: true, to: () => ({ route: "tags", method: "POST", body: {} }) };

type Answer = { ok: boolean; status?: number; error?: string; hint?: string; data?: unknown };
async function bench(reply: () => Promise<RouteReply> = async () => ({ status: 200, text: '{"ok":true}' }), listed = true, stopped: boolean | null = false) {
  const d = sqliteD1();
  if (listed) await syncNoMessage(d.db, [BLOCKED], NOW);
  const calls: RouteCall[] = [];
  const lines: string[] = [];
  let now = NOW;
  const run = async (tool: Parameters<typeof runTool>[0], args: Args = {}, db = d.db as typeof d.db | null): Promise<Answer> =>
    JSON.parse(await runTool(tool, args, { db: async () => db, callRoute: async (c) => { calls.push(c); return reply(); }, optedOut: async () => stopped, now: () => now, log: (l) => lines.push(l) }));
  return { run, calls, lines, later: (ms: number) => { now += ms; } };
}
const json = (status: number, body: unknown) => async () => ({ status, text: JSON.stringify(body) });

test("a good send calls the route once and logs the tool and nothing else", async () => {
  const b = await bench(json(200, { ok: true, messageId: "m1" }));
  assert.deepEqual(await b.run(send, { phone: HER, text: "hello" }), { ok: true, data: { ok: true, messageId: "m1" } });
  assert.equal(b.calls.length, 1);
  assert.deepEqual(b.lines, ["[desk-mcp] send_message ok"]);
});

test("the list stops a send before the route is called", async () => {
  const set = await bench();
  assert.equal((await set.run(send, { phone: `+91${BLOCKED}`, text: "hello" })).error, "no_message");
  assert.equal((await set.run(send, { phone: "123", text: "hello" })).error, "bad_phone");
  assert.equal((await set.run(send, { phone: HER, text: "hello" }, null)).error, "no_database");
  assert.equal((await set.run(send, { phone: HER, text: "hello" }, sqliteD1({ failReads: true }).db)).error, "list_unreadable");
  const unset = await bench(undefined, false);
  assert.equal((await unset.run(send, { phone: HER, text: "hello" })).error, "list_not_set");
  assert.equal(set.calls.length + unset.calls.length, 0);
  for (const l of [...set.lines, ...unset.lines]) assert.doesNotMatch(l, /\d{4}|hello/);
});

test("a second press is refused; a send Meta refused can be tried again; a timeout cannot", async () => {
  const good = await bench();
  await good.run(send, { phone: HER, text: "hello" });
  assert.equal((await good.run(send, { phone: HER, text: "hello" })).error, "double_press");
  assert.equal(good.calls.length, 1);

  const refused = await bench(json(502, { error: "131026: Message undeliverable" }));
  const first = await refused.run(send, { phone: HER, text: "hello" });
  assert.equal(first.error, "whatsapp_131026");
  assert.match(first.hint!, /could not receive/);
  await refused.run(send, { phone: HER, text: "hello" });
  assert.equal(refused.calls.length, 2);

  for (const reply of [json(502, { error: "This operation was aborted" }), async () => { throw new Error("secret detail"); }, async () => ({ status: 200, text: "<html>" })]) {
    const b = await bench(reply);
    const a = await b.run(send, { phone: HER, text: "hello" });
    assert.equal(a.ok, false);
    assert.match(a.hint!, /not clear whether this reached her/);
    assert.doesNotMatch(JSON.stringify(a), /secret detail|aborted|html/);
    assert.equal((await b.run(send, { phone: HER, text: "hello" })).error, "double_press");
    assert.equal(b.calls.length, 1);
  }
});

test("wrong arguments never reach the route", async () => {
  const b = await bench();
  const a = await b.run(send, { phone: HER });
  assert.equal(a.error, "bad_arguments");
  assert.match(a.hint!, /"text" is missing/);
  assert.equal(b.calls.length, 0);
});

test("a tool's own refusal is passed on", async () => {
  const b = await bench();
  const a = await b.run({ ...write, to: () => ({ ok: false, error: "both", hint: "Pick one." }) });
  assert.deepEqual(a, { ok: false, status: 400, error: "both", hint: "Pick one." });
});

test("a route's refusal keeps its own hint, and plain facts but no nested data", async () => {
  const b = await bench(json(409, { error: "already_sent", hint: "Already emailed.", sentAt: 5, rows: [{ name: "x" }] }));
  assert.deepEqual(await b.run(write), { ok: false, status: 409, error: "already_sent", hint: "Already emailed.", data: { sentAt: 5 } });
  const reason = await bench(json(200, { ok: false, reason: "not_found" }));
  assert.equal((await reason.run(write)).error, "not_found");
  const errors = await bench(json(422, { error: "invalid", errors: ["No start date.", "No fee."] }));
  assert.equal((await errors.run(write)).hint, "No start date. No fee.");
});

test("a crash's own words stay on the server", async () => {
  const b = await bench(json(500, { error: "TypeError: x at /srv/app/lib/a.ts:3", stack: "at y", detail: "z" }));
  const a = await b.run(write);
  assert.equal(a.error, "route_failed");
  assert.equal(a.data, undefined);
  assert.match(a.hint!, /check before you press again/);
});

test("shape cuts a good answer; a write whose shaping fails is still a done write", async () => {
  const b = await bench(json(200, { a: 1, b: 2 }));
  assert.deepEqual((await b.run({ ...read, shape: (d) => ({ a: (d as { a: number }).a }) })).data, { a: 1 });
  const broken = () => { throw new Error("no"); };
  assert.equal((await b.run({ ...read, shape: broken })).ok, false);
  assert.equal((await b.run({ ...write, shape: broken })).ok, true);
});

test("an answer over the limit is replaced, and a write still says it was done", async () => {
  const b = await bench(json(200, { big: "x".repeat(MAX_ANSWER_CHARS) }));
  assert.equal((await b.run(read)).error, "too_large");
  assert.deepEqual(await b.run(write), { ok: true, data: { cut: true } });
});

test("desk_status is light: three small reads, no write, and the time a message last came in", async () => {
  const d = sqliteD1();
  await syncNoMessage(d.db, [BLOCKED], NOW);
  await recordLastIn(NOW, d.db);
  const before = [d.reads(), d.writes()];
  const a = JSON.parse(await runTool(findTool([], "desk_status")!, {}, { db: async () => d.db, callRoute: async () => { throw new Error("no route"); }, optedOut: async () => null }));
  assert.deepEqual(a.data, { version: DESK_VERSION, listSet: true, blocked: 1, automatic: true, lastMessageAt: NOW });
  assert.deepEqual([d.reads() - before[0], d.writes() - before[1]], [3, 0]);
});

test("the core tools: status, list, block one, save the list", async () => {
  const b = await bench(undefined, false);
  const core = (name: string) => findTool([], name)!;
  assert.deepEqual((await b.run(core("desk_status"))).data, { version: DESK_VERSION, listSet: false, blocked: 0, automatic: true, lastMessageAt: 0 });
  assert.deepEqual((await b.run(core("set_no_message"), { phone: BLOCKED, on: true })).data, { listSet: false, phones: [BLOCKED] });
  assert.equal((await b.run(core("sync_no_message"), { phones: [] })).error, "bad_phone");
  assert.equal((await b.run(core("sync_no_message"), { phones: ["9000000003", "abcdefghijk"] })).error, "bad_phone");
  assert.deepEqual((await b.run(core("no_message_list"))).data, { listSet: false, phones: [BLOCKED] }, "a refused save changes nothing");
  assert.deepEqual((await b.run(core("sync_no_message"), { phones: ["+91 90000 00003", "9000000003"] })).data, { listSet: true, phones: [BLOCKED, "9000000003"] });
  assert.equal((await b.run(core("set_no_message"), { phone: "12345678ab", on: true })).error, "bad_phone");
  for (const t of CORE_TOOLS) assert.equal((await b.run(t, t.name.startsWith("s") ? { phone: HER, on: true, phones: [HER] } : {}, null)).ok, false, "no database");
  for (const l of b.lines) assert.doesNotMatch(l, /\d{4}/);
});

// ── The real tools ───────────────────────────────────────────────────────────

const MAIL = { letterId: `ol_${HER}_20261222`, fileId: "file_test_000001", to: "test@example.com", subject: "Your letter", textBody: "Hi", htmlBody: "<p>Hi</p>", name: "Swapnil Umbarkar" };
/** Every tool that reaches someone: good arguments, and the same with one thing changed. */
const PRESSES: Record<string, [Args, Args]> = {
  send_message: [{ text: "hello" }, { text: "another" }],
  send_template: [{ template: "test_template_v1", params: ["Asha"] }, { template: "test_template_v1", params: ["Usha"] }],
  send_thank_you: [{ name: "Asha", bookingUid: "uid-1", when: "2026-01-05T10:00:00Z" }, { name: "Asha", bookingUid: "uid-2", when: "2026-01-06T10:00:00Z" }],
  send_waiting_nudge: [{ bookingUid: "uid-1" }, { bookingUid: "uid-2" }],
  confirm_roadmap_price: [{ bookingUid: "uid-1", tier: 25000 }, { bookingUid: "uid-1", tier: 30000 }],
  letter_send: [MAIL, { ...MAIL, resend: true }],
  thyrowell_invite: [{ row: 12, leadId: "lead_test_1", last4: "0001", email: "test@example.com" }, { row: 12, leadId: "lead_test_1", last4: "0001", email: "other@example.com" }],
};
/** A price or a queued invite, which he may set back: the same one again goes to the route. */
const REPEATS: ReadonlySet<string> = new Set(["confirm_roadmap_price", "thyrowell_invite"]);
const real = (name: string) => findTool(ROUTE_TOOLS, name)!;

test("the same press twice goes once, but a price and an invite can be set back; a different one still goes", async () => {
  assert.deepEqual(Object.keys(PRESSES).sort(), ROUTE_TOOLS.filter((t) => t.reaches).map((t) => t.name).sort());
  for (const [name, [args, other]] of Object.entries(PRESSES)) {
    const b = await bench();
    assert.equal((await b.run(real(name), { phone: HER, ...args })).ok, true, name);
    const turned = Object.fromEntries(Object.entries({ ...args, phone: `+91 ${HER}` }).reverse());
    if (REPEATS.has(name)) assert.equal((await b.run(real(name), turned)).ok, true, name);
    else assert.equal((await b.run(real(name), turned)).error, "double_press", name);
    assert.equal((await b.run(real(name), { phone: HER, ...other })).ok, true, `${name}: another one`);
    b.later(SAME_SEND_MS);
    assert.equal((await b.run(real(name), { phone: HER, ...args })).ok, true, `${name}: later`);
    assert.equal(b.calls.length, REPEATS.has(name) ? 4 : 3, name);
  }
});

test("for every tool that reaches her: a refusal before the send frees the press, an unclear answer does not", async () => {
  for (const [name, [args]] of Object.entries(PRESSES)) {
    for (const reply of [json(409, { error: "row_mismatch" }), json(503, { error: "no_database" })]) {
      const b = await bench(reply);
      for (let i = 0; i < 2; i++) assert.notEqual((await b.run(real(name), { phone: HER, ...args })).error, "double_press", name);
      assert.equal(b.calls.length, 2, name);
    }
    for (const reply of [json(502, { error: "timeout", hint: "Google took too long to answer. Press it again." }), json(500, {}), async () => { throw new Error("x"); }]) {
      const b = await bench(reply);
      const a = await b.run(real(name), { phone: HER, ...args });
      assert.match(a.hint!, /^It is not clear whether/, name);
      assert.deepEqual([a.status, a.error], [500, "no_answer"], name);
      assert.equal((await b.run(real(name), { phone: HER, ...args })).error, REPEATS.has(name) ? "no_answer" : "double_press", name);
      assert.equal(b.calls.length, REPEATS.has(name) ? 2 : 1, name);
    }
  }
});

test("the status says what is known: a send that may have gone is 500 no_answer, one that surely did not is never another 5xx", async () => {
  const thanks = (o: object) => { const r = thankYouReply({ done: false, waText: "Hi", ...o } as Parameters<typeof thankYouReply>[0]); return json(r.status, r.body); };
  const ran = async (name: string, reply: () => Promise<RouteReply>) => {
    const b = await bench(reply);
    const args = { phone: HER, ...PRESSES[name][0] };
    const a = await b.run(real(name), args);
    return { a, again: (await b.run(real(name), args)).error };
  };
  for (const templateError of ["This operation was aborted", "fetch failed", "500: server", "no_id"]) {
    const { a, again } = await ran("send_thank_you", thanks({ reason: "window_closed", templateError }));
    assert.deepEqual([a.status, a.error, again], [500, "no_answer", "double_press"], templateError);
    assert.match(a.hint!, /not clear whether this reached her/);
  }
  const sure: [string, () => Promise<RouteReply>, number, string, RegExp][] = [
    ["send_thank_you", thanks({ reason: "window_closed", templateError: "131026: Message undeliverable" }), 409, "window_closed", /did not go through/],
    ["send_thank_you", thanks({ reason: "send_failed", detail: "131026: Message undeliverable" }), 409, "send_failed", /131026/],
    ["letter_send", json(502, { error: "file_not_allowed", hint: "The file was refused, so nothing was sent." }), 409, "file_not_allowed", /nothing was sent/],
    ["send_message", json(502, { error: "131026: Message undeliverable" }), 409, "whatsapp_131026", /could not receive/],
    ["send_message", json(502, { error: "invalid_phone" }), 409, "invalid_phone", /did not accept this/],
    ["send_template", json(503, { error: "opt_out_list_unreadable", hint: "The STOP list could not be read." }), 503, "opt_out_list_unreadable", /STOP list/],
  ];
  for (const [name, reply, status, error, hint] of sure) {
    const { a, again } = await ran(name, reply);
    assert.deepEqual([a.status, a.error, again], [status, error, error], `${name} ${error}`);
    assert.match(a.hint!, hint, `${name} ${error}`);
  }
  // A tool that reaches nobody keeps its route's status.
  assert.equal((await (await bench(json(502, { error: "write_failed" }))).run(write)).status, 502);
});

test("a price can be corrected and set back, and the list still has its say", async () => {
  const b = await bench();
  for (const tier of [20000, 25000, 20000]) assert.equal((await b.run(real("confirm_roadmap_price"), { phone: HER, bookingUid: "uid-1", tier })).ok, true);
  assert.deepEqual(b.calls.map((c) => (c.body as { tier: number }).tier), [20000, 25000, 20000]);
  assert.equal((await b.run(real("confirm_roadmap_price"), { phone: BLOCKED, bookingUid: "uid-1", tier: 20000 })).error, "no_message");
});

test("tags that could not be read are a failure, not an empty list", async () => {
  const bad = await (await bench(json(200, { tags: {}, suggested: ["hot"], error: "read_failed" }))).run(real("get_tags"));
  assert.deepEqual([bad.ok, bad.error], [false, "no_answer"]);
  const none = { tags: {}, suggested: ["hot"] };
  assert.deepEqual(await (await bench(json(200, none))).run(real("get_tags")), { ok: true, data: none });
});

test("the hourly limit counts every tool that reaches someone: the 41st email is refused", async () => {
  const b = await bench();
  const mail = (i: number) => b.run(real("letter_send"), { phone: HER, ...MAIL, resend: true, to: `test${i}@example.com` });
  for (let i = 0; i < SENDS_PER_HOUR; i++) assert.equal((await mail(i)).ok, true, String(i));
  assert.equal((await mail(SENDS_PER_HOUR)).error, "too_many");
  assert.equal((await b.run(real("send_message"), { phone: HER, text: "hello" })).error, "too_many");
  assert.equal(b.calls.length, SENDS_PER_HOUR);
});

test("a woman who replied STOP is not reached by any tool, nor when the STOP list cannot be read", async () => {
  for (const [stopped, error] of [[true, "opted_out"], [null, "stop_list_unreadable"]] as const) {
    const b = await bench(undefined, true, stopped);
    for (const [name, [args]] of Object.entries(PRESSES)) assert.equal((await b.run(real(name), { phone: HER, ...args })).error, error, name);
    assert.equal(b.calls.length, 0);
  }
});

test("a mark is not a message: a number on the list is marked, joined or not", async () => {
  const b = await bench();
  const mark = (phone: string, attended: boolean) => b.run(real("mark_call"), { bookingUid: "uid-1", attended, occurredAt: "2026-01-05T10:00:00Z", name: "Asha", phone });
  for (const [phone, attended] of [[`+91 ${BLOCKED}`, false], [BLOCKED, true], [HER, false], ["", false]] as const) {
    assert.deepEqual(await mark(phone, attended), { ok: true, data: { ok: true } }, `${phone} ${attended}`);
  }
  assert.equal(b.calls.length, 4);
  assert.equal((b.calls[0].body as { attended: boolean }).attended, false);
});

test("his own typed reply with byHand reaches a number on the list; STOP, a second press and the hourly limit still stop it", async () => {
  const b = await bench();
  assert.equal((await b.run(real("send_message"), { phone: BLOCKED, text: "hello" })).error, "no_message", "without byHand nothing changes");
  assert.equal((await b.run(real("send_message"), { phone: BLOCKED, text: "hello", byHand: false })).error, "no_message");
  assert.equal(b.calls.length, 0);
  assert.equal((await b.run(real("send_message"), { phone: `+91 ${BLOCKED}`, text: "hello", byHand: true })).ok, true);
  assert.deepEqual(b.calls.map((c) => c.body), [{ phone: `+91 ${BLOCKED}`, text: "hello" }], "the route gets his words, not the flag");
  for (const again of [{ byHand: true }, {}]) {
    const a = await b.run(real("send_message"), { phone: BLOCKED, text: "hello", ...again });
    assert.equal(a.error, Object.keys(again).length ? "double_press" : "no_message");
  }
  assert.equal(b.calls.length, 1);
  assert.equal((await b.run(real("send_message"), { phone: HER, text: "hi" })).ok, true);
  assert.equal((await b.run(real("send_message"), { phone: HER, text: "hi", byHand: true })).error, "double_press", "the flag does not make the same words a new press");
  assert.equal(b.calls.length, 2);

  for (const [stopped, error] of [[true, "opted_out"], [null, "stop_list_unreadable"]] as const) {
    const s = await bench(undefined, true, stopped);
    assert.equal((await s.run(real("send_message"), { phone: BLOCKED, text: "hello", byHand: true })).error, error);
    assert.equal(s.calls.length, 0);
  }

  const full = await bench();
  for (let i = 0; i < SENDS_PER_HOUR; i++) assert.equal((await full.run(real("send_message"), { phone: HER, text: `hello ${i}` })).ok, true, String(i));
  assert.equal((await full.run(real("send_message"), { phone: BLOCKED, text: "hello", byHand: true })).error, "too_many");
});

test("her letter by email with byHand reaches a number on the list; without it, or after STOP, it does not", async () => {
  const mail = { ...MAIL, letterId: `ol_${BLOCKED}_20261222`, phone: BLOCKED };
  const b = await bench();
  assert.equal((await b.run(real("letter_send"), mail)).error, "no_message", "without byHand nothing changes");
  assert.equal((await b.run(real("letter_send"), { ...mail, byHand: false })).error, "no_message");
  assert.equal(b.calls.length, 0);
  assert.equal((await b.run(real("letter_send"), { ...mail, byHand: true })).ok, true);
  assert.equal(b.calls.length, 1);
  assert.equal("byHand" in (b.calls[0].body as object), false, "the route gets the letter, not the flag");
  const s = await bench(undefined, true, true);
  assert.equal((await s.run(real("letter_send"), { ...mail, byHand: true })).error, "opted_out");
  assert.equal(s.calls.length, 0);
});

test("byHand gives way only to the list: an unsaved or unreadable list still stops his reply", async () => {
  for (const [listed, db, error] of [[false, undefined, "list_not_set"], [true, null, "no_database"], [true, sqliteD1({ failReads: true }).db, "list_unreadable"]] as const) {
    const b = await bench(undefined, listed);
    assert.equal((await b.run(real("send_message"), { phone: HER, text: "hello", byHand: true }, db)).error, error);
    assert.equal(b.calls.length, 0, error);
  }
  assert.equal((await (await bench()).run(real("send_message"), { phone: "+1 5550000001", text: "hello", byHand: true })).error, "bad_phone");
});

test("byHand must be true or false, and no other tool that reaches her gets past the list with it", async () => {
  const b = await bench();
  for (const bad of ["true", 1, null, {}]) {
    const a = await b.run(real("send_message"), { phone: BLOCKED, text: "hello", byHand: bad });
    assert.equal(a.error, "bad_arguments");
    assert.match(a.hint!, /"byHand" must be yes or no/);
  }
  // confirm_roadmap_price has its own byHand (he sends her plan himself); it does not open the list.
  for (const [name, [args]] of Object.entries(PRESSES)) {
    if (name === "send_message" || name === "letter_send") continue;
    const want = name === "confirm_roadmap_price" ? "no_message" : "bad_arguments";
    assert.equal((await b.run(real(name), { phone: BLOCKED, ...args, byHand: true })).error, want, name);
  }
  assert.equal((await b.run(real("mark_call"), { bookingUid: "uid-1", attended: false, occurredAt: "2026-01-05T10:00:00Z", name: "Asha", phone: BLOCKED, byHand: true })).error, "bad_arguments");
  assert.equal(b.calls.length, 0);
});

test("did not join is refused when the list is not saved or cannot be read; joined, or no number, is not", async () => {
  const args = { bookingUid: "uid-1", occurredAt: "2026-01-05T10:00:00Z", name: "Asha", phone: HER, attended: false };
  for (const [listed, db, error] of [[false, undefined, "list_not_set"], [true, null, "no_database"], [true, sqliteD1({ failReads: true }).db, "list_unreadable"]] as const) {
    const b = await bench(undefined, listed);
    const a = await b.run(real("mark_call"), args, db);
    assert.equal(a.error, error);
    assert.match(a.hint!, /nothing was saved/);
    assert.equal(b.calls.length, 0, error);
    for (const ok of [{ attended: true }, { phone: "" }]) assert.equal((await b.run(real("mark_call"), { ...args, ...ok }, db)).ok, true, error);
  }
});

test("a tool's own words for an error: sales, payments, invites; a one-word hint is never shown", async () => {
  const said = async (name: string, args: Args, status: number, body: unknown) => (await bench(json(status, body))).run(real(name), args);
  const sale = { row: 12, leadId: "lead_test_1", phoneLast4: "0001", amount: 25000, paidAt: new Date(Date.now() - 3_600_000).toISOString() };
  for (const [status, error] of [[409, "row_changed"], [409, "no_quiz_row"], [503, "header_read_short"], [409, "sale_already_recorded"]] as const) {
    assert.equal((await said("record_sale", sale, status, { error })).hint, CALL_HINTS[error], error);
  }
  assert.equal((await said("record_sale", sale, 409, { error: "sale_too_old_for_meta", hint: "record_only" })).hint, CALL_HINTS.sale_too_old_for_meta);
  assert.match((await said("automation_set", { key: "thank_you_auto", on: true }, 400, { error: "x_error", hint: "record_only" })).hint!, /did not accept this/);

  for (const [code, words] of [["not_found", /no payment with that/], ["not_paid", /not paid/], ["failed", /could not confirm/]] as const) {
    const a = await said("letter_payment", { ref: "order_test_1" }, 200, { ok: false, ref: "order_test_1", code, detail: "x" });
    assert.equal(a.error, code);
    assert.match(a.hint!, words);
  }
  assert.equal((await said("letter_payment", { ref: "x" }, 400, { ok: false, code: "bad_ref" })).error, "bad_ref");

  const invite = { phone: HER, ...PRESSES.thyrowell_invite[0] };
  assert.equal((await said("thyrowell_invite", invite, 422, { error: "no_email" })).hint, INVITE_WORDS.noEmail);
  assert.equal((await said("thyrowell_invite", invite, 503, { error: "not_configured" })).hint, INVITE_WORDS.notSetUp);
  assert.equal((await said("thyrowell_find", { phone: HER }, 404, { error: "lead_not_found" })).hint, INVITE_WORDS.notFound);
  assert.equal((await said("thyrowell_status", {}, 404, { error: "not_found" })).hint, INVITE_WORDS.switchedOff);
});

test("report_markers: one GET with her ten digits, even for a number on the list, no log line, and the route's answer unchanged", async () => {
  const her = {
    status: "verified",
    reason: null,
    markers: [{ name: "TSH", value: 6.2, unit: "uIU/mL", low: 0.4, high: 4.2, reportDate: "2026-12-01" }],
  };
  const b = await bench(json(200, her));
  assert.deepEqual(await b.run(real("report_markers"), { phone: `+91 ${BLOCKED}` }), { ok: true, data: her });
  assert.deepEqual(b.calls, [{ route: "report-markers", method: "GET", query: { phone: BLOCKED } }]);
  assert.deepEqual(b.lines, []);
  for (const other of [{ status: "needs_check", reason: "x_reason", markers: [] }, { status: "none", reason: null, markers: [] }]) {
    assert.deepEqual(await (await bench(json(200, other))).run(real("report_markers"), { phone: HER }), { ok: true, data: other });
  }
  const none = await (await bench(json(400, { error: "need_phone", hint: "Her report is found by her phone number, and this row has none." }))).run(real("report_markers"), { phone: HER });
  assert.equal(none.error, "need_phone");
});
