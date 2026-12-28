import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  saveReportFromWhatsApp, savedReportsFor, savedReportsForPhones, unsavedReportsForPhones, newestReportFor, reportFileName, leadsFromColumns,
  planBackfill, backfillReports, BACKFILL_BATCH, BACKFILL_BUDGET_MS, RETRY_MAX_FILE_BYTES,
  WEBHOOK_MAX_FILE_BYTES, WEBHOOK_BRIDGE_TIMEOUT_MS, WEBHOOK_BUDGET_MS, MIN_DOWNLOAD_START_MS, IN_FLIGHT_MS,
  REPORT_RETRY_BUDGET_MS, DRIVE_FILES_DDL, DRIVE_FILES_ADDED_COLUMNS, UNMATCHED_NAME, bookingFor, isSweepRun, listReports, reportRetryCap,
  runReportRetry, savePath, stepTimeout,
  type ReportSaveDeps, type BackfillMessage,
} from "./report-save.ts";
import { downloadMedia } from "./wa-media.ts";
import { hashKey } from "./journey-store.ts";
import { MAX_FILE_BYTES, SAVE_FILE_TIMEOUT_MS, saveClientFile, type ResolvedBridgeConfig } from "./drive.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";
import type { UpcomingBooking } from "./precall-story.ts";

const NOW = Date.parse("2026-11-10T06:00:00Z");
const DAY = 86_400_000;
const TOKEN = "EAA-test-token";
const MEDIA_ID = "880011223344";
const MEDIA_BASE = "https://lookaside.fbsbx.example/whatsapp_business/attachments/?mid=";
const BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]);
const CFG: ResolvedBridgeConfig = { url: "https://script.example/exec", secret: "s3cret", folderId: "FOLDER", missing: [], source: "env" };
const LEADS = new Map([["9876543210", "Meera Kulkarni"]]);

// ── fakes ───────────────────────────────────────────────────────────────────

type Call = { url: string; init: RequestInit };

/** Graph, the media download and the bridge, each replaceable; every call is recorded. */
function fakeFetch(o: {
  meta?: (id: string) => Response;
  file?: () => Response;
  bridge?: (body: Record<string, unknown>) => Response;
} = {}) {
  const calls: Call[] = [];
  const impl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.startsWith("https://graph.facebook.com/")) {
      const id = url.split("/").pop() ?? "";
      return o.meta ? o.meta(id) : Response.json({ url: MEDIA_BASE + id, mime_type: "image/jpeg", file_size: BYTES.byteLength, id });
    }
    if (url.startsWith(MEDIA_BASE)) return o.file ? o.file() : new Response(BYTES, { headers: { "content-type": "image/jpeg" } });
    if (url === CFG.url) {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      if (o.bridge) return o.bridge(body);
      const id = `F_${String(body.dedupeKey).replace(/\W/g, "")}`;
      return Response.json({ ok: true, id, url: `https://drive.google.com/file/d/${id}/view`, created: true });
    }
    throw new Error(`unexpected fetch: ${url}`);
  }) as typeof fetch;
  return { impl, calls, bridgeBody: () => JSON.parse(String(calls.find((c) => c.url === CFG.url)?.init.body ?? "{}")) };
}

const bearer = (c: Call) => new Headers(c.init.headers).get("authorization");

function deps(over: Partial<ReportSaveDeps> = {}): Partial<ReportSaveDeps> {
  return {
    config: async () => CFG,
    token: () => TOKEN,
    leads: async () => LEADS,
    // Never the real Cal.com: nobody is booked unless a test says so.
    calBookings: async () => [],
    db: async () => null,
    now: () => NOW,
    ...over,
  };
}

const input = (o: Record<string, unknown> = {}) => ({
  mediaId: MEDIA_ID, phone: "919876543210", name: "Meeru", messageId: "wamid.ABC",
  mime: "image/jpeg", filename: "", kind: "image", ts: "2026-11-09T20:00:00Z", requireLead: true, ...o,
});

// D1 is SQLite, so the real migration and the real SQL run here (node:sqlite).
// Imported through a variable because @types/node 20 has no node:sqlite types.
type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? { ...(r as object) } as Record<string, unknown> : null);

const migration = (name: string) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");

/** migrate: true = 0005, then 0015 and the columns the code adds (the live table once the worker has run); "0005" = the table as it is live before 0015; false = nothing. */
async function openDb(opts: { migrate?: boolean | "0005" } = {}): Promise<{ db: D1Database; sqlite: SqliteDb } | null> {
  const specifier = "node:sqlite";
  const mod = (await import(specifier).catch(() => null)) as { DatabaseSync: new (path: string) => SqliteDb } | null;
  if (!mod) return null;
  const sqlite = new mod.DatabaseSync(":memory:");
  if (opts.migrate !== false) sqlite.exec(migration("0005_drive_files.sql"));
  if (opts.migrate !== false && opts.migrate !== "0005") {
    sqlite.exec(migration("0015_drive_files_index.sql"));
    // 0015 only records the columns (an ALTER there would fail once the worker
    // has added them); ensureTable adds them on a live database.
    for (const [name, type] of DRIVE_FILES_ADDED_COLUMNS) sqlite.exec(`ALTER TABLE drive_files ADD COLUMN ${name} ${type}`);
  }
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
    };
    return stmt;
  };
  const db: D1Database = {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      return Promise.all(statements.map((s) => s.all<T>()));
    },
  };
  return { db, sqlite };
}

const rows = (s: SqliteDb) => s.prepare("SELECT * FROM drive_files ORDER BY saved_at, media_id").all().map(plain);

function insert(s: SqliteDb, r: { mediaId: string; phoneKey: string; url: string; at: number; kind?: string }) {
  s.prepare("INSERT INTO drive_files (media_id, phone_key, kind, file_id, url, saved_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(r.mediaId, r.phoneKey, r.kind ?? "image", r.url ? `F${r.mediaId}` : "", r.url, r.at);
}

// ── who gets saved ──────────────────────────────────────────────────────────

const booking = (o: Partial<UpcomingBooking> = {}): UpcomingBooking => ({
  uid: "bk_1", startMs: NOW + DAY, status: "accepted", eventSlug: "60min", phones: ["9123456789"],
  name: "Asha Rao", email: "asha@example.test", rescheduledFromUid: "", ...o,
});

test("on the webhook path a number found nowhere is still kept, in an Unmatched folder (owner, Dec 2026)", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const f = fakeFetch();
  const r = await saveReportFromWhatsApp(input(), deps({ fetchImpl: f.impl, db: async () => o.db, leads: async () => new Map() }));
  assert.equal(r.saved, true);
  assert.equal(r.saved && r.match, "unmatched");
  const sent = f.bridgeBody();
  // The bridge makes "Unmatched · 9876543210", found by the digits like every folder.
  assert.equal(sent.name, UNMATCHED_NAME);
  assert.equal(sent.phone, "9876543210");
  const [row] = rows(o.sqlite);
  assert.equal(row?.kind, "image");
  assert.ok(row?.url, "recorded like any other save");
});

test("a number with a Cal.com booking is matched by phone and named by the attendee, and Cal.com is never asked about a lead", async () => {
  const f = fakeFetch();
  const r = await saveReportFromWhatsApp(
    input({ phone: "919123456789", name: "asha wa" }),
    deps({ fetchImpl: f.impl, leads: async () => new Map(), calBookings: async () => [booking({ phones: ["7000000000"], name: "Someone Else" }), booking()] }),
  );
  assert.equal(r.saved && r.match, "booking");
  assert.equal(f.bridgeBody().name, "Asha Rao");

  // On the Leads sheet with a name: that name, and no Cal.com read at all.
  let asked = 0;
  const g = fakeFetch();
  const lead = await saveReportFromWhatsApp(input(), deps({ fetchImpl: g.impl, calBookings: async () => { asked++; return [booking({ phones: ["9876543210"] })]; } }));
  assert.equal(lead.saved && lead.match, "lead");
  assert.equal(g.bridgeBody().name, "Meera Kulkarni");
  assert.equal(asked, 0);

  // On the sheet with no name: the Cal.com name, else her WhatsApp name.
  const h = fakeFetch();
  await saveReportFromWhatsApp(input(), deps({ fetchImpl: h.impl, leads: async () => new Map([["9876543210", ""]]), calBookings: async () => [booking({ phones: ["9876543210"], name: "Meera K" })] }));
  assert.equal(h.bridgeBody().name, "Meera K");
  const k = fakeFetch();
  await saveReportFromWhatsApp(input(), deps({ fetchImpl: k.impl, leads: async () => new Map([["9876543210", ""]]) }));
  assert.equal(k.bridgeBody().name, "Meeru");
});

