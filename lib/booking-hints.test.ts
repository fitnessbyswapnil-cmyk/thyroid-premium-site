/**
 * lib/booking-hints.ts: her own IP and user agent, saved by /api/quiz-lead and
 * read back by /api/cal-webhook for the server Schedule (2-Dec-2026).
 *
 * The SQL runs for real on node:sqlite behind a small D1 adapter, the way
 * lib/booking-state.test.ts does it. Every test below is a way the hint could
 * leak a stale or wrong value into Meta, keep personal data too long, or stop
 * a Schedule from being sent.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BOOKING_HINTS_DDL,
  HINT_MAX_AGE_MS,
  cleanFbc,
  cleanFbp,
  cleanIp,
  cleanUa,
  describeHint,
  firstSignal,
  isHintLeadId,
  purgeBookingHints,
  readBookingHint,
  saveBookingHint,
} from "./booking-hints.ts";
import type { D1Database, D1PreparedStatement } from "./ledger.ts";

const src = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

const NOW = Date.parse("2026-12-02T14:15:00.000Z");
const LEAD = "dq_1796220933529_ixdcsg";
const FBC = "fb.1.1796220900000.IwAR3xYzAbCdEf_aem_Qw12";
const FBP = "fb.1.1796220800000.1234567890";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

// ── D1 on node:sqlite ────────────────────────────────────────────────────────

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? ({ ...(r as object) } as Record<string, unknown>) : null);

async function openDb() {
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
        // DDL and DELETE return no rows; run them rather than ask for rows.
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
  const db: D1Database = {
    prepare,
    async batch<T>(statements: D1PreparedStatement[]) {
      const out: { results: T[] }[] = [];
      for (const s of statements) out.push(await s.all<T>());
      return out;
    },
  };
  const rows = () => sqlite.prepare("SELECT lead_id, ip, ua, fbc, fbp, at FROM booking_hints ORDER BY lead_id").all().map(plain);
  return { db, sqlite, rows };
}

// ── Save, then read ──────────────────────────────────────────────────────────

test("a hint saved at the quiz is read back at the booking", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  assert.equal(await saveBookingHint(h.db, { leadId: LEAD, ip: "203.0.113.7", ua: UA, fbc: FBC, fbp: FBP, at: NOW }), true);
  assert.deepEqual(await readBookingHint(h.db, LEAD, NOW + 60_000), { ip: "203.0.113.7", ua: UA, fbc: FBC, fbp: FBP });
  assert.equal(describeHint(await readBookingHint(h.db, LEAD, NOW)), "ip+ua+fbc+fbp");
});

test("a second quiz post for the same lead replaces the hint, never duplicates it", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  await saveBookingHint(h.db, { leadId: LEAD, ip: "203.0.113.7", ua: UA, at: NOW });
  await saveBookingHint(h.db, { leadId: LEAD, ip: "2001:db8::1", ua: UA, at: NOW + 1000 });
  assert.equal(h.rows().length, 1);
  assert.equal((await readBookingHint(h.db, LEAD, NOW + 2000))?.ip, "2001:db8::1");
});

test("a later post without her click id keeps the one she arrived with; newer values still win", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  await saveBookingHint(h.db, { leadId: LEAD, ip: "203.0.113.7", ua: UA, fbc: FBC, fbp: FBP, at: NOW });
  // The gate's Back button resubmits: same lead, new IP, no fbc/fbp this time.
  await saveBookingHint(h.db, { leadId: LEAD, ip: "203.0.113.99", ua: UA, at: NOW + 60_000 });
  assert.deepEqual(await readBookingHint(h.db, LEAD, NOW + 61_000), { ip: "203.0.113.99", ua: UA, fbc: FBC, fbp: FBP });
  const NEW_FBC = "fb.1.1796221000000.IwARnewerClick";
  await saveBookingHint(h.db, { leadId: LEAD, ua: UA, fbc: NEW_FBC, at: NOW + 120_000 });
  const after = await readBookingHint(h.db, LEAD, NOW + 121_000);
  assert.equal(after?.fbc, NEW_FBC, "a newer click id replaces the old one");
  assert.equal(after?.ip, "203.0.113.99", "an empty IP keeps the earlier one");
  assert.equal(h.rows().length, 1);
});

test("a booking more than 7 days after the quiz gets no hint", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  await saveBookingHint(h.db, { leadId: LEAD, ip: "203.0.113.7", ua: UA, at: NOW });
  assert.notEqual(await readBookingHint(h.db, LEAD, NOW + HINT_MAX_AGE_MS - 1), null, "still inside the week");
  assert.equal(await readBookingHint(h.db, LEAD, NOW + HINT_MAX_AGE_MS + 1), null, "a week and a moment later");
});

test("PRIVACY: every save deletes rows older than 7 days", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  await saveBookingHint(h.db, { leadId: "dq_1790000000000_old111", ip: "203.0.113.9", ua: UA, at: NOW - HINT_MAX_AGE_MS - 1 });
  await saveBookingHint(h.db, { leadId: "dq_1795000000000_mid222", ip: "203.0.113.8", ua: UA, at: NOW - 1000 });
  await saveBookingHint(h.db, { leadId: LEAD, ip: "203.0.113.7", ua: UA, at: NOW });
  assert.deepEqual(h.rows().map((r) => r!.lead_id), ["dq_1795000000000_mid222", LEAD]);
});

// ── What is stored ───────────────────────────────────────────────────────────

test("only the exact ids the two booking paths mint are accepted (dq_/sched_, 13-digit ms, 1-6 base-36)", async (t) => {
  for (const ok of ["dq_1796220933529_ixdcsg", "sched_1796220933529_a1b2c3", "dq_1796220933529_x"]) assert.ok(isHintLeadId(ok), ok);
  for (const bad of ["", "9876543210", "dq_abc_ixdcsg", "DQ_1796220933529_ixdcsg", "dq_1796220933529_ixd csg", "dq_1796220933529_ixdcsgx", `dq_1796220933529_${"a".repeat(60)}`, "lead_1796220933_2jpd", "u_1796220933529_abcdefgh", "dq_1796220933529_ab'; DROP TABLE x"]) {
    assert.ok(!isHintLeadId(bad), bad);
  }
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  assert.equal(await saveBookingHint(h.db, { leadId: "9876543210", ip: "203.0.113.7", ua: UA, at: NOW }), false);
  assert.equal(await readBookingHint(h.db, "9876543210", NOW), null);
});

test("an IP that is not a plain IPv4 or IPv6 address is not kept", () => {
  assert.equal(cleanIp("203.0.113.7"), "203.0.113.7");
  assert.equal(cleanIp(" 2001:db8::1 "), "2001:db8::1");
  assert.equal(cleanIp("::ffff:203.0.113.7"), "::ffff:203.0.113.7");
  for (const bad of ["", "999.1.1.1", "203.0.113.7, 10.0.0.1", "localhost", "203.0.113", "<script>", "a".repeat(60) + ":"]) {
    assert.equal(cleanIp(bad), null, bad);
  }
});

test("the user agent is cut to 512 characters; an empty one is not kept", async (t) => {
  assert.equal(cleanUa("x".repeat(900))?.length, 512);
  assert.equal(cleanUa("   "), null);
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  await saveBookingHint(h.db, { leadId: LEAD, ip: "203.0.113.7", ua: "y".repeat(900), at: NOW });
  assert.equal((await readBookingHint(h.db, LEAD, NOW))?.ua?.length, 512);
});

test("a hint with neither a usable IP nor a user agent is not written", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  assert.equal(await saveBookingHint(h.db, { leadId: LEAD, ip: "not-an-ip", ua: "", at: NOW }), false);
  assert.equal(await readBookingHint(h.db, LEAD, NOW), null);
});

test("only the IP, or only the user agent, is still a useful hint", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  await saveBookingHint(h.db, { leadId: LEAD, ip: "", ua: UA, at: NOW });
  assert.deepEqual(await readBookingHint(h.db, LEAD, NOW), { ip: null, ua: UA, fbc: null, fbp: null });
  assert.equal(describeHint(await readBookingHint(h.db, LEAD, NOW)), "ua");
  await saveBookingHint(h.db, { leadId: "sched_1796220933529_a1b2c3", fbp: FBP, at: NOW });
  assert.deepEqual(await readBookingHint(h.db, "sched_1796220933529_a1b2c3", NOW), { ip: null, ua: null, fbc: null, fbp: FBP }, "fbp alone is worth keeping too");
});

// ── fbc / fbp: Meta's format only, and a fallback only ──────────────────────

test("fbc and fbp are kept only in Meta's own cookie format", () => {
  assert.equal(cleanFbc(FBC), FBC);
  assert.equal(cleanFbp(FBP), FBP);
  for (const last of ["AQ", "AQECAQMB"]) {
    assert.equal(cleanFbc(`${FBC}.${last}`), `${FBC}.${last}`, "with the part Meta's pixel script adds");
    assert.equal(cleanFbp(`${FBP}.${last}`), `${FBP}.${last}`);
  }
  for (const bad of ["", "IwAR3xYzAbCdEf", "fb.1.IwAR3x", "fb.1.123.IwAR", "fb.12.1796220900000.x", "fb.1.1796220900000.has space", "fb.1.1796220900000.<script>"]) {
    assert.equal(cleanFbc(bad), null, bad);
    assert.equal(cleanFbp(bad), null, bad);
  }
  assert.equal(cleanFbc(`fb.1.1796220900000.${"a".repeat(240)}`), null, "fbc over 256 characters");
  assert.equal(cleanFbp(`fb.1.1796220900000.${"1".repeat(110)}`), null, "fbp over 128 characters");
});

test("a malformed fbc/fbp is dropped at save, the rest of the hint is still kept", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  await saveBookingHint(h.db, { leadId: LEAD, ip: "203.0.113.7", ua: UA, fbc: "garbage", fbp: "fb.1.x.y", at: NOW });
  assert.deepEqual(await readBookingHint(h.db, LEAD, NOW), { ip: "203.0.113.7", ua: UA, fbc: null, fbp: null });
});

test("the fallback order: booking metadata wins, then the request cookie, and the hint only fills a gap", () => {
  const META = "fb.1.1796220999000.FromCalMetadata";
  const COOKIE = "fb.1.1796220998000.FromRequestCookie";
  assert.deepEqual(firstSignal(["metadata", META], ["cookie", COOKIE], ["hint", FBC]), { value: META, source: "metadata" });
  assert.deepEqual(firstSignal(["metadata", ""], ["cookie", COOKIE], ["hint", FBC]), { value: COOKIE, source: "cookie" });
  assert.deepEqual(firstSignal(["metadata", ""], ["cookie", ""], ["hint", FBC]), { value: FBC, source: "hint" });
  assert.deepEqual(firstSignal(["metadata", "  "], ["cookie", undefined], ["hint", null]), { value: "", source: "none" });
});

test("Schedule reads fbc/fbp as metadata, then cookie, then hint, and the user data uses those picks", () => {
  assert.match(CAL, /const fbcPick = firstSignal\(\['metadata', metaValue\(metadata, 'fbc'\)\], \['cookie', opts\.cookie\?\.\('_fbc'\)\], \['hint', hint\?\.fbc\]\)/);
  assert.match(CAL, /const fbpPick = firstSignal\(\['metadata', metaValue\(metadata, 'fbp'\)\], \['cookie', opts\.cookie\?\.\('_fbp'\)\], \['hint', hint\?\.fbp\]\)/);
  assert.match(CAL_ROUTE, /await sendSchedule\(payload, \{ cookie: \(cookieName\) => getCookieFromReq\(req, cookieName\) \}\)/, "the cookies are the webhook request's");
  assert.match(CAL, /const fbc = fbcPick\.value\s+const fbp = fbpPick\.value/);
  const read = CAL.indexOf("const hint = await readBookingHint(");
  assert.ok(read > 0 && read < CAL.indexOf("const fbcPick = "), "the hint is read before the picks");
  assert.equal(CAL.split("readBookingHint(").length - 1, 1, "read once per booking");
});

test("PRIVACY: an id that could carry a phone number is never accepted, whatever its prefix", async (t) => {
  for (const phoneLike of ["ph_9876543210_x", "dq_9876543210_x", "sched_9876543210_ab", "dq_919876543210_ab", "dq_09876543210_ab", "dq_+919876543210_ab", "9876543210", "dq_98765432101_x"]) {
    assert.ok(!isHintLeadId(phoneLike), phoneLike);
  }
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  assert.equal(await saveBookingHint(h.db, { leadId: "ph_9876543210_x", ip: "203.0.113.7", ua: UA, at: NOW }), false);
  assert.equal(await readBookingHint(h.db, "ph_9876543210_x", NOW), null);
});

// ── The scheduled purge: the 7-day limit holds with no quiz coming in ───────

test("PRIVACY: the cron purge deletes hints older than 7 days and keeps newer ones", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  await saveBookingHint(h.db, { leadId: "dq_1790000000000_old111", ip: "203.0.113.9", ua: UA, at: NOW - 10 * 86_400_000 });
  await saveBookingHint(h.db, { leadId: "dq_1795000000000_mid222", ip: "203.0.113.8", ua: UA, at: NOW - 6 * 86_400_000 });
  await saveBookingHint(h.db, { leadId: LEAD, ip: "203.0.113.7", ua: UA, at: NOW - 1000 });
  // Weeks pass with no quiz at all: only the cron runs.
  const later = NOW + 2 * 86_400_000;
  assert.equal(await purgeBookingHints(h.db, later), 1, "the 6-day-old hint is now 8 days old");
  assert.deepEqual(h.rows().map((r) => r!.lead_id), [LEAD]);
  assert.equal(await purgeBookingHints(h.db, later), 0, "nothing left to delete");
});

test("the cron purge is best-effort: 0 before the table exists, null on an error or a hang, never a throw", async (t) => {
  assert.equal(await purgeBookingHints(null, NOW), null);
  const h = await openDb();
  if (h) assert.equal(await purgeBookingHints(h.db, NOW), 0, "no table yet is not a failure");
  else t.diagnostic("node:sqlite unavailable; skipped the no-table case");
  const throwing: D1Database = {
    prepare: () => {
      throw new Error("D1_ERROR: boom");
    },
    batch: async () => [],
  };
  assert.equal(await purgeBookingHints(throwing, NOW), null);
  const never = new Promise<never>(() => {});
  const hanging: D1Database = {
    prepare: () => {
      const stmt: D1PreparedStatement = { bind: () => stmt, first: () => never, all: () => never, run: () => never };
      return stmt;
    },
    batch: () => never,
  };
  assert.equal(await purgeBookingHints(hanging, NOW), null);
});

test("/api/cron/meta-retry (every 15 minutes) runs the purge, after the retries, never on a dry run", () => {
  const RETRY = src("app/api/cron/meta-retry/route.ts");
  const call = RETRY.indexOf("const hintsPurged = dryRun ? null : await purgeBookingHints(db, Date.now());");
  // The retry loop itself lives in lib/meta-retry-run.ts (runMetaRetry, PR #227).
  assert.ok(call > RETRY.indexOf("await runMetaRetry("), "after the retry run");
  assert.ok(RETRY.indexOf("await runMetaRetry(") > 0, "the run is called");
  assert.ok(call > RETRY.indexOf("if (!db) {"), "only with a ledger binding");
  assert.match(RETRY, /return NextResponse\.json\(\{ ok: true, dryRun, \.\.\.run, hintsPurged \}\);/);
  assert.match(src("wrangler.jsonc"), /"\*\/15 \* \* \* \*"/);
  // First of the routes on that trigger (the ThyroWell invite job follows it).
  assert.match(src("custom-worker.js"), /"\*\/15 \* \* \* \*": \["\/api\/cron\/meta-retry"/);
});

// ── Fail-open ────────────────────────────────────────────────────────────────

test("no ledger binding: nothing saved, no hint, nothing thrown", async () => {
  assert.equal(await saveBookingHint(null, { leadId: LEAD, ip: "203.0.113.7", ua: UA, at: NOW }), false);
  assert.equal(await readBookingHint(null, LEAD, NOW), null);
  assert.equal(describeHint(null), "none");
});

test("a read before the table exists finds nothing and does not throw (it never creates the table)", async (t) => {
  const h = await openDb();
  if (!h) return t.skip("node:sqlite unavailable");
  assert.equal(await readBookingHint(h.db, LEAD, NOW), null);
  assert.throws(() => h.rows(), /no such table/, "the read path must not have created it");
});

test("a D1 error or a hang: false / null within the timeout, never a throw", async () => {
  const throwing: D1Database = {
    prepare: () => {
      throw new Error("D1_ERROR: boom");
    },
    batch: async () => {
      throw new Error("D1_ERROR: boom");
    },
  };
  assert.equal(await saveBookingHint(throwing, { leadId: LEAD, ip: "203.0.113.7", ua: UA, at: NOW }), false);
  assert.equal(await readBookingHint(throwing, LEAD, NOW), null);

  const never = new Promise<never>(() => {});
  const hanging: D1Database = {
    prepare: () => {
      const stmt: D1PreparedStatement = {
        bind: () => stmt,
        first: () => never,
        all: () => never,
        run: () => never,
      };
      return stmt;
    },
    batch: () => never,
  };
  const t0 = Date.now();
  assert.equal(await readBookingHint(hanging, LEAD, NOW), null);
  assert.equal(await saveBookingHint(hanging, { leadId: LEAD, ip: "203.0.113.7", ua: UA, at: NOW }), false);
  assert.ok(Date.now() - t0 < 5000, "both gave up on the 2 s timeout");
});

// ── Schema record ────────────────────────────────────────────────────────────

test("the lazy DDL and migrations/0012 describe the same table", () => {
  const norm = (s: string) =>
    s.replace(/--.*$/gm, "").replace(/\s+/g, " ").replace(/\s*([(),;])\s*/g, "$1").trim().replace(/;$/, "");
  assert.equal(norm(BOOKING_HINTS_DDL.join(";")), norm(src("migrations/0012_booking_hints.sql")));
  assert.match(src("migrations/0012_booking_hints.sql"), /Apply with: npx wrangler d1 migrations apply thyroid-ledger --remote/);
});

