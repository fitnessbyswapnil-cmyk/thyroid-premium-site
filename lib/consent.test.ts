/**
 * lib/consent.ts and the recording question on the booking card (CALL-02).
 *
 * The row builder and the insert run for real, the insert on the real SQL
 * against node:sqlite. What the card saves at the pay tap is cut out and run;
 * the rest of the card, the route and the booked page are read as source text. Fake identities only. Run: `npm test`
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";
import {
  CONSENTS_DDL,
  CONSENT_KINDS,
  CONSENT_WORDING,
  consentRow,
  recordConsent,
} from "./consent.ts";
import { QUIZ_GATE_PRIVACY_LINK, quizGateLabelParts, recordingOkLabel } from "./consent-wording.ts";
import { hashKey } from "./journey-store.ts";
import { calMetadataConfig } from "./cal-metadata.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
/** Source with comments removed, so a test reads what runs and not what is explained. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const LEAD = "dq_1765250000000_ab12cd";
const PHONE = "9000000000";
const NOW = Date.parse("2026-12-10T09:02:05Z"); // 14:32:05 IST

const base = { leadId: LEAD, kind: "call_recording", granted: true, phone: `+91 ${PHONE}`, now: NOW };

// ── The words ───────────────────────────────────────────────────────────────

test("the recording question is the approved sentence, and its version travels with it", () => {
  assert.deepEqual(CONSENT_KINDS, ["call_recording", "quiz_gate", "report_reading"]);
  // Changing the sentence means changing the version in the same commit: old
  // rows must keep naming the words she actually saw.
  assert.deepEqual(CONSENT_WORDING.call_recording, {
    version: "rec-2026-12-a",
    text: "I record these calls for my own notes. It stays private, and I delete it if you don't join. Is that okay?",
  });
});

test("the wording file imports nothing, so the booking card does not pull database code into the browser", () => {
  const wording = read("lib/consent-wording.ts");
  assert.doesNotMatch(code(wording), /^\s*import\s/m);
  const card = read("app/schedule/ScheduleClient.tsx");
  assert.match(card, /import \{ CONSENT_WORDING \} from "@\/lib\/consent-wording";/);
  assert.doesNotMatch(card, /from "@\/lib\/consent"/);
});

// ── The row, both ways ──────────────────────────────────────────────────────

test("yes: a ticked box gives a row with granted 1, the wording version and a hashed phone", async () => {
  const row = await consentRow({ ...base, pageUrl: `https://example.com/decode/quiz?leadId=${LEAD}&name=Test`, source: "booking_card" });
  assert.ok(row);
  assert.equal(row.lead_id, LEAD);
  assert.equal(row.kind, "call_recording");
  assert.equal(row.granted, 1);
  assert.equal(row.wording_version, CONSENT_WORDING.call_recording.version);
  assert.match(row.phone_key ?? "", /^[0-9a-f]{64}$/);
  assert.equal(row.phone_key, await hashKey(`p:${PHONE}`), "the same key as the rest of the ledger");
  assert.equal(row.at, "2026-12-10T14:32:05+05:30");
  assert.equal(row.page_url, "https://example.com/decode/quiz", "the query string is dropped");
  assert.equal(row.source, "booking_card");
  // No field holds her number in any form.
  for (const v of Object.values(row)) assert.ok(!String(v ?? "").includes(PHONE), `raw phone in ${String(v)}`);
  assert.deepEqual(
    Object.keys(row).sort(),
    ["at", "granted", "kind", "lead_id", "page_url", "phone_key", "source", "wording_version"],
  );
});

test("no: an empty box still gives a row, with granted 0", async () => {
  const row = await consentRow({ ...base, granted: false });
  assert.ok(row, "a no is a stored fact, not a missing row");
  assert.equal(row.granted, 0);
  assert.equal(row.wording_version, CONSENT_WORDING.call_recording.version);
});

test("the phone is optional, and every format of one number gives one key", async () => {
  const none = await consentRow({ ...base, phone: undefined });
  assert.ok(none);
  assert.equal(none.phone_key, null);
  assert.equal((await consentRow({ ...base, phone: "12345" }))?.phone_key, null, "too short to be a number");
  const want = await hashKey(`p:${PHONE}`);
  for (const phone of [PHONE, `91${PHONE}`, `+91-90000-00000`, Number(PHONE)]) {
    assert.equal((await consentRow({ ...base, phone }))?.phone_key, want, String(phone));
  }
});

test("nothing is stored for a bad lead id, an unknown kind, or an answer that is not a boolean", async () => {
  for (const leadId of ["", "abc", "dq 1765250000000 ab12cd", "x".repeat(65), "<script>", null, undefined, 12345678, {}]) {
    assert.equal(await consentRow({ ...base, leadId }), null, `lead id ${JSON.stringify(leadId)}`);
  }
  // A lead id is a random id. Something that could be a phone number is
  // refused, so the table can never hold one.
  for (const leadId of [PHONE, `91${PHONE}`, `lead_${PHONE}`]) {
    assert.equal(await consentRow({ ...base, leadId }), null, `lead id ${leadId}`);
  }
  for (const kind of ["", "marketing", "CALL_RECORDING", "call_recording ", null, undefined, 1]) {
    assert.equal(await consentRow({ ...base, kind }), null, `kind ${JSON.stringify(kind)}`);
  }
  for (const granted of ["true", "false", 1, 0, null, undefined, "yes"]) {
    assert.equal(await consentRow({ ...base, granted }), null, `granted ${JSON.stringify(granted)}`);
  }
  assert.equal(await consentRow({ ...base, now: Number.NaN }), null);
});

// ── The quiz gate's box (QZ-04) ─────────────────────────────────────────────
// Until the gate had its box this test pinned `quiz_gate: null` ("a kind whose
// question is not asked yet stores nothing"). The box exists now, so the pin
// is the sentence itself, its version, and the row it gives.

test("the quiz gate's sentence is the approved one, and its version travels with it", () => {
  assert.deepEqual(CONSENT_WORDING.quiz_gate, {
    version: "gate-2026-12-a",
    text: "I am 18 or older. I agree that Swapnil can use my answers and reports to prepare my consultation and message me on WhatsApp. Privacy policy.",
  });
  // The link is found in the sentence by its own words, never by a position.
  assert.deepEqual(QUIZ_GATE_PRIVACY_LINK, { label: "Privacy policy", href: "/privacy" });
  const parts = quizGateLabelParts();
  assert.equal(parts.link, "Privacy policy");
  assert.equal(parts.before + parts.link + parts.after, CONSENT_WORDING.quiz_gate.text, "nothing added, nothing lost");
  assert.equal(parts.after, ".");
  assert.ok(parts.before.startsWith("I am 18 or older."), "the age sentence comes first, so she ticks once");
  // No kind is left without words, so no answer can be dropped for that reason.
  for (const kind of CONSENT_KINDS) assert.ok(CONSENT_WORDING[kind], kind);
});

test("quiz gate: a tick gives a row with the version, the time and a phone key, and no raw phone", async () => {
  const row = await consentRow({
    leadId: LEAD,
    kind: "quiz_gate",
    granted: true,
    wordingVersion: CONSENT_WORDING.quiz_gate.version,
    phone: PHONE,
    now: NOW,
    pageUrl: `https://example.com/decode/quiz?stuck=More+than+3+years`,
    source: "decode_quiz",
  });
  assert.ok(row);
  assert.deepEqual(row, {
    lead_id: LEAD,
    phone_key: await hashKey(`p:${PHONE}`),
    kind: "quiz_gate",
    wording_version: "gate-2026-12-a",
    granted: 1,
    at: "2026-12-10T14:32:05+05:30",
    page_url: "https://example.com/decode/quiz",
    source: "decode_quiz",
  });
  assert.match(row.phone_key ?? "", /^[0-9a-f]{64}$/);
  for (const v of Object.values(row)) assert.ok(!String(v ?? "").includes(PHONE), `raw phone in ${String(v)}`);
  // Her first answer rode in the page address once; the record keeps the path only.
  assert.ok(!JSON.stringify(row).includes("stuck"), "no quiz answer in the record");
});

test("quiz gate: a page that showed other words stores nothing, and a caller that names no version still can", async () => {
  const gate = { leadId: LEAD, kind: "quiz_gate", granted: true, phone: PHONE, now: NOW };
  // A tab left open from before a wording change posts the version it showed.
  for (const wordingVersion of ["gate-2026-11-z", "rec-2026-12-a", "", null, 1, true]) {
    assert.equal(await consentRow({ ...gate, wordingVersion }), null, `version ${JSON.stringify(wordingVersion)}`);
  }
  assert.ok(await consentRow({ ...gate, wordingVersion: "gate-2026-12-a" }), "the version in force is stored");
  // The booking card names no version; its rows are unchanged by this check.
  assert.equal((await consentRow(base))?.wording_version, "rec-2026-12-a");
  assert.equal(await consentRow({ ...base, wordingVersion: "gate-2026-12-a" }), null, "one kind's version never vouches for another");
});

// ── The insert, on real SQL ─────────────────────────────────────────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb(opts: { migrate?: boolean } = {}) {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  if (opts.migrate !== false) sqlite.exec(read("migrations/0016_consents.sql"));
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
        return { results: sqlite.prepare(sql).all(...args).map(plain) as T[] };
      },
      async run() {
        return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
      },
    } as D1PreparedStatement;
    return stmt;
  };
  const db = {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      return Promise.all(statements.map((s) => s.all<T>()));
    },
  } as unknown as D1Database;
  return { db, sqlite };
}

const rowsOf = (sqlite: SqliteDb) => sqlite.prepare("SELECT * FROM consents ORDER BY id").all().map(plain);

test("the lazy DDL and migrations/0016 describe the same table", () => {
  const norm = (sql: string) =>
    sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").replace(/\s*;\s*/g, ";").replace(/;$/, "").trim();
  assert.equal(norm(CONSENTS_DDL.join(";")), norm(read("migrations/0016_consents.sql")));
  assert.match(read("migrations/0016_consents.sql"), /Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote/);
  // Consent records are kept: nothing in the file removes a table or a row.
  assert.doesNotMatch(read("migrations/0016_consents.sql").replace(/--[^\n]*/g, ""), /\b(DROP|DELETE)\b/i);
});