test("an unreadable Cal.com fails open: the save goes on, as Unmatched", async () => {
  for (const calBookings of [async () => null, async () => { throw new Error("cal down"); }]) {
    const f = fakeFetch();
    const r = await saveReportFromWhatsApp(input(), deps({ fetchImpl: f.impl, leads: async () => new Map(), calBookings }));
    assert.equal(r.saved && r.match, "unmatched");
    assert.equal(f.bridgeBody().name, UNMATCHED_NAME);
  }
});

test("bookingFor: by the last 10 digits, a booking with a name first, nothing for a bad number or no list", () => {
  const list = [booking({ uid: "a", name: "", phones: ["9123456789"] }), booking({ uid: "b", name: "Asha", phones: ["9123456789"] })];
  assert.equal(bookingFor(list, "9123456789")?.uid, "b");
  assert.equal(bookingFor([list[0]], "9123456789")?.uid, "a");
  assert.equal(bookingFor(list, "9000000000"), null);
  assert.equal(bookingFor(null, "9123456789"), null);
  assert.equal(bookingFor(list, "12345"), null);
});

test("the Save to Drive button saves a report from a number that is not a lead", async () => {
  // He pressed it: a woman who messaged before filling the quiz is still his client-to-be.
  const f = fakeFetch();
  let asked = false;
  const r = await saveReportFromWhatsApp(
    input({ requireLead: false }),
    deps({ fetchImpl: f.impl, leads: async () => { asked = true; return new Map(); } }),
  );
  assert.equal(r.saved, true);
  assert.equal(asked, false, "the manual path never reads the Leads sheet");
  assert.equal(f.calls.length, 3);
});

test("an unreadable Leads sheet leaves it pending, not Unmatched, unless Cal.com knows her", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  // Unconfirmed is not unmatched: a lead's report must not found an "Unmatched" folder.
  const f = fakeFetch();
  const r = await saveReportFromWhatsApp(input(), deps({ fetchImpl: f.impl, db: async () => o.db, leads: async () => { throw new Error("quota"); } }));
  assert.equal(!r.saved && r.reason, "lead_check_failed");
  assert.equal(!r.saved && r.pending, true);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(rows(o.sqlite).map((x) => [x?.kind, x?.url]), [["pending:lead_check_failed", ""]], "the retry job sees it");

  const g = fakeFetch();
  const booked = await saveReportFromWhatsApp(
    input({ mediaId: "880011223345" }),
    deps({ fetchImpl: g.impl, leads: async () => { throw new Error("quota"); }, calBookings: async () => [booking({ phones: ["9876543210"], name: "Meera K" })] }),
  );
  assert.equal(booked.saved && booked.match, "booking");
  assert.equal(g.bridgeBody().name, "Meera K");
});

test("leadsFromColumns: every number format, the newest non-empty name, the header skipped", () => {
  const names = ["Name", "Meera K.", "Asha", "", "Meera Kulkarni", "", "Short"];
  const phones = ["Phone", "9876543210.0", "+91 91234 56789", "09876543210", "919876543210", "919876543210", "12345"];
  const m = leadsFromColumns(names, phones);
  assert.deepEqual([...m.keys()].sort(), ["9123456789", "9876543210"]);
  // A later row with no name never erases the one she gave.
  assert.equal(m.get("9876543210"), "Meera Kulkarni");
  assert.equal(m.get("9123456789"), "Asha");
});

// ── once ────────────────────────────────────────────────────────────────────

test("a report already in drive_files comes back as it is, with no download and no sheet read", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  insert(o.sqlite, { mediaId: MEDIA_ID, phoneKey: await hashKey("p:9876543210"), url: "https://drive.google.com/file/d/OLD/view", at: NOW - DAY });
  const f = fakeFetch();
  let asked = false;
  const r = await saveReportFromWhatsApp(
    input(),
    deps({ fetchImpl: f.impl, db: async () => o.db, leads: async () => { asked = true; return LEADS; } }),
  );
  assert.deepEqual(r, { saved: true, url: "https://drive.google.com/file/d/OLD/view", fileId: `F${MEDIA_ID}`, created: false });
  assert.equal(f.calls.length, 0);
  assert.equal(asked, false);
});

// ── refusals ────────────────────────────────────────────────────────────────

test("not connected: the hint says how to connect, nothing is fetched, and the miss is a pending row", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const f = fakeFetch();
  let read = false;
  const r = await saveReportFromWhatsApp(
    input(),
    deps({
      fetchImpl: f.impl,
      config: async () => ({ url: "", secret: "", folderId: "FOLDER", missing: ["DRIVE_BRIDGE_URL", "DRIVE_BRIDGE_SECRET"], source: "none" }),
      db: async () => o.db,
      leads: async () => { read = true; return LEADS; },
    }),
  );
  assert.equal(!r.saved && r.reason, "not_configured");
  assert.match((!r.saved && r.hint) || "", /Connect Google Drive/);
  assert.equal(f.calls.length, 0);
  assert.equal(read, false, "no sheet read either");
  assert.deepEqual(rows(o.sqlite).map((x) => [x?.kind, x?.url]), [["pending:not_configured", ""]]);
});

const sized = (bytes: number) => fakeFetch({
  meta: (id) => Response.json({ url: MEDIA_BASE + id, mime_type: "application/pdf", file_size: bytes }),
  file: () => new Response(BYTES, { headers: { "content-type": "application/pdf" } }),
});

test("over 8 MB on the webhook: left for the retry job, from Graph's reported size, before a byte is downloaded", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const f = sized(WEBHOOK_MAX_FILE_BYTES + 1);
  const r = await saveReportFromWhatsApp(input(), deps({ fetchImpl: f.impl, db: async () => o.db }));
  assert.equal(!r.saved && r.reason, "deferred_large");
  assert.equal(!r.saved && r.pending, true);
  assert.match((!r.saved && r.hint) || "", /retry job/);
  assert.equal(f.calls.length, 1, "only the lookup");
  const [row] = rows(o.sqlite);
  assert.equal(row?.kind, "pending:deferred_large", "pending, not skip: the retry job takes it");
  assert.equal(row?.url, "");

  // The retry job (and his button) take it, up to 20 MB.
  const retry = sized(WEBHOOK_MAX_FILE_BYTES + 1);
  const later = await saveReportFromWhatsApp(input({ path: "retry" }), deps({ fetchImpl: retry.impl, db: async () => o.db }));
  assert.equal(later.saved, true);
  assert.equal(rows(o.sqlite)[0]?.kind, "image");
  assert.ok(rows(o.sqlite)[0]?.url, "the pending row became the saved one");
  const manual = sized(WEBHOOK_MAX_FILE_BYTES + 1);
  assert.equal((await saveReportFromWhatsApp(input({ requireLead: false, mediaId: "880011223399" }), deps({ fetchImpl: manual.impl }))).saved, true);
});

test("over 20 MB: refused from Graph's reported size, recorded as a skip, and never retried", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const f = sized(MAX_FILE_BYTES + 1);
  const r = await saveReportFromWhatsApp(input({ path: "retry" }), deps({ fetchImpl: f.impl, db: async () => o.db }));
  assert.equal(!r.saved && r.reason, "too_large");
  assert.match((!r.saved && r.hint) || "", /20 MB/);
  assert.equal(f.calls.length, 1, "only the lookup");
  const [row] = rows(o.sqlite);
  assert.equal(row?.kind, "skip:too_large");
  assert.equal(row?.url, "");
  // A skip is not a saved report: nothing links to it.
  assert.equal((await savedReportsFor([MEDIA_ID], { db: async () => o.db })).size, 0);

  // A webhook redelivery finds the skip and does nothing, not even a lookup.
  const again = sized(MAX_FILE_BYTES + 1);
  const r2 = await saveReportFromWhatsApp(input(), deps({ fetchImpl: again.impl, db: async () => o.db }));
  assert.equal(!r2.saved && r2.reason, "too_large");
  assert.equal(again.calls.length, 0);
  assert.equal(rows(o.sqlite)[0]?.kind, "skip:too_large", "a skip is never reopened as pending");
});

