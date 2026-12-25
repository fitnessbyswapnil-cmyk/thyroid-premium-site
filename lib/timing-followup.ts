/**
 * lib/timing-followup.ts: the two WhatsApp messages for a woman the timing
 * question closed ("In a month or two", "Just exploring for now").
 *
 *   day 7    one client story                      timing_story_day7_v1
 *   day 30   "Are you ready to start now?", with   timing_ready_day30_v1
 *            her link to the two questions
 *
 * Counted from her latest quiz. Each goes once per woman: before a send, her
 * lead id is claimed in D1 booking_claims, and a claim on any of her lead ids
 * counts. A woman the money question closed gets neither.
 *
 * WHAT STOPS THEM: a booking or a payment on any of her rows, a booking in
 * Cal.com since her quiz, a STOP reply, his do-not-message list, answering the
 * two questions with anything that opens the calls or closes them for money,
 * and the switch timing_followup (lib/send-modes, starts at "owner"). Any of
 * those that cannot be read holds the messages for this run. They go between
 * 09:00 and 21:00 IST, inside a window of a few days, so turning the switch on
 * never messages women from months ago.
 *
 * Both are marketing templates (lib/wa-optout isMarketingTemplate), so the
 * 24-hour hold after Meta's limit (lib/wa-cap) applies.
 */
import { normalizeGateOutcome } from "./decode-gate.ts";
import { isLeadIdShape } from "./lead-lookup.ts";
import type { D1Database } from "./ledger.ts";
import { claimKind, releaseKind } from "./precall-story.ts";
import {
  calBookingPhoneKeys,
  firstNameOf,
  isWithinSendingHoursIST,
  parseSheetTime,
  phoneKey,
  type FreeNudgeCalGate,
  type RecentWindowRead,
  type SendOutcome,
} from "./reminder-plan.ts";
import { modeCovers, type Modes } from "./send-modes.ts";
import { readShowUpClaims, sendDidNotGo } from "./show-up.ts";

const DAY_MS = 24 * 3600_000;

export type TimingStage = "timing_story_day7" | "timing_ready_day30";

/** From `fromDay` after her quiz until `toDay`. `kind` is the booking_claims kind. */
export const TIMING_STAGES: Record<TimingStage, { fromDay: number; toDay: number; template: string }> = {
  timing_story_day7: { fromDay: 7, toDay: 10, template: "timing_story_day7_v1" },
  timing_ready_day30: { fromDay: 30, toDay: 34, template: "timing_ready_day30_v1" },
};
const STAGES = Object.keys(TIMING_STAGES) as TimingStage[];

/** The most women one run messages. The rest wait for the next one. */
export const TIMING_LIMIT = 3;
/**
 * The poll runs every five minutes; this job takes the first poll of each half
 * hour. The automatic jobs (lib/jobs) run only in a poll that asked for no
 * send, so a message Meta keeps refusing here leaves them the other ten.
 */
const EVERY_MIN = 30;
/** readShowUpClaims looks up at most 80 ids a call. */
const CLAIM_IDS = 80;

export type TimingColumns = {
  leadId: number; name: number; phone: number; email: number; createdAt: number;
  paid: number; bookingStatus: number; sessionDate: number; gateOutcome: number; botCheck: number;
};

export type TimingCandidate = {
  stage: TimingStage; rowNumber: number; leadId: string; name: string; phone: string; email: string;
  quizAt: number;
  /** Every lead id on her number, for "did this message already go". */
  leadIds: string[];
};

const cellOf = (row: string[] | undefined, i: number) => (i >= 0 ? String(row?.[i] ?? "").trim() : "");

/**
 * PURE. Everyone whose latest quiz puts her in a window and whose rows show no
 * booking and no payment. A quiz the bot check could not verify counts as her
 * latest, and its row can settle her, but no message is sent for it.
 */
