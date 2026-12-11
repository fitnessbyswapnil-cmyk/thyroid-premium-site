/**
 * lib/metrics.ts — THE ONLY PLACE A BUSINESS METRIC IS DEFINED. PURE.
 *
 * WHY THIS EXISTS. On 13-Sep two screenshots of /admin taken four minutes
 * apart disagreed on everything: Closed 0 vs Won 9, revenue ₹36,485 vs ₹22,897,
 * leads 59 vs 103. Each tab computed its own truth, and neither was right:
 *  - Pipeline called anyone with Paid = Y "won" — three of its nine wins were
 *    ₹299 consultation fees and four had no amount at all.
 *  - Analytics counted every paid row as a ₹299 consultation, including 23 rows
 *    that had paid ₹1, and never saw the ₹20,000 and ₹30,000 programme payments
 *    because nobody had marked them in Today.
 *  - Pipeline read 50 bookings, Today read 100.
 * Today, Pipeline, Analytics and the digest now read these numbers from here
 * and nowhere else. A tab may lay a number out; it may not compute one.
 *
 * ── THE OWNER'S DECISIONS (Swapnil, 14-Sep-2026). Change them only with him. ──
 *
 *  1. REVENUE is programme payments only. ₹299 consultation fees are reported
 *     on their own line and never added into revenue.
 *  2. WON means one payment of ₹15,000 or more, OR a sale marked in Today
 *     ("Closed ₹"). ₹299 fees and ₹2,000-style payments are not wins.
 *  3. DATES are when each thing happened: a lead by her sign-up time, a booking
 *     by when it was MADE, attendance by when the call was, and a win and its
 *     revenue by the date the money changed hands.
 *  4. TEST DATA is his own identity — the addresses in lib/owner-filter, any
 *     name containing "Swapnil", and phone 79878 80954 — and it is excluded
 *     from every number here, not just from one screen.
 *
 * ── DEFINITIONS ─────────────────────────────────────────────────────────────
 *  lead               a distinct woman (by phone, else email) whose FIRST
 *                     Leads-sheet row falls in the window. One woman on three
 *                     rows is one lead.
 *  booked             a Cal.com booking created in the window, whatever became
 *                     of it later.
 *  cancelled          of those bookings, the ones cancelled or rejected.
 *  attended           a call whose slot is in the window and whose recording
 *                     shows her speaking (source: Fathom → Calls sheet).
 *  noShow             a slot in the window, not cancelled, past its grace
 *                     period, inside the dates the recording ingest covers,
 *                     with no attended recording.
 *  attendanceUnknown  the same, but OUTSIDE the stretch the recording ingest
 *                     covers — before its first recording, or more than a day
 *                     after its last. Nobody looked, so it is unknown. NEVER
 *                     counted as a no-show. (14-Sep: all three recordings ever
 *                     ingested were from 29-30 Aug, so every call after that
 *                     with no recording was being called a no-show. The calls
 *                     had not been missed; the recordings had stopped.)
 *  showUpRate         attended ÷ (attended + noShow). Cancelled, upcoming and
 *                     unknown calls are in neither half: a cancellation is not
 *                     a no-show and an unsearched call is not a miss.
 *  won                distinct women with a programme payment dated in window.
 *  revenue            programme money COLLECTED in the window. A sale marked in
 *                     Today on instalments (₹40,000 contracted, ₹20,000 paid
 *                     now) contributes ₹20,000 — "Programme Collected" — never
 *                     the contract value.
 *  contracted         the contract value of those wins ("Programme Value"),
 *                     reported beside revenue, never instead of it.
 *  consultFees        consultation payments dated in window (₹299, or ₹1 charged
 *                     to a real client during a test-mode window), count + ₹.
 *  otherPayments      anything between ₹300 and ₹14,999 — reported, not revenue.
 */
import { canonicalEmail, isOwnerPhone, isOwnerTest } from "./owner-filter.ts";
import { SCORECARD_KEYS, labelFor } from "./scorecard.ts";
import type { LeadAnswers } from "./lead-score-100.ts";

/**
 * One payment of this much or more is programme revenue and a win (decision 2).
 *
 * Since D6 (28-Nov-2026) every Cashfree payment is a programme payment, and
 * /api/cashfree-webhook ADDS each new one to her Paid Amount (lib/payment-row).
 * So ₹15,000 + ₹5,000 reads as ₹20,000 here, in either order.
 *
 * OPEN for the owner (PR #194 review, 28-Nov-2026), and unchanged until he
 * answers: a ₹5,000 `thyroid`-form payment ON ITS OWN is still "other
 * payments", neither revenue nor a win, until her total reaches ₹15,000 or he
 * marks the sale in Today. This rule is from 14-Sep, before D6. Counting a lone
 * part-payment as revenue would also count the ₹2,000–₹12,000 form payments
 * from before D6, which sit in the same column with nothing to tell them
 * apart. Change it only with him.
 */