// ── Wiring: quiz-lead saves it, cal-webhook uses it ──────────────────────────

const QUIZ = src("app/api/quiz-lead/route.ts");
/** Schedule is built and sent here, for /api/cal-webhook and the five-minute job. */
const CAL = src("lib/fee-schedule.ts");
const CAL_ROUTE = src("app/api/cal-webhook/route.ts");

test("quiz-lead saves the hint only inside the verified after() block, from her own request", () => {
  const fence = QUIZ.lastIndexOf("if (str(payload.phone) && !unverified) {"); // the last: the first is sendToMeta's
  const afterAt = QUIZ.indexOf("after(async () => {", fence);
  const save = QUIZ.indexOf("await saveBookingHint(");
  assert.ok(fence > 0 && afterAt > fence && save > afterAt, "inside the bot-check fence and inside after()");
  assert.equal(QUIZ.split("saveBookingHint(").length - 1, 1, "saved in exactly one place");
  // fbc is the ONE value the route decides at the top of POST (lib/fbc.ts
  // fbcFirstSeen, TRK-07): the same string QuizComplete, Lead and the "FBC"
  // cell carry. The hint no longer builds its own (lib/fbc.test.ts holds the
  // rules; this pins only that the hint uses that value).
  assert.match(QUIZ, /saveBookingHint\(await getLedgerDb\(\), \{ leadId, ip: clientIp, ua: userAgent, fbc, fbp: hintFbp, at: Date\.now\(\) \}\)/);
  assert.doesNotMatch(QUIZ, /hintFbc/, "no second fbc is built for the hint");
  assert.match(QUIZ, /const hintFbp = hintAt\.fbp \|\| cookieFbp;/);
});

