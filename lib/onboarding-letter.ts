/**
 * lib/onboarding-letter.ts — PURE. The client onboarding letter: what the
 * admin Letters tab edits (LetterInput), the checks run before a PDF is made,
 * and the fully formatted LetterModel that lib/onboarding-letter-html.ts
 * prints on two A4 pages.
 *
 * NOTHING IS INVENTED
 * Every line on the letter comes from a field he filled or a quiz answer she
 * gave. An empty field leaves its line out; it is never guessed or padded.
 *
 * DATES ARE CALENDAR DATES
 * "YYYY-MM-DD" is read as a day, not an instant: all arithmetic is done on
 * UTC midnights, so no timezone can move a date by one.
 *
 * THE WORDING FOLLOWS THE TERMS OF SERVICE
 * The deliverables follow clause 8.1 (what is delivered and when) and clause
 * 11 (the WhatsApp Support Window: Monday to Saturday, 10 am to 7 pm IST, a
 * reply within one Working Day). The balance notice follows clause 12.4 (an
 * instalment unpaid seven days after its due date lets the programme be
 * paused until it is paid, and the paused time is added back).
 */
import { esc } from "./summary-html.ts";

// ── Types ────────────────────────────────────────────────────────────────────

export type LetterPayment = { ref: string; date: string /* YYYY-MM-DD, may be "" */; amount: number; source: "cashfree" | "site" | "manual"; checked: boolean };
export type StartingPoint = { show: boolean; goal: string; stuck: string; tried: string; pattern: string };
export type LetterInput = {
  letterDate: string; // YYYY-MM-DD
  client: { name: string; phone: string; email: string; location: string };
  programme: { name: string; fee: number; startDate: string; months: number };
  payments: LetterPayment[];
  balanceDueDate: string; // YYYY-MM-DD or ""
  balanceLabel: string; // e.g. "Second instalment"; default when ""
  checkInWeekday: number; // 0=Sun … 6=Sat, default 0
  firstCheckIn: string; // YYYY-MM-DD override, "" = auto
  firstReview: string; // YYYY-MM-DD override, "" = auto
  startingPoint: StartingPoint;
  note: string;
};

/** One labelled line: a cell of the details grid or a line of the starting-point box. */
export type LetterLine = { label: string; value: string };
export type LetterDeliverable = { n: string; title: string; body: string };
export type LetterRowKind = "fee" | "payment" | "total" | "balance";
/** A row of the payment table. `ref` is printed in a small monospace face for payments. */
export type LetterRow = { kind: LetterRowKind; item: string; date: string; ref: string; amount: string };
/** A "What happens next" card. `alert` is the red variant (the balance due). */
export type LetterStep = { when: string; title: string; body: string; alert: boolean };
export type LetterLink = { label: string; url: string };

export type LetterModel = {
  /** letterId(phone, startDate). */
  id: string;
  /** "10 December 2026", the date in the header. */
  letterDate: string;
  fullName: string;
  firstName: string;
  /** "Dear Priya," */
  greeting: string;
  intro: string;
  /** His personal note, "" when none. Line breaks are kept. */
  note: string;
  /** CLIENT, LOCATION, PHONE, EMAIL, PROGRAMME, PROGRAMME FEE, START DATE, PROGRAMME PERIOD; empty ones left out. */
  details: LetterLine[];
  /** Her quiz answers; [] leaves the box out. */
  startingPoint: LetterLine[];
  deliverables: LetterDeliverable[];
  programmeName: string;
  programmeShort: string;
  /** "₹40,000" */
  fee: string;
  /** "Tuesday, 8 December 2026" */
  startLong: string;
  /** "8 Dec 2026" */
  startShort: string;
  /** "8 Dec 2026 – 7 Mar 2027", "" when the length is unknown. */
  period: string;
  rows: LetterRow[];
  /** "₹20,000" */
  totalReceived: string;
  /** "₹20,000"; "₹0" when paid in full. */
  balance: string;
  paidInFull: boolean;
  /** "Sunday, 3 January 2027", "" when nothing is due. */
  balanceDueLong: string;
  /** The sentence in the pale-red box on page 2, "" when nothing is due. */
  balanceNotice: string;
  steps: LetterStep[];
  links: LetterLink[];
};