export const PROGRAMME_MIN_AMOUNT = 15000;
/**
 * ₹299 and under: the "₹299 fees" line, never revenue, never a win. Since D6
 * no consultation fee is charged, so a new payment this small can only be a
 * ₹1 test form (deactivated under D1) or a leftover ₹299 API order. On her row
 * a stored amount this small is replaced by her next payment, not added to
 * (lib/payment-row), so a fee never folds into programme money.
 */
export const CONSULT_MAX_AMOUNT = 299;
/** A slot this many minutes past its start, with no recording, may be judged. */
export const NO_SHOW_GRACE_MIN = 90;
/**
 * How long after the LAST ingested recording a call can still be judged.
 * Fathom delivers within hours; past this, a missing recording more likely
 * means ingest has stopped than that she did not come.
 */
export const INGEST_GRACE_MS = 86_400_000;

// His own test phone(s) live in lib/owner-filter (BUILT_IN_OWNER_PHONES, plus
// OWNER_TEST_PHONES), shared with the Meta senders so both read one list.

// ── Inputs ──────────────────────────────────────────────────────────────────

/** One row of the Leads sheet, already read by header name. */
export type LeadRecord = {
  row: number;
  /** "Lead ID" as the row holds it. With `phone` it says whose row `row` is (lib/mark-identity). Optional so fixtures stay small. */
  leadId?: string;
  createdAt: string;
  name: string;
  phone: string;
  email: string;
  paid: boolean;
  paidAmount: number | null;
  paidAt: string;
  /** "Closed ₹" — a programme sale marked in Today. */
  closedAmt: number | null;
  /** "Programme Value" — the contract, written when a sale is marked. */
  programmeValue: number | null;
  /** "Programme Collected" — what was actually paid of it so far. */
  programmeCollected: number | null;
  /** "Programme Closed At" — when that sale's money moved. */
  closedAt: string;
  /** Extra columns the Pipeline cards and the action list read. Optional so
   *  fixtures stay small. */
  city?: string;
  /** "Lead Score" — quiz score, used for the abandoned-checkout nudge. */
  leadScore?: number | null;
  /** "Thyroid Score" — the 0-100 score her result screen showed her (lib/decode-resume storedPatternScore). Shown on the desk only. */
  thyroidScore?: number | null;
  /** "UTM Content" — the ad that brought her, as the row holds it. Read only by outcomesByAd. */
  adId?: string;
  /** Her quiz answers by header name (lib/lead-score-100): only for the desk's Lead score; never sent anywhere. */
  answers?: LeadAnswers;
};

export type BookingRecord = {
  uid: string;
  createdAt: string;
  startAt: string;
  cancelled: boolean;
  name: string;
  email: string;
  phone: string;
  /** Her Cal.com qualifying answers — they exist nowhere else. */
  answers?: Record<string, unknown>;
};

export type CallRecord = {
  bookingUid: string;
  occurredAt: string;
  /** null when the recording has not been judged. */
  attended: boolean | null;
  /** check key → passed. null when the call was never scored. */
  scorecard: Record<string, boolean> | null;
  /** Rupee figure said out loud on the call; null when no price was named. */
  pricePitched?: number | null;
  discountOffered?: boolean;
  /** Transcript SIGNAL that money moved on the call. Never proof of payment. */
  moneyMovedOnCall?: boolean;
  /** The full Calls-sheet row, for the Pipeline card. Not read by any metric. */
  detail?: Record<string, string>;
};

/** One WhatsApp message, reduced to what the action list needs. */
export type MessageEvent = {
  /** Last 10 digits. */
  phone: string;
  at: string;
  dir: "in" | "out";
  /** A message typed by a person — not a "[template]" send or a delivery failure. */
  manual: boolean;
  mediaType: string;
};

export type Dataset = {
  leads: LeadRecord[];
  bookings: BookingRecord[];
  calls: CallRecord[];
  /** Absent in older fixtures; the action list then treats nobody as messaged. */
  messages?: MessageEvent[];
};

/** Half-open [from, to). from = null means all time. */
export type Window = { from: number | null; to: number };

// ── Identity ────────────────────────────────────────────────────────────────

export const phoneKey = (p: string): string => String(p ?? "").replace(/\D/g, "").slice(-10);

/**
 * Test data that is not his own identity but is plainly not a prospect
 * (owner's rule, 14-Sep-2026: "wherever you get the test keyword, it's not part
 * of the programme"). Rows like "GTMVerify Test" at gtmverify@test.com and
 * "Test User" on 9876543210 were sitting in the Today queue as "Paid, no slot
 * chosen".
 *  - the WORD "test" in her name ("Test User", "GTMVerify Test"). A whole word,
 *    and the name only (OPS-04): matched anywhere, and in the email as well, it
 *    also caught any name or address that merely contains those four letters;
 *  - a placeholder domain: example.com / test.com and their .org/.net/.in;
 *  - a dummy phone: one digit repeated (9999999999), or 9876543210 / 1234567890.
 * CRM-side only. Meta tracking does not use this rule and is unchanged.
 */
