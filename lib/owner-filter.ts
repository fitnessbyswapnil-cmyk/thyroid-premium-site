/**
 * lib/owner-filter.ts — PURE. Is this booking or lead the coach testing his own
 * funnel, rather than a woman who might buy something?
 *
 * Why this needs to exist: 82 of the 184 records in the live pipeline were his
 * own test bookings — 45% of it — and they accounted for every single one of the
 * 44 "cancelled" rows. A close rate computed over that is not a close rate, and
 * a morning screen that is half self-inflicted noise is one he stops opening.
 *
 * EMAIL IS THE PRIMARY SIGNAL, name only secondary. One of his tests was booked
 * under the name "Akash" with his own address on it, so a name-only rule leaks;
 * and a name-only rule is also the one that could, in principle, delete a real
 * client. The known-address check catches every case in the live data on its own.
 *
 * The name check is kept because he asked for it explicitly and because his
 * buyers are women 30+ with hypothyroidism, which makes a genuine client called
 * Swapnil vanishingly unlikely. It is the looser of the two rules and it is
 * deliberately second.
 *
 * Extra addresses can be added with OWNER_TEST_EMAILS (comma-separated) without
 * a deploy.
 */

/** Addresses known to be the coach himself. Matched on substring, lowercased. */
const BUILT_IN_OWNER_EMAILS = [
  "swapnilumbarkar50@gmail.com",
  "fitnessbyswapnil@gmail.com",
  "support@swapnilumbarkarfitness.in",
];

/** Name fragments that mean "this is him". */
const OWNER_NAME = /\bswapnil\b/i;

/**
 * Canonical form of an address, for comparison only.
 *
 * Gmail treats `name+anything@gmail.com` and `n.a.m.e@gmail.com` as the same
 * inbox, and his test leads use exactly that: fitnessbyswapnil+test01@gmail.com
 * slipped past an exact-match check and sat in the pipeline as two live leads.
 * Plus-addressing is stripped on every provider (it is near-universal); dots are
 * stripped for Gmail only, because elsewhere they are significant.
 */
export function canonicalEmail(raw: string): string {
  const e = (raw ?? "").trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at < 1) return e;
  let local = e.slice(0, at);
  const domain = e.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus > 0) local = local.slice(0, plus);
  if (domain === "gmail.com" || domain === "googlemail.com") local = local.replace(/\./g, "");
  return `${local}@${domain}`;
}