test("downloadMedia refuses an oversized file from its Content-Length, or by counting when it has none", async () => {
  const meta = (id: string) => Response.json({ url: MEDIA_BASE + id, mime_type: "image/jpeg" });
  let pulled = false;
  const declared = fakeFetch({
    meta,
    // highWaterMark 0: pull() runs only when someone actually reads.
    file: () => new Response(new ReadableStream({ pull() { pulled = true; } }, { highWaterMark: 0 }), { headers: { "content-length": "11" } }),
  });
  assert.deepEqual(await downloadMedia(MEDIA_ID, TOKEN, { maxBytes: 10, fetchImpl: declared.impl }), { ok: false, reason: "too_large" });
  assert.equal(pulled, false, "not read at all");

  const undeclared = fakeFetch({ meta, file: () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(6)); c.enqueue(new Uint8Array(6)); c.close(); } })) });
  assert.deepEqual(await downloadMedia(MEDIA_ID, TOKEN, { maxBytes: 10, fetchImpl: undeclared.impl }), { ok: false, reason: "too_large" });

  const fits = fakeFetch({ meta });
  const got = await downloadMedia(MEDIA_ID, TOKEN, { maxBytes: 10, fetchImpl: fits.impl });
  assert.equal(got.ok && got.bytes.byteLength, BYTES.byteLength);
});

test("an id WhatsApp no longer has is final, and a refused token is told apart from it", async () => {
  const gone = fakeFetch({ meta: () => new Response("{}", { status: 404 }) });
  assert.equal((await downloadMedia(MEDIA_ID, TOKEN, { maxBytes: 10, fetchImpl: gone.impl })).ok === false && "media_expired", "media_expired");
  const refused = fakeFetch({ meta: () => new Response("{}", { status: 401 }) });
  const r = await downloadMedia(MEDIA_ID, TOKEN, { maxBytes: 10, fetchImpl: refused.impl });
  assert.equal(!r.ok && r.reason, "token_rejected");
});

test("it never throws: a network failure comes back as a result", async () => {
  const boom = (async () => { throw new TypeError("network down"); }) as typeof fetch;
  const r = await saveReportFromWhatsApp(input(), deps({ fetchImpl: boom }));
  assert.equal(!r.saved && r.reason, "error");
  assert.match((!r.saved && r.hint) || "", /network down/);
});

// ── the save itself ─────────────────────────────────────────────────────────

test("the file comes from two Graph hops, and both carry the bearer token", async () => {
  const f = fakeFetch();
  const r = await saveReportFromWhatsApp(input(), deps({ fetchImpl: f.impl }));
  assert.equal(r.saved, true);
  const [lookup, download, bridge] = f.calls;
  assert.equal(lookup.url, `https://graph.facebook.com/v21.0/${MEDIA_ID}`);
  assert.equal(bearer(lookup), `Bearer ${TOKEN}`);
  assert.equal(download.url, MEDIA_BASE + MEDIA_ID, "the URL the lookup returned");
  assert.equal(bearer(download), `Bearer ${TOKEN}`, "the download 401s without it");
  assert.equal(bridge.url, CFG.url);
  assert.equal(bearer(bridge), null, "the token never leaves for Google");
});

test("the Drive file is named by her IST date and keyed to the media id", async () => {
  const f = fakeFetch();
  await saveReportFromWhatsApp(input(), deps({ fetchImpl: f.impl }));
  const sent = f.bridgeBody();
  assert.equal(sent.action, "saveFile");
  // 20:00 UTC on the 9th is the 10th in Kolkata.
  assert.equal(sent.fileName, "Report · 2026-11-10 · photo.jpg");
  assert.equal(sent.dedupeKey, `wa:${MEDIA_ID}`);
  assert.equal(sent.mimeType, "image/jpeg");
  assert.equal(sent.base64, Buffer.from(BYTES).toString("base64"));
  assert.equal(sent.phone, "9876543210");
  // The name she gave the funnel, not her WhatsApp profile name, names a new folder.
  assert.equal(sent.name, "Meera Kulkarni");
});

test("a document keeps its own name, with the extension its real type has", () => {
  assert.equal(reportFileName({ ts: "2026-11-10T04:00:00Z", filename: "TSH report.pdf", mime: "application/pdf" }), "Report · 2026-11-10 · TSH report.pdf");
  assert.equal(reportFileName({ ts: "2026-11-10T04:00:00Z", filename: "TSH", mime: "application/pdf" }), "Report · 2026-11-10 · TSH.pdf");
  assert.equal(reportFileName({ ts: "2026-11-10T04:00:00Z", filename: "scan.JPEG", mime: "image/jpeg" }), "Report · 2026-11-10 · scan.jpg");
  assert.equal(reportFileName({ ts: "2026-11-10T04:00:00Z", filename: "labs.odt", mime: "application/x-unknown" }), "Report · 2026-11-10 · labs.odt");
  assert.equal(reportFileName({ ts: "2026-11-10T04:00:00Z", filename: "Dr. Shah", mime: "application/pdf" }), "Report · 2026-11-10 · Dr. Shah.pdf");
  // Never filed under a day she did not send it.
  assert.equal(reportFileName({ ts: "", filename: "", mime: "image/png" }), "Report · undated · photo.png");
  // The extension survives the bridge's 120-character cut.
  const long = reportFileName({ ts: "2026-11-10T04:00:00Z", filename: `${"x".repeat(300)}.pdf`, mime: "application/pdf" });
  assert.ok(long.length <= 120 && long.endsWith(".pdf"), long);
});

test("the D1 row holds her hashed number, never the digits or her name", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const f = fakeFetch();
  const r = await saveReportFromWhatsApp(input({ phone: "+91 98765 43210" }), deps({ fetchImpl: f.impl, db: async () => o.db }));
  assert.equal(r.saved, true);
  const all = rows(o.sqlite);
  assert.equal(all.length, 1);
  const row = all[0]!;
  assert.equal(row.phone_key, await hashKey("p:9876543210"));
  assert.equal(row.media_id, MEDIA_ID);
  assert.equal(row.kind, "image");
  assert.equal(row.saved_at, NOW);
  assert.equal(row.url, r.saved ? r.url : "");
  const stored = JSON.stringify(row);
  for (const raw of ["9876543210", "98765", "43210", "Meera", "Meeru"]) assert.ok(!stored.includes(raw), `row contains ${raw}`);
});

test("savedReportsFor and savedReportsForPhones: saved files only, by media id and by last 10 digits", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const meera = await hashKey("p:9876543210");
  const asha = await hashKey("p:9123456789");
  insert(o.sqlite, { mediaId: "100000000001", phoneKey: meera, url: "https://d/1", at: NOW - 3 * DAY });
  insert(o.sqlite, { mediaId: "100000000002", phoneKey: meera, url: "https://d/2", at: NOW - 1 * DAY });
  insert(o.sqlite, { mediaId: "100000000003", phoneKey: meera, url: "https://d/3", at: NOW - 2 * DAY });
  insert(o.sqlite, { mediaId: "100000000004", phoneKey: meera, url: "", at: NOW, kind: "skip:media_expired" });
  insert(o.sqlite, { mediaId: "100000000005", phoneKey: asha, url: "https://d/5", at: NOW - DAY });
  const db = async () => o.db;

  const byPhone = await savedReportsForPhones(["+91 98765 43210", "919876543210", "09876543210", "9123456789", "7000000000", "123"], { db });
  assert.deepEqual([...byPhone.keys()].sort(), ["9123456789", "9876543210"]);
  // Three formats of one number are one woman; the chip opens her newest report.
  assert.deepEqual(byPhone.get("9876543210"), { url: "https://d/2", savedAt: NOW - DAY, count: 3, mediaId: "100000000002" }, "the newest report, its count, and the media id Claude reads");
  assert.deepEqual(byPhone.get("9123456789"), { url: "https://d/5", savedAt: NOW - DAY, count: 1, mediaId: "100000000005" });

  const byMedia = await savedReportsFor(["100000000001", "100000000004", "999999999999", ""], { db });
  assert.deepEqual([...byMedia.entries()], [["100000000001", { url: "https://d/1", savedAt: NOW - 3 * DAY }]]);

  assert.equal((await savedReportsForPhones(["9876543210"], { db: async () => null })).size, 0, "off Cloudflare: nothing, no throw");
});