const TEST_WORD = /\btest\b/i;
const PLACEHOLDER_DOMAIN = /@(?:[\w-]+\.)*(?:example|test)\.(?:com|org|net|in)$/i;
const DUMMY_PHONES = new Set(["9876543210", "1234567890", "0123456789"]);

/** Why a record is left out of every number. */
export type TestRule = "own_identity" | "name_word" | "placeholder_domain" | "dummy_phone";

/** The words the Analytics list shows beside each hidden row. */
export const TEST_RULE_LABEL: Record<TestRule, string> = {
  own_identity: "your own identity",
  name_word: "name contains the word test",
  placeholder_domain: "placeholder email domain",
  dummy_phone: "dummy phone",
};

type Who = { name?: string; email?: string; phone?: string };

/** The placeholder-data rule that matches, or null. Never his own identity. */
function testDataRuleOf(who: Who): Exclude<TestRule, "own_identity"> | null {
  if (TEST_WORD.test(who.name ?? "")) return "name_word";
  if (PLACEHOLDER_DOMAIN.test(String(who.email ?? "").trim())) return "placeholder_domain";
  const p = phoneKey(who.phone ?? "");
  return p.length === 10 && (/^(\d)\1{9}$/.test(p) || DUMMY_PHONES.has(p)) ? "dummy_phone" : null;
}

export function looksLikeTestData(who: Who): boolean {
  return testDataRuleOf(who) !== null;
}

/**
 * The address the payment flow writes when a woman gives no email
 * (the PLACEHOLDER_EMAIL constant the payment routes share). It is on his own domain, so the
 * owner rule would call every such woman a test — and it is shared by all of
 * them, so it must never join two people. Treated as "no email" here.
 */
export const PLACEHOLDER_EMAIL = "noreply@swapnilumbarkarfitness.in";
const realEmail = (e: string | undefined): string => {
  const v = String(e ?? "").trim();
  return v.toLowerCase() === PLACEHOLDER_EMAIL ? "" : v;
};

/**
 * WHICH rule calls this record a test, or null for a real woman. The order is
 * the order the rules have always been tried in: his own name or address, then
 * the placeholder-data rules, then his own phone.
 */
export function testRuleOf(who: Who): TestRule | null {
  if (isOwnerTest({ name: who.name ?? "", email: realEmail(who.email) })) return "own_identity";
  const data = testDataRuleOf(who);
  if (data) return data;
  return isOwnerPhone(who.phone) ? "own_identity" : null;
}

/** The one test rule. Every metric, every tab, the queue. */
export function isTestIdentity(who: Who): boolean {
  return testRuleOf(who) !== null;
}

/** One record the test rule left out, with enough to recognise a mistake. */
export type HiddenTestRow = {
  kind: "lead" | "booking";
  /** Leads-sheet row number; null for a Cal.com booking, which has none. */
  row: number | null;
  /** First word of the name only. "" when the record has no name. */
  firstName: string;
  rule: TestRule;
  /** TEST_RULE_LABEL[rule], so the screen prints it and decides nothing. */
  why: string;
};

export type HiddenAsTest = { leads: number; bookings: number; rows: HiddenTestRow[] };

/**
 * Everything the test rule hides, whatever the date range: the two counts are
 * the ones summarize() reports as excludedTestRows, and `rows` is the same
 * records one by one, so a real woman caught by a rule can be seen and named.
 */
export function hiddenAsTestOf(data: Pick<Dataset, "leads" | "bookings">): HiddenAsTest {
  const rows: HiddenTestRow[] = [];
  const first = (name: string) => String(name ?? "").trim().split(/\s+/)[0] ?? "";
  let leads = 0;
  let bookings = 0;
  for (const r of data.leads) {
    const rule = testRuleOf(r);
    if (!rule) continue;
    leads++;
    rows.push({ kind: "lead", row: r.row, firstName: first(r.name), rule, why: TEST_RULE_LABEL[rule] });
  }
  for (const b of data.bookings) {
    const rule = testRuleOf(b);
    if (!rule) continue;
    bookings++;
    rows.push({ kind: "booking", row: null, firstName: first(b.name), rule, why: TEST_RULE_LABEL[rule] });
  }
  return { leads, bookings, rows };
}

/** Who a row or booking belongs to: phone first, then email. "" if neither. */
export function personKey(who: { phone?: string; email?: string }): string {
  const p = phoneKey(who.phone ?? "");
  if (p.length === 10) return `p:${p}`;
  const e = canonicalEmail(realEmail(who.email));
  return e ? `e:${e}` : "";
}

