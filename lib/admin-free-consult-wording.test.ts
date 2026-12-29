/**
 * The owner's screens stop framing anything around the retired Rs 299 fee.
 *
 * The consultation is free since D1 (28-Nov-2026), but the Analytics tab's own
 * WhatsApp drafts still linked the ₹299 Cashfree form and told women their slot
 * was "already paid for", and the Today tab measured acquisition as cost per
 * ₹299 payer — a number that reads "–" with "0 payers" however many calls are
 * booked. These tests pin the free wording and the booked-call metric, and
 * check that lib/metrics still files historic ₹299 payments exactly as before.
 *
 * Two halves: behaviour of the pure rules in lib/admin-drafts, and source-text
 * guards on the three files that cannot be imported here (a client component,
 * its sibling tab, and the feed only that tab reads).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SITE, rebookUrl, isProgrammePayer, type PaymentFacts } from "./admin-drafts.ts";
import { CONSULT_MAX_AMOUNT, PROGRAMME_MIN_AMOUNT, paymentKind } from "./metrics.ts";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const ANALYTICS = "app/admin/AnalyticsDashboard.tsx";
const TODAY = "app/admin/Today.tsx";
const TODAY_FEED = "app/api/admin/today/route.ts";
const DASH_FEED = "app/api/admin/dashboard/route.ts";
const LEAD_ROW = "app/api/admin/_lib.ts";

/** Source without its comments, so a guard reads code and copy, not history. */
const code = (src: string) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");

/** The body of one top-level function, from its signature to its closing brace. */
function fnBody(src: string, signature: string): string {
  const i = src.indexOf(signature);
  assert.ok(i >= 0, `${signature} not found`);
  const end = src.indexOf("\n}\n", i);
  assert.ok(end > i, `${signature} has no closing brace`);
  return src.slice(i, end + 2);
}

// ── lib/admin-drafts: where she rebooks ─────────────────────────────────────

test("her rebook link carries her lead id, so /session-booked opens the free calendar", () => {
  assert.equal(
    rebookUrl("dq_1764300000000_ab12"),
    `${SITE}/session-booked?leadId=dq_1764300000000_ab12`,
  );
  // Whitespace from the sheet is not part of the id.
  assert.equal(rebookUrl("  sched_9  "), `${SITE}/session-booked?leadId=sched_9`);
  // Anything odd in an id cannot break out of the query string.
  assert.equal(rebookUrl("a b&c"), `${SITE}/session-booked?leadId=a%20b%26c`);
});

test("no lead id, no link: a bare /session-booked is the lock screen", () => {
  for (const v of ["", "   ", null, undefined]) assert.equal(rebookUrl(v), null);
});

// ── lib/admin-drafts: who gets no automated draft ───────────────────────────

const facts = (o: Partial<PaymentFacts>): PaymentFacts => ({
  closedAmt: null, won: false, paid: false, paidAmount: null, ...o,
});

test("money toward the programme means no automated draft", () => {
  // ₹5,000 through the `thyroid` form, on its own: not yet a win under the
  // 14-Sep rule, but since D6 it is programme money. "Book your free call"
  // would be wrong.
  assert.equal(isProgrammePayer(facts({ paid: true, paidAmount: 5000 })), true);
  assert.equal(isProgrammePayer(facts({ paid: true, paidAmount: 20000, won: true })), true);
  assert.equal(isProgrammePayer(facts({ closedAmt: 20000 })), true);
  assert.equal(isProgrammePayer(facts({ won: true })), true);
  // The line is lib/metrics' own, one rupee either side.
  assert.equal(isProgrammePayer(facts({ paid: true, paidAmount: CONSULT_MAX_AMOUNT + 1 })), true);
  assert.equal(isProgrammePayer(facts({ paid: true, paidAmount: CONSULT_MAX_AMOUNT })), false);
});

test("an old ₹299 payer, a ₹1 test or an unpaid lead still gets a free-call draft", () => {
  assert.equal(isProgrammePayer(facts({ paid: true, paidAmount: 299 })), false);
  assert.equal(isProgrammePayer(facts({ paid: true, paidAmount: 1 })), false);
  // Paid = Y with no amount predates the Paid Amount column: a ₹299 fee.
  assert.equal(isProgrammePayer(facts({ paid: true, paidAmount: null })), false);
  assert.equal(isProgrammePayer(facts({})), false);
  // An amount on an unpaid row is not a payment.
  assert.equal(isProgrammePayer(facts({ paid: false, paidAmount: 5000 })), false);
});

test("lib/metrics still files historic ₹299 payments as before (labels only changed)", () => {
  assert.equal(CONSULT_MAX_AMOUNT, 299);
  assert.equal(PROGRAMME_MIN_AMOUNT, 15000);
  assert.equal(paymentKind(299), "consult");
  assert.equal(paymentKind(1), "consult");
  assert.equal(paymentKind(null), "consult");
  assert.equal(paymentKind(5000), "other");
  assert.equal(paymentKind(15000), "programme");
});

// ── Analytics tab: the drafts and the money tiles ───────────────────────────