// ── Fixed content ────────────────────────────────────────────────────────────

export const PROGRAMME_PRESETS: { name: string; short: string; months: number }[] = [
  { name: "3-Month Premium Thyroid Fat-Loss Coaching", short: "3-Month Premium Plan", months: 3 },
];

export const SITE_URL = "https://www.swapnilumbarkarfitness.in";

export const LETTER_LINKS: LetterLink[] = [
  { label: "Terms of Service", url: `${SITE_URL}/terms-of-service` },
  { label: "Privacy Policy", url: `${SITE_URL}/privacy` },
  { label: "No-Refund Policy", url: `${SITE_URL}/refund-policy` },
];

export const INTRO =
  "Thank you for choosing to work with me. I’m glad to have you in the programme. This letter confirms your plan, what you will receive, and your payment details.";

/**
 * The five deliverables. Their words follow the Terms of Service: clause 8.1
 * (an onboarding call of 45 to 60 minutes; weekly check-ins in weeks 1 to 12;
 * a progress review in weeks 2, 4, 6, 8, 10 and 12) and clause 11 (support
 * Monday to Saturday, 10 am to 7 pm IST, with a reply within one Working Day).
 */
export const LETTER_DELIVERABLES: LetterDeliverable[] = [
  {
    n: "1",
    title: "Thyroid & Lifestyle Consultation Call",
    body: "A 45–60 minute deep-dive into your blood reports, lifestyle and symptoms to find your root causes and what has been blocking your progress.",
  },
  {
    n: "2",
    title: "Custom Indian Nutrition Plan",
    body: "Indian meals you enjoy, built for thyroid health and sustainable fat loss. Shared as a PDF and in the app, so it is easy to follow.",
  },
  {
    n: "3",
    title: "Low-Impact Training Plan",
    body: "A personalised home or gym plan with demo videos and clear goals. Easy on your joints, built to steadily raise your strength and energy.",
  },
  {
    n: "4",
    title: "Weekly Check-Ins + Biweekly Progress Reviews",
    body: "A check-in every week to see what is working, and a deeper review every 2 weeks: weight, energy, mood, sleep and workouts.",
  },
  {
    n: "5",
    title: "WhatsApp Support",
    body: "Message me any time on WhatsApp. I reply Monday to Saturday, 10 am to 7 pm IST, within one working day.",
  },
];

/** The longest a starting-point answer may print before it is shortened. */
export const STARTING_POINT_MAX = 90;
/** The longest his personal note may print. */
export const NOTE_MAX = 420;
const NAME_MAX = 60;
const LOCATION_MAX = 40;
const REF_MAX = 40;
const LABEL_MAX = 32;

// ── Small helpers ────────────────────────────────────────────────────────────

const squash = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const digits10 = (s: string) => String(s ?? "").replace(/\D/g, "").slice(-10);

function clamp(s: string, max: number): { text: string; cut: boolean } {
  if (s.length <= max) return { text: s, cut: false };
  const room = s.slice(0, max - 1);
  const atSpace = room.lastIndexOf(" ");
  return { text: `${(atSpace > max * 0.6 ? room.slice(0, atSpace) : room).replace(/[\s,;:.–—-]+$/, "")}…`, cut: true };
}