test("quiz-lead reads her cookies at the top of POST, guarded; nothing in after() touches the request for the hint", () => {
  const post = QUIZ.indexOf("export async function POST(req: NextRequest) {");
  const fence = QUIZ.lastIndexOf("if (str(payload.phone) && !unverified) {"); // the last: the first is sendToMeta's
  const fbcRead = QUIZ.indexOf('cookieFbc = getCookieFromReq(req, "_fbc");');
  const fbpRead = QUIZ.indexOf('cookieFbp = getCookieFromReq(req, "_fbp");');
  assert.ok(post > 0 && fbcRead > post && fbpRead > post && fbcRead < fence && fbpRead < fence, "read before the response, not in after()");
  const guard = QUIZ.slice(QUIZ.lastIndexOf("try {", fbcRead), fbpRead);
  assert.ok(QUIZ.lastIndexOf("try {", fbcRead) > post && !guard.includes("}"), "inside a try that yields \"\" on a bad Cookie header");
  // The hint block in after(): from after() up to the save, no request access.
  const afterAt = QUIZ.indexOf("after(async () => {", fence);
  const save = QUIZ.indexOf("await saveBookingHint(", afterAt);
  const hintBlock = QUIZ.slice(afterAt, QUIZ.indexOf("\n", save));
  assert.doesNotMatch(hintBlock, /\breq\b/, "no req.* / getCookieFromReq(req…) inside after() for the hint");
  assert.match(QUIZ, /const clientIp = getClientIp\(req\);/);
  assert.match(QUIZ, /const userAgent = getUserAgent\(req\);/);
});