/** Every identity a record carries: its phone and its email, each on its own. */
export function identityKeys(who: { phone?: string; email?: string }): string[] {
  const out: string[] = [];
  const p = phoneKey(who.phone ?? "");
  if (p.length === 10) out.push(`p:${p}`);
  const e = canonicalEmail(realEmail(who.email));
  if (e) out.push(`e:${e}`);
  return out;
}

export type Person = {
  /** Stable id: the smallest identity key in her cluster. */
  id: string;
  /** Every phone and email seen for her. */
  keys: string[];
  name: string;
  email: string;
  phone: string;
  rows: LeadRecord[];
  bookings: BookingRecord[];
};

/**
 * PEOPLE, not rows. One woman is often three sheet rows (quiz, payment, the
 * Cal.com scenario) and two bookings, and those carry her phone on one and her
 * email on another. Anything that shares a phone OR an email is the same
 * person. Test identities are left out entirely.
 *
 * Every per-person number — leads, the funnel, the pipeline, the action list —
 * counts these, so a woman can never be two leads on one tab and one on another.
 */
export function clusterPeople(data: Pick<Dataset, "leads" | "bookings">): Person[] {
  type Rec = { kind: "row"; r: LeadRecord } | { kind: "booking"; b: BookingRecord };
  const recs: Rec[] = [
    ...data.leads.filter((r) => !isTestIdentity(r)).map((r) => ({ kind: "row" as const, r })),
    ...data.bookings.filter((b) => !isTestIdentity(b)).map((b) => ({ kind: "booking" as const, b })),
  ];
  const parent = recs.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const owner = new Map<string, number>();
  recs.forEach((rec, i) => {
    const who = rec.kind === "row" ? rec.r : rec.b;
    for (const k of identityKeys(who)) {
      const j = owner.get(k);
      if (j === undefined) owner.set(k, i);
      else parent[find(i)] = find(j);
    }
  });

  const groups = new Map<number, Rec[]>();
  recs.forEach((rec, i) => {
    // A record with neither a phone nor an email cannot be joined to anyone, so
    // it is a person of its own. These are real: women who finished the quiz
    // and left at the ₹299 step before giving a number (54 rows on 14-Sep).
    // They have always counted as leads, and still do.
    const g = find(i);
    const list = groups.get(g) ?? [];
    list.push(rec);
    groups.set(g, list);
  });

  const people: Person[] = [];
  for (const list of groups.values()) {
    const rows = list.flatMap((x) => (x.kind === "row" ? [x.r] : [])).sort((a, b) => a.row - b.row);
    const bookings = list.flatMap((x) => (x.kind === "booking" ? [x.b] : [])).sort((a, b) => a.startAt.localeCompare(b.startAt));
    const found = [...new Set(list.flatMap((x) => identityKeys(x.kind === "row" ? x.r : x.b)))].sort();
    // No phone or email: a stable stand-in so her stored stage and nurture date
    // still have a key. Sheet rows are append-only and booking uids never change.
    const keys = found.length ? found : [list[0].kind === "row" ? `row:${list[0].r.row}` : `booking:${list[0].b.uid}`];
    // Newest non-empty value wins: the latest row carries the freshest details.
    const latest = <T,>(vals: T[]) => [...vals].reverse().find((v) => !!v) ?? ("" as T);
    const who = [...rows.map((r) => ({ name: r.name, email: realEmail(r.email), phone: r.phone })), ...bookings.map((b) => ({ name: b.name, email: realEmail(b.email), phone: b.phone }))];
    people.push({
      id: keys[0],
      keys,
      name: latest(who.map((w) => w.name)),
      email: latest(who.map((w) => w.email)),
      phone: latest(who.map((w) => phoneKey(w.phone)).filter((p) => p.length === 10)),
      rows,
      bookings,
    });
  }
  return people.sort((a, b) => a.id.localeCompare(b.id));
}

// ── Money ───────────────────────────────────────────────────────────────────

export type PaymentKind = "programme" | "consult" | "other";

export function paymentKind(amount: number | null): PaymentKind {
  // "Paid = Y" with no amount predates the Paid Amount column: those were ₹299.
  if (amount === null) return "consult";
  if (amount >= PROGRAMME_MIN_AMOUNT) return "programme";
  if (amount <= CONSULT_MAX_AMOUNT) return "consult";
  return "other";
}

/** Is THIS row a won programme sale? The card-level twin of `won`. */
export function isWonRow(r: { closedAmt: number | null; paidAmount: number | null; programmeValue?: number | null }): boolean {
  return (r.closedAmt ?? 0) > 0 || (r.programmeValue ?? 0) > 0 || (r.paidAmount ?? 0) >= PROGRAMME_MIN_AMOUNT;
}