export function planTimingFollowups(opts: {
  rows: (string[] | undefined)[];
  cols: TimingColumns;
  now: number;
  bookedEmails?: ReadonlySet<string>;
  cal: FreeNudgeCalGate | null;
}): TimingCandidate[] {
  const { rows, cols, now, bookedEmails, cal } = opts;
  if (!cal || cols.gateOutcome < 0) return [];

  type Her = { settled: boolean; leadIds: Set<string>; quiz: { at: number; i: number; gate: string } | null };
  const women = new Map<string, Her>();
  rows.forEach((row, i) => {
    const key = phoneKey(cellOf(row, cols.phone));
    if (!key) return;
    const her = women.get(key) ?? { settled: cal.bookedPhones.has(key), leadIds: new Set<string>(), quiz: null };
    women.set(key, her);
    const email = cellOf(row, cols.email).toLowerCase();
    if (
      cellOf(row, cols.bookingStatus) || cellOf(row, cols.sessionDate) ||
      cellOf(row, cols.paid).toUpperCase() === "Y" || (email && bookedEmails?.has(email))
    ) her.settled = true;
    const id = cellOf(row, cols.leadId);
    if (id) her.leadIds.add(id);
    const gate = normalizeGateOutcome(cellOf(row, cols.gateOutcome));
    const at = parseSheetTime(cellOf(row, cols.createdAt));
    if (gate && at !== null && (!her.quiz || at >= her.quiz.at)) her.quiz = { at, i, gate };
  });

  const out: TimingCandidate[] = [];
  for (const her of women.values()) {
    if (her.settled || her.quiz?.gate !== "nurture_timing") continue;
    const age = (now - her.quiz.at) / DAY_MS;
    const stage = STAGES.find((s) => age >= TIMING_STAGES[s].fromDay && age < TIMING_STAGES[s].toDay);
    if (!stage) continue;
    const row = rows[her.quiz.i];
    const leadId = cellOf(row, cols.leadId);
    if (!isLeadIdShape(leadId) || cellOf(row, cols.botCheck)) continue;
    out.push({
      stage, rowNumber: her.quiz.i + 2, leadId, name: cellOf(row, cols.name),
      phone: cellOf(row, cols.phone).replace(/\.0$/, "").replace(/\D/g, ""), email: cellOf(row, cols.email),
      quizAt: her.quiz.at, leadIds: [...her.leadIds],
    });
  }
  // The one whose window closes first goes first.
  const left = (c: TimingCandidate) => c.quizAt + TIMING_STAGES[c.stage].toDay * DAY_MS;
  return out.sort((a, b) => left(a) - left(b));
}

export type TimingPrepareDeps = {
  readModes: () => Promise<Modes>;
  db: () => Promise<D1Database | null>;
  /** null: the list could not be read. */
  optedOut: (phones: string[]) => Promise<ReadonlySet<string> | null>;
  capHold: (phones: string[]) => Promise<ReadonlySet<string>>;
  /** Every Cal.com booking whose slot is after this time. */
  calSince: (afterStart: string) => Promise<RecentWindowRead>;
};

/** Counts only, for the run's summary. `held` names what could not be read. */
export type TimingSummary = { inWindow: number; covered: number; toSend: number; held?: string };

/**
 * Who gets a message this run. Reads nothing when nobody is in a window, when
 * it is outside sending hours or between half hours, or when the switch covers
 * none of them. A dry run plans at any time. NEVER THROWS.
 */