function configuredEmails(): string[] {
  const extra = (process.env.OWNER_TEST_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return [...BUILT_IN_OWNER_EMAILS, ...extra];
}

export function isOwnerTest(
  who: { name?: string; email?: string },
  /** Injected so the rule stays pure and testable. */
  ownerEmails: string[] = configuredEmails(),
): boolean {
  const email = canonicalEmail(who.email ?? "");
  if (email && ownerEmails.some((o) => canonicalEmail(o) === email)) return true;

  // Any address on his own domain is his, whatever the local part.
  if (/@swapnilumbarkarfitness\.in$/i.test(email)) return true;

  return OWNER_NAME.test(who.name ?? "");
}

/** Splits a list, so the caller can report how much was removed rather than hide it. */
export function partitionOwnerTests<T extends { name?: string; email?: string }>(
  rows: T[],
): { real: T[]; ownerTests: T[] } {
  const real: T[] = [];
  const ownerTests: T[] = [];
  for (const r of rows) (isOwnerTest(r) ? ownerTests : real).push(r);
  return { real, ownerTests };
}

// ── Owner phones (shared with lib/metrics) ──────────────────────────────────

/**
 * His own test phone(s). Extra ones via OWNER_TEST_PHONES, comma-separated.
 * Moved here from lib/metrics.ts so the CRM's test rule and the Meta senders
 * read ONE list; lib/metrics imports it. Lives here rather than there because
 * this file is pure and imports nothing, so the routes that talk to Meta can
 * use it without pulling the CRM metric code in.
 */
export const BUILT_IN_OWNER_PHONES = ["7987880954"];

/** Last ten digits, the same key lib/metrics' phoneKey produces. */
const tenDigits = (p: string): string => String(p ?? "").replace(/\D/g, "").slice(-10);

export function ownerPhones(): Set<string> {
  const extra = (typeof process !== "undefined" ? process.env.OWNER_TEST_PHONES : "") ?? "";
  return new Set([...BUILT_IN_OWNER_PHONES, ...extra.split(",").map(tenDigits)].filter((p) => p.length === 10));
}

export function isOwnerPhone(phone: string | undefined): boolean {
  const p = tenDigits(phone ?? "");
  return p.length === 10 && ownerPhones().has(p);
}

/**
 * How many entries the two Worker settings hold: OWNER_TEST_EMAILS and
 * OWNER_TEST_PHONES, and nothing else (the lists typed into this file are not
 * counted). The desk shows it as "Owner test list: N emails, M phones", so the
 * owner can see that both settings are being read. COUNTS ONLY: this never
 * returns, logs or shows a value. A phone counts when it has ten digits, the
 * same test ownerPhones() applies; repeats count once.
 */
export function ownerTestListCounts(
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): { emails: number; phones: number } {
  const emails = new Set(
    String(env.OWNER_TEST_EMAILS ?? "")
      .split(",")
      .map((s) => canonicalEmail(s))
      .filter(Boolean),
  );
  const phones = new Set(
    String(env.OWNER_TEST_PHONES ?? "")
      .split(",")
      .map(tenDigits)
      .filter((p) => p.length === 10),
  );
  return { emails: emails.size, phones: phones.size };
}

// ── Meta: is this send the owner testing? ───────────────────────────────────

/**
 * The address the payment flow writes when a woman gives no email. It is on
 * his own domain, so the domain rule above would call every such woman him.
 * Same value as lib/server-tracking's and lib/metrics' PLACEHOLDER_EMAIL
 * (lib/owner-test-routing.test.ts keeps the three equal).
 */
export const PLACEHOLDER_EMAIL = "noreply@swapnilumbarkarfitness.in";

/**
 * Is this Meta send the coach testing his own funnel?
 *
 * Email and phone are the strong signals: his known addresses (and anything on
 * his domain, except the shared placeholder), and his test phone(s).
 *
 * The NAME rule is narrower here than in isOwnerTest: only the FIRST word
 * counts. In Maharashtra a married woman often writes her husband's first name
 * as her middle name, so "Priya Swapnil Patil" is a real woman, not him. The
 * CRM's rule (any word) costs nothing worse than one row missing from a count;
 * here a false match would hold a real woman's Lead or Schedule back from Meta.
 */
export function isOwnerTestIdentity(
  who: { name?: string; email?: string; phone?: string },
  ownerEmails?: string[],
): boolean {
  const rawEmail = String(who.email ?? "").trim();
  const email = rawEmail.toLowerCase() === PLACEHOLDER_EMAIL ? "" : rawEmail;
  const firstWord = String(who.name ?? "").trim().split(/\s+/)[0] ?? "";
  if (isOwnerTest({ name: firstWord, email }, ownerEmails)) return true;
  return isOwnerPhone(who.phone);
}

/** A Meta Test Events code looks like TEST12345. Anything else is not one. */
const TEST_EVENT_CODE = /^TEST\d+$/;

export type MetaRouting =
  /** Send it. testCode is set only for the owner, and only when a code exists. */
  | { send: true; testCode?: string }
  /** The owner, and no Test Events code to send it under: do not send at all. */
  | { send: false; reason: "owner_test" };

/**
 * Where one server Meta send goes.
 *
 *  - A real woman: sent with NO test code, even when META_TEST_EVENT_CODE is
 *    set. A forgotten code must never move a real conversion into Test Events
 *    (it did on 28-Aug: a client's Schedule vanished from ads reporting).
 *  - The owner, with a valid code: sent under that code, so it shows in Test
 *    Events. Meta does not drop an event for carrying a code: it also reaches
 *    the dataset and its measurement. To send nothing of his, leave the code
 *    unset.
 *  - The owner, with no code: not sent. His 28-Nov 11:20 test reached Meta as a
 *    counted Lead, Schedule and QuizComplete.
 *
 * Event ids, the ledger and dedup are untouched: this only decides whether a
 * send happens and which test code it carries. The ledger already keeps a test
 * send from suppressing a real one (lib/ledger.ts isDuplicateSend).
 */
export function metaTestRouting(isOwner: boolean, code: string | undefined): MetaRouting {
  if (!isOwner) return { send: true };
  const c = String(code ?? "").trim();
  if (TEST_EVENT_CODE.test(c)) return { send: true, testCode: c };
  return { send: false, reason: "owner_test" };
}

/**
 * The one call every server Meta sender makes. Reads META_TEST_EVENT_CODE here,
 * so no sender reads it directly and none can apply it to everybody.
 */
export function metaRoutingFor(
  who: { name?: string; email?: string; phone?: string },
  code: string | undefined = typeof process !== "undefined" ? process.env.META_TEST_EVENT_CODE : undefined,
): MetaRouting {
  return metaTestRouting(isOwnerTestIdentity(who), code);
}

/**
 * Did the routing treat this send as the owner's own? True for both owner
 * answers: sent under a test code, or not sent. A real woman's routing is
 * { send: true } with no test code, and is never true here. /api/quiz-lead
 * uses it to tell the browser, so the browser Lead is withheld as well
 * (lib/quiz-lead-answer.ts).
 */
export function isOwnerRouting(routing: MetaRouting): boolean {
  return !routing.send || !!routing.testCode;
}

/**
 * metaRoutingFor for a send that carries no identity at all: /api/events'
 * PageView (PageView is anonymous; app/lib/analytics.ts). Its one owner signal
 * is the browser's own word that it is one of his devices, i.e. it holds the
 * dashboard key (lib/pageview-beacon owner_device). That word is not verified
 * and need not be: as the owner it can only carry the test code or not be sent
 * at all, so it can never add a visitor.
 * Without it the send is a real visitor's, with no test code, exactly as
 * metaRoutingFor({}) answers. Reads META_TEST_EVENT_CODE here for the same
 * reason metaRoutingFor does.
 */
export function metaRoutingForDevice(
  ownerDevice: boolean,
  code: string | undefined = typeof process !== "undefined" ? process.env.META_TEST_EVENT_CODE : undefined,
): MetaRouting {
  return metaTestRouting(ownerDevice === true, code);
}