test("yes and no are both stored, each as its own row, with no raw phone anywhere", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite not available");
  const { db, sqlite } = opened;
  assert.equal(await recordConsent(db, await consentRow({ ...base, granted: false, source: "booking_card" })), true);
  assert.equal(await recordConsent(db, await consentRow({ ...base, granted: true, source: "booking_card" })), true);
  const rows = rowsOf(sqlite);
  assert.equal(rows.length, 2, "an answer is never merged into an earlier one");
  assert.deepEqual(rows.map((r) => r?.granted), [0, 1]);
  for (const r of rows) {
    assert.equal(r?.lead_id, LEAD);
    assert.equal(r?.kind, "call_recording");
    assert.equal(r?.wording_version, "rec-2026-12-a");
    assert.equal(r?.at, "2026-12-10T14:32:05+05:30");
    assert.equal(r?.source, "booking_card");
    assert.ok(!JSON.stringify(r).includes(PHONE));
  }
});

test("quiz gate: the tick is stored beside the recording answer, as its own kind", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite not available");
  const { db, sqlite } = opened;
  const gate = await consentRow({
    leadId: LEAD, kind: "quiz_gate", granted: true, wordingVersion: "gate-2026-12-a", phone: PHONE, now: NOW, source: "decode_quiz",
  });
  assert.equal(await recordConsent(db, gate), true);
  assert.equal(await recordConsent(db, await consentRow({ ...base, source: "booking_card" })), true);
  const rows = rowsOf(sqlite);
  assert.deepEqual(rows.map((r) => [r?.kind, r?.wording_version, r?.granted]), [
    ["quiz_gate", "gate-2026-12-a", 1],
    ["call_recording", "rec-2026-12-a", 1],
  ]);
  const stored = rows.find((r) => r?.kind === "quiz_gate");
  assert.equal(stored?.phone_key, await hashKey(`p:${PHONE}`));
  assert.equal(stored?.at, "2026-12-10T14:32:05+05:30");
  for (const r of rows) assert.ok(!JSON.stringify(r).includes(PHONE));
});