test("Analytics drafts name no price but the call fee, and link no payment form", () => {
  const src = read(ANALYTICS);
  assert.ok(!/PAY_URL/.test(src), "PAY_URL is gone");
  assert.ok(!/thyroid-session/.test(src), "no link to the ₹299 thyroid-session form");
  assert.ok(!/payments\.cashfree\.com/.test(src), "no Cashfree link in any draft");

  const body = code(fnBody(src, "function buildMessage("));
  assert.ok(!/299/.test(body), "no Rs 299 in any draft");
  // The call has a fee: no draft calls it free, and each one that asks her to pick a time names the fee.
  assert.ok(!/\bfree\b/i.test(body), "no draft says the call is free");
  assert.equal(body.match(/\$\{pick\([^`]*FEE_NOTE/g)?.length, 3, "missed, cancelled and not booked yet");
  assert.match(code(src), /const FEE_NOTE = `[^`]*Rs \$\{CALL_FEE\}[^`]*`;/, "the amount comes from app/lib/pricing");
  assert.ok(!/already paid|still paid|to reserve the slot|adjusted against your plan/i.test(body),
    "no draft says her call is paid for or costs money");
  // C10: no written summary is promised after a call.
  assert.ok(!/summary/i.test(body), "the follow-up promises no summary");
  // The wa.me rule (see the SYMBOL SAFETY note): message text is ASCII plus the em-dash.
  const stray = [...body].filter((ch) => ch.charCodeAt(0) > 127 && ch !== "—");
  assert.deepEqual(stray, [], "message text is plain ASCII + em-dash");
});

test("Analytics drafts: programme payers get none, and every rebook link carries her id", () => {
  const src = read(ANALYTICS);
  const body = code(fnBody(src, "function buildMessage("));
  // The first thing buildMessage decides, before any draft is chosen.
  const firstIf = body.indexOf("if (");
  assert.ok(firstIf >= 0 && body.slice(firstIf).startsWith("if (isProgrammePayer(l)) return null;"),
    "buildMessage must return no draft for a programme payer before anything else");
  assert.ok(/rebookUrl\(l\.leadId\)/.test(body), "the rebook link comes from rebookUrl(her lead id)");
  // No bare booking page anywhere in the tab's code: it shows a lock screen.
  assert.ok(!/\/session-booked/.test(code(src)), "no bare /session-booked link in the tab");
  // Her id reaches the tab: the client type carries it.
  const typeAt = src.indexOf("type Lead = {");
  assert.ok(typeAt >= 0);
  const leadType = src.slice(typeAt, src.indexOf("\n};", typeAt));
  assert.ok(/\n\s+leadId: string;/.test(leadType), "the tab's Lead type carries leadId");
});

test("Analytics money tiles: cost per booked call, and the fee line is undated history", () => {
  const src = read(ANALYTICS);
  assert.ok(!/Cost per ₹299 booking/.test(src));
  assert.ok(!/₹299 consultation fees/.test(src));
  assert.ok(/label: "Cost per booked call"/.test(src), "the first cost tile is per booked call");
  assert.ok(/const bookedCalls = m\?\.booked \?\? 0;/.test(src), "booked calls come from lib/metrics' booked");
  assert.ok(/spendInRange \/ bookedCalls/.test(src), "spend divided by booked calls, not by fee payers");
  assert.ok(/Payments of ₹299 or less \(old consult fees, tests\)/.test(src), "the fee line says what it holds");
  // consultFees also counts ₹1 tests that can still arrive, so no date on it.
  assert.ok(!/before 28-Nov/i.test(code(src)), "the fee line carries no 'before 28-Nov' label");
});

// ── Today tab and its feed ──────────────────────────────────────────────────

test("Today shows cost per booked call, with no ₹299 payer card, target or banner", () => {
  const src = read(TODAY);
  assert.ok(!/testMode/.test(src), "the dead TEST MODE banner and its type are gone");
  assert.ok(!/TEST MODE/.test(src));
  assert.ok(!/Cost per ₹299 payer/.test(src));
  assert.ok(!/label: "₹299 fees"/.test(src));
  assert.ok(!/Target under ₹1,500/.test(src), "the ₹299-payer target is not shown against booked calls");
  assert.ok(!/Cheap payers, expensive clients|buying ₹299 payments/.test(src), "the ₹299-payer divergence banner is gone");
  assert.ok(/Cost per booked call/.test(src));
  assert.ok(/label: "Old fees & tests"/.test(src), "historic fees keep a tile, labelled as history");
});

test("the Today feed emits the booked-call fields Today reads, from lib/metrics", () => {
  const feed = read(TODAY_FEED);
  const tab = read(TODAY);
  assert.ok(/const bookedCalls = m\.booked;/.test(feed), "booked calls are lib/metrics' booked");
  assert.ok(/spend \/ bookedCalls/.test(feed));
  assert.ok(/costPerBookedCall: cpb/.test(feed) && /\bbookedCalls,/.test(feed), "the feed sends both fields");
  assert.ok(!/consultPayers|costPerConsultPayer/.test(feed), "the ₹299-payer fields are gone from the feed");
  // Today is the feed's only consumer: the names must match exactly.
  assert.ok(/bookedCalls: number;/.test(tab) && /costPerBookedCall: number \| null;/.test(tab));
  assert.ok(!/consultPayers|costPerConsultPayer/.test(tab));
  assert.ok(!/Rs ?299/.test(code(feed)));
});

test("the dashboard feed sends each lead's id from the Lead ID column", () => {
  const route = read(DASH_FEED);
  assert.ok(/import \{ LEAD_ID_COLUMN \} from "@\/lib\/lead-row-merge";/.test(route));
  assert.ok(/\n\s+leadId: cell\(r, LEAD_ID_COLUMN\),\n\s+name: cell\(r, C\.name\),/.test(route),
    "every LeadRow carries her lead id");
  assert.ok(!/cell\(r, 1\)/.test(route), "no hardcoded column index for the lead id");
  assert.ok(/\n\s+leadId: string;/.test(read(LEAD_ROW)), "LeadRow declares leadId");
});