export type Payment = {
  person: string;
  name: string;
  kind: PaymentKind;
  /** Money collected. */
  amount: number | null;
  /** Contract value — equals amount except for a sale on instalments. */
  contracted: number | null;
  at: string;
  marked: boolean;
};

/** Every payment in the sheet, de-duplicated per woman. */
export function paymentsOf(leads: LeadRecord[]): Payment[] {
  const seen = new Set<string>();
  const out: Payment[] = [];
  for (const r of leads) {
    if (isTestIdentity(r)) continue;
    const person = personKey(r) || `row:${r.row}`;
    let p: Payment | null = null;
    if ((r.closedAmt ?? 0) > 0 || (r.programmeValue ?? 0) > 0) {
      const contracted = r.programmeValue ?? r.closedAmt;
      p = {
        person, name: r.name, kind: "programme",
        amount: r.programmeCollected ?? r.closedAmt ?? contracted,
        contracted,
        at: r.closedAt || r.paidAt || r.createdAt, marked: true,
      };
    } else if (r.paid || (r.paidAmount ?? 0) > 0) {
      p = { person, name: r.name, kind: paymentKind(r.paidAmount), amount: r.paidAmount, contracted: r.paidAmount, at: r.paidAt || r.createdAt, marked: false };
    }
    if (!p) continue;
    // The same payment is copied onto each of her duplicate rows, and a sale
    // marked in Today rewrites Paid Amount/Paid At to match "Closed ₹". Same
    // woman, same kind, same amount, same minute → one payment.
    const id = `${person}|${p.kind}|${p.amount ?? "?"}|${p.at.slice(0, 16)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(p);
  }
  return out;
}

// ── Attendance ──────────────────────────────────────────────────────────────

export type AttendanceState = "attended" | "no_show" | "unknown" | "upcoming" | "cancelled";

/** The stretch of dates the recording ingest actually covers. */
export type Coverage = { since: string | null; until: string | null };

export function attendanceOf(
  b: { cancelled: boolean; startAt: string },
  call: { attended: boolean | null } | undefined,
  coverage: Coverage,
  now: number,
): AttendanceState {
  if (b.cancelled) return "cancelled";
  if (call && call.attended !== null) return call.attended ? "attended" : "no_show";
  const start = Date.parse(b.startAt);
  if (!Number.isFinite(start) || now - start <= NO_SHOW_GRACE_MIN * 60000) return "upcoming";
  const since = coverage.since ? Date.parse(coverage.since) : NaN;
  const until = coverage.until ? Date.parse(coverage.until) + INGEST_GRACE_MS : NaN;
  const covered = Number.isFinite(since) && Number.isFinite(until) && start >= since && start <= until;
  return covered ? "no_show" : "unknown";
}

/** First and last recording the ingest holds — the edges of "we looked". */
export function coverageOf(calls: CallRecord[]): Coverage {
  let min = Infinity;
  let max = -Infinity;
  for (const c of calls) {
    const t = Date.parse(c.occurredAt);
    if (!Number.isFinite(t)) continue;
    if (t < min) min = t;
    if (t > max) max = t;
  }
  return Number.isFinite(min)
    ? { since: new Date(min).toISOString(), until: new Date(max).toISOString() }
    : { since: null, until: null };
}

// ── Attendance by sheet row ─────────────────────────────────────────────────

/** "Y" she joined a call. "N" a call of hers was recorded as not joined, and none as joined. */
export type RowAttendance = "Y" | "N";

/**
 * ONE ATTENDANCE RECORD: the Calls sheet (OPS-03). Whether a woman joined is
 * what her Calls rows say (the tap on Today, or a recording), found by booking
 * uid and tied to her sheet rows by clusterPeople, the one join. The Leads
 * sheet's "Showed" column was a second record that could disagree with this
 * one. Nothing writes it any more and nothing here reads it.
 *
 * The same bookings summarize() counts: a cancelled booking is left out.
 * Only a RECORDED outcome counts. A call nobody marked gives no answer, even
 * where summarize() would guess a no-show from the recording coverage: that
 * guess is a number on a tile, never a word against one woman.
 */
function attendanceOfPeople(data: Pick<Dataset, "leads" | "bookings" | "calls">): { person: Person; outcome: RowAttendance }[] {
  const callByUid = new Map(data.calls.map((c) => [c.bookingUid, c]));
  const out: { person: Person; outcome: RowAttendance }[] = [];
  for (const person of clusterPeople(data)) {
    let outcome: RowAttendance | null = null;
    for (const b of person.bookings) {
      const call = b.cancelled ? undefined : callByUid.get(b.uid);
      if (!call || call.attended === null) continue;
      if (call.attended) {
        outcome = "Y";
        break;
      }
      outcome = "N";
    }
    if (outcome) out.push({ person, outcome });
  }
  return out;
}

/**
 * Her answer on EVERY Leads-sheet row she has, by row number. What the
 * Analytics lead table and Today's decision-maker figure show as "showed".
 * A row with no entry belongs to a woman with no recorded outcome.
 */
export function attendanceByRow(data: Pick<Dataset, "leads" | "bookings" | "calls">): Map<number, RowAttendance> {
  const out = new Map<number, RowAttendance>();
  for (const { person, outcome } of attendanceOfPeople(data)) {
    for (const r of person.rows) out.set(r.row, outcome);
  }
  return out;
}

// ── Calls without an outcome ────────────────────────────────────────────────

/** How far back Today lists calls to mark, and how many, on an ordinary day. */
export const MARK_WINDOW_DAYS = 14;
export const MARK_LIST_MAX = 20;
/** The furthest the catch-up view reaches (`?markDays=`). */
export const MARK_CATCHUP_MAX_DAYS = 120;

/**
 * Every call whose slot has passed and whose outcome nobody recorded: not a
 * test identity, not cancelled, no Calls row that says she joined or did not.
 * All time, newest first. Today's line "Calls without an outcome" is the
 * length of this list, and its "calls to mark" list is a slice of it, so the
 * line and the list can never be two counts. A call the recording coverage
 * would guess as a no-show is still here: a guess is not a recorded outcome.
 */
export function callsWithoutOutcome(data: Pick<Dataset, "bookings" | "calls">, now: number): BookingRecord[] {
  const coverage = coverageOf(data.calls);
  const judged = new Set(data.calls.filter((c) => c.attended !== null).map((c) => c.bookingUid));
  return data.bookings
    .filter((b) => !isTestIdentity(b) && !b.cancelled && !judged.has(b.uid))
    .filter((b) => attendanceOf(b, undefined, coverage, now) !== "upcoming")
    .sort((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt));
}

export type MarkWindow = { days: number; limit: number | null; catchUp: boolean };

/**
 * Which slice of that list Today shows. Ordinary: the last 14 days, 20 rows.
 * Catch-up (`?markDays=90`): that many days, capped at 120, and every row, so
 * the older calls can be finished in one sitting. Anything that is not a
 * whole number above 14 is the ordinary view.
 */
export function markWindow(raw: string | null | undefined): MarkWindow {
  const n = Number(raw);
  if (!raw || !Number.isInteger(n) || n <= MARK_WINDOW_DAYS) {
    return { days: MARK_WINDOW_DAYS, limit: MARK_LIST_MAX, catchUp: false };
  }
  return { days: Math.min(n, MARK_CATCHUP_MAX_DAYS), limit: null, catchUp: true };
}

/** The calls to mark inside one window, newest first. */
export function callsToMark(unmarked: BookingRecord[], w: MarkWindow, now: number): BookingRecord[] {
  const inWindow = unmarked.filter((b) => now - Date.parse(b.startAt) <= w.days * 86_400_000);
  return w.limit === null ? inWindow : inWindow.slice(0, w.limit);
}

// ── The summary every tab renders ───────────────────────────────────────────

export type Summary = {
  window: { from: string | null; to: string };
  leads: number;
  booked: number;
  cancelled: number;
  attended: number;
  noShow: number;
  attendanceUnknown: number;
  upcoming: number;
  showUpRate: number | null;
  leadToBooked: number | null;
  won: number;
  revenue: number;
  contracted: number;
  /** The programme payments behind `won`/`revenue`, largest first. */
  wins: { name: string; amount: number; at: string }[];
  /** Calls still on the calendar after now — regardless of the window. */
  scheduledAhead: number;
  consultFees: { count: number; amount: number };
  otherPayments: { count: number; amount: number };
  excludedTestRows: { leads: number; bookings: number };
  /** Attendance is only judged inside this stretch. */
  coverage: Coverage;
};

const inWindow = (iso: string, w: Window): boolean => {
  const t = Date.parse(iso);
  return Number.isFinite(t) && (w.from === null || t >= w.from) && t < w.to;
};

export function summarize(data: Dataset, w: Window, now: number = w.to): Summary {
  const testLeads = data.leads.filter((r) => isTestIdentity(r)).length;
  const testBookings = data.bookings.filter((b) => isTestIdentity(b)).length;
  const leads = data.leads.filter((r) => !isTestIdentity(r));
  const bookings = data.bookings.filter((b) => !isTestIdentity(b));

  // One person per woman however many rows and bookings she has
  // (clusterPeople), so Leads here and the Pipeline funnel count the same women.
  const people = clusterPeople({ leads, bookings });
  const personOf = new Map<string, string>();
  for (const p of people) for (const k of p.keys) personOf.set(k, p.id);
  const idOf = (who: { phone?: string; email?: string }, fallback: string) => {
    for (const k of identityKeys(who)) {
      const id = personOf.get(k);
      if (id) return id;
    }
    return fallback;
  };

  // Leads: each woman once, dated by her FIRST sheet row.
  let leadCount = 0;
  for (const p of people) {
    const t = Math.min(...p.rows.map((r) => Date.parse(r.createdAt)).filter(Number.isFinite));
    if (Number.isFinite(t) && (w.from === null || t >= w.from) && t < w.to) leadCount++;
  }

  // Bookings made in the window.
  const made = bookings.filter((b) => inWindow(b.createdAt || b.startAt, w));
  const bookedPeople = new Set(made.map((b) => idOf(b, `b:${b.uid}`)));

  // Attendance for calls whose slot is in the window.
  const coverage = coverageOf(data.calls);
  const callByUid = new Map(data.calls.map((c) => [c.bookingUid, c]));
  const att = { attended: 0, noShow: 0, unknown: 0, upcoming: 0 };
  for (const b of bookings) {
    if (b.cancelled || !inWindow(b.startAt, w)) continue;
    const s = attendanceOf(b, callByUid.get(b.uid), coverage, now);
    if (s === "attended") att.attended++;
    else if (s === "no_show") att.noShow++;
    else if (s === "unknown") att.unknown++;
    else if (s === "upcoming") att.upcoming++;
  }

  // Money, by payment date.
  const pays = paymentsOf(leads).filter((p) => inWindow(p.at, w));
  const programme = pays.filter((p) => p.kind === "programme");
  const consult = pays.filter((p) => p.kind === "consult");
  const other = pays.filter((p) => p.kind === "other");
  const sum = (xs: Payment[]) => xs.reduce((s, p) => s + (p.amount ?? 0), 0);

  return {
    window: { from: w.from === null ? null : new Date(w.from).toISOString(), to: new Date(w.to).toISOString() },
    leads: leadCount,
    booked: made.length,
    cancelled: made.filter((b) => b.cancelled).length,
    attended: att.attended,
    noShow: att.noShow,
    attendanceUnknown: att.unknown,
    upcoming: att.upcoming,
    showUpRate: att.attended + att.noShow > 0 ? att.attended / (att.attended + att.noShow) : null,
    leadToBooked: leadCount > 0 ? bookedPeople.size / leadCount : null,
    won: new Set(programme.map((p) => personOf.get(p.person) ?? p.person)).size,
    revenue: sum(programme),
    contracted: programme.reduce((t, p) => t + (p.contracted ?? p.amount ?? 0), 0),
    wins: programme
      .map((p) => ({ name: p.name || "(no name)", amount: p.amount ?? 0, at: p.at }))
      .sort((a, b) => b.amount - a.amount),
    scheduledAhead: bookings.filter((b) => !b.cancelled && Date.parse(b.startAt) > now).length,
    consultFees: { count: consult.length, amount: sum(consult) },
    otherPayments: { count: other.length, amount: sum(other) },
    excludedTestRows: { leads: testLeads, bookings: testBookings },
    coverage,
  };
}

// ── What each ad brought ────────────────────────────────────────────────────

/** One ad's outcomes in one window. Every count is the rule summarize() uses. */
export type AdOutcome = {
  /** "UTM Content" as her rows hold it. "" for the women whose rows name no ad. */
  key: string;
  /** Women whose first sheet row falls in the window. */
  leads: number;
  /** Cal.com bookings made in the window, whatever became of them. */
  booked: number;
  /** Calls in the window that the Calls sheet says she joined. */
  held: number;
  /** Calls in the window whose time has passed (not cancelled), marked or not. */
  pastCalls: number;
  /** Of those, the ones with an outcome on the Calls sheet, joined or not. */
  markedCalls: number;
  /** Women with a programme payment dated in the window. */
  clients: number;
  /** Programme money collected in the window. */
  revenue: number;
};

/**
 * Leads, bookings, held calls, clients and revenue BY AD, for each window
 * asked for (DATA-02). One list per window, in the order given.
 *
 * WHOSE AD. A woman belongs to the ad on the first of her rows that names one
 * ("" when none does), however many rows, bookings or calls she has. The join
 * of rows to bookings is clusterPeople, the one join.
 *
 * WHAT IS COUNTED is summarize()'s own rule for each figure, so for any window
 * the list adds up to its tiles: a lead by her first row, a booking by when it
 * was made, a held call by its slot and the Calls sheet's answer (the one
 * attendance record: a cancelled booking is left out, and the Leads sheet's
 * own attendance column is never read), a client and her money by the payment
 * date. Test identities are in none of it.
 *
 * `pastCalls` and `markedCalls` say how far `held` can be trusted: a call
 * nobody marked is not a no-show, it is unknown (callsWithoutOutcome).
 */
export function outcomesByAd(data: Dataset, windows: Window[], now: number): AdOutcome[][] {
  const people = clusterPeople(data);
  const callByUid = new Map(data.calls.map((c) => [c.bookingUid, c]));
  const adOf = new Map<string, string>();
  const personOf = new Map<string, string>();
  for (const p of people) {
    adOf.set(p.id, p.rows.map((r) => String(r.adId ?? "").trim()).find((a) => a !== "") ?? "");
    for (const k of p.keys) personOf.set(k, p.id);
  }
  const programme = paymentsOf(data.leads).filter((p) => p.kind === "programme");
  const graceMs = NO_SHOW_GRACE_MIN * 60000;

  return windows.map((w) => {
    const out = new Map<string, AdOutcome>();
    const at = (key: string): AdOutcome => {
      let e = out.get(key);
      if (!e) {
        e = { key, leads: 0, booked: 0, held: 0, pastCalls: 0, markedCalls: 0, clients: 0, revenue: 0 };
        out.set(key, e);
      }
      return e;
    };
    for (const p of people) {
      const ad = adOf.get(p.id) ?? "";
      const first = Math.min(...p.rows.map((r) => Date.parse(r.createdAt)).filter(Number.isFinite));
      if (Number.isFinite(first) && (w.from === null || first >= w.from) && first < w.to) at(ad).leads++;
      for (const b of p.bookings) {
        if (inWindow(b.createdAt || b.startAt, w)) at(ad).booked++;
        if (b.cancelled || !inWindow(b.startAt, w)) continue;
        const call = callByUid.get(b.uid);
        const marked = call !== undefined && call.attended !== null;
        if (call?.attended === true) at(ad).held++;
        if (marked || now - Date.parse(b.startAt) > graceMs) {
          at(ad).pastCalls++;
          if (marked) at(ad).markedCalls++;
        }
      }
    }
    const payers = new Map<string, Set<string>>();
    for (const pay of programme) {
      if (!inWindow(pay.at, w)) continue;
      const id = personOf.get(pay.person) ?? pay.person;
      const e = at(adOf.get(id) ?? "");
      e.revenue += pay.amount ?? 0;
      const set = payers.get(e.key) ?? new Set<string>();
      set.add(id);
      payers.set(e.key, set);
    }
    for (const [key, set] of payers) at(key).clients = set.size;
    return [...out.values()].sort((a, b) => a.key.localeCompare(b.key));
  });
}

// ── The call checklist ──────────────────────────────────────────────────────

export type ChecklistSummary = {
  callsScored: number;
  /** Average checks missed per scored call, out of 10. */
  avgMisses: number | null;
  /** Most-missed first. */
  checks: { key: string; label: string; missed: number; total: number }[];
  /** Calls where a price was said: how many, the average, how many came down. */
  pitched: { calls: number; avgPrice: number | null; discounted: number };
};

export function checklistSummary(calls: CallRecord[]): ChecklistSummary {
  const scored = calls.filter((c) => c.scorecard && Object.keys(c.scorecard).length > 0);
  const tally = new Map<string, { missed: number; total: number }>();
  let misses = 0;
  for (const c of scored) {
    for (const [k, passed] of Object.entries(c.scorecard!)) {
      const e = tally.get(k) ?? { missed: 0, total: 0 };
      e.total++;
      if (!passed) {
        e.missed++;
        misses++;
      }
      tally.set(k, e);
    }
  }
  const order = new Map(SCORECARD_KEYS.map((k, i) => [k as string, i]));
  const checks = [...tally.entries()]
    .map(([key, v]) => ({ key, label: labelFor(key), ...v }))
    .sort((a, b) => b.missed / b.total - a.missed / a.total || b.missed - a.missed || (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99));
  const priced = calls.filter((c) => (c.pricePitched ?? 0) > 0);
  return {
    callsScored: scored.length,
    avgMisses: scored.length ? Math.round((misses / scored.length) * 10) / 10 : null,
    checks,
    pitched: {
      calls: priced.length,
      avgPrice: priced.length ? Math.round(priced.reduce((t, c) => t + (c.pricePitched ?? 0), 0) / priced.length) : null,
      discounted: priced.filter((c) => c.discountOffered).length,
    },
  };
}

// ── Windows ─────────────────────────────────────────────────────────────────

export const RANGE_OPTIONS = [7, 14, 30, 90, 0] as const; // 0 = all time
export type RangeDays = (typeof RANGE_OPTIONS)[number];

export function windowFor(days: number, now: number): Window {
  return { from: days > 0 ? now - days * 86400000 : null, to: now + 1 };
}

// ── What each tab shows — built here so no tab can re-derive them ───────────

export type HeadlineTiles = { leads: number; booked: number; won: number; revenue: number };

/** Every tab's headline numbers come through here. Tested for equality. */
export function headlineTiles(s: Summary): HeadlineTiles {
  return { leads: s.leads, booked: s.booked, won: s.won, revenue: s.revenue };
}
