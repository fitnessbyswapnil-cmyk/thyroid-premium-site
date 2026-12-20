/** The no-message list and the send claim, against SQLite standing in for D1. Every number is made up. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BridgeError, bridgeHint } from "../drive.ts";
import { sqliteD1 } from "../sqlite-d1.testkit.ts";
import { thankYouReply } from "../thank-you.ts";
import { WAITING_REFUSALS } from "../waiting-nudge.ts";
import {
  HOUR_MS, NO_MESSAGE_TABLE_SQL, SAME_SEND_MS, SENDS_PER_HOUR, SENDS_TABLE_SQL,
  claimSend, listKey, readNoMessage, refusalFor, setNoMessage, surelyNotSent, syncNoMessage, tenDigits,
} from "./guard.ts";

const HER = "9000000001";
const BLOCKED = "9000000002";
const NOW = 1_800_000_000_000;
const code = async (p: Promise<{ error: string } | null>) => (await p)?.error ?? null;

test("the migration makes the same two tables", () => {
  const words = (s: string) => s.replace(/--.*$/gm, "").replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")").trim();
  const file = words(readFileSync(new URL("../../migrations/0037_desk_connection.sql", import.meta.url), "utf8"));
  assert.equal(file, `${NO_MESSAGE_TABLE_SQL}; ${SENDS_TABLE_SQL};`);
});

test("numbers: a send needs a plain Indian number; the list keeps the last 10 digits of any", () => {
  for (const ok of [HER, `+91 ${HER}`, `91${HER}`, `0${HER}`, "90000-00001"]) assert.equal(tenDigits(ok), HER, ok);
  for (const bad of ["", "900000001", "+1 900 000 00011", "+65 9000 0001", `${HER}5`, null, undefined]) assert.equal(tenDigits(bad), "", String(bad));
  assert.equal(listKey("+1 415 000 0001"), "4150000001");
  assert.equal(listKey("12345"), "");
});

test("a list that was never set refuses everyone, also after one number was added by hand", async () => {
  const { db } = sqliteD1();
  assert.equal(await code(refusalFor(db, HER)), "list_not_set");
  await setNoMessage(db, BLOCKED, true, NOW);
  assert.equal(await code(refusalFor(db, HER)), "list_not_set");
  assert.equal(await code(refusalFor(db, BLOCKED)), "no_message");
});

test("once set: numbers on the list are refused in any spelling, others pass", async () => {
  const { db } = sqliteD1();
  await syncNoMessage(db, [BLOCKED], NOW);
  assert.equal(await refusalFor(db, HER), null);
  for (const spelling of [BLOCKED, `+91${BLOCKED}`, `0${BLOCKED}`, "90000 00002"]) assert.equal(await code(refusalFor(db, spelling)), "no_message", spelling);
  assert.equal(await code(refusalFor(db, "12345")), "bad_phone");
  assert.equal(await code(refusalFor(db, undefined)), "bad_phone");
});

test("no database and a failed read refuse", async () => {
  assert.equal(await code(refusalFor(null, HER)), "no_database");
  assert.equal(await code(refusalFor(sqliteD1({ failReads: true }).db, HER)), "list_unreadable");
});

test("saving the list adds and never removes; taking one off is its own step", async () => {
  const { db } = sqliteD1();
  await syncNoMessage(db, [BLOCKED], NOW);
  await syncNoMessage(db, ["9000000003", BLOCKED], NOW + 1);
  assert.deepEqual(await readNoMessage(db), { listSet: true, phones: [BLOCKED, "9000000003"] });
  await setNoMessage(db, BLOCKED, false, NOW);
  assert.deepEqual(await readNoMessage(db), { listSet: true, phones: ["9000000003"] });
  await assert.rejects(syncNoMessage(sqliteD1().db, [], NOW));
});

test("the same words to the same number go once in 15 minutes", async () => {
  assert.equal(SAME_SEND_MS, 15 * 60_000);
  const { db, sql } = sqliteD1();
  assert.equal((await claimSend(db, HER, "hello", NOW)).ok, true);
  const again = await claimSend(db, `+91${HER}`, " hello ", NOW + SAME_SEND_MS - 1);
  assert.equal(again.ok === false && again.error, "double_press");
  assert.equal((await claimSend(db, HER, "hello again", NOW)).ok, true, "other words");
  assert.equal((await claimSend(db, BLOCKED, "hello", NOW)).ok, true, "another number");
  assert.equal((await claimSend(db, HER, "hello", NOW + SAME_SEND_MS)).ok, true, "15 minutes later");
  const stored = JSON.stringify(sql.prepare("SELECT * FROM desk_sends").all());
  assert.ok(!stored.includes(HER) && !stored.includes("hello"), "neither the number nor the words are stored");
});

test("two presses at the same moment: one wins", async () => {
  const { db } = sqliteD1();
  const both = await Promise.all([claimSend(db, HER, "hi", NOW), claimSend(db, HER, "hi", NOW)]);
  assert.equal(both.filter((c) => c.ok).length, 1);
});

test("a freed claim can be taken again at once", async () => {
  const { db } = sqliteD1();
  const c = await claimSend(db, HER, "hi", NOW);
  assert.ok(c.ok);
  await c.free();
  assert.equal((await claimSend(db, HER, "hi", NOW + 1)).ok, true);
});

test("no more than 40 in an hour, counting a repeat of the same words each time", async () => {
  const { db } = sqliteD1();
  const every = 60_000;
  for (let i = 0; i < SENDS_PER_HOUR; i++) assert.equal((await claimSend(db, HER, i % 15 ? `hi ${i}` : "hi", NOW + i * every)).ok, true, String(i));
  const last = NOW + SENDS_PER_HOUR * every;
  const over = await claimSend(db, HER, "one more", last);
  assert.equal(over.ok === false && over.error, "too_many");
  assert.equal((await claimSend(db, HER, "one more", NOW + HOUR_MS)).ok, true, "the first one is an hour old");
});

test("a claim that cannot be written is a refusal", async () => {
  for (const db of [null, sqliteD1({ failWrites: true }).db]) assert.equal((await claimSend(db, HER, "hi", NOW)).ok, false);
});

test("which failures surely did not reach her", () => {
  const no: [number, string][] = [
    [400, "empty_message"], [409, "already_sent"], [503, "opt_out_list_unreadable"], [502, "whatsapp_not_configured"], [502, "messages_off"],
    [502, "131026: Message undeliverable"], [502, "Her 24-hour reply window has closed, send a template"],
  ];
  for (const [s, e] of no) assert.equal(surelyNotSent(s, e), true, e);
  for (const [s, e] of [[502, "This operation was aborted"], [502, "502: unknown"], [500, ""], [504, ""], [502, ""], [200, ""]] as [number, string][]) assert.equal(surelyNotSent(s, e), false, `${s} ${e}`);
});

test("the other routes that reach someone: what surely did not go, in their own answers", () => {
  const codeAndHint = (r: { status: number; body: Record<string, unknown> }) => surelyNotSent(r.status, String(r.body.error), String(r.body.hint));
  const thanks = (reason: string, o: object = {}) => codeAndHint(thankYouReply({ done: false, reason, ...o } as Parameters<typeof thankYouReply>[0]));
  for (const r of ["already_sent", "in_progress", "opted_out", "test_identity", "no_phone", "marks_unavailable", "window_closed", "whatsapp_not_configured"]) assert.equal(thanks(r), true, r);
  assert.equal(thanks("send_failed", { detail: "131026: Message undeliverable" }), true);
  assert.equal(thanks("send_failed", { detail: "This operation was aborted" }), false);
  assert.equal(thanks("send_failed", { detail: "502: unknown" }), false);
  assert.equal(thanks("window_closed", { templateError: "132001: Template name does not exist" }), true);
  assert.equal(thanks("window_closed", { templateError: "This operation was aborted" }), false);

  for (const [reason, r] of Object.entries(WAITING_REFUSALS)) assert.equal(surelyNotSent(r.status, reason, r.hint), reason !== "send_failed", reason);

  // onboarding/send answers 502 with the bridge's code.
  for (const c of ["unauthorized", "unknown_action", "bad_recipient", "no_subject", "no_body", "too_long", "file_not_allowed"]) {
    assert.equal(surelyNotSent(502, c, bridgeHint(new BridgeError(c, ""))), true, c);
  }
  for (const c of ["timeout", "no_id", "unreachable", "not_json", "script_error", "http_500", "failed"]) {
    assert.equal(surelyNotSent(502, c, bridgeHint(new BridgeError(c, "(400: x)"))), false, c);
  }
});