test("the table is created on first use, so the record works before the migration is applied", async (t) => {
  const opened = await openDb({ migrate: false });
  if (!opened) return t.skip("node:sqlite not available");
  const { db, sqlite } = opened;
  assert.equal(await recordConsent(db, await consentRow(base)), true);
  assert.equal(rowsOf(sqlite).length, 1);
  const index = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'consents'").all().map(plain);
  assert.deepEqual(index.map((i) => i?.name), ["idx_consents_lead"]);
});

test("the table refuses a granted value that is not 0 or 1", async (t) => {
  const opened = await openDb();
  if (!opened) return t.skip("node:sqlite not available");
  const row = await consentRow(base);
  assert.ok(row);
  const bad = { ...row, granted: 2 } as unknown as typeof row;
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal(await recordConsent(opened.db, bad), false);
  } finally {
    console.error = quiet;
  }
  assert.equal(rowsOf(opened.sqlite).length, 0);
});

test("recordConsent never throws: no database, no row and a failing database all mean 'not stored'", async () => {
  assert.equal(await recordConsent(null, await consentRow(base)), false);
  const broken = {
    prepare() {
      throw new Error("d1 down");
    },
    async batch() {
      throw new Error("d1 down");
    },
  } as unknown as D1Database;
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal(await recordConsent(broken, await consentRow(base)), false);
  } finally {
    console.error = quiet;
  }
  const opened = await openDb();
  if (opened) {
    assert.equal(await recordConsent(opened.db, null), false);
    assert.equal(rowsOf(opened.sqlite).length, 0);
  }
});

