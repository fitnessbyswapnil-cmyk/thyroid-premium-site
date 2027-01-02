/**
 * lib/fbc.ts: the one place an fbc value is made (TRK-07).
 *
 * Every guard here is tested BOTH ways: it lets through what it must (a stored
 * value, a click id with the time it was first seen) and it holds back what it
 * must (a click id with no time, one that does not fit Meta's format, a
 * restamp of a click the cookie already holds).
 *
 * Nothing in this file calls Meta, WhatsApp, Google or Cal.com. Every value is
 * made up. The D1 ledger is node:sqlite in memory, the way
 * lib/booking-hints.test.ts does it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  MAX_CLICK_ID_LENGTH,
  browserFbc,
  fbcClickId,
  fbcCookieStep,
  fbcFirstSeen,
  fbcForSend,
  wholeClickId,
  type BrowserFbcIo,
} from "./fbc.ts";
import { cleanFbc, readBookingHint, saveBookingHint } from "./booking-hints.ts";
import { clickIdCells, keepFirstClickIds } from "./click-ids.ts";
import { buildUserData } from "./server-tracking.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

// Made-up click ids and times. Not from any real visit.
const CLICK = "TESTclickAbC_dEf-0001";
const OTHER_CLICK = "TESTclickXyZ_0002";
const CLICK_SEEN = 1765000000000;
const STORED = `fb.1.${CLICK_SEEN}.${CLICK}`;
const REQUEST_AT = 1765000600000; // ten minutes later
const LATER = 1765600000000; // days later: the moment of some later send

// ── fbcForSend: a stored value is used as it is ──────────────────────────────

test("stored fbc → returned unchanged, including mixed case", () => {
  assert.equal(fbcForSend({ storedFbc: STORED }), STORED);
  const mixed = "fb.1.1765000000000.aBaBaBaBaBaBaBaBaBaBaBaBaBaBaBaBaBaBaBaBa";
  assert.equal(fbcForSend({ storedFbc: mixed }), mixed, "no case change");
  assert.equal(fbcForSend({ storedFbc: "fb.2.1765000000000.TESTsub2" }), "fb.2.1765000000000.TESTsub2", "the index is hers, not rewritten to 1");
});

test("a stored fbc wins over a click id and a time: nothing about it is rebuilt", () => {
  const out = fbcForSend({ storedFbc: STORED, fbclid: OTHER_CLICK, firstSeenMs: LATER });
  assert.equal(out, STORED);
  assert.ok(!out!.includes(String(LATER)), "not restamped with a later time");
  assert.ok(!out!.includes(OTHER_CLICK));
});

test("a value with the short last part Meta's pixel script adds is used as it is, whole", () => {
  for (const last of ["AQ", "AQECAQMB"]) {
    const withLast = `${STORED}.${last}`;
    assert.equal(fbcForSend({ storedFbc: withLast, fbclid: CLICK, firstSeenMs: LATER }), withLast, "not rebuilt with a later time");
    assert.equal(fbcFirstSeen({ cookieFbc: withLast, pageFbc: STORED, fbclid: CLICK, firstSeenMs: REQUEST_AT }), withLast, "the quiz");
    assert.equal(fbcClickId(withLast), CLICK, "the click id is the fourth part");
    assert.deepEqual(fbcCookieStep({ existing: withLast, fbclid: CLICK, nowMs: LATER }), { action: "keep" }, "the same click: no new cookie");
    assert.equal(fbcCookieStep({ existing: withLast, fbclid: OTHER_CLICK, nowMs: LATER }).action, "set", "a new click still gets its own");
    assert.equal(browserFbc(fakeBrowser({ cookie: withLast }).io), withLast, "the page");
  }
  for (const bad of [`${STORED}.`, `${STORED}.A`, `${STORED}.AQE`, `${STORED}.AQECAQMBB`, `${STORED}.AQ.AQ`, `${STORED}.A=`]) {
    assert.equal(fbcForSend({ storedFbc: bad }), null, bad);
  }
  // A click id from the address can never bring such a part itself.
  for (const id of [`${CLICK}.AQ`, `${CLICK}.AQECAQMB`]) assert.equal(fbcForSend({ fbclid: id, firstSeenMs: CLICK_SEEN }), null, id);
});

test("a stored value that is not a Meta cookie value is never returned", () => {
  for (const bad of ["IwAR-not-a-cookie", "fb.1.notanumber.abc", "fb.1.1765000000000.has space", "fb.1.1765000000000.", "fb.1.123.abc"]) {
    assert.equal(fbcForSend({ storedFbc: bad }), null, bad);
  }
  // With a click id and a time beside it, the value is built from those instead.
  assert.equal(fbcForSend({ storedFbc: "garbage", fbclid: CLICK, firstSeenMs: CLICK_SEEN }), STORED);
});

// ── fbcForSend: built only from the click id and the time it was first seen ──

test("no stored fbc, click id and first-seen time → built with that time, and a second call returns the same string", () => {
  const first = fbcForSend({ fbclid: CLICK, firstSeenMs: CLICK_SEEN });
  assert.equal(first, `fb.1.${CLICK_SEEN}.${CLICK}`);
  const second = fbcForSend({ fbclid: CLICK, firstSeenMs: CLICK_SEEN });
  assert.equal(second, first, "the same input gives the same string, whenever it is asked");
  assert.equal(fbcForSend({ storedFbc: "", fbclid: CLICK, firstSeenMs: CLICK_SEEN }), first);
  assert.equal(fbcForSend({ storedFbc: null, fbclid: CLICK, firstSeenMs: CLICK_SEEN + 0.9 }), first, "a fractional time is floored, not rounded up");
});

test("no time → nothing", () => {
  for (const firstSeenMs of [undefined, null, 0, -5, NaN, Infinity, -Infinity]) {
    assert.equal(fbcForSend({ fbclid: CLICK, firstSeenMs }), null, String(firstSeenMs));
  }
  assert.equal(fbcForSend({ fbclid: CLICK }), null);
  // A time too short or too long to be a real one does not make a real value either.
  assert.equal(fbcForSend({ fbclid: CLICK, firstSeenMs: 12345 }), null);
  assert.equal(fbcForSend({ fbclid: CLICK, firstSeenMs: 1e21 }), null);
});

test("no click id → nothing", () => {
  for (const fbclid of [undefined, null, "", "   "]) {
    assert.equal(fbcForSend({ fbclid, firstSeenMs: CLICK_SEEN }), null);
  }
  assert.equal(fbcForSend({}), null);
});

test("a click id with a character outside the allowed set, or too long → nothing, never a shortened value", () => {
  for (const bad of ["TEST click", "TEST.click", "TEST%2Dclick", "TEST+click", "TEST/click", "TESTclick=", "TESTclické", "<TESTclick>"]) {
    assert.equal(fbcForSend({ fbclid: bad, firstSeenMs: CLICK_SEEN }), null, bad);
  }
  const prefix = `fb.1.${CLICK_SEEN}.`;
  const fits = "T".repeat(256 - prefix.length);
  const tooLong = fits + "T";
  assert.equal(fbcForSend({ fbclid: fits, firstSeenMs: CLICK_SEEN }), prefix + fits, "exactly at the limit: whole");
  assert.equal(fbcForSend({ fbclid: tooLong, firstSeenMs: CLICK_SEEN }), null, "one over: nothing");
  assert.equal(fbcForSend({ fbclid: "T".repeat(600), firstSeenMs: CLICK_SEEN }), null);
  assert.equal(fbcForSend({ fbclid: "T".repeat(MAX_CLICK_ID_LENGTH + 1), firstSeenMs: CLICK_SEEN }), null);
});

test("the click id goes in byte for byte: no case change, no decoding, no cutting", () => {
  const id = "aBcDeF_gHiJ-kLmN0123";
  const out = fbcForSend({ fbclid: id, firstSeenMs: CLICK_SEEN })!;
  assert.equal(fbcClickId(out), id);
  assert.equal(out.slice(out.lastIndexOf(".") + 1), id);
  // Spaces AROUND it are not part of it (a sheet cell can carry them).
  assert.equal(fbcForSend({ fbclid: `  ${id}\n`, firstSeenMs: CLICK_SEEN }), out);
  // A percent-escape is not decoded into the character it stands for.
  assert.equal(fbcForSend({ fbclid: "aBc%5FdEf", firstSeenMs: CLICK_SEEN }), null);
});

test("Date.now stubbed to throw: every helper still passes (the clock is never read)", (t) => {
  t.mock.method(Date, "now", () => {
    throw new Error("lib/fbc must never read the clock");
  });
  assert.equal(fbcForSend({ storedFbc: STORED }), STORED);
  assert.equal(fbcForSend({ fbclid: CLICK, firstSeenMs: CLICK_SEEN }), STORED);
  assert.equal(fbcForSend({ fbclid: CLICK }), null);
  assert.equal(fbcFirstSeen({ fbclid: CLICK, firstSeenMs: CLICK_SEEN }), STORED);
  assert.equal(fbcFirstSeen({ cookieFbc: STORED, firstSeenMs: REQUEST_AT }), STORED);
  assert.deepEqual(fbcCookieStep({ existing: STORED, fbclid: CLICK, nowMs: REQUEST_AT }), { action: "keep" });
  assert.deepEqual(fbcCookieStep({ fbclid: CLICK, nowMs: CLICK_SEEN }), { action: "set", value: STORED });
  assert.equal(wholeClickId(CLICK), CLICK);
  assert.equal(fbcClickId(STORED), CLICK);
  const io = fakeBrowser({ cookie: STORED });
  assert.equal(browserFbc(io.io), STORED);
});

test("lib/fbc.ts has no Date.now() in it, and imports only cleanFbc", () => {
  const src = read("lib/fbc.ts");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /Date\.now|new Date\(|performance\.now/);
  const imports = [...src.matchAll(/^import .*$/gm)].map((m) => m[0]);
  assert.deepEqual(imports, ['import { cleanFbc } from "./booking-hints.ts";']);
  // Which keeps it safe in the browser bundle and the middleware: the one file
  // it imports has no import that exists at run time.
  const hints = read("lib/booking-hints.ts");
  const hintImports = [...hints.matchAll(/^import .*$/gm)].map((m) => m[0]);
  assert.ok(hintImports.every((line) => line.startsWith("import type ")), hintImports.join(" | "));
});

// ── wholeClickId: the raw click id is kept whole or not at all ───────────────

test("the raw click id is kept whole, past the old 500-character cut, or not at all", () => {
  assert.equal(wholeClickId(CLICK), CLICK);
  assert.equal(wholeClickId(`  ${CLICK}  `), CLICK);
  const long = "T".repeat(700);
  assert.equal(wholeClickId(long), long, "not cut at 500");
  assert.equal(wholeClickId("T".repeat(MAX_CLICK_ID_LENGTH)).length, MAX_CLICK_ID_LENGTH);
  assert.equal(wholeClickId("T".repeat(MAX_CLICK_ID_LENGTH + 1)), "", "over the limit: nothing, never a shortened id");
  for (const notText of [undefined, null, 12345, {}, ["x"], true]) assert.equal(wholeClickId(notText), "");
  assert.equal(wholeClickId("   "), "");
});

// ── /api/quiz-lead: one value per request, used four times ───────────────────

test("at the quiz: the cookie on her request first, then her page's value, then built with the request time", () => {
  const cookie = `fb.1.${CLICK_SEEN}.${CLICK}`;
  const page = `fb.1.${CLICK_SEEN + 5}.${CLICK}`;
  assert.equal(fbcFirstSeen({ cookieFbc: cookie, pageFbc: page, fbclid: CLICK, firstSeenMs: REQUEST_AT }), cookie);
  assert.equal(fbcFirstSeen({ cookieFbc: "", pageFbc: page, fbclid: CLICK, firstSeenMs: REQUEST_AT }), page);
  assert.equal(fbcFirstSeen({ cookieFbc: "", pageFbc: "", fbclid: CLICK, firstSeenMs: REQUEST_AT }), `fb.1.${REQUEST_AT}.${CLICK}`);
  // A mangled cookie is skipped, not sent and not repaired.
  assert.equal(fbcFirstSeen({ cookieFbc: "fb.1.x.y", pageFbc: page, firstSeenMs: REQUEST_AT }), page);
  // Nothing to go on: nothing.
  assert.equal(fbcFirstSeen({ cookieFbc: "", pageFbc: "", fbclid: "", firstSeenMs: REQUEST_AT }), null);
  assert.equal(fbcFirstSeen({ firstSeenMs: REQUEST_AT }), null);
  assert.equal(fbcFirstSeen({ fbclid: "bad id", firstSeenMs: REQUEST_AT }), null);
});

// D1 on node:sqlite, as lib/booking-hints.test.ts does it.
type SqliteDb = {
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);
async function openDb(): Promise<D1Database | null> {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        args = values;
        return stmt;
      },
      async first<T>() {
        return plain(sqlite.prepare(sql).get(...args)) as T | null;
      },
      async all<T>() {
        if (/^\s*(CREATE|DELETE|INSERT|UPDATE)/i.test(sql)) {
          sqlite.prepare(sql).run(...args);
          return { results: [] as T[] };
        }
        return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] };
      },
      async run() {
        return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
      },
    };
    return stmt;
  };
  return {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      const out: { results: T[] }[] = [];
      for (const s of statements) out.push(await s.all<T>());
      return out;
    },
  };
}

const LEAD = "dq_1765000600000_test01";
const HEADER = ["Timestamp", "Lead ID", "Name", "Phone", "FBclid", "FBC", "FBP"];

for (const [label, input] of [
  ["her cookie", { cookieFbc: STORED, pageFbc: "", fbclid: CLICK }],
  ["her page's value", { cookieFbc: "", pageFbc: STORED, fbclid: CLICK }],
  ["built from the click id at the request time", { cookieFbc: "", pageFbc: "", fbclid: CLICK }],
] as const) {
  test(`quiz-lead: the fbc in the hint, QuizComplete, Lead and the sheet cell are the same string (${label})`, async (t) => {
    const db = await openDb();
    if (!db) return t.skip("node:sqlite is not available in this Node");
    // What the route does, once, at the top of POST.
    const fbc = fbcFirstSeen({ ...input, firstSeenMs: REQUEST_AT }) ?? "";
    assert.ok(fbc, "there is a value");

    // The four places the route hands that one value to, each the real function.
    const cell = clickIdCells(HEADER, { fbc: [fbc], fbp: [] });
    assert.equal(await saveBookingHint(db, { leadId: LEAD, ua: "TestAgent/1.0", fbc, at: REQUEST_AT }), true);
    const hint = await readBookingHint(db, LEAD, REQUEST_AT + 1000);
    const quizComplete = buildUserData({ phone: "9999900001", firstName: "Test", fbc, country: "in" });
    const lead = buildUserData({ phone: "9999900001", firstName: "Test", fbc, country: "in" });

    assert.deepEqual(cell, [{ index: HEADER.indexOf("FBC"), value: fbc }], "the sheet cell");
    assert.equal(hint?.fbc, fbc, "the booking hint");
    assert.equal(quizComplete.fbc, fbc, "QuizComplete");
    assert.equal(lead.fbc, fbc, "Lead");
    assert.equal(fbcClickId(fbc), CLICK, "and it is her click id, unchanged");
    assert.ok(!fbc.includes(String(LATER)));
  });
}

test("quiz-lead: no click id anywhere → no fbc in any of the four, and nothing else is held back", async (t) => {
  const db = await openDb();
  if (!db) return t.skip("node:sqlite is not available in this Node");
  const fbc = fbcFirstSeen({ cookieFbc: "", pageFbc: "", fbclid: "", firstSeenMs: REQUEST_AT }) ?? "";
  assert.equal(fbc, "");
  assert.deepEqual(clickIdCells(HEADER, { fbc: [fbc], fbp: [] }), [], "no cell");
  // The hint is still saved for its other signals; it just has no fbc.
  assert.equal(await saveBookingHint(db, { leadId: LEAD, ua: "TestAgent/1.0", fbc, at: REQUEST_AT }), true);
  assert.equal((await readBookingHint(db, LEAD, REQUEST_AT))?.fbc, null);
  const ud = buildUserData({ phone: "9999900001", firstName: "Test", fbc, country: "in" });
  assert.equal("fbc" in ud, false, "the event's user data has no fbc key");
  assert.deepEqual(Object.keys(ud).sort(), ["country", "fn", "ph"], "and everything else is there");
});

test("quiz-lead: a second post for the same lead cannot swap the stored FBC for a later one", () => {
  const first = fbcFirstSeen({ cookieFbc: STORED, firstSeenMs: REQUEST_AT })!;
  const later = fbcFirstSeen({ cookieFbc: `fb.1.${LATER}.${OTHER_CLICK}`, firstSeenMs: LATER })!;
  const at = HEADER.indexOf("FBC");
  const existing: string[] = [];
  existing[at] = first;
  const cells = clickIdCells(HEADER, { fbc: [later], fbp: [] });
  const merged: string[] = [];
  merged[at] = cells[0].value;
  keepFirstClickIds(merged, existing, cells);
  assert.equal(merged[at], first, "first write only (lib/click-ids), as before");
});

const QUIZ = read("app/api/quiz-lead/route.ts");
// Since SEC-06 the route's sheet block is lib/quiz-lead-row.ts (writeQuizLeadRow),
// shared with the timed run that writes a kept lead (lib/lead-outbox-run.ts).
const QUIZ_ROW = read("lib/quiz-lead-row.ts");
const OUTBOX_RUN = read("lib/lead-outbox-run.ts");

test("/api/quiz-lead decides the fbc once, at the top of POST, and hands that one value to all four", () => {
  assert.match(QUIZ, /import \{ fbcFirstSeen, wholeClickId \} from "@\/lib\/fbc";/);
  assert.equal(QUIZ.split("fbcFirstSeen(").length - 1, 1, "decided in exactly one place");
  assert.equal(QUIZ.match(/\bconst fbc\b/g)?.length, 1, "and never decided again further down");
  const decide = QUIZ.indexOf("const fbc =");
  assert.ok(
    QUIZ.includes(
      [
        "  const clickId = wholeClickId(payload.attribution?.fbclid);",
        "  const fbc =",
        '    fbcFirstSeen({ cookieFbc, pageFbc: payload.attribution?.fbc, fbclid: clickId, firstSeenMs: submittedAt }) ?? "";',
      ].join("\n"),
    ),
    "the cookie, the page's value, then the click id with the time of this request",
  );
  // submittedAt is the time this request arrived, read once at the top.
  const stamped = QUIZ.indexOf("const submittedAt = Date.now();");
  assert.ok(stamped > 0 && stamped < decide);
  // Before the sheet is touched and before any after() block.
  assert.ok(decide < QUIZ.indexOf("await getSheetsClient()"));
  assert.ok(decide < QUIZ.indexOf("after(async () => {"));

  // 1. the "FBC" cell. The route picks the pair from that one fbc, hands the
  // pair to the row writer and stores the same pair for a late write; the
  // writer makes the cell from what it is handed. (That the cell of a late
  // write equals the fbc her Lead carried is run in lib/lead-outbox.test.ts.)
  assert.match(QUIZ, /const clickIds = pickClickIds\(\{\n\s+fbc: \[fbc\],/);
  assert.ok(QUIZ.indexOf("const clickIds = pickClickIds({") > decide, "picked from the value just decided");
  assert.match(QUIZ, /stored: \{ v: 1, at: rowAt\.toISOString\(\), unverified, payload: leadRowPayload\(payload\), clickIds \},/);
  assert.match(QUIZ, /return writeQuizLeadRow\(\{ sheets, sheetId, sheetName: SHEET_NAME, payload, unverified, at: rowAt\.toISOString\(\), clickIds \}\);/);
  assert.match(QUIZ_ROW, /const clickCells = clickIdCells\(hdr, \{\n\s+fbc: \[opts\.clickIds\?\.fbc\],/);
  assert.match(OUTBOX_RUN, /clickIds: stored\.clickIds,/);
  // 2. the booking hint
  assert.match(QUIZ, /saveBookingHint\(await getLedgerDb\(\), \{ leadId, ip: clientIp, ua: userAgent, fbc, fbp: hintFbp, at: Date\.now\(\) \}\)/);
  // 3 and 4. QuizComplete and Lead
  for (const name of ["QuizComplete", "Lead"]) {
    const send = QUIZ.indexOf(`sendCAPIEvent("${name}"`);
    assert.ok(send > decide, `${name} is sent after the value is decided`);
    const block = QUIZ.slice(send, QUIZ.indexOf("});", send));
    assert.match(block, /userData: buildUserData\(\{[^}]*, fbc, fbp: at\.fbp \|\| undefined,/, `${name} carries the one fbc`);
  }
});

test("/api/quiz-lead builds no fbc of its own, and keeps the raw click id whole", () => {
  assert.doesNotMatch(QUIZ, /fb\.1\./, "no fbc is written out by hand in the route");
  assert.doesNotMatch(QUIZ, /at\.fbc|hintAt\.fbc|hintFbc/);
  for (const line of QUIZ.split("\n")) {
    assert.ok(!(line.includes("Date.now()") && /fbc|fbclid/i.test(line) && !line.includes("saveBookingHint(")), line.trim());
  }
  // The "FBclid" cell: whole or nothing (wholeClickId), not str()'s 500-character cut.
  // The cell is set in the row writer, from the same call on the same field.
  assert.match(QUIZ_ROW, /const clickId = wholeClickId\(payload\.attribution\?\.fbclid\);/);
  assert.match(QUIZ_ROW, /set\("FBclid", clickId\);/);
  // The row writer, and the timed run that calls it later, build no fbc and stamp none.
  for (const src of [QUIZ_ROW, OUTBOX_RUN]) {
    assert.doesNotMatch(src, /fb\.1\./, "no fbc is written out by hand");
    assert.doesNotMatch(src, /fbcFirstSeen|fbcForSend/);
    for (const line of src.split("\n")) {
      assert.ok(!(line.includes("Date.now()") && /fbc|fbclid/i.test(line)), line.trim());
    }
  }
  for (const src of [QUIZ, QUIZ_ROW]) assert.doesNotMatch(src, /str\(payload\.attribution\?\.fbclid\)/);
  // The event ids are what they were.
  assert.match(QUIZ, /eventId: `quiz_\$\{leadId\}`,/);
  assert.match(QUIZ, /eventId: leadEventId,/);
  assert.equal(QUIZ.split("sendCAPIEvent(").length - 1, 2, "QuizComplete and Lead, no third event");
});

// ── Middleware: one click id, one cookie, stamped once ───────────────────────

test("middleware: same click id twice → cookie unchanged", () => {
  const first = fbcCookieStep({ existing: undefined, fbclid: CLICK, nowMs: CLICK_SEEN });
  assert.deepEqual(first, { action: "set", value: STORED });
  // She reloads, or taps the same ad again, ten minutes and then days later.
  assert.deepEqual(fbcCookieStep({ existing: STORED, fbclid: CLICK, nowMs: REQUEST_AT }), { action: "keep" });
  assert.deepEqual(fbcCookieStep({ existing: STORED, fbclid: CLICK, nowMs: LATER }), { action: "keep" });
});

test("middleware: new click id → cookie replaced, stamped the first time that click is seen", () => {
  const step = fbcCookieStep({ existing: STORED, fbclid: OTHER_CLICK, nowMs: LATER });
  assert.deepEqual(step, { action: "set", value: `fb.1.${LATER}.${OTHER_CLICK}` });
  // Click ids differ by case alone: they are different click ids.
  const cased = fbcCookieStep({ existing: STORED, fbclid: CLICK.toLowerCase(), nowMs: LATER });
  assert.deepEqual(cased, { action: "set", value: `fb.1.${LATER}.${CLICK.toLowerCase()}` });
});

test("middleware: a request with no click id never touches the cookie", () => {
  for (const fbclid of [undefined, null, "", "  "]) {
    assert.deepEqual(fbcCookieStep({ existing: STORED, fbclid, nowMs: LATER }), { action: "keep" });
    assert.deepEqual(fbcCookieStep({ fbclid, nowMs: LATER }), { action: "keep" });
  }
});

test("middleware: a click id that cannot be made into a real value writes nothing, and an earlier click's cookie is removed", () => {
  for (const bad of ["bad click id", "T".repeat(400)]) {
    assert.deepEqual(fbcCookieStep({ existing: STORED, fbclid: bad, nowMs: LATER }), { action: "clear" }, "the old cookie belongs to another click");
    assert.deepEqual(fbcCookieStep({ existing: "", fbclid: bad, nowMs: LATER }), { action: "keep" }, "nothing to clear");
  }
  // A cookie that is not a real value is not kept in place of a good new one.
  assert.deepEqual(fbcCookieStep({ existing: "fb.1.x.y", fbclid: CLICK, nowMs: CLICK_SEEN }), { action: "set", value: STORED });
});

test("middleware: across a whole visit the cookie changes only when the click id does", () => {
  let cookie = "";
  const visit = (fbclid: string | null, nowMs: number) => {
    const step = fbcCookieStep({ existing: cookie, fbclid, nowMs });
    if (step.action === "set") cookie = step.value;
    else if (step.action === "clear") cookie = "";
    return cookie;
  };
  const a1 = visit(CLICK, CLICK_SEEN);
  const a2 = visit(null, CLICK_SEEN + 1000); // next page, no click id on the address
  const a3 = visit(CLICK, CLICK_SEEN + 2000); // back to the landing address
  assert.equal(a1, STORED);
  assert.equal(a2, a1);
  assert.equal(a3, a1, "one click, one string");
  const b1 = visit(OTHER_CLICK, LATER);
  assert.notEqual(b1, a1);
  assert.equal(visit(OTHER_CLICK, LATER + 5000), b1);
});

test("middleware.ts asks lib/fbc what to do with _fbc and builds none itself", () => {
  const MW = read("middleware.ts");
  assert.match(MW, /import \{ fbcCookieStep \} from '@\/lib\/fbc'/);
  assert.match(MW, /const step = fbcCookieStep\(\{ existing: req\.cookies\.get\('_fbc'\)\?\.value, fbclid, nowMs: Date\.now\(\) \}\)/);
  assert.match(MW, /if \(step\.action === 'set'\) res\.cookies\.set\('_fbc', step\.value, COOKIE_OPTS_LONG\)/);
  assert.match(MW, /else if \(step\.action === 'clear'\) res\.cookies\.delete\('_fbc'\)/);
  assert.equal(MW.split("res.cookies.set('_fbc'").length - 1, 1, "the cookie is written in exactly one place");
  assert.doesNotMatch(MW, /'_fbc', `fb\./, "never a value put together in the middleware");
  // What it did before, it still does: the raw click id cookie, and the host fence above it all.
  assert.match(MW, /res\.cookies\.set\('_fbclid_raw', fbclid, COOKIE_OPTS_LONG\)/);
  const fence = MW.indexOf("if (!isTrackingHost(");
  assert.ok(fence > 0 && fence < MW.indexOf("fbcCookieStep({"), "off the production host no cookie is set at all");
});

// ── The browser: the cookie first, else built once ───────────────────────────

function fakeBrowser(init: { cookie?: string; search?: string; cached?: string; now?: number; storageRefuses?: boolean }) {
  const state = { cookie: init.cookie ?? "", search: init.search ?? "", cached: init.cached ?? "", now: init.now ?? CLICK_SEEN };
  const calls = { now: 0, write: 0, readCache: 0 };
  const io: BrowserFbcIo = {
    cookie: () => state.cookie,
    urlFbclid: () => new URLSearchParams(state.search).get("fbclid"),
    readCache: () => {
      calls.readCache++;
      if (init.storageRefuses) throw new Error("storage refused");
      return state.cached || null;
    },
    writeCache: (v) => {
      if (init.storageRefuses) throw new Error("storage refused");
      calls.write++;
      state.cached = v;
    },
    nowMs: () => {
      calls.now++;
      return state.now;
    },
  };
  return { io, state, calls };
}

test("browser: the _fbc cookie is returned first, and nothing is built or cached", () => {
  const b = fakeBrowser({ cookie: STORED, search: `?fbclid=${CLICK}`, cached: `fb.1.${LATER}.${CLICK}`, now: LATER });
  assert.equal(browserFbc(b.io), STORED);
  assert.deepEqual(b.calls, { now: 0, write: 0, readCache: 0 }, "the clock and the cache are not touched");
  // Even in a browser whose storage refuses every call.
  assert.equal(browserFbc(fakeBrowser({ cookie: STORED, storageRefuses: true }).io), STORED);
});

test("browser: no cookie → built ONCE from the address, cached whole, and the same string on every later call", () => {
  const b = fakeBrowser({ search: `?utm_source=test&fbclid=${CLICK}`, now: CLICK_SEEN });
  const first = browserFbc(b.io);
  assert.equal(first, STORED);
  assert.equal(b.state.cached, STORED, "cached whole, with its time");
  // Later calls on the same page: the clock has moved on, the value has not.
  b.state.now = CLICK_SEEN + 90_000;
  assert.equal(browserFbc(b.io), first);
  b.state.now = LATER;
  assert.equal(browserFbc(b.io), first);
  assert.equal(b.calls.now, 1, "the clock was read once, when the click was first seen");
  assert.equal(b.calls.write, 1);
  // The next page has no click id on its address: the cached value is used.
  b.state.search = "";
  assert.equal(browserFbc(b.io), first);
});

test("browser: a new click id on the address gets a new value; one that does not fit gets none built", () => {
  const b = fakeBrowser({ search: `?fbclid=${CLICK}`, now: CLICK_SEEN });
  const first = browserFbc(b.io);
  b.state.search = `?fbclid=${OTHER_CLICK}`;
  b.state.now = LATER;
  const second = browserFbc(b.io);
  assert.equal(second, `fb.1.${LATER}.${OTHER_CLICK}`);
  assert.notEqual(second, first);
  assert.equal(b.state.cached, second);

  const none = fakeBrowser({ search: "?fbclid=bad%20click%20id", now: CLICK_SEEN });
  assert.equal(browserFbc(none.io), "");
  assert.equal(none.calls.write, 0, "nothing is cached for it");
  assert.equal(browserFbc(fakeBrowser({}).io), "", "no cookie, no click id, no cache: nothing");
  assert.equal(browserFbc(fakeBrowser({ cached: "not-a-cookie-value" }).io), "", "a mangled cache entry is never returned");
});

test("app/lib/analytics getFbc is browserFbc and nothing else", () => {
  const A = read("app/lib/analytics.ts");
  assert.match(A, /import \{ browserFbc \} from "\.\.\/\.\.\/lib\/fbc\.ts";/);
  const fn = A.slice(A.indexOf("export function getFbc(): string {"), A.indexOf("// fbp = Facebook Browser Pixel ID"));
  assert.match(fn, /return browserFbc\(\{/);
  assert.doesNotMatch(fn, /fb\.1\./, "no value is put together in the page");
  assert.match(fn, /nowMs: \(\) => Date\.now\(\),/, "the browser's clock is handed over, to be read only when a click is first seen");
  assert.equal(fn.split("Date.now()").length - 1, 1);
});

// ── One function produces every fbc ──────────────────────────────────────────

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(ROOT, rel)).isDirectory()) sourceFiles(rel, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(rel);
  }
  return out;
}

test("no live file builds an fbc by hand: only lib/fbc.ts writes the format out", () => {
  const files = [...sourceFiles("app"), ...sourceFiles("lib"), "middleware.ts", "custom-worker.js"];
  assert.ok(files.length > 100, "the walk found the source tree");
  const builders: string[] = [];
  for (const f of files) {
    read(f).split("\n").forEach((line, i) => {
      // A template that starts an fbc/fbp-shaped value: `fb.1.${…
      if (/`fb\.\d\.\$\{/.test(line)) builders.push(`${f}:${i + 1}`);
    });
  }
  const fbcBuilder = builders.filter((b) => b.startsWith("lib/fbc.ts:"));
  assert.equal(fbcBuilder.length, 1, "lib/fbc.ts builds it in one line");
  // The only other such template is the middleware seeding _fbp, the BROWSER
  // id, which is not a click id and is untouched by this change.
  const others = builders.filter((b) => !b.startsWith("lib/fbc.ts:"));
  assert.equal(others.length, 1, others.join(", "));
  assert.ok(others[0].startsWith("middleware.ts:"));
  assert.match(read("middleware.ts"), /res\.cookies\.set\('_fbp', `fb\.1\.\$\{Date\.now\(\)\}\.\$\{rand\}`, COOKIE_OPTS_LONG\)/);
});

test("the guide's check: no line of the sale sender or the quiz route has both Date.now() and fb.1", () => {
  for (const f of ["lib/meta-conversion.ts", "app/api/quiz-lead/route.ts", "lib/quiz-lead-row.ts", "lib/lead-outbox-run.ts", "lib/lead-outbox.ts"]) {
    const hits = read(f).split("\n").filter((line) => line.includes("Date.now()") && line.includes("fb.1"));
    assert.deepEqual(hits, [], f);
  }
  const CONVERSION = read("lib/meta-conversion.ts");
  assert.match(CONVERSION, /return fbcForSend\(\{ storedFbc: stored, fbclid: stored, firstSeenMs: clickTimeMs \}\) \?\? ''/);
  const derive = CONVERSION.slice(CONVERSION.indexOf("export function deriveFbc("), CONVERSION.indexOf("export function splitName("));
  assert.doesNotMatch(derive, /Date\.now/);
});

test("the later senders only ever use a stored value: CallHeld, the sale and the booking webhook build nothing", () => {
  const CALL = read("lib/call-held.ts");
  assert.match(CALL, /const fbc = cleanFbc\(raw\?\.fbc\)/, "CallHeld: the stored cell, checked, or nothing");
  assert.doesNotMatch(CALL, /fbclid/i, "CallHeld never sees a bare click id");
  const CONVERSION = read("lib/meta-conversion.ts");
  assert.match(CONVERSION, /const fbc = cleanFbc\(input\.fbc\) \?\? deriveFbc\(input\.fbclid \?\? '', input\.leadCreatedAtMs \?\? 0\)/, "the sale: the stored FBC first");
  const CAL = read("lib/fee-schedule.ts");
  assert.doesNotMatch(CAL + read("app/api/cal-webhook/route.ts"), /fbclid/i, "the booking webhook never sees a bare click id");
  assert.match(CAL, /\['hint', hint\?\.fbc\]/, "it reads what her browser held, or the hint saved at the quiz");
  // And every value cleanFbc lets through is one fbcForSend returns unchanged.
  assert.equal(cleanFbc(STORED), fbcForSend({ storedFbc: STORED }));
});
