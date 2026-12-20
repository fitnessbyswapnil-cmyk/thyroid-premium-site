/**
 * The WhatsApp tools of the desk connection: their names, what each one sends
 * to which route, and what each refuses before a route is called.
 *
 * Nothing here calls a route or WhatsApp. Every name, number and id is made up.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { INBOX_TOOLS } from "./tools-inbox.ts";
import type { Args, RouteCall } from "./types.ts";

const PHONE = "9000000001";
const tool = (name: string) => INBOX_TOOLS.find((t) => t.name === name)!;
const call = (name: string, args: Args = {}) => tool(name).to(args) as RouteCall;
const refusal = (name: string, args: Args) => {
  const r = tool(name).to(args);
  assert.ok("ok" in r && r.ok === false, `${name} refuses`);
  assert.ok(r.hint.length > 10, "with a sentence he can act on");
  return r.error;
};

test("the ten tools, by name", () => {
  assert.deepEqual(INBOX_TOOLS.map((t) => t.name), [
    "send_message", "send_template", "mark_read", "get_tags", "set_tags", "media_pass", "save_report",
    "send_thank_you", "send_waiting_nudge", "journey_mark",
  ]);
});

test("exactly the tools that message her say whom they reach, and they all write", () => {
  const reaching = INBOX_TOOLS.filter((t) => t.reaches);
  assert.deepEqual(reaching.map((t) => t.name), ["send_message", "send_template", "send_thank_you", "send_waiting_nudge"]);
  for (const t of reaching) {
    assert.equal(t.reaches!({ phone: ` ${PHONE} ` }), PHONE, t.name);
    assert.equal(t.writes, true, t.name);
    assert.ok(t.input.required?.includes("phone"), `${t.name} cannot be called without her number`);
  }
  assert.deepEqual(INBOX_TOOLS.filter((t) => !t.writes).map((t) => t.name), ["get_tags", "media_pass"]);
});

test("a reply sends text only, and marking read sends none", () => {
  assert.deepEqual(call("send_message", { phone: PHONE, text: " Hello \n" }), {
    route: "messages", method: "POST", body: { phone: PHONE, text: "Hello" },
  });
  assert.equal(refusal("send_message", { phone: PHONE, text: "  \n " }), "empty_message");
  assert.deepEqual(call("mark_read", { phone: PHONE }).body, { phone: PHONE, markRead: true });
});

test("a template carries only what was given", () => {
  assert.deepEqual(call("send_template", { phone: PHONE, template: "test_template_v1" }).body, { phone: PHONE, template: "test_template_v1" });
  const full = { phone: PHONE, template: "test_template_v1", params: ["Asha"], language: "en", bookingUid: "uid-1" };
  assert.deepEqual(call("send_template", full).body, full);
});

test("tags go under the number with its country code, as the chats hold it", () => {
  for (const p of [PHONE, `+91 ${PHONE}`, `91${PHONE}`, `0${PHONE}`]) {
    assert.deepEqual(call("set_tags", { phone: p, tags: [] }).body, { phone: `91${PHONE}`, tags: [] }, p);
  }
});

test("the waiting message goes by the booking, with the number it must have", () => {
  assert.deepEqual(call("send_waiting_nudge", { bookingUid: "uid-1", phone: PHONE }).body, { bookingUid: "uid-1", phone: PHONE });
});

test("a thank-you needs a call time that can be read", () => {
  const args = { name: "Asha", phone: PHONE, bookingUid: "uid-1", when: "2030-01-05T10:00:00+05:30" };
  assert.deepEqual(call("send_thank_you", args).body, args);
  assert.equal(refusal("send_thank_you", { ...args, when: "last Tuesday" }), "bad_time");
});

test("a card's mark needs its key, and only a card's mark can be undone", () => {
  const item = "call_now@2030-01-05T10:00:00Z";
  assert.deepEqual(call("journey_mark", { phone: PHONE, kind: "desk_done", item }).body, { phone: PHONE, kind: "desk_done", item });
  assert.deepEqual(call("journey_mark", { phone: PHONE, kind: "desk_done", undo: true }).body, { phone: PHONE, kind: "desk_done", undo: true });
  assert.deepEqual(call("journey_mark", { phone: PHONE, kind: "onboarded" }).body, { phone: PHONE, kind: "onboarded" });
  assert.equal(refusal("journey_mark", { phone: PHONE, kind: "desk_skip" }), "need_item");
  assert.equal(refusal("journey_mark", { phone: PHONE, kind: "onboarded", undo: true }), "cannot_undo");
});

// ── The routes' own words ────────────────────────────────────────────────────

const route = (name: string) => readFileSync(join(import.meta.dirname, "../../app/api/admin", name, "route.ts"), "utf8");

test("SOURCE: every field a tool sends is one its route reads", () => {
  const full: Args = {
    phone: PHONE, text: "Hello", template: "test_template_v1", params: [], language: "en", bookingUid: "uid-1", tags: [],
    mediaId: "100000", name: "Asha", messageId: "m1", mime: "image/png", filename: "a.png", kind: "desk_done", ts: "t",
    email: "asha@example.com", when: "2030-01-05T10:00:00Z", item: "call_now@", undo: false, url: "",
  };
  for (const t of INBOX_TOOLS) {
    const args = Object.fromEntries(Object.keys(t.input.properties ?? {}).map((k) => [k, full[k]]));
    const c = t.to(args) as RouteCall;
    const src = route(c.route);
    assert.match(src, new RegExp(`export async function ${c.method}\\(`), `${t.name}: ${c.method} ${c.route}`);
    for (const k of Object.keys((c.body as Args) ?? {})) assert.match(src, new RegExp(`body\\??\\.${k}\\b`), `${t.name} sends ${k}`);
  }
});

test("SOURCE: the steps journey_mark offers are the ones the route takes, and the limits are the routes' own", () => {
  const src = route("journey-mark");
  const sets = [...src.matchAll(/new Set<MarkKind>\(\[([^\]]*)\]\)/g)].flatMap((m) => [...m[1].matchAll(/"([a-z_0-9]+)"/g)].map((x) => x[1]));
  assert.deepEqual([...(tool("journey_mark").input.properties!.kind.enum as string[])].sort(), sets.sort());

  assert.match(route("messages"), /slice\(0, 4000\)/);
  assert.equal(tool("send_message").input.properties!.text.maxLength, 4000);
  const template = tool("send_template").input.properties!;
  assert.ok(route("send-template").includes(template.template.pattern!));
  assert.ok(route("send-template").includes(template.language.pattern!));
  assert.match(route("send-template"), /slice\(0, 10\)\.map\(\(v\) => String\(v \?\? ""\)\.slice\(0, 200\)\)/);
  assert.equal(template.params.maxItems, 10);
  assert.equal(template.params.items!.maxLength, 200);
});

test("SOURCE: tags that could not be read are an error in the answer, not an empty list", () => {
  const src = readFileSync(join(import.meta.dirname, "../wa-tags.ts"), "utf8");
  assert.match(src, /if \(String\(err\)\.includes\("Unable to parse range"\)\) return map;\s*throw err;/);
  assert.match(route("tags"), /read failed:", err\);\s*return NextResponse\.json\(\{ tags: \{\}, suggested: SUGGESTED_TAGS, error: "read_failed" \}\)/);
  assert.match(route("messages"), /readTags\(\)\.catch\(/);
});