// ── The booking card ────────────────────────────────────────────────────────

const CARD = read("app/schedule/ScheduleClient.tsx");

test("the card shows the question from CONSENT_WORDING, unticked, optional", () => {
  assert.match(CARD, /<span>\{CONSENT_WORDING\.call_recording\.text\}<\/span>/, "the label is the stored wording, not a second copy");
  assert.ok(!CARD.includes(CONSENT_WORDING.call_recording.text), "the sentence is not retyped in the card");
  assert.match(CARD, /const \[recordingOk, setRecordingOk\] = useState\(false\);/, "starts unticked");
  const at = CARD.indexOf('id="sch-recording-ok"');
  assert.ok(at > 0, "the checkbox is in the card");
  const input = CARD.slice(CARD.lastIndexOf("<input", at), CARD.indexOf("/>", at));
  assert.match(input, /type="checkbox"/);
  assert.match(input, /checked=\{recordingOk\}/);
  assert.doesNotMatch(input, /\brequired\b/, "never required");
  assert.doesNotMatch(CARD, /defaultChecked/, "never pre-ticked");
  // Above the button, inside the card.
  assert.ok(at < CARD.indexOf("<PayStep"), "the question sits above the pay step");
  // Its own name. The per-button consent lines were removed on purpose and
  // must not come back under this change.
  assert.match(CARD, /className=\{bare \? undefined : "recording-ok"\}/);
  assert.doesNotMatch(CARD, /ConsentNote|consent-note/);
});

test("an unticked box does not stop the booking: what the pay tap saves, run with the box empty and ticked", () => {
  const from = CARD.indexOf("const save = ");
  const to = CARD.indexOf(";\n\n  /** Runs on every tap", from);
  assert.ok(from > 0 && to > from);
  const js = ts.transpile(CARD.slice(from, to), { target: ts.ScriptTarget.ES2022 });
  for (const recordingOk of [false, true]) {
    const posts: { url: string; body: unknown }[] = [];
    const events: string[] = [];
    const kept = new Map<string, string>();
    const env: Record<string, unknown> = {
      name: "Test", phone: PHONE, leadId: LEAD, existingLeadId: LEAD, recordingOk, extraAnswers: {}, NATIVE_BOOKING_KEY: "booking",
      setFormErr() {}, persistUserIdentity() {}, keepBookingLead() {}, handoffStore: () => null,
      getUtmParams: () => ({}), getFbclid: () => "", getVisitorId: () => "",
      pushDL: (e: { event: string }) => void events.push(e.event),
      localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) },
      fetch: async (url: string, init: { body: string }) => void posts.push({ url, body: JSON.parse(init.body) }),
    };
    const save = new Function(...Object.keys(env), `${js}\nreturn save;`)(...Object.values(env)) as () => unknown;
    assert.equal(save(), true, "she goes on to pay");
    assert.deepEqual(posts, [{ url: "/api/consent", body: { leadId: LEAD, kind: "call_recording", granted: recordingOk, phone: PHONE } }]);
    assert.equal(JSON.parse(kept.get("booking")!).recordingOk, recordingOk);
    assert.deepEqual(events, ["schedule_lead_captured", "schedule_free_booking_started"]);
  }
  assert.doesNotMatch(code(CARD), /if \(!recordingOk\)/);
});

test("the recording question is the only field on the card: nothing from the quiz is asked again", () => {
  const live = code(CARD);
  assert.equal([...live.matchAll(/<(?:input|select|textarea)\b/g)].length, 1);
  assert.doesNotMatch(live, /sch-(?:name|email|phone|thyroid)|autoComplete|inputMode/);
});