test("unsavedReportsForPhones: only reports still waiting for Drive, newest first, never a saved or skipped one", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const a = await hashKey("p:9000000011");
  const b = await hashKey("p:9000000012");
  const c = await hashKey("p:9000000013");
  insert(o.sqlite, { mediaId: "200000000001", phoneKey: a, url: "", at: NOW - 2 * DAY, kind: "pending:bridge_timeout" });
  insert(o.sqlite, { mediaId: "200000000002", phoneKey: a, url: "", at: NOW - DAY, kind: "pending:started" });
  insert(o.sqlite, { mediaId: "200000000003", phoneKey: b, url: "https://d/3", at: NOW - DAY }); // saved: the Drive button covers it
  insert(o.sqlite, { mediaId: "200000000004", phoneKey: c, url: "", at: NOW, kind: "skip:media_expired" }); // gone from WhatsApp
  const db = async () => o.db;

  const m = await unsavedReportsForPhones(["+91 90000 00011", "9000000012", "9000000013", "12"], { db });
  assert.deepEqual([...m.keys()], ["9000000011"]);
  assert.deepEqual(m.get("9000000011"), { mediaId: "200000000002", count: 2, at: NOW - DAY }, "the newest waiting report, and how many wait");
  assert.equal((await unsavedReportsForPhones(["9000000011"], { db: async () => null })).size, 0, "off Cloudflare: nothing, no throw");
  assert.equal((await unsavedReportsForPhones([], { db })).size, 0);
});

const shape = (s: SqliteDb) => ({
  columns: s.prepare("PRAGMA table_info(drive_files)").all().map(plain),
  indexes: s.prepare("PRAGMA index_list(drive_files)").all().map(plain).map((r) => ({ name: r?.name, unique: r?.unique, origin: r?.origin })),
  phoneIndex: s.prepare("PRAGMA index_info(idx_drive_files_phone)").all().map((r) => plain(r)?.name),
  savedIndex: s.prepare("PRAGMA index_info(idx_drive_files_saved)").all().map((r) => plain(r)?.name),
});

test("the migrations (0005 then 0015) and the code's own DDL build the same table, from nothing or from the live 0005 table", async (t) => {
  const migrated = await openDb({ migrate: true });
  const lazy = await openDb({ migrate: false });
  const live = await openDb({ migrate: "0005" });
  if (!migrated || !lazy || !live) return t.skip("node:sqlite unavailable");
  insert(live.sqlite, { mediaId: "100000000001", phoneKey: "k", url: "https://d/1", at: NOW });
  // Before the migrations are applied, the first read creates the table itself.
  await savedReportsFor([MEDIA_ID], { db: async () => lazy.db });
  // A table 0005 made gets 0015's columns, its rows untouched.
  await savedReportsFor([MEDIA_ID], { db: async () => live.db });
  // And on a migrated database the lazy DDL is harmless.
  await savedReportsFor([MEDIA_ID], { db: async () => migrated.db });
  assert.deepEqual(shape(lazy.sqlite), shape(migrated.sqlite));
  assert.deepEqual(shape(live.sqlite), shape(migrated.sqlite));
  assert.deepEqual(shape(lazy.sqlite).phoneIndex, ["phone_key"]);
  assert.deepEqual(shape(lazy.sqlite).savedIndex, ["saved_at"]);
  const added = ["file_name", "mime", "received_at", "message_id", "folder_id"];
  assert.deepEqual(
    shape(migrated.sqlite).columns.filter((c) => added.includes(String(c?.name))).map((c) => [c?.name, c?.type, c?.notnull]),
    [["file_name", "TEXT", 0], ["mime", "TEXT", 0], ["received_at", "INTEGER", 0], ["message_id", "TEXT", 0], ["folder_id", "TEXT", 0]],
    "every 0015 column is nullable: rows from before it have none",
  );
  assert.deepEqual(DRIVE_FILES_ADDED_COLUMNS.map(([name]) => name), added, "the code adds what 0015 adds, in its order");
  const [old] = rows(live.sqlite);
  assert.equal(old?.url, "https://d/1");
  assert.equal(old?.file_name, null);
  assert.match(migration("0015_drive_files_index.sql"), /Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote/);
  // Never an ALTER in 0015: applied after the worker added the columns it
  // would fail with "duplicate column name" and block every later migration.
  assert.doesNotMatch(migration("0015_drive_files_index.sql").replace(/--[^\n]*/g, ""), /ALTER\s+TABLE/i);
  assert.match(DRIVE_FILES_DDL[0], /CREATE TABLE IF NOT EXISTS drive_files/);
});

test("adding the 0015 columns tolerates 'duplicate column' when another isolate (or the migration) got there first", async (t) => {
  const o = await openDb({ migrate: true });
  if (!o) return t.skip("node:sqlite unavailable");
  // A D1 that will not answer PRAGMA, so every ALTER is tried on a table that already has the column.
  let alters = 0;
  const blind: D1Database = {
    prepare(sql: string) {
      if (/^PRAGMA/i.test(sql)) throw new Error("D1_ERROR: not authorized");
      if (/^ALTER/i.test(sql)) alters++;
      return o.db.prepare(sql);
    },
    batch: (s) => o.db.batch(s),
  };
  const r = await saveReportFromWhatsApp(input(), deps({ fetchImpl: fakeFetch().impl, db: async () => blind }));
  assert.equal(r.saved, true, "the duplicate-column errors are the state wanted, not a failure");
  assert.equal(alters, 5);
  assert.equal(rows(o.sqlite).length, 1);
});

// ── backfill ────────────────────────────────────────────────────────────────

const msg = (o: Partial<BackfillMessage>): BackfillMessage => ({
  ts: new Date(NOW - DAY).toISOString(), phone: "919876543210", direction: "in", messageId: "wamid.x", name: "Meeru",
  mediaId: "100000000001", mediaType: "image", mediaMime: "image/jpeg", mediaName: "", text: "[image attachment]", ...o,
});
const ago = (days: number, hours = 0) => new Date(NOW - days * DAY - hours * 3_600_000).toISOString();

test("planBackfill: leads' reports from the last 30 days, not yet in drive_files, oldest first, 8 at a time", () => {
  const due = Array.from({ length: 10 }, (_, i) => msg({ mediaId: `20000000000${i}`, ts: ago(29 - i * 3, i % 3) }));
  // Shuffled, as the sheet's order is not the order they matter in.
  const messages: BackfillMessage[] = [
    due[4], due[9], due[0], due[7], due[2],
    msg({ mediaId: "300000000001", ts: ago(31) }),                                 // past the window: gone at Meta
    msg({ mediaId: "", mediaType: "", ts: ago(2) }),                               // text
    msg({ mediaId: "300000000002", mediaType: "audio", ts: ago(2) }),              // a voice note is not a report
    msg({ mediaId: "300000000003", direction: "out", mediaType: "document", ts: ago(2) }), // ours
    msg({ mediaId: "300000000004", phone: "917000000000", ts: ago(2) }),           // not a lead
    msg({ mediaId: "300000000005", ts: ago(2) }),                                  // already finished
    due[3], due[8], due[1], due[6], due[5],
    { ...due[2] },                                                                 // redelivered by Meta
    msg({ mediaId: "300000000006", mediaType: "document", mediaMime: "application/pdf", ts: "not a date" }),
  ];
  const plan = planBackfill({ messages, leads: LEADS, finished: new Set(["300000000005"]), now: NOW });
  assert.equal(plan.eligible, 10);
  assert.equal(plan.batch.length, BACKFILL_BATCH);
  assert.deepEqual(plan.batch.map((b) => b.mediaId), due.slice(0, BACKFILL_BATCH).map((m) => m.mediaId), "oldest first, so the next to expire goes first");
  const first = plan.batch[0];
  assert.deepEqual(first, {
    mediaId: due[0].mediaId, phone: "919876543210", name: "Meeru", messageId: "wamid.x",
    mime: "image/jpeg", filename: "", kind: "image", ts: due[0].ts, caption: "",
  });
  assert.equal(planBackfill({ messages, leads: LEADS, finished: new Set(), now: NOW, cap: 3 }).batch.length, 3);
});