test("the hint's IP and user agent go on the Schedule", () => {
  const read = CAL.indexOf("readBookingHint(await getLedgerDb(), metaValue(metadata, 'leadId'), Date.now())");
  const build = CAL.indexOf("const userData = buildUserData({", read);
  assert.ok(read > 0 && build > read, "the hint is read before the user data is built");
  const ud = CAL.slice(build, CAL.indexOf("})", build));
  assert.match(ud, /clientIp: hint\?\.ip \|\| undefined,/);
  assert.match(ud, /userAgent: hint\?\.ua \|\| undefined,/);
  const sched = CAL.slice(CAL.indexOf("sendCAPIEvent('Schedule', {"));
  assert.match(sched.slice(0, 200), /\n\s*userData,/, "Schedule sends that user data");
});

test("cal-webhook still never reads Cal.com's own IP or user agent, and logs only which signals arrived", () => {
  for (const s of [CAL, CAL_ROUTE]) assert.doesNotMatch(s, /getClientIp\(|getUserAgent\(/);
  assert.match(CAL, /console\.log\(`\[schedule\] device hint uid=\$\{uid\}: \$\{describeHint\(hint\)\} fbc_from=\$\{fbcPick\.source\} fbp_from=\$\{fbpPick\.source\}`\)/);
  assert.doesNotMatch(CAL, /console\.[a-z]+\([^)]*hint\?\.(ip|ua)/, "the values themselves are never logged");
});