/** "priya SHARMA" stays as typed; an all-lower or all-upper name is set in title case. */
function tidyName(s: string): string {
  if (s !== s.toLowerCase() && s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/(^|[\s'.-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
}

const HONORIFIC = /^(mrs|mr|ms|miss|dr|smt|shri|shrimati|kumari|km|prof|sri|sm)\.?$/i;

/** The first word of her name that is not a title: "Mrs. Priya Sharma" → "Priya". */
export function firstNameOf(name: string): string {
  const words = squash(name).split(" ").filter(Boolean);
  return words.find((w) => !HONORIFIC.test(w)) ?? words[0] ?? "";
}

/** "+91 90000 00001" for ten digits; anything else as typed. */
export function phoneLabel(raw: string): string {
  const s = squash(raw);
  const all = s.replace(/\D/g, "");
  const ten = all.length === 10 ? all : all.length === 12 && all.startsWith("91") ? all.slice(2) : "";
  return ten ? `+91 ${ten.slice(0, 5)} ${ten.slice(5)}` : s;
}

/** Indian digit grouping: 150000 → "₹1,50,000". */
export function rupees(n: number): string {
  if (!Number.isFinite(n)) return "₹—";
  const neg = n < 0;
  const cents = Math.round(Math.abs(n) * 100);
  const whole = Math.floor(cents / 100);
  const paise = cents % 100;
  const d = String(whole);
  const grouped = d.length <= 3 ? d : `${d.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${d.slice(-3)}`;
  return `${neg ? "−" : ""}₹${grouped}${paise ? `.${String(paise).padStart(2, "0")}` : ""}`;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ── Calendar dates ───────────────────────────────────────────────────────────

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A "YYYY-MM-DD" as a UTC-midnight Date, or null when it is not a real day. */
export function parseDay(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? "").trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? t : null;
}

export function isoDay(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

/** Calendar months later, held to the month's last day: 31 Jan + 1 month → 28 Feb. */
function addMonths(d: Date, n: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last)));
}

/** "23 Nov 2026" */
export function shortDate(d: Date): string {
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;
}
/** "Tuesday, 8 December 2026" */
export function longDate(d: Date): string {
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
/** "8 December 2026" */
function plainDate(d: Date): string {
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
/** "TUE · 8 DEC" */
export function cardDate(d: Date): string {
  return `${DAYS[d.getUTCDay()].slice(0, 3)} · ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)}`.toUpperCase();
}

/** "8 Dec 2026 – 7 Mar 2027": start plus `months`, less one day. */
export function programmePeriod(startDate: string, months: number): string {
  const start = parseDay(startDate);
  if (!start || !Number.isInteger(months) || months <= 0) return "";
  return `${shortDate(start)} – ${shortDate(addDays(addMonths(start, months), -1))}`;
}

const weekdayOr = (n: number, fallback = 0) => (Number.isInteger(n) && n >= 0 && n <= 6 ? n : fallback);

/**
 * The first check-in is the first `checkInWeekday` at least five days after
 * the start, so the plans have a few days to settle (Tue 8 Dec → Sun 13 Dec).
 * The first progress review is a week after that (→ Sun 20 Dec).
 */
export function autoTimeline(startDate: string, checkInWeekday: number): { firstCheckIn: string; firstReview: string } {
  const start = parseDay(startDate);
  if (!start) return { firstCheckIn: "", firstReview: "" };
  const w = weekdayOr(checkInWeekday);
  const earliest = addDays(start, 5);
  const check = addDays(earliest, (w - earliest.getUTCDay() + 7) % 7);
  return { firstCheckIn: isoDay(check), firstReview: isoDay(addDays(check, 7)) };
}

// ── Reading her quiz answers ─────────────────────────────────────────────────

/** A value from a header→value map, by header name, ignoring case and spacing. */
function field(fields: Record<string, string>, ...names: string[]): string {
  const map = new Map<string, string>();
  for (const [k, v] of Object.entries(fields ?? {})) {
    const key = squash(k).toLowerCase();
    const val = squash(v);
    if (val && !map.has(key)) map.set(key, val);
  }
  for (const n of names) {
    const v = map.get(n.toLowerCase());
    if (v) return v;
  }
  return "";
}

/** The city she picked, or "" for no answer or "Somewhere else". */
function cityOf(raw: string): string {
  const s = squash(raw);
  if (!s || /[@]/.test(s) || /^(somewhere else|other|others|none|n\/?a|-+|\.)$/i.test(s) || /somewhere else/i.test(s)) return "";
  return s;
}

/** "5 to 10 kg" answers "how much do you want to lose", so it prints as "Lose 5 to 10 kg". */
function goalOf(raw: string): string {
  const s = squash(raw);
  if (/^(under|more than|over|less than)?\s*\d[\d\s]*(to|-|–)?\s*\d*\s*kg$/i.test(s)) return `Lose ${s[0].toLowerCase()}${s.slice(1)}`;
  return s;
}

/** The quiz's paid-coach answers, said as what she has tried; any other answer as given. */
function triedOf(raw: string): string {
  const s = squash(raw);
  if (/^no,?\s*never$/i.test(s)) return "No paid coach or programme before";
  const paid = /^yes,?\s*(.+)$/i.exec(s);
  if (paid && /₹|rs\.?\s*\d|\d/i.test(paid[1])) return `A paid coach or programme (${paid[1]})`;
  return s;
}

/** Her starting point from her Leads sheet row (header name → value). Columns are found by NAME. */
export function quizStartingPoint(fields: Record<string, string>): StartingPoint {
  return {
    show: true,
    goal: goalOf(field(fields, "Goal", "Main Goal")),
    stuck: field(fields, "Struggle Duration").replace(/(\d)\s*(?:-|–|—)\s*(\d)/g, "$1–$2"),
    tried: triedOf(field(fields, "Tried Before")),
    pattern: field(fields, "Biggest Challenge"),
  };
}

/** Her contact details from her Leads sheet row (header name → value). */
export function quizClient(fields: Record<string, string>): { name: string; phone: string; email: string; location: string } {
  const phone = digits10(field(fields, "Phone"));
  return {
    name: tidyName(field(fields, "Name")),
    phone: phone.length === 10 ? phoneLabel(phone) : "",
    email: field(fields, "Email").toLowerCase(),
    location: cityOf(field(fields, "City")),
  };
}

// ── Defaults and names ───────────────────────────────────────────────────────

export function emptyLetterInput(today: string): LetterInput {
  const p = PROGRAMME_PRESETS[0];
  return {
    letterDate: today,
    client: { name: "", phone: "", email: "", location: "" },
    programme: { name: p.name, fee: 0, startDate: "", months: p.months },
    payments: [],
    balanceDueDate: "",
    balanceLabel: "",
    checkInWeekday: 0,
    firstCheckIn: "",
    firstReview: "",
    startingPoint: { show: true, goal: "", stuck: "", tried: "", pattern: "" },
    note: "",
  };
}

/** "ol_9000000001_20261208": one letter per client per start date. */
export function letterId(phone: string, startDate: string): string {
  const d = digits10(phone);
  const day = parseDay(startDate);
  return `ol_${d.length === 10 ? d : "nophone"}_${day ? isoDay(day).replace(/-/g, "") : "nodate"}`;
}

/** "Onboarding Letter · Priya Sharma · 8 Dec 2026.pdf" */
export function letterFileName(model: LetterModel): string {
  const name = model.fullName.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim() || "Client";
  return `Onboarding Letter · ${name}${model.startShort ? ` · ${model.startShort}` : ""}.pdf`;
}

const ORDINALS = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth"];

/** What the balance is called when he leaves the label empty. */
function defaultBalanceLabel(paymentCount: number): string {
  if (paymentCount === 0) return "Programme fee";
  return ORDINALS[paymentCount] ? `${ORDINALS[paymentCount]} instalment` : "Balance";
}

// ── Building the letter ──────────────────────────────────────────────────────

export function buildLetter(input: LetterInput): { model: LetterModel; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Her details.
  const rawName = squash(input?.client?.name);
  if (!rawName) errors.push("Her name is missing.");
  const nameCut = clamp(tidyName(rawName), NAME_MAX);
  if (nameCut.cut) warnings.push(`Her name was shortened to ${NAME_MAX} characters.`);
  const fullName = nameCut.text;
  const firstName = firstNameOf(fullName);

  const email = squash(input?.client?.email);
  if (email && !EMAIL_RE.test(email)) errors.push("Her email address does not look right.");
  if (!email) warnings.push("No email address: the letter will not show one, and it cannot be emailed to her.");

  const phoneRaw = squash(input?.client?.phone);
  const phone = phoneLabel(phoneRaw);
  if (!phoneRaw) warnings.push("No phone number: the letter will not show one, and her Drive folder is found by it.");
  else if (digits10(phoneRaw).length !== 10) warnings.push("Her phone number is not 10 digits; it prints as typed.");

  const locCut = clamp(squash(input?.client?.location), LOCATION_MAX);
  if (locCut.cut) warnings.push(`Her location was shortened to ${LOCATION_MAX} characters.`);

  // The programme.
  const programmeName = squash(input?.programme?.name);
  if (!programmeName) errors.push("The programme name is missing.");
  const preset = PROGRAMME_PRESETS.find((p) => p.name.toLowerCase() === programmeName.toLowerCase());
  const programmeShort = preset?.short ?? programmeName;
  const feeNum = Number(input?.programme?.fee);
  const fee = Number.isFinite(feeNum) ? feeNum : 0;
  if (!(fee > 0)) errors.push("The programme fee must be more than zero.");

  const start = parseDay(input?.programme?.startDate);
  if (!squash(input?.programme?.startDate)) errors.push("The start date is missing.");
  else if (!start) errors.push("The start date is not a real date.");
  const months = Number(input?.programme?.months);
  const period = start ? programmePeriod(isoDay(start), months) : "";
  if (start && !period) warnings.push("The programme length in months is missing, so the programme period is left out.");

  const letterDay = parseDay(input?.letterDate);
  if (!letterDay) errors.push("The letter date is missing or not a real date.");
  if (letterDay && start && start.getTime() < letterDay.getTime() - 60 * 86_400_000) {
    warnings.push("The start date is more than two months before the letter date.");
  }

  // Payments, oldest first; an undated payment goes last.
  const list = Array.isArray(input?.payments) ? input.payments : [];
  const sorted = list
    .map((p, i) => ({ p, i, day: parseDay(p?.date) }))
    .sort((a, b) => (a.day && b.day ? a.day.getTime() - b.day.getTime() : a.day ? -1 : b.day ? 1 : 0) || a.i - b.i);
  if (!sorted.length) warnings.push("No payments are listed: the letter shows the whole fee as due.");

  const rows: LetterRow[] = [{ kind: "fee", item: "Programme fee", date: "—", ref: programmeShort, amount: rupees(fee) }];
  let total = 0;
  sorted.forEach(({ p, day }, k) => {
    const n = k + 1;
    const amount = Number(p?.amount);
    if (!(Number.isFinite(amount) && amount > 0)) errors.push(`Payment ${n} must be more than zero.`);
    else total += amount;
    if (!day) warnings.push(squash(p?.date) ? `Payment ${n} has a date that is not real; it prints without one.` : `Payment ${n} has no date.`);
    if (p?.source === "manual") warnings.push(`Payment ${n} was entered by hand: check it against your bank or Cashfree.`);
    if (!p?.checked) warnings.push(`Payment ${n} is not marked as checked.`);
    const refCut = clamp(squash(p?.ref), REF_MAX);
    if (!squash(p?.ref)) warnings.push(`Payment ${n} has no reference.`);
    rows.push({
      kind: "payment",
      item: `Payment ${n} received`,
      date: day ? shortDate(day) : "—",
      ref: refCut.text || "—",
      amount: rupees(Number.isFinite(amount) ? amount : 0),
    });
  });
  total = Math.round(total * 100) / 100;
  if (fee > 0 && total > fee) errors.push(`The payments add up to ${rupees(total)}, more than the fee of ${rupees(fee)}.`);

  const balanceNum = Math.max(0, Math.round((fee - total) * 100) / 100);
  const paidInFull = fee > 0 && balanceNum === 0 && total <= fee;
  rows.push({ kind: "total", item: "Total received", date: "—", ref: paidInFull ? "Paid in full" : "", amount: rupees(total) });

  const due = parseDay(input?.balanceDueDate);
  let balanceDueLong = "";
  let balanceNotice = "";
  if (balanceNum > 0) {
    if (!due) errors.push(squash(input?.balanceDueDate) ? "The balance due date is not a real date." : `A balance of ${rupees(balanceNum)} is due, but there is no due date.`);
    const labelCut = clamp(squash(input?.balanceLabel) || defaultBalanceLabel(sorted.length), LABEL_MAX);
    rows.push({ kind: "balance", item: "Balance due", date: due ? `By ${shortDate(due)}` : "—", ref: labelCut.text, amount: rupees(balanceNum) });
    if (due) {
      balanceDueLong = longDate(due);
      // Terms of Service, clause 12.4.
      balanceNotice =
        `The balance of ${rupees(balanceNum)} must be paid on or before ${balanceDueLong}. ` +
        "If it remains unpaid for more than seven days after this date, the programme may be paused until it is received, " +
        "and the paused time is added to your programme period (Terms of Service, clause 12.4).";
      if (letterDay && due.getTime() < letterDay.getTime()) warnings.push("The balance due date is before the letter date.");
      if (start && due.getTime() < start.getTime()) warnings.push("The balance due date is before the start date.");
    }
  }

  // What happens next.
  const weekday = weekdayOr(Number(input?.checkInWeekday));
  const auto = start ? autoTimeline(isoDay(start), weekday) : { firstCheckIn: "", firstReview: "" };
  const pickDay = (override: string, fallback: string, what: string): Date | null => {
    if (squash(override)) {
      const d = parseDay(override);
      if (d) return d;
      warnings.push(`The ${what} date is not a real date, so it was worked out from the start date.`);
    }
    return parseDay(fallback);
  };
  const check = pickDay(input?.firstCheckIn, auto.firstCheckIn, "first check-in");
  const review = pickDay(input?.firstReview, auto.firstReview, "first progress review");
  if (start && check && check.getTime() <= start.getTime()) warnings.push("The first check-in is not after the start date.");
  if (check && review && review.getTime() <= check.getTime()) warnings.push("The first progress review is not after the first check-in.");

  const steps: LetterStep[] = [];
  if (start) steps.push({ when: cardDate(start), title: "Day 1", body: "Diet and workout plans begin", alert: false });
  if (check) steps.push({ when: cardDate(check), title: "First check-in", body: "Weight, waist, energy, steps", alert: false });
  if (review) steps.push({ when: cardDate(review), title: "Progress review", body: "Every 2 weeks after this", alert: false });
  if (balanceNum > 0 && due) steps.push({ when: cardDate(due), title: "Balance due", body: rupees(balanceNum), alert: true });

  // Her starting point.
  const sp = input?.startingPoint ?? { show: false, goal: "", stuck: "", tried: "", pattern: "" };
  const startingPoint: LetterLine[] = [];
  if (sp.show) {
    for (const [label, raw] of [
      ["Your goal", sp.goal],
      ["Weight stuck for", sp.stuck],
      ["What you’ve tried", sp.tried],
      ["What happens when you try", sp.pattern],
    ] as const) {
      const c = clamp(squash(raw), STARTING_POINT_MAX);
      if (!c.text) continue;
      if (c.cut) warnings.push(`“${label}” was shortened to ${STARTING_POINT_MAX} characters.`);
      startingPoint.push({ label, value: c.text });
    }
  }

  // His note: paragraphs kept, spaces tidied.
  const noteRaw = String(input?.note ?? "")
    .split(/\r?\n/)
    .map((l) => squash(l))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const noteCut = clamp(noteRaw, NOTE_MAX);
  if (noteCut.cut) warnings.push(`Your note was shortened to ${NOTE_MAX} characters.`);

  const details: LetterLine[] = [
    { label: "Client", value: fullName },
    { label: "Location", value: locCut.text },
    { label: "Phone", value: phone },
    { label: "Email", value: email },
    { label: "Programme", value: programmeName },
    { label: "Programme fee", value: fee > 0 ? rupees(fee) : "" },
    { label: "Start date", value: start ? longDate(start) : "" },
    { label: "Programme period", value: period },
  ].filter((d) => d.value);

  const model: LetterModel = {
    id: letterId(phoneRaw, start ? isoDay(start) : ""),
    letterDate: letterDay ? plainDate(letterDay) : "",
    fullName,
    firstName,
    greeting: firstName ? `Dear ${firstName},` : "Dear friend,",
    intro: INTRO,
    note: noteCut.text,
    details,
    startingPoint,
    deliverables: LETTER_DELIVERABLES.map((d) => ({ ...d })),
    programmeName,
    programmeShort,
    fee: rupees(fee),
    startLong: start ? longDate(start) : "",
    startShort: start ? shortDate(start) : "",
    period,
    rows,
    totalReceived: rupees(total),
    balance: rupees(balanceNum),
    paidInFull,
    balanceDueLong,
    balanceNotice,
    steps,
    links: LETTER_LINKS.map((l) => ({ ...l })),
  };
  return { model, errors, warnings };
}

// ── The covering email ───────────────────────────────────────────────────────

export function letterEmail(model: LetterModel): { subject: string; text: string; html: string } {
  const first = model.firstName || "there";
  const subject = `Welcome aboard, ${first} — your onboarding letter`;
  const lines: string[] = [
    `I’m glad to have you in the ${model.programmeName || "programme"}.`,
    "I’ve attached your onboarding letter as a PDF. It confirms your plan, what you will receive, your payment details and what happens next.",
  ];
  const facts: string[] = [];
  if (model.startLong) facts.push(`Your programme starts on ${model.startLong}.`);
  if (!model.paidInFull && model.balanceDueLong) facts.push(`The balance of ${model.balance} is due by ${model.balanceDueLong}.`);
  const help = "If anything in it looks wrong, or you have a question, message me on WhatsApp.";

  const text = [
    `Dear ${first},`,
    "",
    lines.join(" "),
    ...(facts.length ? ["", facts.join(" ")] : []),
    "",
    help,
    "",
    "The policies that apply to your programme:",
    ...model.links.map((l) => `${l.label}: ${l.url}`),
    "",
    "Warm regards,",
    "Swapnil",
  ].join("\n");

  const p = (s: string, extra = "") => `<p style="margin:0 0 14px;${extra}">${s}</p>`;
  const html = `<div style="font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#2a1430;max-width:560px">
${p(`Dear ${esc(first)},`)}
${p(lines.map(esc).join(" "))}
${facts.length ? p(facts.map(esc).join(" ")) : ""}
${p(esc(help))}
${p(
  `The policies that apply to your programme: ${model.links
    .map((l) => `<a href="${esc(l.url)}" style="color:#7a5a1e">${esc(l.label)}</a>`)
    .join(" &middot; ")}`,
  "font-size:13px;color:#6b5a6e",
)}
${p("Warm regards,<br>Swapnil", "margin-bottom:0")}
</div>`;
  return { subject, text, html };
}