test("the backfill records what WhatsApp no longer has, so `remaining` reaches 0 instead of looping", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const messages = [
    msg({ mediaId: "400000000001", ts: ago(29) }),
    msg({ mediaId: "400000000002", ts: ago(5) }),
    msg({ mediaId: "400000000003", ts: ago(1), mediaType: "document", mediaMime: "application/pdf", mediaName: "TSH.pdf" }),
  ];
  const f = fakeFetch({
    meta: (id) => (id === "400000000001" ? new Response("{}", { status: 404 }) : Response.json({ url: MEDIA_BASE + id, mime_type: "image/jpeg" })),
  });
  const run = () => backfillReports({ ...deps({ fetchImpl: f.impl, db: async () => o.db }), messages: async () => messages });

  const first = await run();
  assert.equal(first.saved, 2);
  assert.equal(first.skipped, 1);
  assert.equal(first.remaining, 0);
  assert.match(first.hint ?? "", /no longer has this file/);
  assert.deepEqual(rows(o.sqlite).map((r) => [r?.media_id, r?.kind, r?.url === ""]), [
    ["400000000001", "skip:media_expired", true],
    ["400000000002", "image", false],
    ["400000000003", "document", false],
  ]);

  const callsBefore = f.calls.length;
  assert.deepEqual(await run(), { saved: 0, skipped: 0, remaining: 0 });
  assert.equal(f.calls.length, callsBefore, "the second press fetches nothing");
});

test("the backfill stops at a broken bridge instead of failing every report the same way", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const messages = [msg({ mediaId: "500000000001", ts: ago(3) }), msg({ mediaId: "500000000002", ts: ago(2) }), msg({ mediaId: "500000000003", ts: ago(1) })];
  const f = fakeFetch({ bridge: () => Response.json({ ok: false, error: "unauthorized" }) });
  const r = await backfillReports({ ...deps({ fetchImpl: f.impl, db: async () => o.db }), messages: async () => messages });
  assert.deepEqual({ saved: r.saved, skipped: r.skipped, remaining: r.remaining }, { saved: 0, skipped: 1, remaining: 3 });
  assert.match(r.hint ?? "", /Connect Google Drive/);
  assert.equal(f.calls.length, 3, "one lookup, one download, one bridge call, then it stopped");
  // A broken bridge is not the report's fault: nothing is marked finished, and the miss is visible.
  assert.deepEqual(rows(o.sqlite).map((x) => [x?.media_id, x?.kind, x?.url]), [["500000000001", "pending:unauthorized", ""]]);
});

test("the backfill stops starting saves when its time is up, and says what is left", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const messages = [msg({ mediaId: "600000000001", ts: ago(3) }), msg({ mediaId: "600000000002", ts: ago(2) }), msg({ mediaId: "600000000003", ts: ago(1) })];
  let clock = NOW;
  const f = fakeFetch({
    bridge: (body) => {
      clock += BACKFILL_BUDGET_MS + 1; // a slow script
      return Response.json({ ok: true, id: `F${String(body.dedupeKey)}`, url: "https://d/x", created: true });
    },
  });
  const r = await backfillReports({ ...deps({ fetchImpl: f.impl, db: async () => o.db, now: () => clock }), messages: async () => messages });
  assert.deepEqual(r, { saved: 1, skipped: 0, remaining: 2 });
});

test("the backfill needs a connected Drive and the D1 ledger, and reads nothing without them", async () => {
  let read = false;
  const messages = async () => { read = true; return [msg({})]; };
  const unconfigured = await backfillReports({
    ...deps({ config: async () => ({ ...CFG, url: "", missing: ["DRIVE_BRIDGE_URL"], source: "none" }) }),
    messages,
  });
  assert.equal(unconfigured.error, "not_configured");
  const noLedger = await backfillReports({ ...deps({ db: async () => null }), messages });
  assert.equal(noLedger.error, "no_ledger");
  assert.equal(read, false);
});

test("newestReportFor: her newest saved report and its media id, for the pre-call reader; skips and other women never count", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const meera = await hashKey("p:9876543210");
  const asha = await hashKey("p:9123456789");
  insert(o.sqlite, { mediaId: "100000000001", phoneKey: meera, url: "https://d/1", at: NOW - 3 * DAY });
  insert(o.sqlite, { mediaId: "100000000002", phoneKey: meera, url: "https://d/2", at: NOW - 1 * DAY, kind: "document" });
  insert(o.sqlite, { mediaId: "100000000003", phoneKey: meera, url: "", at: NOW, kind: "skip:media_expired" });
  insert(o.sqlite, { mediaId: "100000000005", phoneKey: asha, url: "https://d/5", at: NOW });
  const db = async () => o.db;

  assert.deepEqual(await newestReportFor("+91 98765 43210", { db }), { mediaId: "100000000002", url: "https://d/2", savedAt: NOW - DAY, count: 2 });
  assert.equal(await newestReportFor("9000000000", { db }), null, "none saved");
  assert.equal(await newestReportFor("123", { db }), null, "not a number");
  assert.equal(await newestReportFor("9876543210", { db: async () => null }), null, "off Cloudflare");
  // A broken lookup is not "she sent none": it throws for the caller to say so.
  const broken = { prepare() { throw new Error("D1 down"); }, batch: async () => { throw new Error("D1 down"); } } as unknown as D1Database;
  await assert.rejects(newestReportFor("9876543210", { db: async () => broken }));
});

// ── the webhook's limits, and misses as rows ─────────────────────────────────

type SaveFileCall = { name: string; timeoutMs: number | undefined; kindInD1: unknown };

/** The bridge call, recorded: what it was sent, its timeout, and what D1 said while it ran. */
function fakeSaveFile(o: { sqlite?: SqliteDb; reply?: { id: string; url: string; created: boolean; folderId?: string } } = {}) {
  const calls: SaveFileCall[] = [];
  const impl: typeof saveClientFile = async (inp, _cfg, opts) => {
    calls.push({ name: inp.name, timeoutMs: opts?.timeoutMs, kindInD1: o.sqlite ? rows(o.sqlite)[0]?.kind : undefined });
    return o.reply ?? { id: "F1", url: "https://drive.google.com/file/d/F1/view", created: true };
  };
  return { impl, calls };
}

test("savePath and stepTimeout: requireLead is the webhook, path wins, and a step never outlives the deadline", () => {
  assert.equal(savePath({ requireLead: true }), "webhook");
  assert.equal(savePath({ requireLead: false }), "manual");
  assert.equal(savePath({}), "manual");
  assert.equal(savePath({ requireLead: true, path: "retry" }), "retry");
  assert.equal(stepTimeout(25_000, NOW, Infinity), 25_000);
  assert.equal(stepTimeout(25_000, NOW, NOW + 9_000), 9_000);
  assert.equal(stepTimeout(25_000, NOW, NOW - 1), 0);
});