test("the card posts her answer both ways, before the calendar opens, and does not wait for it", () => {
  const at = CARD.indexOf('fetch("/api/consent", {');
  assert.ok(at > 0);
  const call = CARD.slice(at, CARD.indexOf("}).catch(() => {});", at));
  assert.match(call, /method: "POST"/);
  assert.match(call, /keepalive: true/, "it must survive the navigation");
  assert.match(call, /kind: "call_recording"/);
  assert.match(call, /granted: recordingOk\b/, "true or false, never only on a yes");
  assert.match(call, /leadId\b/);
  assert.doesNotMatch(CARD.slice(CARD.lastIndexOf("\n", at), at), /await|if \(/, "not awaited, not conditional");
  assert.ok(at < CARD.indexOf("window.location.href = `/session-booked"), "sent before the navigation");
  // A tick changed after the first tap is posted again.
  assert.match(CARD, /const now = JSON\.stringify\(\[name, phone, recordingOk, leadId\]\);/);
});

// ── The route ───────────────────────────────────────────────────────────────

const ROUTE = read("app/api/consent/route.ts");

test("the route checks the lead id shape before any database call, and reads no sheet", () => {
  const live = code(ROUTE);
  const check = live.indexOf("await consentRow(");
  assert.ok(check > 0);
  assert.ok(check < live.indexOf("getLedgerDb()"), "validated before the binding is fetched");
  assert.ok(check < live.indexOf("recordConsent("), "validated before the insert");
  assert.ok(live.indexOf("if (!row) return refuse(") > check && live.indexOf("if (!row) return refuse(") < live.indexOf("getLedgerDb()"));
  // consentRow is where the shape check lives.
  const lib = code(read("lib/consent.ts"));
  const fn = lib.slice(lib.indexOf("export async function consentRow"), lib.indexOf("function within"));
  assert.match(fn, /if \(!isLeadIdShape\(input\.leadId\)/);
  assert.ok(fn.indexOf("isLeadIdShape(") < fn.indexOf("hashKey("), "and it is the first thing consentRow does");
  // No Google client, no sheet, no message and no event from here.
  assert.doesNotMatch(ROUTE, /googleapis|getSheetsClient|google-fetch/);
  assert.doesNotMatch(live, /whatsapp|meta-conversion|server-tracking|sendCapi|fetch\(/i);
});

test("the route is POST only and a browser may post the recording answer only", () => {
  const live = code(ROUTE);
  assert.deepEqual([...live.matchAll(/export async function (\w+)/g)].map((m) => m[1]), ["POST"]);
  assert.match(live, /const POSTABLE_KINDS: readonly ConsentKind\[\] = \["call_recording"\];/);
  assert.match(live, /status: 400/);
  assert.match(live, /NextResponse\.json\(\{ ok: true \}\)/);
});

// ── Where he sees it before the call ────────────────────────────────────────

test("her answer rides to the Cal.com booking as recording_ok, and is left out when unknown", () => {
  assert.equal(recordingOkLabel(true), "yes");
  assert.equal(recordingOkLabel(false), "no");
  for (const v of [undefined, null, "", "true", "yes", 1, 0, {}]) assert.equal(recordingOkLabel(v), "", JSON.stringify(v));

  assert.match(CARD, /\n\s+recordingOk,\n\s+startedAt: new Date\(\)\.toISOString\(\),/, "written beside the rest of the stored booking");
  const page = read("app/session-booked/page.tsx");
  assert.match(page, /setRecordingOk\(recordingOkLabel\(\(stored as \{ recordingOk\?: unknown \}\)\.recordingOk\)\);/);
  const at = page.indexOf("...calMetadataConfig({");
  const meta = page.slice(at, page.indexOf("})", at));
  assert.match(meta, /recording_ok: recordingOk,/);

  assert.deepEqual(calMetadataConfig({ recording_ok: recordingOkLabel(true) }), { "metadata[recording_ok]": "yes" });
  assert.deepEqual(calMetadataConfig({ recording_ok: recordingOkLabel(false) }), { "metadata[recording_ok]": "no" });
  assert.deepEqual(calMetadataConfig({ recording_ok: recordingOkLabel(undefined) }), {}, "no answer on this device: no key");
});

test("the booking webhook reads metadata by named key only, so the extra key changes nothing it sends", () => {
  for (const file of ["app/api/cal-webhook/route.ts", "lib/booking-state.ts"]) {
    const src = code(read(file));
    assert.doesNotMatch(src, /recording_ok|recordingOk/, `${file} never reads the answer`);
    assert.doesNotMatch(src, /\.\.\.\s*(payload\.)?metadata\b|Object\.(keys|entries|values)\(\s*(payload\.)?(metadata|meta)\b/, `${file} never copies metadata wholesale`);
  }
});