export async function prepareTimingFollowups(
  input: Parameters<typeof planTimingFollowups>[0] & { messagesOffReadable: boolean; dryRun: boolean },
  deps: TimingPrepareDeps,
): Promise<{ sends: TimingCandidate[]; summary: TimingSummary }> {
  const summary: TimingSummary = { inWindow: 0, covered: 0, toSend: 0 };
  const hold = (held: string) => ({ sends: [], summary: { ...summary, held } });
  try {
    const planned = planTimingFollowups(input);
    summary.inWindow = planned.length;
    if (!planned.length) return { sends: [], summary };
    if (!input.dryRun && !isWithinSendingHoursIST(input.now)) return hold("hours");
    if (!input.dryRun && Math.floor(input.now / 60_000) % EVERY_MIN >= 5) return hold("next_half_hour");
    if (!input.messagesOffReadable) return hold("messages_off");
    const mode = (await deps.readModes()).timing_followup;
    const covered = planned.filter((c) => modeCovers(mode, c));
    summary.covered = covered.length;
    if (!covered.length) return { sends: [], summary };

    const db = await deps.db();
    const ids = covered.flatMap((c) => c.leadIds);
    const claims = new Set<string>();
    for (let i = 0; i < ids.length; i += CLAIM_IDS) {
      const part = await readShowUpClaims(db, ids.slice(i, i + CLAIM_IDS), STAGES);
      if (!part) return hold("claims");
      part.forEach((k) => claims.add(k));
    }
    let left = covered.filter((c) => !c.leadIds.some((id) => claims.has(`${c.stage}|${id}`)));
    if (!left.length) return { sends: [], summary };

    const stop = await deps.optedOut(left.map((c) => c.phone));
    if (!stop) return hold("opt_out");
    left = left.filter((c) => !stop.has(phoneKey(c.phone)));
    const capped = await deps.capHold(left.map((c) => c.phone));
    left = left.filter((c) => !capped.has(phoneKey(c.phone)));
    if (!left.length) return { sends: [], summary };

    // The free nudges' Cal.com read goes back 11 days. This one goes back to
    // the oldest quiz in the list, so a booking made since then stops her.
    const since = new Date(Math.min(...left.map((c) => c.quizAt))).toISOString();
    const read = await deps.calSince(since);
    if ("error" in read || !read.complete) return hold("cal");
    const booked = new Set(read.bookings.flatMap(calBookingPhoneKeys));
    left = left.filter((c) => !booked.has(phoneKey(c.phone))).slice(0, TIMING_LIMIT);
    summary.toSend = left.length;
    return { sends: left, summary };
  } catch (err) {
    console.error("[timing-followup] not planned this run:", err instanceof Error ? err.message : String(err));
    return hold("error");
  }
}

export type TimingResult = { job: TimingStage; row: number; phone: string; sent: boolean; template: string; detail?: string };

/**
 * Sends the prepared list. Each asks the run's budget, claims, then sends. A
 * send that Meta refused frees its claim; one whose outcome is unknown keeps
 * it, so it can never go twice. A template that is not approved halts its
 * stage. NEVER THROWS.
 */
export async function runTimingFollowups(
  sends: readonly TimingCandidate[],
  deps: {
    takeSend: () => boolean;
    db: () => Promise<D1Database | null>;
    /** `leadId` ends the day 30 button's link; the day 7 button is fixed. */
    send: (phone: string, template: string, params: string[], leadId?: string) => Promise<SendOutcome>;
    isConfigError: (error: string | undefined) => boolean;
    now?: () => number;
  },
): Promise<TimingResult[]> {
  const results: TimingResult[] = [];
  const halted = new Set<TimingStage>();
  for (const c of sends) {
    if (halted.has(c.stage)) continue;
    const phone = `***${c.phone.slice(-4)}`;
    const { template } = TIMING_STAGES[c.stage];
    try {
      const db = await deps.db();
      if (!deps.takeSend()) continue;
      const claim = await claimKind(db, c.leadId, c.stage, (deps.now ?? Date.now)());
      if (claim !== "claimed") {
        console.log(`[timing-followup] ${c.stage} ${phone} not sent: claim ${claim}`);
        continue;
      }
      const r = await deps
        .send(c.phone, template, [firstNameOf(c.name)], c.stage === "timing_ready_day30" ? c.leadId : undefined)
        .catch((e): SendOutcome => ({ sent: false, error: e instanceof Error ? e.message : String(e) }));
      results.push({ job: c.stage, row: c.rowNumber, phone, sent: r.sent, template, detail: r.error || r.skipped });
      if (r.sent) continue;
      if (sendDidNotGo(r)) await releaseKind(db, c.leadId, c.stage);
      if (deps.isConfigError(r.error)) {
        console.warn(`[timing-followup] ${template} not sendable yet (${r.error}): stage halted for this run`);
        halted.add(c.stage);
      }
    } catch (err) {
      console.warn(`[timing-followup] ${c.stage} ${phone} threw (swallowed): ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return results;
}