test("the webhook marks the report pending:started before it downloads, then writes the whole index row", async (t) => {
  const o = await openDb();
  const p = await openDb();
  if (!o || !p) return t.skip("node:sqlite unavailable");
  const f = fakeFetch();
  const sf = fakeSaveFile({ sqlite: o.sqlite, reply: { id: "F9", url: "https://drive.google.com/file/d/F9/view", created: true, folderId: "FOLDER9" } });
  const r = await saveReportFromWhatsApp(input(), deps({ fetchImpl: f.impl, db: async () => o.db, saveFile: sf.impl }));
  assert.equal(r.saved, true);
  assert.equal(sf.calls[0].kindInD1, "pending:started", "a row exists before the upload, so a stopped after() still leaves one");
  const row = rows(o.sqlite)[0]!;
  assert.deepEqual(
    { kind: row.kind, file_id: row.file_id, url: row.url, file_name: row.file_name, mime: row.mime, received_at: row.received_at, message_id: row.message_id, folder_id: row.folder_id },
    {
      kind: "image", file_id: "F9", url: "https://drive.google.com/file/d/F9/view", file_name: "Report · 2026-11-10 · photo.jpg",
      mime: "image/jpeg", received_at: Date.parse("2026-11-09T20:00:00Z"), message_id: "wamid.ABC", folder_id: "FOLDER9",
    },
  );

  // His press makes no marker: there is no after() to be stopped.
  const manual = fakeSaveFile({ sqlite: p.sqlite });
  await saveReportFromWhatsApp(input({ requireLead: false }), deps({ fetchImpl: fakeFetch().impl, db: async () => p.db, saveFile: manual.impl }));
  assert.equal(manual.calls[0].kindInD1, undefined);
});

test("bridge timeouts: at most 25 s on the webhook, 60 s for his press, and cut to the cron's deadline on the retry path", async () => {
  const hook = fakeSaveFile();
  await saveReportFromWhatsApp(input(), deps({ fetchImpl: fakeFetch().impl, saveFile: hook.impl }));
  assert.ok((hook.calls[0].timeoutMs ?? Infinity) <= WEBHOOK_BRIDGE_TIMEOUT_MS && WEBHOOK_BRIDGE_TIMEOUT_MS <= 25_000);
  assert.ok(WEBHOOK_BUDGET_MS < 30_000, "inside the 30 s Cloudflare gives an after()");

  const press = fakeSaveFile();
  await saveReportFromWhatsApp(input({ requireLead: false }), deps({ fetchImpl: fakeFetch().impl, saveFile: press.impl }));
  assert.equal(press.calls[0].timeoutMs, SAVE_FILE_TIMEOUT_MS);

  const cron = fakeSaveFile();
  await saveReportFromWhatsApp(input({ path: "retry", deadline: NOW + 12_000 }), deps({ fetchImpl: fakeFetch().impl, saveFile: cron.impl }));
  assert.equal(cron.calls[0].timeoutMs, 12_000);
});

test("the webhook never starts what it cannot finish: out of time is a pending row for the retry job", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  // A slow sheet read eats the budget before the download.
  let clock = NOW;
  const f = fakeFetch();
  const r = await saveReportFromWhatsApp(input(), deps({
    fetchImpl: f.impl, db: async () => o.db, now: () => clock,
    leads: async () => { clock += WEBHOOK_BUDGET_MS - MIN_DOWNLOAD_START_MS + 1; return LEADS; },
  }));
  assert.equal(!r.saved && r.reason, "out_of_time");
  assert.equal(f.calls.length, 0, "nothing downloaded");
  assert.equal(rows(o.sqlite)[0]?.kind, "pending:out_of_time");

  // A slow download leaves too little for the upload.
  clock = NOW;
  const sf = fakeSaveFile();
  const slow = fakeFetch({ file: () => { clock += WEBHOOK_BUDGET_MS - 1_000; return new Response(BYTES, { headers: { "content-type": "image/jpeg" } }); } });
  const r2 = await saveReportFromWhatsApp(input({ mediaId: "880011223346" }), deps({ fetchImpl: slow.impl, db: async () => o.db, now: () => clock, saveFile: sf.impl }));
  assert.equal(!r2.saved && r2.reason, "out_of_time");
  assert.equal(sf.calls.length, 0, "no upload that Cloudflare would cut off");

  // Enough left: the upload gets only what is left.
  clock = NOW;
  const sf3 = fakeSaveFile();
  const mid = fakeFetch({ file: () => { clock += 20_000; return new Response(BYTES, { headers: { "content-type": "image/jpeg" } }); } });
  assert.equal((await saveReportFromWhatsApp(input({ mediaId: "880011223347" }), deps({ fetchImpl: mid.impl, now: () => clock, saveFile: sf3.impl }))).saved, true);
  assert.equal(sf3.calls[0].timeoutMs, WEBHOOK_BUDGET_MS - 20_000);
});

test("every miss is a row: a failed lookup is pending, and his press on a skip tries again without reopening it", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const down = fakeFetch({ meta: () => new Response("{}", { status: 500 }) });
  const r = await saveReportFromWhatsApp(input(), deps({ fetchImpl: down.impl, db: async () => o.db }));
  assert.equal(!r.saved && r.reason, "media_lookup_failed");
  const pending = rows(o.sqlite)[0]!;
  assert.equal(pending.kind, "pending:media_lookup_failed");
  assert.equal(pending.message_id, "wamid.ABC", "the index fields are there for the admin screens");
  assert.equal(pending.file_name, "Report · 2026-11-10 · photo.jpg");

  // Meta redelivers: the webhook tries again and saves over the pending row.
  const ok = await saveReportFromWhatsApp(input(), deps({ fetchImpl: fakeFetch().impl, db: async () => o.db }));
  assert.equal(ok.saved, true);
  assert.equal(rows(o.sqlite)[0]?.kind, "image");

  // A skip stays a skip when his press fails, and is replaced when it works.
  insert(o.sqlite, { mediaId: "100000000009", phoneKey: "k", url: "", at: NOW - DAY, kind: "skip:media_expired" });
  const pressFail = await saveReportFromWhatsApp(input({ mediaId: "100000000009", requireLead: false }), deps({ fetchImpl: down.impl, db: async () => o.db }));
  assert.equal(pressFail.saved, false);
  assert.equal(rows(o.sqlite).find((x) => x?.media_id === "100000000009")?.kind, "skip:media_expired");
  const pressOk = await saveReportFromWhatsApp(input({ mediaId: "100000000009", requireLead: false }), deps({ fetchImpl: fakeFetch().impl, db: async () => o.db }));
  assert.equal(pressOk.saved, true);
  assert.ok(rows(o.sqlite).find((x) => x?.media_id === "100000000009")?.url);
});

test("downloadMedia: a timeout comes back as media_timeout, and without one nothing is timed", async () => {
  const hang = (async (_input: RequestInfo | URL, init: RequestInit = {}) =>
    new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as typeof fetch;
  assert.deepEqual(await downloadMedia(MEDIA_ID, TOKEN, { maxBytes: 10, fetchImpl: hang, timeoutMs: 20 }), { ok: false, reason: "media_timeout" });
  const f = fakeFetch();
  await downloadMedia(MEDIA_ID, TOKEN, { maxBytes: 10, fetchImpl: f.impl });
  assert.equal(f.calls[0].init.signal, undefined);
});

test("saveClientFile hands back her folder's id when the script says it, and nothing when it does not", async () => {
  const reply = (body: Record<string, unknown>) => (async () => Response.json(body)) as typeof fetch;
  const base = { name: "Meera", phone: "9876543210", fileName: "x.pdf", mimeType: "application/pdf", base64: "AAAA", dedupeKey: "wa:1" };
  assert.equal((await saveClientFile(base, CFG, { fetchImpl: reply({ ok: true, id: "F", folderId: "FO" }) })).folderId, "FO");
  assert.equal("folderId" in (await saveClientFile(base, CFG, { fetchImpl: reply({ ok: true, id: "F" }) })), false);
});

// ── the retry job ───────────────────────────────────────────────────────────

/** A row as the webhook leaves it, with the index columns. */
function insertPending(s: SqliteDb, r: { mediaId: string; kind: string; at: number; receivedAt?: number }) {
  s.prepare(`INSERT INTO drive_files (media_id, phone_key, kind, file_id, url, saved_at, file_name, mime, received_at, message_id, folder_id)
             VALUES (?, 'k', ?, '', '', ?, 'Report', 'image/jpeg', ?, 'wamid.p', NULL)`)
    .run(r.mediaId, r.kind, r.at, r.receivedAt ?? r.at);
}

test("planBackfill: a recorded miss is retried whoever sent it, a booked number counts, a stranger's history does not", () => {
  const messages = [
    msg({ mediaId: "700000000001", phone: "917000000001", ts: ago(3) }), // stranger, missed by the webhook
    msg({ mediaId: "700000000002", phone: "917000000002", ts: ago(2) }), // stranger, never tried (before this job)
    msg({ mediaId: "700000000003", phone: "919123456789", ts: ago(1) }), // booked on Cal.com
    msg({ mediaId: "700000000004", phone: "917000000001", ts: ago(1) }), // in flight
  ];
  const plan = planBackfill({
    messages, leads: LEADS, now: NOW,
    finished: new Set(["700000000004"]), pending: new Set(["700000000001"]), booked: new Set(["9123456789"]),
  });
  assert.deepEqual(plan.batch.map((b) => b.mediaId), ["700000000001", "700000000003"]);
  assert.equal(plan.eligible, 2);
});

test("the retry job: misses from anyone, leads and booked numbers, each in the right folder; in-flight saves left alone; Cal.com read once", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  insertPending(o.sqlite, { mediaId: "710000000001", kind: "pending:started", at: NOW - 10 * 60_000 });       // a stopped after()
  insertPending(o.sqlite, { mediaId: "710000000002", kind: "pending:started", at: NOW - IN_FLIGHT_MS / 4 });  // still running
  insertPending(o.sqlite, { mediaId: "710000000003", kind: "pending:deferred_large", at: NOW - 60_000 });     // over 8 MB
  const messages = [
    msg({ mediaId: "710000000001", phone: "917000000001", ts: ago(0, 1) }),
    msg({ mediaId: "710000000002", phone: "917000000001", ts: ago(0, 1) }),
    msg({ mediaId: "710000000003", phone: "919876543210", ts: ago(0, 2), mediaType: "document", mediaMime: "application/pdf", mediaName: "TSH.pdf" }),
    msg({ mediaId: "710000000004", phone: "917000000002", ts: ago(0, 3) }),
    msg({ mediaId: "710000000005", phone: "919123456789", ts: ago(0, 4) }),
  ];
  let calReads = 0;
  const f = fakeFetch({
    meta: (id) => Response.json({ url: MEDIA_BASE + id, mime_type: "image/jpeg", file_size: id === "710000000003" ? WEBHOOK_MAX_FILE_BYTES + 1 : 10 }),
  });
  const r = await backfillReports({
    ...deps({ fetchImpl: f.impl, db: async () => o.db, calBookings: async () => { calReads++; return [booking()]; } }),
    messages: async () => messages,
  });
  assert.deepEqual(r, { saved: 3, skipped: 0, remaining: 0 });
  assert.equal(calReads, 1, "one Cal.com read for the whole run");
  const names = Object.fromEntries(
    f.calls.filter((c) => c.url === CFG.url).map((c) => JSON.parse(String(c.init.body)) as Record<string, string>).map((b) => [b.dedupeKey, b.name]),
  );
  assert.deepEqual(names, { "wa:710000000001": UNMATCHED_NAME, "wa:710000000003": "Meera Kulkarni", "wa:710000000005": "Asha Rao" });
  const byId = Object.fromEntries(rows(o.sqlite).map((x) => [x?.media_id, x?.kind]));
  assert.equal(byId["710000000002"], "pending:started", "a save still running is not raced");
  assert.equal(byId["710000000004"], undefined, "a stranger's report from before the webhook kept everything is left alone");
  // A report the retry saved stops the report reminders for her (lib/wa-flow-state).
  const { readFlowState } = await import("./wa-flow-state.ts");
  assert.notEqual((await readFlowState(o.db, "919876543210"))?.reportReceivedAt ?? null, null, "her 9 MB scan counts as arrived");
  assert.equal(await readFlowState(o.db, "917000000002"), null, "nothing stamped for a file that was not saved");
});

test("the retry job: a payment, or a file with other words on it, is saved like any other but does not count as her report", async (t) => {
  const { readFlowState } = await import("./wa-flow-state.ts");
  for (const [file, isReport] of [
    [{ text: "payment ho gaya" }, false],
    [{ text: "[UPI_1234.pdf]", mediaType: "document", mediaMime: "application/pdf", mediaName: "UPI_1234.pdf" }, false],
    [{ text: "[image attachment]" }, true],
    [{ text: "aaj ka lunch" }, false],
    [{ text: "report kal bhejungi" }, false],
    [{ text: "Report fees done sir" }, false],
    [{ text: "Please check sir" }, true],
    [{ text: "my TSH report" }, true],
    [{ text: "[Scan.pdf]", mediaType: "document", mediaMime: "application/pdf", mediaName: "Scan.pdf" }, true],
    [{ text: "[TSH.pdf]", mediaType: "document", mediaMime: "application/pdf", mediaName: "TSH.pdf" }, true],
  ] as const) {
    const o = await openDb();
    if (!o) return t.skip("node:sqlite unavailable");
    const r = await backfillReports({
      ...deps({ fetchImpl: fakeFetch().impl, db: async () => o.db }),
      messages: async () => [msg({ mediaId: "730000000001", ts: ago(0, 1), ...file })],
    });
    assert.deepEqual(r, { saved: 1, skipped: 0, remaining: 0 }, file.text);
    assert.equal((await readFlowState(o.db, "919876543210"))?.reportReceivedAt ?? null, isReport ? NOW : null, file.text);
  }
});

test("runReportRetry: idle without misses (no sheet read), runs for a miss or on the sweep, and keeps inside the cron's subrequests and time", async (t) => {
  const quiet = NOW + 75 * 60_000; // 07:15 UTC: not a sweep run
  let reads = 0;
  const messages = async () => { reads++; return [msg({ mediaId: "720000000001", phone: "917000000001", ts: new Date(quiet - 3_600_000).toISOString() })]; };
  const base = (o: { db: D1Database }, now: number) => ({ ...deps({ fetchImpl: fakeFetch().impl, db: async () => o.db, now: () => now }), messages });

  const empty = await openDb();
  const o = await openDb();
  const p = await openDb();
  if (!empty || !o || !p) return t.skip("node:sqlite unavailable");
  assert.deepEqual(await runReportRetry({ startedAt: quiet, externalUsed: 0 }, base(empty, quiet)), { ran: false, why: "idle", pending: 0 });
  assert.equal(reads, 0, "nothing pending: the Messages tab is not read");

  // A save still in flight is not a miss yet.
  insertPending(empty.sqlite, { mediaId: "720000000009", kind: "pending:started", at: quiet - 10_000 });
  assert.equal((await runReportRetry({ startedAt: quiet, externalUsed: 0 }, base(empty, quiet))).why, "idle");

  insertPending(o.sqlite, { mediaId: "720000000001", kind: "pending:media_download_failed", at: quiet - 3_000_000, receivedAt: quiet - 3_600_000 });
  const ran = await runReportRetry({ startedAt: quiet, externalUsed: 0 }, base(o, quiet));
  assert.deepEqual(ran, { ran: true, why: "pending", pending: 1, saved: 1, skipped: 0, remaining: 0 });
  assert.equal((await runReportRetry({ startedAt: quiet, externalUsed: 0 }, base(o, quiet))).why, "idle", "saved: nothing left to do");

  // The sweep: the top of every sixth hour, UTC, even with nothing pending.
  const sweep = await runReportRetry({ startedAt: NOW, externalUsed: 0 }, base(empty, NOW));
  assert.equal(sweep.ran && sweep.why, "sweep");

  // The Meta resends already spent the subrequests: nothing starts.
  insertPending(p.sqlite, { mediaId: "720000000001", kind: "pending:timeout", at: quiet - 3_000_000, receivedAt: quiet - 3_600_000 });
  assert.equal((await runReportRetry({ startedAt: quiet, externalUsed: 60 }, base(p, quiet))).why, "no_budget");
  // The meta-retry part already used most of the run's time: nothing starts, it stays pending.
  const late = await runReportRetry({ startedAt: quiet - (REPORT_RETRY_BUDGET_MS - MIN_DOWNLOAD_START_MS + 1), externalUsed: 0 }, base(p, quiet));
  assert.deepEqual(late, { ran: true, why: "pending", pending: 1, saved: 0, skipped: 0, remaining: 1 });

  assert.deepEqual(await runReportRetry({ startedAt: quiet, externalUsed: 0 }, { db: async () => null }), { ran: false, why: "no_ledger", pending: 0 });
});

test("reportRetryCap and isSweepRun", () => {
  assert.equal(reportRetryCap(0), BACKFILL_BATCH);
  assert.equal(reportRetryCap(8), BACKFILL_BATCH, "a full Meta batch still leaves room for a full report batch");
  assert.equal(reportRetryCap(20), 5);
  assert.equal(reportRetryCap(41), 0);
  assert.equal(reportRetryCap(500), 0);
  const at = (hhmm: string) => Date.parse(`2026-11-10T${hhmm}:00Z`);
  assert.deepEqual(
    ["00:00", "00:14", "00:15", "03:00", "06:05", "12:00", "18:59", "23:00"].map((h) => isSweepRun(at(h))),
    [true, true, false, false, true, true, false, false],
  );
});

// ── the index, for the CRM ──────────────────────────────────────────────────

test("listReports: every row, saved, pending or skipped, oldest written first, by her hash only", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  let clock = NOW;
  const at = () => clock;
  await saveReportFromWhatsApp(input(), deps({ fetchImpl: fakeFetch().impl, db: async () => o.db, now: at }));
  clock += 1_000;
  await saveReportFromWhatsApp(input({ mediaId: "880011223350" }), deps({ fetchImpl: fakeFetch({ meta: () => new Response("{}", { status: 500 }) }).impl, db: async () => o.db, now: at }));
  clock += 1_000;
  await saveReportFromWhatsApp(input({ mediaId: "880011223351" }), deps({ fetchImpl: fakeFetch({ meta: () => new Response("{}", { status: 404 }) }).impl, db: async () => o.db, now: at }));
  insert(o.sqlite, { mediaId: "100000000001", phoneKey: "k", url: "https://d/old", at: NOW - DAY }); // from before 0015

  const all = await listReports({ since: 0, limit: 100 }, { db: async () => o.db });
  assert.deepEqual(all?.map((r) => [r.mediaId, r.status]), [
    ["100000000001", "saved"], [MEDIA_ID, "saved"], ["880011223350", "pending:media_lookup_failed"], ["880011223351", "skip:media_expired"],
  ]);
  assert.deepEqual(all![1], {
    mediaId: MEDIA_ID, phoneKey: await hashKey("p:9876543210"), fileName: "Report · 2026-11-10 · photo.jpg", mime: "image/jpeg",
    receivedAt: Date.parse("2026-11-09T20:00:00Z"), messageId: "wamid.ABC", driveFileId: `F_wa${MEDIA_ID}`,
    driveUrl: `https://drive.google.com/file/d/F_wa${MEDIA_ID}/view`, folderId: null, status: "saved", savedAt: NOW,
  });
  assert.equal(all![0].fileName, null, "a row from before 0015 has no index fields");
  assert.equal(all![2].driveUrl, null);

  assert.deepEqual((await listReports({ since: NOW + 1, limit: 100 }, { db: async () => o.db }))?.map((r) => r.mediaId), ["880011223350", "880011223351"]);
  assert.deepEqual((await listReports({ since: 0, limit: 2 }, { db: async () => o.db }))?.map((r) => r.mediaId), ["100000000001", MEDIA_ID]);
  for (const raw of ["9876543210", "98765", "43210", "Meera", "Meeru"]) assert.ok(!JSON.stringify(all).includes(raw), `index contains ${raw}`);
  assert.equal(await listReports({ since: 0, limit: 10 }, { db: async () => null }), null, "off Cloudflare");
});

// ── wiring ──────────────────────────────────────────────────────────────────

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("GET /api/admin/reports: the save-report guard, word for word, and reads only", () => {
  const guard = /  if \(!checkAdminKey\(req\)\) \{\n[^\n]*\n  \}/.exec(src("app/api/admin/save-report/route.ts"))?.[0];
  assert.ok(guard, "save-report's guard moved: update this test");
  const route = src("app/api/admin/reports/route.ts");
  assert.ok(route.includes(guard), "the same admin-key check as every other /api/admin route");
  assert.match(route, /import \{ checkAdminKey \} from "\.\.\/_lib";/);
  assert.ok(route.indexOf(guard) < route.indexOf("listReports({"), "the check comes before any read");
  assert.match(route, /export async function GET\(/);
  assert.doesNotMatch(route, /export async function (POST|PUT|PATCH|DELETE)/);
  assert.doesNotMatch(route, /\b(INSERT|UPDATE|DELETE FROM)\b/);
});

test("/api/cron/meta-retry runs the report retry job last, never on a dry run, and its answer is unchanged", () => {
  const route = src("app/api/cron/meta-retry/route.ts");
  // Since SEC-06 the calls the lead write just made (lib/lead-outbox-run.ts)
  // are counted against the same allowance.
  const call = route.indexOf("await runReportRetry({ startedAt, externalUsed: run.due + stampCalls + outbox.externalCalls }, { db: async () => db })");
  assert.ok(call > 0, "the job is called with the run's start, its Meta calls and the lead write's calls");
  assert.ok(call > route.indexOf("await runLeadOutbox("), "after the lead write");
  assert.ok(call > route.indexOf("await purgeBookingHints(db, Date.now())"), "after the Meta resends and the purge");
  assert.ok(route.lastIndexOf("if (!dryRun) {", call) > route.indexOf("await purgeBookingHints("), "only when not a dry run");
  assert.ok(route.indexOf("const startedAt = Date.now();") < route.indexOf("checkAdminKey(req)"), "the clock starts with the request");
  assert.match(route, /return NextResponse\.json\(\{ ok: true, dryRun, \.\.\.run, hintsPurged \}\);/);
  // First of the routes on that trigger (the ThyroWell invite job follows it).
  assert.match(src("custom-worker.js"), /"\*\/15 \* \* \* \*": \["\/api\/cron\/meta-retry"/, "the 15-minute trigger it rides on");
});

test("the cron: a file over its 10 MB ceiling becomes a final skip, never a pending row it retries forever", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  const f = sized(RETRY_MAX_FILE_BYTES + 1);
  const r = await saveReportFromWhatsApp(input({ path: "retry" }), deps({ fetchImpl: f.impl, db: async () => o.db }));
  assert.equal(!r.saved && r.reason, "too_large");
  assert.equal(rows(o.sqlite)[0]?.kind, "skip:too_large");
  // The webhook still defers what is over its own 8 MB.
  const w = await openDb();
  if (!w) return;
  const r2 = await saveReportFromWhatsApp(input(), deps({ fetchImpl: sized(WEBHOOK_MAX_FILE_BYTES + 1).impl, db: async () => w.db }));
  assert.equal(!r2.saved && r2.reason, "deferred_large");
});

test("the cron takes the newest reports first, so one stuck file never holds back the rest", () => {
  const messages = [
    msg({ mediaId: "720000000001", phone: "919876543210", ts: ago(5) }),
    msg({ mediaId: "720000000002", phone: "919876543210", ts: ago(1) }),
    msg({ mediaId: "720000000003", phone: "919876543210", ts: ago(0, 1) }),
  ];
  const base = { messages, leads: LEADS, finished: new Set<string>(), now: NOW, cap: 2 };
  assert.deepEqual(planBackfill(base).batch.map((b) => b.mediaId), ["720000000001", "720000000002"], "the button: oldest first");
  assert.deepEqual(planBackfill({ ...base, newestFirst: true }).batch.map((b) => b.mediaId), ["720000000003", "720000000002"]);
});

test("a pending row whose message is not in the Messages tab is retired after an hour, so idle runs stay idle", async (t) => {
  const o = await openDb();
  if (!o) return t.skip("node:sqlite unavailable");
  insertPending(o.sqlite, { mediaId: "730000000001", kind: "pending:timeout", at: NOW - 2 * 3_600_000 });      // not in the tab, old
  insertPending(o.sqlite, { mediaId: "730000000002", kind: "pending:timeout", at: NOW - 10 * 60_000 });        // not in the tab, recent
  await backfillReports({ ...deps({ fetchImpl: fakeFetch().impl, db: async () => o.db }), messages: async () => [] });
  const byId = Object.fromEntries(rows(o.sqlite).map((x) => [x?.media_id, x?.kind]));
  assert.equal(byId["730000000001"], "skip:not_in_messages");
  assert.equal(byId["730000000002"], "pending:timeout", "an hour's grace for a tab write that lags");
});
